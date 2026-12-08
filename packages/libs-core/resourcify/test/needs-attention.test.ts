/**
 * 引用是否需要处理。命令行的退出码与流水线的通过与否都依据这一判定，
 * 状态为 current 不等于这条引用可以照用。
 */
import { describe, expect, it } from 'vitest';
import { needsAttention, type ResolvedRef } from '../src/domain/ref.js';

const base: ResolvedRef = { ref: 'sop_1', id: 'sop_1', state: 'current', kind: 'sop-step', fingerprint: 'f' };

describe('needsAttention', () => {
  it('现行、未变、无警示时不需要处理；继任者尚未生效只是预告', () => {
    expect(needsAttention(base)).toBe(false);
    expect(needsAttention({ ...base, pendingSuccessor: 'sop_2' })).toBe(false);
  });

  it('状态不是现行时需要处理', () => {
    for (const state of ['superseded', 'retired', 'not-found', 'out-of-scope'] as const) {
      expect(needsAttention({ ...base, state })).toBe(true);
    }
  });

  it('现行但内容已变、带警示或 kind 写错时需要处理', () => {
    expect(needsAttention({ ...base, changed: 'content' })).toBe(true);
    expect(needsAttention({ ...base, advisory: [{ id: 'sop_1', text: '提及的人员已变更', provenance: 'human' }] })).toBe(true);
    expect(needsAttention({ ...base, kindMismatch: 'sop-stage' })).toBe(true);
  });

  it('冲突未裁定、尚未生效、取代链成环时需要处理；按策略裁定的冲突不算', () => {
    expect(needsAttention({ ...base, conflict: { with: ['sop_2'] } })).toBe(true);
    expect(needsAttention({ ...base, conflict: { with: ['sop_2'], resolvedBy: 'policy', winner: 'sop_1' } })).toBe(false);
    expect(needsAttention({ ...base, notYetEffective: true })).toBe(true);
    expect(needsAttention({ ...base, cycle: true })).toBe(true);
  });
});
