/**
 * ⑥ curate-entry 与 §11 可达性的用例:提名 → 采纳 → 重建 → 回归。
 */
import { buildLayer, clusterMisses, evaluate, regressed, type Axis, type Coverage, type EntryLayer, type EvalResult, type MissCluster, type Nomination } from '../domain/findability.js';
import { allEntries, type Context } from './context.js';

export const axes = async (ctx: Context): Promise<Axis[]> => (await ctx.store.layer.read()).axes;

/** 提名进队列。**每一条都要带 evidence** —— 凭想象加的同义词会把入口层撑大。返回队列长度。 */
export async function nominateEntry(ctx: Context, n: Nomination): Promise<number> {
  if (!n.evidence) throw new Error('缺 --evidence —— 每一条提名都要能指回一次真实的未命中。指不回去的不提。');
  const queue = [...(await ctx.store.nominations.read()), n];
  await ctx.store.nominations.write(queue);
  return queue.length;
}

/** 待采纳的提名,`model:*` 排在后面;`index` 是队列里的 1 起序号,采纳时用它。 */
export async function entryNominations(ctx: Context): Promise<Array<{ index: number; n: Nomination }>> {
  return (await ctx.store.nominations.read())
    .map((n, i) => ({ index: i + 1, n }))
    .sort((x, y) => Number(x.n.provenance.startsWith('model')) - Number(y.n.provenance.startsWith('model')));
}

export async function adoptNomination(ctx: Context, index: number): Promise<Nomination> {
  const queue = await ctx.store.nominations.read();
  const idx = index - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) throw new Error(`--index 要在 1..${queue.length} 之间`);
  const [taken] = queue.splice(idx, 1);
  await ctx.store.nominations.write(queue);
  await ctx.store.adopted.write([...(await ctx.store.adopted.read()), taken]);
  return taken;
}

/** 入口层重建。**整层可删** —— 从已采纳的提名重建。 */
export async function rebuildLayer(ctx: Context): Promise<EntryLayer> {
  const layer = buildLayer(await ctx.store.adopted.read());
  await ctx.store.layer.write(layer);
  return layer;
}

export const missClusters = async (ctx: Context, since?: string): Promise<MissCluster[]> => clusterMisses(await ctx.store.misses.read(since));

export interface EvalRun {
  result: EvalResult;
  /** 有基线时才有:指标变差就回滚这一批,不要再加一批去补。 */
  regressed?: boolean;
}

/**
 * 跑 eval。`coverage` 不给就读注册表里的覆盖声明 —— `model-scenarios` 表二既是覆盖声明,也是 eval set。
 * 声明漏了一类,那类问题会一直返回 not-found,读起来像「库里应该有但没找到」。
 */
export async function runEval(ctx: Context, opts: { coverage?: Coverage; baseline?: EvalResult } = {}): Promise<EvalRun> {
  const coverage = opts.coverage ?? (await ctx.store.coverage.read());
  if (!coverage.scenarios.length) throw new Error('coverage.json 里没有场景 —— 覆盖声明是 S5 的唯一依据,也是 eval set(走 model-scenarios 表二)');
  const result = evaluate(coverage, await ctx.store.layer.read(), await allEntries(ctx));
  return opts.baseline ? { result, regressed: regressed(result, opts.baseline) } : { result };
}
