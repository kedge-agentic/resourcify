/**
 * curate-entry 与入口层可达性的用例：提交候选、采纳、重建、回归。
 */
import { allEntries, withLock, type Context } from '@kedge-agentic/resourcify';
import { buildLayer, clusterMisses, evaluate, regressed, type Axis, type Coverage, type EntryLayer, type EvalResult, type MissCluster, type Nomination } from './model.js';
import { adoptedDoc, coverageDoc, layerDoc, missesLog, nominationsDoc } from './store.js';

export const axes = async (ctx: Context): Promise<Axis[]> => (await layerDoc(ctx.store).read()).axes;

/** 候选进入队列。每一条都必须带 evidence：没有依据的同义词会使入口层膨胀。返回队列长度。 */
export function nominateEntry(ctx: Context, n: Nomination): Promise<number> {
  return withLock(ctx, 'entry nominate', (locked) => nominateEntryLocked(locked, n));
}

async function nominateEntryLocked(ctx: Context, n: Nomination): Promise<number> {
  if (!n.evidence) throw new Error('缺少 --evidence。每一条候选都必须指向一次真实的未命中记录，无法指向的不予提交。');
  const queue = [...(await nominationsDoc(ctx.store).read()), n];
  await nominationsDoc(ctx.store).write(queue);
  return queue.length;
}

/** 待采纳的候选，`model:*` 来源排在后面；`index` 是队列中从 1 起的序号，采纳时使用。 */
export async function entryNominations(ctx: Context): Promise<Array<{ index: number; n: Nomination }>> {
  return (await nominationsDoc(ctx.store).read())
    .map((n, i) => ({ index: i + 1, n }))
    .sort((x, y) => Number(x.n.provenance.startsWith('model')) - Number(y.n.provenance.startsWith('model')));
}

export function adoptNomination(ctx: Context, index: number): Promise<Nomination> {
  return withLock(ctx, 'entry adopt', (locked) => adoptNominationLocked(locked, index));
}

async function adoptNominationLocked(ctx: Context, index: number): Promise<Nomination> {
  const queue = await nominationsDoc(ctx.store).read();
  const idx = index - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) throw new Error(`--index 必须在 1 到 ${queue.length} 之间`);
  const [taken] = queue.splice(idx, 1);
  await nominationsDoc(ctx.store).write(queue);
  await adoptedDoc(ctx.store).write([...(await adoptedDoc(ctx.store).read()), taken]);
  return taken;
}

/** 入口层重建。整层可以删除，并从已采纳的候选重建。 */
export function rebuildLayer(ctx: Context): Promise<EntryLayer> {
  return withLock(ctx, 'entry build', (locked) => rebuildLayerLocked(locked));
}

async function rebuildLayerLocked(ctx: Context): Promise<EntryLayer> {
  const layer = buildLayer(await adoptedDoc(ctx.store).read());
  await layerDoc(ctx.store).write(layer);
  return layer;
}

export const missClusters = async (ctx: Context, since?: string): Promise<MissCluster[]> => clusterMisses(await missesLog(ctx.store).read(since));

export interface EvalRun {
  result: EvalResult;
  /** 仅在提供基线时存在。指标变差时应回滚这一批候选，而不是再增加一批补救。 */
  regressed?: boolean;
}

/**
 * 运行评估。未提供 `coverage` 时读取注册表中的覆盖声明。`model-scenarios` 的第二张表既是覆盖声明，也是评估集。
 * 声明遗漏一类问题时，该类问题会持续返回 not-found，表现与「库中应有但未找到」相同。
 */
export async function runEval(ctx: Context, opts: { coverage?: Coverage; baseline?: EvalResult } = {}): Promise<EvalRun> {
  const coverage = opts.coverage ?? (await coverageDoc(ctx.store).read());
  if (!coverage.scenarios.length) throw new Error('coverage.json 中没有场景。覆盖声明是 S5 的唯一依据，也是评估集，由 model-scenarios 的第二张表产出。');
  const result = evaluate(coverage, await layerDoc(ctx.store).read(), await allEntries(ctx), (await ctx.store.marks.read()).status);
  return opts.baseline ? { result, regressed: regressed(result, opts.baseline) } : { result };
}
