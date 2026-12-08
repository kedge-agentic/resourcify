/**
 * 入口层与可达性（§11）。
 *
 * 前十节保证的都是取得 id 之后的性质；从一个任务出发能否到达对应的 id，八条不变量
 * 都没有涉及。入口层是一层完全可重建的派生物，不进入注册表：它只指向已存在的 id，
 * 不生成 id，不修改条目。一条错误的别名不会导致引用断裂，但会使使用者无法到达正确的条目，
 * 而这件事没有任何检查会报告，只有 §11.4 的评估集能够发现。
 */
import type { Entry, Provenance, Status } from '@kedge-agentic/resourcify';

export interface Alias {
  /** 任务的用词（使用者的原话）。 */
  from: string;
  /** 材料的用词。 */
  to: string;
  /** 指向一次真实的未命中记录。无法指回记录的别名不予加入。 */
  evidence: string;
  provenance: Provenance;
}

export interface Axis {
  name: string;
  /** 取值到该取值下 id 列表的映射。轴优先使用材料上印刷的属性。 */
  values: Record<string, string[]>;
  provenance: Provenance;
}

export interface Entrypoint {
  /** `model-scenarios` 第 1 步中该行的原文。 */
  scenario: string;
  ids: string[];
  provenance: Provenance;
}

export interface EntryLayer {
  aliases: Alias[];
  axes: Axis[];
  entrypoints: Entrypoint[];
}

export const EMPTY_LAYER: EntryLayer = { aliases: [], axes: [], entrypoints: [] };

export type Nomination =
  | ({ type: 'alias'; at: string } & Alias)
  | ({ type: 'axis'; at: string; evidence: string } & Axis)
  | ({ type: 'entrypoint'; at: string; evidence: string } & Entrypoint);

/** `model-scenarios` 的第二张表。「本轮是否覆盖」不能留空，它是 S5 中 `not-covered` 的唯一依据。 */
export interface Coverage {
  scenarios: Array<{ scenario: string; covered: boolean; expectedIds?: string[] }>;
}

export interface Miss {
  /** 目的的原话。不保留使用者的身份信息。 */
  purpose: string;
  path: string[];
  result: 'not-found' | 'detour';
  at: string;
}

/** 整层可删除。它从已采纳的候选重建，因此损坏时是降级，不是事故。 */
export function buildLayer(adopted: readonly Nomination[]): EntryLayer {
  return {
    aliases: adopted.filter((n): n is Extract<Nomination, { type: 'alias' }> => n.type === 'alias'),
    axes: adopted.filter((n): n is Extract<Nomination, { type: 'axis' }> => n.type === 'axis'),
    entrypoints: adopted.filter((n): n is Extract<Nomination, { type: 'entrypoint' }> => n.type === 'entrypoint'),
  };
}

// ---------------------------------------------------------------- 检索

/**
 * 选择最贴切的一条声明或入口：先精确匹配，再取最长的一条。
 * 不这样规定时，结果会依赖声明的书写顺序：一条宽泛的声明会覆盖一条具体的声明。
 */
function bestMatch<T>(items: readonly T[], textOf: (x: T) => string, purpose: string): T | undefined {
  const exact = items.find((x) => textOf(x) === purpose);
  if (exact) return exact;
  const contained = items.filter((x) => purpose.includes(textOf(x))).sort((a, b) => textOf(b).length - textOf(a).length);
  if (contained.length) return contained[0];
  return items.filter((x) => textOf(x).includes(purpose)).sort((a, b) => textOf(a).length - textOf(b).length)[0];
}

export interface FindResult {
  /** 通过哪条路径到达。评估依靠它计算到达步数。 */
  via: 'entrypoint' | 'alias' | 'axis' | 'index' | null;
  candidates: Array<{ id: string; key: string; title: string }>;
  /** S5，空结果必须带有类型。不返回无类型的空结果。 */
  empty?: { result: 'not-covered' | 'not-found'; because: string };
}

/**
 * 从任务的用词出发查找候选 id。四条路径按代价排序：场景入口、别名、轴、直接扫描索引。
 * 索引匹配的是材料的用词，而查询携带的是任务的用词，因此扫描索引是最后一条路径，不是第一条。
 */
export function find(purpose: string, layer: EntryLayer, all: readonly Entry[], coverage: Coverage, status: Readonly<Record<string, Status>> = {}): FindResult {
  const byId = new Map(all.map((e) => [e.id, e]));
  const brief = (ids: readonly string[]): FindResult['candidates'] =>
    ids.map((id) => byId.get(id)).filter((e): e is Entry => !!e).map((e) => ({ id: e.id, key: e.key, title: e.title }));
  // 按材料用词扫描时只看现行条目，与索引一致：已注销的条目仍可按 id 取得，但不应在探索中被遇到。
  // 场景入口与轴是人工采纳的指向，按原样返回。
  const searchable = all.filter((e) => status[e.id] !== 'retired');
  const matching = (w: string) => searchable.filter((e) => e.key.includes(w) || e.title.includes(w)).map((e) => ({ id: e.id, key: e.key, title: e.title }));

  const ep = bestMatch(layer.entrypoints, (x) => x.scenario, purpose);
  if (ep) {
    const c = brief(ep.ids);
    if (c.length) return { via: 'entrypoint', candidates: c };
  }
  for (const w of layer.aliases.filter((a) => purpose.includes(a.from)).map((a) => a.to)) {
    const c = matching(w);
    if (c.length) return { via: 'alias', candidates: c };
  }
  for (const axis of layer.axes) {
    for (const [value, ids] of Object.entries(axis.values)) {
      if (purpose.includes(value)) {
        const c = brief(ids);
        if (c.length) return { via: 'axis', candidates: c };
      }
    }
  }
  const direct = matching(purpose);
  if (direct.length) return { via: 'index', candidates: direct };

  // 声明缺失时一律返回 not-found，不得推测为 not-covered：推测错误的方向会让人认为库中没有对应内容。
  const declared = bestMatch(coverage.scenarios, (s) => s.scenario, purpose);
  return declared && !declared.covered
    ? { via: null, candidates: [], empty: { result: 'not-covered', because: `覆盖声明：「${declared.scenario}」不在本轮覆盖范围内` } }
    : {
        via: null,
        candidates: [],
        // 理由只陈述依据：有声明说明在覆盖范围内时才这样说，没有声明时不替它断言。
        empty: { result: 'not-found', because: declared ? `覆盖声明：「${declared.scenario}」在覆盖范围内，但本次未找到` : '没有覆盖声明涉及这一目的，本次未找到' },
      };
}

// ---------------------------------------------------------------- 度量

export interface EvalResult {
  /** 首步收窄率：一步之后候选集相对全库的比例（越小越好），只计算覆盖且命中的场景。 */
  firstStepNarrowing: number | null;
  /** 到达步数：入口层直达计 1，退回扫描索引计 2，未命中不计入。 */
  meanSteps: number | null;
  /** 空结果正确率。三项指标中最重要，也最容易被忽略，因为它要求先有覆盖声明。 */
  emptyAnswerAccuracy: number | null;
  covered: { total: number; hit: number };
  notCovered: { total: number; correct: number };
  rows: Array<{ scenario: string; covered: boolean; via: string | null; hit: boolean; candidates: number; verdict: string }>;
}

const STEPS: Record<string, number> = { entrypoint: 1, alias: 1, axis: 1, index: 2 };
const WRONGLY_NOT_COVERED = '误判为不覆盖';

/**
 * 运行评估集。评估集不需要另行构造：`model-scenarios` 场景表的每一行本身就是一条用任务语言表述的查询。
 * 可达性会静默回退（新一批材料稀释了词表、段位调整改变了路径分叉），没有任何检查会报告。
 *
 * 一条已知的局限：评估使用场景表的原文查询，而覆盖声明的匹配先精确匹配，因此「覆盖的被
 * 误判为不覆盖」这一半在评估中几乎不会触发。它在真实使用中触发。
 */
export function evaluate(coverage: Coverage, layer: EntryLayer, all: readonly Entry[], status: Readonly<Record<string, Status>> = {}): EvalResult {
  const rows: EvalResult['rows'] = [];
  const narrowing: number[] = [];
  const steps: number[] = [];
  const covered = { total: 0, hit: 0 };
  const notCovered = { total: 0, correct: 0 };

  for (const s of coverage.scenarios) {
    const r = find(s.scenario, layer, all, coverage, status);
    if (s.covered) {
      covered.total += 1;
      const expected = s.expectedIds ?? [];
      const hit = expected.length ? r.candidates.some((c) => expected.includes(c.id)) : r.candidates.length > 0;
      if (hit) {
        covered.hit += 1;
        if (all.length) narrowing.push(r.candidates.length / all.length);
        if (r.via) steps.push(STEPS[r.via] ?? 2);
      }
      const wrongly = r.empty?.result === 'not-covered';
      rows.push({ scenario: s.scenario, covered: true, via: r.via, hit, candidates: r.candidates.length, verdict: hit ? '命中' : wrongly ? WRONGLY_NOT_COVERED : '未命中（not-found）' });
    } else {
      notCovered.total += 1;
      const correct = r.empty?.result === 'not-covered';
      if (correct) notCovered.correct += 1;
      rows.push({ scenario: s.scenario, covered: false, via: r.via, hit: false, candidates: r.candidates.length, verdict: correct ? '正确判定为 not-covered' : '未判定为 not-covered' });
    }
  }

  const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  // 空结果正确率同时考察两侧：不覆盖的场景是否被判定为 not-covered，覆盖的场景是否被误判为不覆盖。
  const emptyDen = notCovered.total + covered.total;
  const emptyNum = notCovered.correct + rows.filter((r) => r.covered && r.verdict !== WRONGLY_NOT_COVERED).length;
  return { firstStepNarrowing: mean(narrowing), meanSteps: mean(steps), emptyAnswerAccuracy: emptyDen ? emptyNum / emptyDen : null, covered, notCovered, rows };
}

/** 指标是否变差。入口层的失效方式是越加越慢、越容易命中最相似但不正确的条目，因此加法在这里不单调。 */
export function regressed(current: EvalResult, baseline: EvalResult): boolean {
  return (current.emptyAnswerAccuracy ?? 0) < (baseline.emptyAnswerAccuracy ?? 0) || current.covered.hit < baseline.covered.hit;
}

export interface MissCluster {
  purpose: string;
  count: number;
  hold: boolean;
  paths: string[][];
}

/** 按目的原话聚类。只出现一次的暂不处理：单次未命中中有相当比例来自提问方式的偶然性。 */
export function clusterMisses(misses: readonly Miss[]): MissCluster[] {
  const m = new Map<string, MissCluster>();
  for (const x of misses) {
    const hit = m.get(x.purpose);
    if (hit) {
      hit.count += 1;
      hit.paths.push(x.path);
    } else m.set(x.purpose, { purpose: x.purpose, count: 1, hold: true, paths: [x.path] });
  }
  for (const v of m.values()) v.hold = v.count < 2;
  return [...m.values()].sort((a, b) => b.count - a.count);
}
