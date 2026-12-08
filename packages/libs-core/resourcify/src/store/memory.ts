/**
 * 内存中的注册表，`Store` 的第二个实现。
 *
 * 两个用途：用例层的测试不写入文件系统；证明端口确实与后端无关（对象存储、数据库按同一形状实现）。
 * 逻辑路径与文件系统实现一一对应，因此 `index://` 的 URI 在两个后端上相同。
 */
import { fingerprint, type KindSpec } from '../domain/kind.js';
import { compareKey, type Entry } from '../domain/entry.js';
import { EMPTY_CLOSURE, type Closure, type Marks, type Relation } from '../domain/companion.js';
import type { PendingFile } from '../domain/adjudicate.js';
import { EMPTY_LAYER, type Coverage, type EntryLayer, type Miss, type Nomination } from '../domain/findability.js';
import { emptyKg, type Kg } from '../domain/facts.js';
import type { Manifest } from '../domain/manifest.js';
import type { Proposal } from '../domain/proposal.js';
import type { Change, Nominated } from '../domain/support.js';
import type { Dismissal, Doc, DocCodec, EntriesDoc, IndexDoc, Log, ResolvedFile, StagingFile, Rejection, Store, Unlock } from './store.js';
import { byShard, entriesFile, extensionPath, renderIndex, shardOf } from './layout.js';

const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

export class MemoryStore implements Store {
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

  /** 逻辑路径到文档的映射。与文件系统布局同名，便于对照。 */
  private readonly docs = new Map<string, unknown>();
  private readonly logs = new Map<string, unknown[]>();

  constructor(specs?: Record<string, KindSpec>, readonly root = 'memory://') {
    if (specs) this.docs.set('kinds.json', clone(specs));
    this.manifest = this.file<Manifest | undefined>('resourcify.json', () => undefined);
    this.proposals = this.file<Proposal[]>('_pending/proposals.json', () => []);
    this.dismissed = this.file<Dismissal[]>('_decisions/dismissed.json', () => []);
    this.rejections = this.jsonl<Rejection>('_decisions/rejections.jsonl');
    this.relations = this.file<Relation[]>('relations.json', () => []);
    this.marks = this.file<Marks>('marks.json', () => ({}));
    this.closure = this.file<Closure>('_derived/closure.json', () => EMPTY_CLOSURE);
    this.nominations = this.file<Nomination[]>('entry/nominations.json', () => []);
    this.adopted = this.file<Nomination[]>('entry/adopted.json', () => []);
    this.layer = this.file<EntryLayer>('_derived/entry.json', () => EMPTY_LAYER);
    this.coverage = this.file<Coverage>('coverage.json', () => ({ scenarios: [] }));
    this.misses = this.jsonl<Miss>('entry/misses.jsonl');
    this.kg = this.file<Kg>('kg/store.json', emptyKg);
    this.factQueue = this.file<Nominated[]>('_pending/facts.json', () => []);
    this.changes = this.jsonl<Change>('_changes/log.jsonl');
  }

  /** 内存实现不落盘，不使用磁盘形状。 */
  doc<T>(rel: string, fallback: () => T, _codec?: DocCodec<T>): Doc<T> {
    return this.file<T>(extensionPath(rel), fallback);
  }

  log<T extends { at: string }>(rel: string): Log<T> {
    return this.jsonl<T>(extensionPath(rel));
  }

  private file<T>(path: string, fallback: () => T): Doc<T> {
    return {
      read: async () => (this.docs.has(path) ? clone(this.docs.get(path) as T) : fallback()),
      write: async (v) => void this.docs.set(path, clone(v)),
    };
  }

  private jsonl<T extends { at: string }>(path: string): Log<T> {
    return {
      append: async (items) => void this.logs.set(path, [...(this.logs.get(path) ?? []), ...clone([...items])]),
      read: async (since) => ((this.logs.get(path) ?? []) as T[]).filter((c) => !since || c.at >= since).map(clone),
    };
  }

  private held?: { owner: string; at: number };

  /** 释放时核对持有者：被接管之后，旧持有者不得删掉新持有者的锁。 */
  async lock(owner: string, staleAfterMs = 10 * 60 * 1000): Promise<Unlock> {
    if (this.held && Date.now() - this.held.at < staleAfterMs) {
      throw new Error(`注册表正被 ${this.held.owner} 写入。同一时刻只允许一个写入者。`);
    }
    const mine = { owner, at: Date.now() };
    this.held = mine;
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      if (this.held === mine) this.held = undefined;
    };
  }

  async kinds(): Promise<Record<string, KindSpec>> {
    const specs = this.docs.get('kinds.json') as Record<string, KindSpec> | undefined;
    if (!specs) throw new Error(`${this.root}kinds.json 不存在。该实例尚未声明产出哪几种资源，请通过 add-kind 声明。`);
    return clone(specs);
  }

  async declareKinds(specs: Record<string, KindSpec>): Promise<void> {
    this.docs.set('kinds.json', clone(specs));
  }

  private shards(prefix: string): string[] {
    return [...this.docs.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  entries(kind: string): EntriesDoc {
    const prefix = `${kind}/entries/`;
    return {
      read: async () => this.shards(prefix).flatMap((k) => clone((this.docs.get(k) as { entries: Entry[] }).entries)),
      write: async (entries, extractorVersion) => {
        for (const k of this.shards(prefix)) this.docs.delete(k); // 先清空，再写入
        const shards = byShard(entries);
        for (const [shard, list] of shards) this.docs.set(`${prefix}${shard}.json`, clone(entriesFile(kind, list, extractorVersion)));
        return shards.size;
      },
      upsert: async (entry, extractorVersion) => {
        const shard = shardOf(entry.key);
        const key = `${prefix}${shard}.json`;
        const current = (this.docs.get(key) as { entries: Entry[] } | undefined)?.entries ?? [];
        const rest = current.filter((e) => e.id !== entry.id && e.key !== entry.key);
        this.docs.set(key, clone(entriesFile(kind, [...rest, entry].sort(compareKey), extractorVersion)));
        return { shard, created: rest.length === current.length };
      },
    };
  }

  index(kind: string): IndexDoc {
    const prefix = `${kind}/index/`;
    return {
      build: async (entries) => {
        for (const k of this.shards(prefix)) this.docs.delete(k);
        const shards = byShard(entries);
        for (const [shard, list] of shards) this.docs.set(`${prefix}${shard}.tsv`, renderIndex(list));
        return shards.size;
      },
      upsert: async (entry, all) => {
        const shard = shardOf(entry.key);
        const siblings = all.filter((e) => shardOf(e.key) === shard);
        this.docs.set(`${prefix}${shard}.tsv`, renderIndex([...siblings].sort(compareKey)));
        return shard;
      },
      files: async () => this.shards(prefix).map((k) => k.slice(prefix.length)),
      file: async (path) => (this.docs.get(`${prefix}${path}`) as string | undefined) ?? null,
    };
  }

  staging(kind: string): Doc<StagingFile | undefined> {
    return this.file<StagingFile | undefined>(`_staging/${kind}.json`, () => undefined);
  }
  async stagingFingerprint(kind: string): Promise<string | undefined> {
    const s = this.docs.get(`_staging/${kind}.json`);
    return s === undefined ? undefined : fingerprint(JSON.stringify(s));
  }
  resolved(kind: string): Doc<ResolvedFile | undefined> {
    return this.file<ResolvedFile | undefined>(`_staging/${kind}.resolved.json`, () => undefined);
  }
  minted(kind: string): Doc<Record<string, string>> {
    return this.file<Record<string, string>>(`_staging/${kind}.minted.json`, () => ({}));
  }
  pending(kind: string): Doc<PendingFile | undefined> {
    return this.file<PendingFile | undefined>(`_pending/${kind}.json`, () => undefined);
  }

  async report(kind: string, text: string, at: string): Promise<string> {
    const p = `_reports/${kind}-${at.replace(/[:.]/g, '-')}.md`;
    this.docs.set(p, text);
    return `${this.root}${p}`;
  }
  async decision(name: string, report: unknown, at: string): Promise<string> {
    const p = `_decisions/${name}-${at.replace(/[:.]/g, '-')}.json`;
    this.docs.set(p, clone(report));
    return `${this.root}${p}`;
  }
}
