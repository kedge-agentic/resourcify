/**
 * 资源描述：一个资源有哪些字段可以取到，每个字段以什么形式提供。
 *
 * 一种 kind 声明了 `fields`，它的每一条条目就是一个可以被描述的资源（例如一册教材）。
 * 每个字段指向一种单元 kind（例如配图、章节），字段里的单元是该 kind 中
 * key 以资源 key 加分隔符开头的那些条目。
 *
 * 归属只比较 key 的取值，不解读段位名称：段位名称是给人看的标签，按名称推断关系，
 * 名称一改，关系就会静默消失。
 *
 * 字段名、说明、格式都由实例决定。框架只规定一个字段要说明哪几项，并检查声明本身是否成立。
 */
import { KEY_SEPARATOR, type KindSpec } from './kind.js';
import type { Entry } from './entry.js';
import type { Status } from './companion.js';

/**
 * 单元在原件中的位置用哪种方式表示。闭表，与 concepts.md 的 L3 规则一致：
 * 定位器不包含任何一次渲染或一次导出的参数。
 */
export const LOCATOR_SCHEMES = ['page-rect', 'char-range', 'time-range', 'table-cell'] as const;
export type LocatorScheme = (typeof LOCATOR_SCHEMES)[number];

export interface FieldSpec {
  /** 这个字段是什么，写给 Agent 看。 */
  description: string;
  /** 字段里的单元属于哪种 kind。 */
  unit: string;
  /** 可以按哪几级取，例如 ["单元", "章", "节"]。只是说明，框架不据此计算。 */
  granularity?: readonly string[];
  /** 单元以什么形式提供：媒体类型（如 image/jpeg、text/markdown），或实例自己约定的词（如 structured）。 */
  format: string;
  /** 单元在原件中的位置用哪种方式表示。 */
  locator?: LocatorScheme;
}

/** 只看一份声明本身就能发现的问题。跨 kind 的问题见 `fieldProblems`。 */
export function ownFieldProblems(kind: string, spec: KindSpec): string[] {
  const fields = spec.fields;
  if (fields === undefined) return [];
  const out: string[] = [];
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return [`'${kind}' 的 fields 应为对象：字段名 → 字段声明`];
  const names = Object.keys(fields);
  if (!names.length) out.push(`'${kind}' 声明了 fields 但没有任何字段。没有字段的 kind 不应提供 fields`);
  if (names.length && !spec.position) out.push(`'${kind}' 声明了 fields 但没有段位：单元按 key 前缀归属，资源必须有 key 段位`);
  if (names.length && spec.position?.lastOptional) out.push(`'${kind}' 声明了 fields，段位不能末段可选：可选的末段会让「哪些 key 以它开头」有两种答案`);
  for (const name of names) {
    const f = fields[name] as Partial<FieldSpec> | undefined;
    const at = `'${kind}' 的字段 '${name}'`;
    if (!name || name.includes(KEY_SEPARATOR)) out.push(`${at}：字段名不合法`);
    if (!f || typeof f !== 'object') {
      out.push(`${at} 应为对象`);
      continue;
    }
    if (typeof f.description !== 'string' || !f.description.trim()) out.push(`${at} 缺少 description`);
    if (typeof f.unit !== 'string' || !f.unit) out.push(`${at} 缺少 unit`);
    if (typeof f.format !== 'string' || !f.format.trim()) out.push(`${at} 缺少 format`);
    if (f.granularity !== undefined && (!Array.isArray(f.granularity) || !f.granularity.every((g) => typeof g === 'string' && g))) {
      out.push(`${at} 的 granularity 应为非空字符串的数组`);
    }
    if (f.locator !== undefined && !(LOCATOR_SCHEMES as readonly string[]).includes(f.locator)) {
      out.push(`${at} 的 locator ${JSON.stringify(f.locator)} 不在闭表中：${LOCATOR_SCHEMES.join(' / ')}`);
    }
  }
  return out;
}

/** 需要看到全部声明才能发现的问题：单元 kind 是否存在、是否能按 key 前缀归属。 */
export function fieldProblems(specs: Readonly<Record<string, KindSpec>>): string[] {
  const out: string[] = [];
  for (const [kind, spec] of Object.entries(specs)) {
    for (const [name, f] of Object.entries(spec.fields ?? {})) {
      const at = `'${kind}' 的字段 '${name}'`;
      const unit = specs[f.unit];
      if (!unit) {
        out.push(`${at} 的单元 '${f.unit}' 未在 kinds.json 中声明`);
        continue;
      }
      if (f.unit === kind) {
        out.push(`${at} 的单元不能是 '${kind}' 自身`);
        continue;
      }
      // 资源 key 有 n 段，单元 key 至少要多一段，才可能以「资源 key + 分隔符」开头。
      const own = spec.position?.segments.length ?? 0;
      const min = (unit.position?.segments.length ?? 0) - (unit.position?.lastOptional ? 1 : 0);
      if (!unit.position || min <= own) {
        out.push(`${at} 的单元 '${f.unit}' 的 key 段数必须多于 '${kind}'（${own} 段），否则没有任何单元能归属到资源下`);
      }
    }
  }
  return out;
}

/** 一个字段在某个资源上的情况。单元 kind 不在挂载范围内时不给数量：给出数字就泄露了范围外的规模。 */
export type FieldReport = Omit<FieldSpec, 'granularity'> & { granularity: string[] } & ({ count: number } | { result: 'out-of-scope' });

export interface ResourceDescription {
  id: string;
  key: string;
  kind: string;
  title: string;
  fields: Record<string, FieldReport>;
}

/** 该 kind 没有声明 fields，这条条目可以取得，但不是一个被描述的资源。 */
export interface NotDescribed {
  result: 'not-described';
  id: string;
  kind: string;
}

/**
 * 生成一个资源的实例层描述。数量只计未注销的条目，与索引口径一致。
 *
 * `mounted` 是当前挂载的 kind；`entries` 只需包含挂载范围内的条目。
 */
export function describeResource(
  resource: Entry,
  spec: KindSpec,
  entries: readonly Entry[],
  mounted: ReadonlySet<string>,
  status: Readonly<Record<string, Status>> = {},
): ResourceDescription | NotDescribed {
  if (!spec.fields || !Object.keys(spec.fields).length) return { result: 'not-described', id: resource.id, kind: resource.kind };
  const prefix = `${resource.key}${KEY_SEPARATOR}`;
  const fields: Record<string, FieldReport> = {};
  for (const [name, f] of Object.entries(spec.fields)) {
    const base = {
      description: f.description,
      unit: f.unit,
      granularity: [...(f.granularity ?? [])],
      format: f.format,
      ...(f.locator ? { locator: f.locator } : {}),
    };
    fields[name] = mounted.has(f.unit)
      ? { ...base, count: entries.filter((e) => e.kind === f.unit && e.key.startsWith(prefix) && status[e.id] !== 'retired').length }
      : { ...base, result: 'out-of-scope' };
  }
  return { id: resource.id, key: resource.key, kind: resource.kind, title: resource.title, fields };
}
