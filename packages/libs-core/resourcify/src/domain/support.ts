/**
 * 支持性系统的接入契约，即 §10.4 的三个接口：变更订阅、候选入口、advisory 槽位。
 *
 * 写入权限规则是整节的支点：分析器对 L4 与事实库没有直接写入权限，只有印刷线索例外。
 * 它产生候选与 advisory，不产生裁定，因此它的误差不会绕过人工裁定。
 */
import { isProvenance, type Entry, type Provenance } from './entry.js';
import type { VersionRecord, VersionScope } from './version.js';
import { isIsoDate } from './facts.js';

// ---------------------------------------------------------------- 变更订阅

export interface Change {
  kind: string;
  id: string;
  key: string;
  /**
   * `version`：条目记录产生了一个新版本，`scope` 说明变化范围。
   * `added` 与 `fingerprint` 是版本历史出现之前的写法，旧日志中仍然存在，不再新写。
   */
  what: 'version' | 'status' | 'source-added' | 'added' | 'fingerprint';
  at: string;
  /** 产生这条记录的那一次 commit。重新执行同一次 commit 时据此不重复追加。 */
  batch?: string;
  /** `what: 'version'` 时：新版本与上一版。 */
  version?: string;
  previous?: string;
  scope?: VersionScope;
}

/** 新版本对应的变更记录。补记的版本不是一次变化，不产生记录。 */
export function versionChanges(records: readonly VersionRecord[]): Change[] {
  return records
    .filter((r) => !r.backfill)
    .map((r) => ({
      kind: r.kind,
      id: r.id,
      key: r.key,
      what: 'version' as const,
      at: r.at,
      version: r.version,
      ...(r.previous ? { previous: r.previous } : {}),
      scope: r.scope,
      ...(r.batch ? { batch: r.batch } : {}),
    }));
}

// ---------------------------------------------------------------- 候选入口

/** 事实类候选。与内容类候选使用不同的队列（§10.1）：裁定者不同，错误的代价也不同。 */
export type FactNomination =
  | { type: 'fact'; subject: string; attribute: string; value: string; from: string; to?: string | null }
  | { type: 'entity-link'; name: string; entityId: string }
  | { type: 'advisory'; id: string; text: string; from?: string; fact?: string };

export interface Nominated {
  n: FactNomination;
  /** 依据必须能够写出。无法写出依据的不是候选，而是推测。 */
  basis: string;
  provenance: Provenance;
  evidence: string;
  at: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** 不可信的候选输入进入队列前先校验形状。 */
export function isNomination(value: unknown): value is Omit<Nominated, 'at'> {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  if (!text(item.basis) || !text(item.evidence) || !isProvenance(item.provenance)) return false;
  if (!item.n || typeof item.n !== 'object') return false;
  const n = item.n as Record<string, unknown>;
  if (n.type === 'advisory') return text(n.id) && text(n.text) && (n.from === undefined || isIsoDate(n.from)) && (n.fact === undefined || text(n.fact));
  if (n.type === 'entity-link') return text(n.name) && text(n.entityId);
  if (n.type === 'fact') {
    return text(n.subject) && text(n.attribute) && text(n.value) && isIsoDate(n.from) && (n.to === undefined || n.to === null || (isIsoDate(n.to) && n.to > n.from));
  }
  return false;
}

/** 证据决定候选的可见性；advisory 的目标也必须在范围内。 */
export function nominationInScope(item: Pick<Nominated, 'n' | 'evidence'>, ids: ReadonlySet<string>): boolean {
  return ids.has(item.evidence) && (item.n.type !== 'advisory' || ids.has(item.n.id));
}

/**
 * 呈现顺序：按依据强度排序，强的在前，`model:*` 排在最后。
 * 整页级抽取的误配率为两位数（17 至 27 个百分点），与逐条查看的 0 至 1 个百分点相差一个数量级。
 * 混在同一批中呈现，裁定者会以同一速度浏览。
 */
const RANK: Record<string, number> = { printed: 0, human: 1, derived: 2, ocr: 3, 'model:per-item': 4, 'model:page-transcription': 5 };
export function sortNominations(ns: readonly Nominated[]): Nominated[] {
  return [...ns].sort((a, b) => (RANK[a.provenance] ?? 9) - (RANK[b.provenance] ?? 9));
}

// ---------------------------------------------------------------- advisory 槽位

/**
 * 反查提及：事实变更后，找出哪些资源提及了它。
 * 成本随语料线性增长（§12.10），因此只在声明了 `mentions` 的 kind 上运行。
 * 产出的是警示候选，不是 advisory：分析器没有直接写入权限。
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
 * advisory 的精度要求高于召回（§12.9）。误报过多时 Agent 会一律忽略，正确的警示随之失效。
 * 因此低置信度的候选只进入队列，不随条目返回，代价是漏报。
 */
export function admissibleAdvisory(n: Nominated): boolean {
  return n.provenance === 'printed' || n.provenance === 'human';
}
