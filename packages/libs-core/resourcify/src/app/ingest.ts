/**
 * ③ ingest 那条线的用例:登记原件 → staging → 对账 → 验收 → 写盘 → 建索引。
 *
 * 三条纪律(§5③):产出目录先清空再写;注册表的门开在写盘之前;判据变更即迁移。
 */
import type { Segment } from '../domain/kind.js';
import type { Candidate, CandidateFile, Entry, Staged } from '../domain/entry.js';
import { hasDiscrepancies, reconcile, renderReport, resolvedOf, summaryLine } from '../domain/reconcile.js';
import { buildClosure, indexable, withRetired } from '../domain/companion.js';
import { hasErrors, summarize, validateKind, type Finding, type Summary } from '../domain/validate.js';
import { toPending } from '../domain/adjudicate.js';
import { diffEntries } from '../domain/support.js';
import type { Store } from '../store/store.js';
import { allIds, Blocked, day, stamp, type Context } from './context.js';

// ---------------------------------------------------------------- source add(L0)

export interface SourceAddInput {
  kind: string;
  segments: readonly Segment[];
  locator: string;
  /** 原件的字节指纹与大小。取字节是适配器的事 —— locator 可能是路径、桶、纸本。 */
  bytes: { hash: string; extent: number };
  title?: string;
  mediaType?: string | null;
  docNumber?: string | null;
  validity?: { from?: string | null; to?: string | null; basis?: string | null };
  /** §6.5 · 废止清单里出现的旧文号 —— 印刷线索,直接建边,不进队列。 */
  supersedes?: readonly string[];
  supersedesText?: string;
}

export type SourceAddResult =
  | { status: 'existing'; entry: Entry }
  | { status: 'added'; entry: Entry; edges: Array<{ from: string; to: string; doc: string }>; asserts: readonly string[] };

export async function sourceAdd(ctx: Context, input: SourceAddInput): Promise<SourceAddResult> {
  const { store, kinds } = ctx;
  const key = kinds.composeKey(input.kind, input.segments);
  const existing = await store.entries(input.kind).read();
  const hit = existing.find((e) => e.key === key);
  if (hit) {
    if (hit.fingerprint === input.bytes.hash) return { status: 'existing', entry: hit };
    // 位置一样、字节不同 = 段切少了(版次没进 key)。自动铸新的会让两版共用一个位置。
    throw new Blocked(
      `'${key}' 已登记为 ${hit.id},但字节指纹不同(${hit.fingerprint.slice(0, 12)}… vs ${input.bytes.hash.slice(0, 12)}…)。\n` +
        '这是新版次 —— 但 key 没有能区分版次的段,另铸会撞键。走 add-kind 补那一段。',
    );
  }
  const entry: Entry = {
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
      docNumber: input.docNumber ?? null, // 单列。废止清单、引用、冲突提名都靠它对上。
      validity: { from: input.validity?.from ?? null, to: input.validity?.to ?? null, basis: input.validity?.basis ?? null }, // 取不到就置空,不推测。
    },
  };
  // 先把旧文号都找齐再写盘 —— 找不到就一个字都不写。
  const all = [...existing, entry];
  const edges = (input.supersedes ?? []).filter(Boolean).map((doc) => {
    const old = all.find((e) => (e.data as { docNumber?: string } | undefined)?.docNumber === doc);
    if (!old) throw new Error(`--supersedes ${doc} 找不到对应的 source —— 先把旧版登记进来,或者核对文号`);
    return { from: old.id, to: entry.id, doc };
  });

  await store.entries(input.kind).write(all);
  await store.index(input.kind).build(all);
  await store.changes.append([{ kind: input.kind, id: entry.id, key, what: 'source-added', at: stamp(ctx) }]);
  if (edges.length) {
    const relations = [...(await store.relations.read()), ...edges.map((e) => ({ from: e.from, type: 'supersededBy' as const, to: e.to, provenance: 'printed' as const, basis: input.supersedesText ?? `废止条款提到 ${e.doc}` }))];
    const marks = await store.marks.read();
    marks.status = { ...marks.status, ...Object.fromEntries(edges.map((e) => [e.from, 'retired' as const])) };
    await store.relations.write(relations);
    await store.marks.write(marks);
    await store.closure.write(buildClosure(relations));
  }
  return { status: 'added', entry, edges, asserts: kinds.assertsOf(input.kind) };
}

// ---------------------------------------------------------------- ingest → staging

export interface IngestInput {
  kind: string;
  file: CandidateFile;
  extractorVersion?: string;
  /** 每条记录的 sourceId 都要对得上,而且那条 source 必须登记过。I8 的门开在这里比开在验收更早。 */
  sourceId?: string;
}

export async function ingest(ctx: Context, input: IngestInput): Promise<{ staged: number }> {
  const { store, kinds } = ctx;
  const { kind, file } = input;
  if (!kinds.has(kind)) throw new Error(`'${kind}' 未声明 —— 先走 add-kind`);
  if (file.kind && file.kind !== kind) throw new Error(`候选文件说自己是 '${file.kind}',与 --kind ${kind} 不符`);
  const extractorVersion = input.extractorVersion ?? file.extractorVersion;
  if (!extractorVersion) throw new Error('缺 --extractor-version —— 判据变更即迁移,没有版本就对不出「这是同一版判据吗」');

  // 判据失效要出声:这一轮产出 0 条而上一轮不是 0,当作异常,不当作「这批材料没有」。
  const before = (await store.entries(kind).read()).length;
  if (file.records.length === 0 && before > 0) throw new Blocked(`判据这一轮产出 0 条,上一轮有 ${before} 条 —— 当作判据失效处理,不当作「这批材料没有」`);

  if (input.sourceId) {
    if (!(await allIds(ctx)).has(input.sourceId)) throw new Error(`--source ${input.sourceId} 没有登记 —— 先 resourcify source add`);
    const wrong = file.records.filter((r) => !(r.sources ?? []).some((x) => x.sourceId === input.sourceId));
    if (wrong.length) throw new Error(`${wrong.length} / ${file.records.length} 条记录的 sources[] 里没有 ${input.sourceId}(例:${JSON.stringify(wrong[0].segments)})`);
  }

  const external = kinds.externalFingerprint(kind);
  if (external) {
    // 框架算不了就**要判据交**,不能留空 —— 留空的话对账每一条都是「改过」。
    const missing = file.records.filter((r) => !r.fingerprint);
    if (missing.length) throw new Error(`'${kind}' 的指纹输入不在条目里(${external}),框架算不了 —— 候选记录要自带 fingerprint,${missing.length} / ${file.records.length} 条没带。`);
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
  /** 非空 = 挡住了:对账文件写在这里,resolved 没写。 */
  report?: string;
}

/** 四态对账。**配不上就停**,产对账文件与待裁定队列,不写 resolved。`against` 指上一版产物的注册表。 */
export async function reconcileStaged(ctx: Context, input: { kind: string; against?: Store }): Promise<ReconcileResult> {
  const { store, kinds } = ctx;
  const { kind } = input;
  const staged = await store.staging(kind).read();
  if (!staged) throw new Error(`没有 staging —— 先跑 resourcify ingest --kind ${kind}`);
  // **已注销的不参加对账。** 它们是人裁定过的结果;不排掉的话每跑一次都会重新报一次「配不上」。
  const retired = (await store.marks.read()).status ?? {};
  const previous: Staged[] = (await (input.against ?? store).entries(kind).read()).filter((e) => retired[e.id] !== 'retired');

  // 把上一轮已经铸过、并且**印在待裁定队列里给人看过**的 id 带回来。
  const minted = await store.minted(kind).read();
  for (const rec of staged.records) if (!rec.id && minted[rec.key]) rec.id = minted[rec.key];

  const r = reconcile<Staged>(previous, staged.records, () => kinds.mintId(kind));
  await store.minted(kind).write({ ...minted, ...Object.fromEntries(resolvedOf(r).map((e) => [e.key, e.id])) });
  const line = summaryLine(r);
  if (hasDiscrepancies(r)) {
    const at = stamp(ctx);
    const report = await store.report(kind, renderReport(r, { kind, scope: store.root, extractorVersion: staged.extractorVersion }), at);
    await store.pending(kind).write({ schema: 'resourcify/pending/1', kind, at, items: toPending(r) });
    return { line, unmatched: r.unmatched.length, report };
  }
  const entries = resolvedOf(r).map(({ origin: _o, ...e }) => e as Entry);
  await store.resolved(kind).write({ schema: 'resourcify/resolved/1', kind, extractorVersion: staged.extractorVersion, stagedFingerprint: (await store.stagingFingerprint(kind))!, entries });
  return { line, unmatched: 0 };
}

// ---------------------------------------------------------------- validate

export interface ValidateResult {
  source: 'resolved' | 'committed';
  entries: Entry[];
  findings: Finding[];
  summary: Summary[];
  ok: boolean;
}

/** 验收对过账的产物;没有就验已写盘的。 */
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

export async function commit(ctx: Context, kind: string): Promise<CommitResult> {
  const { store } = ctx;
  const resolved = await store.resolved(kind).read();
  if (!resolved) throw new Error('没有对过账的产物 —— 不许在没跑对账的情况下写盘');
  // **这道门是 ③ 在 ⑤ 之前的落点。** 一份上一轮留下的 resolved 会让 commit 在对账正挡着的时候照样写盘。
  const current = await store.stagingFingerprint(kind);
  if (current !== undefined && resolved.stagedFingerprint !== current) {
    throw new Blocked(`对的不是当前这一批 staging —— 上一次对账要么没跑,要么被「配不上」挡住了。\n**不写盘。** 先 resourcify reconcile --kind ${kind}。`);
  }
  const before = await store.entries(kind).read();
  const toWrite = withRetired(resolved.entries, before, (await store.marks.read()).status);
  const errors = validateKind(ctx.kinds, kind, toWrite, await allIds(ctx)).filter((f) => f.severity === 'error');
  if (errors.length) throw new Blocked(`提交验收失败：${errors.length} 项错误。\n${summarize(errors).map((row) => `${row.check}: ${row.sample}`).join('\n')}`);

  await store.minted(kind).write({}); // 进了注册表就不需要这张表了 —— 留着会变成第二个 id 真源。
  await store.changes.append(diffEntries(before, resolved.entries, stamp(ctx))); // §10.4 · 变更订阅
  const shards = await store.entries(kind).write(toWrite, resolved.extractorVersion);
  const relations = await store.relations.read();
  await store.closure.write(buildClosure(relations)); // 闭包在这里整层物化。不缓存。
  return { written: resolved.entries.length, kept: toWrite.length - resolved.entries.length, shards, relations: relations.length };
}

// ---------------------------------------------------------------- index build

export async function indexBuild(ctx: Context, kind: string): Promise<{ indexed: number; hidden: number; shards: number }> {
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

/** 撞键与分隔符统计 —— **定段位之前实跑一遍**,不凭印象。 */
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
