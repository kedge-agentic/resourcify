/**
 * 持久化端口。**用例层只认这个接口,不认识文件系统。**
 *
 * 全部异步:文件系统今天是同步实现,但对象存储(R2 / S3)与数据库做不到同步,
 * 端口的形状要让它们能实现 —— 这一步先于任何第二个后端。
 *
 * 两种形状就够了:`Doc<T>` 整读整写的一份文档,`Log<T>` 只追加的一条流水。
 * 盘上长什么样(路径、分片、schema 包装)全在实现里;`test/store.test.ts` 是每个后端都要过的契约。
 *
 * ponytail: 一个接口,两个实现(文件系统、内存)。对象存储或数据库出现时照契约测试再加一个文件,
 * 别先按聚合根切成七个接口。已知天花板:`openRegistry` 每次整读挂载范围内的全部条目 ——
 * 远端后端要先量,再决定是否给 `entries(kind)` 加按 id / key 前缀的定点读取。
 */
import type { KindSpec } from '../domain/kind.js';
import type { Entry, Staged } from '../domain/entry.js';
import type { Closure, Marks, Relation } from '../domain/companion.js';
import type { PendingFile } from '../domain/adjudicate.js';
import type { Coverage, EntryLayer, Miss, Nomination } from '../domain/findability.js';
import type { Kg } from '../domain/facts.js';
import type { Change, Nominated } from '../domain/support.js';

export interface Doc<T> {
  read(): Promise<T>;
  write(value: T): Promise<void>;
}

export interface Log<T> {
  append(items: readonly T[]): Promise<void>;
  /** `since` 按 ISO 时间串比较 —— 记录自带 `at`。 */
  read(since?: string): Promise<T[]>;
}

/** ingest 的中间产物:已拼 key、已算指纹、未定 id。 */
export interface StagingFile {
  schema: 'resourcify/staging/1';
  kind: string;
  extractorVersion?: string;
  records: Staged[];
}

/** 对过账的产物 —— commit 只认它,而且要核对它对的是哪一批 staging。 */
export interface ResolvedFile {
  schema: 'resourcify/resolved/1';
  kind: string;
  extractorVersion?: string;
  /** **这一份对的是哪一批 staging。** 否则一份旧的 resolved 会让 commit 在对账正挡着的时候照样写盘。 */
  stagedFingerprint: string;
  entries: Entry[];
}

export interface EntriesDoc {
  read(): Promise<Entry[]>;
  /** **先清空再写** —— 只写不删会交付上一次的产物。返回分片数。 */
  write(entries: readonly Entry[], extractorVersion?: string): Promise<number>;
}

export interface IndexDoc {
  build(entries: readonly Entry[]): Promise<number>;
  /** 相对路径,如 `a/b.tsv`。 */
  files(): Promise<string[]>;
  /** 关死路径:范围外一律 `null`。 */
  file(path: string): Promise<string | null>;
}

export interface Store {
  /** 给人看的位置(路径、桶名)。只进消息,不参与逻辑。 */
  readonly root: string;

  /** 这个实例产哪几种。**声明归产出方**,框架只规定它长什么样。没有就抛。 */
  kinds(): Promise<Record<string, KindSpec>>;

  entries(kind: string): EntriesDoc;
  /** 索引:第一列永远是 id,第二列 key,正文不在里面。 */
  index(kind: string): IndexDoc;

  staging(kind: string): Doc<StagingFile | undefined>;
  /** 当前 staging 内容的指纹 —— resolved 要钉住它对的是哪一批。 */
  stagingFingerprint(kind: string): Promise<string | undefined>;
  resolved(kind: string): Doc<ResolvedFile | undefined>;
  /**
   * 已铸但还没提交的 `key → id`。对账在配不上时也会铸 id,而那批 id 已经印在待裁定队列里
   * 给人看过了 —— 不落盘的话下一轮重铸一批,那条裁定指向的就是一个从不存在的 id。
   */
  minted(kind: string): Doc<Record<string, string>>;
  pending(kind: string): Doc<PendingFile | undefined>;

  /** 对账文件与裁定记录。返回写到了哪里(给消息用)。 */
  report(kind: string, text: string, at: string): Promise<string>;
  decision(name: string, report: unknown, at: string): Promise<string>;

  readonly relations: Doc<Relation[]>;
  readonly marks: Doc<Marks>;
  /** 派生物:关系一变整层重算。 */
  readonly closure: Doc<Closure>;

  readonly nominations: Doc<Nomination[]>;
  readonly adopted: Doc<Nomination[]>;
  /** 派生物:整层可删,从 adopted 重建。 */
  readonly layer: Doc<EntryLayer>;
  readonly coverage: Doc<Coverage>;
  readonly misses: Log<Miss>;

  readonly kg: Doc<Kg>;
  /** 事实类提名队列。**与内容队列分开** —— 裁定者不同。 */
  readonly factQueue: Doc<Nominated[]>;
  readonly changes: Log<Change>;
}
