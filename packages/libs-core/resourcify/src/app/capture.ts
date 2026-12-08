/**
 * 人工单条写入：捕获一条证据，以及注销一条条目。
 *
 * ## 为什么是两条记录
 *
 * 一句话要成为事实的依据，必须先有身份。条目与其他条目一样可以被修订，同一个 key 再次写入
 * 即为修订；若事实的证据指向条目，那句话被改写之后，事实所依据的原文就消失了，而不会有
 * 任何检查报告这件事。原件不同：它由字节指纹标识，同一 key 上出现不同字节时登记直接停下，
 * 因此它是不可变的。**事实的证据指向原件，不指向派生条目。**
 *
 * 这样做还有一个附带好处：这条路与导入那条路结构完全一致，都是原件在前、派生条目在后，
 * 不形成第二套模型。
 *
 * ## 为什么不走完整流水线
 *
 * 对账的职责是把新一批与旧一批配对。一条记录对同一个 key 只可能是「未变」或「已修订」，
 * 不可能出现无法配对，因此对账无事可做。而 `commit` 会清空整个 kind 再重写并重算整层闭包，
 * 对单条写入而言代价是整库重建。这里改走增量路径：身份规则、验收与变更记录一条不少，
 * 只是写入范围缩小到受影响的那一个分片。
 */
import type { Segment } from '../domain/kind.js';
import { isIsoDate } from '../domain/date.js';
import { compareKey, type Entry, type Provenance } from '../domain/entry.js';
import { assertSupersession, buildClosure, indexable, type Status } from '../domain/companion.js';
import { versionChanges } from '../domain/support.js';
import { hasErrors, summarize, validateKind } from '../domain/validate.js';
import { Blocked, allEntries, allIds, type Context, withLock } from './context.js';
import { settleStatus } from './status.js';

const stamp = (ctx: Context): string => ctx.now().toISOString();

export interface CaptureInput {
  /** 派生条目的资源种类。 */
  kind: string;
  /** 原件的资源种类。它的段位末段用于区分同一位置上的不同次捕获。 */
  sourceKind: string;
  /** 派生条目的段值。 */
  segments: readonly Segment[];
  /** 原件的段值。与条目同位置，末段是捕获时刻，因此改写一次会产生新的一条原件。 */
  sourceSegments: readonly Segment[];
  title: string;
  text: string;
  /** 原件的获取方式与字节指纹，由适配器算出：用例层不访问文件系统。 */
  locator: string;
  bytes: { hash: string; extent: number };
  /** 正文的来源等级。人工录入为 `human`，Agent 抽取必须标记为 `model:per-item`。 */
  provenance?: Provenance;
  description?: string;
}

export interface CaptureResult {
  source: Entry;
  sourceExisted: boolean;
  entry: Entry;
  /** 条目是新增还是对同一个 key 的修订。 */
  created: boolean;
  shard: string;
  /** 改写时，此前那一次捕获的原件 id。它被本次取代并注销，但仍然按 id 取得到。 */
  supersededSource?: string;
}

/**
 * 捕获一条证据：先登记原件，再派生出条目。
 *
 * 原件已经登记过同一份字节时不重复登记，因此重复提交同一句话是幂等的。
 */
export function capture(ctx: Context, input: CaptureInput): Promise<CaptureResult> {
  return withLock(ctx, 'add', (locked) => captureLocked(locked, input));
}

async function captureLocked(ctx: Context, input: CaptureInput): Promise<CaptureResult> {
  const { store, kinds } = ctx;
  if (!kinds.has(input.kind)) throw new Error(`'${input.kind}' 未声明。已声明的资源种类：${kinds.names().join(' / ')}`);
  if (!kinds.has(input.sourceKind)) throw new Error(`'${input.sourceKind}' 未声明，无法登记原件。已声明的资源种类：${kinds.names().join(' / ')}`);

  const source = await registerSource(ctx, input);
  const key = kinds.composeKey(input.kind, input.segments);
  const existing = (await store.entries(input.kind).read()).find((e) => e.key === key);
  const draft: Omit<Entry, 'id' | 'fingerprint'> = {
    key,
    kind: input.kind,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    data: { text: input.text },
    sources: [{ sourceId: source.entry.id }],
    provenance: { 'data.text': input.provenance ?? 'human' },
  };
  // id 按位置复用：同一个 key 上的改写是修订，不是另一条资源。这是 I1 与 I2 的分工。
  const entry: Entry = { ...draft, id: existing?.id ?? kinds.mintId(input.kind), fingerprint: kinds.fingerprintOf(input.kind, draft) };

  const known = await allIds(ctx);
  const errors = validateKind(kinds, input.kind, [entry], known).filter((f) => f.severity === 'error');
  if (hasErrors(errors)) {
    throw new Blocked(`验收失败：${errors.length} 项错误。\n${summarize(errors).map((row) => `${row.check}: ${row.sample}`).join('\n')}`);
  }

  // 取代关系先核对再写入条目：会形成环或第二个继任者时，什么都不写。
  const prior = await priorToSupersede(ctx, existing, source.entry.id, known);
  const { shard, created, version, recorded } = await store.entries(input.kind).upsert(entry, { at: stamp(ctx) });
  if (recorded) await store.changes.append(versionChanges([recorded]));
  const current: Entry = { ...entry, version };
  await refreshIndex(ctx, input.kind, current);
  const replaced = prior ? await supersedePriorCapture(ctx, prior, source.entry.id) : undefined;
  return { source: source.entry, sourceExisted: source.existed, entry: current, created, shard, ...(replaced ? { supersededSource: replaced } : {}) };
}

/**
 * 改写一条时，此前那一次捕获被这一次取代。
 *
 * 不建立这条关系的话，每改写一次就留下一条无人引用的旧原件，未归档清单会被它们填满。
 * 建立之后，依据旧原件登记的事实仍然指得回它，而读到它的一方会同时看到它已被取代 —— 这正是
 * 伴随信息要解决的问题，证据链因此完整。
 *
 * 同一份原件可能被多条条目引用（同一位置、同一份字节的捕获只登记一次）。其中一条改写时，
 * 原件对其余条目仍然有效，不取代；最后一条引用它的条目改写时才取代。否则每改写一条就给
 * 同一份原件添一个继任者。返回要取代的原件 id；不需要取代时返回 undefined。
 */
async function priorToSupersede(ctx: Context, previous: Entry | undefined, newSourceId: string, known: Set<string>): Promise<string | undefined> {
  const prior = previous?.sources?.[0]?.sourceId;
  if (!previous || !prior || prior === newSourceId) return undefined;
  const citedElsewhere = (await allEntries(ctx)).some((e) => e.id !== previous.id && (e.sources ?? []).some((x) => x.sourceId === prior));
  if (citedElsewhere) return undefined;
  const relations = await ctx.store.relations.read();
  if (!relations.some((r) => r.from === prior && r.type === 'supersededBy' && r.to === newSourceId)) {
    assertSupersession(relations, prior, newSourceId, (x) => known.has(x) || x === newSourceId);
  }
  return prior;
}

async function supersedePriorCapture(ctx: Context, prior: string, newSourceId: string): Promise<string> {
  const { store } = ctx;
  const current = await store.relations.read();
  if (!current.some((r) => r.from === prior && r.type === 'supersededBy' && r.to === newSourceId)) {
    const relations = [...current, { from: prior, type: 'supersededBy' as const, to: newSourceId, provenance: 'human' as const, basis: '同一位置上的再次捕获' }];
    await store.relations.write(relations);
    await store.closure.write(buildClosure(relations));
  }
  const marks = await store.marks.read();
  const before = marks.status ?? {};
  await store.marks.write({ ...marks, status: { ...before, [prior]: 'retired' } });
  await settleStatus(ctx, [prior], before, stamp(ctx));
  return prior;
}

async function registerSource(ctx: Context, input: CaptureInput): Promise<{ entry: Entry; existed: boolean }> {
  const { store, kinds } = ctx;
  const key = kinds.composeKey(input.sourceKind, input.sourceSegments);
  const all = await store.entries(input.sourceKind).read();
  const hit = all.find((e) => e.key === key);
  if (hit) {
    // 同一位置、同一份字节：同一条原件，不重复登记。字节不同则是另一次捕获，末段应当不同。
    if (hit.fingerprint === input.bytes.hash) return { entry: hit, existed: true };
    await store.rejections.append([{ at: stamp(ctx), kind: input.sourceKind, key, reason: 'key-collision', held: hit.fingerprint, incoming: input.bytes.hash, locator: input.locator }]);
    throw new Blocked(`'${key}' 已登记为 ${hit.id}，但字节不同。同一位置上的不同内容是两次捕获，请使用不同的末段。`);
  }
  const entry: Entry = {
    id: kinds.mintId(input.sourceKind),
    key,
    kind: input.sourceKind,
    title: input.title,
    fingerprint: input.bytes.hash,
    provenance: { fingerprint: 'derived', 'data.locator': 'human' },
    data: { locator: input.locator, extent: input.bytes.extent, acquiredAt: ctx.now().toISOString().slice(0, 10), mediaType: null, docNumber: null, validity: { from: null, to: null, basis: null } },
  };
  const { recorded, version } = await store.entries(input.sourceKind).upsert(entry, { at: stamp(ctx) });
  await store.changes.append([...(recorded ? versionChanges([recorded]) : []), { kind: input.sourceKind, id: entry.id, key: entry.key, what: 'source-added', at: stamp(ctx) }]);
  await refreshIndex(ctx, input.sourceKind, { ...entry, version });
  return { entry: { ...entry, version }, existed: false };
}

export interface RetireInput {
  id: string;
  /** 指向替代者。缺省表示废止且无替代，这是最容易遗漏的一种情况，因为没有任何指针指向它。 */
  supersededBy?: string;
  /** 注销的理由。必填：与裁定文件中的注销、inbox dismiss 一致，决定必须写得下来。 */
  basis: string;
  /** 只用于废止且无替代：废止的生效日期（YYYY-MM-DD）。只在显式给出查询日期时比较。 */
  from?: string;
}

export interface RetireResult {
  entry: Entry;
  supersededBy?: string;
  relations: number;
}

/**
 * 注销一条条目。
 *
 * 走显式的注销而不是对账的无法配对路径：人工删除一条不需要任何判断，而无法配对那条路是
 * 为「结构变了、逐条对不上」准备的，它要求人逐条裁定。
 */
export function retire(ctx: Context, input: RetireInput): Promise<RetireResult> {
  return withLock(ctx, 'retire', (locked) => retireLocked(locked, input));
}

async function retireLocked(ctx: Context, input: RetireInput): Promise<RetireResult> {
  const { store } = ctx;
  if (typeof input.basis !== 'string' || !input.basis.trim()) throw new Error('缺少 --basis。注销是一项决定，理由必须写得下来：用 --basis 写明依据。');
  const entry = (await allEntries(ctx)).find((e) => e.id === input.id);
  if (!entry) throw new Error(`条目 ${input.id} 不存在。`);
  if (input.from !== undefined && (input.supersededBy || !isIsoDate(input.from))) {
    throw new Error(input.supersededBy ? 'from 只用于废止且无替代；取代的生效时间读自替代者的生效期。' : `日期的写法不对：${input.from}。应为 YYYY-MM-DD。`);
  }
  if (input.supersededBy && !(await allIds(ctx)).has(input.supersededBy)) {
    throw new Error(`替代者 ${input.supersededBy} 不是一条已登记的条目。`);
  }
  let relations = await store.relations.read();
  if (input.supersededBy) {
    const ids = await allIds(ctx);
    assertSupersession(relations, input.id, input.supersededBy, (x) => ids.has(x));
  }

  const marks = await store.marks.read();
  const status: Record<string, Status> = { ...(marks.status ?? {}), [input.id]: 'retired' };
  // 不给替代者即为废止且无替代：记下这一点，容器被取代时它也不继承（S3 的例外）。
  const noSuccessor = { ...(marks.noSuccessor ?? {}) };
  if (input.supersededBy) delete noSuccessor[input.id];
  else noSuccessor[input.id] = { reason: input.basis, at: stamp(ctx), ...(input.from ? { from: input.from } : {}) };
  await store.marks.write({ ...marks, status, noSuccessor });

  // 去重后追加：注销本身是幂等的（重复设置同一个状态没有影响），关系却不是。
  // 崩溃后重试时重复追加会让同一条取代关系出现两次，而闭包看不出区别。
  if (input.supersededBy && !relations.some((r) => r.from === input.id && r.type === 'supersededBy' && r.to === input.supersededBy)) {
    relations = [...relations, { from: input.id, type: 'supersededBy', to: input.supersededBy, provenance: 'human', basis: input.basis }];
    await store.relations.write(relations);
    await store.closure.write(buildClosure(relations));
  }
  await settleStatus(ctx, [entry.id], marks.status ?? {}, stamp(ctx));
  return { entry, ...(input.supersededBy ? { supersededBy: input.supersededBy } : {}), relations: relations.length };
}

/** 已注销的条目不进索引，但仍然按 id 取得到。分片由存储实现挑选，这一层不了解分片规则。 */
async function refreshIndex(ctx: Context, kind: string, entry: Entry): Promise<void> {
  const { store } = ctx;
  const status = (await store.marks.read()).status ?? {};
  await store.index(kind).upsert(entry, indexable(await store.entries(kind).read(), status).sort(compareKey));
}
