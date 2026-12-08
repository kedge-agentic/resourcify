/**
 * 写入路径的复核缺陷：裁定、id 沿用、原子写入、写锁、变更记录、挂载范围。
 *
 * 每一条都先复现缺陷，再固定修复后的行为。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { MemoryStore } from '../src/store/memory.js';
import { FsStore } from '../src/store/fs.js';
import type { Store } from '../src/store/store.js';
import { createContext, type Context } from '../src/app/context.js';
import { commit, ingest, indexBuild, reconcileStaged, sourceAdd } from '../src/app/ingest.js';
import { applyAdjudication } from '../src/app/adjudicate.js';
import { openRegistry } from '../src/app/query.js';
import { kindsFlag, parse } from '../src/cli/args.js';

const KINDS = {
  source: { prefix: 'src', position: { segments: ['体系', '文号'] }, fingerprint: { fields: ['data.locator'] } },
  step: { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
};
const SRC: Entry = { id: 'src_ROOT', key: '规程/2024', kind: 'source', title: '规程', fingerprint: 'z', data: { locator: 'x', docNumber: 'RF-2024' } };
const rec = (n: string, text: string) => ({ segments: ['A', n], title: text, data: { text }, sources: [{ sourceId: SRC.id }] });

let clock = Date.parse('2026-09-15T10:00:00.000Z');
async function fresh(store: Store = new MemoryStore(KINDS)): Promise<Context> {
  await store.entries('source').write([SRC]);
  return createContext(store, { now: () => new Date((clock += 1000)) });
}
async function round(ctx: Context, recs: ReturnType<typeof rec>[]) {
  await ingest(ctx, { kind: 'step', file: { kind: 'step', records: recs }, extractorVersion: 'v1' });
  return reconcileStaged(ctx, { kind: 'step' });
}
const idAt = async (ctx: Context, key: string) => (await ctx.store.entries('step').read()).find((e) => e.key === key)?.id as string;

let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
const fsStore = () => {
  dir = mkdtempSync(join(tmpdir(), 'resourcify-review-'));
  writeFileSync(join(dir, 'kinds.json'), JSON.stringify(KINDS));
  return new FsStore(dir);
};

describe('缺陷 1 · keep 保留为现行条目', () => {
  it('keep 之后下一轮对账不再判为无法配对，提交后条目仍为现行', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    const kept = await idAt(ctx, 'A/02');
    expect((await round(ctx, [rec('01', 'a')])).unmatched).toBe(1);
    await applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', action: 'keep', reason: '误报，该步骤仍然有效' }] });
    const r = await round(ctx, [rec('01', 'a')]);
    expect(r.unmatched).toBe(0);
    await commit(ctx, 'step');
    const got = (await openRegistry(ctx)).get(kept);
    expect('entry' in got && got.companion.status).toBe('active');
  });
});

describe('缺陷 2 · 已注销的 id 不得沿用', () => {
  it('受阻轮次记下的 key → id 不会让已注销的 id 带着新内容复活', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    const retired = await idAt(ctx, 'A/02');
    await round(ctx, [rec('02', 'b')]); // 受阻：01 缺失
    await round(ctx, [rec('01', 'a')]); // 受阻：02 缺失
    await applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', action: 'retire', reason: '测试' }] });
    expect((await round(ctx, [rec('01', 'a'), rec('02', '全新内容')])).unmatched).toBe(0);
    // 只看对账结果：新内容是新增，必须得到新 id。（同一位置在注销后能否再次写入由 V01 另行判断。）
    const fresh02 = (await ctx.store.resolved('step').read())!.entries.filter((e) => e.key === 'A/02');
    expect(fresh02).toHaveLength(1);
    expect(fresh02[0].id).not.toBe(retired);
  });
});

describe('缺陷 3 · 位置冲突的裁定不落到正常条目上', () => {
  it('新批重复 key 的队列项不接受 retire，已提交的同 key 条目状态不变', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a')]);
    await commit(ctx, 'step');
    const live = await idAt(ctx, 'A/01');
    expect((await round(ctx, [rec('01', 'a'), rec('01', '重复')])).unmatched).toBe(1);
    await expect(applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/01', action: 'retire', reason: '测试' }] })).rejects.toThrow(/位置冲突/);
    expect((await ctx.store.marks.read()).status?.[live]).toBeUndefined();
  });
});

describe('缺陷 4 · 写入原子性', () => {
  it('整体替换中途失败时，旧分片完整保留', async () => {
    const store = fsStore();
    const old: Entry = { id: 'stp_OLD', key: 'A/01', kind: 'step', title: 'old', fingerprint: 'f' };
    await store.entries('step').write([old]);
    const bad = { id: 'stp_BAD', key: 'Z/99', kind: 'step', title: 'bad', fingerprint: 'f', data: { n: BigInt(1) } } as unknown as Entry;
    await expect(store.entries('step').write([{ ...old, title: 'new' }, bad])).rejects.toThrow();
    expect((await store.entries('step').read()).map((e) => e.title)).toEqual(['old']);
  });

  it('切换目录时中断（新目录未就位）仍然读到上一份完整内容', async () => {
    const store = fsStore();
    await store.entries('step').write([{ id: 'stp_OLD', key: 'A/01', kind: 'step', title: 'old', fingerprint: 'f' }]);
    // 模拟两次 rename 之间崩溃：现行目录已移走，新目录尚未就位。
    const { renameSync } = await import('node:fs');
    renameSync(join(dir, 'step', 'entries'), join(dir, 'step', 'entries.prev'));
    expect((await store.entries('step').read()).map((e) => e.id)).toEqual(['stp_OLD']);
    await store.entries('step').write([{ id: 'stp_NEW', key: 'A/02', kind: 'step', title: 'new', fingerprint: 'f' }]);
    expect((await store.entries('step').read()).map((e) => e.id)).toEqual(['stp_NEW']);
    expect(existsSync(join(dir, 'step', 'entries.prev'))).toBe(false);
  });

  it('commit 写入条目时失败，重新执行 commit 即恢复，变更记录不重复也不缺失', async () => {
    const mem = new MemoryStore(KINDS);
    let failOnce = true;
    const flaky: Store = Object.create(mem, {
      entries: {
        value: (kind: string) => {
          const doc = mem.entries(kind);
          return { ...doc, write: async (...args: Parameters<typeof doc.write>) => {
            if (kind === 'step' && failOnce) { failOnce = false; throw new Error('磁盘已满'); }
            return doc.write(...args);
          } };
        },
      },
    });
    const ctx = await fresh(flaky);
    failOnce = false;
    await round(ctx, [rec('01', 'a')]);
    failOnce = true;
    await expect(commit(ctx, 'step')).rejects.toThrow(/磁盘已满/);
    await commit(ctx, 'step');
    const changes = (await mem.changes.read()).filter((c) => c.kind === 'step');
    expect(changes.map((c) => [c.what, c.scope])).toEqual([['version', 'added']]);
    expect(await mem.entries('step').read()).toHaveLength(1);
  });

  it('条目与版本已写入、变更记录尚未追加时崩溃，重新执行 commit 补上记录，且只补一次', async () => {
    const mem = new MemoryStore(KINDS);
    let crash = false;
    const flaky: Store = Object.create(mem, {
      entries: {
        value: (kind: string) => {
          const doc = mem.entries(kind);
          return { ...doc, write: async (...args: Parameters<typeof doc.write>) => {
            const out = await doc.write(...args);
            if (kind === 'step' && crash) { crash = false; throw new Error('进程退出'); }
            return out;
          } };
        },
      },
    });
    const ctx = await fresh(flaky);
    await round(ctx, [rec('01', 'a')]);
    crash = true;
    await expect(commit(ctx, 'step')).rejects.toThrow(/进程退出/);
    expect((await mem.changes.read()).filter((c) => c.kind === 'step')).toEqual([]);
    await commit(ctx, 'step');
    await commit(ctx, 'step');
    const changes = (await mem.changes.read()).filter((c) => c.kind === 'step');
    expect(changes.map((c) => [c.what, c.scope])).toEqual([['version', 'added']]);
    expect(changes[0].version).toBe((await mem.entries('step').read())[0].version);
  });
});

describe('缺陷 5 · 写锁', () => {
  it('其他写入者持锁时，全部写入用例都拒绝执行', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a')]);
    const release = await ctx.store.lock('另一个写入者');
    try {
      await expect(ingest(ctx, { kind: 'step', file: { kind: 'step', records: [rec('01', 'a')] }, extractorVersion: 'v1' })).rejects.toThrow(/正被/);
      await expect(reconcileStaged(ctx, { kind: 'step' })).rejects.toThrow(/正被/);
      await expect(commit(ctx, 'step')).rejects.toThrow(/正被/);
      await expect(indexBuild(ctx, 'step')).rejects.toThrow(/正被/);
      await expect(applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [] })).rejects.toThrow(/正被/);
      await expect(sourceAdd(ctx, { kind: 'source', segments: ['规程', '2026'], locator: 'y', bytes: { hash: 'h', extent: 1 } })).rejects.toThrow(/正被/);
    } finally {
      await release();
    }
  });

  it('接管失效锁时另一个进程正在接管：不删除锁文件，要求重试', async () => {
    const store = fsStore();
    writeFileSync(join(dir, '_lock'), JSON.stringify({ owner: '已退出', token: 't0', at: '2020-01-01T00:00:00.000Z' }));
    writeFileSync(join(dir, '_lock.takeover'), JSON.stringify({ owner: '另一个接管者', token: 't1', at: new Date().toISOString() }));
    await expect(store.lock('我')).rejects.toThrow(/重试/);
    expect(JSON.parse(readFileSync(join(dir, '_lock'), 'utf8')).token).toBe('t0');
  });
});

describe('缺陷 11 · 状态变化进入变更记录', () => {
  it('reconcile --apply 的注销与 source add --supersedes 都写入 status 变更', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    const gone = await idAt(ctx, 'A/02');
    await round(ctx, [rec('01', 'a')]);
    await applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', action: 'retire', reason: '测试' }] });
    await sourceAdd(ctx, { kind: 'source', segments: ['规程', '2026'], locator: 'y', bytes: { hash: 'h2', extent: 1 }, docNumber: 'RF-2026', supersedes: ['RF-2024'] });
    const status = (await ctx.store.changes.read()).filter((c) => c.what === 'status').map((c) => c.id);
    expect(status).toContain(gone);
    expect(status).toContain(SRC.id);
  });
});

describe('缺陷 12 · 空的挂载范围报错', () => {
  it('openRegistry 拒绝空列表，不当作「全部」', async () => {
    const ctx = await fresh();
    await expect(openRegistry(ctx, { kinds: [] })).rejects.toThrow(/挂载范围为空/);
  });

  it('--kinds 给出但解析为空时报错', () => {
    expect(kindsFlag(parse(['serve']))).toBeUndefined();
    expect(kindsFlag(parse(['serve', '--kinds', 'a, b']))).toEqual(['a', 'b']);
    expect(() => kindsFlag(parse(['serve', '--kinds', ',']))).toThrow(/挂载范围为空/);
  });
});

describe('低 · source add 的索引不含被取代的旧版', () => {
  it('--supersedes 之后旧版不出现在索引中', async () => {
    const ctx = await fresh();
    await indexBuild(ctx, 'source');
    await sourceAdd(ctx, { kind: 'source', segments: ['规程', '2026'], locator: 'y', bytes: { hash: 'h2', extent: 1 }, docNumber: 'RF-2026', supersedes: ['RF-2024'] });
    const files = await ctx.store.index('source').files();
    const text = (await Promise.all(files.map((f) => ctx.store.index('source').file(f)))).join('\n');
    expect(text).not.toContain(SRC.id);
  });
});
