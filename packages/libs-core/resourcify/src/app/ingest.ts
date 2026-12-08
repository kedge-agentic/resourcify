/**
 * 写入路径的用例：登记原件、staging、对账、验收、写入、建立索引。
 *
 * 三条约束：产出目录先清空再写入；注册表的检查在写入之前执行；判定规则变更即视为迁移。
 */
import type { Segment } from '../domain/kind.js';
import type { Candidate, CandidateFile, Entry, Staged } from '../domain/entry.js';
import { hasDiscrepancies, reconcile, renderReport, resolvedOf, reusedPositions, summaryLine, type ReusedPosition } from '../domain/reconcile.js';
import { assertSupersession, buildClosure, indexable, withRetired } from '../domain/companion.js';
import { hasErrors, summarize, validateKind, type Finding, type Summary } from '../domain/validate.js';
import { toPending } from '../domain/adjudicate.js';
import { versionChanges } from '../domain/support.js';
import type { Store } from '../store/store.js';
import { fingerprint } from '../domain/kind.js';
import { allIds, Blocked, day, stamp, withLock, type Context } from './context.js';
import { settleStatus } from './status.js';

// ---------------------------------------------------------------- source add(L0)

export interface SourceAddInput {
  kind: string;
  segments: readonly Segment[];
  locator: string;
  /** 原件的字节指纹与大小。读取字节由适配器负责，locator 可以是路径、对象存储或纸质材料。 */
  bytes: { hash: string; extent: number };
  title?: string;
  mediaType?: string | null;
  docNumber?: string | null;
  validity?: { from?: string | null; to?: string | null; basis?: string | null };
  /** 废止清单中出现的旧文号。属于印刷来源，直接建立关系，不进入队列。 */
  supersedes?: readonly string[];
  supersedesText?: string;
}

export type SourceAddResult =
  /** 同一份材料已登记。edges 是废止清单对应的取代关系；上次登记中途失败时，缺少的关系、状态与索引在这次补齐。 */
  | { status: 'existing'; entry: Entry; edges: Array<{ from: string; to: string; doc: string }> }
  | { status: 'added'; entry: Entry; edges: Array<{ from: string; to: string; doc: string }> };

export function sourceAdd(ctx: Context, input: SourceAddInput): Promise<SourceAddResult> {
  return withLock(ctx, 'source add', (locked) => sourceAddLocked(locked, input));
}

async function sourceAddLocked(ctx: Context, input: SourceAddInput): Promise<SourceAddResult> {
  const { store, kinds } = ctx;
  const key = kinds.composeKey(input.kind, input.segments);
  const existing = await store.entries(input.kind).read();
  const hit = existing.find((e) => e.key === key);
  if (hit && hit.fingerprint !== input.bytes.hash) {
    // 位置相同而字节不同，说明段位不足（版次未进入 key）。自动生成新 id 会使两个版次共用一个位置。
    // 先留下记录：材料连原件都建不起来，因此它不在任何查询的范围内，没有这一条就没有人会再记得它。
    await store.rejections.append([{ at: day(ctx), kind: input.kind, key, reason: 'key-collision', held: hit.fingerprint, incoming: input.bytes.hash, locator: input.locator }]);
    throw new Blocked(
      `'${key}' 已登记为 ${hit.id}，但字节指纹不同（${hit.fingerprint.slice(0, 12)}… 与 ${input.bytes.hash.slice(0, 12)}…）。\n` +
        '这是一个新版次，而 key 没有能区分版次的段，另行生成 id 会造成位置冲突。种类已发布时请用 resourcify migrate 补充该段（见 resourcify audit 的提示）。',
    );
  }
  // 同一份材料已登记时不重新生成 id，但仍然走完后面的步骤：上一次登记可能在写入条目之后、
  // 写入关系与状态之前失败，重试同一输入时把缺少的部分补齐。每一步都先核对再写入，重复执行没有影响。
  const entry: Entry = hit ?? {
    id: kinds.mintId(input.kind),
    key,
    kind: input.kind,
    title: input.title ?? input.locator,
    fingerprint: input.bytes.hash,
    provenance: { fingerprint: 'derived', 'data.locator': 'human' },
    data: {
      locator: input.locator,
      extent: input.bytes.extent,
      acquiredAt: day(ctx),
      mediaType: input.mediaType ?? null,
      docNumber: input.docNumber ?? null, // 单独列出。废止清单、引用、冲突候选都依据它匹配。
      validity: { from: input.validity?.from ?? null, to: input.validity?.to ?? null, basis: input.validity?.basis ?? null }, // 取不到时置空，不推测。
    },
  };
  // 先找齐全部旧文号并核对取代关系，再写入。任一文号找不到或关系不成立时不写入任何内容。
  const all = hit ? existing : [...existing, entry];
  const edges = (input.supersedes ?? []).filter(Boolean).map((doc) => {
    const old = all.find((e) => (e.data as { docNumber?: string } | undefined)?.docNumber === doc);
    if (!old) throw new Error(`--supersedes ${doc} 找不到对应的原件。请先登记旧版，或核对文号。`);
    return { from: old.id, to: entry.id, doc };
  });
  const at = stamp(ctx);
  let relations = await store.relations.read();
  const missing = edges.filter((e) => !relations.some((r) => r.from === e.from && r.type === 'supersededBy' && r.to === e.to));
  for (const e of missing) {
    assertSupersession(relations, e.from, e.to, (id) => all.some((x) => x.id === id));
    relations = [...relations, { from: e.from, type: 'supersededBy' as const, to: e.to, provenance: 'printed' as const, basis: input.supersedesText ?? `废止条款提到 ${e.doc}` }];
  }

  if (!hit) await store.changes.append(versionChanges((await store.entries(input.kind).write(all, { at })).versions));
  if (!(await store.changes.read()).some((c) => c.id === entry.id && c.what === 'source-added')) {
    await store.changes.append([{ kind: input.kind, id: entry.id, key, what: 'source-added', at }]);
  }
  if (missing.length) {
    await store.relations.write(relations);
    await store.closure.write(buildClosure(relations));
  }
  const marks = await store.marks.read();
  const before = marks.status ?? {};
  const status = { ...before, ...Object.fromEntries(edges.map((e) => [e.from, 'retired' as const])) };
  if (edges.some((e) => before[e.from] !== 'retired')) await store.marks.write({ ...marks, status });
  await settleStatus(ctx, edges.map((e) => e.from), before, at);
  // 索引在状态写入之后建立：被取代的旧版已注销，不进入索引。
  await store.index(input.kind).build(indexable(all, status));
  return hit ? { status: 'existing', entry, edges } : { status: 'added', entry, edges };
}

// ---------------------------------------------------------------- ingest → staging

export interface IngestInput {
  kind: string;
  file: CandidateFile;
  extractorVersion?: string;
  /** 每条记录的 sourceId 都必须匹配，且该原件必须已登记。I8 的检查在此处执行，早于验收。 */
  sourceId?: string;
}

export function ingest(ctx: Context, input: IngestInput): Promise<{ staged: number }> {
  return withLock(ctx, 'ingest', (locked) => ingestLocked(locked, input));
}

async function ingestLocked(ctx: Context, input: IngestInput): Promise<{ staged: number }> {
  const { store, kinds } = ctx;
  const { kind, file } = input;
  if (!kinds.has(kind)) throw new Error(`'${kind}' 未声明。请先通过 add-kind 声明。`);
  if (file.kind && file.kind !== kind) throw new Error(`候选文件声明的 kind 为 '${file.kind}'，与 --kind ${kind} 不符`);
  const extractorVersion = input.extractorVersion ?? file.extractorVersion;
  if (!extractorVersion) throw new Error('缺少 --extractor-version。判定规则变更即视为迁移，没有版本号就无法判断两轮产出是否来自同一版判定规则。');

  // 判定规则失效必须显式报告：本轮产出 0 条而上一轮不为 0，视为异常，不视为「这批材料没有内容」。
  const before = (await store.entries(kind).read()).length;
  if (file.records.length === 0 && before > 0) throw new Blocked(`判定规则本轮产出 0 条，上一轮有 ${before} 条。按判定规则失效处理，不视为「这批材料没有内容」。`);

  if (input.sourceId) {
    if (!(await allIds(ctx)).has(input.sourceId)) throw new Error(`--source ${input.sourceId} 未登记。请先运行 resourcify source add。`);
    const wrong = file.records.filter((r) => !(r.sources ?? []).some((x) => x.sourceId === input.sourceId));
    if (wrong.length) throw new Error(`${wrong.length} / ${file.records.length} 条记录的 sources[] 中没有 ${input.sourceId}（例：${JSON.stringify(wrong[0].segments)}）`);
  }

  const external = kinds.externalFingerprint(kind);
  if (external) {
    // 框架无法计算时必须由判定规则提交，不能留空。留空时对账会把每一条都判定为已修订。
    const missing = file.records.filter((r) => !r.fingerprint);
    if (missing.length) throw new Error(`'${kind}' 的指纹输入不在条目内（${external}），框架无法计算。候选记录必须自带 fingerprint，${missing.length} / ${file.records.length} 条缺少该字段。`);
  }
  const records: Staged[] = file.records.map((r) => {
    const s: Staged = { key: kinds.composeKey(kind, r.segments), kind, title: r.title, description: r.description, data: r.data, sources: r.sources, provenance: r.provenance, extractorVersion, origin: r.origin, fingerprint: '' };
    s.fingerprint = external ? r.fingerprint! : kinds.fingerprintOf(kind, s);
    return s;
  });
  await store.staging(kind).write({ schema: 'resourcify/staging/1', kind, extractorVersion, records });
  return { staged: records.length };
}

// ---------------------------------------------------------------- reconcile

export interface ReconcileResult {
  line: string;
  unmatched: number;
  /** 非空表示对账未通过：对账报告写入该路径，resolved 未写入。 */
  report?: string;
  /** 新增条目占用了已注销条目留下的位置。只是线索，不阻塞。 */
  reused: ReusedPosition[];
  /** 对账通过但有线索时，线索写入的报告路径。 */
  notes?: string;
}

/** 四态对账。存在无法配对的记录时停止，产出对账报告与待裁定队列，不写 resolved。`against` 指上一版产物的注册表。 */
export function reconcileStaged(ctx: Context, input: { kind: string; against?: Store }): Promise<ReconcileResult> {
  return withLock(ctx, 'reconcile', (locked) => reconcileLocked(locked, input));
}

async function reconcileLocked(ctx: Context, input: { kind: string; against?: Store }): Promise<ReconcileResult> {
  const { store, kinds } = ctx;
  const { kind } = input;
  const staged = await store.staging(kind).read();
  if (!staged) throw new Error(`没有 staging。请先运行 resourcify ingest --kind ${kind}。`);
  // 已注销的条目不参与对账。它们是人工裁定的结果；不排除时每次对账都会重新报告为无法配对。
  const marks = await store.marks.read();
  const retired = marks.status ?? {};
  const kept = marks.kept ?? {};
  const committed = await store.entries(kind).read();
  const all = await (input.against ?? store).entries(kind).read();
  const previous: Staged[] = all.filter((e) => retired[e.id] !== 'retired');

  // 恢复上一轮新生成、并且已在待裁定队列中呈现给人工查看的 id。只恢复从未进入注册表的 id：
  // 已登记的 id（包括已注销的）一律不经由这张表回到另一条记录上，否则一个已注销的 id 会带着新内容复活。
  const registered = new Set(committed.map((e) => e.id));
  const minted = Object.fromEntries(Object.entries(await store.minted(kind).read()).filter(([, id]) => !registered.has(id) && retired[id] !== 'retired'));
  for (const rec of staged.records) if (!rec.id && minted[rec.key]) rec.id = minted[rec.key];

  // keep 只对裁定时的那一批 staging 有效。没有记录 staging 的旧裁定视为已失效，重新进入队列。
  const stagedFingerprint = (await store.stagingFingerprint(kind))!;
  const r = reconcile<Staged>(previous, staged.records, () => kinds.mintId(kind), (before) => !!kept[before.id]?.staging && kept[before.id].staging === stagedFingerprint);
  await store.minted(kind).write({ ...minted, ...Object.fromEntries(r.added.map((e) => [e.key, e.id])) });
  const line = summaryLine(r);
  const relations = await store.relations.read();
  const reused = reusedPositions(r.added, all.filter((e) => retired[e.id] === 'retired').map((e) => {
    const edge = relations.find((x) => x.from === e.id && x.type === 'supersededBy');
    const reason = marks.noSuccessor?.[e.id]?.reason ?? edge?.basis;
    return { key: e.key, id: e.id, ...(reason ? { reason } : {}), ...(edge ? { supersededBy: edge.to } : {}) };
  }));
  const at = stamp(ctx);
  const rendered = () => renderReport(r, { kind, scope: store.root, extractorVersion: staged.extractorVersion, reused });
  if (hasDiscrepancies(r)) {
    const report = await store.report(kind, rendered(), at);
    await store.pending(kind).write({ schema: 'resourcify/pending/1', kind, at, stagedFingerprint, items: toPending(r) });
    return { line, unmatched: r.unmatched.length, report, reused };
  }
  const entries = resolvedOf(r).map(({ origin: _o, ...e }) => e as Entry);
  await store.resolved(kind).write({ schema: 'resourcify/resolved/1', kind, extractorVersion: staged.extractorVersion, stagedFingerprint, entries });
  return { line, unmatched: 0, reused, ...(reused.length ? { notes: await store.report(kind, rendered(), at) } : {}) };
}

// ---------------------------------------------------------------- validate

export interface ValidateResult {
  source: 'resolved' | 'committed';
  entries: Entry[];
  findings: Finding[];
  summary: Summary[];
  ok: boolean;
}

/** 验收已对账的产物；没有时验收已写入的条目。 */
export async function validateStaged(ctx: Context, kind: string): Promise<ValidateResult> {
  const resolved = await ctx.store.resolved(kind).read();
  const entries = resolved ? resolved.entries : await ctx.store.entries(kind).read();
  const findings = validateKind(ctx.kinds, kind, entries, await allIds(ctx));
  return { source: resolved ? 'resolved' : 'committed', entries, findings, summary: summarize(findings), ok: !hasErrors(findings) };
}

// ---------------------------------------------------------------- commit

export interface CommitResult {
  written: number;
  kept: number;
  shards: number;
  relations: number;
}

/**
 * 写入注册表。顺序保证中途失败时重新执行 `commit` 即可恢复：
 *
 * 1. 变更记录先追加，并带上本批的标识（staging 指纹加写入前状态的指纹）。重新执行时写入前状态
 *    未变，标识相同，已追加过的记录不再追加；条目已经写入时差异为空，同样不追加。
 * 2. 条目整体替换（存储实现保证读者不会读到空目录）。
 * 3. 闭包重算。
 * 4. 最后清空 minted 表。在此之前失败时，resolved 仍然带着全部 id，重新执行不需要这张表。
 */
export function commit(ctx: Context, kind: string): Promise<CommitResult> {
  return withLock(ctx, 'commit', (locked) => commitLocked(locked, kind));
}

async function commitLocked(ctx: Context, kind: string): Promise<CommitResult> {
  const { store } = ctx;
  const resolved = await store.resolved(kind).read();
  if (!resolved) throw new Error('没有已对账的产物。未经对账不得写入。');
  // 这道检查保证注册表的检查在写入之前执行。上一轮遗留的 resolved 会使 commit 在对账未通过时照常写入。
  const current = await store.stagingFingerprint(kind);
  if (current !== undefined && resolved.stagedFingerprint !== current) {
    throw new Blocked(`对账结果对应的不是当前这一批 staging：上一次对账未运行，或因存在无法配对的记录而停止。不写入。请先运行 resourcify reconcile --kind ${kind}。`);
  }
  const before = await store.entries(kind).read();
  const status = (await store.marks.read()).status ?? {};
  const toWrite = withRetired(resolved.entries, before, status);
  const retired = new Set(toWrite.filter((e) => status[e.id] === 'retired').map((e) => e.id));
  const errors = validateKind(ctx.kinds, kind, toWrite, await allIds(ctx), retired).filter((f) => f.severity === 'error');
  if (errors.length) throw new Blocked(`提交验收失败：${errors.length} 项错误。\n${summarize(errors).map((row) => `${row.check}: ${row.sample}`).join('\n')}`);

  const batch = fingerprint(`${resolved.stagedFingerprint}|${before.map((e) => `${e.id}:${e.fingerprint}`).sort().join(',')}`);
  // 先写条目（存储层同时追加版本历史），再按历史补写变更记录。两步之间崩溃时，历史里带 batch 的
  // 版本尚未出现在变更记录中，下一次 commit 据此补上；按历史补写而不是按本次的返回值，正是为了这一种情况。
  const { shards } = await store.entries(kind).write(toWrite, { extractorVersion: resolved.extractorVersion, at: stamp(ctx), batch });
  const logged = new Set((await store.changes.read()).flatMap((c) => (c.batch ? [c.batch] : [])));
  const unlogged = (await store.entries(kind).history()).filter((r) => r.batch && !logged.has(r.batch));
  if (unlogged.length) await store.changes.append(versionChanges(unlogged)); // 变更订阅
  const relations = await store.relations.read();
  await store.closure.write(buildClosure(relations)); // 闭包在此处整层物化，不缓存。
  await store.minted(kind).write({}); // 进入注册表后不再需要这张表。保留会形成第二份 id 声明。
  return { written: resolved.entries.length, kept: toWrite.length - resolved.entries.length, shards, relations: relations.length };
}

// ---------------------------------------------------------------- index build

export function indexBuild(ctx: Context, kind: string): Promise<{ indexed: number; hidden: number; shards: number }> {
  return withLock(ctx, 'index build', (locked) => indexBuildLocked(locked, kind));
}

async function indexBuildLocked(ctx: Context, kind: string): Promise<{ indexed: number; hidden: number; shards: number }> {
  const all = await ctx.store.entries(kind).read();
  const entries = indexable(all, (await ctx.store.marks.read()).status);
  return { indexed: entries.length, hidden: all.length - entries.length, shards: await ctx.store.index(kind).build(entries) };
}

// ---------------------------------------------------------------- keystat

export interface Keystat {
  records: number;
  values: number;
  segments: readonly string[];
  separators: Array<{ sep: string; hits: number; samples: string[] }>;
  collisions: Array<[string, number]>;
}

/** 位置冲突与分隔符统计。确定段位之前对样本实际统计一遍，不凭印象决定。 */
export function keystat(ctx: Context, kind: string, records: readonly Candidate[], separators: readonly string[]): Keystat {
  const values = records.flatMap((r) => r.segments.map((s) => (s === null || s === undefined ? '' : String(s))));
  const count = new Map<string, number>();
  for (const r of records) {
    const k = ctx.kinds.composeKey(kind, r.segments);
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  return {
    records: records.length,
    values: values.length,
    segments: ctx.kinds.spec(kind)?.position?.segments ?? [],
    separators: (separators.length ? separators : ['/']).map((sep) => {
      const hits = values.filter((v) => v.includes(sep));
      return { sep, hits: hits.length, samples: hits.slice(0, 3) };
    }),
    collisions: [...count].filter(([, n]) => n > 1),
  };
}
