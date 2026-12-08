/**
 * 持久化端口。用例层只依赖这个接口，不了解文件系统。
 *
 * 全部方法异步：文件系统实现目前是同步的，但对象存储（R2、S3）与数据库无法同步实现，
 * 端口的形状必须让它们能够实现。这一步先于任何第二个后端。
 *
 * 两种形状：`Doc<T>` 是整读整写的一份文档，`Log<T>` 是只追加的一条记录流。
 * 存储形态（路径、分片、schema 包装）全部在实现内部；`test/store.test.ts` 是每个后端都必须通过的契约。
 *
 * ponytail: 一个接口，两个实现（文件系统、内存）。对象存储或数据库出现时按契约测试再增加一个文件，
 * 不预先按聚合根拆分为多个接口。已知上限：`openRegistry` 每次整读挂载范围内的全部条目。
 * 远端后端需要先测量，再决定是否为 `entries(kind)` 增加按 id 或 key 前缀的定点读取。
 */
import type { KindSpec } from '../domain/kind.js';
import type { Manifest } from '../domain/manifest.js';
import type { Entry, Staged } from '../domain/entry.js';
import type { Closure, Marks, Relation } from '../domain/companion.js';
import type { PendingFile } from '../domain/adjudicate.js';
import type { Coverage, EntryLayer, Miss, Nomination } from '../domain/findability.js';
import type { Kg } from '../domain/facts.js';
import type { Change, Nominated } from '../domain/support.js';
import type { VersionRecord } from '../domain/version.js';

export interface Doc<T> {
  read(): Promise<T>;
  write(value: T): Promise<void>;
}

/**
 * 一次被拒绝的登记。
 *
 * 位置冲突时材料连原件都建不起来，因此它不在任何查询的范围内：没有这条记录，系统不会
 * 记得曾经见过它，而「段位区分不了版次」这个结论也就永远得不出。只写不读的日志支撑不了
 * 定期审计，所以它是一条可读的记录流。
 */
export interface Rejection {
  at: string;
  kind: string;
  /** 冲突发生在哪个位置。 */
  key: string;
  reason: 'key-collision';
  /** 已登记的那一条与本次提交的字节指纹，两者不同正是冲突的定义。 */
  held: string;
  incoming: string;
  locator?: string;
}

export interface Dismissal {
  id: string;
  basis: string;
  at: string;
}

/** 释放锁。重复调用无副作用。 */
export type Unlock = () => Promise<void>;

/** 扩展包文档的磁盘形状。缺省时原样读写。 */
export interface DocCodec<T> {
  wrap(value: T): unknown;
  unwrap(raw: never): T;
}

export interface Log<T> {
  append(items: readonly T[]): Promise<void>;
  /** `since` 按 ISO 时间字符串比较，记录自带 `at`。 */
  read(since?: string): Promise<T[]>;
}

/** ingest 的中间产物：已拼接 key、已计算指纹、尚未确定 id。 */
export interface StagingFile {
  schema: 'resourcify/staging/1';
  kind: string;
  extractorVersion?: string;
  records: Staged[];
}

/** 对账完成的产物。commit 只接受它，并且核对它对应的是哪一批 staging。 */
export interface ResolvedFile {
  schema: 'resourcify/resolved/1';
  kind: string;
  extractorVersion?: string;
  /** 这一份对应的是哪一批 staging。没有它，一份旧的 resolved 会使 commit 在对账被阻止时仍然写入。 */
  stagedFingerprint: string;
  entries: Entry[];
}

export interface WriteOptions {
  extractorVersion?: string;
  /** 版本记录的时刻。缺省取当前时间。 */
  at?: string;
  /** 产生这批写入的那一次 commit。记入历史，重新执行时据此补写变更记录。 */
  batch?: string;
}

/**
 * 条目的现行视图与版本历史。
 *
 * 每一次写入都先与历史中的最新一版比较：记录有任何变化（包括回退到更早的内容）就追加一个新版本，
 * 否则沿用原版本 id。版本 id 由这里确定，调用方传入的 `version` 字段被忽略。
 */
export interface EntriesDoc {
  read(): Promise<Entry[]>;
  /** 先清空再写入。只写不删会交付上一次的产物。返回分片数与本次新增的版本。 */
  write(entries: readonly Entry[], opts?: WriteOptions): Promise<{ shards: number; versions: VersionRecord[] }>;
  /**
   * 单条写入：只重写受影响的那一个分片，其余分片不动。
   *
   * **仅供人工单条写入使用。** 抽取器的批量产出必须走 `write`：只跳过、不清理的脚本会交付
   * 上一次的产物，这一条有过真实事故。两者的风险结构不同，边界由 `test/layering.test.ts` 钉死。
   */
  upsert(entry: Entry, opts?: WriteOptions): Promise<{ shard: string; created: boolean; version: string; recorded?: VersionRecord }>;
  /** 版本历史，按追加顺序。给出 `id` 时只返回这一个对象的各版。 */
  history(id?: string): Promise<VersionRecord[]>;
}

export interface IndexDoc {
  build(entries: readonly Entry[]): Promise<number>;
  /**
   * 单条写入对应的索引更新：只重写该条目所在分片的 TSV。约束同 `EntriesDoc.upsert`。
   * `all` 是该 kind 当前全部可索引的条目；按分片筛选由实现负责，调用方不需要了解分片规则。
   */
  upsert(entry: Entry, all: readonly Entry[]): Promise<string>;
  /** 相对路径，例如 `a/b.tsv`。 */
  files(): Promise<string[]>;
  /** 路径受到限制：范围外一律返回 `null`。 */
  file(path: string): Promise<string | null>;
}

export interface Store {
  /** 供人阅读的位置（路径、桶名）。只用于消息，不参与逻辑。 */
  readonly root: string;

  /** 该实例产出哪几种资源。声明归产出方，框架只规定其形状。不存在时抛出错误。 */
  kinds(): Promise<Record<string, KindSpec>>;

  /**
   * 写入类型声明。只有新增一种声明与迁移一种既有声明会调用它。
   *
   * 声明是兼容性契约，因此这条写入路径刻意保持狭窄：整份写入，由调用方先算好完整的一份，
   * 不提供逐字段修改。
   */
  declareKinds(specs: Record<string, KindSpec>): Promise<void>;

  /** 注册表清单。不存在时读出 `undefined`：没有清单的注册表照常工作，按第 1 版指纹处理。 */
  readonly manifest: Doc<Manifest | undefined>;

  entries(kind: string): EntriesDoc;
  /** 索引：第一列永远是 id，第二列是 key，不包含正文。 */
  index(kind: string): IndexDoc;

  staging(kind: string): Doc<StagingFile | undefined>;
  /** 当前 staging 内容的指纹。resolved 需要记录它对应的是哪一批。 */
  stagingFingerprint(kind: string): Promise<string | undefined>;
  resolved(kind: string): Doc<ResolvedFile | undefined>;
  /**
   * 已生成但尚未提交的 `key → id`。对账在存在无法配对的记录时也会生成 id，而那批 id 已经出现在
   * 待裁定队列中供人查看。不持久化的话，下一轮会重新生成一批，先前的裁定所指向的 id 将从未存在。
   */
  minted(kind: string): Doc<Record<string, string>>;
  pending(kind: string): Doc<PendingFile | undefined>;

  /** 对账文件与裁定记录。返回写入的位置，用于消息。 */
  report(kind: string, text: string, at: string): Promise<string>;
  decision(name: string, report: unknown, at: string): Promise<string>;

  readonly relations: Doc<Relation[]>;
  readonly marks: Doc<Marks>;
  /** 派生物：关系变更时整层重算。 */
  readonly closure: Doc<Closure>;

  readonly nominations: Doc<Nomination[]>;
  readonly adopted: Doc<Nomination[]>;
  /** 派生物：整层可删除，从 adopted 重建。 */
  readonly layer: Doc<EntryLayer>;
  readonly coverage: Doc<Coverage>;
  readonly misses: Log<Miss>;

  /**
   * 未决提案。关闭的提案归档为决定记录并移出这里，因此这份文档始终很小，整读整写的成本可以忽略。
   */

  /**
   * 已明确决定不建模的材料。
   *
   * 它就是那条决定记录，只是存放在读得到的地方：未归档清单要把它们排除出去，而只写不读的
   * 归档目录支撑不了这个查询。理由必须一并保存，否则清单会变成一堆无人知道为什么留着的文件。
   */
  readonly dismissed: Doc<Dismissal[]>;

  /** 被拒绝的登记。定期审计据此得出「段位区分不了版次」。 */
  readonly rejections: Log<Rejection>;

  /**
   * 单写者保护。取得后到释放之间，同一份注册表不接受第二个写入者。
   *
   * 持有者与取得时刻一并记录：进程崩溃会留下一把无人释放的锁，因此超过 `staleAfterMs`
   * 的锁视为失效并可以接管。没有这一条时，一次崩溃会让整份注册表永久无法写入，
   * 这比它要防的交错写入更糟。
   */
  lock(owner: string, staleAfterMs?: number): Promise<Unlock>;

  /**
   * 扩展包的存储。核心不解释其中的内容：事实库、入口层、提案这类不属于版本维护的数据，
   * 由各自的包经这里读写，核心对它们没有任何依赖。
   *
   * `rel` 是注册表根目录下的相对路径，以 `/` 分隔；绝对路径与 `..` 段被拒绝。
   * 扩展包应当使用自己的目录，不得写核心的文件。
   */
  doc<T>(rel: string, fallback: () => T, codec?: DocCodec<T>): Doc<T>;
  log<T extends { at: string }>(rel: string): Log<T>;

  readonly kg: Doc<Kg>;
  /** 事实类候选队列。与内容队列分开，因为裁定者不同。 */
  readonly factQueue: Doc<Nominated[]>;
  readonly changes: Log<Change>;
}
