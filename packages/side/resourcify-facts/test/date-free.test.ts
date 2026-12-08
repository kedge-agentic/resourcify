/**
 * 读取默认与日期无关，与核心同一原则。
 *
 * 不给日期时，同一份记录在不同的日子读取必须得到同一个结果：现行事实按登记状态确定，
 * 取代关系登记即成立，生效期只作描述。这里把系统时钟与 `ctx.now()` 换到不同的日子，比较结果。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContext, FsStore, MemoryStore, openRegistry, parse, writeJson, type Context, type Entry, type KindSpec } from '@kedge-agentic/resourcify';
import { cmdKg } from '../src/cli.js';
import { applyFactDecisions, assertFactFor, factQueue, sweep } from '../src/facts.js';
import { assertFact, currentValue, emptyKg } from '../src/model.js';
import { factAudit, openFacts } from '../src/view.js';
import { kgDoc } from '../src/store.js';

const KINDS: Record<string, KindSpec> = {
  notice: { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] },
  'sop-step': { prefix: 'sop', position: { segments: ['流程', '步'] }, mentions: ['role-holder'] },
};
const NOTICES: Entry[] = [
  { id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '2024 年任职通知', fingerprint: 'f' },
  { id: 'ntc_2', key: '体系/2号', kind: 'notice', title: '2027 年任职通知', fingerprint: 'f' },
];
const STEP: Entry = { id: 'sop_1', key: '退款/02', kind: 'sop-step', title: '复核', data: { text: '报财务复核（复核人：李明）。' }, fingerprint: 'f' };
const ROLE = { kind: 'notice', subject: '财务复核岗', attribute: 'role-holder' };

/** 登记李明，再预先登记 2027 年才生效的继任者王芳。 */
async function seeded(ctx: Context): Promise<Context> {
  await ctx.store.entries('notice').write(NOTICES);
  await ctx.store.entries('sop-step').write([STEP]);
  await assertFactFor(ctx, { ...ROLE, value: '李明', from: '2024-03-01', evidence: 'ntc_1' });
  await assertFactFor(ctx, { ...ROLE, value: '王芳', from: '2027-01-01', evidence: 'ntc_2' });
  return ctx;
}

/** 系统时钟与 `ctx.now()` 都指向 `today`。 */
async function at(today: string): Promise<Context> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${today}T08:00:00Z`));
  return createContext(new MemoryStore(KINDS), { now: () => new Date(`${today}T08:00:00Z`) });
}

afterEach(() => vi.useRealTimers());

describe('不给日期时与日期无关', () => {
  it('预先登记的继任事实：取代关系登记即成立，旧事实注销', async () => {
    const ctx = await seeded(await at('2026-12-08'));
    const facts = (await kgDoc(ctx.store).read()).facts;
    expect(facts.map((f) => [f.value, f.status])).toEqual([['李明', 'retired'], ['王芳', 'active']]);
    expect((await openFacts(ctx, await openRegistry(ctx)).currentValue('财务复核岗', 'role-holder'))?.value).toBe('王芳');
    // 给出日期时只指生效时间，按有效期取舍。
    expect(currentValue({ facts, entities: [] }, '财务复核岗', 'role-holder', '2026-12-08')?.value).toBe('李明');
    expect(currentValue({ facts, entities: [] }, '财务复核岗', 'role-holder', '2027-01-01')?.value).toBe('王芳');
  });

  it('换到不同的日子，currentValue、sweep 与 audit 的结果相同', async () => {
    const run = async (today: string) => {
      const ctx = await seeded(await at(today));
      const reg = await openRegistry(ctx);
      const value = await openFacts(ctx, reg).currentValue('财务复核岗', 'role-holder');
      const swept = await sweep(ctx, '财务复核岗', 'role-holder');
      const audit = await factAudit(ctx, reg);
      const queue = await factQueue(ctx);
      return { value: value?.value, from: value?.from, swept: swept.hits.map((h) => h.entry.id), texts: queue.map((q) => q.n), audit };
    };
    const before = await run('2026-06-01');
    const after = await run('2031-01-01');
    // 事实 id 随时钟生成，比较时去掉。
    const strip = (r: Awaited<ReturnType<typeof run>>) => JSON.parse(JSON.stringify(r).replace(/fact_\w+/g, 'fact_x'));
    expect(strip(after)).toEqual(strip(before));
    expect(before.value).toBe('王芳');
    expect(before.audit).toEqual({ asOf: null, expiredFacts: [], unresolved: [], factNominations: 1 });
  });

  it('警示文字陈述依据与生效期，不写会过时的「现行为」', async () => {
    const ctx = await seeded(await at('2026-12-08'));
    const r = await sweep(ctx, '财务复核岗', 'role-holder');
    const [item] = await factQueue(ctx);
    expect(item.n).toMatchObject({ type: 'advisory', id: 'sop_1', from: '2027-01-01', fact: r.fact.id });
    const text = item.n.type === 'advisory' ? item.n.text : '';
    expect(text).toBe(`本条提及的「李明」已登记由 王芳 继任（财务复核岗；事实 ${r.fact.id}，自 2027-01-01 生效，证据 ntc_2）`);
    expect(text).not.toMatch(/现行/);
  });

  it('已有相同警示的条目不再提名：队列中的与已裁定的都算', async () => {
    const ctx = await seeded(await at('2026-12-08'));
    expect((await sweep(ctx, '财务复核岗', 'role-holder')).skipped).toEqual([]);
    const again = await sweep(ctx, '财务复核岗', 'role-holder');
    expect(again.skipped).toEqual(['sop_1']);
    expect(await factQueue(ctx)).toHaveLength(1);
    await applyFactDecisions(ctx, { by: '事实负责人', accept: [1] });
    expect((await sweep(ctx, '财务复核岗', 'role-holder')).skipped).toEqual(['sop_1']);
    expect(await factQueue(ctx)).toHaveLength(0);
    expect((await ctx.store.marks.read()).advisory).toHaveLength(1);
  });
});

describe('审计', () => {
  it('不给日期时只报与日期无关的问题：多条未被取代的事实', async () => {
    const ctx = await at('2026-12-08');
    await ctx.store.entries('notice').write(NOTICES);
    const base = { subject: '财务复核岗', attribute: 'role-holder', evidence: 'ntc_1', provenance: 'printed' as const, status: 'active' as const };
    await kgDoc(ctx.store).write({ entities: [], facts: [{ ...base, id: 'f1', value: 'A', from: '2024-01-01', to: '2025-01-01' }, { ...base, id: 'f2', value: 'B', from: '2026-01-01', to: null }] });
    const reg = await openRegistry(ctx);
    expect(await factAudit(ctx, reg)).toMatchObject({ asOf: null, expiredFacts: [], unresolved: [{ subject: '财务复核岗', attribute: 'role-holder', facts: ['f1', 'f2'] }] });
    // 不给日期时现行值无法确定：以明确的类型报告，不按生效日期选出一条。
    await expect(openFacts(ctx, reg).currentValue('财务复核岗', 'role-holder')).rejects.toThrow(/未被取代/);
    // 给出日期时才按那一天检查有效期已过的事实。
    expect((await factAudit(ctx, reg, { asOf: '2026-12-08' })).expiredFacts.map((f) => f.id)).toEqual(['f1']);
    await expect(factAudit(ctx, reg, { asOf: '十二月' })).rejects.toThrow(/日期/);
  });
});

describe('登记状态与呈现一致', () => {
  it('历史补录登记时即被时间线上更晚的事实取代；至多一条为现行', () => {
    const kg = emptyKg();
    const now = assertFact(kg, { subject: 's', attribute: 'a', value: 'NEW', from: '2026-01-01', to: null, evidence: 'e', provenance: 'printed' }).fact;
    const old = assertFact(kg, { subject: 's', attribute: 'a', value: 'OLD', from: '2020-01-01', to: '2021-01-01', evidence: 'e', provenance: 'printed' });
    expect(old.retired).toEqual([]);
    expect(old.fact).toMatchObject({ status: 'retired', supersededBy: now.id });
    expect(now.status).toBe('active');
    expect(currentValue(kg, 's', 'a')?.id).toBe(now.id);
  });

  it('有效期已结束的旧事实也被新事实取代，不留下两条现行', () => {
    const kg = emptyKg();
    const first = assertFact(kg, { subject: 's', attribute: 'a', value: 'A', from: '2020-01-01', to: '2021-01-01', evidence: 'e', provenance: 'printed' }).fact;
    const second = assertFact(kg, { subject: 's', attribute: 'a', value: 'B', from: '2022-01-01', to: null, evidence: 'e', provenance: 'printed' });
    expect(second.retired.map((f) => f.id)).toEqual([first.id]);
    expect(first).toMatchObject({ status: 'retired', supersededBy: second.fact.id, to: '2021-01-01' });
  });

  it('kg facts 不给日期时的 ● 与 status 一致，且与系统时钟无关', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rsfy-facts-date-free-'));
    try {
      writeJson(join(root, 'kinds.json'), KINDS);
      await seeded(await createContext(new FsStore(root)));
      const print = async (today: string, argv: string[]) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(`${today}T08:00:00Z`));
        const lines: string[] = [];
        const spy = vi.spyOn(console, 'log').mockImplementation((s: string) => void lines.push(s));
        try {
          await cmdKg(root, parse(['kg', 'facts', '--subject', '财务复核岗', ...argv]));
        } finally {
          spy.mockRestore();
          vi.useRealTimers();
        }
        return lines.map((l) => `${l[0]} ${/= (\S+)/.exec(l)?.[1]}`);
      };
      expect(await print('2026-06-01', [])).toEqual(['○ 李明', '● 王芳']);
      expect(await print('2031-01-01', [])).toEqual(['○ 李明', '● 王芳']);
      expect(await print('2031-01-01', ['--as-of', '2026-12-08'])).toEqual(['● 李明', '○ 王芳']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
