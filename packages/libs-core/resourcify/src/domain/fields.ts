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
import { KEY_SEPARATOR, valueAt, type KindSpec } from './kind.js';
import { compareKey, type Entry } from './entry.js';
import type { Status } from './companion.js';

/**
 * 单元在原件中的位置用哪种方式表示。闭表，与 concepts.md 的 L3 规则一致：
 * 定位器不包含任何一次渲染或一次导出的参数。
 */
export const LOCATOR_SCHEMES = ['page-rect', 'page-quote', 'char-range', 'time-range', 'table-cell'] as const;
export type LocatorScheme = (typeof LOCATOR_SCHEMES)[number];

const isInt = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min;
const isNum = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * 一个定位值是否符合它的方案。返回问题描述，成立时返回 undefined。
 * 定位值写在条目 `sources[]` 的每一项里：位置是相对于那一份原件而言的。
 */
export function locatorProblem(scheme: LocatorScheme, v: unknown): string | undefined {
  if (!isObj(v)) return `应为对象`;
  switch (scheme) {
    case 'page-rect': {
      if (!isInt(v.page, 1)) return 'page 应为正整数';
      // 一个矩形写 rect，几个矩形写 rects（例如一条陈述占了两行）。两者只能给一个：同时给出时无从判断以哪个为准。
      if ((v.rect === undefined) === (v.rects === undefined)) return 'rect 与 rects 必须给出且只给出一个';
      const all = v.rect !== undefined ? [v.rect] : v.rects;
      if (!Array.isArray(all) || !all.length) return 'rects 应为非空数组';
      for (const r of all) {
        if (!Array.isArray(r) || r.length !== 4 || !r.every((x) => isNum(x, 0) && x <= 1)) return '矩形应为 [x0, y0, x1, y1]，取值在 0 到 1 之间';
        if (!(r[0] < r[2] && r[1] < r[3])) return '矩形应满足 x0 < x1 且 y0 < y1';
      }
      return undefined;
    }
    case 'page-quote':
      // 文字单元：页码加原文。原文就是单元 content 位置上的文字，不另存一份，免得两处不一致；
      // 同一页上有重复文字时，附带前后几个字区分。页面内的位置由前端在文字层中搜索得到。
      if (!isInt(v.page, 1)) return 'page 应为正整数';
      if (v.exact !== undefined) return '不写 exact：原文取自字段声明的 content';
      for (const k of ['prefix', 'suffix'] as const) {
        if (v[k] !== undefined && (typeof v[k] !== 'string' || !v[k])) return `${k} 应为非空字符串`;
      }
      return undefined;
    case 'char-range':
      if (!isInt(v.start, 0) || !isInt(v.end, 0)) return 'start、end 应为非负整数';
      return v.start < v.end ? undefined : 'start 应小于 end';
    case 'time-range':
      if (!isNum(v.start, 0) || !isNum(v.end, 0)) return 'start、end 应为非负的秒数';
      return v.start < v.end ? undefined : 'start 应小于 end';
    case 'table-cell':
      if (!isInt(v.row, 0) || !isInt(v.col, 0)) return 'row、col 应为非负整数';
      return v.sheet === undefined || (typeof v.sheet === 'string' && v.sheet) ? undefined : 'sheet 应为非空字符串';
  }
}

/** 每种单元 kind 声明的定位方案与表现形式。注册时已保证同一种单元各只有一个取值。 */
export interface UnitDeclaration {
  locator?: LocatorScheme;
  forms: FormSpec[];
}

export function unitDeclarations(specs: Readonly<Record<string, KindSpec>>): Map<string, UnitDeclaration> {
  const out = new Map<string, UnitDeclaration>();
  for (const spec of Object.values(specs)) {
    for (const f of Object.values(spec.fields ?? {})) {
      const d = out.get(f.unit) ?? { forms: [...(f.forms ?? [])] };
      if (f.locator) d.locator = f.locator;
      out.set(f.unit, d);
    }
  }
  return out;
}

const isTextFormat = (format: string) => format.startsWith('text/');

/**
 * `page-quote` 的原文取自哪一种形式：第一种非派生、声明了位置的文字形式；没有时取第一种声明了位置的文字形式。
 * 带标记的格式（如 text/markdown）由使用者去掉标记之后再搜索，页面的文字层中没有标记。
 */
export function quoteForm(forms: readonly FormSpec[]): FormSpec | undefined {
  const text = forms.filter((f) => f.content && isTextFormat(f.format));
  return text.find((f) => !f.derived) ?? text[0];
}

/** 一条单元的一种表现形式及其取值。 */
export interface UnitForm { format: string; path: string; value: unknown; derived: boolean }

/** 一条单元声明了位置的全部表现形式，按声明顺序。没有声明的返回空数组。 */
export function unitForms(e: Entry, specs: Readonly<Record<string, KindSpec>>): UnitForm[] {
  const d = unitDeclarations(specs).get(e.kind);
  return (d?.forms ?? []).filter((f) => f.content).map((f) => ({ format: f.format, path: f.content!, value: valueAt(e, f.content!), derived: !!f.derived }));
}

/**
 * 一条单元的主要内容：第一种非派生、声明了位置的形式；全部是派生形式时取第一种。
 * 格式为 `text/*` 且取到的值是字符串时算正文；否则它是站内引用或结构，原样交给调用方。
 * 没有声明位置的返回 undefined。
 */
export function unitContent(e: Entry, specs: Readonly<Record<string, KindSpec>>): (UnitForm & { isText: boolean }) | undefined {
  const all = unitForms(e, specs);
  const main = all.find((f) => !f.derived) ?? all[0];
  return main && { ...main, isText: typeof main.value === 'string' && isTextFormat(main.format) };
}

/** 单元条目在 `content` 位置上是否有值。空字符串与 null 都算没有。 */
export const hasContent = (e: Entry, path: string): boolean => {
  const v = valueAt(e, path);
  return v !== undefined && v !== null && v !== '';
};

export interface FieldSpec {
  /** 这个字段是什么，写给 Agent 看。 */
  description: string;
  /** 字段里的单元属于哪种 kind。 */
  unit: string;
  /** 可以按哪几级取，例如 ["单元", "章", "节"]。只是说明，框架不据此计算。 */
  granularity?: readonly string[];
  /** 单元可以取到的表现形式，至少一种。同一个单元可以有几种形式，例如图像文件与文字说明。 */
  forms: FormSpec[];
  /** 单元在原件中的位置用哪种方式表示。原件上的区域由定位值给出，不是一种表现形式。 */
  locator?: LocatorScheme;
}

/** 一种表现形式。 */
export interface FormSpec {
  /** 媒体类型（如 image/jpeg、text/markdown），或实例自己约定的词（如 structured）。带标记的文字写明标记格式。 */
  format: string;
  /**
   * 单元条目里哪一项存放这种形式的内容，或内容的站内引用，点号路径，例如 `data.text`、`data.ref`。
   * 文件写站内能解析的引用（如相对于册目录的路径），不写某个部署的 http 地址：注册表随仓库提交，
   * 比任何一个部署活得久。框架只说明位置，不读取也不返回字节；引用怎么解析、能否取到，由宿主决定。
   * 只有一种形式时可以不写；有几种形式时每一种都要写，否则无从知道各在哪里。
   */
  content?: string;
  /**
   * 由程序或模型从原件产生，而不是原件上的内容，例如模型写的图片说明、识别文字、转写、译文。
   * 派生的形式可能有错，用来选择和查找，不作原文引用；重新生成它不是内容的修订，不应计入指纹。
   */
  derived?: boolean;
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
    const legacy = f as { format?: unknown; content?: unknown };
    if (legacy.format !== undefined || legacy.content !== undefined) out.push(`${at} 的 format、content 已改为 forms：写作 "forms": [{ "format": …, "content": … }]`);
    else out.push(...formProblems(at, f.forms, f.locator));
    if (f.granularity !== undefined && (!Array.isArray(f.granularity) || !f.granularity.every((g) => typeof g === 'string' && g))) {
      out.push(`${at} 的 granularity 应为非空字符串的数组`);
    }
    if (f.locator !== undefined && !(LOCATOR_SCHEMES as readonly string[]).includes(f.locator)) {
      out.push(`${at} 的 locator ${JSON.stringify(f.locator)} 不在闭表中：${LOCATOR_SCHEMES.join(' / ')}`);
    }
  }
  return out;
}

function formProblems(at: string, forms: unknown, locator: unknown): string[] {
  if (!Array.isArray(forms) || !forms.length) return [`${at} 缺少 forms：至少声明一种表现形式`];
  const out: string[] = [];
  const paths = new Set<string>();
  forms.forEach((f: Partial<FormSpec>, i) => {
    const w = `${at} 的第 ${i + 1} 种形式`;
    if (!f || typeof f !== 'object') return void out.push(`${w} 应为对象`);
    if (typeof f.format !== 'string' || !f.format.trim()) out.push(`${w} 缺少 format`);
    if (f.content !== undefined && (typeof f.content !== 'string' || !f.content.split('.').every(Boolean))) out.push(`${w} 的 content 应为点号路径，例如 data.ref`);
    if (f.derived !== undefined && typeof f.derived !== 'boolean') out.push(`${w} 的 derived 应为 true 或 false`);
    if (forms.length > 1 && !f.content) out.push(`${w} 缺少 content：有几种形式时，每一种都要说明在哪里`);
    if (typeof f.content === 'string') {
      if (paths.has(f.content)) out.push(`${w} 的 content '${f.content}' 与另一种形式相同`);
      paths.add(f.content);
    }
  });
  if (locator === 'page-quote' && !out.length && !quoteForm(forms as FormSpec[])) {
    out.push(`${at} 的 locator 为 page-quote 时必须有一种声明了 content 的文字形式（text/*）：原文取自那里`);
  }
  return out;
}

/** 需要看到全部声明才能发现的问题：单元 kind 是否存在、是否能按 key 前缀归属。 */
export function fieldProblems(specs: Readonly<Record<string, KindSpec>>): string[] {
  const out: string[] = [];
  // 同一种单元只能有一种定位方案、一组表现形式：验收按它们检查单元，两种取值时无从选择。
  const seen = new Map<string, { value: string; at: string }>();
  const once = (what: 'locator' | 'forms', unit: string, value: string | undefined, at: string) => {
    if (!value) return;
    const prev = seen.get(`${what}\u0000${unit}`);
    if (prev && prev.value !== value) out.push(`${at} 为单元 '${unit}' 声明了 ${what} '${value}'，而 ${prev.at} 声明的是 '${prev.value}'。同一种单元只能有一种 ${what}`);
    else if (!prev) seen.set(`${what}\u0000${unit}`, { value, at });
  };
  for (const [kind, spec] of Object.entries(specs)) {
    for (const [name, f] of Object.entries(spec.fields ?? {})) {
      const at = `'${kind}' 的字段 '${name}'`;
      once('locator', f.unit, f.locator, at);
      once('forms', f.unit, JSON.stringify(f.forms), at);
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
      forms: f.forms.map((x) => ({ ...x })),
      ...(f.locator ? { locator: f.locator } : {}),
    };
    fields[name] = mounted.has(f.unit)
      ? { ...base, count: entries.filter((e) => e.kind === f.unit && e.key.startsWith(prefix) && status[e.id] !== 'retired').length }
      : { ...base, result: 'out-of-scope' };
  }
  return { id: resource.id, key: resource.key, kind: resource.kind, title: resource.title, fields };
}

/** 列出一个字段时，字段名不在声明中。附上已声明的字段，调用方据此改正，而不是当作空结果。 */
export interface NoSuchField {
  result: 'no-such-field';
  id: string;
  field: string;
  fields: string[];
}

/** 字段已声明，但它的单元 kind 不在挂载范围内。 */
export interface FieldOutOfScope {
  result: 'out-of-scope';
  id: string;
  field: string;
  kind: string;
}

/** 字段下的一页单元。只给出身份与位置，不含正文：正文按 id 另行取得。 */
export interface FieldListing {
  id: string;
  field: string;
  unit: string;
  total: number;
  offset: number;
  items: { id: string; key: string; title: string }[];
}

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 500;

/** 分页参数不合法时报错，不悄悄改成默认值：调用方以为取到了第二页，实际拿到的是第一页。 */
export function pageOf(offset?: number, limit?: number): { offset: number; limit: number } {
  const o = offset ?? 0;
  const l = limit ?? DEFAULT_PAGE;
  if (!Number.isInteger(o) || o < 0) throw new Error(`offset 应为非负整数：${offset}`);
  if (!Number.isInteger(l) || l < 1 || l > MAX_PAGE) throw new Error(`limit 应为 1 到 ${MAX_PAGE} 之间的整数：${limit}`);
  return { offset: o, limit: l };
}

/**
 * 列出一个资源某个字段下的单元，按 key 排序。归属规则与 `describeResource` 相同，
 * 因此 `total` 与描述中的 `count` 一致。
 */
export function listField(
  resource: Entry,
  spec: KindSpec,
  field: string,
  entries: readonly Entry[],
  mounted: ReadonlySet<string>,
  status: Readonly<Record<string, Status>> = {},
  page: { offset?: number; limit?: number } = {},
): FieldListing | NotDescribed | NoSuchField | FieldOutOfScope {
  const { offset, limit } = pageOf(page.offset, page.limit);
  if (!spec.fields || !Object.keys(spec.fields).length) return { result: 'not-described', id: resource.id, kind: resource.kind };
  const f = Object.hasOwn(spec.fields, field) ? spec.fields[field] : undefined;
  if (!f) return { result: 'no-such-field', id: resource.id, field, fields: Object.keys(spec.fields) };
  if (!mounted.has(f.unit)) return { result: 'out-of-scope', id: resource.id, field, kind: f.unit };
  const prefix = `${resource.key}${KEY_SEPARATOR}`;
  const all = entries.filter((e) => e.kind === f.unit && e.key.startsWith(prefix) && status[e.id] !== 'retired').sort(compareKey);
  return {
    id: resource.id,
    field,
    unit: f.unit,
    total: all.length,
    offset,
    items: all.slice(offset, offset + limit).map((e) => ({ id: e.id, key: e.key, title: e.title })),
  };
}
