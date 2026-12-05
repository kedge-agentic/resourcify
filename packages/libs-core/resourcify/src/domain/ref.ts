/**
 * 文档引用资源的写法，以及按引用读取资源现状的结果形状。
 *
 * 一份文档（教案、工单、报告）引用资源时写成 Markdown 链接：
 *
 * ```text
 * [名称](ref://<kind>/<id>?v=<fingerprint>)
 * ```
 *
 * - `id` 是身份，只认它。`kind` 帮助人阅读，也用来核对：与 id 实际所属的 kind 不一致时显式报告。
 * - `v` 可省略，取引用时的指纹。读取时据此报告「引用之后内容是否改过」。
 * - 名称是引用时的快照，资源改名后不自动更新；显示时以读取结果的 `title` 为准。
 */

export interface Ref {
  kind?: string;
  id: string;
  /** 引用时的指纹。 */
  version?: string;
}

const SCHEME = 'ref://';

/** 解析 `ref://<kind>/<id>?v=<version>` 或单独的 id。形状不对时返回 null。 */
export function parseRef(text: string): Ref | null {
  const s = text.trim();
  if (!s.startsWith(SCHEME)) return /^[^\s/?#]+$/.test(s) ? { id: s } : null;
  const [path, query = ''] = s.slice(SCHEME.length).split('?', 2);
  const parts = path.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const version = new URLSearchParams(query).get('v');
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
 * 一条引用的现状。五种状态互斥，调用方按状态分支，不需要再读伴随信息：
 *
 * | state | 含义 | 附带 |
 * |---|---|---|
 * | `current` | 现行 | |
 * | `superseded` | 已被取代 | `supersededBy`（链末端）；有多个继任者时为 `successors`，不择一 |
 * | `retired` | 已注销，没有替代 | |
 * | `not-found` | 本注册表中没有这个 id | |
 * | `out-of-scope` | 存在于本注册表，但不在当前挂载范围 | `kind` |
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
  /** 引用给出了 version，且与当前指纹不同。 */
  changed?: true;
  supersededBy?: string;
  successors?: string[];
  /** 取代链成环（存量数据错误），没有可用的继任者。 */
  cycle?: true;
  /** 引用写的 kind 与 id 实际所属的 kind 不同。值为实际的 kind。 */
  kindMismatch?: string;
  /** 在查询日期尚未生效。 */
  notYetEffective?: true;
}
