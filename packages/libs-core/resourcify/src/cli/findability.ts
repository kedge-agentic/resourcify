/** curate-entry 与入口层的命令。 */
import { existsSync, readFileSync } from 'node:fs';
import type { Coverage, EvalResult, Nomination } from '../domain/findability.js';
import { adoptNomination, axes, entryNominations, missClusters, nominateEntry, rebuildLayer, runEval } from '../app/findability.js';
import { Blocked } from '../app/context.js';
import { writeJson } from '../store/fs.js';
import { openContext, openRegistry } from '../open.js';
import { all, need, one, type Args, type Command } from './args.js';

const readJsonFile = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

function parseNomination(a: Args): Nomination {
  const type = need(a, 'type') as Nomination['type'];
  const evidence = one(a, 'evidence') ?? '';
  // skill 中轴的用法写的是 `--source printed`。同一个字段接受两种写法。
  const provenance = (one(a, 'provenance') ?? one(a, 'source') ?? 'model:per-item') as Nomination['provenance'];
  const at = new Date().toISOString();
  if (type === 'alias') return { type, at, from: need(a, 'from'), to: need(a, 'to'), evidence, provenance };
  if (type === 'axis') {
    // 两种写法：重复 `--value 取值=id,id`，或 `--values '{"取值":["id"]}'`。
    const raw = one(a, 'values');
    const values: Record<string, string[]> = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    for (const v of all(a, 'value')) {
      const [name, ids] = v.split('=');
      values[name] = (ids ?? '').split(',').filter(Boolean);
    }
    return { type, at, name: need(a, 'name'), values, evidence, provenance } as Nomination;
  }
  return { type: 'entrypoint', at, scenario: need(a, 'scenario'), ids: need(a, 'ids').split(','), evidence, provenance };
}

export const cmdEntry: Command = async (root, a) => {
  const sub = a._[1];
  if (sub === 'find') {
    const purpose = a._[2];
    if (!purpose) throw new Error("用法：resourcify entry find '<任务原话>'");
    const r = await (await openRegistry(root)).find(purpose, { log: true });
    if (r.empty) {
      console.log(JSON.stringify(r.empty, null, 2));
      console.error(
        r.empty.result === 'not-covered'
          ? '本库不覆盖这类问题，需要另找来源。不得转而依据模型自身的知识作答。'
          : '请换一条轴再尝试一次；仍无命中时报告未命中。不得转而依据模型自身的知识作答。',
      );
      return 2;
    }
    console.log(`via ${r.via} · ${r.candidates.length} 条`);
    for (const c of r.candidates.slice(0, 20)) console.log(`${c.id}\t${c.key}\t${c.title}`);
    if (r.candidates.length > 20) console.log(`… 另有 ${r.candidates.length - 20} 条。请在该范围内使用 grep 进一步收窄。`);
    return;
  }
  const ctx = await openContext(root);
  if (sub === 'axes') {
    const ax = await axes(ctx);
    if (!ax.length) return void console.log('没有任何轴。`key` 是唯一的位置轴；任务不在这条轴上时无法收窄路径。');
    for (const x of ax) console.log(`${x.name}\t[${x.provenance}]\t${Object.keys(x.values).join(' · ')}`);
    return;
  }
  if (sub === 'nominate') {
    const n = await nominateEntry(ctx, parseNomination(a));
    console.log(`候选已进入队列（第 ${n} 条）。与 reconcile 共用同一个队列，\`model:*\` 来源排在后面。此步骤不直接写入入口层。`);
    return;
  }
  if (sub === 'adopt') {
    await adoptNomination(ctx, Number(need(a, 'index')));
    console.log('已采纳。下一步：resourcify entry build && resourcify findability eval');
    return;
  }
  if (sub === 'build') {
    const layer = await rebuildLayer(ctx);
    console.log(`入口层重建：别名 ${layer.aliases.length} · 轴 ${layer.axes.length} · 场景入口 ${layer.entrypoints.length}`);
    console.log('下一步：resourcify findability eval。指标变差时应回滚这一批候选，而不是再增加一批补救。');
    return;
  }
  const queue = await entryNominations(ctx);
  console.log(`待采纳的候选 ${queue.length} 条：`);
  // `model:*` 来源排在后面：整页转写的配对误配率为 17 至 27 个百分点。
  for (const { index, n } of queue) console.log(`  ${index}. [${n.type}] [${n.provenance}] ${JSON.stringify(n)}`);
  console.log('\n采纳：resourcify entry adopt --index <n>');
};

const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);

export const cmdFindability: Command = async (root, a) => {
  const sub = a._[1];
  const ctx = await openContext(root);
  if (sub === 'misses') {
    const clusters = await missClusters(ctx, one(a, 'since'));
    if (one(a, 'format') === 'json') return void console.log(JSON.stringify(clusters, null, 2));
    if (!clusters.length) return void console.log('没有未命中记录。没有未命中记录时不应运行 curate-entry：没有依据的同义词会使入口层膨胀。');
    for (const c of clusters) console.log(`×${c.count}\t${c.hold ? '（仅出现一次，留在队列中等待再次出现）' : ''}\t${c.purpose}`);
    return;
  }
  if (sub === 'eval') {
    const set = one(a, 'set');
    const baseline = one(a, 'baseline');
    const { result: r, regressed } = await runEval(ctx, {
      coverage: set ? readJsonFile<Coverage>(set) : undefined,
      baseline: baseline && existsSync(baseline) ? readJsonFile<EvalResult>(baseline) : undefined,
    });
    console.log(
      `首步收窄率（候选/全库，越小越好）：${pct(r.firstStepNarrowing)}\n` +
        `到达步数：${r.meanSteps === null ? '—' : r.meanSteps.toFixed(2)}\n` +
        `空答案正确率：${pct(r.emptyAnswerAccuracy)}\n` +
        `覆盖 ${r.covered.hit}/${r.covered.total} 命中 · 不覆盖 ${r.notCovered.correct}/${r.notCovered.total} 判定正确\n`,
    );
    for (const row of r.rows) console.log(`  ${row.verdict}\t${row.via ?? '—'}\t${row.candidates} 条\t${row.scenario}`);
    if (regressed !== undefined) {
      const b = readJsonFile<EvalResult>(baseline!);
      console.log(`\n对比基线：命中 ${b.covered.hit} → ${r.covered.hit} · 空答案 ${pct(b.emptyAnswerAccuracy)} → ${pct(r.emptyAnswerAccuracy)}`);
      if (regressed) throw new Blocked('指标变差。应回滚这一批别名，而不是再增加一批补救。');
    }
    if (one(a, 'out')) writeJson(one(a, 'out')!, r);
    return;
  }
  throw new Error('用法：resourcify findability misses|eval');
};
