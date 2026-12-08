/**
 * 用例的运行环境：一份 `Store`、一份 `Kinds`、一个时钟。
 *
 * 用例层的约束：不输出到控制台，不调用 `process.exit`，不访问文件系统。输入是参数，输出是结果对象；
 * 需要人工裁定的情况抛出 `Blocked`（CLI 转换为退出码 2），其余错误抛出普通 `Error`（退出码 1）。
 */
import { Kinds } from '../domain/kind.js';
import type { Entry } from '../domain/entry.js';
import type { Store } from '../store/store.js';

export interface Context {
  store: Store;
  kinds: Kinds;
  now(): Date;
  /** 本上下文已持有写锁。由 `withLock` 设置，嵌套调用的写入用例据此不再重复取锁。 */
  readonly locked?: boolean;
}

export async function createContext(store: Store, opts: { now?: () => Date } = {}): Promise<Context> {
  return { store, kinds: new Kinds(await store.kinds()), now: opts.now ?? (() => new Date()) };
}

/** 退出码 2 表示需要人工裁定，不表示失败。写入路径依靠它阻止未经裁定的写入。 */
export class Blocked extends Error {
  /** 跨包识别用：插件可能装着另一份核心，instanceof 不可靠。 */
  readonly blocked = true as const;
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = 'Blocked';
  }
}

/**
 * 在写锁内执行一个写入用例。每个写入用例都经由它，不直接调用 `store.lock`。
 *
 * 锁不可重入，因此持锁期间调用其他写入用例（例如提案应用时调用 `capture`）必须传入这里给出的
 * 上下文：它带有 `locked` 标记，嵌套的调用直接执行，不再取锁。
 */
export async function withLock<T>(ctx: Context, owner: string, fn: (locked: Context) => Promise<T>): Promise<T> {
  if (ctx.locked) return fn(ctx);
  const release = await ctx.store.lock(owner);
  try {
    return await fn({ ...ctx, locked: true });
  } finally {
    await release();
  }
}

export const stamp = (ctx: Context): string => ctx.now().toISOString();
export const day = (ctx: Context): string => stamp(ctx).slice(0, 10);

/** 全库条目。ponytail: 整体读取；数据量超出可接受范围时按 kind 限定范围，不预先建立索引表。 */
export async function allEntries(ctx: Context): Promise<Entry[]> {
  return (await Promise.all(ctx.kinds.names().map((k) => ctx.store.entries(k).read()))).flat();
}

/** 全部 kind 的全部 id。V07 依据它判断 sourceId 是否指向一条已登记的条目。 */
export async function allIds(ctx: Context): Promise<Set<string>> {
  return new Set((await allEntries(ctx)).map((e) => e.id));
}
