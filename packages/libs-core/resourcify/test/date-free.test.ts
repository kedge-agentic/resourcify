/**
 * 核心语义（阶段 7）：读取默认与日期无关；--as-of 只指生效时间且必须显式给出；
 * 冲突不按策略选出一条；更正不再建立关系，更正就是新版本。
 */
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { indexEntries } from '../src/domain/entry.js';
import { Kinds } from '../src/domain/kind.js';
import { buildClosure, companionOf, currentView, type CompanionContext, type Relation } from '../src/domain/companion.js';
import { decide, type PendingFile } from '../src/domain/adjudicate.js';

const K = new Kinds({
  stage: { prefix: 'stg', position: { segments: ['流程', '阶段'] }, fields: { steps: { description: '步骤', unit: 'step', forms: [{ format: 'text/plain' }] } } },
  step: { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
});
const e = (id: string, key: string, kind: string, validity?: { from?: string; to?: string }): Entry => ({ id, key, kind, title: key, fingerprint: 'f', ...(validity ? { data: { validity } } : {}) });
const ctx = (all: Entry[], relations: Relation[], over: Partial<CompanionContext> = {}): CompanionContext => ({
  closure: buildClosure(relations), marks: {}, entries: indexEntries(all), containerKinds: (k) => K.containerKinds(k), ...over,
});

describe('读取默认与日期无关', () => {
  const stage = e('stg_1', '退款/受理', 'stage');
  const old = e('sop_A', '退款/受理/1', 'step', { from: '2024-01-01' });
  const next = e('sop_B', '退款/受理/9', 'step', { from: '2099-01-01' });
  const expired = e('sop_X', '退款/受理/2', 'step', { from: '2020-01-01', to: '2021-01-01' });
  const all = [stage, old, next, expired];
  const rel: Relation[] = [{ from: 'sop_A', type: 'supersededBy', to: 'sop_B', provenance: 'human' }];

  it('不给日期：生效期只作描述，不判断尚未生效或已过期', () => {
    const c = ctx(all, rel);
    expect(companionOf(next, c).notYetEffective).toBeUndefined();
    expect(companionOf(expired, c)).toMatchObject({ status: 'active', validity: { to: '2021-01-01' } });
    expect(companionOf(expired, c).retiredWithoutSuccessor).toBeUndefined();
  });

  it('不给日期：视图沿取代链走到末端，不带 asOf', () => {
    const v = currentView(stage, all, ctx(all, rel));
    expect(v.asOf).toBeUndefined();
    expect(v.items.map((i) => i.entry.id)).toEqual(['sop_B', 'sop_X']);
  });

  it('显式给出日期：只按生效时间取舍', () => {
    const v = currentView(stage, all, ctx(all, rel, { asOf: '2026-09-15' }));
    expect(v.asOf).toBe('2026-09-15');
    expect(v.items.map((i) => i.entry.id)).toEqual(['sop_A']);
    expect(v.removed.map((r) => r.id)).toEqual(['sop_X', 'sop_B']);
  });

  it('警示的 from 只在给出日期时比较', () => {
    const marks = { advisory: [{ id: 'sop_A', text: '提及的人员将变更', provenance: 'human' as const, from: '2099-01-01' }] };
    expect(companionOf(old, ctx(all, [], { marks })).advisory).toHaveLength(1);
    expect(companionOf(old, ctx(all, [], { marks, asOf: '2026-09-15' })).advisory).toBeUndefined();
  });
});

describe('冲突不按策略选出一条', () => {
  it('两侧都只报告冲突', () => {
    const all = [e('sop_X', '退款/受理/1', 'step', { from: '2024-01-01' }), e('sop_Y', '退款/受理/9', 'step', { from: '2026-01-01' })];
    const c = companionOf(all[0], ctx(all, [{ from: 'sop_X', type: 'conflictsWith', to: 'sop_Y', provenance: 'human' }], { asOf: '2026-09-15' }));
    expect(c).toEqual({ status: 'active', validity: { from: '2024-01-01' }, conflictsWith: ['sop_Y'] });
  });

  it('kinds.json 声明 latest-effective 时整份拒绝并提示删去；none 照常接受', () => {
    expect(() => new Kinds({ step: { prefix: 'sop', conflictPolicy: 'latest-effective' as never } })).toThrow(/不再支持.*删去/);
    expect(() => new Kinds({ step: { prefix: 'sop', conflictPolicy: 'none' } })).not.toThrow();
  });
});

describe('更正即新版本', () => {
  it('裁定选择 correctedBy 时拒绝，不建立关系', () => {
    const pending: PendingFile = { schema: 'resourcify/pending/1', kind: 'step', at: 'x', items: [{ key: '退款/受理/1', reason: 'missing', side: 'previous', entries: [{ id: 'sop_A', fingerprint: 'f' }], nearby: [] }] };
    const all = [e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step')];
    const adj = { kind: 'step', by: '负责人', decisions: [{ key: '退款/受理/1', action: 'correctedBy' as never, target: 'sop_B' }] };
    expect(() => decide(adj, pending, all, [], {})).toThrow(/新版本/);
  });

  it('既有数据中的更正关系照旧读出', () => {
    const all = [e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step')];
    expect(companionOf(all[0], ctx(all, [{ from: 'sop_A', type: 'correctedBy', to: 'sop_B', provenance: 'human' }])).correctedBy).toEqual(['sop_B']);
  });
});

describe('废止无替代可以带生效日期（Q16）', () => {
  const stage = e('stg_1', '退款/受理', 'stage');
  const gone = e('sop_G', '退款/受理/3', 'step');
  const all = [stage, gone];
  const marks = { status: { sop_G: 'retired' as const }, noSuccessor: { sop_G: { reason: '并入业务系统', from: '2026-05-01' } } };

  it('不给日期：注销立即成立', () => {
    const c = companionOf(gone, ctx(all, [], { marks }));
    expect(c.retiredWithoutSuccessor).toBe(true);
    expect(c.pendingRetirement).toBeUndefined();
  });

  it('查询日期早于废止日期：仍是现行，带 pendingRetirement；视图保留这一条', () => {
    const c = ctx(all, [], { marks, asOf: '2026-04-01' });
    expect(companionOf(gone, c)).toMatchObject({ status: 'active', pendingRetirement: '2026-05-01' });
    expect(companionOf(gone, c).retiredWithoutSuccessor).toBeUndefined();
    const v = currentView(stage, all, c);
    expect(v.items.map((i) => i.entry.id)).toEqual(['sop_G']);
    expect(v.removed).toEqual([]);
  });

  it('查询日期不早于废止日期：已注销，视图移除', () => {
    const c = ctx(all, [], { marks, asOf: '2026-05-01' });
    expect(companionOf(gone, c).retiredWithoutSuccessor).toBe(true);
    expect(currentView(stage, all, c).removed.map((r) => r.id)).toEqual(['sop_G']);
  });

  it('from 只用于 retire，且必须是 YYYY-MM-DD', () => {
    const pending = { kind: 'step', items: [{ key: '退款/受理/3', reason: 'missing', side: 'previous', entries: [{ id: 'sop_G', fingerprint: 'f' }], nearby: [] }] } as unknown as PendingFile;
    expect(() => decide({ kind: 'step', by: 'x', decisions: [{ key: '退款/受理/3', action: 'retire', from: '2026/05/01', reason: '测试' }] }, pending, all, [], {})).toThrow(/YYYY-MM-DD/);
    expect(() => decide({ kind: 'step', by: 'x', decisions: [{ key: '退款/受理/3', action: 'inherit', from: '2026-05-01', reason: '测试' }] }, pending, all, [], {})).toThrow(/只用于 retire/);
    const d = decide({ kind: 'step', by: 'x', decisions: [{ key: '退款/受理/3', action: 'retire', from: '2026-05-01', reason: '测试' }] }, pending, all, [], {});
    expect(d.marks.noSuccessor?.sop_G?.from).toBe('2026-05-01');
  });
});

describe('审阅查出的小缺陷', () => {
  it('引用中有空白时形状不对', async () => {
    const { parseRef } = await import('../src/domain/ref.js');
    expect(parseRef('ref://step/sop_1?v=ver_1 ref://step/sop_2')).toBeNull();
    expect(parseRef('ref://step/sop_1?v=ver%201')).toBeNull();
    expect(parseRef('ref://step/sop_1?v=ver_1')).toEqual({ kind: 'step', id: 'sop_1', version: 'ver_1' });
  });
  it('变更记录的 since 按时刻比较', async () => {
    const { atOrAfter } = await import('../src/domain/date.js');
    expect(atOrAfter('2026-12-08T08:19:34.126Z', '2026-12-08T08:19:34Z')).toBe(true);
    expect(atOrAfter('2026-12-08T08:19:33.999Z', '2026-12-08T08:19:34Z')).toBe(false);
  });
});
