/**
 * 读一次注册表,把 serve 的五条规则与 §10.4 的三个接口包成一个门面 ——
 * **CLI、REST、MCP、Nest 共用同一条读路径。**
 *
 * 分两条读路径的话,伴随信息会在其中一条上悄悄缺席:数据全对,消费方仍然拿到过期答案。
 * 挂载范围也在这里落:事实、变更、提名、索引全部按范围过滤,门面上没有第二处判断。
 */
import type { KindSpec } from '../domain/kind.js';
import type { Entry } from '../domain/entry.js';
import { companionOf, currentView, type Companion, type CompanionContext, type CurrentView } from '../domain/companion.js';
import { find, type FindResult } from '../domain/findability.js';
import { currentValue, visibleFacts, type Fact } from '../domain/facts.js';
import { nominationInScope, sortNominations, type Change, type Nominated } from '../domain/support.js';
import { stamp, type Context } from './context.js';

/**
 * I7 · **隔离做在类型上,不做在过滤上。** 一个挂载范围 = 一组 kind。
 * 范围外的 id 回 `out-of-scope`,**不是 `not-found`**:「这条不存在」会让人去补内容,
 * 「这条不在你这个范围里」会让人去找对的那个实例。
 */
export interface Scope {
  /** 挂哪几种。不给 = 全挂。 */
  kinds?: readonly string[];
}

export type Unreachable = { result: 'not-found'; id: string } | { result: 'out-of-scope'; id: string; kind: string };

export interface Registry {
  root: string;
  entries: Entry[];
  /** 这个范围挂了哪几种,连同它们的声明 —— 调用方据此知道自己能问什么。 */
  mounted: Record<string, KindSpec>;
  /** 范围内的全部 id。事实、提名的可见性都按它判。 */
  evidenceIds: ReadonlySet<string>;
  /** I4 · 条目与伴随信息在同一个返回里。取不到时给带形态的空,**不返回裸 null**。 */
  get(id: string): { entry: Entry; companion: Companion } | Unreachable;
  /** S4 · 现行视图。 */
  view(id: string, asOf?: string): CurrentView | Unreachable;
  /** §11 · 从任务的词出发。空答案分 not-covered / not-found(S5)。 */
  find(purpose: string, opts?: { log?: boolean }): Promise<FindResult>;
  /** 索引文件。范围外的 kind 回 `null` —— 与列表共用同一个范围判断。 */
  indexFiles(kind: string): Promise<string[] | null>;
  indexFile(kind: string, path: string): Promise<string | null>;
  /** KG 只读。证据不在范围内的事实看不见。 */
  facts(filter?: { subject?: string | null; attribute?: string | null }): Promise<Fact[]>;
  currentValue(subject: string, attribute: string, asOf?: string): Promise<Fact | null>;
  changes(since?: string): Promise<Change[]>;
  nominations(): Promise<Nominated[]>;
  /** 提名入口 —— 分析器唯一能写的地方。调用方先验形状与范围。 */
  nominate(items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }>;
}

/**
 * 打开一份注册表。**每次调用整读一遍,不缓存。**
 *
 * ponytail: 注册表是文件,读它是毫秒级;缓存要答「哪些写会让哪些缓存失效」,
 * 而那道题闭包那边已经用「不缓存」回答过一次了。
 */
export async function openRegistry(ctx: Context, scope: Scope = {}): Promise<Registry> {
  const { store, kinds } = ctx;
  const declared = kinds.toJSON();
  const mountedNames = scope.kinds ?? Object.keys(declared);
  for (const k of mountedNames) {
    if (!declared[k]) throw new Error(`挂载范围里的 '${k}' 没在 kinds.json 里声明。已声明的:${Object.keys(declared).join(' / ')}`);
  }
  const mounted = Object.fromEntries(mountedNames.map((k) => [k, declared[k]]));
  const outOfScope = (id: string): Unreachable => {
    const k = kinds.kindOf(id);
    return k && !(k in mounted) ? { result: 'out-of-scope', id, kind: k } : { result: 'not-found', id };
  };

  const [lists, closure, marks] = await Promise.all([Promise.all(mountedNames.map((k) => store.entries(k).read())), store.closure.read(), store.marks.read()]);
  const entries = lists.flat();
  const byId = new Map(entries.map((e) => [e.id, e]));
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const evidenceIds = new Set(entries.map((e) => e.id));
  const cctx = (kind?: string, asOf?: string): CompanionContext => ({
    closure,
    marks,
    byKey,
    conflictPolicy: kind ? (kinds.spec(kind)?.conflictPolicy ?? 'none') : 'none',
    asOf,
  });
  const inScope = (n: Nominated) => nominationInScope(n, evidenceIds);

  return {
    root: store.root,
    entries,
    mounted,
    evidenceIds,
    get(id) {
      const hit = byId.get(id);
      // 裸空会让 agent 退回自己的模型知识继续作答,而且不会说自己退回了。
      return hit ? { entry: hit, companion: companionOf(hit, cctx(hit.kind)) } : outOfScope(id);
    },
    view(id, asOf) {
      const hit = byId.get(id);
      return hit ? currentView(hit, entries, cctx(hit.kind, asOf)) : outOfScope(id);
    },
    async find(purpose, opts = {}) {
      const [layer, coverage] = await Promise.all([store.layer.read(), store.coverage.read()]);
      const r = find(purpose, layer, entries, coverage);
      // 未命中同时是 curate-entry 的输入。记不记由调用方定。
      if (opts.log && r.empty?.result === 'not-found') await store.misses.append([{ purpose, path: ['find'], result: 'not-found', at: stamp(ctx) }]);
      return r;
    },
    indexFiles: async (kind) => (kind in mounted ? store.index(kind).files() : null),
    indexFile: async (kind, path) => (kind in mounted ? store.index(kind).file(path) : null),
    facts: async (filter = {}) => visibleFacts(await store.kg.read(), evidenceIds, filter),
    currentValue: async (subject, attribute, asOf) => currentValue(await store.kg.read(), subject, attribute, asOf, evidenceIds),
    changes: async (since) => (await store.changes.read(since)).filter((c) => c.kind in mounted),
    nominations: async () => sortNominations((await store.factQueue.read()).filter(inScope)),
    async nominate(items) {
      const at = stamp(ctx);
      const queue = [...(await store.factQueue.read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
      await store.factQueue.write(queue);
      return { accepted: items.length, queued: queue.filter(inScope).length };
    },
  };
}
