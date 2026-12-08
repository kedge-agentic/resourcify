/**
 * 事实库在一个挂载范围内的只读视图，以及它的自述与审计。
 *
 * 可见性依据核心 `Registry.evidenceIds`：证据不在范围内的事实与候选不可见。范围判断仍然只在
 * 核心的 `openRegistry` 中进行，这里只使用它的结果。
 */
import { isIsoDate, stamp, withLock, type Context, type Registry } from '@kedge-agentic/resourcify';
import { currentValue, isLiveAt, unresolvedFacts, visibleFacts, type Fact } from './model.js';
import { nominationInScope, sortNominations, type Nominated } from './nominations.js';
import { kgDoc, queueDoc } from './store.js';
import { declarations } from './declare.js';

export interface FactsView {
  /** 证据不在范围内的事实不可见。 */
  facts(filter?: { subject?: string | null; attribute?: string | null }): Promise<Fact[]>;
  /** 不给 `asOf` 时与日期无关，按登记状态取现行的那一条；`asOf` 只指生效时间。 */
  currentValue(subject: string, attribute: string, asOf?: string): Promise<Fact | null>;
  nominations(): Promise<Nominated[]>;
  /** 候选入口，是分析器唯一可以写入的位置。调用方先校验形状与范围。 */
  nominate(items: readonly Omit<Nominated, 'at'>[]): Promise<{ accepted: number; queued: number }>;
}

export function openFacts(ctx: Context, reg: Registry): FactsView {
  const kg = kgDoc(ctx.store);
  const queue = queueDoc(ctx.store);
  const inScope = (n: Nominated) => nominationInScope(n, reg.evidenceIds);
  return {
    facts: async (filter = {}) => visibleFacts(await kg.read(), reg.evidenceIds, filter),
    currentValue: async (subject, attribute, asOf) => currentValue(await kg.read(), subject, attribute, asOf, reg.evidenceIds),
    nominations: async () => sortNominations((await queue.read()).filter(inScope)),
    nominate: (items) =>
      withLock(ctx, 'nominate', async () => {
        const at = stamp(ctx);
        const next = [...(await queue.read()), ...items.map((x) => ({ n: x.n, basis: x.basis, provenance: x.provenance, evidence: x.evidence, at }))];
        await queue.write(next);
        return { accepted: items.length, queued: next.filter(inScope).length };
      }),
  };
}

/** 哪些 kind 设立事实、哪些参与反查，是最容易看不见而出错代价最高的一处配置。 */
export interface FactsDescription {
  enabled: boolean;
  total: number;
  active: number;
  /** 挂载范围小于全库时为 `null`：实体不带 kind，给出数字就泄露了范围外的规模。 */
  entities: number | null;
  asserters: string[];
  mentioners: string[];
  /** `asserts` 或 `mentions` 形状不对的各处。有它时上面两项不完整。 */
  declarationProblems?: string[];
  nominations: number;
}

export async function describeFacts(ctx: Context, reg: Registry): Promise<FactsDescription> {
  const view = openFacts(ctx, reg);
  const [facts, queued] = await Promise.all([view.facts(), view.nominations()]);
  const mounted = Object.keys(reg.mounted);
  const whole = mounted.length === Object.keys(ctx.kinds.toJSON()).length;
  const decl = declarations(reg.mounted);
  return {
    enabled: facts.length > 0,
    total: facts.length,
    active: facts.filter((f) => f.status === 'active').length,
    entities: whole ? (await kgDoc(ctx.store).read()).entities.length : null,
    asserters: decl.kinds.filter((k) => k.asserts.length).map((k) => k.kind),
    mentioners: decl.kinds.filter((k) => k.mentions.length).map((k) => k.kind),
    ...(decl.problems.length ? { declarationProblems: decl.problems } : {}),
    nominations: queued.length,
  };
}

export interface ExpiredFact {
  id: string;
  subject: string;
  attribute: string;
  value: string;
  to: string | null;
}

export interface FactAudit {
  /** 审计所依据的生效日期。不给日期时为 `null`，审计只检查与日期无关的问题。 */
  asOf: string | null;
  /** 只在给出 `asOf` 时检查：那一天有效期已过而状态仍为 active。尚未生效的不算：预先登记的任免是正常情况。 */
  expiredFacts: ExpiredFact[];
  /** 与日期无关：同一主体·属性有多条未被取代的事实，不给日期时的现行值无法确定，需要裁定。 */
  unresolved: Array<{ subject: string; attribute: string; facts: string[] }>;
  factNominations: number;
}

/**
 * 过期的事实库会使自动化程序以为已经核对过，这比没有事实库更糟，因此必须主动报告。
 * 与核心的读取同一原则：不给 `asOf` 时与日期无关，不读取当前时间；`asOf` 只指生效时间。
 */
export async function factAudit(ctx: Context, reg: Registry, opts: { asOf?: string } = {}): Promise<FactAudit> {
  const { asOf } = opts;
  if (asOf !== undefined && !isIsoDate(asOf)) throw new Error(`日期的写法不对：${asOf}。应为 YYYY-MM-DD。`);
  const view = openFacts(ctx, reg);
  const [facts, queued] = await Promise.all([view.facts(), view.nominations()]);
  return {
    asOf: asOf ?? null,
    expiredFacts:
      asOf === undefined
        ? []
        : facts
            .filter((f) => f.status === 'active' && !isLiveAt(f, asOf) && f.from <= asOf)
            .map((f) => ({ id: f.id, subject: f.subject, attribute: f.attribute, value: f.value, to: f.to })),
    unresolved: unresolvedFacts(facts),
    factNominations: queued.length,
  };
}

/**
 * 事实库对原件的用途：充当事实证据的原件不产生派生条目，但用途已经完成，不算未归档。
 * 传给核心的 `unfiled`、`describeRegistry`、`audit` 的第三个参数。
 */
export async function factUses(ctx: Context, reg: Registry): Promise<{ referenced: string[] }> {
  return { referenced: (await openFacts(ctx, reg).facts()).map((f) => f.evidence) };
}
