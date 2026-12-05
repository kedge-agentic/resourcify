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
  it('现行条目:current,带标题与指纹;引用时的指纹不同则 changed', () => {
    const step = byKey('跨境退款/初审/01');
    const [same, old] = reg.resolve([formatRef({ kind: 'sop-step', id: step.id, version: step.fingerprint }), `ref://sop-step/${step.id}?v=old`]);
    expect(same).toMatchObject({ id: step.id, state: 'current', title: step.title, fingerprint: step.fingerprint });
    expect(same.changed).toBeUndefined();
    expect(old.changed).toBe(true);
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
