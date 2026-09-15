/**
 * §10 · 支持性系统。
 *
 * 这一节的**全部纪律在两条线上**:
 * 1. 事实变了,**资源正文一个字都不动**(指纹不变,对账不受影响)
 * 2. 分析器**没有直接写权限** —— 它产提名,不产决定
 *
 * 违反第 1 条的后果是注册表跟着世界变,而它的全部价值来自它只跟着材料变;
 * 违反第 2 条的后果是实体解析的误差绕过人工裁定,变成错误的「已过期」警示 ——
 * 警示一多 agent 会一律忽略,到那时正确的警示也没用了。
 */
import { describe, expect, it } from 'vitest';
import { Kinds } from '../src/domain/kind.js';
import type { Entry } from '../src/domain/entry.js';
import { affectedNames, assertFact, currentValue, resolveEntity, type Kg } from '../src/domain/facts.js';
import { admissibleAdvisory, diffEntries, sortNominations, sweepMentions, type Nominated } from '../src/domain/support.js';

const KINDS = {
  /** **设立性**:任免通知会设立「谁在任」。 */
  'kg-notice': { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] },
  /** **提及性**:规程里写「由 X 审批」只是提及 —— 参与反查,但没有设立权。 */
  'kg-sop': { prefix: 'ksop', position: { segments: ['流程', '步'] }, mentions: ['role-holder'] },
  /** 既不设立也不参与反查。 */
  'kg-fig': { prefix: 'kfig', position: { segments: ['册', '图'] } },
};
const K = new Kinds(KINDS);

const fresh = (): Kg => ({ facts: [], entities: [] });
const F = { evidence: 'src_1', provenance: 'printed' as const };

describe('设立性 vs 提及性(§10.3.2)', () => {
  it('只有声明了 asserts 的 kind 有设立权', () => {
    expect(K.assertsOf('kg-notice')).toEqual(['role-holder']);
    // 不分开的话,任何一份旧文件被重新处理都会把 KG 拉回过去。
    expect(K.assertsOf('kg-sop')).toEqual([]);
    expect(K.assertsOf('kg-fig')).toEqual([]);
  });

  it('反查范围由 mentions 声明限定 —— 成本随语料线性增长', () => {
    expect(K.mentionKindsFor('role-holder')).toEqual(['kg-sop']);
    expect(K.mentionKindsFor('没人声明的属性')).toEqual([]);
  });
});

describe('事实带时效(§10.3.1)', () => {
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
    expect(() => assertFact(kg, { ...old, from: '2025-01-01' })).toThrow(/adjudication/);
    expect(() => assertFact(kg, { ...next, from: '2026-02-30' })).toThrow(/interval/);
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

  it('旧事实**注销加取代边**,不静默覆盖;有效期截到新事实生效那天', () => {
    const kg = fresh();
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    const { fact, retired } = assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    expect(retired).toHaveLength(1);
    expect(retired[0].status).toBe('retired');
    expect(retired[0].supersededBy).toBe(fact.id);
    // 旧事实不抹掉 —— 它在那段时间里是真的。
    expect(retired[0].to).toBe('2026-07-01');
    expect(kg.facts).toHaveLength(2);
  });

  it('**没有有效期就只能判断不一致,判断不了冲突** —— 所以按时点查', () => {
    const kg = fresh();
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    assertFact(kg, { subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    expect(currentValue(kg, '复核人', 'role-holder', '2025-01-01')?.value).toBe('李明');
    expect(currentValue(kg, '复核人', 'role-holder', '2026-09-15')?.value).toBe('王芳');
  });

  it('查不到就是查不到,不猜 —— **覆盖不全是常态**', () => {
    expect(currentValue(fresh(), '谁', 'role-holder')).toBeNull();
    const kg = fresh();
    kg.entities = [
      { id: 'entity_1', name: 'Team A', aliases: ['shared'], provenance: 'human' },
      { id: 'entity_2', name: 'Team B', aliases: ['shared'], provenance: 'human' },
    ];
    expect(resolveEntity(kg, 'Team A')?.id).toBe('entity_1');
    expect(resolveEntity(kg, 'shared')).toBeNull();
  });

  it('id 一次铸造、永不复用(I1)', () => {
    const kg = fresh();
    const a = assertFact(kg, { subject: 's', attribute: 'a', value: '1', from: '2024-01-01', to: null, ...F }).fact;
    const b = assertFact(kg, { subject: 's', attribute: 'a', value: '2', from: '2025-01-01', to: null, ...F }).fact;
    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^fact_/);
  });
});

describe('反查提及(§12.10)', () => {
  const entries: Entry[] = [
    { id: 'ksop_1', key: '退款/02', kind: 'kg-sop', title: '复核', data: { text: '报财务复核（复核人：李明）。' }, fingerprint: 'f' },
    { id: 'ksop_2', key: '退款/01', kind: 'kg-sop', title: '受理', data: { text: '核对订单号。' }, fingerprint: 'f' },
    { id: 'kfig_1', key: '册/图1', kind: 'kg-fig', title: '李明', data: { text: '李明' }, fingerprint: 'f' },
  ];

  it('**材料上印的常常不是主体,是取值** —— 只按主体找会一条都找不到', () => {
    const kg = fresh();
    assertFact(kg, { subject: '跨境订单财务复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', to: null, ...F });
    assertFact(kg, { subject: '跨境订单财务复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, ...F });
    // 正文里没有「跨境订单财务复核人」这个词,只有「李明」。
    expect(sweepMentions(entries, '跨境订单财务复核人', ['kg-sop'])).toHaveLength(0);
    expect(affectedNames(kg, '跨境订单财务复核人', 'role-holder')).toEqual(['跨境订单财务复核人', '李明']);
    expect(sweepMentions(entries, '李明', ['kg-sop']).map((h) => h.entry.id)).toEqual(['ksop_1']);
  });

  it('范围外的 kind 不参与 —— 那条限定是人拍的,拍窄了漏报、拍宽了扫全库', () => {
    // kg-fig 里也有「李明」,但它没声明 mentions,所以不进反查。
    expect(sweepMentions(entries, '李明', ['kg-sop']).map((h) => h.entry.id)).not.toContain('kfig_1');
    expect(sweepMentions(entries, '李明', ['kg-sop', 'kg-fig']).map((h) => h.entry.id)).toContain('kfig_1');
  });
});

describe('提名的纪律(§10.4)', () => {
  const n = (provenance: Nominated['provenance']): Nominated => ({
    n: { type: 'advisory', id: 'x', text: 't' },
    basis: 'b',
    provenance,
    evidence: 'e',
    at: '2026-09-15',
  });

  it('`model:*` 排最后 —— 整页级抽取误配率两位数,与逐条查看差一个数量级', () => {
    const sorted = sortNominations([n('model:page-transcription'), n('derived'), n('printed'), n('model:per-item')]);
    expect(sorted.map((x) => x.provenance)).toEqual(['printed', 'derived', 'model:per-item', 'model:page-transcription']);
  });

  it('**advisory 的精度要求高于召回** —— 低置信度的只进队列,不上返回', () => {
    // 误报一多 agent 会一律忽略,到那时正确的警示也没用了。代价是漏报。
    expect(admissibleAdvisory(n('printed'))).toBe(true);
    expect(admissibleAdvisory(n('human'))).toBe(true);
    expect(admissibleAdvisory(n('derived'))).toBe(false);
    expect(admissibleAdvisory(n('model:per-item'))).toBe(false);
  });
});

describe('变更订阅(§10.4)', () => {
  const e = (id: string, fp: string): Entry => ({ id, key: `k/${id}`, kind: 'kg-sop', title: 't', fingerprint: fp });

  it('只报新增与指纹变化 —— 伴随信息变了不算材料变了', () => {
    const before = [e('a', '1'), e('b', '2')];
    const after = [e('a', '1'), e('b', 'CHANGED'), e('c', '3')];
    expect(diffEntries(before, after, 'T').map((c) => [c.id, c.what])).toEqual([
      ['b', 'fingerprint'],
      ['c', 'added'],
    ]);
  });
});
