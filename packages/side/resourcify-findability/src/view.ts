/**
 * 入口层在一个挂载范围内的读取，以及它的自述与审计。
 *
 * 范围判断仍然只在核心的 `openRegistry` 中进行：这里只在 `Registry.entries` 与 `evidenceIds`
 * 上工作，指向范围外条目的别名、场景入口与候选不计入，也不会被返回。
 */
import { stamp, type Context, type Registry } from '@kedge-agentic/resourcify';
import { clusterMisses, find, type FindResult, type MissCluster, type Nomination } from './model.js';
import { adoptedDoc, coverageDoc, layerDoc, missesLog, nominationsDoc } from './store.js';

export interface FindabilityView {
  /** 从任务的用词出发。空结果区分 not-covered 与 not-found（S5）。`log` 时未命中写入记录，供 curate-entry 使用。 */
  find(purpose: string, opts?: { log?: boolean }): Promise<FindResult>;
}

export function openFindability(ctx: Context, reg: Registry): FindabilityView {
  return {
    async find(purpose, opts = {}) {
      const [layer, coverage, marks] = await Promise.all([layerDoc(ctx.store).read(), coverageDoc(ctx.store).read(), ctx.store.marks.read()]);
      const r = find(purpose, layer, reg.entries, coverage, marks.status);
      // 未命中记录同时是 curate-entry 的输入。是否记录由调用方决定。
      if (opts.log && r.empty?.result === 'not-found') await missesLog(ctx.store).append([{ purpose, path: ['find'], result: 'not-found', at: stamp(ctx) }]);
      return r;
    },
  };
}

/** 候选或已采纳项是否指向范围内。别名不带 id，总是计入。 */
const pointsIn = (n: Nomination, visible: (id: string) => boolean): boolean =>
  n.type === 'alias' ? true : n.type === 'entrypoint' ? n.ids.some(visible) : Object.values(n.values).flat().some(visible);

export interface FindabilityDescription {
  layer: { aliases: number; axes: number; entrypoints: number; adopted: number };
  coverage: { scenarios: number; covered: number; notCovered: number };
  contentNominations: number;
  misses: number;
}

/**
 * 入口层与候选都指向 id，因此按 id 是否在范围内过滤。指向范围外条目的别名与场景入口
 * 本身就是那一侧存在的证据，不能计入。
 */
export async function describeFindability(ctx: Context, reg: Registry): Promise<FindabilityDescription> {
  const [layer, adopted, nominations, coverage, misses] = await Promise.all([
    layerDoc(ctx.store).read(),
    adoptedDoc(ctx.store).read(),
    nominationsDoc(ctx.store).read(),
    coverageDoc(ctx.store).read(),
    missesLog(ctx.store).read(),
  ]);
  const visible = (id: string) => (ctx.kinds.kindOf(id) ?? '') in reg.mounted;
  return {
    layer: {
      aliases: layer.aliases.length,
      axes: layer.axes.filter((a) => Object.values(a.values).flat().some(visible)).length,
      entrypoints: layer.entrypoints.filter((e) => e.ids.some(visible)).length,
      adopted: adopted.filter((n) => pointsIn(n, visible)).length,
    },
    coverage: {
      scenarios: coverage.scenarios.length,
      covered: coverage.scenarios.filter((s) => s.covered).length,
      notCovered: coverage.scenarios.filter((s) => !s.covered).length,
    },
    contentNominations: nominations.filter((n) => pointsIn(n, visible)).length,
    misses: misses.length,
  };
}

export interface CoverageGap {
  /** 声明中引用了已经不存在的 id，说明声明本身已经腐坏。 */
  brokenExpectations: Array<{ scenario: string; missing: string[] }>;
  /** 反复出现却没有写进覆盖声明的目的。 */
  undeclared: Array<{ purpose: string; count: number }>;
}

export interface FindabilityAudit {
  misses: MissCluster[];
  coverage: CoverageGap;
  contentNominations: number;
}

/** 需要人决定的部分：反复出现的未命中、腐坏或缺口的覆盖声明、待采纳的候选。出现一次的先不提。 */
export async function findabilityAudit(ctx: Context, reg: Registry): Promise<FindabilityAudit> {
  const [misses, coverage, nominations] = await Promise.all([missesLog(ctx.store).read(), coverageDoc(ctx.store).read(), nominationsDoc(ctx.store).read()]);
  const declared = new Set(coverage.scenarios.map((s) => s.scenario));
  const clusters = clusterMisses(misses);
  return {
    misses: clusters,
    coverage: {
      brokenExpectations: coverage.scenarios
        .map((s) => ({ scenario: s.scenario, missing: (s.expectedIds ?? []).filter((id) => !reg.evidenceIds.has(id)) }))
        .filter((x) => x.missing.length > 0),
      undeclared: clusters.filter((c) => !c.hold && !declared.has(c.purpose)).map((c) => ({ purpose: c.purpose, count: c.count })),
    },
    contentNominations: nominations.length,
  };
}

/** 是否有需要决定的事。 */
export function findabilityActionable(r: FindabilityAudit): string[] {
  const out: string[] = [];
  if (r.misses.some((c) => !c.hold)) out.push('misses');
  if (r.contentNominations) out.push('queues');
  if (r.coverage.brokenExpectations.length || r.coverage.undeclared.length) out.push('coverage');
  return out;
}
