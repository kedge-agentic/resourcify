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
}

export async function createContext(store: Store, opts: { now?: () => Date } = {}): Promise<Context> {
  return { store, kinds: new Kinds(await store.kinds()), now: opts.now ?? (() => new Date()) };
}

/** 退出码 2 表示需要人工裁定，不表示失败。写入路径依靠它阻止未经裁定的写入。 */
export class Blocked extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = 'Blocked';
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
