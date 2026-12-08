/**
 * 读取引用时的三处补充：
 * - 经由容器继承的取代标明 `inherited`，与逐条对应区分（S3）。
 * - 明确裁定为「废止且无替代」的下级不继承容器的取代，返回 `retired`。
 * - 警示随引用返回：内容与状态都没变，材料之外的变化仍需复核。
 */
import { describe, expect, it } from 'vitest';
import type { KindSpec } from '../src/domain/kind.js';
import type { Entry } from '../src/domain/entry.js';
import { buildClosure, type Marks, type Relation } from '../src/domain/companion.js';
import { decide, type PendingFile } from '../src/domain/adjudicate.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';

const KINDS: Record<string, KindSpec> = {
  'sop-stage': { prefix: 'stg', position: { segments: ['流程', '阶段'] }, fields: { steps: { description: '步骤', unit: 'sop-step', forms: [{ format: 'text/plain' }] } } },
  'sop-step': { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
};
const e = (id: string, kind: string, key: string): Entry => ({ id, key, kind, title: key, fingerprint: `fp-${id}` });
const OLD = e('stg_old', 'sop-stage', '退款/受理');
const NEW = e('stg_new', 'sop-stage', '退款/初审');
const S1 = e('sop_1', 'sop-step', '退款/受理/01');
const S3 = e('sop_3', 'sop-step', '退款/受理/03');
const A2 = e('sop_a2', 'sop-step', '退款/审批/02');
const RELS: Relation[] = [{ from: 'stg_old', type: 'supersededBy', to: 'stg_new', provenance: 'human' }];

async function registry(marks: Marks, scope: { kinds?: string[] } = {}) {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store);
  await store.entries('sop-stage').write([OLD, NEW]);
  await store.entries('sop-step').write([S1, S3, A2]);
  await store.relations.write(RELS);
  await store.closure.write(buildClosure(RELS));
  await store.marks.write(marks);
  return openRegistry(ctx, scope);
}

describe('resolve', () => {
  const marks: Marks = {
    status: { stg_old: 'retired', sop_1: 'retired', sop_3: 'retired' },
    noSuccessor: { sop_3: { reason: '改由业务系统自动生成' } },
    advisory: [{ id: 'sop_a2', text: '本条提及的「李明」已变更', provenance: 'human', evidence: 'src_x', at: '2026-12-07' }],
  };

  it('经由容器继承的取代标明 inherited', async () => {
    const [r] = (await registry(marks)).resolve(['sop_1']);
    expect(r).toMatchObject({ state: 'superseded', supersededBy: 'stg_new', inherited: { via: 'stg_old' } });
  });

  it('逐条对应的取代不带 inherited', async () => {
    const [r] = (await registry(marks)).resolve(['stg_old']);
    expect(r.state).toBe('superseded');
    expect(r.inherited).toBeUndefined();
  });

  it('明确废止且无替代的下级不继承容器的取代', async () => {
    const reg = await registry(marks);
    expect(reg.resolve(['sop_3'])[0]).toMatchObject({ state: 'retired' });
    const got = reg.get('sop_3');
    if ('result' in got) throw new Error('应当取到');
    expect(got.companion).toMatchObject({ status: 'retired', retiredWithoutSuccessor: true });
    expect(got.companion.supersededBy).toBeUndefined();
  });

  it('警示随引用返回，状态仍为现行', async () => {
    const [r] = (await registry(marks)).resolve(['sop_a2']);
    expect(r).toMatchObject({ state: 'current', advisory: [{ text: '本条提及的「李明」已变更' }] });
  });
});

describe('裁定：retire 与 inherit', () => {
  const pending = (keys: string[]): PendingFile => ({
    schema: 'resourcify/pending/1', kind: 'sop-step', at: 'x',
    items: keys.map((key, i) => ({ key, reason: 'missing', side: 'previous', entries: [{ id: [S1, S3][i].id, fingerprint: 'f' }], nearby: [] })),
  });

  it('retire 记为废止且无替代，inherit 只注销', () => {
    const d = decide({ kind: 'sop-step', by: '负责人', decisions: [
      { key: '退款/受理/01', action: 'inherit', reason: '测试' },
      { key: '退款/受理/03', action: 'retire', reason: '无对应步骤' },
    ] }, pending(['退款/受理/01', '退款/受理/03']), [OLD, NEW, S1, S3], RELS, {});
    expect(d.marks.status).toMatchObject({ sop_1: 'retired', sop_3: 'retired' });
    expect(d.marks.noSuccessor).toEqual({ sop_3: { reason: '无对应步骤', by: '负责人' } });
  });

  it('没有任何一级容器被取代时，inherit 被拒绝', () => {
    expect(() => decide({ kind: 'sop-step', by: '负责人', decisions: [{ key: '退款/受理/01', action: 'inherit', reason: '测试' }] },
      pending(['退款/受理/01']), [OLD, NEW, S1], [], {})).toThrow(/没有被取代/);
  });
});

describe('容器不在挂载范围内（Q22）', () => {
  it('经由容器继承的取代仍报 superseded，并标明继任者不在范围内', async () => {
    const marks: Marks = { status: { stg_old: 'retired', sop_1: 'retired' } };
    const reg = await registry(marks, { kinds: ['sop-step'] });
    const [r] = await reg.resolve(['sop_1']);
    expect(r).toMatchObject({ state: 'superseded', supersededBy: 'stg_new', successorOutOfScope: true });
  });
  it('明确废止且无替代的仍报 retired', async () => {
    const marks: Marks = { status: { stg_old: 'retired', sop_3: 'retired' }, noSuccessor: { sop_3: {} } };
    const reg = await registry(marks, { kinds: ['sop-step'] });
    const [r] = await reg.resolve(['sop_3']);
    expect(r.state).toBe('retired');
  });
});
