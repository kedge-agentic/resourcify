/**
 * 拆包时从核心测试移来的用例，以及拆包带来的一处行为变化。
 *
 * 拆包之前，核心的类型声明迁移会作废涉及该资源的未决提案。核心不再知道提案的存在，因此改由
 * 本包在接受时逐项比对生成时的声明摘要：声明已经改变的项受阻，其余照常。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyMigration, capture, createContext, FsStore, MemoryStore, planMigration, templateKinds, type Context, type Entry, type KindSpec } from '@kedge-agentic/resourcify';
import { decideProposal, propose } from '../src/proposal.js';
import { proposalsDoc, PROPOSALS_PATH } from '../src/store.js';
import type { Proposal } from '../src/model.js';

let clock = Date.parse('2026-09-15T10:00:00.000Z');
const now = () => new Date((clock += 1000));
const NOTE_KINDS = templateKinds('note');
const note = (text: string, at: string, segments = ['人事', '变更']) => ({
  kind: 'note', sourceKind: 'source', segments, sourceSegments: [...segments, at],
  title: text.slice(0, 10), text, locator: `/tmp/${at}.md`, bytes: { hash: `sha-${text}-${at}`, extent: text.length },
});
const statusChanges = async (ctx: Context) => (await ctx.store.changes.read()).filter((c) => c.what === 'status').map((c) => c.id);

describe('存储', () => {
  it('未决提案整读整写，缺省为空；文件位置与拆包之前相同', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rsfy-prop-'));
    writeFileSync(join(root, 'kinds.json'), JSON.stringify(NOTE_KINDS));
    try {
      const ctx = await createContext(new FsStore(root));
      expect(await proposalsDoc(ctx).read()).toEqual([]);
      const p: Proposal = { schema: 'resourcify/proposal/1', id: 'prop_1', status: 'open', origin: { by: 'agent', at: '2026-09-15T00:00:00.000Z' }, schemaImpact: 'fits', items: [] };
      await proposalsDoc(ctx).write([p]);
      expect(await proposalsDoc(ctx).read()).toEqual([p]);
      expect(PROPOSALS_PATH).toBe('_pending/proposals.json');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('挂载范围', () => {
  it('propose 拒绝空列表，不当作「全部」', async () => {
    const ctx = await createContext(new MemoryStore(NOTE_KINDS), { now });
    await expect(propose(ctx, { by: 'agent', scope: { kinds: [] }, items: [{ mode: 'retire', payload: { id: 'nte_x', basis: '测试' } }] })).rejects.toThrow(/挂载范围为空/);
  });
});

describe('状态变化进入变更记录', () => {
  it('提案的 supersede：写入 status 变更，索引不再列出', async () => {
    const ctx = await createContext(new MemoryStore(NOTE_KINDS), { now });
    const a = await capture(ctx, note('甲', 't1'));
    const b = await capture(ctx, note('乙', 't2', ['人事', '调动']));
    const created = await propose(ctx, { by: 'human', items: [{ mode: 'supersede', payload: { from: a.entry.id, to: b.entry.id } }] });
    await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect((await ctx.store.marks.read()).status?.[a.entry.id]).toBe('retired');
    expect(await statusChanges(ctx)).toEqual([a.entry.id]);
    const files = await ctx.store.index('note').files();
    const text = (await Promise.all(files.map((f) => ctx.store.index('note').file(f)))).join('');
    expect(text).not.toContain(a.entry.id);
  });
});

describe('类型声明变更之后的旧提案', () => {
  const STEP: KindSpec = { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } };
  const OTHER: KindSpec = { prefix: 'oth', position: { segments: ['组'] } };
  async function ctxWith(): Promise<{ ctx: Context; step: Entry }> {
    const ctx = await createContext(new MemoryStore({ step: STEP, other: OTHER }), { now });
    const step: Entry = { id: 'stp_1', key: ctx.kinds.composeKey('step', ['退款', '01']), kind: 'step', title: '第一步', data: { text: '第一步' }, fingerprint: '' };
    step.fingerprint = ctx.kinds.fingerprintOf('step', step);
    await ctx.store.entries('step').write([step]);
    await ctx.store.entries('other').write([{ id: 'oth_1', key: '甲', kind: 'other', title: '甲', fingerprint: 'f' }]);
    return { ctx, step };
  }

  it('声明变更之后，涉及该资源的项受阻；其余资源的项不受影响', async () => {
    const { ctx, step } = await ctxWith();
    const mine = await propose(ctx, { by: 'agent', items: [{ mode: 'advise', payload: { id: step.id, text: '只给了 id' } }] });
    const other = await propose(ctx, { by: 'agent', items: [{ mode: 'advise', payload: { id: 'oth_1', text: '另一种资源' } }] });
    expect(mine.proposal.declared).toHaveProperty('step');

    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, fingerprint: { fields: ['title'] } } });
    await applyMigration(ctx, plan);
    const after = await createContext(ctx.store, { now });

    const r1 = await decideProposal(after, { id: mine.proposal.id, accept: [1] });
    expect(r1.outcomes[0]).toMatchObject({ status: 'blocked' });
    expect(r1.outcomes[0].reason).toMatch(/类型声明在提案生成之后已经变更/);
    const r2 = await decideProposal(after, { id: other.proposal.id, accept: [1] });
    expect(r2.outcomes[0]).toMatchObject({ status: 'accepted' });
  });
});

describe('注销提案必须写理由', () => {
  it('retire 既没有 basis 也没有 why 时，提交即被拒绝', async () => {
    const ctx = await createContext(new MemoryStore(NOTE_KINDS), { now });
    await expect(propose(ctx, { by: 'agent', items: [{ mode: 'retire', payload: { id: 'nte_x' } }] })).rejects.toThrow(/理由/);
  });
});
