/**
 * 入口层与可达性 —— §11。
 *
 * 前十节保证的都是**拿到 id 之后**的事;从一个任务出发能不能到达那条 id,八条不变量
 * 一条都没管。入口层是一层**完全可重建的派生物**,不进注册表:只指向已存在的 id,
 * 不铸 id、不改条目。一条错的别名不会让引用断裂,会让人根本到不了正确的那一条 ——
 * 而这件事**没有任何检查会报**,只有 §11.4 的 eval set 能发现。
 */
import type { Entry, Provenance } from './entry.js';

export interface Alias {
  /** 任务的词(使用者的原话) */
  from: string;
  /** 材料的词 */
  to: string;
  /** **指回一次真实的未命中。** 指不回去的不加。 */
  evidence: string;
  provenance: Provenance;
}

export interface Axis {
  name: string;
  /** 取值 → 这一取值下的 id。**轴优先用印在材料上的属性**。 */
  values: Record<string, string[]>;
  provenance: Provenance;
}

export interface Entrypoint {
  /** `model-scenarios` 第 1 步那一行的原话。 */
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

/** `model-scenarios` 表二。**「本轮覆盖?」不能留空** —— 它是 S5 里 `not-covered` 的唯一依据。 */
export interface Coverage {
  scenarios: Array<{ scenario: string; covered: boolean; expectedIds?: string[] }>;
}

export interface Miss {
  /** 目的原话。**不保留使用者的身份信息。** */
  purpose: string;
  path: string[];
  result: 'not-found' | 'detour';
  at: string;
}

/** **整层可删。** 从已采纳的提名重建 —— 所以它坏了是降级,不是事故。 */
export function buildLayer(adopted: readonly Nomination[]): EntryLayer {
  return {
    aliases: adopted.filter((n): n is Extract<Nomination, { type: 'alias' }> => n.type === 'alias'),
    axes: adopted.filter((n): n is Extract<Nomination, { type: 'axis' }> => n.type === 'axis'),
    entrypoints: adopted.filter((n): n is Extract<Nomination, { type: 'entrypoint' }> => n.type === 'entrypoint'),
  };
}

// ---------------------------------------------------------------- 找

/**
 * 挑最贴切的一条声明 / 入口:**先精确,再取最长的那条**。
 * 不这么定的话结果跟声明的**书写顺序**有关:一条宽的声明会把一条窄的盖掉。
 */
function bestMatch<T>(items: readonly T[], textOf: (x: T) => string, purpose: string): T | undefined {
  const exact = items.find((x) => textOf(x) === purpose);
  if (exact) return exact;
  const contained = items.filter((x) => purpose.includes(textOf(x))).sort((a, b) => textOf(b).length - textOf(a).length);
  if (contained.length) return contained[0];
  return items.filter((x) => textOf(x).includes(purpose)).sort((a, b) => textOf(a).length - textOf(b).length)[0];
}

export interface FindResult {
  /** 哪条路把它带到的。eval 靠它算到达步数。 */
  via: 'entrypoint' | 'alias' | 'axis' | 'index' | null;
  candidates: Array<{ id: string; key: string; title: string }>;
  /** S5 · 空答案要有形态。**不返回裸空。** */
  empty?: { result: 'not-covered' | 'not-found'; because: string };
}

/**
 * 从任务的词出发找候选 id。四条路,按代价排:场景入口 → 别名 → 轴 → 直接扫索引。
 * 匹配的是材料的词,带来的是任务的词 —— 所以**扫索引是最后一条路,不是第一条**。
 */
export function find(purpose: string, layer: EntryLayer, all: readonly Entry[], coverage: Coverage): FindResult {
  const byId = new Map(all.map((e) => [e.id, e]));
  const brief = (ids: readonly string[]): FindResult['candidates'] =>
    ids.map((id) => byId.get(id)).filter((e): e is Entry => !!e).map((e) => ({ id: e.id, key: e.key, title: e.title }));
  const matching = (w: string) => all.filter((e) => e.key.includes(w) || e.title.includes(w)).map((e) => ({ id: e.id, key: e.key, title: e.title }));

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

  // 声明缺失时一律返回 not-found,**不许猜成 not-covered** —— 猜错的方向是让人以为库里没有。
  const declared = bestMatch(coverage.scenarios, (s) => s.scenario, purpose);
  return declared && !declared.covered
    ? { via: null, candidates: [], empty: { result: 'not-covered', because: `覆盖声明:「${declared.scenario}」本轮不覆盖` } }
    : { via: null, candidates: [], empty: { result: 'not-found', because: '覆盖范围内,但这一次没找到' } };
}

// ---------------------------------------------------------------- 量

export interface EvalResult {
  /** 首步收窄率:一步之后候选集相对全库剩多少(越小越好),只算覆盖且命中的场景。 */
  firstStepNarrowing: number | null;
  /** 到达步数:入口层直达算 1,退回扫索引算 2,未命中不计入。 */
  meanSteps: number | null;
  /** **空答案正确率。三个里最重要,也最容易没人做** —— 因为它要求先有覆盖声明。 */
  emptyAnswerAccuracy: number | null;
  covered: { total: number; hit: number };
  notCovered: { total: number; correct: number };
  rows: Array<{ scenario: string; covered: boolean; via: string | null; hit: boolean; candidates: number; verdict: string }>;
}

const STEPS: Record<string, number> = { entrypoint: 1, alias: 1, axis: 1, index: 2 };
const WRONGLY_NOT_COVERED = '**误判为不覆盖**';

/**
 * 跑 eval set。**不用另造** —— `model-scenarios` 的场景表每一行本来就是一条用任务语言表述的查询。
 * 可达性会**静默回退**(新一批材料稀释了词表、段位调整改变了路径分叉),没有检查会变红。
 *
 * 一条已知的局限:eval 用场景表的原文去查,而覆盖声明的匹配是先精确 —— 所以「覆盖的被
 * 误判成不覆盖」这一半在 eval 里几乎不会触发。它在真实使用里触发。
 */
export function evaluate(coverage: Coverage, layer: EntryLayer, all: readonly Entry[]): EvalResult {
  const rows: EvalResult['rows'] = [];
  const narrowing: number[] = [];
  const steps: number[] = [];
  const covered = { total: 0, hit: 0 };
  const notCovered = { total: 0, correct: 0 };

  for (const s of coverage.scenarios) {
    const r = find(s.scenario, layer, all, coverage);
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
      rows.push({ scenario: s.scenario, covered: true, via: r.via, hit, candidates: r.candidates.length, verdict: hit ? '命中' : wrongly ? WRONGLY_NOT_COVERED : '未命中(not-found)' });
    } else {
      notCovered.total += 1;
      const correct = r.empty?.result === 'not-covered';
      if (correct) notCovered.correct += 1;
      rows.push({ scenario: s.scenario, covered: false, via: r.via, hit: false, candidates: r.candidates.length, verdict: correct ? '正确判为 not-covered' : '**没判成 not-covered**' });
    }
  }

  const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  // 空答案正确率同时看两侧:不覆盖的有没有被判成 not-covered,覆盖的有没有被误判成不覆盖。
  const emptyDen = notCovered.total + covered.total;
  const emptyNum = notCovered.correct + rows.filter((r) => r.covered && r.verdict !== WRONGLY_NOT_COVERED).length;
  return { firstStepNarrowing: mean(narrowing), meanSteps: mean(steps), emptyAnswerAccuracy: emptyDen ? emptyNum / emptyDen : null, covered, notCovered, rows };
}

/** 指标变差了吗。入口层的失效方式是越加越慢、越容易命中最像但不对的那一条 —— 加法在这里不单调。 */
export function regressed(current: EvalResult, baseline: EvalResult): boolean {
  return (current.emptyAnswerAccuracy ?? 0) < (baseline.emptyAnswerAccuracy ?? 0) || current.covered.hit < baseline.covered.hit;
}

export interface MissCluster {
  purpose: string;
  count: number;
  hold: boolean;
  paths: string[][];
}

/** 按目的原话聚堆。**出现一次的先不处理** —— 单次未命中里有相当比例是提问方式的偶然。 */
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
