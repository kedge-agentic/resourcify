/**
 * 第二轮复核的缺陷：失败后重试的恢复、并发读取、注销路径的一致性、变更记录的残行、写锁、keep 的范围。
 *
 * 每一条都先复现缺陷，再固定修复后的行为。
 */
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { FsStore } from '../src/store/fs.js';
import { MemoryStore } from '../src/store/memory.js';
import type { Entry } from '../src/domain/entry.js';
import { templateKinds } from '../src/domain/template.js';
import { createContext, type Context } from '../src/app/context.js';
import { commit, indexBuild, ingest, reconcileStaged, sourceAdd } from '../src/app/ingest.js';
import { applyAdjudication } from '../src/app/adjudicate.js';
import { capture, retire } from '../src/app/capture.js';
import { decideProposal, propose } from '../src/app/proposal.js';

const KINDS = {
  source: { prefix: 'src', position: { segments: ['体系', '文号'] }, fingerprint: { fields: ['data.locator'] } },
  step: { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
};

let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
const fsStore = () => {
  dir = mkdtempSync(join(tmpdir(), 'resourcify-second-'));
  writeFileSync(join(dir, 'kinds.json'), JSON.stringify(KINDS));
  return new FsStore(dir);
};
const change = (id: string) => ({ kind: 'step', id, key: `A/${id}`, what: 'added' as const, at: '2026-09-15T10:00:00.000Z' });

describe('变更记录的最后一行不完整', () => {
  it('只忽略末尾不完整的一行，下一次追加前把它截掉', async () => {
    const s = fsStore();
    await s.changes.append([change('a')]);
    const log = join(dir, '_changes', 'log.jsonl');
    appendFileSync(log, '{"kind":"step","id":"b","ke'); // 追加途中崩溃
    expect((await s.changes.read()).map((c) => c.id)).toEqual(['a']);
    await s.changes.append([change('c')]);
    expect((await s.changes.read()).map((c) => c.id)).toEqual(['a', 'c']);
    expect(readFileSync(log, 'utf8').endsWith('\n')).toBe(true);
  });

  it('中间一行损坏仍然报错', async () => {
    const s = fsStore();
    await s.changes.append([change('a')]);
    appendFileSync(join(dir, '_changes', 'log.jsonl'), `{"broken\n${JSON.stringify(change('b'))}\n`);
    await expect(s.changes.read()).rejects.toThrow();
  });
});

describe('写锁', () => {
  it('锁文件为空或不完整时视为被持有，不抛 JSON 解析错误', async () => {
    const s = fsStore();
    writeFileSync(join(dir, '_lock'), '');
    await expect(s.lock('第二个')).rejects.toThrow(/正被/);
    writeFileSync(join(dir, '_lock'), '{"owner":"甲","tok');
    await expect(s.lock('第二个')).rejects.toThrow(/正被/);
  });

  it('取得锁时锁文件已含完整内容，释放与接管后不留临时文件', async () => {
    const s = fsStore();
    const release = await s.lock('甲');
    expect(JSON.parse(readFileSync(join(dir, '_lock'), 'utf8')).owner).toBe('甲');
    await release();
    await s.lock('乙');
    await expect(s.lock('丙', 0)).resolves.toBeTypeOf('function');
    expect(readdirSync(dir).filter((n) => n.startsWith('_lock'))).toEqual(['_lock']);
  });

  it('释放时锁已属于另一个写入者，不删除它', async () => {
    const s = fsStore();
    const release = await s.lock('甲');
    const other = JSON.stringify({ owner: '乙', token: '乙#1#x', at: new Date().toISOString() });
    writeFileSync(join(dir, '_lock'), other);
    await release();
    expect(readFileSync(join(dir, '_lock'), 'utf8')).toBe(other);
    expect(readdirSync(dir).filter((n) => n.startsWith('_lock'))).toEqual(['_lock']);
  });
});

describe('目录切换时的并发读取', () => {
  // 写入方用构建产物在另一个线程中反复整体替换目录；读取方用源码中的读取路径。
  // 读取不得抛出 ENOENT，也不得读到两个版本混在一起的内容。
  it('整体替换与读取并发时，读者始终读到一份完整的条目与索引', async () => {
    const s = fsStore();
    const N = 40;
    const make = (v: string) =>
      Array.from({ length: N }, (_, i) => ({ id: `stp_${i}`, key: `A/${String(i).padStart(2, '0')}`, kind: 'step', title: v, fingerprint: v, data: { text: v } }));
    await s.entries('step').write(make('v0'));
    await s.index('step').build(make('v0'));
    const dist = pathToFileURL(join(__dirname, '..', 'dist', 'store', 'fs.js')).href;
    const worker = new Worker(
      `const { workerData, parentPort } = require('node:worker_threads');
       import(workerData.dist).then(async ({ FsStore }) => {
         const s = new FsStore(workerData.dir);
         const end = Date.now() + workerData.ms;
         let n = 0;
         while (Date.now() < end) {
           const v = 'v' + (++n);
           const list = Array.from({ length: workerData.N }, (_, i) => ({ id: 'stp_' + i, key: 'A/' + String(i).padStart(2, '0'), kind: 'step', title: v, fingerprint: v, data: { text: v } }));
           await s.entries('step').write(list);
           await s.index('step').build(list);
         }
         parentPort.postMessage(n);
       });`,
      { eval: true, workerData: { dist, dir, N, ms: 1500 } },
    );
    const done = new Promise<number>((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    });
    let finished = false;
    void done.then(() => (finished = true), () => (finished = true));
    const errors: string[] = [];
    let reads = 0;
    while (!finished) {
      try {
        const entries = await s.entries('step').read();
        if (entries.length !== N) errors.push(`条目数 ${entries.length}`);
        if (new Set(entries.map((e) => e.fingerprint)).size !== 1) errors.push('条目混有两个版本');
        const files = await s.index('step').files();
        if (files.length !== N) errors.push(`索引文件数 ${files.length}`);
        if ((await s.index('step').file('A/07.tsv')) === null) errors.push('索引文件读不到');
      } catch (e) {
        errors.push((e as Error).message);
      }
      reads++;
      await new Promise((r) => setImmediate(r));
    }
    const writes = await done;
    expect(writes).toBeGreaterThan(5);
    expect(reads).toBeGreaterThan(5);
    expect([...new Set(errors)]).toEqual([]);
  }, 10_000);
});

// ---------------------------------------------------------------- 写入用例

const SRC: Entry = { id: 'src_ROOT', key: '规程/2024', kind: 'source', title: '规程', fingerprint: 'z', data: { locator: 'x', docNumber: 'RF-2024' } };
const rec = (n: string, text: string) => ({ segments: ['A', n], title: text, data: { text }, sources: [{ sourceId: SRC.id }] });
let clock = Date.parse('2026-09-15T10:00:00.000Z');
const now = () => new Date((clock += 1000));
async function fresh(): Promise<Context> {
  const store = new MemoryStore(KINDS);
  await store.entries('source').write([SRC]);
  return createContext(store, { now });
}
async function round(ctx: Context, recs: ReturnType<typeof rec>[]) {
  await ingest(ctx, { kind: 'step', file: { kind: 'step', records: recs }, extractorVersion: 'v1' });
  return reconcileStaged(ctx, { kind: 'step' });
}
const idAt = async (ctx: Context, kind: string, key: string) => (await ctx.store.entries(kind).read()).find((e) => e.key === key)?.id as string;
const indexText = async (ctx: Context, kind: string) => {
  const files = await ctx.store.index(kind).files();
  return (await Promise.all(files.map((f) => ctx.store.index(kind).file(f)))).join('\n');
};
const statusChanges = async (ctx: Context) => (await ctx.store.changes.read()).filter((c) => c.what === 'status').map((c) => c.id);

describe('source add 中途失败后重试', () => {
  it('同一输入重试时补齐取代关系、注销状态、变更记录与索引', async () => {
    const ctx = await fresh();
    await indexBuild(ctx, 'source');
    const input = { kind: 'source', segments: ['规程', '2026'], locator: 'y', bytes: { hash: 'h2', extent: 1 }, docNumber: 'RF-2026', supersedes: ['RF-2024'] };
    const write = ctx.store.relations.write.bind(ctx.store.relations);
    ctx.store.relations.write = async () => {
      throw new Error('写入关系时崩溃');
    };
    await expect(sourceAdd(ctx, input)).rejects.toThrow(/崩溃/);
    ctx.store.relations.write = write;

    const r = await sourceAdd(ctx, input);
    const added = await idAt(ctx, 'source', '规程/2026');
    expect(r.status).toBe('existing');
    expect(await ctx.store.relations.read()).toEqual([expect.objectContaining({ from: SRC.id, type: 'supersededBy', to: added })]);
    expect((await ctx.store.marks.read()).status?.[SRC.id]).toBe('retired');
    expect(await statusChanges(ctx)).toEqual([SRC.id]);
    expect((await ctx.store.changes.read()).filter((c) => c.what === 'source-added').map((c) => c.id)).toEqual([added]);
    expect(await indexText(ctx, 'source')).not.toContain(SRC.id);

    // 再重试一次：已经完整，不再追加任何记录。
    const before = (await ctx.store.changes.read()).length;
    await sourceAdd(ctx, input);
    expect((await ctx.store.changes.read()).length).toBe(before);
    expect(await ctx.store.relations.read()).toHaveLength(1);
  });
});

describe('四条注销路径的变更记录与索引一致', () => {
  const NOTE_KINDS = templateKinds('note');
  const noteCtx = () => createContext(new MemoryStore(NOTE_KINDS), { now });
  const note = (text: string, at: string, segments = ['人事', '变更']) => ({
    kind: 'note', sourceKind: 'source', segments, sourceSegments: ['人事', '变更', at],
    title: text.slice(0, 10), text, locator: `/tmp/${at}.md`, bytes: { hash: `sha-${text}-${at}`, extent: text.length },
  });

  it('对账裁定注销：写入 status 变更，索引不再列出', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    await indexBuild(ctx, 'step');
    const gone = await idAt(ctx, 'step', 'A/02');
    await round(ctx, [rec('01', 'a')]);
    await applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', action: 'retire' }] });
    expect(await statusChanges(ctx)).toContain(gone);
    expect(await indexText(ctx, 'step')).not.toContain(gone);
  });

  it('retire：写入 status 变更，索引不再列出', async () => {
    const ctx = await noteCtx();
    const a = await capture(ctx, note('甲', 't1'));
    await retire(ctx, { id: a.entry.id });
    expect(await statusChanges(ctx)).toEqual([a.entry.id]);
    expect(await indexText(ctx, 'note')).not.toContain(a.entry.id);
  });

  it('提案的 supersede：写入 status 变更，索引不再列出', async () => {
    const ctx = await noteCtx();
    const a = await capture(ctx, note('甲', 't1'));
    const b = await capture(ctx, note('乙', 't2', ['人事', '调动']));
    const created = await propose(ctx, { by: 'human', items: [{ mode: 'supersede', payload: { from: a.entry.id, to: b.entry.id } }] });
    await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect((await ctx.store.marks.read()).status?.[a.entry.id]).toBe('retired');
    expect(await statusChanges(ctx)).toEqual([a.entry.id]);
    expect(await indexText(ctx, 'note')).not.toContain(a.entry.id);
  });

  it('捕获改写：此前的原件写入 status 变更，原件索引不再列出', async () => {
    const ctx = await noteCtx();
    const first = await capture(ctx, note('甲', 't1'));
    const second = await capture(ctx, note('甲改', 't2'));
    expect(second.supersededSource).toBe(first.source.id);
    expect(await statusChanges(ctx)).toEqual([first.source.id]);
    expect(await indexText(ctx, 'source')).not.toContain(first.source.id);
  });

  it('捕获改写：原件仍被另一条条目引用时不取代它，不会出现第二个替代者', async () => {
    const ctx = await noteCtx();
    const x = await capture(ctx, note('同一句', 't1'));
    const y = await capture(ctx, note('同一句', 't1', ['人事', '调动']));
    expect(y.source.id).toBe(x.source.id); // 两条条目引用同一条原件
    const x2 = await capture(ctx, note('甲改', 't2'));
    expect(x2.supersededSource).toBeUndefined();
    expect((await ctx.store.marks.read()).status?.[x.source.id]).toBeUndefined();
    const y2 = await capture(ctx, note('乙改', 't3', ['人事', '调动']));
    expect(y2.supersededSource).toBe(x.source.id);
    const successors = (await ctx.store.relations.read()).filter((r) => r.from === x.source.id && r.type === 'supersededBy');
    expect(successors.map((r) => r.to)).toEqual([y2.source.id]);
  });
});

describe('keep 只对裁定时的那一次缺失有效', () => {
  it('换了一批 staging 之后同一条再次缺失，重新进入待裁定队列', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    expect((await round(ctx, [rec('01', 'a')])).unmatched).toBe(1);
    await applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', action: 'keep', reason: '误报' }] });
    expect((await round(ctx, [rec('01', 'a')])).unmatched).toBe(0); // 同一批：keep 生效
    await commit(ctx, 'step');
    const r = await round(ctx, [rec('01', 'a'), rec('03', 'c')]); // 下一批：A/02 再次缺失
    expect(r.unmatched).toBe(1);
    expect((await ctx.store.pending('step').read())?.items.map((i) => i.key)).toEqual(['A/02']);
  });

  it('旧批位置冲突：只 keep 一条而不注销其余各条时报错', async () => {
    const ctx = await fresh();
    const dup = (id: string, text: string): Entry => ({ id, key: 'A/02', kind: 'step', title: text, fingerprint: text, data: { text }, sources: [{ sourceId: SRC.id }] });
    await ctx.store.entries('step').write([dup('stp_X', 'x'), dup('stp_Y', 'y')]);
    expect((await round(ctx, [rec('01', 'a')])).unmatched).toBe(1);
    await expect(
      applyAdjudication(ctx, { kind: 'step', by: 'owner', decisions: [{ key: 'A/02', id: 'stp_X', action: 'keep', reason: '这一条有效' }] }),
    ).rejects.toThrow(/注销/);
  });

  it('旧批位置冲突：注销其余各条并 keep 一条之后，同一批对账通过', async () => {
    const ctx = await fresh();
    const dup = (id: string, text: string): Entry => ({ id, key: 'A/02', kind: 'step', title: text, fingerprint: text, data: { text }, sources: [{ sourceId: SRC.id }] });
    await ctx.store.entries('step').write([dup('stp_X', 'x'), dup('stp_Y', 'y')]);
    await round(ctx, [rec('01', 'a')]);
    await applyAdjudication(ctx, {
      kind: 'step',
      by: 'owner',
      decisions: [
        { key: 'A/02', id: 'stp_X', action: 'keep', reason: '这一条有效' },
        { key: 'A/02', id: 'stp_Y', action: 'retire' },
      ],
    });
    expect((await round(ctx, [rec('01', 'a')])).unmatched).toBe(0);
  });
});
