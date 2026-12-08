import type { Advisory, Companion } from './companion.js';
import type { Entry } from './entry.js';

/**
 * 文档引用资源的写法，以及按引用读取资源现状的结果形状。
 *
 * 一份文档（教案、工单、报告）引用资源时写成 Markdown 链接：
 *
 * ```text
 * [名称](ref://<kind>/<id>?v=<版本 id>)
 * ```
 *
 * - `id` 是身份，只认它。`kind` 帮助人阅读，也用来核对：与 id 实际所属的 kind 不一致时显式报告。
 * - `v` 可省略，取引用时的版本 id（`ver_` 开头）。读取时据此报告「引用之后记录是否改过」，
 *   并且引用的那一版始终可以取回。不以 `ver_` 开头的值按旧写法视为指纹，只能回答内容是否改过。
 * - 名称是引用时的快照，资源改名后不自动更新；显示时以读取结果的 `title` 为准。
 */

export interface Ref {
  kind?: string;
  id: string;
  /** 引用时的版本 id；旧写法为指纹。 */
  version?: string;
}

const SCHEME = 'ref://';

/** 解析 `ref://<kind>/<id>?v=<version>` 或单独的 id。形状不对时返回 null。 */
export function parseRef(text: string): Ref | null {
  const s = text.trim();
  if (!s.startsWith(SCHEME)) return /^[^\s/?#]+$/.test(s) ? { id: s } : null;
  // 引用中不能有空白：两条引用误拼成一个参数时，第二条会落进 v 的值，必须报形状不对，而不是当作查不到的版本。
  if (/\s/.test(s)) return null;
  const [path, query = ''] = s.slice(SCHEME.length).split('?', 2);
  const parts = path.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const version = new URLSearchParams(query).get('v');
  if (version && /\s/.test(version)) return null;
  return { kind: decodeURIComponent(parts[0]), id: decodeURIComponent(parts[1]), ...(version ? { version } : {}) };
}

/** `ref://<kind>/<id>`，给出 version 时带 `?v=`。 */
export function formatRef(ref: Required<Pick<Ref, 'kind' | 'id'>> & Pick<Ref, 'version'>): string {
  const base = `${SCHEME}${encodeURIComponent(ref.kind)}/${encodeURIComponent(ref.id)}`;
  return ref.version ? `${base}?v=${encodeURIComponent(ref.version)}` : base;
}

/** Markdown 链接 `[名称](ref://…)`。名称中的 `\`、`[`、`]` 转义。 */
export function formatRefLink(name: string, ref: Required<Pick<Ref, 'kind' | 'id'>> & Pick<Ref, 'version'>): string {
  return `[${name.replace(/[\\[\]]/g, (c) => `\\${c}`)}](${formatRef(ref)})`;
}

/**
 * 一条引用的现状。五种状态互斥，判断规则与现行视图（S4）相同：
 *
 * | state | 含义 | 附带 |
 * |---|---|---|
 * | `current` | 在查询日期现行 | 继任者尚未生效时 `pendingSuccessor`，废止尚未生效时 `pendingRetirement` |
 * | `superseded` | 已被取代 | `supersededBy`：取代链上在查询日期已生效的最后一条；多个继任者时为 `successors`，成环时为 `cycle`，均不择一 |
 * | `retired` | 已注销或已过期，没有可用的替代 | |
 * | `not-found` | 本注册表中没有这个 id | |
 * | `out-of-scope` | id 的前缀属于已声明、但不在当前挂载范围的 kind | `kind` |
 *
 * 状态之外还要看两个字段：`conflict`（S2，未裁定时调用方不得自行选择）与 `changed`（现行记录与引用的那一版不同）。
 */
export type RefState = 'current' | 'superseded' | 'retired' | 'not-found' | 'out-of-scope';

export interface ResolvedRef {
  /** 原样带回的输入，便于调用方对应。 */
  ref: string;
  id: string;
  state: RefState;
  kind?: string;
  title?: string;
  fingerprint?: string;
  /** 现行版本 id。历史出现之前写入、尚未再次写入的条目没有。 */
  version?: string;
  /**
   * 现行记录与引用的那一版相比有何不同。`content`：指纹不同；`metadata`：指纹相同，
   * 标题、出处、来源等其他字段不同。记录与引用时相同（例如正文改过又改回）时不出现，
   * 即使现行版本 id 已不是引用的那一个。旧写法（指纹）只能得出 `content`。
   */
  changed?: 'content' | 'metadata';
  /** 引用给出的版本 id 不在这个对象的历史中。无法判断是否改过，不按「未改」处理。 */
  versionNotFound?: true;
  supersededBy?: string;
  /** `supersededBy` 不在当前挂载范围，读取它需要另一个实例。 */
  successorOutOfScope?: true;
  /** 已登记继任者，但在显式给出的查询日期尚未生效。在那之前本条仍是现行。不给日期时不出现。 */
  pendingSuccessor?: string;
  /** 废止无替代在显式给出的查询日期尚未生效：本条在那一天仍是现行，这是废止生效的日期。只是预告。 */
  pendingRetirement?: string;
  successors?: string[];
  /** 取代链成环（存量数据错误），没有可用的继任者。 */
  cycle?: true;
  /** 与其他条目冲突，未裁定。不得自行选择，交由人工建立取代关系或注销其中一条。 */
  conflict?: { with: string[] };
  /** `supersededBy` 不是逐条对应，而是经由所属容器 `via` 的整体取代继承而来。 */
  inherited?: { via: string };
  /**
   * 警示：材料之外的变化，例如条目提及的人员已经变更。内容与状态都没有变，引用仍需复核。
   * 与状态互不排斥。
   */
  advisory?: Advisory[];
  /** 引用写的 kind 与 id 实际所属的 kind 不同。值为实际的 kind。 */
  kindMismatch?: string;
  /** 本条在显式给出的查询日期尚未生效。不给日期时不出现。 */
  notYetEffective?: true;
}

/**
 * 这条引用是否需要处理：不是现行，或者虽然现行，但记录已变、引用的版本查不到、带警示、kind 写错、
 * 冲突未裁定、尚未生效、取代链成环。`pendingSuccessor` 与 `pendingRetirement` 只是预告，不算。
 * 命令行据此决定退出码，流水线据此决定是否通过。
 */
export function needsAttention(r: ResolvedRef): boolean {
  return r.state !== 'current' || !!r.changed || !!r.versionNotFound || !!r.advisory?.length || !!r.kindMismatch
    || !!r.conflict || !!r.notYetEffective || !!r.cycle;
}

/**
 * 由条目、伴随信息与取代链上各条目的伴随信息得出状态。`lookup` 返回范围内的条目及其在查询日期的伴随信息，
 * 范围外返回 undefined。与 `currentView` 的选择规则一致：沿链取已生效的最后一条。
 */
export function refStateOf(
  base: ResolvedRef,
  c: Companion,
  lookup: (id: string) => { entry: Entry; companion: Companion } | undefined,
): ResolvedRef {
  const out: ResolvedRef = { ...base, ...(c.advisory?.length ? { advisory: c.advisory } : {}) };
  if (c.conflictsWith?.length) out.conflict = { with: c.conflictsWith };
  if (c.ambiguousSuccessors?.length) return { ...out, state: 'superseded', successors: c.ambiguousSuccessors };
  const s = c.supersededBy;
  if (s?.cycle) return { ...out, state: 'superseded', cycle: true };
  if (s?.ambiguous?.length) return { ...out, state: 'superseded', successors: s.ambiguous };
  if (s) {
    let chosen: string | undefined;
    for (const id of s.chain) {
      const t = lookup(id);
      if (!t) return { ...out, state: 'superseded', supersededBy: id, successorOutOfScope: true };
      if (t.companion.notYetEffective) break;
      chosen = id;
    }
    // 继任者都未生效：与现行视图一致，本条仍是现行，即使注销标记已经写入。
    if (!chosen) return { ...out, state: 'current', pendingSuccessor: s.chain[0] };
    const target = lookup(chosen)!;
    if (target.companion.retiredWithoutSuccessor) return { ...out, state: 'retired' };
    return { ...out, state: 'superseded', supersededBy: chosen, ...(s.inherited ? { inherited: { via: s.inherited.via } } : {}) };
  }
  if (c.pendingRetirement) return { ...out, state: 'current', pendingRetirement: c.pendingRetirement };
  return c.retiredWithoutSuccessor || c.status === 'retired' ? { ...out, state: 'retired' } : out;
}
