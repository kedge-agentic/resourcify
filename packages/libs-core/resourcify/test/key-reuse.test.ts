/**
 * 编号重排之后，旧条目被取代并保留最后一次的 key，新条目落在同一位置上。
 * 位置只在现行条目之间唯一：提交不把留档的旧条目判为位置冲突，按位置查找取现行的那一条。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { indexEntries, type Entry } from '../src/domain/entry.js';
import { validateKind } from '../src/domain/validate.js';

const KINDS: Record<string, KindSpec> = { 'sop-step': { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] }, fingerprint: { fields: ['data.text'] } } };
const K = new Kinds(KINDS);
const mk = (id: string, text: string): Entry => {
  const e: Entry = { id, key: '退款/审批/01', kind: 'sop-step', title: text, fingerprint: '', data: { text }, sources: [{ sourceId: 'src_1' }], provenance: { 'data.text': 'printed' } };
  return { ...e, fingerprint: K.fingerprintOf('sop-step', e) };
};
const OLD = mk(K.mintId('sop-step'), '金额 ≤ 800 元由值班主管审批。');
const NEW = mk(K.mintId('sop-step'), '核对订单是否命中风险名单。');

describe('已注销条目留下的位置可以由新条目占用', () => {
  it('留档的旧条目不参与 V01', () => {
    const v01 = (retired: Set<string>) => validateKind(K, 'sop-step', [NEW, OLD], new Set(['src_1']), retired).filter((f) => f.check === 'V01');
    expect(v01(new Set([OLD.id]))).toEqual([]);
    expect(v01(new Set())).toHaveLength(1);
  });

  it('按位置查找取现行的那一条，与列出顺序无关', () => {
    const retired = (id: string) => id === OLD.id;
    expect(indexEntries([NEW, OLD], retired).at('sop-step', '退款/审批/01')?.id).toBe(NEW.id);
    expect(indexEntries([OLD, NEW], retired).at('sop-step', '退款/审批/01')?.id).toBe(NEW.id);
  });
});
