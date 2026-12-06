/**
 * 两处补充：
 * - 单元没有自己的生效期时读取来源上记录的生效期，`--as-of` 对单元同样成立；来源不在挂载范围内时也读取。
 * - 已修订的条目，旧指纹出现在新批的另一个位置上时，判为无法配对（moved），不按修订处理。
 */
import { describe, expect, it } from 'vitest';
import type { KindSpec } from '../src/domain/kind.js';
import type { Entry } from '../src/domain/entry.js';
import { buildClosure, validityOf, type Relation } from '../src/domain/companion.js';
import { reconcile } from '../src/domain/reconcile.js';
import { toPending, renderPending } from '../src/domain/adjudicate.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';

const KINDS: Record<string, KindSpec> = {
  source: { prefix: 'src', position: { segments: ['体系', '文号'] } },
  'sop-stage': { prefix: 'stg', position: { segments: ['流程', '阶段'] }, fields: { steps: { description: '步骤', unit: 'sop-step', forms: [{ format: 'text/plain' }] } } },
  'sop-step': { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
};
const src = (id: string, from: string | null): Entry => ({ id, key: `规/${id}`, kind: 'source', title: id, fingerprint: id, data: { validity: { from, to: null, basis: 'printed' } } });
const unit = (id: string, kind: string, key: string, sourceIds: string[]): Entry => ({ id, key, kind, title: key, fingerprint: `fp-${id}`, sources: sourceIds.map((sourceId) => ({ sourceId })) });

const OLD = unit('stg_old', 'sop-stage', '退款/受理', ['src_2024']);
const NEW = unit('stg_new', 'sop-stage', '退款/初审', ['src_2026']);
const S1 = unit('sop_1', 'sop-step', '退款/受理/01', ['src_2024']);
const RELS: Relation[] = [{ from: 'stg_old', type: 'supersededBy', to: 'stg_new', provenance: 'human' }];

async function registry(kinds?: string[]) {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store);
  await store.entries('source').write([src('src_2024', '2024-03-01'), src('src_2026', '2026-05-01')]);
  await store.entries('sop-stage').write([OLD, NEW]);
  await store.entries('sop-step').write([S1]);
  await store.relations.write(RELS);
  await store.closure.write(buildClosure(RELS));
  await store.marks.write({ status: { stg_old: 'retired', sop_1: 'retired' } });
  return openRegistry(ctx, kinds ? { kinds } : {});
}

describe('单元的生效期取自来源', () => {
  it('继任者的来源尚未施行时，单元仍是现行，并标明待生效的继任者', async () => {
    const [r] = (await registry()).resolve(['sop_1'], '2026-04-01');
    expect(r).toMatchObject({ state: 'current', pendingSuccessor: 'stg_new' });
  });

  it('来源施行之后，单元经由容器继承取代', async () => {
    const [r] = (await registry()).resolve(['sop_1'], '2026-06-01');
    expect(r).toMatchObject({ state: 'superseded', supersededBy: 'stg_new', inherited: { via: 'stg_old' } });
  });

  it('来源的 kind 不在挂载范围内时仍读取生效期，但不返回来源条目', async () => {
    const reg = await registry(['sop-stage', 'sop-step']);
    expect(reg.resolve(['sop_1'], '2026-04-01')[0]).toMatchObject({ state: 'current', pendingSuccessor: 'stg_new' });
    expect(reg.get('src_2026')).toMatchObject({ result: 'out-of-scope' });
    const got = reg.get('stg_new');
    if ('result' in got) throw new Error('应当取到');
    expect(got.companion).toMatchObject({ validity: { from: '2026-05-01' }, validityVia: ['src_2026'] });
  });

  it('条目自己记录了日期时用自己的', () => {
    const own: Entry = { ...S1, data: { validity: { from: '2025-01-01' } } };
    const ctx = { entries: { byId: new Map(), at: () => undefined }, sourceValidity: () => ({ from: '2024-03-01' }) };
    expect(validityOf(own, ctx)).toEqual({ validity: { from: '2025-01-01' } });
  });

  it('各来源的日期不一致时报告冲突，不择一', () => {
    const two = unit('sop_x', 'sop-step', '退款/受理/09', ['src_a', 'src_b']);
    const v: Record<string, { from: string }> = { src_a: { from: '2024-03-01' }, src_b: { from: '2026-05-01' } };
    const ctx = { entries: { byId: new Map(), at: () => undefined }, sourceValidity: (id: string) => v[id] };
    expect(validityOf(two, ctx)).toEqual({ conflict: ['src_a', 'src_b'] });
  });

  it('来源上没有日期时没有生效期，不推测', () => {
    const ctx = { entries: { byId: new Map(), at: () => undefined }, sourceValidity: () => ({ from: null, to: null }) };
    expect(validityOf(S1, ctx)).toEqual({});
  });
});

describe('对账：旧内容出现在另一个位置', () => {
  type R = { key: string; fingerprint: string; id?: string };
  let n = 0;
  const mint = () => `new_${(n += 1)}`;
  // 在最前面插入一步，原来的 01、02 顺延为 02、03。
  const prev: R[] = [{ key: 'p/01', fingerprint: 'A', id: 'id_1' }, { key: 'p/02', fingerprint: 'B', id: 'id_2' }];
  const next: R[] = [{ key: 'p/01', fingerprint: 'X' }, { key: 'p/02', fingerprint: 'A' }, { key: 'p/03', fingerprint: 'B' }];

  it('编号重排不按修订处理，判为 moved 并给出旧内容的新位置', () => {
    const r = reconcile(prev, next, mint);
    expect(r.modified).toEqual([]);
    expect(r.unmatched.map((d) => [d.key, d.reason, d.seenAt])).toEqual([['p/01', 'moved', ['p/02']], ['p/02', 'moved', ['p/03']]]);
  });

  it('待裁定清单列出移位位置上现在的新记录', () => {
    const items = toPending(reconcile(prev, next, mint));
    expect(items[0].nearby.map((x) => [x.key, x.state])).toEqual([
      ['p/01', '位置相同、内容不同（待裁定）'],
      ['p/02', '位置相同、内容不同（待裁定）'],
      ['p/03', '新增'],
    ]);
  });

  it('keep 之后按位置配对，作为修订处理', () => {
    const r = reconcile(prev, next, mint, (b) => b.id === 'id_1' || b.id === 'id_2');
    expect(r.modified.map((m) => m.after.id)).toEqual(['id_1', 'id_2']);
    expect(r.unmatched).toEqual([]);
  });

  it('同一指纹原本就在那个位置上时不算移位', () => {
    const r = reconcile([{ key: 'p/01', fingerprint: 'A', id: 'id_1' }, { key: 'p/02', fingerprint: 'A', id: 'id_2' }], [{ key: 'p/01', fingerprint: 'Y' }, { key: 'p/02', fingerprint: 'A' }], mint);
    expect(r.modified.map((m) => m.after.id)).toEqual(['id_1']);
    expect(r.unmatched).toEqual([]);
  });

  it('旧批缺失的条目附带同一指纹在新批中的位置', () => {
    const r = reconcile([{ key: 'p/受理/02', fingerprint: 'A', id: 'id_1' }], [{ key: 'p/初审/02', fingerprint: 'A' }], mint);
    expect(r.unmatched).toMatchObject([{ key: 'p/受理/02', reason: 'missing', seenAt: ['p/初审/02'] }]);
    const items = toPending(r);
    expect(items[0].seenAt).toEqual(['p/初审/02']);
    expect(renderPending({ schema: 'resourcify/pending/1', kind: 'sop-step', at: 'x', items }, [], [])).toMatch(/同一指纹在新批中出现于：p\/初审\/02/);
  });
});
