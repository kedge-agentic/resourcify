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
