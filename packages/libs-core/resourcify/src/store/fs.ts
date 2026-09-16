/**
 * 文件系统中的注册表，`Store` 的文件系统实现。布局只在这一个文件中定义。
 *
 * ```
 * <root>/kinds.json                    该实例产出哪几种资源（归产出方，不归框架）
 * <root>/<kind>/entries/<分片>.json     条目全文
 * <root>/<kind>/index/<分片>.tsv        第一列永远是 id · 第二列是 key · 索引不包含正文
 * <root>/_staging/<kind>[.resolved|.minted].json
 * <root>/_pending/<kind>.json · _pending/facts.json
 * <root>/_reports/ · _decisions/ · _derived/ · _changes/
 * <root>/relations.json · marks.json · coverage.json · kg/store.json · entry/*
 * ```
 *
 * ponytail: 同步的 fs 调用包装为 Promise。注册表是文件，读取耗时为毫秒级；性能不足时换用 `fs/promises`，接口不变。
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fingerprint, type KindSpec } from '../domain/kind.js';
import type { Entry } from '../domain/entry.js';
import { EMPTY_CLOSURE, type Closure, type Marks, type Relation } from '../domain/companion.js';
import type { PendingFile } from '../domain/adjudicate.js';
import { EMPTY_LAYER, type Coverage, type EntryLayer, type Miss, type Nomination } from '../domain/findability.js';
import { emptyKg, type Kg } from '../domain/facts.js';
import type { Manifest } from '../domain/manifest.js';
import type { Proposal } from '../domain/proposal.js';
import type { Change, Nominated } from '../domain/support.js';
import type { Dismissal, Doc, EntriesDoc, IndexDoc, Log, ResolvedFile, StagingFile, Rejection, Store, Unlock } from './store.js';
import { byShard, entriesFile, renderIndex, shardOf } from './layout.js';

export { shardOf } from './layout.js';

/** 原件的字节指纹。它回答「是否为同一份材料」，不回答「内容是否修改」。 */
export function byteFingerprint(path: string): { hash: string; extent: number } {
  return { hash: createHash('sha256').update(readFileSync(path)).digest('hex'), extent: statSync(path).size };
}

const readJson = <T>(p: string): T | undefined => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : undefined);

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text.endsWith('\n') ? text : `${text}\n`);
}

function walk(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue; // .DS_Store 等隐藏文件不是产物
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

const stamp = (at: string): string => at.replace(/[:.]/g, '-');

export class FsStore implements Store {
  readonly manifest: Doc<Manifest | undefined>;
  readonly proposals: Doc<Proposal[]>;
  readonly dismissed: Doc<Dismissal[]>;
  readonly rejections: Log<Rejection>;
  readonly relations: Doc<Relation[]>;
  readonly marks: Doc<Marks>;
  readonly closure: Doc<Closure>;
  readonly nominations: Doc<Nomination[]>;
  readonly adopted: Doc<Nomination[]>;
  readonly layer: Doc<EntryLayer>;
  readonly coverage: Doc<Coverage>;
  readonly misses: Log<Miss>;
  readonly kg: Doc<Kg>;
  readonly factQueue: Doc<Nominated[]>;
  readonly changes: Log<Change>;

  constructor(readonly root: string) {
    this.manifest = this.doc<Manifest | undefined>('resourcify.json', () => undefined);
    this.proposals = this.doc<Proposal[]>(join('_pending', 'proposals.json'), () => [], (v) => ({ schema: 'resourcify/proposals/1', proposals: v }), (r: { proposals: Proposal[] }) => r.proposals);
    this.dismissed = this.doc<Dismissal[]>(join('_decisions', 'dismissed.json'), () => [], (v) => ({ schema: 'resourcify/dismissed/1', dismissed: v }), (r: { dismissed: Dismissal[] }) => r.dismissed);
    this.rejections = this.log<Rejection>(join('_decisions', 'rejections.jsonl'));
    this.relations = this.doc('relations.json', () => [], (v) => ({ schema: 'resourcify/relations/1', relations: v }), (r: { relations: Relation[] }) => r.relations);
    this.marks = this.doc<Marks>('marks.json', () => ({}));
    this.closure = this.doc<Closure>(
      join('_derived', 'closure.json'),
      () => EMPTY_CLOSURE,
      (v) => ({ schema: 'resourcify/closure/1', ...v }),
      (r: Partial<Closure>) => ({ superseded: r.superseded ?? {}, corrected: r.corrected ?? {}, conflicts: r.conflicts ?? {} }),
    );
    this.nominations = this.doc<Nomination[]>(join('entry', 'nominations.json'), () => []);
    this.adopted = this.doc<Nomination[]>(join('entry', 'adopted.json'), () => []);
    this.layer = this.doc<EntryLayer>(join('_derived', 'entry.json'), () => EMPTY_LAYER);
    this.coverage = this.doc<Coverage>('coverage.json', () => ({ scenarios: [] }));
    this.misses = this.log<Miss>(join('entry', 'misses.jsonl'));
    this.kg = this.doc<Kg>(join('kg', 'store.json'), emptyKg, (v) => ({ schema: 'resourcify/kg/1', ...v }), (r: Kg) => ({ facts: r.facts ?? [], entities: r.entities ?? [] }));
    this.factQueue = this.doc<Nominated[]>(join('_pending', 'facts.json'), () => [], (v) => ({ schema: 'resourcify/fact-queue/1', nominations: v }), (r: { nominations: Nominated[] }) => r.nominations);
    this.changes = this.log<Change>(join('_changes', 'log.jsonl'));
  }

  private doc<T>(rel: string, fallback: () => T, wrap: (v: T) => unknown = (v) => v, unwrap: (raw: never) => T = (r) => r as T): Doc<T> {
    const p = join(this.root, rel);
    return {
      read: async () => {
        const raw = readJson<never>(p);
        return raw === undefined ? fallback() : unwrap(raw);
      },
      write: async (v) => writeJson(p, wrap(v)),
    };
  }

  private log<T extends { at: string }>(rel: string): Log<T> {
    const p = join(this.root, rel);
    return {
      append: async (items) => {
        if (!items.length) return;
        mkdirSync(dirname(p), { recursive: true });
        appendFileSync(p, `${items.map((c) => JSON.stringify(c)).join('\n')}\n`);
      },
      read: async (since) => {
        if (!existsSync(p)) return [];
        return readFileSync(p, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as T)
          .filter((c) => !since || c.at >= since);
      },
    };
  }

  /**
   * 取得写入锁。
   *
   * 用 `wx` 独占创建，不用「先读再写」：后者在两个进程同时看到锁不存在时会双双写入，
   * 于是两个写入者都以为自己独占。独占创建把判断与写入合成一步，由文件系统保证。
   *
   * 释放时先核对持有者令牌。此前的实现无条件删除，因此一把被接管的旧锁在旧持有者退出时
   * 会把新持有者的锁一并删掉，第三个写入者随即进入。
   */
  async lock(owner: string, staleAfterMs = 10 * 60 * 1000): Promise<Unlock> {
    const p = join(this.root, '_lock');
    mkdirSync(this.root, { recursive: true });
    const token = `${owner}#${process.pid}#${Math.random().toString(36).slice(2, 10)}`;
    const mine = JSON.stringify({ owner, token, at: new Date().toISOString() }, null, 2);

    const take = (): boolean => {
      try {
        writeFileSync(p, mine, { flag: 'wx' });
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        return false;
      }
    };

    if (!take()) {
      const held = readJson<{ owner: string; token: string; at: string }>(p);
      const age = held ? Date.now() - Date.parse(held.at) : Number.POSITIVE_INFINITY;
      if (held && age < staleAfterMs) {
        throw new Error(`注册表正被 ${held.owner} 写入（自 ${held.at}）。同一时刻只允许一个写入者。`);
      }
      // 超时的锁视为持有它的进程已经消失。接管时把这件事说出来，而不是静默继续。
      process.stderr.write(`接管一把已失效的锁：此前的持有者 ${held?.owner ?? '未知'} 自 ${held?.at ?? '未知时间'} 起未释放。\n`);
      rmSync(p, { force: true });
      if (!take()) throw new Error('接管失效的锁时被另一个写入者抢先。请重试。');
    }

    let released = false;
    return async () => {
      if (released) return;
      released = true;
      // 只删自己那一把：这把锁可能已经被接管，此时文件属于另一个写入者。
      if (readJson<{ token?: string }>(p)?.token === token) rmSync(p, { force: true });
    };
  }

  async kinds(): Promise<Record<string, KindSpec>> {
    const p = join(this.root, 'kinds.json');
    const specs = readJson<Record<string, KindSpec>>(p);
    if (!specs) throw new Error(`${p} 不存在。该实例尚未声明产出哪几种资源，请通过 add-kind 声明。`);
    return specs;
  }

  async declareKinds(specs: Record<string, KindSpec>): Promise<void> {
    writeJson(join(this.root, 'kinds.json'), specs);
  }

  entries(kind: string): EntriesDoc {
    const dir = join(this.root, kind, 'entries');
    return {
      read: async () => walk(dir, '.json').flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')) as { entries: Entry[] }).entries),
      write: async (entries, extractorVersion) => {
        rmSync(dir, { recursive: true, force: true }); // 产出目录由这里独占：先清空，再写入
        const shards = byShard(entries);
        for (const [shard, list] of shards) writeJson(join(dir, `${shard}.json`), entriesFile(kind, list, extractorVersion));
        return shards.size;
      },
      upsert: async (entry, extractorVersion) => {
        const shard = shardOf(entry.key);
        const file = join(dir, `${shard}.json`);
        const current = readJson<{ entries: Entry[] }>(file)?.entries ?? [];
        const rest = current.filter((e) => e.id !== entry.id && e.key !== entry.key);
        writeJson(file, entriesFile(kind, [...rest, entry].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), extractorVersion));
        return { shard, created: rest.length === current.length };
      },
    };
  }

  index(kind: string): IndexDoc {
    const dir = join(this.root, kind, 'index');
    return {
      build: async (entries) => {
        rmSync(dir, { recursive: true, force: true });
        const shards = byShard(entries);
        for (const [shard, list] of shards) writeText(join(dir, `${shard}.tsv`), renderIndex(list));
        return shards.size;
      },
      upsert: async (entry, all) => {
        const shard = shardOf(entry.key);
        const siblings = all.filter((e) => shardOf(e.key) === shard);
        writeText(join(dir, `${shard}.tsv`), renderIndex([...siblings].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))));
        return shard;
      },
      files: async () => walk(dir, '.tsv').map((p) => relative(dir, p).split(sep).join('/')),
      // 路径必须受到限制：注册表目录中还有 `_staging` 与裁定记录。
      file: async (path) => {
        const full = normalize(join(dir, path));
        if (!full.startsWith(dir + sep) || !existsSync(full) || !statSync(full).isFile()) return null;
        return readFileSync(full, 'utf8');
      },
    };
  }

  staging(kind: string): Doc<StagingFile | undefined> {
    return this.doc<StagingFile | undefined>(join('_staging', `${kind}.json`), () => undefined);
  }
  async stagingFingerprint(kind: string): Promise<string | undefined> {
    const p = join(this.root, '_staging', `${kind}.json`);
    return existsSync(p) ? fingerprint(readFileSync(p, 'utf8')) : undefined;
  }
  resolved(kind: string): Doc<ResolvedFile | undefined> {
    return this.doc<ResolvedFile | undefined>(join('_staging', `${kind}.resolved.json`), () => undefined);
  }
  minted(kind: string): Doc<Record<string, string>> {
    return this.doc<Record<string, string>>(join('_staging', `${kind}.minted.json`), () => ({}), (ids) => ({ schema: 'resourcify/minted/1', kind, ids }), (r: { ids: Record<string, string> }) => r.ids);
  }
  pending(kind: string): Doc<PendingFile | undefined> {
    return this.doc<PendingFile | undefined>(join('_pending', `${kind}.json`), () => undefined);
  }

  async report(kind: string, text: string, at: string): Promise<string> {
    const p = join(this.root, '_reports', `${kind}-${stamp(at)}.md`);
    writeText(p, text);
    return p;
  }
  async decision(name: string, report: unknown, at: string): Promise<string> {
    const p = join(this.root, '_decisions', `${name}-${stamp(at)}.json`);
    writeJson(p, report);
    return p;
  }
}
