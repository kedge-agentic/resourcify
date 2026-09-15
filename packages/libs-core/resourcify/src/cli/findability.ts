/** ⑥ curate-entry 与 §11 的命令。 */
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
  // skill 里轴那一行写的是 `--source printed` —— 同一个字段,收两种写法。
  const provenance = (one(a, 'provenance') ?? one(a, 'source') ?? 'model:per-item') as Nomination['provenance'];
  const at = new Date().toISOString();
  if (type === 'alias') return { type, at, from: need(a, 'from'), to: need(a, 'to'), evidence, provenance };
  if (type === 'axis') {
    // 两种写法:重复 `--value 取值=id,id`,或 `--values '{"取值":["id"]}'`。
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
    if (!purpose) throw new Error("用法:resourcify entry find '<任务原话>'");
    const r = await (await openRegistry(root)).find(purpose, { log: true });
    if (r.empty) {
      console.log(JSON.stringify(r.empty, null, 2));
      console.error(
        r.empty.result === 'not-covered'
          ? '本库不覆盖这类问题,需要另找来源。**不许退回模型自己的知识作答。**'
          : '换一条轴再试一次;仍无命中就报未命中。**不许退回模型自己的知识作答。**',
      );
      return 2;
    }
    console.log(`via ${r.via} · ${r.candidates.length} 条`);
    for (const c of r.candidates.slice(0, 20)) console.log(`${c.id}\t${c.key}\t${c.title}`);
    if (r.candidates.length > 20) console.log(`… 还有 ${r.candidates.length - 20} 条。回到 grep 在这个范围里收。`);
    return;
  }
  const ctx = await openContext(root);
  if (sub === 'axes') {
    const ax = await axes(ctx);
    if (!ax.length) return void console.log('一条轴都没有。`key` 是位置轴,只有一条 —— 任务不在这条轴上时路径砍不动。');
    for (const x of ax) console.log(`${x.name}\t[${x.provenance}]\t${Object.keys(x.values).join(' · ')}`);
    return;
  }
  if (sub === 'nominate') {
    const n = await nominateEntry(ctx, parseNomination(a));
    console.log(`提名进队列(第 ${n} 条)。走 reconcile 的同一个队列,\`model:*\` 的排在后面 —— 不要在这一步直接写入口层。`);
    return;
  }
  if (sub === 'adopt') {
    await adoptNomination(ctx, Number(need(a, 'index')));
    console.log('采纳。下一步:resourcify entry build && resourcify findability eval');
    return;
  }
  if (sub === 'build') {
    const layer = await rebuildLayer(ctx);
    console.log(`入口层重建:别名 ${layer.aliases.length} · 轴 ${layer.axes.length} · 场景入口 ${layer.entrypoints.length}`);
    console.log('下一步:resourcify findability eval —— **指标变差就回滚这一批,而不是再加一批去补。**');
    return;
  }
  const queue = await entryNominations(ctx);
  console.log(`待采纳的提名 ${queue.length} 条:`);
  // `model:*` 排在后面:整页级抽取的误配率是两位数(17–27%)。
  for (const { index, n } of queue) console.log(`  ${index}. [${n.type}] [${n.provenance}] ${JSON.stringify(n)}`);
  console.log('\n采纳:resourcify entry adopt --index <n>');
};

const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);

export const cmdFindability: Command = async (root, a) => {
  const sub = a._[1];
  const ctx = await openContext(root);
  if (sub === 'misses') {
    const clusters = await missClusters(ctx, one(a, 'since'));
    if (one(a, 'format') === 'json') return void console.log(JSON.stringify(clusters, null, 2));
    if (!clusters.length) return void console.log('没有未命中记录。没有就不要跑 curate-entry —— 凭想象加的同义词会把入口层撑大。');
    for (const c of clusters) console.log(`×${c.count}\t${c.hold ? '(出现一次,先放回队列等它再出现)' : ''}\t${c.purpose}`);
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
      `首步收窄率(候选/全库,越小越好):${pct(r.firstStepNarrowing)}\n` +
        `到达步数:${r.meanSteps === null ? '—' : r.meanSteps.toFixed(2)}\n` +
        `**空答案正确率:${pct(r.emptyAnswerAccuracy)}**\n` +
        `覆盖 ${r.covered.hit}/${r.covered.total} 命中 · 不覆盖 ${r.notCovered.correct}/${r.notCovered.total} 判对\n`,
    );
    for (const row of r.rows) console.log(`  ${row.verdict}\t${row.via ?? '—'}\t${row.candidates} 条\t${row.scenario}`);
    if (regressed !== undefined) {
      const b = readJsonFile<EvalResult>(baseline!);
      console.log(`\n对比基线:命中 ${b.covered.hit} → ${r.covered.hit} · 空答案 ${pct(b.emptyAnswerAccuracy)} → ${pct(r.emptyAnswerAccuracy)}`);
      if (regressed) throw new Blocked('**指标变差。回滚这一批别名,不要再加一批去补。**');
    }
    if (one(a, 'out')) writeJson(one(a, 'out')!, r);
    return;
  }
  throw new Error('用法:resourcify findability misses|eval');
};
