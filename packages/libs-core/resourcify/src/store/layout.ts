/**
 * 与后端无关的布局规则:分片与索引行。**文件系统与内存实现共用,对象存储也会用。**
 *
 * 形态就是 `explore` 那一套:按 `key` 铺开,路径的前几段就是 key 的前几段。
 * 分片路径同时是 `index://<kind>/<路径>.tsv` 的 URI,所以它是契约,不是实现细节。
 */
import { KEY_SEPARATOR } from '../domain/kind.js';
import type { Entry } from '../domain/entry.js';

/** 分片深度。ponytail: 写死 2 层 —— 单个 kind 的 TSV 大到 grep 不动时再改成按 kind 声明。 */
const SHARD_DEPTH = 2;

function safe(s: string): string {
  const out = s.replace(/[/\\:*?"<>|\0]/g, '_').replace(/^\.+/, '_');
  return out === '' ? '_' : out;
}

/**
 * key → 分片路径。前两段做目录与文件名,**剩下的段留在 key 列里**。
 * 段值里的保留字符换成 `_`,所以两个不同的段值可能落进同一个分片 —— 无害:分片只是桶,全 key 在列里。
 */
export function shardOf(key: string): string {
  const parts = key.split(KEY_SEPARATOR).slice(0, SHARD_DEPTH).map(safe);
  return parts.length > 1 ? `${parts.slice(0, -1).join('/')}/${parts.at(-1)}` : parts[0];
}

/** 按分片分桶,桶内按 key 排序。 */
export function byShard(entries: readonly Entry[]): Map<string, Entry[]> {
  const m = new Map<string, Entry[]>();
  for (const e of entries) {
    const s = shardOf(e.key);
    const b = m.get(s);
    if (b) b.push(e);
    else m.set(s, [e]);
  }
  for (const list of m.values()) list.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return m;
}

const INDEX_COLUMNS = ['id', 'key', 'title', 'fingerprint'] as const;
/** TSV 里制表符与换行会把一行拆成两行 —— 换成空格,不转义(索引是给 grep 读的,不是给解析器)。 */
const cell = (s: string): string => s.replace(/[\t\r\n]+/g, ' ');

/** 一个分片的索引文本:第一行列名,第一列永远是 id,第二列 key,正文不在里面。 */
export function renderIndex(list: readonly Entry[]): string {
  const rows = list.map((e) => INDEX_COLUMNS.map((c) => cell(String(e[c] ?? ''))).join('\t'));
  return `${INDEX_COLUMNS.join('\t')}\n${rows.join('\n')}\n`;
}

export const entriesFile = (kind: string, entries: readonly Entry[], extractorVersion?: string) => ({ schema: 'resourcify/entries/1', kind, extractorVersion, entries });
