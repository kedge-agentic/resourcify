/**
 * 提案的生命周期：产出、查看、裁定、归档。
 *
 * 提案是未决建议的唯一存储。内容候选与事实候选是它按模式过滤出来的视图，不另存一份：
 * 同一条建议同时存在于两处时，在一处接受之后另一处变成陈旧数据，而没有任何检查会发现。
 *
 * 关闭的提案归档为决定记录并移出未决列表，因此这份文档始终很小，而历史完整留存 ——
 * 与注册表处理旧事实、旧条目的方式一致。
 */
import { assertScope, Blocked, ulid, withLock, type Context, type Scope } from '@kedge-agentic/resourcify';
import { isChangeMode, CHANGE_MODES } from './model.js';
import {
  PROPOSAL_SCHEMA,
  isAutoAcceptable,
  isProposal,
  statusOf,
  unmetDependency,
  type Base,
  type ChangeMode,
  type Producer,
  type Proposal,
  type ProposalItem,
  type SchemaImpact,
} from './model.js';
import { applyItem, kindsTouched, precondition } from './apply.js';
import { declarationChanged, declaredDigests, proposalsDoc } from './store.js';

export interface DraftItem {
  mode: ChangeMode;
  payload: Record<string, unknown>;
  why?: string;
  /** 前置项在本提案内的序号，从 1 起。产出方写序号，这里转成稳定的项 id。 */
  dependsOn?: number[];
  base?: Base;
}

export interface ProposeInput {
  by: Producer;
  prompt?: string;
  schemaImpact?: SchemaImpact;
  items: readonly DraftItem[];
  /**
   * 挂载范围。门面必须传入自己的范围。
   *
   * 提案是一条写入路径，因此范围在这里同样生效，而且比读取路径更要紧：范围之外的读取只是
   * 泄露结构，范围之外的写入会让一个受限的调用方改掉它根本看不见的资源。
   */
  scope?: Scope;
}

export interface DecideOutcome {
  id: string;
  mode: ChangeMode;
  status: ProposalItem['status'];
  reason?: string;
  note?: string;
}

export interface ProposeResult {
  proposal: Proposal;
  outcomes: DecideOutcome[];
  applied: number;
  open: number;
}

const itemId = (n: number): string => `i${n + 1}`;

/**
 * 变更模式是闭表，因此进入队列之前就要校验。
 *
 * 不校验时，一个拼错的模式会成功写进文件，随后被读取时的形状校验过滤掉：接口返回成功，
 * 按 id 却查不到，而那条记录仍留在盘上。成功与失败在返回里分不开，正是要避免的那一类。
 */
/**
 * 提案在进入队列之前被整份拒绝。带类型，接入方式据此返回请求错误，而不是内部错误。
 * `out-of-scope` 表示目标不在挂载范围内；其余表示提案本身不合规。
 */
export class ProposalRejected extends Error {
  readonly rejected = true;
  constructor(readonly code: 'empty' | 'unknown-mode' | 'no-basis' | 'correct' | 'out-of-scope', message: string) {
    super(message);
    this.name = 'ProposalRejected';
  }
}

function assertModes(items: readonly DraftItem[]): void {
  const bad = items.map((d) => d.mode).filter((m) => !isChangeMode(m));
  if (bad.length) {
    throw new ProposalRejected('unknown-mode', `变更模式是闭表，不认识：${[...new Set(bad)].join('、')}。可用的模式：${CHANGE_MODES.join('、')}。无法归入任何一种时请停止并报告，不要选最接近的一个。`);
  }
  // 注销是一项决定，理由必须写得下来。在提交时就拒绝，不让它进入队列再在接受时失败。
  const noBasis = items.findIndex((d) => d.mode === 'retire' && !String((d.payload as { basis?: unknown } | undefined)?.basis ?? d.why ?? '').trim());
  if (noBasis >= 0) throw new ProposalRejected('no-basis', `第 ${noBasis + 1} 项是 retire，但载荷没有 basis，也没有 why。注销必须写明理由。`);
  // 更正就是同一对象的新版本。在提交时就拒绝，不让它进入队列再在接受时受阻。
  if (items.some((d) => d.mode === 'correct')) {
    throw new ProposalRejected('correct', 'correct 模式不再接收：更正就是同一对象的新版本，请改用 revise，修改条目本身。');
  }
}

/**
 * 范围之外的目标一律不予接收。
 *
 * 逐项标记为受阻是不够的：未决提案对任何读到它的人可见，一条指向范围外资源的项本身就已经
 * 泄露了那一侧的结构。因此在进入队列之前整份拒绝。
 */
async function assertInScope(ctx: Context, items: readonly DraftItem[], scope?: Scope): Promise<void> {
  assertScope(scope);
  const mounted = scope?.kinds;
  if (!mounted) return;
  const outside = new Set<string>();
  for (const item of items) {
    for (const kind of kindsTouched(ctx, item.mode, item.payload)) {
      if (!mounted.includes(kind)) outside.add(kind);
    }
  }
  if (outside.size) {
    throw new ProposalRejected('out-of-scope', `提案的目标不在挂载范围内：${[...outside].join('、')}。本组合只能读写 ${mounted.join('、')}。`);
  }
}
const stamp = (ctx: Context): string => ctx.now().toISOString();

/**
 * 产出一份提案。可自动接受的项立即应用，提案只保留无法自动决定的部分。
 *
 * 使用者不需要先看一遍提案再批准那些机械的项，这与现有流水线的行为一致：对账本来就自动处理
 * 「已修订」与「新增」，只在无法配对处停下。返回的结果即是通知面，不另建通知机制。
 */
export async function propose(ctx: Context, input: ProposeInput): Promise<ProposeResult> {
  if (!input.items.length) throw new ProposalRejected('empty', '提案至少要有一项。没有内容的提案不予接收。');
  assertModes(input.items);
  await assertInScope(ctx, input.items, input.scope);
  return withLock(ctx, 'propose', async (ctx) => {
    const proposal: Proposal = {
      schema: PROPOSAL_SCHEMA,
      id: ulid({ now: () => ctx.now().getTime() }).replace(/^/, 'prop_'),
      status: 'open',
      origin: { by: input.by, ...(input.prompt ? { prompt: input.prompt } : {}), at: stamp(ctx) },
      schemaImpact: input.schemaImpact ?? 'fits',
      items: input.items.map((d, n) => ({
        id: itemId(n),
        mode: d.mode,
        auto: isAutoAcceptable(d.mode, input.by),
        status: 'pending' as const,
        ...(d.why ? { why: d.why } : {}),
        ...(d.dependsOn?.length ? { dependsOn: d.dependsOn.map((x) => itemId(x - 1)) } : {}),
        ...(d.base ? { base: d.base } : {}),
        payload: d.payload,
      })),
      declared: declaredDigests(ctx, input.items.flatMap((d) => kindsTouched(ctx, d.mode, d.payload))),
    };
    const outcomes = await runItems(ctx, proposal, proposal.items.filter((i) => i.auto).map((i) => i.id));
    await persist(ctx, proposal);
    return {
      proposal,
      outcomes,
      applied: proposal.items.filter((i) => i.status === 'accepted').length,
      open: proposal.items.filter((i) => i.status === 'pending' || i.status === 'blocked').length,
    };
  });
}

/** 只列出全部项都落在挂载范围内的提案：一条指向范围外资源的项本身就泄露了那一侧的结构。 */
export async function listProposals(ctx: Context, scope?: Scope): Promise<Proposal[]> {
  assertScope(scope);
  const all = (await proposalsDoc(ctx).read()).filter(isProposal);
  const mounted = scope?.kinds;
  if (!mounted) return all;
  return all.filter((p) => p.items.every((i) => kindsTouched(ctx, i.mode, i.payload).every((k) => mounted.includes(k))));
}

export async function getProposal(ctx: Context, id: string, scope?: Scope): Promise<Proposal | undefined> {
  return (await listProposals(ctx, scope)).find((p) => p.id === id);
}

export interface DecideInput {
  id: string;
  /** 挂载范围。范围外的提案在这里同样不可见，因此也无法被裁定。 */
  scope?: Scope;
  /** 要接受的项：序号（从 1 起）或项 id。 */
  accept?: readonly (string | number)[];
  reject?: readonly (string | number)[];
  basis?: string;
}

export interface DecideResult {
  proposal: Proposal;
  outcomes: DecideOutcome[];
  /** 全部项处理完毕后，提案归档为决定记录并移出未决列表。 */
  archived?: string;
}

export async function decideProposal(ctx: Context, input: DecideInput): Promise<DecideResult> {
  return withLock(ctx, 'decide', async (ctx) => {
    const proposal = await getProposal(ctx, input.id, input.scope);
    if (!proposal) throw new Error(`提案 ${input.id} 不在未决列表中。已处理完毕的提案归档在 _decisions/ 下。`);
    if (proposal.status !== 'open') throw new Error(`提案 ${input.id} 的状态是 ${proposal.status}，不接受新的裁定。`);

    const reject = resolveRefs(proposal, input.reject ?? []);
    for (const id of reject) {
      const it = proposal.items.find((x) => x.id === id) as ProposalItem;
      it.status = 'rejected';
      it.reason = input.basis ?? '未写明理由';
    }
    const outcomes = [
      ...reject.map((id) => outcomeOf(proposal, id)),
      ...(await runItems(ctx, proposal, resolveRefs(proposal, input.accept ?? []))),
    ];
    const archived = await persist(ctx, proposal);
    return { proposal, outcomes, ...(archived ? { archived } : {}) };
  });
}

/** 序号与项 id 都接受：人用序号，程序用 id。 */
function resolveRefs(p: Proposal, refs: readonly (string | number)[]): string[] {
  return refs.map((r) => {
    if (typeof r === 'number' || /^\d+$/.test(r)) {
      const n = Number(r);
      const hit = p.items[n - 1];
      if (!hit) throw new Error(`序号 ${n} 超出范围（共 ${p.items.length} 项）`);
      return hit.id;
    }
    if (!p.items.some((i) => i.id === r)) throw new Error(`项 ${r} 不在本提案中`);
    return r;
  });
}

const outcomeOf = (p: Proposal, id: string): DecideOutcome => {
  const it = p.items.find((x) => x.id === id) as ProposalItem;
  return { id: it.id, mode: it.mode, status: it.status, ...(it.reason ? { reason: it.reason } : {}) };
};

/**
 * 逐项应用。每一项都先比对基线再执行；前提不成立时该项受阻，不应用，也不使其余各项失败。
 *
 * 已经带有 `applied` 的项直接跳过：数据写入与状态更新之间崩溃时，重试不会重复执行。
 */
async function runItems(ctx: Context, proposal: Proposal, ids: readonly string[]): Promise<DecideOutcome[]> {
  const out: DecideOutcome[] = [];
  for (const id of ids) {
    const it = proposal.items.find((x) => x.id === id);
    if (!it || it.status === 'rejected') continue;
    if (it.applied) {
      it.status = 'accepted';
      out.push({ id: it.id, mode: it.mode, status: 'accepted', note: '此前已经应用，本次跳过' });
      continue;
    }
    const unmet = unmetDependency(it, proposal.items);
    const blocked = unmet ?? declarationChanged(ctx, proposal, kindsTouched(ctx, it.mode, it.payload)) ?? (await precondition(ctx, it));
    if (blocked) {
      it.status = 'blocked';
      it.reason = blocked;
      out.push({ id: it.id, mode: it.mode, status: 'blocked', reason: blocked });
      continue;
    }
    try {
      const applied = await applyItem(ctx, it);
      it.status = 'accepted';
      delete it.reason;
      it.applied = { at: stamp(ctx), ...(applied.ids.length ? { ids: applied.ids } : {}) };
      out.push({ id: it.id, mode: it.mode, status: 'accepted', ...(applied.note ? { note: applied.note } : {}) });
    } catch (e) {
      // 应用失败不使整份提案失败：其余各项互相独立，逐项处理是这一层的全部意义。
      it.status = 'blocked';
      it.reason = e instanceof Blocked || e instanceof Error ? e.message : String(e);
      out.push({ id: it.id, mode: it.mode, status: 'blocked', reason: it.reason });
    }
  }
  return out;
}

/** 写回未决列表；全部项处理完毕时归档为决定记录并移出列表。返回归档的位置。 */
async function persist(ctx: Context, proposal: Proposal): Promise<string | undefined> {
  proposal.status = statusOf(proposal.items);
  const rest = (await proposalsDoc(ctx).read()).filter((p) => p.id !== proposal.id);
  if (proposal.status === 'open') {
    await proposalsDoc(ctx).write([...rest, proposal]);
    return undefined;
  }
  // 先留档，再移出未决列表。顺序相反时，两次写入之间崩溃会让这份提案在两处都不存在，
  // 而它的效果可能已经生效 —— 一次没有任何留痕的写入。
  const at = await ctx.store.decision(`proposal-${proposal.id}`, proposal, stamp(ctx));
  await proposalsDoc(ctx).write(rest);
  return at;
}

/**
 * 作废未决提案。
 *
 * 场合：同一批材料被重新处理，旧提案由新的一份取代。类型声明变更之后的旧提案不在这里作废，
 * 而是在接受时逐项比对声明摘要（`declared`），声明已经改变的项受阻。
 */
export function supersedeProposals(ctx: Context, input: { reason: string; supersededBy?: string; ids?: readonly string[] }): Promise<number> {
  return withLock(ctx, 'supersede proposals', (locked) => supersedeProposalsLocked(locked, input));
}

async function supersedeProposalsLocked(ctx: Context, input: { reason: string; supersededBy?: string; ids?: readonly string[] }): Promise<number> {
  const open = await listProposals(ctx);
  const hit = input.ids ? open.filter((p) => input.ids?.includes(p.id)) : open;
  if (!hit.length) return 0;
  const done = hit.map((p) => ({ ...p, status: 'superseded' as const, reason: input.reason, ...(input.supersededBy ? { supersededBy: input.supersededBy } : {}) }));
  // 同样先留档再移出：顺序相反时崩溃会让这些提案彻底消失，而它们本该有作废的记录。
  for (const p of done) await ctx.store.decision(`proposal-${p.id}`, p, stamp(ctx));
  await proposalsDoc(ctx).write(open.filter((p) => !hit.some((h) => h.id === p.id)));
  return done.length;
}
