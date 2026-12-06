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
import { compareKey, type Entry, type EntryIndex, type Provenance } from './entry.js';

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
  /** 裁定或写入的时刻。 */
  at?: string;
  /**
   * 警示从哪一天起成立，通常是所依据的事实生效之日。查询日期早于它时不返回：
   * 那时材料上写的仍然是对的。缺少时视为一直成立。
   */
  from?: string;
  /** 所依据的事实 id。事实之后被取代或撤回时，据此找到受影响的警示。 */
  fact?: string;
}

/** `retired` 且有出向关系表示被取代；`retired` 且无出向关系表示废止无替代。不新增状态取值。 */
export type Status = 'active' | 'retired';

export interface Marks {
  status?: Record<string, Status>;
  advisory?: Advisory[];
  /**
   * 裁定为 `keep` 的条目：保留为现行条目。新批中找不到它的位置时，对账把它原样带入，
   * 不再判为无法配对。理由与裁定人一并保存。
   */
  /** 裁定为 keep 的条目。`staging` 是裁定时那一批的 staging 指纹，keep 只对这一批有效。 */
  kept?: Record<string, { reason: string; by?: string; at?: string; staging?: string }>;
  /**
   * 明确裁定为「废止且无替代」的条目。它的容器即使被整体取代，它也不继承这一取代：
   * 负责人已经说明这一条没有去向，继承会把它指向一个并不承担它的单元。
   * 没有这一标记的已注销条目，仍按容器继承（S3）。
   */
  noSuccessor?: Record<string, { reason?: string; by?: string; at?: string }>;
}

/** 取代链。`cycle` 表示链成环；`ambiguous` 表示链在某一处有多个继任者，在那里停下。两者都需要人工裁定。 */
export interface Supersession {
  target: string;
  chain: string[];
  cycle?: true;
  ambiguous?: string[];
}

/** 随条目一起返回的信息。不得要求调用方另行发起请求。 */
export interface Companion {
  status: Status;
  /** 在查询日期尚未生效。 */
  notYetEffective?: true;
  validity?: unknown;
  /** `validity` 不是条目自己的，而是读自这几条来源。 */
  validityVia?: string[];
  /** 各来源记录的生效期不一致。不择一，也不据此判断是否生效，交由人工裁定。 */
  validityConflict?: string[];
  /** S1，前向必达。`target` 已是闭包末端（S3），`chain` 是完整链。成环或有歧义时显式标出。 */
  supersededBy?: Supersession & { inherited?: { via: string } };
  /** 同一条目有多个直接继任者（存量数据中的错误）。不择一，全部列出，等待人工裁定。 */
  ambiguousSuccessors?: string[];
  correctedBy?: string[];
  /** S2，冲突必须显式报告。未裁定时 `resolvedBy` 缺失，调用方不得自行选择。 */
  conflictsWith?: string[];
  resolvedBy?: 'policy';
  /** 策略选中本条时，被压下的对端。 */
  supersededByPolicy?: string[];
  /** 策略未选中本条时，选中的那一条。 */
  policyWinner?: string;
  advisory?: Advisory[];
  /** 已失效且无替代。这是最容易遗漏的一种情况，因为没有任何指针指向它。 */
  retiredWithoutSuccessor?: true;
}

// ---------------------------------------------------------------- S3 · 闭包

export interface Closure {
  /** id 到闭包末端与完整链的映射。A→B→C 时，`A` 直接得到 `C`。 */
  superseded: Record<string, Supersession>;
  /** 有多个直接继任者的条目。不进入 `superseded`：任何一个都不能代替另一个。 */
  ambiguous: Record<string, string[]>;
  corrected: Record<string, string[]>;
  conflicts: Record<string, string[]>;
}

export const EMPTY_CLOSURE: Closure = { superseded: {}, ambiguous: {}, corrected: {}, conflicts: {} };

/**
 * 计算传递闭包。不得让调用方沿指针逐跳查询：调用方取得第一跳后即会停止。
 *
 * 环与多个继任者都是错误数据，写入路径会拒绝它们（`assertSupersession`）。存量数据中已经
 * 存在时，这里不静默截断也不择一：环把回到的条目记入链尾并标记 `cycle`，多个继任者全部列出。
 */
export function buildClosure(relations: readonly Relation[]): Closure {
  const out: Closure = { superseded: {}, ambiguous: {}, corrected: {}, conflicts: {} };
  const next = new Map<string, string[]>();
  for (const r of relations) {
    if (r.type === 'supersededBy') {
      const list = next.get(r.from) ?? [];
      if (!list.includes(r.to)) list.push(r.to);
      next.set(r.from, list);
    } else if (r.type === 'correctedBy') (out.corrected[r.from] ??= []).push(r.to);
    else {
      (out.conflicts[r.from] ??= []).push(r.to); // 无向关系，两侧都记录
      (out.conflicts[r.to] ??= []).push(r.from);
    }
  }
  for (const [from, tos] of next) {
    if (tos.length > 1) {
      out.ambiguous[from] = [...tos];
      continue;
    }
    const chain: string[] = [];
    const seen = new Set<string>([from]);
    let cur = from;
    let cycle = false;
    let ambiguous: string[] | undefined;
    for (;;) {
      const nx = next.get(cur);
      if (!nx) break;
      if (nx.length > 1) {
        ambiguous = [...nx];
        break;
      }
      chain.push(nx[0]);
      if (seen.has(nx[0])) {
        cycle = true;
        break;
      }
      seen.add(nx[0]);
      cur = nx[0];
    }
    out.superseded[from] = { target: chain[chain.length - 1], chain, ...(cycle ? { cycle: true as const } : {}), ...(ambiguous ? { ambiguous } : {}) };
  }
  return out;
}

/**
 * 写入一条取代关系之前的检查：目标必须存在、不能有第二个继任者、不能成环。
 * 三者都无法自动决定，因此一律拒绝并说明原因，由人工处理。
 */
export function assertSupersession(relations: readonly Relation[], from: string, to: string, exists: (id: string) => boolean): void {
  if (!exists(to)) throw new Error(`取代目标 ${to} 不存在。请核对 id。`);
  if (from === to) throw new Error(`${from} 不能取代自身：这会形成一个环。`);
  const others = relations.filter((r) => r.type === 'supersededBy' && r.from === from && r.to !== to).map((r) => r.to);
  if (others.length) throw new Error(`${from} 已有继任者 ${others.join('、')}。同一条目只能有一个继任者；如确需更换，请先撤销原有关系。`);
  const next = new Map(relations.filter((r) => r.type === 'supersededBy').map((r) => [r.from, r.to]));
  const seen = new Set<string>();
  for (let cur: string | undefined = to; cur && !seen.has(cur); cur = next.get(cur)) {
    if (cur === from) throw new Error(`${from} → ${to} 会形成一个环：${to} 沿取代链回到 ${from}。`);
    seen.add(cur);
  }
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
  /** 范围内的条目。祖先继承按「容器 kind + key」查找，冲突策略按 id 读取对端的生效期。 */
  entries: EntryIndex;
  /** 哪几种 kind 可以作为某一 kind 的容器，通常取 `Kinds.containerKinds`。 */
  containerKinds: (kind: string) => readonly string[];
  /** 该 kind 是否允许按策略裁定冲突。`none` 表示一律交由人工裁定。 */
  conflictPolicy?: 'latest-effective' | 'none';
  /** 用于判断 `validity` 是否已过期或尚未生效。 */
  asOf?: string;
  /**
   * 来源条目上记录的生效期，不受挂载范围限制。单元自己没有生效期时从它的来源读取：
   * 规程上的一个步骤在规程施行之日生效，这个日期印在规程上，不在步骤上。
   */
  sourceValidity?: (sourceId: string) => Validity | undefined;
}

export interface Validity { from?: string | null; to?: string | null; basis?: string | null }

export const today = (): string => new Date().toISOString().slice(0, 10);

const ownValidity = (e: Entry | undefined) => (e?.data as { validity?: Validity } | undefined)?.validity;
const dated = (v: Validity | undefined): v is Validity => !!v && (!!v.from || !!v.to);

/**
 * 条目的生效期。条目自己记录了日期时用自己的；否则读取各来源上记录的日期。
 * 只读取记录，不推测：来源都没有日期时没有生效期；各来源的日期不一致时报告冲突，不择一。
 */
export function validityOf(e: Entry | undefined, ctx: Pick<CompanionContext, 'entries' | 'sourceValidity'>): { validity?: Validity; via?: string[]; conflict?: string[] } {
  if (!e) return {};
  const own = ownValidity(e);
  if (dated(own)) return { validity: own };
  const ids = [...new Set((e.sources ?? []).map((x) => x.sourceId))];
  const hits = ids
    .map((id) => ({ id, v: ctx.sourceValidity?.(id) ?? ownValidity(ctx.entries.byId.get(id)) }))
    .filter((x): x is { id: string; v: Validity } => dated(x.v));
  if (!hits.length) return own ? { validity: own } : {};
  if (new Set(hits.map((x) => `${x.v.from ?? ''}|${x.v.to ?? ''}`)).size > 1) return { conflict: hits.map((x) => x.id) };
  return { validity: hits[0].v, via: hits.map((x) => x.id) };
}

/**
 * `latest-effective`：在查询日期已生效的各方中取生效日期最晚的一条。任何一方缺少生效日期、
 * 对端不在范围内、或最晚日期并列时，无法按策略决定，返回 `undefined`，冲突保持未裁定。
 */
function policyWinner(self: Entry, peers: readonly string[], ctx: CompanionContext, at: string): string | undefined {
  const dated = [self.id, ...peers].map((id) => ({ id, from: validityOf(ctx.entries.byId.get(id), ctx).validity?.from ?? null }));
  if (dated.some((d) => !d.from)) return undefined;
  const live = dated.filter((d) => (d.from as string) <= at).sort((a, b) => ((a.from as string) < (b.from as string) ? 1 : -1));
  if (!live.length || (live[1] && live[1].from === live[0].from)) return undefined;
  return live[0].id;
}

/** 一级容器的摘要。 */
export interface ContainerRef { kind: string; id: string; key: string; title: string }

/**
 * 条目的各级容器，由近及远。Agent 据此向上移动：从一条陈述到它所在的节，再到章。
 * 只在 `kinds` 中按「kind + key」查找，`kinds` 由调用方从 fields 声明得出；
 * 不在挂载范围内的容器不在 `entries` 中，因此不列出。同一层有多个命中时全部列出，不择一。
 */
export function containersOf(entry: Entry, entries: EntryIndex, kinds: readonly string[]): ContainerRef[] {
  return ancestorKeys(entry.key).flatMap((ak) =>
    kinds.map((k) => entries.at(k, ak)).filter((a): a is Entry => !!a).map((a) => ({ kind: a.kind, id: a.id, key: a.key, title: a.title })),
  );
}

/** 祖先被整体取代时的继承（S3 第二段）。只在容器 kind 中查找；同一层有多个候选时不择一。 */
function inheritedOf(entry: Entry, ctx: CompanionContext): Pick<Companion, 'supersededBy' | 'ambiguousSuccessors'> | undefined {
  for (const ak of ancestorKeys(entry.key)) {
    const hits = ctx.containerKinds(entry.kind)
      .map((k) => ctx.entries.at(k, ak))
      .filter((a): a is Entry => !!a && !!(ctx.closure.superseded[a.id] || ctx.closure.ambiguous[a.id]));
    if (!hits.length) continue;
    const only = hits.length === 1 ? ctx.closure.superseded[hits[0].id] : undefined;
    if (only) return { supersededBy: { ...only, inherited: { via: hits[0].id } } };
    return { ambiguousSuccessors: hits.flatMap((a) => ctx.closure.ambiguous[a.id] ?? [ctx.closure.superseded[a.id].target]) };
  }
  return undefined;
}

/**
 * 组装一条条目的伴随信息。这是 I4 的实现位置：serve 层任何返回条目的操作
 * 都必须调用它，并把结果放入同一个返回中。
 */
export function companionOf(entry: Entry, ctx: CompanionContext): Companion {
  const c: Companion = { status: ctx.marks.status?.[entry.id] ?? 'active' };
  const { validity, via, conflict } = validityOf(entry, ctx);
  if (validity) c.validity = validity;
  if (via) c.validityVia = via;
  if (conflict) c.validityConflict = conflict;
  const at = ctx.asOf ?? today();

  const sup = ctx.closure.superseded[entry.id];
  const amb = ctx.closure.ambiguous[entry.id];
  if (sup) c.supersededBy = { ...sup };
  else if (amb) c.ambiguousSuccessors = [...amb];
  else if (!ctx.marks.noSuccessor?.[entry.id]) Object.assign(c, inheritedOf(entry, ctx));

  const cor = ctx.closure.corrected[entry.id];
  if (cor?.length) c.correctedBy = cor;

  const con = ctx.closure.conflicts[entry.id];
  if (con?.length) {
    c.conflictsWith = con;
    // S2 允许一个例外，代价是披露：策略选中一条时标记 resolvedBy: policy，并列出被压下的对端。
    const winner = ctx.conflictPolicy === 'latest-effective' ? policyWinner(entry, con, ctx, at) : undefined;
    if (winner) {
      c.resolvedBy = 'policy';
      if (winner === entry.id) c.supersededByPolicy = con;
      else c.policyWinner = winner;
    }
  }

  const adv = (ctx.marks.advisory ?? []).filter((a) => a.id === entry.id && (!a.from || a.from <= at));
  if (adv.length) c.advisory = adv;

  if (validity?.from && validity.from > at) c.notYetEffective = true;
  const expired = !!validity?.to && validity.to < at;
  if ((expired || c.status === 'retired') && !c.supersededBy && !c.ambiguousSuccessors) c.retiredWithoutSuccessor = true;
  return c;
}

// ---------------------------------------------------------------- S4 · 现行视图

export interface ViewItem {
  /** 这一位置上现在应当照做的条目。被取代时它已经是目标，不是原条目。 */
  entry: Entry;
  companion: Companion;
  /** 原来在这一位置上的条目。只有发生过替换时才有。 */
  replaces?: string;
  /** 同一目标替换的其余条目（容器被整体取代时，多个子项继承同一个目标）。目标只出现一次。 */
  alsoReplaces?: string[];
  note?: string;
}

export interface CurrentView {
  container: { entry: Entry; companion: Companion };
  asOf: string;
  items: ViewItem[];
  /** 已废止且无替代的条目：移除并留下一条记录。 */
  removed: Array<{ id: string; key: string; reason: string }>;
}

/** 直接下级，按 `key` 的层级判断，且只取以容器的 kind 为容器 kind 的条目。 */
export function directChildren(container: Entry, all: readonly Entry[], containerKinds: (kind: string) => readonly string[]): Entry[] {
  const prefix = `${container.key}${KEY_SEPARATOR}`;
  return all
    .filter((e) => e.key.startsWith(prefix) && !e.key.slice(prefix.length).includes(KEY_SEPARATOR) && containerKinds(e.kind).includes(container.kind))
    .sort(compareKey);
}

/**
 * S4，现行视图由服务方组装。让 Agent 自行组装，它会组装错误，且不知道自己组装错误。
 *
 * 被取代的条目沿取代链前进到查询日期已生效的最后一条；继任者尚未生效时，现行的仍是原条目。
 * 成环或有多个继任者时不替换，原条目留在原位并附说明。
 * 一条限制：跨层级替换时，新容器作为整体放在旧位置返回，不与旧容器的其余子项交错。
 */
export function currentView(container: Entry, all: readonly Entry[], ctx: CompanionContext): CurrentView {
  const asOf = ctx.asOf ?? today();
  const at = { ...ctx, asOf };
  const items: ViewItem[] = [];
  const placed = new Map<string, ViewItem>();
  const removed: CurrentView['removed'] = [];
  const place = (item: ViewItem) => {
    const hit = placed.get(item.entry.id);
    if (!hit) {
      placed.set(item.entry.id, item);
      items.push(item);
    } else if (item.replaces) {
      if (!hit.replaces) hit.replaces = item.replaces;
      else (hit.alsoReplaces ??= []).push(item.replaces);
    }
  };

  for (const child of directChildren(container, all, ctx.containerKinds)) {
    const comp = companionOf(child, at);
    if (comp.ambiguousSuccessors) {
      place({ entry: child, companion: comp, note: `存在多个继任者（${comp.ambiguousSuccessors.join('、')}），未经裁定，不自动选择。` });
      continue;
    }
    const s = comp.supersededBy;
    if (s?.cycle || s?.ambiguous) {
      place({ entry: child, companion: comp, note: s.cycle ? `取代关系成环（${s.chain.join(' → ')}），未经裁定，不自动选择。` : `取代链在 ${s.chain[s.chain.length - 1]} 处有多个继任者，未经裁定，不自动选择。` });
      continue;
    }
    if (s) {
      let chosen: Entry = child;
      let outside: string | undefined;
      for (const id of s.chain) {
        const t = ctx.entries.byId.get(id);
        if (!t) {
          outside = id;
          break;
        }
        if (companionOf(t, at).notYetEffective) break;
        chosen = t;
      }
      if (outside) {
        // I5：指向挂载范围外的目标时必须显式报告，不静默沿用旧条目。
        removed.push({ id: child.id, key: child.key, reason: `被 ${outside} 取代，但目标不在本挂载范围内` });
        continue;
      }
      if (chosen !== child) {
        const targetCompanion = companionOf(chosen, at);
        if (targetCompanion.retiredWithoutSuccessor) {
          removed.push({ id: child.id, key: child.key, reason: '替代资源在查询日期已失效' });
          continue;
        }
        place({
          entry: chosen,
          companion: targetCompanion,
          replaces: child.id,
          note: s.inherited ? `所属 ${s.inherited.via} 已被整体取代。这是继承关系，不是逐条对应。` : undefined,
        });
        continue;
      }
      if (comp.notYetEffective) {
        removed.push({ id: child.id, key: child.key, reason: '资源在查询日期尚未生效' });
        continue;
      }
      place({ entry: child, companion: comp, note: `继任者 ${s.chain[0]} 在查询日期尚未生效，现行的仍是本条。` });
      continue;
    }
    if (comp.notYetEffective || comp.retiredWithoutSuccessor) {
      removed.push({ id: child.id, key: child.key, reason: comp.notYetEffective ? '资源在查询日期尚未生效' : '已废止且无替代' });
      continue;
    }
    place({ entry: child, companion: comp });
  }
  return { container: { entry: container, companion: companionOf(container, at) }, asOf, items, removed };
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
