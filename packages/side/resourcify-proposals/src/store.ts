/**
 * 本包在注册表中的数据：未决提案列表，以及生成提案时的声明摘要。
 *
 * 提案经由核心的通用存储 `store.doc` 读写，文件位置与拆包之前相同（`_pending/proposals.json`），
 * 既有注册表无需迁移。
 */
import { createHash } from 'node:crypto';
import type { Context, Doc } from '@kedge-agentic/resourcify';
import type { Proposal } from './model.js';

export const PROPOSALS_PATH = '_pending/proposals.json';

export const proposalsDoc = (ctx: Context): Doc<Proposal[]> =>
  ctx.store.doc<Proposal[]>(PROPOSALS_PATH, () => [], {
    wrap: (v) => ({ schema: 'resourcify/proposals/1', proposals: v }),
    unwrap: (r: { proposals?: Proposal[] } | Proposal[]) => (Array.isArray(r) ? r : (r.proposals ?? [])),
  });

const digestOf = (ctx: Context, kind: string): string => {
  const spec = ctx.kinds.has(kind) ? ctx.kinds.spec(kind) : null;
  return createHash('sha256').update(JSON.stringify(spec ?? null)).digest('hex').slice(0, 16);
};

/** 生成时各涉及种类的声明摘要。 */
export function declaredDigests(ctx: Context, kinds: readonly string[]): Record<string, string> {
  return Object.fromEntries([...new Set(kinds)].sort().map((k) => [k, digestOf(ctx, k)]));
}

/** 生成之后声明发生了变化的种类。没有记录摘要的旧提案不比对。 */
export function declarationChanged(ctx: Context, proposal: Proposal, kinds: readonly string[]): string | undefined {
  if (!proposal.declared) return undefined;
  const changed = kinds.filter((k) => k in (proposal.declared as Record<string, string>) && proposal.declared?.[k] !== digestOf(ctx, k));
  return changed.length ? `'${changed.join('、')}' 的类型声明在提案生成之后已经变更，依据旧声明写出的项需要重新生成。` : undefined;
}
