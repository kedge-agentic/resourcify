/**
 * 支持性系统的接入契约 —— §10.4 的三个接口:**变更订阅 · 提名入口 · advisory 槽**。
 *
 * 写权限规则(这一条是整节的支点):**分析器对 L4 与 KG 没有直接写权限**,只有印刷线索例外。
 * 它产**提名**与 advisory,不产决定 —— 所以它的误差不会绕过人工裁定。
 */
import { isProvenance, type Entry, type Provenance } from './entry.js';
import { isIsoDate } from './facts.js';

// ---------------------------------------------------------------- 变更订阅

export interface Change {
  kind: string;
  id: string;
  key: string;
  what: 'added' | 'fingerprint' | 'status' | 'source-added';
  at: string;
}

/** 比两批条目,产变更记录。**只看 fingerprint 与有没有** —— 伴随信息的变化另算。 */
export function diffEntries(before: readonly Entry[], after: readonly Entry[], at: string): Change[] {
  const prev = new Map(before.map((e) => [e.id, e]));
  const out: Change[] = [];
  for (const e of after) {
    const b = prev.get(e.id);
    if (!b) out.push({ kind: e.kind, id: e.id, key: e.key, what: 'added', at });
    else if (b.fingerprint !== e.fingerprint) out.push({ kind: e.kind, id: e.id, key: e.key, what: 'fingerprint', at });
  }
  return out;
}

// ---------------------------------------------------------------- 提名入口

/** 事实类提名。**与内容类分开一个队列**(§10.1):裁定者不同、错误代价也不同。 */
export type FactNomination =
  | { type: 'fact'; subject: string; attribute: string; value: string; from: string; to?: string | null }
  | { type: 'entity-link'; name: string; entityId: string }
  | { type: 'advisory'; id: string; text: string };

export interface Nominated {
  n: FactNomination;
  /** **依据必须写得下来。** 写不下来的不叫提名,叫猜。 */
  basis: string;
  provenance: Provenance;
  evidence: string;
  at: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** 不可信的提名输入进队列前先验形状。 */
export function isNomination(value: unknown): value is Omit<Nominated, 'at'> {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  if (!text(item.basis) || !text(item.evidence) || !isProvenance(item.provenance)) return false;
  if (!item.n || typeof item.n !== 'object') return false;
  const n = item.n as Record<string, unknown>;
  if (n.type === 'advisory') return text(n.id) && text(n.text);
  if (n.type === 'entity-link') return text(n.name) && text(n.entityId);
  if (n.type === 'fact') {
    return text(n.subject) && text(n.attribute) && text(n.value) && isIsoDate(n.from) && (n.to === undefined || n.to === null || (isIsoDate(n.to) && n.to > n.from));
  }
  return false;
}

/** 证据决定提名可见性;advisory 的目标也要在范围内。 */
export function nominationInScope(item: Pick<Nominated, 'n' | 'evidence'>, ids: ReadonlySet<string>): boolean {
  return ids.has(item.evidence) && (item.n.type !== 'advisory' || ids.has(item.n.id));
}

/**
 * 呈现顺序:**依据强度,强的在前;`model:*` 排最后**。
 * 整页级抽取的误配率是两位数(17–27%),与逐条查看的 0–1% 差一个数量级 —— 混在一批里呈现,人会用同一个速度滑过去。
 */
const RANK: Record<string, number> = { printed: 0, human: 1, derived: 2, ocr: 3, 'model:per-item': 4, 'model:page-transcription': 5 };
export function sortNominations(ns: readonly Nominated[]): Nominated[] {
  return [...ns].sort((a, b) => (RANK[a.provenance] ?? 9) - (RANK[b.provenance] ?? 9));
}

// ---------------------------------------------------------------- advisory 槽

/**
 * 反查提及 —— 事实变了,哪些资源在讲它。
 * **成本随语料线性增长**(§12.10),所以只在声明了 `mentions` 的 kind 上跑。
 * 产出的是 **advisory 提名**,不是 advisory:分析器没有直接写权限。
 */
export function sweepMentions(entries: readonly Entry[], needle: string, mentionKinds: readonly string[]): Array<{ entry: Entry; where: string }> {
  const out: Array<{ entry: Entry; where: string }> = [];
  for (const e of entries) {
    if (!mentionKinds.includes(e.kind)) continue;
    if (JSON.stringify(e.data ?? {}).includes(needle)) out.push({ entry: e, where: 'data' });
    else if (e.title.includes(needle) || (e.description ?? '').includes(needle)) out.push({ entry: e, where: 'title/description' });
  }
  return out;
}

/**
 * **advisory 的精度要求高于召回**(§12.9)。误报一多 agent 会一律忽略 —— 到那时正确的警示也没用了。
 * 所以低置信度的**只进队列、不上返回**,代价是漏报。
 */
export function admissibleAdvisory(n: Nominated): boolean {
  return n.provenance === 'printed' || n.provenance === 'human';
}
