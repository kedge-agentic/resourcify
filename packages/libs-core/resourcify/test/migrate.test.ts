/**
 * 类型声明的新增与迁移。
 *
 * 已发布的 key 与指纹规则是兼容性契约，因此这里的每一条都以「对已经发出去的引用造成什么后果」
 * 为准。贯穿全部用例的不变量只有一条：**id 永不改变**。
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { applyMigration, declareKind, planMigration } from '../src/app/migrate.js';
import { planChanges, tierOf } from '../src/domain/migrate.js';
import { propose } from '../src/app/proposal.js';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import type { Entry } from '../src/domain/entry.js';

const STEP: KindSpec = { prefix: 'stp', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } };
const KINDS: Record<string, KindSpec> = { step: STEP, other: { prefix: 'oth' } };
let clock = Date.parse('2026-09-16T10:00:00.000Z');

async function ctxWith(entries: Entry[] = []) {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store, { now: () => new Date((clock += 1000)) });
  if (entries.length) await store.entries('step').write(entries);
  return ctx;
}

const K = new Kinds(KINDS);
// 标题与正文有意不同：指纹口径由 data.text 改为 title 时，只有两者不同才看得出指纹确实重算过。
const step = (流程: string, 步: string, text: string): Entry => {
  const e: Entry = { id: K.mintId('step'), key: K.composeKey('step', [流程, 步]), kind: 'step', title: `标题 ${步}`, data: { text }, fingerprint: '' };
  e.fingerprint = K.fingerprintOf('step', e);
  return e;
};

describe('变更分级', () => {
  it('更换前缀被禁止：改前缀等于更换全部 id', () => {
    const changes = planChanges(STEP, { ...STEP, prefix: 'new' });
    expect(tierOf(changes)).toBe('forbidden');
    expect(changes[0].consequence).toMatch(/永不复用/);
  });

  /** 段位的名称只用于报错与文档，不参与拼接：key 由段值拼成。 */
  it('只改段位的名称是安全的，没有任何 key 改变', () => {
    const changes = planChanges(STEP, { ...STEP, position: { segments: ['过程', '序号'] } });
    expect(tierOf(changes)).toBe('safe');
    expect(changes[0].consequence).toMatch(/没有任何 key 改变/);
  });

  it('段数变化需要重算 key', () => {
    expect(tierOf(planChanges(STEP, { ...STEP, position: { segments: ['流程', '阶段', '步'] } }))).toBe('rekey');
  });

  it('指纹口径变化需要重算指纹', () => {
    expect(tierOf(planChanges(STEP, { ...STEP, fingerprint: { fields: ['title'] } }))).toBe('refingerprint');
  });

  it('增删 asserts 与 mentions、改冲突策略都是安全的', () => {
    const changes = planChanges(STEP, { ...STEP, asserts: ['role-holder'], conflictPolicy: 'latest-effective' });
    expect(tierOf(changes)).toBe('safe');
    expect(changes).toHaveLength(2);
  });

  it('取最重的一级：一项被禁止，整次就不能进行', () => {
    expect(tierOf(planChanges(STEP, { ...STEP, prefix: 'new', asserts: ['x'] }))).toBe('forbidden');
  });
});

describe('计划', () => {
  it('禁止的变更在计划阶段就说明原因，不能应用', async () => {
    const ctx = await ctxWith([step('退款', '01', '第一步')]);
    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, prefix: 'new' } });
    expect(plan.tier).toBe('forbidden');
    expect(plan.blocked).toMatch(/永不复用/);
    await expect(applyMigration(ctx, plan)).rejects.toThrow(/不能应用/);
  });

  it('段数变化而未提供新段值时受阻：框架推断不出它', async () => {
    const ctx = await ctxWith([step('退款', '01', '第一步')]);
    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, position: { segments: ['流程', '阶段', '步'] } } });
    expect(plan.blocked).toMatch(/无法由框架推断/);
  });

  it('新段值造成位置冲突时受阻', async () => {
    const [a, b] = [step('退款', '01', '甲'), step('退款', '02', '乙')];
    const ctx = await ctxWith([a, b]);
    const plan = await planMigration(ctx, {
      kind: 'step',
      next: { ...STEP, position: { segments: ['流程', '阶段', '步'] } },
      keys: { [a.id]: ['退款', '初审', '01'], [b.id]: ['退款', '初审', '01'] },
    });
    expect(plan.blocked).toMatch(/位置冲突/);
  });

  it('计划本身不改动任何内容', async () => {
    const e = step('退款', '01', '第一步');
    const ctx = await ctxWith([e]);
    await planMigration(ctx, { kind: 'step', next: { ...STEP, fingerprint: { fields: ['title'] } } });
    expect((await ctx.store.entries('step').read())[0].fingerprint).toBe(e.fingerprint);
    expect((await ctx.store.kinds()).step.fingerprint).toEqual({ fields: ['data.text'] });
  });

  it('未声明的资源不能迁移，新增一种声明走另一条路', async () => {
    const ctx = await ctxWith();
    await expect(planMigration(ctx, { kind: 'ghost', next: STEP })).rejects.toThrow(/未声明/);
  });
});

describe('应用', () => {
  it('重算指纹时 id 与 key 都不变', async () => {
    const e = step('退款', '01', '第一步');
    const ctx = await ctxWith([e]);
    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, fingerprint: { fields: ['title'] } } });
    expect(plan.refingerprint).toBe(1);
    await applyMigration(ctx, plan);

    const after = (await ctx.store.entries('step').read())[0];
    expect(after.id).toBe(e.id);
    expect(after.key).toBe(e.key);
    expect(after.fingerprint).not.toBe(e.fingerprint);
  });

  it('重算 key 时 id 不变，索引随之重建', async () => {
    const e = step('退款', '01', '第一步');
    const ctx = await ctxWith([e]);
    const plan = await planMigration(ctx, {
      kind: 'step',
      next: { ...STEP, position: { segments: ['流程', '阶段', '步'] } },
      keys: { [e.id]: ['退款', '初审', '01'] },
    });
    expect(plan.blocked).toBeUndefined();
    expect(plan.rekey).toEqual([{ id: e.id, from: '退款/01', to: '退款/初审/01' }]);
    await applyMigration(ctx, plan);

    const after = (await ctx.store.entries('step').read())[0];
    expect(after.id).toBe(e.id);
    expect(after.key).toBe('退款/初审/01');
    expect(await ctx.store.index('step').file('退款/初审.tsv')).toContain(e.id);
  });

  it('安全的变更不重写任何条目', async () => {
    const e = step('退款', '01', '第一步');
    const ctx = await ctxWith([e]);
    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, asserts: ['role-holder'] } });
    const r = await applyMigration(ctx, plan);
    expect(r.rewritten).toBe(0);
    expect((await ctx.store.kinds()).step.asserts).toEqual(['role-holder']);
  });

  /**
   * 依据旧声明写出的提案不再成立。整批作废比逐项重新判定更简单，出错的可能也更小，
   * 而类型声明的变更很少发生且必然经过人工批准。
   */
  it('应用之后作废涉及该资源的未决提案，其余不受影响', async () => {
    const ctx = await ctxWith([step('退款', '01', '第一步')]);
    const mine = await propose(ctx, { by: 'agent', items: [{ mode: 'advise', payload: { kind: 'step', id: 'stp_x', text: 'x' } }] });
    const other = await propose(ctx, { by: 'agent', items: [{ mode: 'advise', payload: { kind: 'other', id: 'oth_x', text: 'y' } }] });

    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, fingerprint: { fields: ['title'] } } });
    expect(plan.supersedes).toEqual([mine.proposal.id]);
    const r = await applyMigration(ctx, plan);
    expect(r.superseded).toBe(1);

    const open = (await ctx.store.proposals.read()).map((p) => p.id);
    expect(open).toEqual([other.proposal.id]);
  });

  it('计划留档，事后可以复核当时的依据', async () => {
    const ctx = await ctxWith([step('退款', '01', '第一步')]);
    const plan = await planMigration(ctx, { kind: 'step', next: { ...STEP, conflictPolicy: 'latest-effective' } });
    const r = await applyMigration(ctx, plan);
    expect(r.decision).toContain('migrate-step');
  });
});

describe('新增一种声明', () => {
  it('写入之后可以正常打开', async () => {
    const ctx = await ctxWith();
    const r = await declareKind(ctx, 'meeting', { prefix: 'mtg', position: { segments: ['年月', '会议'] } });
    expect(r.total).toBe(3);
    expect(Object.keys(await ctx.store.kinds()).sort()).toEqual(['meeting', 'other', 'step']);
  });

  it('同名的声明不能重复新增，变更既有声明走迁移', async () => {
    const ctx = await ctxWith();
    await expect(declareKind(ctx, 'step', STEP)).rejects.toThrow(/已经声明过/);
  });

  it('前缀不能共用：它是识别类型的唯一线索', async () => {
    const ctx = await ctxWith();
    await expect(declareKind(ctx, 'another', { prefix: 'stp' })).rejects.toThrow(/不能共用/);
  });

  it('形状不合法时在写入之前就抛出', async () => {
    const ctx = await ctxWith();
    await expect(declareKind(ctx, 'bad', { prefix: 'Bad-Prefix' })).rejects.toThrow();
    expect(Object.keys(await ctx.store.kinds())).not.toContain('bad');
  });
});
