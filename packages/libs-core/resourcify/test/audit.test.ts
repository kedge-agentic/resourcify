/**
 * 定期审计。
 *
 * 它的价值全部落在阈值上：出现一次先不提，等它再出现。阈值设得过低就退回到「依据一份样本
 * 建模」这个风险，设得过高则积压到无人处理。因此每一项聚类都有两侧样本。
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { actionable, audit, held, HOLD_BELOW } from '../src/app/audit.js';
import { capture } from '../src/app/capture.js';
import { propose } from '../src/app/proposal.js';
import { templateKinds } from '../src/domain/template.js';
import type { Entry } from '../src/domain/entry.js';

const KINDS = {
  ...templateKinds('note'),
  notice: { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] },
};
let clock = Date.parse('2026-09-15T10:00:00.000Z');
const ctxOf = async () => createContext(new MemoryStore(KINDS), { now: () => new Date((clock += 1000)) });

const original = (id: string, key: string, locator: string): Entry => ({
  id,
  key,
  kind: 'source',
  title: key,
  fingerprint: `fp-${id}`,
  data: { locator },
});

describe('聚类阈值', () => {
  it('出现一次先不提，等它再出现', () => {
    expect(HOLD_BELOW).toBe(2);
    expect(held(1)).toBe(true);
    expect(held(2)).toBe(false);
  });

  it('同一形态只有一份时不产出建模建议', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('source').write([original('src_1', 'a/1', '/m/a.md')]);
    const r = await audit(ctx);
    expect(r.unfiled).toHaveLength(1);
    expect(r.unfiled[0].hold).toBe(true);
    expect(actionable(r)).not.toContain('unfiled');
  });

  it('同一形态出现两份以上时给出建模建议', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('source').write([original('src_1', 'a/1', '/m/a.md'), original('src_2', 'a/2', '/m/b.md')]);
    const r = await audit(ctx);
    expect(r.unfiled[0]).toMatchObject({ count: 2, hold: false, suggests: 'declare-kind' });
    expect(actionable(r)).toContain('unfiled');
  });

  it('形态按取得方式的扩展名区分，取不到时归入未知而不猜测', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('source').write([original('src_1', 'a/1', '/m/a.md'), original('src_2', 'a/2', '/m/b.pdf'), original('src_3', 'a/3', 'archive-box-7')]);
    const shapes = (await audit(ctx)).unfiled.map((c) => c.shape).sort();
    expect(shapes).toEqual(['source / md', 'source / pdf', 'source / 未知']);
  });
});

describe('段位不足', () => {
  /**
   * 位置冲突时材料连原件都建不起来，因此它不在任何查询的范围内。没有被拒绝的登记这条记录，
   * 「段位区分不了版次」这个结论永远得不出来。
   */
  it('被拒绝的登记留下记录，重复出现后提示需要迁移', async () => {
    const ctx = await ctxOf();
    const base = { kind: 'note', sourceKind: 'source', segments: ['组', '名'], sourceSegments: ['组', '名', 'T1'], title: 't', locator: '/m/x.md' };
    await capture(ctx, { ...base, text: '第一次', bytes: { hash: 'h1', extent: 3 } });
    for (const text of ['第二次', '第三次']) {
      await expect(capture(ctx, { ...base, text, bytes: { hash: `h-${text}`, extent: 3 } })).rejects.toThrow();
    }
    const r = await audit(ctx);
    expect(r.segments[0]).toMatchObject({ kind: 'source', key: '组/名/T1', count: 2, hold: false, suggests: 'migrate-kind' });
    expect(actionable(r)).toContain('segments');
  });

  it('只被拒绝过一次时先不提示', async () => {
    const ctx = await ctxOf();
    const base = { kind: 'note', sourceKind: 'source', segments: ['组', '名'], sourceSegments: ['组', '名', 'T1'], title: 't', locator: '/m/x.md' };
    await capture(ctx, { ...base, text: '第一次', bytes: { hash: 'h1', extent: 3 } });
    await expect(capture(ctx, { ...base, text: '第二次', bytes: { hash: 'h2', extent: 3 } })).rejects.toThrow();
    expect((await audit(ctx)).segments[0].hold).toBe(true);
  });
});

describe('事实时效与覆盖', () => {
  it('有效期已过而状态仍为现行的事实必须被报告；尚未生效的不算过期', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f' }]);
    await ctx.store.kg.write({
      entities: [],
      facts: [
        { id: 'fact_past', subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-01-01', to: '2026-07-01', evidence: 'ntc_1', provenance: 'printed', status: 'active' },
        { id: 'fact_now', subject: '审批人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, evidence: 'ntc_1', provenance: 'printed', status: 'active' },
        { id: 'fact_next', subject: '经办人', attribute: 'role-holder', value: '赵敏', from: '2999-01-01', to: null, evidence: 'ntc_1', provenance: 'printed', status: 'active' },
      ],
    });
    const r = await audit(ctx);
    expect(r.expiredFacts.map((f) => f.id)).toEqual(['fact_past']);
    expect(actionable(r)).toContain('expired-facts');
  });

  it('覆盖声明引用了已经不存在的 id 时报告，这说明声明本身已经腐坏', async () => {
    const ctx = await ctxOf();
    await ctx.store.coverage.write({ scenarios: [{ scenario: '退款怎么办', covered: true, expectedIds: ['note_gone'] }] });
    const r = await audit(ctx);
    expect(r.coverage.brokenExpectations).toEqual([{ scenario: '退款怎么办', missing: ['note_gone'] }]);
  });

  it('反复出现却未声明的目的进入覆盖缺口，只出现一次的不进', async () => {
    const ctx = await ctxOf();
    await ctx.store.misses.append([
      { purpose: '月结规则', path: ['find'], result: 'not-found', at: '2026-09-01T00:00:00.000Z' },
      { purpose: '月结规则', path: ['find'], result: 'not-found', at: '2026-09-02T00:00:00.000Z' },
      { purpose: '只问过一次', path: ['find'], result: 'not-found', at: '2026-09-03T00:00:00.000Z' },
    ]);
    const r = await audit(ctx);
    expect(r.coverage.undeclared).toEqual([{ purpose: '月结规则', count: 2 }]);
  });

  it('已经写进覆盖声明的目的不再报告为缺口', async () => {
    const ctx = await ctxOf();
    await ctx.store.coverage.write({ scenarios: [{ scenario: '月结规则', covered: false }] });
    await ctx.store.misses.append([
      { purpose: '月结规则', path: ['find'], result: 'not-found', at: '2026-09-01T00:00:00.000Z' },
      { purpose: '月结规则', path: ['find'], result: 'not-found', at: '2026-09-02T00:00:00.000Z' },
    ]);
    expect((await audit(ctx)).coverage.undeclared).toEqual([]);
  });
});

describe('队列与适用性', () => {
  it('未决提案的待处理项数与最久的一份一并报告', async () => {
    const ctx = await ctxOf();
    await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: '月结规则' } }] });
    const r = await audit(ctx);
    expect(r.queues).toMatchObject({ proposals: 1, pendingItems: 1 });
    expect(r.queues.oldestProposalAt).toBeTruthy();
    expect(actionable(r)).toContain('queues');
  });

  /**
   * 用数据库写博客是合法的，只是通常不划算。四条判据全中才提示：任何一条不成立，
   * 都说明这一种资源已经在使用框架的某个机制。
   */
  it('某一种资源没有用到任何机制时给出适用性提示', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('note').write([{ id: 'note_1', key: '组/名', kind: 'note', title: 'n', fingerprint: 'f', sources: [{ sourceId: 'src_1' }], provenance: { 'data.text': 'human' } }]);
    const r = await audit(ctx);
    expect(r.fitness.map((f) => f.kind)).toContain('note');
    expect(r.fitness[0].reasons).toHaveLength(4);
  });

  it('有取代关系时不再提示适用性', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('note').write([
      { id: 'note_1', key: '组/甲', kind: 'note', title: 'a', fingerprint: 'f1', sources: [{ sourceId: 'src_1' }], provenance: { 'data.text': 'human' } },
      { id: 'note_2', key: '组/乙', kind: 'note', title: 'b', fingerprint: 'f2', sources: [{ sourceId: 'src_1' }], provenance: { 'data.text': 'human' } },
    ]);
    await ctx.store.relations.write([{ from: 'note_1', type: 'supersededBy', to: 'note_2', provenance: 'human' }]);
    expect((await audit(ctx)).fitness).toEqual([]);
  });

  it('空注册表上没有需要决定的事', async () => {
    const r = await audit(await ctxOf());
    expect(r.quiet).toBe(true);
    expect(actionable(r)).toEqual([]);
  });
});
