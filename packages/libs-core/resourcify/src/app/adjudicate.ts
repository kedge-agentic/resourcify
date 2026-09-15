/**
 * 待裁定队列 —— `reconcile --pending` / `--apply`。呈现,不决定。
 */
import { decide, renderPending, type Adjudication, type PendingFile } from '../domain/adjudicate.js';
import { allEntries, stamp, type Context } from './context.js';

export async function pendingOf(ctx: Context, kind: string): Promise<{ file: PendingFile; rendered: string } | undefined> {
  const file = await ctx.store.pending(kind).read();
  if (!file || !file.items.length) return undefined;
  return { file, rendered: renderPending(file, await allEntries(ctx), await ctx.store.relations.read()) };
}

/** 落盘:边、状态、闭包各写一份;每次 apply 留一份记录:裁定人、时间、依据、每条的动作。 */
export async function applyAdjudication(ctx: Context, adj: Adjudication): Promise<{ applied: number; skipped: number; relations: number; rest: number }> {
  if (!adj.by) throw new Error('裁定文件里缺 `by` —— 每次 apply 要留记录:裁定人、时间、依据、每条的动作');
  const pending = await ctx.store.pending(adj.kind).read();
  if (!pending) throw new Error(`${adj.kind} 没有待裁定队列 —— 不要在没人裁定的情况下 apply`);
  const d = decide(adj, pending, await allEntries(ctx), await ctx.store.relations.read(), await ctx.store.marks.read());
  const at = stamp(ctx);
  await ctx.store.relations.write(d.relations);
  await ctx.store.marks.write(d.marks);
  await ctx.store.closure.write(d.closure);
  await ctx.store.decision(adj.kind, { schema: 'resourcify/decision/1', kind: adj.kind, by: adj.by, at, decisions: d.log }, at);
  // 没裁定完的留在队列里 —— 清空队列不是目标。
  await ctx.store.pending(adj.kind).write({ schema: 'resourcify/pending/1', kind: adj.kind, at, items: d.rest });
  return { applied: d.applied, skipped: d.skipped, relations: d.relations.length, rest: d.rest.length };
}
