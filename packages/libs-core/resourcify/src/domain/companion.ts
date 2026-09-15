/**
 * 伴随信息与关系：I4、I5、S1 至 S4。
 *
 * 伴随信息不是条目的字段（§6.4）：
 *
 * | | 回答的问题 | 变化时机 |
 * |---|---|---|
 * | 条目 | 这一条是什么 | 材料改变时才变化 |
 * | 伴随信息 | 应当如何对待它 | 材料未变时也会变化（复核、新版发布、发现冲突、外部事实变化） |
 *
 * ## 闭包不缓存
 *
 * 闭包在 `commit` 时整层物化为派生文件，关系变更时整层重算。没有缓存，因此没有失效问题。
 * 代价是关系数量增长到重算成本不可接受时需要重新处理；目前 book-mcp 全库有 1,628 条关系。
 */
import { KEY_SEPARATOR } from './kind.js';
import type { Entry, Provenance } from './entry.js';

/** 三种时效关系。取代与更正必须分开，因为动作不同：整条替换与局部覆盖。 */
export type RelationType = 'supersededBy' | 'correctedBy' | 'conflictsWith';

export interface Relation {
  from: string;
  type: RelationType;
  to: string;
  /** 依据只能是材料上已有的属性，或人工确认。`conflictsWith` 只能由人工建立。 */
  provenance: Provenance;
  /** 依据原文（废止条款、图号、栏目名），供复核。 */
  basis?: string;
}

export interface Advisory {
  /** 附加在哪一条资源上。条目正文不变，指纹不变，对账不受影响。 */
  id: string;
  text: string;
  provenance: Provenance;
  evidence?: string;
  at?: string;
}

/** `retired` 且有出向关系表示被取代；`retired` 且无出向关系表示废止无替代。不新增状态取值。 */
export type Status = 'active' | 'retired';

export interface Marks {
  status?: Record<string, Status>;
  advisory?: Advisory[];
}

/** 随条目一起返回的信息。不得要求调用方另行发起请求。 */
export interface Companion {
  status: Status;
  /** 在查询日期尚未生效。 */
  notYetEffective?: true;
  validity?: unknown;
  /** S1，前向必达。`target` 已是闭包末端（S3），`chain` 是完整链。 */
  supersededBy?: { target: string; chain: string[]; inherited?: { via: string } };
  correctedBy?: string[];
  /** S2，冲突必须显式报告。未裁定时 `resolvedBy` 缺失，调用方不得自行选择。 */
  conflictsWith?: string[];
  resolvedBy?: 'policy' | 'human';
  supersededByPolicy?: string[];
  advisory?: Advisory[];
  /** 已失效且无替代。这是最容易遗漏的一种情况，因为没有任何指针指向它。 */
  retiredWithoutSuccessor?: true;
}

// ---------------------------------------------------------------- S3 · 闭包

export interface Closure {
  /** id 到闭包末端与完整链的映射。A→B→C 时，`A` 直接得到 `C`。 */
  superseded: Record<string, { target: string; chain: string[] }>;
  corrected: Record<string, string[]>;
  conflicts: Record<string, string[]>;
}

export const EMPTY_CLOSURE: Closure = { superseded: {}, corrected: {}, conflicts: {} };

/**
 * 计算传递闭包。不得让调用方沿指针逐跳查询：调用方取得第一跳后即会停止。
 * 出现环时停在入口条目并把环记入链尾：环是错误数据，但静默死循环比错误数据严重得多。
 */
export function buildClosure(relations: readonly Relation[]): Closure {
  const out: Closure = { superseded: {}, corrected: {}, conflicts: {} };
  const next = new Map<string, string>();
  for (const r of relations) {
    if (r.type === 'supersededBy') next.set(r.from, r.to);
    else if (r.type === 'correctedBy') (out.corrected[r.from] ??= []).push(r.to);
    else {
      (out.conflicts[r.from] ??= []).push(r.to); // 无向关系，两侧都记录
      (out.conflicts[r.to] ??= []).push(r.from);
    }
  }
  for (const from of next.keys()) {
    const chain: string[] = [];
    const seen = new Set<string>([from]);
    let cur = from;
    for (;;) {
      const nx = next.get(cur);
      if (!nx || seen.has(nx)) break;
      chain.push(nx);
      seen.add(nx);
      cur = nx;
    }
    if (chain.length) out.superseded[from] = { target: chain[chain.length - 1], chain };
  }
  return out;
}

// ---------------------------------------------------------------- I4 · 组装

/** key 的祖先链，由近及远。`a/b/c` 的祖先是 `a/b` 与 `a`。 */
function ancestorKeys(key: string): string[] {
  const parts = key.split(KEY_SEPARATOR);
  const out: string[] = [];
  for (let n = parts.length - 1; n >= 1; n -= 1) out.push(parts.slice(0, n).join(KEY_SEPARATOR));
  return out;
}

export interface CompanionContext {
  closure: Closure;
  marks: Marks;
  /** key 到条目的映射，用于计算祖先被整体取代时的继承（S3 第二段）。 */
  byKey: ReadonlyMap<string, Entry>;
  /** 该 kind 是否允许按策略裁定冲突。`none` 表示一律交由人工裁定。 */
  conflictPolicy?: 'latest-effective' | 'none';
  /** 用于判断 `validity` 是否已过期或尚未生效。 */
  asOf?: string;
}

export const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * 组装一条条目的伴随信息。这是 I4 的实现位置：serve 层任何返回条目的操作
 * 都必须调用它，并把结果放入同一个返回中。
 */
export function companionOf(entry: Entry, ctx: CompanionContext): Companion {
  const c: Companion = { status: ctx.marks.status?.[entry.id] ?? 'active' };
  const validity = (entry.data as { validity?: unknown } | undefined)?.validity;
  if (validity) c.validity = validity;

  const sup = ctx.closure.superseded[entry.id];
  if (sup) c.supersededBy = { target: sup.target, chain: sup.chain };
  else {
    // S3 第二段：自身没有出向关系，但祖先被整体取代时也必须报告，并标明这是继承。
    for (const ak of ancestorKeys(entry.key)) {
      const anc = ctx.byKey.get(ak);
      const asup = anc && ctx.closure.superseded[anc.id];
      if (asup) {
        c.supersededBy = { target: asup.target, chain: asup.chain, inherited: { via: anc.id } };
        break;
      }
    }
  }

  const cor = ctx.closure.corrected[entry.id];
  if (cor?.length) c.correctedBy = cor;

  const con = ctx.closure.conflicts[entry.id];
  if (con?.length) {
    c.conflictsWith = con;
    // S2 允许一个例外，代价是披露：策略选中一条时必须标记 resolvedBy: policy，并列出被压下的对端。
    if (ctx.conflictPolicy === 'latest-effective') {
      c.resolvedBy = 'policy';
      c.supersededByPolicy = con;
    }
  }

  const adv = (ctx.marks.advisory ?? []).filter((a) => a.id === entry.id);
  if (adv.length) c.advisory = adv;

  const at = ctx.asOf ?? today();
  const v = validity as { from?: string; to?: string | null } | undefined;
  if (v?.from && v.from > at) c.notYetEffective = true;
  const expired = !!v?.to && v.to < at;
  if ((expired || c.status === 'retired') && !c.supersededBy) c.retiredWithoutSuccessor = true;
  return c;
}

// ---------------------------------------------------------------- S4 · 现行视图

export interface ViewItem {
  /** 这一位置上现在应当照做的条目。被取代时它已经是目标，不是原条目。 */
  entry: Entry;
  companion: Companion;
  /** 原来在这一位置上的条目。只有发生过替换时才有。 */
  replaces?: string;
  note?: string;
}

export interface CurrentView {
  container: { entry: Entry; companion: Companion };
  asOf: string;
  items: ViewItem[];
  /** 已废止且无替代的条目：移除并留下一条记录。 */
  removed: Array<{ id: string; key: string; reason: string }>;
}

/** 直接下级，按 `key` 的层级判断。`key` 是位置轴，因此层级由它决定。 */
export function directChildren(container: Entry, all: readonly Entry[]): Entry[] {
  const prefix = `${container.key}${KEY_SEPARATOR}`;
  return all
    .filter((e) => e.key.startsWith(prefix) && !e.key.slice(prefix.length).includes(KEY_SEPARATOR))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * S4，现行视图由服务方组装。让 Agent 自行组装，它会组装错误，且不知道自己组装错误。
 * 一条限制：跨层级替换时，新容器作为整体放在旧位置返回，不与旧容器的其余子项交错。
 */
export function currentView(container: Entry, all: readonly Entry[], ctx: CompanionContext): CurrentView {
  const byId = new Map(all.map((e) => [e.id, e]));
  const asOf = ctx.asOf ?? today();
  const items: ViewItem[] = [];
  const removed: CurrentView['removed'] = [];

  for (const child of directChildren(container, all)) {
    const comp = companionOf(child, { ...ctx, asOf });
    if (comp.supersededBy) {
      const target = byId.get(comp.supersededBy.target);
      if (!target) {
        // I5：指向挂载范围外的目标时必须显式报告，不静默沿用旧条目。
        removed.push({ id: child.id, key: child.key, reason: `被 ${comp.supersededBy.target} 取代，但目标不在本挂载范围内` });
        continue;
      }
      const targetCompanion = companionOf(target, { ...ctx, asOf });
      if (targetCompanion.notYetEffective || targetCompanion.retiredWithoutSuccessor) {
        removed.push({ id: child.id, key: child.key, reason: '替代资源在查询日期尚未生效或已失效' });
        continue;
      }
      items.push({
        entry: target,
        companion: targetCompanion,
        replaces: child.id,
        note: comp.supersededBy.inherited ? `所属 ${comp.supersededBy.inherited.via} 已被整体取代。这是继承关系，不是逐条对应。` : undefined,
      });
      continue;
    }
    if (comp.notYetEffective || comp.retiredWithoutSuccessor) {
      removed.push({ id: child.id, key: child.key, reason: comp.notYetEffective ? '资源在查询日期尚未生效' : '已废止且无替代' });
      continue;
    }
    items.push({ entry: child, companion: comp });
  }
  return { container: { entry: container, companion: companionOf(container, { ...ctx, asOf }) }, asOf, items, removed };
}

// ---------------------------------------------------------------- 写入时的两条规则

/**
 * 写入时已注销的条目必须保留。`id` 永不复用，已经发出的引用仍然指向它：删除之后
 * `get` 返回 not-found，引用方看到的是「从未存在」，而不是「已被取代，应改用 X」。
 */
export function withRetired(resolved: readonly Entry[], committed: readonly Entry[], status: Readonly<Record<string, Status>> = {}): Entry[] {
  const live = new Set(resolved.map((e) => e.id));
  return [...resolved, ...committed.filter((e) => status[e.id] === 'retired' && !live.has(e.id))];
}

/** 索引中只包含 active 的条目。探索不应遇到已废止的条目；已注销的条目仍可按 id 取得。 */
export function indexable(entries: readonly Entry[], status: Readonly<Record<string, Status>> = {}): Entry[] {
  return entries.filter((e) => status[e.id] !== 'retired');
}
