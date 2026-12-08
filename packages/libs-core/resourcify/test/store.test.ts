/**
 * 存储端口的契约测试：每个后端都必须通过同一份。
 *
 * 目前有文件系统与内存两个后端；对象存储或数据库接入时，加入下方的列表即为验收。
 * 另有写入时的两条规则（已注销条目留档、不进入索引），两条都是在运行真实数据时才暴露的问题。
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

  it('已注销的条目留档：id 永不复用，外部的引用仍然指向它', () => {
    const resolved = [e('rst_1', '退款/受理/1'), e('rst_2', '退款/受理/2')];
    expect(withRetired(resolved, committed, { rst_3: 'retired' }).map((x) => x.id)).toEqual(['rst_1', 'rst_2', 'rst_3']);
  });

  it('未经裁定的条目不保留：那属于无法配对的记录，应当已在写入之前被阻止', () => {
    expect(withRetired([e('rst_1', '退款/受理/1')], committed, {}).map((x) => x.id)).toEqual(['rst_1']);
  });

  it('重新出现的条目不重复', () => {
    expect(withRetired([e('rst_3', '退款/受理/3')], committed, { rst_3: 'retired' }).map((x) => x.id)).toEqual(['rst_3']);
  });
});

describe('indexable', () => {
  it('已注销的条目不进入索引：取得 id 后即停止的 Agent 会照用已废止的条目', () => {
    expect(indexable([e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2')], { rst_2: 'retired' }).map((x) => x.id)).toEqual(['rst_1']);
  });
  it('没有状态表时全部进入索引', () => {
    expect(indexable([e('rst_1', 'a/b/1')]).length).toBe(1);
  });
});

describe('shardOf', () => {
  it('路径的前几段就是 key 的前几段，因此可以用 ls 逐层下探', () => {
    expect(shardOf('小学_数学北师/数学三下/003/f1')).toBe('小学_数学北师/数学三下');
  });
  it('空段与文件系统保留字符替换为 _：分片只是桶，完整的 key 在列中，不依赖分片名解析段值', () => {
    expect(shardOf('/x/y')).toBe('_/x');
    expect(shardOf('a:b/c')).toBe('a_b/c');
  });
  it('段数不足时不越界', () => {
    expect(shardOf('只有一段')).toBe('只有一段');
  });
});

// ---------------------------------------------------------------- 契约：每个后端都必须通过

const tmp: string[] = [];
afterEach(() => tmp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const BACKENDS: Array<[string, () => Store]> = [
  [
    'FsStore',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'resourcify-store-'));
      tmp.push(root);
      const s = new FsStore(root);
      // kinds.json 归产出方。这里直接写入文件，与真实注册表同形。
      const { writeFileSync } = require('node:fs') as typeof import('node:fs');
      writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
      return s;
    },
  ],
  ['MemoryStore', () => new MemoryStore(KINDS)],
];

describe.each(BACKENDS)('Store 契约 · %s', (_name, make) => {
  it('kinds：声明归产出方，读取得到同一份', async () => {
    expect(await make().kinds()).toEqual(KINDS);
  });

  it('entries：先清空再写入，上一轮的分片不残留', async () => {
    const s = make();
    expect(await s.entries('k').write([e('rst_1', 'a/b/1'), e('rst_2', 'c/d/2')])).toBe(2);
    expect(await s.entries('k').write([e('rst_1', 'a/b/1')])).toBe(1);
    expect((await s.entries('k').read()).map((x) => x.id)).toEqual(['rst_1']);
    expect(await s.entries('nothing').read()).toEqual([]);
  });

  it('upsert：只重写受影响的分片，其余分片不动', async () => {
    const s = make();
    await s.entries('k').write([e('rst_1', 'a/b/1'), e('rst_2', 'c/d/2')]);
    const r = await s.entries('k').upsert(e('rst_3', 'a/b/3'));
    expect(r.created).toBe(true);
    expect((await s.entries('k').read()).map((x) => x.id).sort()).toEqual(['rst_1', 'rst_2', 'rst_3']);
  });

  it('upsert：同一个 key 再次写入是修订，不产生第二条', async () => {
    const s = make();
    await s.entries('k').upsert(e('rst_1', 'a/b/1'));
    const again = await s.entries('k').upsert({ ...e('rst_1', 'a/b/1'), title: '改过的标题' });
    expect(again.created).toBe(false);
    const all = await s.entries('k').read();
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('改过的标题');
  });

  it('upsert 与 write 并存：write 仍然先清空，upsert 的结果一并被清掉', async () => {
    const s = make();
    await s.entries('k').upsert(e('rst_1', 'a/b/1'));
    await s.entries('k').write([e('rst_2', 'c/d/2')]);
    expect((await s.entries('k').read()).map((x) => x.id)).toEqual(['rst_2']);
  });

  it('索引的 upsert 只重写该分片的 TSV', async () => {
    const s = make();
    await s.index('k').build([e('rst_1', 'a/b/1'), e('rst_9', 'z/z/9')]);
    const shard = await s.index('k').upsert(e('rst_2', 'a/b/2'), [e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2')]);
    expect(shard).toBe('a/b');
    expect(await s.index('k').file('a/b.tsv')).toContain('rst_2');
    expect(await s.index('k').file('z/z.tsv')).toContain('rst_9');
  });

  it('提案：未决提案整读整写，缺省为空', async () => {
    const s = make();
    expect(await s.proposals.read()).toEqual([]);
    const p = { schema: 'resourcify/proposal/1' as const, id: 'prop_1', status: 'open' as const, origin: { by: 'agent' as const, at: '2026-09-15T00:00:00.000Z' }, schemaImpact: 'fits' as const, items: [] };
    await s.proposals.write([p]);
    expect(await s.proposals.read()).toEqual([p]);
  });

  it('锁：同一时刻只允许一个写入者，释放之后可以再次取得', async () => {
    const s = make();
    const release = await s.lock('第一个');
    await expect(s.lock('第二个')).rejects.toThrow(/只允许一个写入者/);
    await release();
    await expect(s.lock('第二个')).resolves.toBeTypeOf('function');
  });

  /**
   * 进程崩溃会留下一把无人释放的锁。没有失效判定时，一次崩溃会让整份注册表永久无法写入，
   * 这比它要防的交错写入更糟。
   */
  it('锁：超过失效时长的锁可以接管，不会永久卡住', async () => {
    const s = make();
    await s.lock('崩溃的进程');
    await expect(s.lock('接管者', 0)).resolves.toBeTypeOf('function');
  });

  it('锁：重复释放无副作用', async () => {
    const s = make();
    const release = await s.lock('唯一一个');
    await release();
    await release();
    await expect(s.lock('下一个')).resolves.toBeTypeOf('function');
  });

  it('index：第一列 id、第二列 key；路径受到限制，范围外一律返回 null', async () => {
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

  it('文档缺失时返回回退值而不是抛出错误；写入后可读回，且读出的是副本', async () => {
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

  it('staging 指纹随内容变化：commit 依靠它识别 resolved 对应的是哪一批', async () => {
    const s = make();
    expect(await s.stagingFingerprint('k')).toBeUndefined();
    await s.staging('k').write({ schema: 'resourcify/staging/1', kind: 'k', records: [] });
    const a = await s.stagingFingerprint('k');
    await s.staging('k').write({ schema: 'resourcify/staging/1', kind: 'k', records: [{ key: 'x', kind: 'k', title: 't', fingerprint: 'f' }] });
    expect(await s.stagingFingerprint('k')).not.toBe(a);
  });

  it('扩展存储：按相对路径读写文档与日志，路径不得越出注册表', async () => {
    const s = make();
    const d = s.doc<{ n: number }>('ext/demo.json', () => ({ n: 0 }));
    expect(await d.read()).toEqual({ n: 0 });
    await d.write({ n: 2 });
    expect(await s.doc<{ n: number }>('ext/demo.json', () => ({ n: 0 })).read()).toEqual({ n: 2 });
    const l = s.log<{ at: string; v: string }>('ext/demo.jsonl');
    await l.append([{ at: '2026-01-01T00:00:00Z', v: 'a' }, { at: '2026-02-01T00:00:00Z', v: 'b' }]);
    expect((await l.read('2026-01-15')).map((x) => x.v)).toEqual(['b']);
    for (const bad of ['/etc/x.json', '../x.json', 'a/../../x.json', 'a//b.json', 'C:/x.json', 'a\\b.json', '']) {
      expect(() => s.doc(bad, () => 0), bad).toThrow(/相对路径/);
    }
  });

  it('扩展存储与专用成员读写同一份数据', async () => {
    const s = make();
    await s.kg.write({ facts: [], entities: [{ id: 'ent_1', name: 'x', aliases: [] }] } as never);
    const raw = await s.doc<{ entities: unknown[] }>('kg/store.json', () => ({ entities: [] }), { wrap: (v) => v, unwrap: (r: { entities: unknown[] }) => r }).read();
    expect(raw.entities).toHaveLength(1);
  });

  it('对账文件与裁定记录返回写入的位置', async () => {
    const s = make();
    expect(await s.report('k', '# 报告', '2026-09-15T00:00:00.000Z')).toContain('k-2026-09-15');
    expect(await s.decision('facts', { by: 'x' }, '2026-09-15T00:00:00.000Z')).toContain('facts-2026-09-15');
  });
});

/**
 * 锁的两条守则各自对应一次真实缺陷：取得不是原子的时，两个进程会同时以为自己独占；
 * 释放不核对持有者时，被接管的旧持有者退出会删掉新持有者的锁。
 */
describe.each(BACKENDS)('写入锁 · %s', (_name, make) => {
  it('接管之后，旧持有者的释放不得删掉新持有者的锁', async () => {
    const s = make();
    const stale = await s.lock('崩溃的进程');
    const taken = await s.lock('接管者', 0);
    await stale();
    // 旧持有者已经退出。此刻锁仍归接管者所有，第三个写入者不得进入。
    await expect(s.lock('第三个')).rejects.toThrow(/只允许一个写入者/);
    await taken();
    await expect(s.lock('第三个')).resolves.toBeTypeOf('function');
  });
});
