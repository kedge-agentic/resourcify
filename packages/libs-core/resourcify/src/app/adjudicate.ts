/**
 * 待裁定队列，对应 `reconcile --pending` 与 `--apply`。只负责呈现与执行裁定，不自行决定。
 */
import { decide, renderPending, type Adjudication, type PendingFile } from '../domain/adjudicate.js';
import { allEntries, stamp, withLock, type Context } from './context.js';
import { settleStatus } from './status.js';

export async function pendingOf(ctx: Context, kind: string): Promise<{ file: PendingFile; rendered: string } | undefined> {
  const file = await ctx.store.pending(kind).read();
  if (!file || !file.items.length) return undefined;
  return { file, rendered: renderPending(file, await allEntries(ctx), await ctx.store.relations.read()) };
}

/** 写入：关系、状态、闭包各写一份；每次 apply 保留一份记录，含裁定人、时间、依据与每条的动作。 */
export async function applyAdjudication(ctx: Context, adj: Adjudication): Promise<{ applied: number; skipped: number; relations: number; rest: number }> {
  return withLock(ctx, 'reconcile --apply', async (ctx) => {
    if (!adj.by) throw new Error('裁定文件缺少 `by` 字段。每次 apply 需要保留记录：裁定人、时间、依据与每条的动作。');
    const pending = await ctx.store.pending(adj.kind).read();
    if (!pending) throw new Error(`${adj.kind} 没有待裁定队列，apply 必须以人工裁定为前提。`);
    const all = await allEntries(ctx);
    const before = (await ctx.store.marks.read()).status ?? {};
    const at = stamp(ctx);
    const mintedIds = Object.values(await ctx.store.minted(adj.kind).read());
    const d = decide(adj, pending, all, await ctx.store.relations.read(), await ctx.store.marks.read(), { at, mintedIds });
    await ctx.store.relations.write(d.relations);
    await ctx.store.marks.write(d.marks);
    await ctx.store.closure.write(d.closure);
    // 状态变化进入变更订阅并刷新索引。本次裁定涉及的条目一并交给 settleStatus：中途失败后重试时，
    // 状态已经写入、前后比较不出变化，它依据变更记录补写。
    const after = d.marks.status ?? {};
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => before[id] !== after[id]);
    const decided = d.log.map((x) => (x as { id?: string }).id).filter((id): id is string => !!id);
    await settleStatus(ctx, [...changed, ...decided], before, at);
    await ctx.store.decision(adj.kind, { schema: 'resourcify/decision/1', kind: adj.kind, by: adj.by, at, decisions: d.log }, at);
    // 未裁定的条目留在队列中。清空队列不是目标。
    await ctx.store.pending(adj.kind).write({ schema: 'resourcify/pending/1', kind: adj.kind, at, items: d.rest });
    return { applied: d.applied, skipped: d.skipped, relations: d.relations.length, rest: d.rest.length };
  });
}
