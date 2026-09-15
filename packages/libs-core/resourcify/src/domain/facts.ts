/**
 * 支持性系统 —— §10。**它不是注册表的一部分。**
 *
 * 注册表不维护内容内部陈述在今天是否还成立。材料里写的东西是「某份材料在某日这么写的」,
 * 这句话永远为真;**现行值由这里回答**。混进来会让注册表跟着世界变。
 *
 * 沿用 I1(id 一次铸造)· I3 · I5(不能自动的出声)· I6(来源随字段走)。
 * **不沿用 L0–L3** —— 事实是推断出来的,不满足「印在材料上」,所以它不是资源。
 */
import { ulid, type MintOptions } from './kind.js';
import { isProvenance, type Provenance } from './entry.js';

export interface Fact {
  id: string;
  /** 主体。指向一条 `kg-entity` 的 id,或者(还没做实体解析时)一个字面串。 */
  subject: string;
  attribute: string;
  value: string;
  /** **有效期。没有它只能判断不一致,判断不了冲突。** 区间 [from, to)。 */
  from: string;
  to: string | null;
  /** 首次断言的截止日。被取代时 `to` 会被截短,这一项留着,重复提交才能认出是同一条。 */
  assertedTo?: string | null;
  /** 证据:哪一条 `source` 或条目说的。**没有证据的事实不收。** */
  evidence: string;
  provenance: Provenance;
  /** `retired` = 已被新事实取代。**id 永不复用**,旧事实留档。 */
  status: 'active' | 'retired';
  supersededBy?: string;
}

export interface Entity {
  id: string;
  name: string;
  /** 别名 —— 实体解析确认过的。**只能由人确认**,程序只能提名。 */
  aliases: string[];
  provenance: Provenance;
}

export interface Kg {
  facts: Fact[];
  entities: Entity[];
}

export const emptyKg = (): Kg => ({ facts: [], entities: [] });

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 登记一条事实。旧的**注销加取代边**,不静默覆盖 —— 与注册表同一条治理。
 * `asserts` 那道门在调用方:只有**设立性**的 kind 能走到这里(§10.3.2)。
 */
export function assertFact(kg: Kg, f: Omit<Fact, 'id' | 'status'>, opts: MintOptions = {}): { fact: Fact; retired: Fact[] } {
  const texts = [f.subject, f.attribute, f.value, f.evidence].every((v) => typeof v === 'string' && v.trim());
  if (!texts || !isProvenance(f.provenance) || !isIsoDate(f.from) || (f.to !== null && (!isIsoDate(f.to) || f.to <= f.from))) {
    throw new Error('Fact requires evidence and a valid nonempty date interval [from, to).');
  }
  const related = kg.facts.filter((x) => x.subject === f.subject && x.attribute === f.attribute);
  const duplicate = related.find((x) => x.from === f.from && (x.assertedTo === undefined ? x.to : x.assertedTo) === f.to && x.value === f.value && x.evidence === f.evidence);
  if (duplicate) return { fact: duplicate, retired: [] };
  // 历史补录与更晚的断言重叠时要人裁定;重放旧材料不能把更新的断言压下去。
  if (related.some((x) => x.from >= f.from && (f.to === null || x.from < f.to))) {
    throw new Error('Fact interval overlaps an assertion with the same or a later start date; adjudication required.');
  }
  const fact: Fact = { ...f, assertedTo: f.to, id: `fact_${ulid(opts)}`, status: 'active' };
  const retired = kg.facts.filter((x) => x.status === 'active' && x.subject === f.subject && x.attribute === f.attribute && (x.to === null || x.to > f.from));
  for (const old of retired) {
    old.status = 'retired';
    old.supersededBy = fact.id;
    old.to = f.from; // 旧事实的有效期到新事实生效那天为止 —— 不抹掉,它在那段时间里是真的。
  }
  kg.facts.push(fact);
  return { fact, retired };
}

/** 某主体的某属性在某个时点取什么值。**查不到就是查不到**,不猜。`evidenceIds` 限定可见证据(I7)。 */
export function currentValue(kg: Kg, subject: string, attribute: string, asOf?: string, evidenceIds?: ReadonlySet<string>): Fact | null {
  const at = asOf ?? new Date().toISOString().slice(0, 10);
  if (!isIsoDate(at)) throw new Error('Expected asOf in YYYY-MM-DD format.');
  const matches = kg.facts.filter((f) => f.subject === subject && f.attribute === attribute && f.from <= at && (f.to === null || f.to > at));
  if (matches.length > 1) throw new Error('Conflicting fact intervals; adjudication required.');
  const fact = matches[0];
  // 先解时间线再看权限 —— 一条看不见的继任者不能让旧取值复活。
  if (!fact || (evidenceIds && !evidenceIds.has(fact.evidence))) return null;
  return evidenceIds ? hideUnseenSuccessor(fact, kg, evidenceIds) : fact;
}

function hideUnseenSuccessor(fact: Fact, kg: Kg, evidenceIds: ReadonlySet<string>): Fact {
  if (!fact.supersededBy || kg.facts.some((x) => x.id === fact.supersededBy && evidenceIds.has(x.evidence))) return fact;
  const { supersededBy: _hidden, ...visible } = fact;
  return visible;
}

/** 挂载范围内可见的事实:证据在范围内;继任者不在范围内时连指针一起藏起来。 */
export function visibleFacts(kg: Kg, evidenceIds: ReadonlySet<string>, filter: { subject?: string | null; attribute?: string | null } = {}): Fact[] {
  return kg.facts
    .filter((f) => evidenceIds.has(f.evidence) && (!filter.subject || f.subject === filter.subject) && (!filter.attribute || f.attribute === filter.attribute))
    .map((f) => hideUnseenSuccessor(f, kg, evidenceIds));
}

/**
 * 一条事实变更牵连到的**全部字面串**:主体本身,加上被它取代的那些旧取值。
 * 材料上印的常常不是主体,是**取值**——「复核人:李明」里没有「跨境订单财务复核人」这个词。
 */
export function affectedNames(kg: Kg, subject: string, attribute: string): string[] {
  const values = kg.facts.filter((f) => f.subject === subject && f.attribute === attribute && f.status === 'retired').map((f) => f.value);
  return [...new Set([subject, ...values])];
}

/** 解析一个字面名到实体。**匹配不上返回 null** —— 程序只能提名,不能自己建链接。 */
export function resolveEntity(kg: Kg, name: string): Entity | null {
  const matches = kg.entities.filter((e) => e.name === name || e.aliases.includes(name));
  return matches.length === 1 ? matches[0] : null;
}
