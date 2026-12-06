/**
 * 支持性系统的用例：登记事实、反查提及、事实队列、变更订阅。
 * 两条约束：事实变更时资源正文不作任何修改；分析器没有直接写入权限。
 */
import type { Entry, Provenance } from '../domain/entry.js';
import { affectedNames, assertFact, currentValue, type Fact } from '../domain/facts.js';
import { isNomination, sortNominations, sweepMentions, type Change, type Nominated } from '../domain/support.js';
import { allEntries, allIds, day, stamp, withLock, type Context } from './context.js';

export const listFacts = async (ctx: Context, subject?: string): Promise<Fact[]> => (await ctx.store.kg.read()).facts.filter((f) => !subject || f.subject === subject);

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
  const declared = ctx.kinds.assertsOf(input.kind);
  if (!declared.includes(input.attribute)) {
    throw new Error(
      `'${input.kind}' 未声明对 '${input.attribute}' 的设立权（已声明：${declared.join(' / ') || '无'}）。\n` +
        '任免通知设立「Z 任局长」；某份办法中的「由 X 局长审批」只是提及。不区分二者时，任何一份旧文件被重新处理都会把事实库回退到旧状态。',
    );
  }
  if (!(await allIds(ctx)).has(input.evidence)) throw new Error(`证据 ${input.evidence} 不是一条已登记的条目。没有证据的事实不予登记。`);
  const kg = await ctx.store.kg.read();
  const r = assertFact(kg, { subject: input.subject, attribute: input.attribute, value: input.value, from: input.from, to: input.to ?? null, evidence: input.evidence, provenance: input.provenance ?? 'printed' });
  await ctx.store.kg.write(kg);
  return r;
}

export interface SweepResult {
  fact: Fact;
  scope: string[];
  names: string[];
  hits: Array<{ entry: Entry; name: string; where: string }>;
  queued: number;
}

/** 反查提及，产出警示候选而不是警示。姓名匹配只能产生候选。 */
export function sweep(ctx: Context, subject: string, attribute: string): Promise<SweepResult> {
  return withLock(ctx, 'kg sweep', (locked) => sweepLocked(locked, subject, attribute));
}

async function sweepLocked(ctx: Context, subject: string, attribute: string): Promise<SweepResult> {
  const scope = ctx.kinds.mentionKindsFor(attribute);
  if (!scope.length) throw new Error(`没有任何 kind 声明 mentions: ["${attribute}"]，反查范围为空。该范围由人工设定，设定过窄会漏报。`);
  const kg = await ctx.store.kg.read();
  const fact = currentValue(kg, subject, attribute, day(ctx));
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
  const at = stamp(ctx);
  const queue = [
    ...(await ctx.store.factQueue.read()),
    ...hits.map((h) => ({
      n: { type: 'advisory' as const, id: h.entry.id, text: `本条提及的「${h.name}」已于 ${fact.from} 变更，${subject}现行为 ${fact.value}，证据 ${fact.evidence}`, from: fact.from, fact: fact.id },
      basis: `正文含「${h.name}」；${subject}·${attribute} 在 ${fact.from} 变为 ${fact.value}`,
      provenance: 'derived' as const,
      evidence: fact.evidence,
      at,
    })),
  ];
  await ctx.store.factQueue.write(queue);
  return { fact, scope, names, hits, queued: queue.length };
}

/** 候选入口。调用方先用 `isNomination` 校验形状；这里只负责排队。 */
export function enqueueNominations(ctx: Context, items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }> {
  return withLock(ctx, 'nominate', (locked) => enqueueNominationsLocked(locked, items));
}

async function enqueueNominationsLocked(ctx: Context, items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }> {
  const at = stamp(ctx);
  const queue = [...(await ctx.store.factQueue.read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
  await ctx.store.factQueue.write(queue);
  return { accepted: items.length, queued: queue.length };
}

/** 事实队列，按依据强度排序。裁定文件中的序号对应这个顺序。 */
export const factQueue = async (ctx: Context): Promise<Nominated[]> => sortNominations(await ctx.store.factQueue.read());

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
  const kg = await ctx.store.kg.read();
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
      marks.advisory.push({ id: n.id, text: n.text, provenance: 'human', evidence: item.evidence, at: at.slice(0, 10), ...(n.from ? { from: n.from } : {}), ...(n.fact ? { fact: n.fact } : {}) });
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
  await ctx.store.factQueue.write(q.filter((_, idx) => !decided.has(idx + 1)));
  await ctx.store.kg.write(kg);
  await ctx.store.marks.write(marks);
  await ctx.store.decision('facts', { schema: 'resourcify/fact-decision/1', by: adj.by, at, accepted: log }, at);
  return { accepted: adj.accept?.length ?? 0, rejected: adj.reject?.length ?? 0, remaining: q.length - decided.size };
}

export const changesSince = (ctx: Context, since?: string): Promise<Change[]> => ctx.store.changes.read(since);
