/**
 * 核心的范围：描述资源与维护版本。
 *
 * - 插件拥有的声明项（如事实库的 asserts、mentions）原样保存，核心不解释、不提示、不按含义校验。
 * - 手工注销之后重新导入：位置可以复用，但对账把它作为线索显式报告。
 * - 注销必须写明理由。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { planChanges, tierOf } from '../src/domain/migrate.js';
import type { Entry } from '../src/domain/entry.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext, type Context } from '../src/app/context.js';
import { commit, ingest, reconcileStaged } from '../src/app/ingest.js';
import { retire } from '../src/app/capture.js';
import { describe as describeRegistry } from '../src/app/describe.js';

const CLI = fileURLToPath(new URL('../dist/cli/main.js', import.meta.url));
const STEP: KindSpec = { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } };
const SOURCE: KindSpec = { prefix: 'src', position: { segments: ['体系', '文号'] }, fingerprint: { fields: ['data.locator'] } };

let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
const run = (args: string[]): { code: number; out: string } => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [CLI, ...args, '--registry', dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    const x = e as { status: number; stdout: string; stderr: string };
    return { code: x.status, out: `${x.stdout}${x.stderr}` };
  }
};

describe('插件拥有的声明项', () => {
  const withPlugin: KindSpec = { ...STEP, asserts: ['role-holder'], mentions: ['role-holder'], 'x-other': { any: 1 } };

  it('原样保存与返回，不按含义校验；不同的值算作另一份声明', () => {
    const k = new Kinds({ step: withPlugin });
    expect(k.spec('step')).toEqual(withPlugin);
    expect(() => new Kinds({ step: { ...STEP, asserts: 'not-an-array' } })).not.toThrow();
    expect(() => new Kinds({ step: withPlugin }).register('step', { ...STEP, asserts: ['other'] })).toThrow(/另一份声明/);
  });

  it('迁移分级：增删改插件拥有的项都是安全的，后果由插件说明', () => {
    const changes = planChanges(STEP, withPlugin);
    expect(changes.map((c) => c.field)).toEqual(['asserts', 'mentions', 'x-other']);
    expect(tierOf(changes)).toBe('safe');
    expect(changes[0].consequence).toMatch(/插件拥有的声明项/);
    expect(tierOf(planChanges(withPlugin, STEP))).toBe('safe');
    expect(tierOf(planChanges(STEP, { ...withPlugin, prefix: 'new' }))).toBe('forbidden');
  });

  it('自述与 source add 不解释、不提示它们', async () => {
    const ctx = await createContext(new MemoryStore({ step: withPlugin }));
    const d = await describeRegistry(ctx);
    expect(Object.keys(d.kinds[0])).not.toContain('asserts');

    dir = mkdtempSync(join(tmpdir(), 'resourcify-scope-'));
    writeFileSync(join(dir, 'kinds.json'), JSON.stringify({ source: { ...SOURCE, asserts: ['role-holder'] } }));
    writeFileSync(join(dir, 'a.txt'), '任免通知');
    const add = run(['source', 'add', '--kind', 'source', '--locator', join(dir, 'a.txt'), '--segment', '人事', '--segment', '1']);
    expect(add.code).toBe(0);
    expect(add.out).not.toMatch(/kg assert|external|设立/);
    const desc = run(['describe']);
    expect(desc.out).not.toMatch(/设立事实|参与反查/);
    expect(JSON.parse(readFileSync(join(dir, 'kinds.json'), 'utf8')).source.asserts).toEqual(['role-holder']);
  });
});

describe('手工注销之后重新导入：位置复用作为线索报告', () => {
  const SRC: Entry = { id: 'src_ROOT', key: '规程/2024', kind: 'source', title: '规程', fingerprint: 'z', data: { locator: 'x' } };
  const rec = (n: string, text: string) => ({ segments: ['A', n], title: text, data: { text }, sources: [{ sourceId: SRC.id }] });
  let clock = Date.parse('2026-09-15T10:00:00.000Z');
  async function fresh(): Promise<Context> {
    const store = new MemoryStore({ source: SOURCE, step: STEP });
    await store.entries('source').write([SRC]);
    return createContext(store, { now: () => new Date((clock += 1000)) });
  }
  const round = async (ctx: Context, recs: ReturnType<typeof rec>[]) => {
    await ingest(ctx, { kind: 'step', file: { kind: 'step', records: recs }, extractorVersion: 'v1' });
    return reconcileStaged(ctx, { kind: 'step' });
  };

  it('新增条目的 key 与已注销条目相同：列出旧 id 与注销理由，不阻塞、不沿用旧 id', async () => {
    const ctx = await fresh();
    expect((await round(ctx, [rec('01', 'a'), rec('02', 'b')])).reused).toEqual([]);
    await commit(ctx, 'step');
    const old = (await ctx.store.entries('step').read()).find((e) => e.key === 'A/02')!.id;
    await retire(ctx, { id: old, basis: '误登记' });

    const r = await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    expect(r.unmatched).toBe(0);
    expect(r.report).toBeUndefined();
    expect(r.reused).toHaveLength(1);
    expect(r.reused[0]).toMatchObject({ key: 'A/02', retired: old, reason: '误登记' });
    expect(r.reused[0].id).not.toBe(old);
    expect(r.notes).toBeDefined();
    await commit(ctx, 'step');
    expect((await ctx.store.entries('step').read()).filter((e) => e.key === 'A/02')).toHaveLength(2);
  });

  it('取代时报告继任者与关系的依据', async () => {
    const ctx = await fresh();
    await round(ctx, [rec('01', 'a'), rec('02', 'b')]);
    await commit(ctx, 'step');
    const [a, b] = ['A/01', 'A/02'].map((k) => ctx.store.entries('step').read().then((l) => l.find((e) => e.key === k)!.id));
    await retire(ctx, { id: await b, supersededBy: await a, basis: '并入第一步' });
    const r = await round(ctx, [rec('01', 'a'), rec('02', 'c')]);
    expect(r.reused).toEqual([expect.objectContaining({ key: 'A/02', retired: await b, reason: '并入第一步', supersededBy: await a })]);
  });
});

describe('注销必须写明理由', () => {
  it('用例：没有理由时报错，不写入', async () => {
    const store = new MemoryStore({ step: STEP });
    await store.entries('step').write([{ id: 'stp_1', key: 'A/01', kind: 'step', title: 'a', fingerprint: 'f' }]);
    const ctx = await createContext(store);
    await expect(retire(ctx, { id: 'stp_1', basis: '  ' })).rejects.toThrow(/--basis/);
    expect((await store.marks.read()).status?.stp_1).toBeUndefined();
  });

  it('命令行：缺少 --basis 时退出码 1 并提示写明依据', () => {
    dir = mkdtempSync(join(tmpdir(), 'resourcify-scope-'));
    writeFileSync(join(dir, 'kinds.json'), JSON.stringify({ source: SOURCE }));
    writeFileSync(join(dir, 'a.txt'), '材料');
    const id = run(['source', 'add', '--kind', 'source', '--locator', join(dir, 'a.txt'), '--segment', '人事', '--segment', '1']).out.split('\t')[0];
    const r = run(['retire', id]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/--basis/);
    expect(run(['retire', id, '--basis', '误登记']).code).toBe(0);
  });
});
