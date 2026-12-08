/**
 * 人工单条写入。
 *
 * 这条路必须与导入那条路共用同一套身份、对账与伴随信息规则，否则注册表里会出现两套模型：
 * 一套有证据可复核，一套没有，而从读取方看两者毫无区别。
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.js';
import { createContext, Blocked } from '../src/app/context.js';
import { capture, retire, type CaptureInput } from '../src/app/capture.js';
import { describe as describeRegistry } from '../src/app/describe.js';
import { dismiss, unfiled } from '../src/app/inbox.js';
import { templateKinds } from '../src/domain/template.js';

const KINDS = templateKinds('note');
let clock = Date.parse('2026-09-15T10:00:00.000Z');
const ctxOf = async () => createContext(new MemoryStore(KINDS), { now: () => new Date((clock += 1000)) });

const input = (text: string, at: string, segments = ['人事', '复核人变更']): CaptureInput => ({
  kind: 'note',
  sourceKind: 'source',
  segments,
  sourceSegments: [...segments, at],
  title: text.slice(0, 12),
  text,
  locator: `/tmp/${at}.md`,
  bytes: { hash: `sha-${text.length}-${at}`, extent: text.length },
});

describe('捕获一条证据', () => {
  it('先登记不可变的原件，再派生出条目，条目指向原件', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('李明不再担任复核人。', 'T1'));
    expect(r.created).toBe(true);
    expect(r.entry.kind).toBe('note');
    expect(r.entry.sources).toEqual([{ sourceId: r.source.id }]);
    expect(r.source.fingerprint).toBe('sha-10-T1');
    expect(r.entry.provenance).toEqual({ 'data.text': 'human' });
  });

  it('改写同一个 key 是修订：id 不变，指纹改变', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, input('旧的说法。', 'T1'));
    const second = await capture(ctx, input('新的说法，更长一些。', 'T2'));
    expect(second.created).toBe(false);
    expect(second.entry.id).toBe(first.entry.id);
    expect(second.entry.fingerprint).not.toBe(first.entry.fingerprint);
  });

  /**
   * 事实的证据指向原件而不是条目，正是因为条目可以被改写。这条断言守的就是那句原话还在。
   */
  it('改写不动此前的原件，原话仍然取得回', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, input('原来的那句话。', 'T1'));
    await capture(ctx, input('改过之后的说法。', 'T2'));
    const sources = await ctx.store.entries('source').read();
    const kept = sources.find((e) => e.id === first.source.id);
    expect(kept?.fingerprint).toBe(first.source.fingerprint);
    expect(kept?.data).toEqual(first.source.data);
  });

  it('此前那一次捕获被本次取代并注销，读到它时能看到替代者', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, input('原来的那句话。', 'T1'));
    const second = await capture(ctx, input('改过之后的说法。', 'T2'));
    expect(second.supersededSource).toBe(first.source.id);

    const relations = await ctx.store.relations.read();
    expect(relations).toContainEqual({ from: first.source.id, type: 'supersededBy', to: second.source.id, provenance: 'human', basis: '同一位置上的再次捕获' });
    expect((await ctx.store.marks.read()).status?.[first.source.id]).toBe('retired');
    // 闭包是派生物，取代关系写入后必须随之重算，否则读到旧原件时看不到替代者。
    expect((await ctx.store.closure.read()).superseded[first.source.id]?.target).toBe(second.source.id);
  });

  it('同一位置上的同一份字节不重复登记', async () => {
    const ctx = await ctxOf();
    await capture(ctx, input('一模一样的话。', 'T1'));
    const again = await capture(ctx, input('一模一样的话。', 'T1'));
    expect(again.sourceExisted).toBe(true);
    expect((await ctx.store.entries('source').read())).toHaveLength(1);
  });

  it('同一位置上的不同字节必须是两次捕获，否则停下', async () => {
    const ctx = await ctxOf();
    await capture(ctx, input('第一句。', 'T1'));
    await expect(capture(ctx, input('第二句，不同内容。', 'T1'))).rejects.toThrow(Blocked);
  });

  it('未声明的资源种类不予写入', async () => {
    const ctx = await ctxOf();
    await expect(capture(ctx, { ...input('x', 'T1'), kind: 'ghost' })).rejects.toThrow(/未声明/);
  });
});

describe('注销一条条目', () => {
  it('废止且无替代：不再进入索引，但仍然按 id 取得到', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('要被注销的一条。', 'T1'));
    await retire(ctx, { id: r.entry.id, basis: '不再需要' });
    expect((await ctx.store.entries('note').read()).map((e) => e.id)).toEqual([r.entry.id]);
    // 注销后索引整体重建；该分片不再有现行条目时整份分片不再生成。
    expect((await ctx.store.index('note').file('人事/复核人变更.tsv')) ?? '').not.toContain(r.entry.id);
    expect((await ctx.store.marks.read()).status?.[r.entry.id]).toBe('retired');
  });

  it('指向替代者时建立取代关系并重算闭包', async () => {
    const ctx = await ctxOf();
    const a = await capture(ctx, input('旧的一条。', 'T1', ['人事', '甲']));
    const b = await capture(ctx, input('新的一条。', 'T2', ['人事', '乙']));
    const r = await retire(ctx, { id: a.entry.id, supersededBy: b.entry.id, basis: '合并到乙' });
    expect(r.supersededBy).toBe(b.entry.id);
    expect((await ctx.store.closure.read()).superseded[a.entry.id]?.target).toBe(b.entry.id);
  });

  it('替代者必须是一条已登记的条目', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('一条。', 'T1'));
    await expect(retire(ctx, { id: r.entry.id, supersededBy: 'note_不存在', basis: '合并' })).rejects.toThrow(/不是一条已登记的条目/);
  });
});

describe('自述中的未归档统计', () => {
  it('改写留下的旧原件已被取代，不计入未归档', async () => {
    const ctx = await ctxOf();
    await capture(ctx, input('第一版。', 'T1'));
    await capture(ctx, input('第二版，改过了。', 'T2'));
    const d = await describeRegistry(ctx);
    expect(d.unfiled.count).toBe(0);
    expect(d.entries).toBe(3);
  });
});

describe('未归档清单', () => {
  it('明确决定不建模之后不再出现在清单中，原件仍然取得到', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('要被排除的一条。', 'T1'));
    // 派生条目引用了原件，因此先把条目注销并解除引用，制造一份真正未归档的材料。
    await ctx.store.entries('note').write([]);
    expect((await unfiled(ctx)).map((u) => u.entry.id)).toEqual([r.source.id]);

    await dismiss(ctx, { id: r.source.id, basis: '一次性的记录，不值得建模' });
    expect(await unfiled(ctx)).toEqual([]);
    expect((await ctx.store.entries('source').read()).map((e) => e.id)).toEqual([r.source.id]);
  });

  it('理由必须写得下来', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('一条。', 'T1'));
    await expect(dismiss(ctx, { id: r.source.id, basis: '  ' })).rejects.toThrow(/理由必须写得下来/);
  });

  it('派生条目不是原件，不纳入这个清单', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('一条。', 'T1'));
    await expect(dismiss(ctx, { id: r.entry.id, basis: '试图排除一条派生条目' })).rejects.toThrow(/不是原件/);
  });

  it('自述与清单共用同一个查询，两者不会对不上', async () => {
    const ctx = await ctxOf();
    const r = await capture(ctx, input('一条。', 'T1'));
    await ctx.store.entries('note').write([]);
    const d = await describeRegistry(ctx);
    expect(d.unfiled.ids).toEqual((await unfiled(ctx)).map((u) => u.entry.id));
    expect(d.unfiled.ids).toEqual([r.source.id]);
  });
});
