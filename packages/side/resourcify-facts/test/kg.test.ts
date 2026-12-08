/**
 * §10 · 支持性系统。
 *
 * 本节的全部规则落在两条线上：
 * 1. 事实变更时，资源正文一个字都不改变（指纹不变，对账不受影响）。
 * 2. 分析器没有直接写入权限：它产生候选，不产生裁定。
 *
 * 违反第 1 条的后果是注册表随外部世界变化，而它的全部价值来自只随材料变化；
 * 违反第 2 条的后果是实体解析的误差绕过人工裁定，成为错误的「已过期」警示。
 * 警示过多时 Agent 会一律忽略，正确的警示随之失效。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type Entry } from '@kedge-agentic/resourcify';
import { isCurrent, isLiveAt, affectedNames, assertFact, currentValue, resolveEntity, type Kg } from '../src/model.js';
import { assertsOf, declarations, mentionKindsFor } from '../src/declare.js';
import { admissibleAdvisory, sortNominations, sweepMentions, type Nominated } from '../src/nominations.js';

const KINDS = {
  /** 设立性：任免通知设立「谁在任」这一事实。 */
  'kg-notice': { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] },
  /** 提及性：规程中写「由 X 审批」只是提及。它参与反查，但没有设立权。 */
  'kg-sop': { prefix: 'ksop', position: { segments: ['流程', '步'] }, mentions: ['role-holder'] },
  /** 既不设立也不参与反查。 */
  'kg-fig': { prefix: 'kfig', position: { segments: ['册', '图'] } },
};
const K = new Kinds(KINDS);

const fresh = (): Kg => ({ facts: [], entities: [] });
const F = { evidence: 'src_1', provenance: 'printed' as const };

describe('设立性与提及性（§10.3.2）', () => {
  it('只有声明了 asserts 的 kind 有设立权', () => {
    expect(assertsOf(K, 'kg-notice')).toEqual(['role-holder']);
    // 不区分时，任何一份旧文件被重新处理都会把事实库回退到旧状态。
    expect(assertsOf(K, 'kg-sop')).toEqual([]);
    expect(assertsOf(K, 'kg-fig')).toEqual([]);
  });

  it('反查范围由 mentions 声明限定：成本随语料线性增长', () => {
    expect(mentionKindsFor(K, 'role-holder')).toEqual(['kg-sop']);
    expect(mentionKindsFor(K, '没人声明的属性')).toEqual([]);
  });

  it('两项声明归本插件所有：核心原样保存，形状由这里检查，写错时报错而不当作未声明', () => {
    const bad = new Kinds({ 'kg-bad': { prefix: 'kbad', asserts: 'role-holder', mentions: [''] } });
    expect(bad.spec('kg-bad')?.asserts).toBe('role-holder');
    expect(() => assertsOf(bad, 'kg-bad')).toThrow(/非空字符串的数组/);
    expect(() => mentionKindsFor(bad, 'role-holder')).toThrow(/mentions/);
    const d = declarations(bad.toJSON());
    expect(d.problems).toHaveLength(2);
    expect(declarations(KINDS).kinds.find((k) => k.kind === 'kg-notice')).toEqual({ kind: 'kg-notice', asserts: ['role-holder'], mentions: [] });
  });
});

describe('事实带有时效（§10.3.1）', () => {
  it('truncates finite intervals and preserves idempotent replay', () => {
    const kg = fresh();
    const old = { subject: 'role', attribute: 'holder', value: 'OLD', from: '2026-01-01', to: '2027-01-01', ...F };
    const original = assertFact(kg, old).fact;
    const next = { ...old, value: 'NEW', from: '2026-07-01', to: null };
    const successor = assertFact(kg, next).fact;
    expect(currentValue(kg, 'role', 'holder', '2026-06-30')?.id).toBe(original.id);
    expect(currentValue(kg, 'role', 'holder', '2026-07-01')?.id).toBe(successor.id);
    expect(assertFact(kg, old).fact.id).toBe(original.id);
    expect(assertFact(kg, next).fact.id).toBe(successor.id);
    expect(kg.facts).toHaveLength(2);
    expect(() => assertFact(kg, { ...old, from: '2025-01-01' })).toThrow(/裁定/);
    expect(() => assertFact(kg, { ...next, from: '2026-02-30' })).toThrow(/有效期/);
    expect(kg.facts).toHaveLength(2);
  });

  it('does not substitute visible historical evidence for an inaccessible current fact', () => {
    const kg = fresh();
    assertFact(kg, { subject: 'role', attribute: 'holder', value: 'OLD', from: '2025-01-01', to: null, ...F });
    assertFact(kg, { subject: 'role', attribute: 'holder', value: 'SECRET', from: '2026-01-01', to: null, ...F, evidence: 'private' });
    const ids = new Set([F.evidence]);
    expect(currentValue(kg, 'role', 'holder', '2026-09-15', ids)).toBeNull();
    expect(currentValue(kg, 'role', 'holder', '2025-09-15', ids)?.supersededBy).toBeUndefined();
  });

  it('旧事实注销并建立取代关系，不静默覆盖；有效期截止到新事实生效之日', () => {
    const kg = fresh();
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    const { fact, retired } = assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    expect(retired).toHaveLength(1);
    expect(retired[0].status).toBe('retired');
    expect(retired[0].supersededBy).toBe(fact.id);
    // 旧事实不删除：它在那段时间内是成立的。
    expect(retired[0].to).toBe('2026-07-01');
    expect(kg.facts).toHaveLength(2);
  });

  it('没有有效期只能判断不一致，无法判断冲突，因此按时点查询', () => {
    const kg = fresh();
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    expect(currentValue(kg, '复核人', 'role-holder', '2025-01-01')?.value).toBe('李明');
    expect(currentValue(kg, '复核人', 'role-holder', '2026-09-15')?.value).toBe('王芳');
  });

  it('查询不到即返回空，不推测：事实库覆盖不完整属于正常情况', () => {
    expect(currentValue(fresh(), '谁', 'role-holder')).toBeNull();
    const kg = fresh();
    kg.entities = [
      { id: 'entity_1', name: 'Team A', aliases: ['shared'], provenance: 'human' },
      { id: 'entity_2', name: 'Team B', aliases: ['shared'], provenance: 'human' },
    ];
    expect(resolveEntity(kg, 'Team A')?.id).toBe('entity_1');
    expect(resolveEntity(kg, 'shared')).toBeNull();
  });

  it('id 一次生成、永不复用（I1）', () => {
    const kg = fresh();
    const a = assertFact(kg, { subject: 's', attribute: 'a', value: '1', from: '2024-01-01', to: null, ...F }).fact;
    const b = assertFact(kg, { subject: 's', attribute: 'a', value: '2', from: '2025-01-01', to: null, ...F }).fact;
    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^fact_/);
  });
});

describe('反查提及（§12.10）', () => {
  const entries: Entry[] = [
    { id: 'ksop_1', key: '退款/02', kind: 'kg-sop', title: '复核', data: { text: '报财务复核（复核人：李明）。' }, fingerprint: 'f' },
    { id: 'ksop_2', key: '退款/01', kind: 'kg-sop', title: '受理', data: { text: '核对订单号。' }, fingerprint: 'f' },
    { id: 'kfig_1', key: '册/图1', kind: 'kg-fig', title: '李明', data: { text: '李明' }, fingerprint: 'f' },
  ];

  it('材料上印刷的常常不是主体而是取值：只按主体查找会一条都找不到', () => {
    const kg = fresh();
    assertFact(kg, { subject: '跨境订单财务复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    assertFact(kg, { subject: '跨境订单财务复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    // 正文中没有「跨境订单财务复核人」这个词，只有「李明」。
    expect(sweepMentions(entries, '跨境订单财务复核人', ['kg-sop'])).toHaveLength(0);
    expect(affectedNames(kg, '跨境订单财务复核人', 'role-holder')).toEqual(['跨境订单财务复核人', '李明']);
    expect(sweepMentions(entries, '李明', ['kg-sop']).map((h) => h.entry.id)).toEqual(['ksop_1']);
  });

  it('范围外的 kind 不参与：该范围由人工设定，设定过窄会漏报，设定过宽会扫描全库', () => {
    // kg-fig 中也有「李明」，但它未声明 mentions，因此不进入反查。
    expect(sweepMentions(entries, '李明', ['kg-sop']).map((h) => h.entry.id)).not.toContain('kfig_1');
    expect(sweepMentions(entries, '李明', ['kg-sop', 'kg-fig']).map((h) => h.entry.id)).toContain('kfig_1');
  });
});

describe('候选的规则（§10.4）', () => {
  const n = (provenance: Nominated['provenance']): Nominated => ({
    n: { type: 'advisory', id: 'x', text: 't' },
    basis: 'b',
    provenance,
    evidence: 'e',
    at: '2026-09-15',
  });

  it('`model:*` 排在最后：整页级抽取的误配率为两位数，与逐条查看相差一个数量级', () => {
    const sorted = sortNominations([n('model:page-transcription'), n('derived'), n('printed'), n('model:per-item')]);
    expect(sorted.map((x) => x.provenance)).toEqual(['printed', 'derived', 'model:per-item', 'model:page-transcription']);
  });

  it('advisory 的精度要求高于召回：低置信度的候选只进入队列，不随条目返回', () => {
    // 误报过多时 Agent 会一律忽略，正确的警示随之失效。代价是漏报。
    expect(admissibleAdvisory(n('printed'))).toBe(true);
    expect(admissibleAdvisory(n('human'))).toBe(true);
    expect(admissibleAdvisory(n('derived'))).toBe(false);
    expect(admissibleAdvisory(n('model:per-item'))).toBe(false);
  });
});

describe('有效区间的呈现', () => {
  const fact = { from: '2024-03-01', to: '2026-07-01' };

  it('区间为 [from, to)：起点算在内，终点不算', () => {
    expect(isLiveAt(fact, '2024-03-01')).toBe(true);
    expect(isLiveAt(fact, '2026-06-30')).toBe(true);
    expect(isLiveAt(fact, '2026-07-01')).toBe(false);
    expect(isLiveAt(fact, '2024-02-29')).toBe(false);
  });

  it('没有终点时一直有效', () => {
    expect(isLiveAt({ from: '2026-07-01', to: null }, '2030-01-01')).toBe(true);
  });

  /**
   * 呈现层曾经在缺少查询日期时把每一条都标为现行，包括已被取代且有效期已过的那些：
   * 界面说它现行，数据说它不是，而没有任何检查会报告。现在不给日期时按登记状态判断，
   * 给出日期时按有效区间判断，两者都不退化成「一律为真」。
   */
  it('缺省日期不得退化为一律有效', () => {
    expect(isCurrent({ ...fact, status: 'retired' })).toBe(false);
    expect(isCurrent({ from: '2027-07-01', to: null, status: 'active' })).toBe(true);
    expect(isCurrent({ ...fact, status: 'active' }, '2026-09-15')).toBe(false);
  });
});
