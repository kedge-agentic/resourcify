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
import { appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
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

export { shardOf } from './layout.js';

/** 原件的字节指纹。它回答「是否为同一份材料」，不回答「内容是否修改」。 */
export function byteFingerprint(path: string): { hash: string; extent: number } {
  return { hash: createHash('sha256').update(readFileSync(path)).digest('hex'), extent: statSync(path).size };
}

const readJson = <T>(p: string): T | undefined => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : undefined);

/** 唯一的临时名后缀。同一目录下的临时文件与正式文件同盘，rename 才是原子的。 */
const tmpName = (path: string): string => `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * 原子写入：先写临时文件，再 rename 覆盖。读者要么读到旧的一份，要么读到新的一份，
 * 不会读到写了一半的文件；写入中途失败时旧文件保持不变。
 */
function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = tmpName(path);
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export function writeJson(path: string, value: unknown): void {
  writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(path: string, text: string): void {
  writeAtomic(path, text.endsWith('\n') ? text : `${text}\n`);
}

/**
 * 整个目录的替换。新内容先完整写入 `<dir>.next`，再依次 `dir → dir.prev`、`dir.next → dir`、
 * 删除 `dir.prev`。写入新内容时失败，现行目录不动；两次 rename 之间崩溃时，`liveDir` 读取
 * `dir.prev`。与之并发的读者经 `readDir` 读取，保证读到的是某一份完整的目录。
 */
function replaceDir(dir: string, fill: (into: string) => void): void {
  recoverDir(dir);
  const next = `${dir}.next`;
  const prev = `${dir}.prev`;
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next, { recursive: true });
  try {
    fill(next);
  } catch (e) {
    rmSync(next, { recursive: true, force: true });
    throw e;
  }
  rmSync(prev, { recursive: true, force: true });
  if (existsSync(dir)) renameSync(dir, prev);
  renameSync(next, dir);
  rmSync(prev, { recursive: true, force: true });
}

/** 上一次替换在两次 rename 之间中断：把 `dir.prev` 放回原位，再继续写入。 */
function recoverDir(dir: string): void {
  if (!existsSync(dir) && existsSync(`${dir}.prev`)) renameSync(`${dir}.prev`, dir);
}

/** 读者使用的目录。现行目录不存在而 `dir.prev` 存在时，读取后者：那是替换中断前的完整内容。 */
function liveDir(dir: string): string {
  return !existsSync(dir) && existsSync(`${dir}.prev`) ? `${dir}.prev` : dir;
}

function walk(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue; // .DS_Store 等隐藏文件不是产物
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * 读取一个会被整体替换的目录，得到某一份完整的内容。
 *
 * 读者不取写锁。列出文件名之后，写入者可能把目录改名为 `dir.prev`、换上新目录，于是读取
 * 文件得到 ENOENT，或者前一半文件来自旧目录、后一半来自新目录。这里在读取前后各取一次
 * 目录的 inode：改名保留 inode，换上的新目录 inode 不同。前后不一致或中途出现 ENOENT 时重读。
 * `dir` 与 `dir.prev` 都不存在时，该目录尚未发布过内容（`dir.next` 可能正在首次写入），返回 empty。
 */
function readDir<T>(dir: string, read: (live: string) => T, empty: T): T {
  let last: unknown;
  for (let i = 0; i < 200; i++) {
    const live = liveDir(dir);
    try {
      const before = statSync(live).ino;
      const out = read(live);
      if (statSync(live).ino === before) return out;
    } catch (e) {
      if (!isMissing(e)) throw e;
      last = e;
      if (!existsSync(dir) && !existsSync(`${dir}.prev`)) return empty;
    }
  }
  throw last ?? new Error(`${dir} 在读取期间持续被替换，未能读到一份完整的内容。`);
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
    this.manifest = this.file<Manifest | undefined>('resourcify.json', () => undefined);
    this.proposals = this.file<Proposal[]>(join('_pending', 'proposals.json'), () => [], (v) => ({ schema: 'resourcify/proposals/1', proposals: v }), (r: { proposals: Proposal[] }) => r.proposals);
    this.dismissed = this.file<Dismissal[]>(join('_decisions', 'dismissed.json'), () => [], (v) => ({ schema: 'resourcify/dismissed/1', dismissed: v }), (r: { dismissed: Dismissal[] }) => r.dismissed);
    this.rejections = this.jsonl<Rejection>(join('_decisions', 'rejections.jsonl'));
    this.relations = this.file<Relation[]>('relations.json', () => [], (v) => ({ schema: 'resourcify/relations/1', relations: v }), (r: { relations: Relation[] }) => r.relations);
    this.marks = this.file<Marks>('marks.json', () => ({}));
    this.closure = this.file<Closure>(
      join('_derived', 'closure.json'),
      () => EMPTY_CLOSURE,
      (v) => ({ schema: 'resourcify/closure/1', ...v }),
      (r: Partial<Closure>) => ({ superseded: r.superseded ?? {}, ambiguous: r.ambiguous ?? {}, corrected: r.corrected ?? {}, conflicts: r.conflicts ?? {} }),
    );
    this.nominations = this.file<Nomination[]>(join('entry', 'nominations.json'), () => []);
    this.adopted = this.file<Nomination[]>(join('entry', 'adopted.json'), () => []);
    this.layer = this.file<EntryLayer>(join('_derived', 'entry.json'), () => EMPTY_LAYER);
    this.coverage = this.file<Coverage>('coverage.json', () => ({ scenarios: [] }));
    this.misses = this.jsonl<Miss>(join('entry', 'misses.jsonl'));
    this.kg = this.file<Kg>(join('kg', 'store.json'), emptyKg, (v) => ({ schema: 'resourcify/kg/1', ...v }), (r: Kg) => ({ facts: r.facts ?? [], entities: r.entities ?? [] }));
    this.factQueue = this.file<Nominated[]>(join('_pending', 'facts.json'), () => [], (v) => ({ schema: 'resourcify/fact-queue/1', nominations: v }), (r: { nominations: Nominated[] }) => r.nominations);
    this.changes = this.jsonl<Change>(join('_changes', 'log.jsonl'));
  }

  doc<T>(rel: string, fallback: () => T, codec?: DocCodec<T>): Doc<T> {
    return this.file<T>(extensionPath(rel), fallback, codec?.wrap, codec?.unwrap);
  }

  log<T extends { at: string }>(rel: string): Log<T> {
    return this.jsonl<T>(extensionPath(rel));
  }

  private file<T>(rel: string, fallback: () => T, wrap: (v: T) => unknown = (v) => v, unwrap: (raw: never) => T = (r) => r as T): Doc<T> {
    const p = join(this.root, rel);
    return {
      read: async () => {
        const raw = readJson<never>(p);
        return raw === undefined ? fallback() : unwrap(raw);
      },
      write: async (v) => writeJson(p, wrap(v)),
    };
  }

  /**
   * 追加式日志，每行一条 JSON。
   *
   * 追加途中崩溃会在末尾留下不完整的一行。读取时只容忍这一种情况：末尾没有换行且无法解析的
   * 一行被忽略，下一次追加前截掉它；末尾没有换行但能完整解析的一行保留，追加时先补换行。
   * 中间的行损坏说明文件被改动过，照常报错。
   */
  private jsonl<T extends { at: string }>(rel: string): Log<T> {
    const p = join(this.root, rel);
    const parseTail = (text: string): { lines: string[]; partial?: string } => {
      const lines = text.split('\n');
      const last = lines.pop() ?? '';
      if (!last) return { lines };
      try {
        JSON.parse(last);
        return { lines: [...lines, last] };
      } catch {
        return { lines, partial: last };
      }
    };
    return {
      append: async (items) => {
        if (!items.length) return;
        mkdirSync(dirname(p), { recursive: true });
        let lead = '';
        if (existsSync(p)) {
          const raw = readFileSync(p);
          if (raw.length && raw[raw.length - 1] !== 0x0a) {
            if (parseTail(raw.toString('utf8')).partial === undefined) lead = '\n';
            else truncateSync(p, raw.lastIndexOf(0x0a) + 1);
          }
        }
        appendFileSync(p, `${lead}${items.map((c) => JSON.stringify(c)).join('\n')}\n`);
      },
      read: async (since) => {
        if (!existsSync(p)) return [];
        return parseTail(readFileSync(p, 'utf8'))
          .lines.filter(Boolean)
          .map((l) => JSON.parse(l) as T)
          .filter((c) => !since || c.at >= since);
      },
    };
  }

  /**
   * 取得写入锁。
   *
   * 锁文件连同内容一步建立：先把内容写进临时文件，再 `link` 到锁的路径。`link` 在目标已存在
   * 时失败，判断与写入由文件系统合成一步；读者不会看到一个空的锁文件。锁文件为空或无法解析
   * （旧版本或外部程序留下的）时同样视为被持有，失效时间按文件的修改时间计算。
   *
   * 删除锁（释放、接管失效锁、清理遗留的接管标记）一律先 `rename` 到唯一的名字，再核对内容：
   * 核对与删除之间锁可能已经换了持有者，直接按路径删除会删掉别人的锁。内容不符时放回原位。
   * 放回之前的瞬间锁路径为空，第三个写入者可能恰好取得锁；这种情况下放回失败，报错说明。
   *
   * 接管失效锁时先取得 `_lock.takeover`，再按上面的方式核对锁文件仍是先前判定失效的那一份。
   * 两个进程同时判定同一把锁失效时，后到者拿不到接管权。
   *
   * 锁没有心跳：一次写入持续超过 staleAfterMs 时会被判为失效（见 limitations.md）。
   */
  async lock(owner: string, staleAfterMs = 10 * 60 * 1000): Promise<Unlock> {
    const p = join(this.root, '_lock');
    const guard = join(this.root, '_lock.takeover');
    mkdirSync(this.root, { recursive: true });
    const token = `${owner}#${process.pid}#${Math.random().toString(36).slice(2, 10)}`;
    const mine = JSON.stringify({ owner, token, at: new Date().toISOString() }, null, 2);
    type Held = { raw: string; owner?: string; at?: string; mtime: number };

    const create = (path: string): boolean => {
      const tmp = tmpName(path);
      writeFileSync(tmp, mine);
      try {
        linkSync(tmp, path);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        return false;
      } finally {
        rmSync(tmp, { force: true });
      }
    };
    const read = (path: string): Held | undefined => {
      try {
        const raw = readFileSync(path, 'utf8');
        const mtime = statSync(path).mtimeMs;
        try {
          const v = JSON.parse(raw) as { owner?: string; at?: string };
          return { raw, owner: v.owner, at: v.at, mtime };
        } catch {
          return { raw, mtime };
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw e;
      }
    };
    const startedAt = (h: Held): number => (h.at && !Number.isNaN(Date.parse(h.at)) ? Date.parse(h.at) : h.mtime);
    const isStale = (h: Held): boolean => !(Date.now() - startedAt(h) < staleAfterMs);
    const busy = (h: Held): Error =>
      new Error(`注册表正被 ${h.owner ?? '未知写入者（锁文件内容不完整）'} 写入（自 ${new Date(startedAt(h)).toISOString()}）。同一时刻只允许一个写入者。`);
    /** 内容仍为 raw 时删除 path。先改名再核对，不会删掉期间换了持有者的锁。 */
    const removeIf = (path: string, raw: string): boolean => {
      const aside = `${tmpName(path)}.aside`;
      try {
        renameSync(path, aside);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw e;
      }
      if (readFileSync(aside, 'utf8') === raw) {
        rmSync(aside, { force: true });
        return true;
      }
      try {
        linkSync(aside, path);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        process.stderr.write(`放回 ${path} 时它已被另一个写入者重新建立。可能有两个写入者同时持锁，请检查。\n`);
      } finally {
        rmSync(aside, { force: true });
      }
      return false;
    };

    while (!create(p)) {
      const held = read(p);
      if (!held) continue; // 锁刚被释放，重新尝试
      if (!isStale(held)) throw busy(held);
      if (!create(guard)) {
        // 另一个进程正在接管。接管标记本身也可能遗留（接管者崩溃），失效后才清除。
        const g = read(guard);
        if (g && isStale(g)) removeIf(guard, g.raw);
        throw new Error('另一个写入者正在接管失效的锁。请重试。');
      }
      try {
        // 超时的锁视为持有它的进程已经消失。接管时把这件事说出来，而不是静默继续。
        if (!removeIf(p, held.raw)) {
          const again = read(p);
          if (again) throw busy(again);
        } else {
          process.stderr.write(`接管一把已失效的锁：此前的持有者 ${held.owner ?? '未知'} 自 ${new Date(startedAt(held)).toISOString()} 起未释放。\n`);
        }
        if (!create(p)) throw new Error('接管失效的锁时被另一个写入者抢先。请重试。');
      } finally {
        removeIf(guard, mine);
      }
      break;
    }

    let released = false;
    return async () => {
      if (released) return;
      released = true;
      removeIf(p, mine);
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
      read: async () =>
        readDir(dir, (live) => walk(live, '.json').flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')) as { entries: Entry[] }).entries), [] as Entry[]),
      write: async (entries, extractorVersion) => {
        // 产出目录由这里独占：整体替换，不留上一次的分片。
        const shards = byShard(entries);
        replaceDir(dir, (into) => {
          for (const [shard, list] of shards) writeJson(join(into, `${shard}.json`), entriesFile(kind, list, extractorVersion));
        });
        return shards.size;
      },
      upsert: async (entry, extractorVersion) => {
        recoverDir(dir);
        const shard = shardOf(entry.key);
        const file = join(dir, `${shard}.json`);
        const current = readJson<{ entries: Entry[] }>(file)?.entries ?? [];
        const rest = current.filter((e) => e.id !== entry.id && e.key !== entry.key);
        writeJson(file, entriesFile(kind, [...rest, entry].sort(compareKey), extractorVersion));
        return { shard, created: rest.length === current.length };
      },
    };
  }

  index(kind: string): IndexDoc {
    const dir = join(this.root, kind, 'index');
    return {
      build: async (entries) => {
        const shards = byShard(entries);
        replaceDir(dir, (into) => {
          for (const [shard, list] of shards) writeText(join(into, `${shard}.tsv`), renderIndex(list));
        });
        return shards.size;
      },
      upsert: async (entry, all) => {
        recoverDir(dir);
        const shard = shardOf(entry.key);
        const siblings = all.filter((e) => shardOf(e.key) === shard);
        writeText(join(dir, `${shard}.tsv`), renderIndex([...siblings].sort(compareKey)));
        return shard;
      },
      files: async () => readDir(dir, (live) => walk(live, '.tsv').map((p) => relative(live, p).split(sep).join('/')), [] as string[]),
      // 路径必须受到限制：注册表目录中还有 `_staging` 与裁定记录。
      file: async (path) =>
        readDir<string | null>(
          dir,
          (live) => {
            const full = normalize(join(live, path));
            if (!full.startsWith(live + sep)) return null;
            if (!existsSync(full)) {
              statSync(live); // 目录本身在读取期间被改名时抛 ENOENT 并重读，而不是答「不存在」
              return null;
            }
            return statSync(full).isFile() ? readFileSync(full, 'utf8') : null;
          },
          null,
        ),
    };
  }

  staging(kind: string): Doc<StagingFile | undefined> {
    return this.file<StagingFile | undefined>(join('_staging', `${kind}.json`), () => undefined);
  }
  async stagingFingerprint(kind: string): Promise<string | undefined> {
    const p = join(this.root, '_staging', `${kind}.json`);
    return existsSync(p) ? fingerprint(readFileSync(p, 'utf8')) : undefined;
  }
  resolved(kind: string): Doc<ResolvedFile | undefined> {
    return this.file<ResolvedFile | undefined>(join('_staging', `${kind}.resolved.json`), () => undefined);
  }
  minted(kind: string): Doc<Record<string, string>> {
    return this.file<Record<string, string>>(join('_staging', `${kind}.minted.json`), () => ({}), (ids) => ({ schema: 'resourcify/minted/1', kind, ids }), (r: { ids: Record<string, string> }) => r.ids);
  }
  pending(kind: string): Doc<PendingFile | undefined> {
    return this.file<PendingFile | undefined>(join('_pending', `${kind}.json`), () => undefined);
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
