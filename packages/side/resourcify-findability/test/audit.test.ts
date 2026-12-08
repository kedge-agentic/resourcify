/**
 * 入口层的审计：覆盖声明的腐坏与缺口、反复出现的未命中。出现一次的先不提。
 */
import { describe, expect, it } from 'vitest';
import { createContext, MemoryStore, openRegistry, templateKinds } from '@kedge-agentic/resourcify';
import { describeFindability, findabilityActionable, findabilityAudit } from '../src/view.js';
import { coverageDoc, layerDoc, missesLog, nominationsDoc } from '../src/store.js';

const fresh = async () => createContext(new MemoryStore(templateKinds('note')));
const audit = async (ctx: Awaited<ReturnType<typeof fresh>>) => findabilityAudit(ctx, await openRegistry(ctx));
const miss = (purpose: string, at: string) => ({ purpose, path: ['find'], result: 'not-found' as const, at });

describe('覆盖', () => {
  it('覆盖声明引用了已经不存在的 id 时报告，这说明声明本身已经腐坏', async () => {
    const ctx = await fresh();
    await coverageDoc(ctx.store).write({ scenarios: [{ scenario: '退款怎么办', covered: true, expectedIds: ['note_gone'] }] });
    const r = await audit(ctx);
    expect(r.coverage.brokenExpectations).toEqual([{ scenario: '退款怎么办', missing: ['note_gone'] }]);
    expect(findabilityActionable(r)).toContain('coverage');
  });

  it('反复出现却未声明的目的进入覆盖缺口，只出现一次的不进', async () => {
    const ctx = await fresh();
    await missesLog(ctx.store).append([miss('月结规则', '2026-09-01T00:00:00.000Z'), miss('月结规则', '2026-09-02T00:00:00.000Z'), miss('只问过一次', '2026-09-03T00:00:00.000Z')]);
    expect((await audit(ctx)).coverage.undeclared).toEqual([{ purpose: '月结规则', count: 2 }]);
  });

  it('已经写进覆盖声明的目的不再报告为缺口', async () => {
    const ctx = await fresh();
    await coverageDoc(ctx.store).write({ scenarios: [{ scenario: '月结规则', covered: false }] });
    await missesLog(ctx.store).append([miss('月结规则', '2026-09-01T00:00:00.000Z'), miss('月结规则', '2026-09-02T00:00:00.000Z')]);
    expect((await audit(ctx)).coverage.undeclared).toEqual([]);
  });

  it('空注册表上没有需要决定的事', async () => {
    expect(findabilityActionable(await audit(await fresh()))).toEqual([]);
  });
});

describe('自述遵守挂载范围', () => {
  it('指向范围外条目的场景入口与候选不计入：它们本身就是那一侧存在的证据', async () => {
    const KINDS = {
      open: { prefix: 'opn', position: { segments: ['a'] } },
      secret: { prefix: 'sec', position: { segments: ['a'] } },
    };
    const ctx = await createContext(new MemoryStore(KINDS));
    await ctx.store.entries('open').write([{ id: 'opn_1', key: 'a/1', kind: 'open', title: 'a', fingerprint: 'f' }]);
    await ctx.store.entries('secret').write([{ id: 'sec_1', key: 'a/1', kind: 'secret', title: 'a', fingerprint: 'f' }, { id: 'sec_2', key: 'a/2', kind: 'secret', title: 'b', fingerprint: 'f' }]);
    await layerDoc(ctx.store).write({ aliases: [], axes: [], entrypoints: [{ scenario: '指向范围外', ids: ['sec_1'], provenance: 'human' }] });
    await nominationsDoc(ctx.store).write([{ type: 'entrypoint', at: '2026-09-16', scenario: '也指向范围外', ids: ['sec_2'], evidence: 'm', provenance: 'human' }]);
    const limited = await describeFindability(ctx, await openRegistry(ctx, { kinds: ['open'] }));
    expect(limited.layer.entrypoints).toBe(0);
    expect(limited.contentNominations).toBe(0);
    const full = await describeFindability(ctx, await openRegistry(ctx));
    expect(full.layer.entrypoints).toBe(1);
    expect(full.contentNominations).toBe(1);
  });
});
