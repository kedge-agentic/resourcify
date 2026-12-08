/**
 * 与后端无关的布局规则：分片与索引行。文件系统与内存实现共用，对象存储实现也将使用。
 *
 * 形态与 `explore` 一致：按 `key` 展开，路径的前几段就是 key 的前几段。
 * 分片路径同时是 `index://<kind>/<路径>.tsv` 的 URI，因此它是契约，不是实现细节。
 */
import { KEY_SEPARATOR } from '../domain/kind.js';
import { compareKey, type Entry } from '../domain/entry.js';

/** 分片深度。ponytail: 固定为 2 层。单个 kind 的 TSV 大到 grep 无法处理时再改为按 kind 声明。 */
const SHARD_DEPTH = 2;

function safe(s: string): string {
  const out = s.replace(/[/\\:*?"<>|\0]/g, '_').replace(/^\.+/, '_');
  return out === '' ? '_' : out;
}

/**
 * key 到分片路径。前两段作为目录与文件名，其余段保留在 key 列中。
 * 段值中的保留字符替换为 `_`，因此两个不同的段值可能落入同一个分片。这是无害的：分片只是桶，完整的 key 在列中。
 */
export function shardOf(key: string): string {
  const parts = key.split(KEY_SEPARATOR).slice(0, SHARD_DEPTH).map(safe);
  return parts.length > 1 ? `${parts.slice(0, -1).join('/')}/${parts.at(-1)}` : parts[0];
}

/** 按分片分桶，桶内按 key 排序。 */
export function byShard(entries: readonly Entry[]): Map<string, Entry[]> {
  const m = new Map<string, Entry[]>();
  for (const e of entries) {
    const s = shardOf(e.key);
    const b = m.get(s);
    if (b) b.push(e);
    else m.set(s, [e]);
  }
  for (const list of m.values()) list.sort(compareKey);
  return m;
}

const INDEX_COLUMNS = ['id', 'key', 'title', 'fingerprint', 'version'] as const;
/** TSV 中的制表符与换行会把一行拆成两行。替换为空格，不做转义：索引供 grep 读取，不供解析器读取。 */
const cell = (s: string): string => s.replace(/[\t\r\n]+/g, ' ');

/** 一个分片的索引文本：第一行是列名，第一列永远是 id，第二列是 key，不包含正文。 */
export function renderIndex(list: readonly Entry[]): string {
  const rows = list.map((e) => INDEX_COLUMNS.map((c) => cell(String(e[c] ?? ''))).join('\t'));
  return `${INDEX_COLUMNS.join('\t')}\n${rows.join('\n')}\n`;
}

export const entriesFile = (kind: string, entries: readonly Entry[], extractorVersion?: string) => ({ schema: 'resourcify/entries/1', kind, extractorVersion, entries });

/** 扩展包给出的相对路径。拒绝绝对路径、反斜杠与 `..` 段，避免写到注册表之外。 */
export function extensionPath(rel: string): string {
  const parts = rel.split('/');
  if (!rel || rel.startsWith('/') || rel.includes('\\') || /^[A-Za-z]:/.test(rel) || parts.some((x) => x === '' || x === '.' || x === '..')) {
    throw new Error(`扩展存储的路径必须是注册表内的相对路径：${rel}`);
  }
  return rel;
}
