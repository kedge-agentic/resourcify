/**
 * 版本：对象 id 永久不变，条目记录的每一次变化留下一个不可变的版本。
 *
 * 版本 id 不透明（`ver_` + ULID），不编码序号，也不编码内容。序号会诱导引用方推算「下一版」，
 * 内容摘要会把「同一份内容」与「同一个版本」混为一谈：回退到旧内容也是一次新的变化，它得到新的版本 id。
 *
 * 历史只追加、是事实之源；条目文件只是现行视图。这里只有比较与生成规则，读写由存储层负责。
 */
import type { Entry } from './entry.js';
import { ulid, type MintOptions } from './kind.js';

export const VERSION_PREFIX = 'ver_';

/** 版本的变化范围。`content` 指指纹变了；`metadata` 指指纹未变而记录的其他字段变了（标题、出处、来源）。 */
export type VersionScope = 'added' | 'content' | 'metadata';

/** 历史中的一行。写入后不再修改。 */
export interface VersionRecord {
  at: string;
  kind: string;
  id: string;
  key: string;
  version: string;
  /** 上一版。第一版没有。 */
  previous?: string;
  scope: VersionScope;
  fingerprint: string;
  /** 这一版的完整记录，不含 `version` 字段本身。 */
  entry: Entry;
  /** 产生这一版的那一次 commit。重新执行时据此补写变更记录。 */
  batch?: string;
  /** 历史出现之前已经存在的条目，在首次写入时补记。它的 `at` 是补记时刻，不是条目产生的时刻。 */
  backfill?: true;
}

export function isVersionId(s: string): boolean {
  return s.startsWith(VERSION_PREFIX) && s.length > VERSION_PREFIX.length;
}

export function mintVersion(opts: MintOptions = {}): string {
  return VERSION_PREFIX + ulid(opts);
}

/** 去掉 `version` 字段：版本 id 不是记录内容的一部分，比较时不能计入。 */
export function bareEntry(e: Entry): Entry {
  const { version: _drop, ...rest } = e;
  return rest;
}

/** 键按字典序排列的序列化。同一份记录无论字段顺序如何，结果都相同。 */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sameRecord(a: Entry, b: Entry): boolean {
  return canonical(bareEntry(a)) === canonical(bareEntry(b));
}

/** 每个 id 的最新一版。历史按追加顺序读出，后出现的覆盖先出现的。 */
export function latestVersions(history: readonly VersionRecord[]): Map<string, VersionRecord> {
  const out = new Map<string, VersionRecord>();
  for (const r of history) out.set(r.id, r);
  return out;
}

export interface VersionPlan {
  /** 需要追加到历史的记录，按输入顺序。 */
  records: VersionRecord[];
  /** 带上现行版本 id 的条目，与输入一一对应。 */
  entries: Entry[];
}

/**
 * 为一批将要写入的条目确定版本。
 *
 * 与最新一版逐字段相同的条目沿用原版本 id；不同的（包括回退到更早的内容）得到新版本。
 * `existing` 是写入之前的现行条目：其中没有任何历史的，先补记一版，使历史从此完整。
 */
export function planVersions(
  latest: ReadonlyMap<string, VersionRecord>,
  existing: readonly Entry[],
  incoming: readonly Entry[],
  opts: { at: string; batch?: string; mint?: () => string },
): VersionPlan {
  const mint = opts.mint ?? (() => mintVersion({ now: () => Date.parse(opts.at) || Date.now() }));
  const known = new Map(latest);
  const records: VersionRecord[] = [];
  const add = (r: VersionRecord): VersionRecord => {
    records.push(r);
    known.set(r.id, r);
    return r;
  };
  for (const e of existing) {
    if (known.has(e.id)) continue;
    const bare = bareEntry(e);
    add({ at: opts.at, kind: e.kind, id: e.id, key: e.key, version: e.version && isVersionId(e.version) ? e.version : mint(), scope: 'added', fingerprint: e.fingerprint, entry: bare, backfill: true });
  }
  const entries = incoming.map((e) => {
    const prev = known.get(e.id);
    if (prev && sameRecord(prev.entry, e)) return { ...bareEntry(e), version: prev.version };
    const scope: VersionScope = !prev ? 'added' : prev.fingerprint === e.fingerprint ? 'metadata' : 'content';
    const bare = bareEntry(e);
    const r = add({
      at: opts.at,
      kind: e.kind,
      id: e.id,
      key: e.key,
      version: mint(),
      ...(prev ? { previous: prev.version } : {}),
      scope,
      fingerprint: e.fingerprint,
      entry: bare,
      ...(opts.batch ? { batch: opts.batch } : {}),
    });
    return { ...bare, version: r.version };
  });
  return { records, entries };
}
