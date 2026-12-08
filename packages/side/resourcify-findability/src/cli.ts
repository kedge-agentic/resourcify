/** curate-entry 与入口层的命令。 */
import { existsSync, readFileSync } from 'node:fs';
import { all, Blocked, need, one, openContext, openRegistry, writeJson, type Args, type Command } from '@kedge-agentic/resourcify';
import type { Coverage, EvalResult, Nomination } from './model.js';
import { adoptNomination, axes, entryNominations, missClusters, nominateEntry, rebuildLayer, runEval } from './findability.js';
import { findabilityActionable, findabilityAudit, openFindability } from './view.js';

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
    const ctx = await openContext(root);
    const r = await openFindability(ctx, await openRegistry(ctx)).find(purpose, { log: true });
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
  if (sub === 'audit') {
    const r = await findabilityAudit(ctx, await openRegistry(ctx));
    if (one(a, 'format') === 'json') return void console.log(JSON.stringify(r, null, 2));
    if (!findabilityActionable(r).length) return void console.log('入口层没有需要决定的事。');
    const L: string[] = [];
    const misses = r.misses.filter((c) => !c.hold);
    if (misses.length) {
      L.push('反复出现的未命中：');
      for (const m of misses.slice(0, 10)) L.push(`  ×${m.count}\t${m.purpose}`);
      L.push('  可以据此补别名或场景入口（curate-entry），也可以声明为本轮不覆盖。');
    }
    if (r.coverage.undeclared.length) {
      L.push('', '反复出现却没有写进覆盖声明的目的：');
      for (const c of r.coverage.undeclared.slice(0, 10)) L.push(`  ×${c.count}\t${c.purpose}`);
      L.push('  未声明时这一类问题会持续返回 not-found，而不是 not-covered。');
    }
    if (r.coverage.brokenExpectations.length) {
      L.push('', '覆盖声明引用了已经不存在的 id：');
      for (const b of r.coverage.brokenExpectations) L.push(`  ${b.scenario}\t缺失 ${b.missing.join(' ')}`);
    }
    if (r.contentNominations) L.push('', `队列：内容候选 ${r.contentNominations}`);
    console.log(L.join('\n').trim());
    return 2;
  }
  throw new Error('用法：resourcify findability misses|eval|audit');
};
