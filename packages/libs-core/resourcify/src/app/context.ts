/**
 * 用例的运行环境:一份 `Store`、一份 `Kinds`、一个时钟。
 *
 * 用例层的纪律:**不 console、不 process.exit、不碰文件系统。** 输入是参数,输出是结果对象;
 * 要人判断的地方抛 `Blocked`(CLI 翻成退出码 2),其余错误抛普通 `Error`(退出码 1)。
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

/** 退出码 2 = **需要人判断**,不是失败。`ingest` 那条线靠它挡住写盘。 */
export class Blocked extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
    this.name = 'Blocked';
  }
}

export const stamp = (ctx: Context): string => ctx.now().toISOString();
export const day = (ctx: Context): string => stamp(ctx).slice(0, 10);

/** 全库条目。ponytail: 全读。大到读不动时按 kind 限定范围,别先建索引表。 */
export async function allEntries(ctx: Context): Promise<Entry[]> {
  return (await Promise.all(ctx.kinds.names().map((k) => ctx.store.entries(k).read()))).flat();
}

/** 全部 kind 的全部 id —— V07 要拿它判 sourceId 指没指到一条登记过的条目。 */
export async function allIds(ctx: Context): Promise<Set<string>> {
  return new Set((await allEntries(ctx)).map((e) => e.id));
}
