/**
 * §10 · 支持性系统的用例:登记事实、反查提及、事实队列、变更订阅。
 * 两条纪律:事实变了**资源正文一个字都不动**;分析器**没有直接写权限**。
 */
import type { Entry, Provenance } from '../domain/entry.js';
import { affectedNames, assertFact, currentValue, type Fact } from '../domain/facts.js';
import { isNomination, sortNominations, sweepMentions, type Change, type Nominated } from '../domain/support.js';
import { allEntries, allIds, day, stamp, type Context } from './context.js';

export const listFacts = async (ctx: Context, subject?: string): Promise<Fact[]> => (await ctx.store.kg.read()).facts.filter((f) => !subject || f.subject === subject);

export interface AssertInput {
  /** 设立性的 kind —— §10.3.2 的门。 */
  kind: string;
  subject: string;
  attribute: string;
  value: string;
  from: string;
  to?: string | null;
  evidence: string;
  provenance?: Provenance;
}

/** 登记事实。只有**设立性**的 kind 能走到这里;证据必须是一条已登记的条目。 */
export async function assertFactFor(ctx: Context, input: AssertInput): Promise<{ fact: Fact; retired: Fact[] }> {
  const declared = ctx.kinds.assertsOf(input.kind);
  if (!declared.includes(input.attribute)) {
    throw new Error(
      `'${input.kind}' 没有设立 '${input.attribute}' 的权(声明的:${declared.join(' / ') || '无'})。\n` +
        '任免通知**设立**「Z 任局长」;某份办法里写「由 X 局长审批」只是**提及** —— 不分开的话,任何一份旧文件被重新处理都会把 KG 拉回过去。',
    );
  }
  if (!(await allIds(ctx)).has(input.evidence)) throw new Error(`证据 ${input.evidence} 不是一条已登记的条目 —— 没有证据的事实不收`);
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

/** 反查提及 → 产 **advisory 提名**,不是 advisory。姓名匹配只能提名(§10.3.3)。 */
export async function sweep(ctx: Context, subject: string, attribute: string): Promise<SweepResult> {
  const scope = ctx.kinds.mentionKindsFor(attribute);
  if (!scope.length) throw new Error(`没有哪一种 kind 声明了 mentions: ["${attribute}"] —— 反查范围是空的。那个限定是人拍的,拍窄了会漏报。`);
  const kg = await ctx.store.kg.read();
  const fact = currentValue(kg, subject, attribute, day(ctx));
  if (!fact) throw new Error(`KG 里没有 ${subject}·${attribute} 的现行事实 —— 先 resourcify kg assert`);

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
      n: { type: 'advisory' as const, id: h.entry.id, text: `本条提及的「${h.name}」已于 ${fact.from} 变更,${subject}现行为 ${fact.value},证据 ${fact.evidence}` },
      basis: `正文含「${h.name}」;${subject}·${attribute} 在 ${fact.from} 变为 ${fact.value}`,
      provenance: 'derived' as const,
      evidence: fact.evidence,
      at,
    })),
  ];
  await ctx.store.factQueue.write(queue);
  return { fact, scope, names, hits, queued: queue.length };
}

/** 提名入口。调用方先用 `isNomination` 验形状;这里只排队。 */
export async function enqueueNominations(ctx: Context, items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }> {
  const at = stamp(ctx);
  const queue = [...(await ctx.store.factQueue.read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
  await ctx.store.factQueue.write(queue);
  return { accepted: items.length, queued: queue.length };
}

/** 事实队列,按依据强度排 —— 裁定文件里的序号指的就是这个顺序。 */
export const factQueue = async (ctx: Context): Promise<Nominated[]> => sortNominations(await ctx.store.factQueue.read());

export interface FactDecisions {
  by: string;
  accept?: number[];
  reject?: number[];
}

/** 事实负责人裁定。**条目正文一字未动,指纹不变,对账不受影响。** */
export async function applyFactDecisions(ctx: Context, adj: FactDecisions): Promise<{ accepted: number; rejected: number; remaining: number }> {
  if (!adj.by) throw new Error('裁定文件里缺 `by` —— 每次 apply 要留记录');
  const q = await factQueue(ctx);
  const kg = await ctx.store.kg.read();
  const marks = await ctx.store.marks.read();
  marks.advisory = [...(marks.advisory ?? [])];
  const log: unknown[] = [];
  const at = stamp(ctx);

  for (const i of adj.accept ?? []) {
    const item = q[i - 1];
    if (!item) throw new Error(`--apply 里的第 ${i} 条不在队列里(共 ${q.length} 条)`);
    if (!isNomination(item)) throw new Error(`第 ${i} 条提名的类型、字段、日期或来源等级无效`);
    const n = item.n;
    if (n.type === 'advisory') {
      // 人裁定过了 → provenance 升成 human。advisory 的精度要求高于召回。
      marks.advisory.push({ id: n.id, text: n.text, provenance: 'human', evidence: item.evidence, at: at.slice(0, 10) });
    } else if (n.type === 'fact') {
      assertFact(kg, { subject: n.subject, attribute: n.attribute, value: n.value, from: n.from, to: n.to ?? null, evidence: item.evidence, provenance: 'human' });
    } else {
      const ent = kg.entities.find((e) => e.id === n.entityId);
      if (!ent) throw new Error(`实体 ${n.entityId} 不存在`);
      if (!ent.aliases.includes(n.name)) ent.aliases.push(n.name);
      ent.provenance = 'human'; // 实体链接**只能由人确认**,程序只能提名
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
