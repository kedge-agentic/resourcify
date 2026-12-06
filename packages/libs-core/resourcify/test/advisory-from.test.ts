/**
 * 警示带起算日与所依据的事实：查询日期早于事实变更之日时，材料上写的仍然是对的，不返回警示。
 */
import { describe, expect, it } from 'vitest';
import type { KindSpec } from '../src/domain/kind.js';
import type { Entry } from '../src/domain/entry.js';
import type { Marks } from '../src/domain/companion.js';
import { isNomination } from '../src/domain/support.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';

const KINDS: Record<string, KindSpec> = { 'sop-step': { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } } };
const STEP: Entry = { id: 'sop_a2', key: '退款/审批/02', kind: 'sop-step', title: '复核', fingerprint: 'f', data: { text: '复核人：李明' } };

async function registry(marks: Marks) {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store);
  await store.entries('sop-step').write([STEP]);
  await store.marks.write(marks);
  return openRegistry(ctx);
}

const ADV = { id: 'sop_a2', text: '本条提及的「李明」已于 2026-07-01 变更', provenance: 'human' as const, evidence: 'src_x', at: '2026-12-07', from: '2026-07-01', fact: 'fact_1' };

describe('警示的起算日', () => {
  it('查询日期早于起算日时不返回警示', async () => {
    const [r] = (await registry({ advisory: [ADV] })).resolve(['sop_a2'], '2026-06-01');
    expect(r.state).toBe('current');
    expect(r.advisory).toBeUndefined();
  });

  it('起算日当天及以后返回警示，并带所依据的事实', async () => {
    const [r] = (await registry({ advisory: [ADV] })).resolve(['sop_a2'], '2026-07-01');
    expect(r.advisory).toEqual([ADV]);
  });

  it('没有起算日的警示对任何查询日期都返回', async () => {
    const { from: _f, ...noFrom } = ADV;
    const [r] = (await registry({ advisory: [noFrom] })).resolve(['sop_a2'], '2000-01-01');
    expect(r.advisory).toHaveLength(1);
  });

  it('候选中的起算日必须是日期', () => {
    const base = { basis: 'b', evidence: 'src_x', provenance: 'derived' as const };
    expect(isNomination({ ...base, n: { type: 'advisory', id: 'sop_a2', text: 't', from: '2026-07-01', fact: 'fact_1' } })).toBe(true);
    expect(isNomination({ ...base, n: { type: 'advisory', id: 'sop_a2', text: 't', from: '七月' } })).toBe(false);
  });
});

describe('事实的区间冲突以明确的类型报告', async () => {
  const { assertFact, currentValue, emptyKg, FactConflict } = await import('../src/domain/facts.js');
  const base = { subject: '复核人', attribute: 'role-holder', evidence: 'src_1', provenance: 'printed' as const };

  it('与更晚的事实重叠的补录抛出 FactConflict，并列出对端', () => {
    const kg = emptyKg();
    const { fact } = assertFact(kg, { ...base, value: '王芳', from: '2026-07-01', to: null });
    let err: unknown;
    try {
      assertFact(kg, { ...base, value: '张伟', from: '2025-01-01', to: null });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(FactConflict);
    expect((err as InstanceType<typeof FactConflict>).facts).toEqual([fact.id]);
  });

  it('同一天有两项有效事实时查询不任选一项', () => {
    const kg = emptyKg();
    kg.facts.push({ ...base, id: 'f1', value: 'A', from: '2026-01-01', to: null, status: 'active' }, { ...base, id: 'f2', value: 'B', from: '2026-01-01', to: null, status: 'active' });
    expect(() => currentValue(kg, '复核人', 'role-holder', '2026-02-01')).toThrow(FactConflict);
  });
});
