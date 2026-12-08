/**
 * 条目写入的版本记录。两个存储实现共用这一层，因此「每一次变化都留下一版」不依赖调用方记得去做。
 *
 * 顺序：先追加历史，再写条目。两步之间崩溃时，历史已有这一版而条目文件仍是旧的；重新写入同一批条目时
 * 它们与最新一版相同，沿用已有的版本 id，不会重复记录。反过来的顺序会留下没有历史的现行条目。
 */
import type { Entry } from '../domain/entry.js';
import { latestVersions, planVersions, type VersionRecord } from '../domain/version.js';
import type { EntriesDoc, Log, WriteOptions } from './store.js';

/** 不记版本的原始读写。只在存储实现内部使用。 */
export interface RawEntries {
  read(): Promise<Entry[]>;
  replace(entries: readonly Entry[], extractorVersion?: string): Promise<number>;
  put(entry: Entry, extractorVersion?: string): Promise<{ shard: string; created: boolean }>;
}

export const historyPath = (kind: string): string => `${kind}/history.jsonl`;

export function versioned(raw: RawEntries, history: Log<VersionRecord>): EntriesDoc {
  const plan = async (incoming: readonly Entry[], opts: WriteOptions) => {
    const at = opts.at ?? new Date().toISOString();
    const result = planVersions(latestVersions(await history.read()), await raw.read(), incoming, { at, batch: opts.batch });
    if (result.records.length) await history.append(result.records);
    return { entries: result.entries, versions: result.records.filter((r) => !r.backfill) };
  };
  return {
    read: () => raw.read(),
    write: async (entries, opts = {}) => {
      const { entries: stamped, versions } = await plan(entries, opts);
      return { shards: await raw.replace(stamped, opts.extractorVersion), versions };
    },
    upsert: async (entry, opts = {}) => {
      const { entries: [stamped], versions } = await plan([entry], opts);
      return { ...(await raw.put(stamped, opts.extractorVersion)), version: stamped.version as string, recorded: versions[0] };
    },
    history: async (id) => {
      const all = await history.read();
      return id === undefined ? all : all.filter((r) => r.id === id);
    },
  };
}
