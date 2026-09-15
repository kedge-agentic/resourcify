/**
 * 存储端口的**契约测试** —— 每个后端都要过同一份。
 *
 * 文件系统与内存今天各一份;对象存储或数据库接进来时,把它加进下面的表就是验收。
 * 另有盘上的两条规则(已注销留档、不进索引),**两条都是跑真数据时才炸出来的**。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { indexable, withRetired } from '../src/domain/companion.js';
import { FsStore, shardOf } from '../src/store/fs.js';
import { MemoryStore } from '../src/store/memory.js';
import type { Store } from '../src/store/store.js';

const e = (id: string, key: string): Entry => ({ id, key, kind: 'reg-step', title: key, fingerprint: 'f' });
const KINDS = { 'reg-step': { prefix: 'rst', position: { segments: ['流程', '阶段', '步'] } } };

describe('withRetired', () => {
  const committed = [e('rst_1', '退款/受理/1'), e('rst_2', '退款/受理/2'), e('rst_3', '退款/受理/3')];

  it('已注销的留档 —— id 永不复用,外面的引用还指着它', () => {
    const resolved = [e('rst_1', '退款/受理/1'), e('rst_2', '退款/受理/2')];
    expect(withRetired(resolved, committed, { rst_3: 'retired' }).map((x) => x.id)).toEqual(['rst_1', 'rst_2', 'rst_3']);
  });

  it('没被裁定过的不留 —— 那是「配不上」,应该已经挡在写盘之前', () => {
    expect(withRetired([e('rst_1', '退款/受理/1')], committed, {}).map((x) => x.id)).toEqual(['rst_1']);
  });

  it('又回来了的不重复', () => {
    expect(withRetired([e('rst_3', '退款/受理/3')], committed, { rst_3: 'retired' }).map((x) => x.id)).toEqual(['rst_3']);
  });
});

describe('indexable', () => {
  it('已注销的不进索引 —— 拿到 id 就停的 agent 会照用废止的那条', () => {
    expect(indexable([e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2')], { rst_2: 'retired' }).map((x) => x.id)).toEqual(['rst_1']);
  });
  it('没有状态表时全进', () => {
    expect(indexable([e('rst_1', 'a/b/1')]).length).toBe(1);
  });
});

describe('shardOf', () => {
  it('路径的前几段就是 key 的前几段 —— ls 能下潜', () => {
    expect(shardOf('小学_数学北师/数学三下/003/f1')).toBe('小学_数学北师/数学三下');
  });
  it('空段与文件系统保留字符换成 _(分片只是桶,全 key 在列里,不靠分片名解回段值)', () => {
    expect(shardOf('/x/y')).toBe('_/x');
    expect(shardOf('a:b/c')).toBe('a_b/c');
  });
  it('段数不够时不越界', () => {
    expect(shardOf('只有一段')).toBe('只有一段');
  });
});

// ---------------------------------------------------------------- 契约:每个后端都要过

const tmp: string[] = [];
afterEach(() => tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const BACKENDS: Array<[string, () => Store]> = [
  [
    'FsStore',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'resourcify-store-'));
      tmp.push(root);
      const s = new FsStore(root);
      // kinds.json 归产出方;这里直接写盘,与真实注册表同形。
      const { writeFileSync } = require('node:fs') as typeof import('node:fs');
      writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
      return s;
    },
  ],
  ['MemoryStore', () => new MemoryStore(KINDS)],
];

describe.each(BACKENDS)('Store 契约 · %s', (_name, make) => {
  it('kinds:声明归产出方,读得回同一份', async () => {
    expect(await make().kinds()).toEqual(KINDS);
  });

  it('entries:先清空再写 —— 上一轮的分片不残留', async () => {
    const s = make();
    expect(await s.entries('k').write([e('rst_1', 'a/b/1'), e('rst_2', 'c/d/2')])).toBe(2);
    expect(await s.entries('k').write([e('rst_1', 'a/b/1')])).toBe(1);
    expect((await s.entries('k').read()).map((x) => x.id)).toEqual(['rst_1']);
    expect(await s.entries('nothing').read()).toEqual([]);
  });

  it('index:第一列 id、第二列 key;路径关死,范围外一律 null', async () => {
    const s = make();
    await s.index('k').build([e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2')]);
    expect(await s.index('k').files()).toEqual(['a/b.tsv']);
    const text = (await s.index('k').file('a/b.tsv')) ?? '';
    expect(text.split('\n')[0].split('\t').slice(0, 2)).toEqual(['id', 'key']);
    expect(text).toContain('rst_2\ta/b/2');
    expect(await s.index('k').file('../../kinds.json')).toBeNull();
    expect(await s.index('k').file('../entries/a/b.json')).toBeNull();
    expect(await s.index('k').file('a/nope.tsv')).toBeNull();
  });

  it('文档缺失时给回退值而不是抛;写了读得回来,而且读出来的是副本', async () => {
    const s = make();
    expect(await s.relations.read()).toEqual([]);
    expect(await s.marks.read()).toEqual({});
    expect(await s.pending('k').read()).toBeUndefined();
    expect(await s.minted('k').read()).toEqual({});
    await s.minted('k').write({ 'a/b': 'rst_1' });
    const m = await s.minted('k').read();
    m['a/b'] = 'TAMPERED';
    expect(await s.minted('k').read()).toEqual({ 'a/b': 'rst_1' });
  });

  it('日志按 at 过滤', async () => {
    const s = make();
    expect(await s.changes.read()).toEqual([]);
    await s.changes.append([{ kind: 'k', id: 'a', key: 'a', what: 'added', at: '2026-01-01' }, { kind: 'k', id: 'b', key: 'b', what: 'added', at: '2026-06-01' }]);
    expect((await s.changes.read('2026-03-01')).map((c) => c.id)).toEqual(['b']);
    expect((await s.changes.read()).length).toBe(2);
  });

  it('staging 指纹跟着内容变 —— commit 靠它认出 resolved 对的是哪一批', async () => {
    const s = make();
    expect(await s.stagingFingerprint('k')).toBeUndefined();
    await s.staging('k').write({ schema: 'resourcify/staging/1', kind: 'k', records: [] });
    const a = await s.stagingFingerprint('k');
    await s.staging('k').write({ schema: 'resourcify/staging/1', kind: 'k', records: [{ key: 'x', kind: 'k', title: 't', fingerprint: 'f' }] });
    expect(await s.stagingFingerprint('k')).not.toBe(a);
  });

  it('对账文件与裁定记录返回一个位置', async () => {
    const s = make();
    expect(await s.report('k', '# 报告', '2026-09-15T00:00:00.000Z')).toContain('k-2026-09-15');
    expect(await s.decision('facts', { by: 'x' }, '2026-09-15T00:00:00.000Z')).toContain('facts-2026-09-15');
  });
});
