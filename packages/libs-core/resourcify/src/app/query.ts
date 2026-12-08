/**
 * 读取一次注册表，把服务层的五条规则与支持性系统的三个接口封装为一个门面。
 * CLI、REST、MCP、Nest 共用这一条读取路径。
 *
 * 如果存在两条读取路径，伴随信息会在其中一条上缺失而不被察觉：数据全部正确，消费方仍然取得过期答案。
 * 挂载范围也在这里判断：事实、变更、候选、索引全部按范围过滤，门面上没有第二处判断。
 */
import type { KindSpec } from '../domain/kind.js';
import { indexEntries, type Entry } from '../domain/entry.js';
import { companionOf, containersOf, currentView, type Companion, type CompanionContext, type ContainerRef, type CurrentView, type Validity } from '../domain/companion.js';
import { find, type FindResult } from '../domain/findability.js';
import { describeResource, listField, pageOf, type FieldListing, type FieldOutOfScope, type NoSuchField, type NotDescribed, type ResourceDescription } from '../domain/fields.js';
import { currentValue, isIsoDate, visibleFacts, type Fact } from '../domain/facts.js';
import { nominationInScope, sortNominations, type Change, type Nominated } from '../domain/support.js';
import { parseRef, formatRef, refStateOf, type Ref, type ResolvedRef } from '../domain/ref.js';
import { isVersionId, type VersionRecord, type VersionScope } from '../domain/version.js';
import { stamp, withLock, type Context } from './context.js';

/**
 * I7 · 隔离依据类型实现，不依据过滤实现。一个挂载范围对应一组 kind。
 * 范围外的 id 返回 `out-of-scope` 而不是 `not-found`：「该条目不存在」会引导使用者补充内容，
 * 「该条目不在当前范围内」会引导使用者寻找正确的实例。
 */
export interface Scope {
  /** 挂载的 kind 列表。未指定时挂载全部。 */
  kinds?: readonly string[];
}

export type Unreachable = { result: 'not-found'; id: string } | { result: 'out-of-scope'; id: string; kind: string };

/** 按位置查询未命中。`kind` 已声明但不在挂载范围内时返回 `out-of-scope`。 */
export type UnreachableKey = { result: 'not-found'; kind: string; key: string } | { result: 'out-of-scope'; kind: string; key: string };

/**
 * 挂载范围给出但为空列表时报错。空列表不是「全部」：把它当作全部，等于让一个本应什么都
 * 看不到的实例看到全部内容，并且写入路径会跳过范围检查。
 */
export function assertScope(scope: Scope = {}): void {
  if (scope.kinds && scope.kinds.length === 0) throw new Error('挂载范围为空：--kinds 给出了参数，但没有任何 kind。不指定 --kinds 表示挂载全部。');
}

export interface Found { entry: Entry; companion: Companion; containers: ContainerRef[] }

/** 历史中的一版，不含记录正文。取正文用 `Registry.version`。 */
export interface VersionSummary { version: string; previous?: string; at: string; scope: VersionScope; key: string; fingerprint: string; backfill?: true }

/** 对象在范围内，但给出的版本 id 不在它的历史中。 */
export interface VersionMissing { result: 'version-not-found'; id: string; version: string }

export interface Registry {
  root: string;
  entries: Entry[];
  /** 当前范围挂载的 kind 及其声明。调用方据此得知可以查询的内容。 */
  mounted: Record<string, KindSpec>;
  /** 范围内的全部 id。事实与候选的可见性依据它判断。 */
  evidenceIds: ReadonlySet<string>;
  /**
   * I4 · 条目与伴随信息在同一个返回中。取不到时返回带类型的空结果，不返回 null。
   * `containers` 是各级容器，由近及远，供调用方向上移动；容器 kind 由 fields 声明得出。
   */
  get(id: string): Found | Unreachable;
  /** 一个对象的全部版本，按时间顺序。 */
  history(id: string): Promise<VersionSummary[] | Unreachable>;
  /** 取回某一版的完整记录。引用钉住的那一版始终取得回来。 */
  version(id: string, version: string): Promise<VersionRecord | VersionMissing | Unreachable>;
  /** 按位置取得。key 只在 kind 内唯一，因此必须给出 kind。 */
  getByKey(kind: string, key: string): Found | UnreachableKey;
  /**
   * 批量读取引用的现状(`ref://kind/id?v=<版本 id>` 或单独的 id)。每条给出五种状态之一，见 `domain/ref.ts`。
   * 形状不对的引用整批拒绝并列出，不按「不存在」回答：写错的引用与被删除的资源是两件事。
   */
  resolve(refs: readonly (string | Ref)[], asOf?: string): ResolvedRef[];
  /** S4 · 现行视图。 */
  view(id: string, asOf?: string): CurrentView | Unreachable;
  /**
   * 资源描述：这个资源有哪些字段、各有多少单元、以什么形式提供。
   * 该 kind 没有声明 fields 时返回 `not-described`；字段的单元 kind 不在挂载范围内时，该字段标为 `out-of-scope` 而不给数量。
   */
  describe(id: string): ResourceDescription | NotDescribed | Unreachable;
  /**
   * 列出资源某个字段下的单元，只含 id、key、标题。字段名不在声明中时返回 `no-such-field` 并附上已声明的字段；
   * 单元 kind 不在挂载范围内时返回 `out-of-scope`。分页参数不合法时报错。
   */
  list(id: string, field: string, page?: { offset?: number; limit?: number }): FieldListing | NotDescribed | NoSuchField | FieldOutOfScope | Unreachable;
  /** 入口层 · 从任务的用词出发。空结果区分 not-covered 与 not-found（S5）。 */
  find(purpose: string, opts?: { log?: boolean }): Promise<FindResult>;
  /** 索引文件。范围外的 kind 返回 `null`，与列表共用同一个范围判断。 */
  indexFiles(kind: string): Promise<string[] | null>;
  indexFile(kind: string, path: string): Promise<string | null>;
  /** 事实库只读。证据不在范围内的事实不可见。 */
  facts(filter?: { subject?: string | null; attribute?: string | null }): Promise<Fact[]>;
  currentValue(subject: string, attribute: string, asOf?: string): Promise<Fact | null>;
  changes(since?: string): Promise<Change[]>;
  nominations(): Promise<Nominated[]>;
  /** 候选入口，是分析器唯一可以写入的位置。调用方先校验形状与范围。 */
  nominate(items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }>;
}

/**
 * 打开一份注册表。每次调用整体读取一遍，不缓存。
 *
 * ponytail: 注册表是文件，读取耗时为毫秒级；缓存需要回答「哪些写入使哪些缓存失效」，
 * 闭包已经以「不缓存」回答过同一个问题。
 */
/**
 * 挂载条目所引用的来源上记录的生效期。来源的 kind 不在挂载范围内时也读取，但只取生效期，
 * 不把来源条目本身返回：单元是否生效取决于原件的施行日期，挂载范围只决定能取到哪些条目。
 */
async function readSourceValidity(ctx: Context, entries: readonly Entry[], mounted: ReadonlySet<string>): Promise<(id: string) => Validity | undefined> {
  const ids = new Set(entries.flatMap((e) => (e.sources ?? []).map((x) => x.sourceId)));
  const kindsToRead = new Set([...ids].map((id) => ctx.kinds.kindOf(id)).filter((k): k is string => !!k));
  const pool = [...entries.filter((e) => ids.has(e.id))];
  for (const k of kindsToRead) if (!mounted.has(k)) pool.push(...(await ctx.store.entries(k).read()).filter((e) => ids.has(e.id)));
  const out = new Map(pool.map((e) => [e.id, (e.data as { validity?: Validity } | undefined)?.validity]));
  return (id) => out.get(id);
}

export async function openRegistry(ctx: Context, scope: Scope = {}): Promise<Registry> {
  const { store, kinds } = ctx;
  assertScope(scope);
  const declared = kinds.toJSON();
  const mountedNames = scope.kinds ?? Object.keys(declared);
  for (const k of mountedNames) {
    if (!declared[k]) throw new Error(`挂载范围中的 '${k}' 未在 kinds.json 中声明。已声明的 kind：${Object.keys(declared).join(' / ')}`);
  }
  const mounted = Object.fromEntries(mountedNames.map((k) => [k, declared[k]]));
  const outOfScope = (id: string): Unreachable => {
    const k = kinds.kindOf(id);
    return k && !(k in mounted) ? { result: 'out-of-scope', id, kind: k } : { result: 'not-found', id };
  };

  const [lists, closure, marks] = await Promise.all([Promise.all(mountedNames.map((k) => store.entries(k).read())), store.closure.read(), store.marks.read()]);
  const entries = lists.flat();
  // 引用钉住的版本 → 它的指纹，供 resolve 区分 content 与 metadata。
  // ponytail: 每次打开整读范围内各 kind 的历史，与整读条目同一量级；历史变大时由存储提供只含摘要的读取。
  const cited = new Map<string, { id: string; fingerprint: string }>();
  for (const k of mountedNames) for (const r of await store.entries(k).history()) cited.set(r.version, { id: r.id, fingerprint: r.fingerprint });
  const index = indexEntries(entries, (id) => marks.status?.[id] === 'retired');
  const sourceValidity = await readSourceValidity(ctx, entries, new Set(mountedNames));
  const byId = index.byId;
  const evidenceIds = new Set(entries.map((e) => e.id));
  const cctx = (kind?: string, asOf?: string): CompanionContext => ({
    closure,
    marks,
    entries: index,
    containerKinds: (k) => kinds.containerKinds(k),
    conflictPolicy: kind ? (kinds.spec(kind)?.conflictPolicy ?? 'none') : 'none',
    asOf,
    sourceValidity,
  });
  const inScope = (n: Nominated) => nominationInScope(n, evidenceIds);
  // 向上移动只经过声明为容器的 kind。containerKinds 总是包含 kind 本身（取代的继承需要它）；
  // 导航时只有该 kind 经由 fields 能到达自身，才把同 kind 的上级算作容器。
  const navKinds = (k: string) => {
    const all = kinds.containerKinds(k);
    const nests = Object.values(declared[k]?.fields ?? {}).some((f) => all.includes(f.unit));
    return nests ? all : all.filter((x) => x !== k);
  };
  const found = (e: Entry): Found => ({ entry: e, companion: companionOf(e, cctx(e.kind)), containers: containersOf(e, index, navKinds(e.kind)) });

  /** 版本核对。旧写法的 `v` 是指纹，只能回答内容是否改过。 */
  const versionCheck = (hit: Entry, v?: string): Pick<ResolvedRef, 'changed' | 'versionNotFound'> => {
    if (!v) return {};
    if (!isVersionId(v)) return v === hit.fingerprint ? {} : { changed: 'content' };
    if (v === hit.version) return {};
    const was = cited.get(v);
    if (!was || was.id !== hit.id) return { versionNotFound: true };
    return { changed: was.fingerprint === hit.fingerprint ? 'metadata' : 'content' };
  };

  const resolveOne = (text: string, ref: Ref, asOf?: string): ResolvedRef => {
    const hit = byId.get(ref.id);
    if (!hit) {
      const miss = outOfScope(ref.id);
      return miss.result === 'out-of-scope' ? { ref: text, id: ref.id, state: 'out-of-scope', kind: miss.kind } : { ref: text, id: ref.id, state: 'not-found' };
    }
    const at = (e: Entry) => companionOf(e, cctx(e.kind, asOf));
    const c = at(hit);
    const base: ResolvedRef = {
      ref: text, id: hit.id, state: 'current', kind: hit.kind, title: hit.title, fingerprint: hit.fingerprint,
      ...(hit.version ? { version: hit.version } : {}),
      ...versionCheck(hit, ref.version),
      ...(ref.kind && ref.kind !== hit.kind ? { kindMismatch: hit.kind } : {}),
      ...(c.notYetEffective ? { notYetEffective: true as const } : {}),
    };
    return refStateOf(base, c, (id) => {
      const e = byId.get(id);
      return e ? { entry: e, companion: at(e) } : undefined;
    });
  };

  return {
    root: store.root,
    entries,
    mounted,
    evidenceIds,
    get(id) {
      const hit = byId.get(id);
      // 无类型的空结果会使 Agent 转而依据模型自身的知识作答，且不声明这一点。
      return hit ? found(hit) : outOfScope(id);
    },
    async history(id) {
      const hit = byId.get(id);
      if (!hit) return outOfScope(id);
      return (await store.entries(hit.kind).history(id)).map((r) => ({
        version: r.version, ...(r.previous ? { previous: r.previous } : {}), at: r.at, scope: r.scope, key: r.key, fingerprint: r.fingerprint, ...(r.backfill ? { backfill: true as const } : {}),
      }));
    },
    async version(id, version) {
      const hit = byId.get(id);
      if (!hit) return outOfScope(id);
      const r = (await store.entries(hit.kind).history(id)).find((x) => x.version === version);
      return r ?? { result: 'version-not-found', id, version };
    },
    getByKey(kind, key) {
      if (declared[kind] && !(kind in mounted)) return { result: 'out-of-scope', kind, key };
      const hit = index.at(kind, key);
      return hit ? found(hit) : { result: 'not-found', kind, key };
    },
    resolve(refs, asOf) {
      if (asOf !== undefined && !isIsoDate(asOf)) throw new Error(`日期的写法不对：${asOf}。应为 YYYY-MM-DD。`);
      const parsed = refs.map((r) => ({ input: r, ref: typeof r === 'string' ? parseRef(r) : r }));
      const bad = parsed.filter((p) => !p.ref?.id).map((p) => String(p.input));
      if (bad.length) throw new Error(`引用的形状不对：${bad.join('、')}。写法为 ref://<kind>/<id>?v=<版本 id>，或单独的 id。`);
      return parsed.map(({ input, ref }) => resolveOne(typeof input === 'string' ? input : ref!.kind ? formatRef({ kind: ref!.kind, id: ref!.id, version: ref!.version }) : ref!.id, ref!, asOf));
    },
    view(id, asOf) {
      const hit = byId.get(id);
      return hit ? currentView(hit, entries, cctx(hit.kind, asOf)) : outOfScope(id);
    },
    describe(id) {
      const hit = byId.get(id);
      if (!hit) return outOfScope(id);
      return describeResource(hit, declared[hit.kind], entries, new Set(mountedNames), marks.status);
    },
    list(id, field, page) {
      pageOf(page?.offset, page?.limit);
      const hit = byId.get(id);
      if (!hit) return outOfScope(id);
      return listField(hit, declared[hit.kind], field, entries, new Set(mountedNames), marks.status, page);
    },
    async find(purpose, opts = {}) {
      const [layer, coverage] = await Promise.all([store.layer.read(), store.coverage.read()]);
      const r = find(purpose, layer, entries, coverage, marks.status);
      // 未命中记录同时是 curate-entry 的输入。是否记录由调用方决定。
      if (opts.log && r.empty?.result === 'not-found') await store.misses.append([{ purpose, path: ['find'], result: 'not-found', at: stamp(ctx) }]);
      return r;
    },
    indexFiles: async (kind) => (kind in mounted ? store.index(kind).files() : null),
    indexFile: async (kind, path) => (kind in mounted ? store.index(kind).file(path) : null),
    facts: async (filter = {}) => visibleFacts(await store.kg.read(), evidenceIds, filter),
    currentValue: async (subject, attribute, asOf) => currentValue(await store.kg.read(), subject, attribute, asOf, evidenceIds),
    changes: async (since) => (await store.changes.read(since)).filter((c) => c.kind in mounted),
    nominations: async () => sortNominations((await store.factQueue.read()).filter(inScope)),
    nominate: (items) =>
      withLock(ctx, 'nominate', async () => {
        const at = stamp(ctx);
        const queue = [...(await store.factQueue.read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
        await store.factQueue.write(queue);
        return { accepted: items.length, queued: queue.filter(inScope).length };
      }),
  };
}
