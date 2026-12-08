/**
 * 按引用读取资源现状(`resolve`)与引用写法(`ref://kind/id?v=`)。
 *
 * 文档保存或显示时一次核对其中全部引用。五种状态互斥，调用方按状态分支，
 * 不需要自己读伴随信息去判断「这条引用还能不能用」。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { openContext, openRegistry } from '../src/open.js';
import { ZH } from '../src/demo/corpus.zh.js';
import { seedDemo } from '../src/demo/seed.js';
import { initRegistry } from '../src/workspace/init.js';
import { retire } from '../src/app/capture.js';
import { formatRef, formatRefLink, parseRef } from '../src/domain/ref.js';
import type { Registry } from '../src/app/query.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { buildClosure } from '../src/domain/companion.js';
import type { Entry } from '../src/domain/entry.js';

let root: string;
let reg: Registry;
const byKey = (key: string) => reg.entries.find((e) => e.key === key)!;

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'rsfy-resolve-home-'));
  root = initRegistry({ env: { RESOURCIFY_HOME: home }, name: 'resolve', template: 'empty', at: '2026-09-15' }).root;
  await seedDemo({ root, corpus: ZH });
  reg = await openRegistry(root);
}, 60_000);

describe('引用写法', () => {
  it('解析与生成互逆，id 与 kind 中的特殊字符编码', () => {
    const ref = { kind: 'sop-step', id: 'sop_01ABC', version: 'hvj58p' };
    expect(formatRef(ref)).toBe('ref://sop-step/sop_01ABC?v=hvj58p');
    expect(parseRef(formatRef(ref))).toEqual(ref);
    expect(parseRef('sop_01ABC')).toEqual({ id: 'sop_01ABC' });
    expect(parseRef('ref://sop-step')).toBeNull();
    expect(parseRef('有 空格')).toBeNull();
    expect(formatRefLink('第[2]步', { kind: 'sop-step', id: 'sop_1' })).toBe('[第\\[2\\]步](ref://sop-step/sop_1)');
  });
});

describe('resolve 的五种状态', () => {
  it('现行条目:current,带标题、指纹与版本;旧写法引用的指纹不同则 changed 为 content', () => {
    const step = byKey('跨境退款/初审/01');
    const [same, old] = reg.resolve([formatRef({ kind: 'sop-step', id: step.id, version: step.fingerprint }), `ref://sop-step/${step.id}?v=old`]);
    expect(same).toMatchObject({ id: step.id, state: 'current', title: step.title, fingerprint: step.fingerprint, version: step.version });
    expect(same.changed).toBeUndefined();
    expect(old.changed).toBe('content');
  });

  it('容器晚绑定：现行视图逐项给出子项此刻的版本 id，容器本身不钉住子项版本', () => {
    const stage = byKey('跨境退款/初审');
    const v = reg.view(stage.id);
    expect('items' in v && v.items.length).toBeGreaterThan(0);
    if ('items' in v) for (const item of v.items) expect(item.entry.version).toMatch(/^ver_/);
  });

  it('被取代(含经容器继承):superseded,给出链末端', () => {
    const oldStep = byKey('跨境退款/受理/01');
    const newStage = byKey('跨境退款/初审');
    const [r] = reg.resolve([oldStep.id]);
    expect(r).toMatchObject({ state: 'superseded', supersededBy: newStage.id });
  });

  it('不存在与不在挂载范围是两种状态', async () => {
    const source = reg.entries.find((e) => e.kind === 'source')!;
    const scoped = await openRegistry(root, { kinds: ['sop-stage', 'sop-step'] });
    const [gone, out] = scoped.resolve(['sop_01NOPE', source.id]);
    expect(gone).toMatchObject({ state: 'not-found' });
    expect(out).toMatchObject({ state: 'out-of-scope', kind: 'source' });
  });

  it('kind 写错时照常解析，并报告实际的 kind', () => {
    const step = byKey('跨境退款/初审/01');
    expect(reg.resolve([`ref://sop-stage/${step.id}`])[0]).toMatchObject({ state: 'current', kindMismatch: 'sop-step' });
  });

  it('形状不对的引用整批拒绝，不当作不存在', () => {
    expect(() => reg.resolve(['ref://sop-step', 'sop_1'])).toThrow(/ref:\/\/sop-step/);
  });

  it('注销且无替代:retired', async () => {
    const step = byKey('跨境退款/初审/02');
    await retire(await openContext(root), { id: step.id, basis: '测试' });
    const [r] = (await openRegistry(root)).resolve([step.id]);
    expect(r).toMatchObject({ state: 'retired' });
    expect(r.supersededBy).toBeUndefined();
  });
});

describe('resolve 与现行视图的规则一致', () => {
  const KINDS = { step: { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } } };
  const E = (id: string, key: string, validity: { from?: string; to?: string }): Entry => ({ id, key, kind: 'step', title: id, fingerprint: 'f', data: { text: id, validity } });
  let r: Registry;

  beforeAll(async () => {
    const store = new MemoryStore(KINDS);
    await store.entries('step').write([
      E('stp_A', 'P/01', { from: '2024-01-01' }), E('stp_B', 'P/02', { from: '2027-01-01' }),
      E('stp_X', 'P/03', { from: '2024-01-01', to: '2025-01-01' }),
      E('stp_C1', 'P/04', { from: '2024-01-01' }), E('stp_C2', 'P/05', { from: '2024-06-01' }),
    ]);
    const rels = [
      { from: 'stp_A', type: 'supersededBy' as const, to: 'stp_B', provenance: 'human' as const },
      { from: 'stp_C1', type: 'conflictsWith' as const, to: 'stp_C2', provenance: 'human' as const },
    ];
    await store.relations.write(rels);
    await store.closure.write(buildClosure(rels));
    await store.marks.write({ status: { stp_A: 'retired' } });
    r = await openRegistry(await createContext(store, { now: () => new Date('2026-12-05') }));
  });

  it('继任者尚未生效:本条仍现行，给出 pendingSuccessor;生效之后才是 superseded', () => {
    expect(r.resolve(['stp_A'], '2026-12-05')[0]).toMatchObject({ state: 'current', pendingSuccessor: 'stp_B' });
    expect(r.resolve(['stp_A'], '2026-12-05')[0].supersededBy).toBeUndefined();
    expect(r.resolve(['stp_A'], '2027-02-01')[0]).toMatchObject({ state: 'superseded', supersededBy: 'stp_B' });
  });

  it('生效期已过且没有替代:retired', () => {
    expect(r.resolve(['stp_X'], '2026-12-05')[0]).toMatchObject({ state: 'retired' });
  });

  it('冲突必须显式给出：两方都带 conflict，不选出任何一方', () => {
    const [c1, c2] = r.resolve(['stp_C1', 'stp_C2'], '2026-12-05');
    expect(c1.conflict).toEqual({ with: ['stp_C2'] });
    expect(c2.conflict).toEqual({ with: ['stp_C1'] });
  });

  it('不给日期时与日期无关：登记的取代立即成立，生效期只作描述', () => {
    const [a, x] = r.resolve(['stp_A', 'stp_X']);
    expect(a).toMatchObject({ state: 'superseded', supersededBy: 'stp_B' });
    expect(a.pendingSuccessor).toBeUndefined();
    expect(x.state).toBe('current');
    const [b] = r.resolve(['stp_B']);
    expect(b.notYetEffective).toBeUndefined();
    expect(r.get('stp_X')).toMatchObject({ companion: { validity: { to: '2025-01-01' } } });
    expect((r.get('stp_X') as { companion: { retiredWithoutSuccessor?: true } }).companion.retiredWithoutSuccessor).toBeUndefined();
  });

  it('日期写法不对时报错，不当作今天', () => {
    expect(() => r.resolve(['stp_A'], '2026-13-01')).toThrow(/YYYY-MM-DD/);
  });

  it('不带 kind 的引用对象回显为 id，可以再次解析', () => {
    const [x] = r.resolve([{ id: 'stp_A' }], '2026-12-05');
    expect(x.ref).toBe('stp_A');
    expect(parseRef(x.ref)).toEqual({ id: 'stp_A' });
  });
});
