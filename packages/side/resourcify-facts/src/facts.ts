/**
 * 事实库的用例：登记事实、反查提及、事实队列。
 * 两条约束：事实变更时资源正文不作任何修改；分析器没有直接写入权限。
 */
import { allEntries, allIds, stamp, withLock, type Context, type Entry, type Provenance } from '@kedge-agentic/resourcify';
import { affectedNames, assertFact, currentValue, type Fact } from './model.js';
import { isNomination, sortNominations, sweepMentions, type Nominated } from './nominations.js';
import { kgDoc, queueDoc } from './store.js';
import { assertsOf, mentionKindsFor } from './declare.js';

export const listFacts = async (ctx: Context, subject?: string): Promise<Fact[]> => (await kgDoc(ctx.store).read()).facts.filter((f) => !subject || f.subject === subject);

export interface AssertInput {
  /** 设立性的 kind。只有声明了 asserts 的 kind 可以登记事实。 */
  kind: string;
  subject: string;
  attribute: string;
  value: string;
  from: string;
  to?: string | null;
  evidence: string;
  provenance?: Provenance;
}

/** 登记事实。只有设立性的 kind 可以登记；证据必须是一条已登记的条目。 */
export function assertFactFor(ctx: Context, input: AssertInput): Promise<{ fact: Fact; retired: Fact[] }> {
  return withLock(ctx, 'kg assert', (locked) => assertFactForLocked(locked, input));
}

async function assertFactForLocked(ctx: Context, input: AssertInput): Promise<{ fact: Fact; retired: Fact[] }> {
  const declared = assertsOf(ctx.kinds, input.kind);
  if (!declared.includes(input.attribute)) {
    throw new Error(
      `'${input.kind}' 未声明对 '${input.attribute}' 的设立权（已声明：${declared.join(' / ') || '无'}）。\n` +
        '任免通知设立「Z 任局长」；某份办法中的「由 X 局长审批」只是提及。不区分二者时，任何一份旧文件被重新处理都会把事实库回退到旧状态。',
    );
  }
  if (!(await allIds(ctx)).has(input.evidence)) throw new Error(`证据 ${input.evidence} 不是一条已登记的条目。没有证据的事实不予登记。`);
  const kg = await kgDoc(ctx.store).read();
  const r = assertFact(kg, { subject: input.subject, attribute: input.attribute, value: input.value, from: input.from, to: input.to ?? null, evidence: input.evidence, provenance: input.provenance ?? 'printed' });
  await kgDoc(ctx.store).write(kg);
  return r;
}

export interface SweepResult {
  fact: Fact;
  scope: string[];
  names: string[];
  hits: Array<{ entry: Entry; name: string; where: string }>;
  /** 已有依据同一事实的警示（已裁定或已在队列中）的条目 id：不再提名。 */
  skipped: string[];
  queued: number;
}

/**
 * 警示候选的文字。与日期无关：只陈述登记了什么、依据哪一条事实、自何日生效，
 * 不写「现行为」一类随时间失效的判断。是否已经生效由读取方按 `from` 自行取舍。
 */
export function advisoryText(fact: Fact, subject: string, name: string): string {
  const basis = `事实 ${fact.id}，自 ${fact.from} 生效，证据 ${fact.evidence}`;
  return name === subject ? `本条提及的「${name}」已登记新的取值 ${fact.value}（${basis}）` : `本条提及的「${name}」已登记由 ${fact.value} 继任（${subject}；${basis}）`;
}

/** 反查提及，产出警示候选而不是警示。姓名匹配只能产生候选。读取与日期无关：依据的是登记状态为现行的那一条事实。 */
export function sweep(ctx: Context, subject: string, attribute: string): Promise<SweepResult> {
  return withLock(ctx, 'kg sweep', (locked) => sweepLocked(locked, subject, attribute));
}

async function sweepLocked(ctx: Context, subject: string, attribute: string): Promise<SweepResult> {
  const scope = mentionKindsFor(ctx.kinds, attribute);
  if (!scope.length) throw new Error(`没有任何 kind 声明 mentions: ["${attribute}"]，反查范围为空。该范围由人工设定，设定过窄会漏报。`);
  const kg = await kgDoc(ctx.store).read();
  const fact = currentValue(kg, subject, attribute);
  if (!fact) throw new Error(`事实库中没有 ${subject}·${attribute} 的现行事实。请先运行 resourcify kg assert。`);

  const names = affectedNames(kg, subject, attribute);
  const all = await allEntries(ctx);
  const seen = new Set<string>();
  const hits: SweepResult['hits'] = [];
  for (const name of names) {
    for (const h of sweepMentions(all, name, scope)) {
      if (seen.has(h.entry.id)) continue;
      seen.add(h.entry.id);
      hits.push({ entry: h.entry, name, where: h.where });
    }
  }
  // 已有依据同一事实的警示（已裁定写入，或仍在队列中）时不再提名：重复运行不得产生重复候选。
  const pending = await queueDoc(ctx.store).read();
  const advised = new Set([
    ...((await ctx.store.marks.read()).advisory ?? []).filter((m) => m.fact === fact.id).map((m) => m.id),
    ...pending.flatMap((p) => (p.n.type === 'advisory' && p.n.fact === fact.id ? [p.n.id] : [])),
  ]);
  const fresh = hits.filter((h) => !advised.has(h.entry.id));
  const at = stamp(ctx);
  const queue = [
    ...pending,
    ...fresh.map((h) => ({
      n: { type: 'advisory' as const, id: h.entry.id, text: advisoryText(fact, subject, h.name), from: fact.from, fact: fact.id },
      basis: `正文含「${h.name}」；${subject}·${attribute} 由事实 ${fact.id} 登记为 ${fact.value}，自 ${fact.from} 生效`,
      provenance: 'derived' as const,
      evidence: fact.evidence,
      at,
    })),
  ];
  await queueDoc(ctx.store).write(queue);
  return { fact, scope, names, hits, skipped: hits.filter((h) => advised.has(h.entry.id)).map((h) => h.entry.id), queued: queue.length };
}

/** 候选入口。调用方先用 `isNomination` 校验形状；这里只负责排队。 */
export function enqueueNominations(ctx: Context, items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }> {
  return withLock(ctx, 'nominate', (locked) => enqueueNominationsLocked(locked, items));
}

async function enqueueNominationsLocked(ctx: Context, items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }> {
  const at = stamp(ctx);
  const queue = [...(await queueDoc(ctx.store).read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
  await queueDoc(ctx.store).write(queue);
  return { accepted: items.length, queued: queue.length };
}

/** 事实队列，按依据强度排序。裁定文件中的序号对应这个顺序。 */
export const factQueue = async (ctx: Context): Promise<Nominated[]> => sortNominations(await queueDoc(ctx.store).read());

export interface FactDecisions {
  by: string;
  accept?: number[];
  reject?: number[];
}

/** 事实负责人裁定。条目正文不作修改，指纹不变，对账不受影响。 */
export function applyFactDecisions(ctx: Context, adj: FactDecisions): Promise<{ accepted: number; rejected: number; remaining: number }> {
  return withLock(ctx, 'nominate --apply', (locked) => applyFactDecisionsLocked(locked, adj));
}

async function applyFactDecisionsLocked(ctx: Context, adj: FactDecisions): Promise<{ accepted: number; rejected: number; remaining: number }> {
  if (!adj.by) throw new Error('裁定文件缺少 `by` 字段。每次 apply 需要保留记录。');
  const q = await factQueue(ctx);
  const kg = await kgDoc(ctx.store).read();
  const marks = await ctx.store.marks.read();
  marks.advisory = [...(marks.advisory ?? [])];
  const log: unknown[] = [];
  const at = stamp(ctx);

  for (const i of adj.accept ?? []) {
    const item = q[i - 1];
    if (!item) throw new Error(`--apply 中的第 ${i} 条不在队列中（共 ${q.length} 条）`);
    if (!isNomination(item)) throw new Error(`第 ${i} 条候选的类型、字段、日期或来源等级无效`);
    const n = item.n;
    if (n.type === 'advisory') {
      // 经人工裁定后，provenance 提升为 human。警示的精度要求高于召回。
      // 同一条目已有依据同一事实（或文字相同）的警示时不重复写入。
      const same = marks.advisory.some((m) => m.id === n.id && (n.fact ? m.fact === n.fact : m.text === n.text));
      if (!same) marks.advisory.push({ id: n.id, text: n.text, provenance: 'human', evidence: item.evidence, at: at.slice(0, 10), ...(n.from ? { from: n.from } : {}), ...(n.fact ? { fact: n.fact } : {}) });
    } else if (n.type === 'fact') {
      assertFact(kg, { subject: n.subject, attribute: n.attribute, value: n.value, from: n.from, to: n.to ?? null, evidence: item.evidence, provenance: 'human' });
    } else {
      const ent = kg.entities.find((e) => e.id === n.entityId);
      if (!ent) throw new Error(`实体 ${n.entityId} 不存在`);
      if (!ent.aliases.includes(n.name)) ent.aliases.push(n.name);
      ent.provenance = 'human'; // 实体链接只能由人工确认，程序只能产生候选。
    }
    log.push({ i, ...item });
  }

  const decided = new Set([...(adj.accept ?? []), ...(adj.reject ?? [])]);
  await queueDoc(ctx.store).write(q.filter((_, idx) => !decided.has(idx + 1)));
  await kgDoc(ctx.store).write(kg);
  await ctx.store.marks.write(marks);
  await ctx.store.decision('facts', { schema: 'resourcify/fact-decision/1', by: adj.by, at, accepted: log }, at);
  return { accepted: adj.accept?.length ?? 0, rejected: adj.reject?.length ?? 0, remaining: q.length - decided.size };
}

