/**
 * 版本历史：对象 id 永久不变，条目记录的每一次变化留下一个不可变的版本。
 * 两个存储实现都必须通过这一组契约。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { canonical, isVersionId, planVersions } from '../src/domain/version.js';
import { FsStore } from '../src/store/fs.js';
import { MemoryStore } from '../src/store/memory.js';
import type { Store } from '../src/store/store.js';

const KINDS = { 'reg-step': { prefix: 'rst', position: { segments: ['流程', '阶段', '步'] } } };
const e = (id: string, key: string, over: Partial<Entry> = {}): Entry => ({ id, key, kind: 'reg-step', title: key, fingerprint: 'f', ...over });

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});
const fsRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'resourcify-version-'));
  tmp.push(root);
  writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
  return root;
};
const BACKENDS: Array<[string, () => Store]> = [
  ['FsStore', () => new FsStore(fsRoot())],
  ['MemoryStore', () => new MemoryStore(KINDS)],
];

describe('canonical', () => {
  it('字段顺序不影响结果；undefined 字段视为不存在', () => {
    expect(canonical({ b: 1, a: [{ y: 2, x: 1 }] })).toBe(canonical({ a: [{ x: 1, y: 2 }], b: 1, c: undefined }));
  });
});

describe('planVersions', () => {
  it('调用方传入的 version 不被采信：版本 id 由历史决定', () => {
    const plan = planVersions(new Map(), [], [e('rst_1', 'a/b/1', { version: 'ver_FORGED' })], { at: '2026-01-01T00:00:00Z' });
    expect(plan.entries[0].version).not.toBe('ver_FORGED');
    expect(plan.records[0].entry).not.toHaveProperty('version');
  });
});

describe.each(BACKENDS)('版本历史 · %s', (_name, make) => {
  it('首次写入得到第一版；原样再写沿用原版本，不追加历史', async () => {
    const s = make();
    const first = await s.entries('reg-step').write([e('rst_1', 'a/b/1')]);
    expect(first.versions.map((v) => [v.id, v.scope])).toEqual([['rst_1', 'added']]);
    const v1 = first.versions[0].version;
    expect(isVersionId(v1)).toBe(true);
    const again = await s.entries('reg-step').write([e('rst_1', 'a/b/1')]);
    expect(again.versions).toEqual([]);
    expect((await s.entries('reg-step').read())[0].version).toBe(v1);
    expect(await s.entries('reg-step').history('rst_1')).toHaveLength(1);
  });

  it('指纹变化是 content；指纹不变而标题、出处变化是 metadata，两者都产生新版本', async () => {
    const s = make();
    const doc = s.entries('reg-step');
    await doc.write([e('rst_1', 'a/b/1')]);
    const meta = await doc.write([e('rst_1', 'a/b/1', { title: '改标题', sources: [{ sourceId: 'src_2' }] })]);
    expect(meta.versions.map((v) => v.scope)).toEqual(['metadata']);
    const content = await doc.write([e('rst_1', 'a/b/1', { title: '改标题', sources: [{ sourceId: 'src_2' }], fingerprint: 'g' })]);
    expect(content.versions.map((v) => v.scope)).toEqual(['content']);
    const h = await doc.history('rst_1');
    expect(h.map((r) => r.scope)).toEqual(['added', 'metadata', 'content']);
    expect(h[1].previous).toBe(h[0].version);
    expect(h[2].previous).toBe(h[1].version);
  });

  it('回退到更早的内容也是一次变化：得到新版本 id，不复用旧的', async () => {
    const s = make();
    const doc = s.entries('reg-step');
    const [v1] = (await doc.write([e('rst_1', 'a/b/1')])).versions;
    await doc.write([e('rst_1', 'a/b/1', { fingerprint: 'g' })]);
    const [v3] = (await doc.write([e('rst_1', 'a/b/1')])).versions;
    expect(v3.version).not.toBe(v1.version);
    expect(v3.entry).toEqual(v1.entry);
    expect(new Set((await doc.history('rst_1')).map((r) => r.version)).size).toBe(3);
  });

  it('改 key 不改 id：同一个对象的新版本', async () => {
    const s = make();
    const doc = s.entries('reg-step');
    await doc.write([e('rst_1', 'a/b/1')]);
    const moved = await doc.write([e('rst_1', 'a/b/9', { title: 'a/b/1' })]);
    expect(moved.versions.map((v) => [v.id, v.key, v.scope])).toEqual([['rst_1', 'a/b/9', 'metadata']]);
  });

  it('旧版本的完整记录可以取回，不受之后写入影响', async () => {
    const s = make();
    const doc = s.entries('reg-step');
    const [v1] = (await doc.write([e('rst_1', 'a/b/1', { data: { text: '原文' } })])).versions;
    await doc.write([e('rst_1', 'a/b/1', { data: { text: '改后' }, fingerprint: 'g' })]);
    const old = (await doc.history('rst_1')).find((r) => r.version === v1.version);
    expect(old?.entry.data).toEqual({ text: '原文' });
  });

  it('upsert 同样记版本，并返回现行版本 id', async () => {
    const s = make();
    const doc = s.entries('reg-step');
    const a = await doc.upsert(e('rst_1', 'a/b/1'));
    expect(a.recorded?.scope).toBe('added');
    const same = await doc.upsert(e('rst_1', 'a/b/1'));
    expect(same.recorded).toBeUndefined();
    expect(same.version).toBe(a.version);
    const b = await doc.upsert(e('rst_1', 'a/b/1', { title: '改' }));
    expect(b.recorded?.previous).toBe(a.version);
  });

  it('写入带上 batch 时，历史中的版本记录它', async () => {
    const s = make();
    const { versions } = await s.entries('reg-step').write([e('rst_1', 'a/b/1')], { batch: 'B1', at: '2026-03-01T00:00:00.000Z' });
    expect(versions[0]).toMatchObject({ batch: 'B1', at: '2026-03-01T00:00:00.000Z' });
  });
});

describe('旧注册表：历史出现之前写入的条目', () => {
  it('首次写入时补记现有条目，补记的一版不算变化', async () => {
    const root = fsRoot();
    const dir = join(root, 'reg-step', 'entries');
    const s = new FsStore(root);
    // 模拟旧版本写出的条目文件：没有 version，也没有 history.jsonl。
    await s.entries('reg-step').write([e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2')]);
    rmSync(join(root, 'reg-step', 'history.jsonl'));
    const { readdirSync } = await import('node:fs');
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.json')).map((n) => join(dir, n))) {
      const file = JSON.parse(readFileSync(f, 'utf8')) as { entries: Entry[] };
      writeFileSync(f, JSON.stringify({ ...file, entries: file.entries.map(({ version: _v, ...rest }) => rest) }));
    }
    expect((await s.entries('reg-step').read()).every((x) => x.version === undefined)).toBe(true);

    const { versions } = await s.entries('reg-step').write([e('rst_1', 'a/b/1'), e('rst_2', 'a/b/2', { fingerprint: 'g' })]);
    expect(versions.map((v) => [v.id, v.scope])).toEqual([['rst_2', 'content']]);
    const h = await s.entries('reg-step').history();
    expect(h.filter((r) => r.backfill).map((r) => r.id).sort()).toEqual(['rst_1', 'rst_2']);
    expect((await s.entries('reg-step').read()).every((x) => isVersionId(x.version ?? ''))).toBe(true);
  });
});
