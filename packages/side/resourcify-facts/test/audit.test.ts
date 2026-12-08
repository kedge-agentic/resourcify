/**
 * 事实库的审计：过期的事实库会使自动化程序以为已经核对过，这比没有事实库更糟，因此必须主动报告。
 */
import { describe, expect, it } from 'vitest';
import { createContext, MemoryStore, openRegistry, type KindSpec } from '@kedge-agentic/resourcify';
import { describeFacts, factAudit } from '../src/view.js';
import { kgDoc } from '../src/store.js';

const KINDS: Record<string, KindSpec> = { notice: { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] } };

describe('事实时效', () => {
  it('给出日期时，那一天有效期已过而状态仍为现行的事实必须被报告；尚未生效的不算过期', async () => {
    const ctx = await createContext(new MemoryStore(KINDS));
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f' }]);
    await kgDoc(ctx.store).write({
      entities: [],
      facts: [
        { id: 'fact_past', subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-01-01', to: '2026-07-01', evidence: 'ntc_1', provenance: 'printed', status: 'active' },
        { id: 'fact_now', subject: '审批人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, evidence: 'ntc_1', provenance: 'printed', status: 'active' },
        { id: 'fact_next', subject: '经办人', attribute: 'role-holder', value: '赵敏', from: '2999-01-01', to: null, evidence: 'ntc_1', provenance: 'printed', status: 'active' },
      ],
    });
    const reg = await openRegistry(ctx);
    expect((await factAudit(ctx, reg, { asOf: '2026-09-15' })).expiredFacts.map((f) => f.id)).toEqual(['fact_past']);
    // 不给日期时不按今天判断：有效期只作描述，这一项检查不进行。
    expect((await factAudit(ctx, reg)).expiredFacts).toEqual([]);
  });

  it('证据不在挂载范围内的事实不出现在审计中', async () => {
    const kinds: Record<string, KindSpec> = { ...KINDS, step: { prefix: 'stp', position: { segments: ['流程', '步'] } } };
    const ctx = await createContext(new MemoryStore(kinds));
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f' }]);
    await kgDoc(ctx.store).write({ entities: [], facts: [{ id: 'fact_past', subject: '复核人', attribute: 'role-holder', value: '李明', from: '2024-01-01', to: '2025-01-01', evidence: 'ntc_1', provenance: 'printed', status: 'active' }] });
    expect((await factAudit(ctx, await openRegistry(ctx, { kinds: ['step'] }), { asOf: '2026-09-15' })).expiredFacts).toEqual([]);
  });
});

describe('自述遵守挂载范围', () => {
  it('范围小于全库时不给出实体个数：实体不带 kind，给出数字就泄露了范围外的规模', async () => {
    const kinds: Record<string, KindSpec> = { ...KINDS, step: { prefix: 'stp', position: { segments: ['流程', '步'] } } };
    const ctx = await createContext(new MemoryStore(kinds));
    await kgDoc(ctx.store).write({ facts: [], entities: [{ id: 'ent_1', name: '范围外实体', aliases: [], provenance: 'human' }] });
    expect((await describeFacts(ctx, await openRegistry(ctx, { kinds: ['step'] }))).entities).toBeNull();
    expect((await describeFacts(ctx, await openRegistry(ctx))).entities).toBe(1);
  });
});

describe('区间冲突需要人工裁定', () => {
  it('FactConflict 是核心的 Blocked：命令行据 blocked 标记以退出码 2 结束，不当作内部错误', async () => {
    const { Blocked } = await import('@kedge-agentic/resourcify');
    const { FactConflict } = await import('../src/model.js');
    const e = new FactConflict('冲突', ['fact_1']);
    expect(e).toBeInstanceOf(Blocked);
    expect(e.blocked).toBe(true);
    expect(e.name).toBe('FactConflict');
  });
});
