/**
 * 支持性系统（§10）。它不是注册表的一部分。
 *
 * 注册表不维护内容内部的陈述在今天是否仍然成立。材料中的陈述是「某份材料在某日的表述」，
 * 这一命题永远为真；现行值由这里回答。将现行值混入注册表会使注册表随外部世界变化。
 *
 * 沿用 I1（id 一次生成）、I3、I5（无法自动决定的情况必须显式报告）、I6（来源按字段记录）。
 * 不沿用 L0 至 L3：事实是推断得出的，不满足「印在材料上」这一条件，因此它不是资源。
 */
import { Blocked, isIsoDate, isProvenance, ulid, type MintOptions, type Provenance } from '@kedge-agentic/resourcify';

export interface Fact {
  id: string;
  /** 主体。指向一条 `kg-entity` 的 id，或在尚未做实体解析时是一个字面字符串。 */
  subject: string;
  attribute: string;
  value: string;
  /** 有效期，区间为 [from, to)。没有有效期只能判断不一致，无法判断冲突。 */
  from: string;
  to: string | null;
  /** 首次断言时的截止日。被取代时 `to` 会被截短，此项保留原值，重复提交时才能识别为同一条。 */
  assertedTo?: string | null;
  /** 证据：由哪一条 `source` 或条目陈述。没有证据的事实不予接收。 */
  evidence: string;
  provenance: Provenance;
  /**
   * `retired` 表示已被取代：取代关系登记即成立，与生效日期无关，预先登记的继任事实同样如此。
   * 不给日期读取时，现行事实就是 `active` 的那一条。id 永不复用，旧事实留档。
   */
  status: 'active' | 'retired';
  supersededBy?: string;
}

export interface Entity {
  id: string;
  name: string;
  /** 经实体解析确认的别名。只能由人工确认，程序只能提交候选。 */
  aliases: string[];
  provenance: Provenance;
}

export interface Kg {
  facts: Fact[];
  entities: Entity[];
}

export const emptyKg = (): Kg => ({ facts: [], entities: [] });

/**
 * 事实的区间冲突：需要事实负责人裁定，不是程序错误。适配器据此返回「需要人工处理」
 * （CLI 退出码 2，REST 409），不得当作内部错误，也不得从中任选一项。
 */
export class FactConflict extends Blocked {
  constructor(message: string, readonly facts: readonly string[] = []) {
    super(message, facts);
    this.name = 'FactConflict';
  }
}

/**
 * 登记一条事实。旧事实注销并建立取代关系，不静默覆盖，与注册表遵循同一套治理规则。
 * 同一主体·属性登记后至多一条 `active`：起点更早的现行事实被新事实取代，历史补录被时间线上更晚的事实取代。
 * `asserts` 的检查在调用方：只有设立性的 kind 能够到达这里（§10.3.2）。
 */
export function assertFact(kg: Kg, f: Omit<Fact, 'id' | 'status'>, opts: MintOptions = {}): { fact: Fact; retired: Fact[] } {
  const texts = [f.subject, f.attribute, f.value, f.evidence].every((v) => typeof v === 'string' && v.trim());
  if (!texts || !isProvenance(f.provenance) || !isIsoDate(f.from) || (f.to !== null && (!isIsoDate(f.to) || f.to <= f.from))) {
    throw new Error('事实需要证据，以及一个非空的有效期 [from, to)，日期写作 YYYY-MM-DD。');
  }
  const related = kg.facts.filter((x) => x.subject === f.subject && x.attribute === f.attribute);
  const duplicate = related.find((x) => x.from === f.from && (x.assertedTo === undefined ? x.to : x.assertedTo) === f.to && x.value === f.value && x.evidence === f.evidence);
  if (duplicate) return { fact: duplicate, retired: [] };
  // 历史补录与更晚的断言重叠时需要人工裁定；重放旧材料不得压过更新的断言。
  const later = related.filter((x) => x.from >= f.from && (f.to === null || x.from < f.to));
  if (later.length) {
    throw new FactConflict(
      `${f.subject}·${f.attribute} 的有效期与起点相同或更晚的事实重叠（${later.map((x) => `${x.id} = ${x.value}，自 ${x.from}`).join('；')}）。` +
        '历史补录不得压过更新的记录，需要事实负责人裁定；补录时可以给出截止日 --to。',
      later.map((x) => x.id),
    );
  }
  const fact: Fact = { ...f, assertedTo: f.to, id: `fact_${ulid(opts)}`, status: 'active' };
  // 取代关系登记即成立，与生效日期无关：更早起点的现行事实一律注销，即使新事实尚未生效。
  // 生效期只作描述；需要按生效时间回答时，查询方显式给出日期。
  const retired = related.filter((x) => x.status === 'active' && x.from < f.from);
  for (const old of retired) {
    old.status = 'retired';
    old.supersededBy = fact.id;
    // 旧事实的有效期截止到新事实生效之日。旧事实不删除，它在那段时间内是成立的。
    if (old.to === null || old.to > f.from) old.to = f.from;
  }
  // 历史补录：时间线上已有更晚的事实（上面的检查保证二者不重叠），补录的一条登记时即被它取代。
  const next = related.filter((x) => x.from > f.from).sort((a, b) => (a.from < b.from ? -1 : 1))[0];
  if (next) {
    fact.status = 'retired';
    fact.supersededBy = next.id;
  }
  kg.facts.push(fact);
  return { fact, retired };
}

/** 某一天是否落在事实的有效区间 `[from, to)` 内。只在查询方显式给出日期时使用。 */
export function isLiveAt(fact: Pick<Fact, 'from' | 'to'>, at: string): boolean {
  return fact.from <= at && (fact.to === null || fact.to > at);
}

/** 呈现与查询共用的「现行」判断：不给日期时按登记状态，给出日期时按有效区间。 */
export const isCurrent = (fact: Pick<Fact, 'from' | 'to' | 'status'>, asOf?: string): boolean => (asOf === undefined ? fact.status === 'active' : isLiveAt(fact, asOf));

/**
 * 某主体的某属性的现行事实。查询不到即返回空，不推测。`evidenceIds` 限定可见的证据（I7）。
 *
 * 不给 `asOf` 时与日期无关：现行事实是登记状态为 `active`（未被取代）的那一条，生效期只作描述返回，
 * 不读取当前时间。给出 `asOf` 时只指生效时间，按有效区间 `[from, to)` 取舍。
 * 两种读法下有多条候选时都抛出 `FactConflict`，不从中任选一项。
 */
export function currentValue(kg: Kg, subject: string, attribute: string, asOf?: string, evidenceIds?: ReadonlySet<string>): Fact | null {
  if (asOf !== undefined && !isIsoDate(asOf)) throw new Error(`日期的写法不对：${asOf}。应为 YYYY-MM-DD。`);
  const related = kg.facts.filter((f) => f.subject === subject && f.attribute === attribute);
  const matches = related.filter((f) => isCurrent(f, asOf));
  if (matches.length > 1) {
    const where = asOf === undefined ? '有' : `在 ${asOf} 有`;
    throw new FactConflict(`${subject}·${attribute} ${where} ${matches.length} 项${asOf === undefined ? '未被取代' : '有效'}的事实（${matches.map((x) => x.id).join('、')}），不从中任选一项，需要事实负责人裁定。`, matches.map((x) => x.id));
  }
  const fact = matches[0];
  // 先解析时间线，再检查权限：一条不可见的继任事实不得使旧取值重新生效。
  if (!fact || (evidenceIds && !evidenceIds.has(fact.evidence))) return null;
  return evidenceIds ? hideUnseenSuccessor(fact, kg, evidenceIds) : fact;
}

/** 同一主体·属性有多条未被取代的事实：与日期无关的问题，不给日期时的现行值无法确定。 */
export function unresolvedFacts(facts: readonly Fact[]): Array<{ subject: string; attribute: string; facts: string[] }> {
  const groups = new Map<string, Fact[]>();
  for (const f of facts) {
    if (f.status !== 'active') continue;
    const k = JSON.stringify([f.subject, f.attribute]);
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ subject: g[0].subject, attribute: g[0].attribute, facts: g.map((f) => f.id) }));
}

function hideUnseenSuccessor(fact: Fact, kg: Kg, evidenceIds: ReadonlySet<string>): Fact {
  if (!fact.supersededBy || kg.facts.some((x) => x.id === fact.supersededBy && evidenceIds.has(x.evidence))) return fact;
  const { supersededBy: _hidden, ...visible } = fact;
  return visible;
}

/** 挂载范围内可见的事实：证据在范围内；继任事实不在范围内时，指针一并隐藏。 */
export function visibleFacts(kg: Kg, evidenceIds: ReadonlySet<string>, filter: { subject?: string | null; attribute?: string | null } = {}): Fact[] {
  return kg.facts
    .filter((f) => evidenceIds.has(f.evidence) && (!filter.subject || f.subject === filter.subject) && (!filter.attribute || f.attribute === filter.attribute))
    .map((f) => hideUnseenSuccessor(f, kg, evidenceIds));
}

/**
 * 一条事实变更涉及的全部字面字符串：主体本身，加上被它取代的旧取值。
 * 材料上印刷的常常不是主体而是取值：「复核人：李明」中没有「跨境订单财务复核人」这个词。
 */
export function affectedNames(kg: Kg, subject: string, attribute: string): string[] {
  const values = kg.facts.filter((f) => f.subject === subject && f.attribute === attribute && f.status === 'retired').map((f) => f.value);
  return [...new Set([subject, ...values])];
}

/** 将一个字面名称解析为实体。无法唯一匹配时返回 null：程序只能提交候选，不能自行建立链接。 */
export function resolveEntity(kg: Kg, name: string): Entity | null {
  const matches = kg.entities.filter((e) => e.name === name || e.aliases.includes(name));
  return matches.length === 1 ? matches[0] : null;
}
