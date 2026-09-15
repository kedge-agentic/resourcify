/**
 * 伴随信息与关系 —— I4 / I5 / S1–S4。
 *
 * **伴随信息不是条目的字段**(§6.4):
 *
 * | | 回答 | 什么时候变 |
 * |---|---|---|
 * | 条目 | 这一条**是什么** | 材料改了才变 |
 * | 伴随信息 | 你该**怎么对待它** | 材料没变也会变(复核一遍、新版发布、发现冲突、外部事实变了) |
 *
 * ## 闭包不缓存
 *
 * 闭包在 `commit` 时整层物化成派生文件,关系一变就整层重算。没有缓存,就没有失效问题。
 * 代价是关系多到重算不起时要重开这道题;今天 book-mcp 全仓 1,628 条边。
 */
import { KEY_SEPARATOR } from './kind.js';
import type { Entry, Provenance } from './entry.js';

/** 三种时效关系。取代与更正必须分开,因为**动作不同**:整条换掉 vs 局部覆盖。 */
export type RelationType = 'supersededBy' | 'correctedBy' | 'conflictsWith';

export interface Relation {
  from: string;
  type: RelationType;
  to: string;
  /** 依据只能是材料上已有的属性,或人工确认。`conflictsWith` **只能由人建边**。 */
  provenance: Provenance;
  /** 依据原文(废止条款、图号、栏目名),供复核。 */
  basis?: string;
}

export interface Advisory {
  /** 挂在哪条资源上。条目正文一字不动,指纹不变,对账不受影响。 */
  id: string;
  text: string;
  provenance: Provenance;
  evidence?: string;
  at?: string;
}

/** `retired` + 出边 = 被取代;`retired` 无出边 = 消失。**不新增状态取值。** */
export type Status = 'active' | 'retired';

export interface Marks {
  status?: Record<string, Status>;
  advisory?: Advisory[];
}

/** 随条目返回的那一坨。**不得要求调用方另发请求。** */
export interface Companion {
  status: Status;
  /** 在查询日期尚未生效。 */
  notYetEffective?: true;
  validity?: unknown;
  /** S1 · 前向必达。`target` 已是闭包末端(S3),`chain` 是完整链。 */
  supersededBy?: { target: string; chain: string[]; inherited?: { via: string } };
  correctedBy?: string[];
  /** S2 · 冲突出声。未裁定时 `resolvedBy` 缺失,调用方**不能自己选**。 */
  conflictsWith?: string[];
  resolvedBy?: 'policy' | 'human';
  supersededByPolicy?: string[];
  advisory?: Advisory[];
  /** 已失效且无替代 —— 今天最容易漏的一种,因为没有任何指针会指向它。 */
  retiredWithoutSuccessor?: true;
}

// ---------------------------------------------------------------- S3 · 闭包

export interface Closure {
  /** id → 闭包末端 + 完整链。A→B→C 时 `A` 直接给 `C`。 */
  superseded: Record<string, { target: string; chain: string[] }>;
  corrected: Record<string, string[]>;
  conflicts: Record<string, string[]>;
}

export const EMPTY_CLOSURE: Closure = { superseded: {}, corrected: {}, conflicts: {} };

/**
 * 算传递闭包。**不得让调用方循环跟指针** —— 它拿到第一跳就会停。
 * 成环时停在入口那一条并把环记进链尾:环是坏数据,但静默死循环比坏数据糟得多。
 */
export function buildClosure(relations: readonly Relation[]): Closure {
  const out: Closure = { superseded: {}, corrected: {}, conflicts: {} };
  const next = new Map<string, string>();
  for (const r of relations) {
    if (r.type === 'supersededBy') next.set(r.from, r.to);
    else if (r.type === 'correctedBy') (out.corrected[r.from] ??= []).push(r.to);
    else {
      (out.conflicts[r.from] ??= []).push(r.to); // 无向:两边都记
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

/** key 的祖先链,由近及远。`a/b/c` → `a/b`、`a`。 */
function ancestorKeys(key: string): string[] {
  const parts = key.split(KEY_SEPARATOR);
  const out: string[] = [];
  for (let n = parts.length - 1; n >= 1; n -= 1) out.push(parts.slice(0, n).join(KEY_SEPARATOR));
  return out;
}

export interface CompanionContext {
  closure: Closure;
  marks: Marks;
  /** key → 条目,用来算**祖先被整体取代**的继承(S3 第二段)。 */
  byKey: ReadonlyMap<string, Entry>;
  /** 这一 kind 允不允许策略裁定冲突。`none` = 一律等人。 */
  conflictPolicy?: 'latest-effective' | 'none';
  /** 判断 `validity` 过没过、到没到。 */
  asOf?: string;
}

export const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * 把一条条目的伴随信息组装出来。**这是 I4 的落点** —— serve 层任何返回条目的操作
 * 都要调它,并把结果放进**同一个返回**。
 */
export function companionOf(entry: Entry, ctx: CompanionContext): Companion {
  const c: Companion = { status: ctx.marks.status?.[entry.id] ?? 'active' };
  const validity = (entry.data as { validity?: unknown } | undefined)?.validity;
  if (validity) c.validity = validity;

  const sup = ctx.closure.superseded[entry.id];
  if (sup) c.supersededBy = { target: sup.target, chain: sup.chain };
  else {
    // S3 第二段:自己没有出边,但**祖先被整体取代**时也要出声,并标明这是「继承」。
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
    // S2 · 允许一个例外,**代价是披露**:策略选中一条时必须标 resolvedBy: policy 并列出被压下的对端。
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
  /** 这一位上**现在该照做的**那一条。被取代时它已经是目标,不是原条目。 */
  entry: Entry;
  companion: Companion;
  /** 原来在这一位的是谁。只有被换过时才有。 */
  replaces?: string;
  note?: string;
}

export interface CurrentView {
  container: { entry: Entry; companion: Companion };
  asOf: string;
  items: ViewItem[];
  /** 已废止且无替代的:**移除并留一条记录**。 */
  removed: Array<{ id: string; key: string; reason: string }>;
}

/** 直接下级 —— 按 `key` 的层级。`key` 是位置轴,所以层级就是它。 */
export function directChildren(container: Entry, all: readonly Entry[]): Entry[] {
  const prefix = `${container.key}${KEY_SEPARATOR}`;
  return all
    .filter((e) => e.key.startsWith(prefix) && !e.key.slice(prefix.length).includes(KEY_SEPARATOR))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * S4 · **现行视图由服务方拼。** 让 agent 自己拼,它会拼错,而且不知道自己拼错了。
 * 一条限制:**跨层级替换时,新容器作为整体放在旧位置返回**,不与旧容器的其余子项交错。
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
        // I5:指到挂载范围外的目标要出声,不静默沿用旧的。
        removed.push({ id: child.id, key: child.key, reason: `被 ${comp.supersededBy.target} 取代,但目标不在本挂载范围内` });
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
        note: comp.supersededBy.inherited ? `所属 ${comp.supersededBy.inherited.via} 已被整体取代 —— 这是**继承**,不是逐条对应` : undefined,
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

// ---------------------------------------------------------------- 写盘的两条规则

/**
 * 写盘时**已注销的要留下来**。`id` 永不复用,外面已经发出去的引用还指着它:冲掉之后
 * `get` 返回 not-found,引用方看到的是「从来不存在」,而不是「已被取代,改用 X」。
 */
export function withRetired(resolved: readonly Entry[], committed: readonly Entry[], status: Readonly<Record<string, Status>> = {}): Entry[] {
  const live = new Set(resolved.map((e) => e.id));
  return [...resolved, ...committed.filter((e) => status[e.id] === 'retired' && !live.has(e.id))];
}

/** **索引里只有 active。** 探索不该撞上已废止的;已注销的仍然按 id 取得到。 */
export function indexable(entries: readonly Entry[], status: Readonly<Record<string, Status>> = {}): Entry[] {
  return entries.filter((e) => status[e.id] !== 'retired');
}
