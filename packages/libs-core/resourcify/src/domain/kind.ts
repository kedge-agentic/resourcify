/**
 * 资源种类与身份三要素：I1 `id`、I2 `key`、I3 `fingerprint`。
 *
 * `Kinds` 是一个值，不是模块级全局变量：打开注册表的一方持有一份，引用本文件不产生任何副作用。
 * 两份不同的声明意味着两个互相独立的依据来源，因此同一份 `Kinds` 中对同一种类给出不同声明时必须抛出错误。
 *
 * 本文件是本仓库自带的独立实现。协议需要能够被不了解 kedge-ccaas 的实现者实现，因此不引用对方的包。
 * 代价是同一套算法存在三份实现（本仓库、ccaas `resource-core`、book-mcp `resource_core.py`），
 * 三者的一致性由 `test/conformance.test.ts` 保证。
 *
 * 判定规则不在本文件中。「某处是否构成一条边界」由实例决定，本文件只负责生成 id、拼接位置、
 * 以及回答内容是否发生变化。
 */
import { fieldProblems, ownFieldProblems, type FieldSpec } from './fields.js';

/** 段的取值。`null` 或 `undefined` 表示这一段在该资源上没有值，编码为空字符串。 */
export type Segment = string | number | null | undefined;

export interface StructuralPosition {
  /** 各段的名称，按顺序排列。不参与拼接，也不参与任何关系的判断；只用于报错与文档。 */
  segments: readonly string[];
  /** 末段是否可选（例如练习册的「小问」）。 */
  lastOptional?: boolean;
}

/**
 * 指纹的参与字段（I3，`add-kind` 第 4 项）。每项是一条点号路径，可以带一个格式后缀。
 *
 * 后缀是一张闭表，目前只有一个成员 `:n4`，表示数字（或数字数组）按 4 位小数定长格式化。
 * 浮点数在 Python 与 JS 两侧的字面量不同，不定长就无法跨语言计算出同一个指纹。
 *
 * ponytail: 闭表只有一个后缀。出现第二种真实需求（例如按字节数）时再增加，不预先设计表格。
 */
export type FingerprintField = string;

export interface KindSpec {
  /** id 前缀。以小写字母开头，只包含小写字母与数字。前缀是识别类型的唯一线索，不得共用。 */
  prefix: string;
  /** `key` 的段位。没有段位的 kind 也是资源，只是 `composeKey` 与 `parseKey` 对它不可用。 */
  position?: StructuralPosition;
  /**
   * 指纹口径。`{ fields }` 由框架计算；`{ external }` 表示输入不在条目内，框架无法计算，由判定规则提交。
   * 第二种形态来自实测：教参取「章节 md 原文」，练习册配图取「切片字节数」，
   * 正文与切片都在外部文件中（语料 47 GB）。框架要求把口径记录下来，并在验收时明确说明未验证。
   */
  fingerprint?: { fields: readonly FingerprintField[]; external?: never } | { external: string; fields?: never };
  /**
   * 只接受 `none`，为兼容既有声明保留。冲突一律交由人工裁定；按生效日期选出一条的 `latest-effective`
   * 已删除：那是按日期推理，不是描述资源，注册时拒绝并提示删去。
   */
  conflictPolicy?: 'none';
  /**
   * 这类资源有哪些字段可以取到（见 `fields.ts`）。声明了，这种 kind 的每一条条目就是一个被描述的资源。
   * 其他实现只认 `prefix` 与 `position`，多出的字段被忽略，因此增加它不影响三份实现的一致性。
   */
  fields?: Readonly<Record<string, FieldSpec>>;
  /**
   * 其余各项归插件所有（例如事实库插件的 `asserts`、`mentions`）。核心原样保存、原样返回，
   * 不解释、不校验其含义，也不据此提示；含义与校验由声明它的插件负责。
   */
  readonly [pluginOwned: string]: unknown;
}

/** 核心解释的声明项。其余各项归插件所有，见 `pluginOwnedKeys`。 */
export const CORE_SPEC_KEYS: readonly string[] = ['prefix', 'position', 'fingerprint', 'conflictPolicy', 'fields'];

/** 一份声明中归插件所有的项，按名称排序。 */
export function pluginOwnedKeys(spec: KindSpec): string[] {
  return Object.keys(spec).filter((k) => !CORE_SPEC_KEYS.includes(k) && spec[k] !== undefined).sort();
}

export const KEY_SEPARATOR = '/';
const PREFIX_RE = /^[a-z][a-z0-9]*$/;

/** 框架保留的前缀（`fact`、`ent`、`prop`）。事实、实体与提案的 id 同样一次生成、永不复用，但它们不是资源，不进入 kinds.json。 */
export const RESERVED_PREFIXES: Readonly<Record<string, string>> = { fact: 'kg-fact', ent: 'kg-entity', prop: 'proposal' };

export interface MintOptions {
  /** 注入时钟与随机源，使测试可复现。 */
  now?: () => number;
  rand?: () => number;
}

function normalizeSpec(s: KindSpec) {
  return {
    prefix: s.prefix,
    segments: s.position ? [...s.position.segments] : null,
    lastOptional: !!s.position?.lastOptional,
    fingerprint: s.fingerprint ? (s.fingerprint.fields ? [...s.fingerprint.fields] : `external:${s.fingerprint.external}`) : null,
    conflictPolicy: s.conflictPolicy ?? 'none',
    // 字段按名称排序：同一份声明只是键的书写顺序不同，不算两份声明。
    fields: s.fields ? Object.keys(s.fields).sort().map((k) => [k, s.fields![k]]) : null,
    // 插件拥有的项不解释，只参与「是不是同一份声明」的比较。
    plugin: pluginOwnedKeys(s).map((k) => [k, s[k]]),
  };
}

/** 一个实例声明它产出哪几种资源。`kinds.json` 是它的序列化形态。 */
export class Kinds {
  private readonly specs = new Map<string, KindSpec>();

  constructor(specs: Record<string, KindSpec> = {}) {
    for (const [kind, spec] of Object.entries(specs)) this.register(kind, spec);
    // 字段指向的单元 kind 要等全部声明注册完才能检查。声明不成立时整份拒绝，不静默丢掉那个字段。
    const problems = fieldProblems(this.toJSON());
    if (problems.length) throw new Error(`kinds.json 的字段声明不成立：\n- ${problems.join('\n- ')}`);
  }

  /** 注册一种资源。同一份声明重复注册是幂等的；声明不同则抛出错误，因为两份不同的声明是两个互相独立的依据来源。 */
  register(kind: string, spec: KindSpec): this {
    if (!kind || kind.includes('/')) throw new Error(`资源种类名不合法：${JSON.stringify(kind)}`);
    if (!PREFIX_RE.test(spec.prefix)) {
      throw new Error(`'${kind}' 的前缀 ${JSON.stringify(spec.prefix)} 不合法：应以小写字母开头，且只包含小写字母与数字。`);
    }
    if (spec.position && spec.position.segments.length === 0) {
      throw new Error(`'${kind}' 声明了段位但没有段。没有段位的 kind 不应提供 position。`);
    }
    if ((spec as { conflictPolicy?: unknown }).conflictPolicy !== undefined && spec.conflictPolicy !== 'none') {
      throw new Error(`'${kind}' 的 conflictPolicy ${JSON.stringify(spec.conflictPolicy)} 已不再支持：冲突一律交由人工裁定（建立取代关系或注销其中一条）。请从 kinds.json 中删去这一项。`);
    }
    const own = ownFieldProblems(kind, spec);
    if (own.length) throw new Error(own.join('；'));
    const existing = this.specs.get(kind);
    if (existing) {
      if (JSON.stringify(normalizeSpec(existing)) === JSON.stringify(normalizeSpec(spec))) return this;
      throw new Error(`'${kind}' 已以另一份声明注册，同一份 Kinds 中不允许存在两份不同的声明。`);
    }
    const taken = RESERVED_PREFIXES[spec.prefix] ?? [...this.specs].find(([, s]) => s.prefix === spec.prefix)?.[0];
    if (taken) throw new Error(`前缀 '${spec.prefix}' 已被 '${taken}' 使用。前缀是识别类型的唯一线索，不能共用。`);
    this.specs.set(kind, spec);
    return this;
  }

  spec(kind: string): KindSpec | undefined {
    return this.specs.get(kind);
  }
  has(kind: string): boolean {
    return this.specs.has(kind);
  }
  names(): string[] {
    return [...this.specs.keys()];
  }
  toJSON(): Record<string, KindSpec> {
    return Object.fromEntries(this.specs);
  }

  /** 识别 id 属于哪一种资源。范围外的 kind 也必须能够识别，否则「不在当前范围内」会退化为「不存在」。 */
  kindOf(id: string): string | undefined {
    for (const [kind, s] of this.specs) if (id.startsWith(`${s.prefix}_`)) return kind;
    return undefined;
  }

  /**
   * 哪几种资源可以作为 `kind` 的容器：它本身，以及经由 `fields` 声明能到达它的 kind。
   * A 有一个以 B 为单元的字段，A 就是 B 的容器；B 又是 C 的容器时，A 也是 C 的容器。
   *
   * 容器关系只来自显式声明，不从段位名称推断：按名称推断时，名称一改，继承与现行视图就静默失效。
   *
   * key 只在 kind 内唯一。祖先继承与直接下级都按「容器 kind + key」查找，因此另一种资源
   * 恰好占用了同一个 key 时，它的取代关系不会被继承，它也不会出现在容器的视图中。
   */
  containerKinds(kind: string): string[] {
    const out = [kind];
    for (let i = 0; i < out.length; i += 1) {
      for (const [k, s] of this.specs) {
        if (!out.includes(k) && Object.values(s.fields ?? {}).some((f) => f.unit === out[i])) out.push(k);
      }
    }
    return out;
  }

  private describe(): string {
    return this.specs.size ? [...this.specs.keys()].join(' / ') : '（尚未注册任何种类，需要先调用 registerKinds）';
  }

  private positionOf(kind: string): StructuralPosition {
    const s = this.specs.get(kind);
    if (!s) throw new Error(`未知的资源种类 '${kind}'。已注册的种类：${this.describe()}`);
    if (!s.position) throw new Error(`'${kind}' 没有段位，它的 key 不按段拼接。`);
    return s.position;
  }

  // ---------------------------------------------------------------- I2 · key

  /**
   * 拼接 key。抽取器不自行拼接，它只提交各段的取值；拼接规则与位置冲突的处理都在这里。
   *
   * 定长：段数必须等于声明的段数（末段可选时允许少一段）。空段编码为空字符串而不是被省略，
   * 否则 `A//03` 与 `A/03` 无法区分。分隔符选用 `/` 的原因：实测课程标准语料中有 97 个段值自带 `·`。
   */
  composeKey(kind: string, segments: readonly Segment[]): string {
    const { segments: names, lastOptional } = this.positionOf(kind);
    const min = lastOptional ? names.length - 1 : names.length;
    if (segments.length < min || segments.length > names.length) {
      const want = lastOptional ? `${min} 或 ${names.length}` : `${names.length}`;
      throw new Error(`${kind} 需要 ${want} 段（${names.join(' / ')}），实际提供 ${segments.length} 段：${JSON.stringify(segments)}`);
    }
    // 末段可选时，「未提供」与「提供了空值」必须拼接为同一个字符串，否则对账会把它们视为两条资源。
    const last = segments[names.length - 1];
    const canonical =
      lastOptional && segments.length === names.length && (last === null || last === undefined || last === '')
        ? segments.slice(0, -1)
        : segments;
    return canonical
      .map((raw, i) => {
        const s = raw === null || raw === undefined ? '' : String(raw);
        // 静默拼接出错误的 key 比拼接失败严重得多：错误的 key 解析回来是另一条真实存在的资源。
        if (s.includes(KEY_SEPARATOR)) {
          throw new Error(`${kind} 第 ${i + 1} 段（${names[i]}）含分隔符 '${KEY_SEPARATOR}'，无法解析回各段：${JSON.stringify(s)}`);
        }
        return s;
      })
      .join(KEY_SEPARATOR);
  }

  /** 解析回各段。空字符串解析为 `null`，与 `composeKey` 对称；末段可选时补 `null`，段数恒定。 */
  parseKey(kind: string, key: string): (string | null)[] {
    const { segments: names, lastOptional } = this.positionOf(kind);
    const parts = key.split(KEY_SEPARATOR);
    const min = lastOptional ? names.length - 1 : names.length;
    if (parts.length < min || parts.length > names.length) {
      throw new Error(`key 与 ${kind} 的段位不一致：需要 ${names.length} 段（${names.join(' / ')}），'${key}' 有 ${parts.length} 段`);
    }
    const out: (string | null)[] = parts.map((p) => (p === '' ? null : p));
    while (out.length < names.length) out.push(null);
    return out;
  }

  // ---------------------------------------------------------------- I1 · id

  /** 生成一个 id：`<前缀>_<ULID>`。只在某个位置第一次出现时调用；已出现过的位置由对账沿用旧 id。 */
  mintId(kind: string, opts: MintOptions = {}): string {
    const spec = this.specs.get(kind);
    if (!spec) throw new Error(`${kind} 没有 id 前缀（未注册）。已注册的种类：${this.describe()}`);
    return `${spec.prefix}_${ulid(opts)}`;
  }

  /** 判断一个字符串是否是某种资源的 id。用于尽早发现「把 key 当作 id 传入」的错误。 */
  isMintedId(kind: string, id: string): boolean {
    const spec = this.specs.get(kind);
    return !!spec && id.startsWith(`${spec.prefix}_`);
  }

  // ---------------------------------------------------------------- I3 · fingerprint

  /**
   * 按 kind 声明的参与字段计算指纹。字段值以 `|` 相连，顺序即声明顺序。
   *
   * 未声明时抛出错误。默认的「全文哈希」看似方便，但会把伴随信息一并纳入，污染对账。
   */
  fingerprintOf(kind: string, record: unknown): string {
    const spec = this.specs.get(kind)?.fingerprint;
    if (spec?.external) {
      throw new Error(`'${kind}' 的指纹输入不在条目内（${spec.external}），框架无法计算，判定规则需要一并提交 fingerprint。`);
    }
    const fields = spec?.fields;
    if (!fields || fields.length === 0) {
      throw new Error(`'${kind}' 未声明 fingerprint。各实现会计算出不同的指纹，对账将把全部条目判定为已修订。请通过 add-kind 确定指纹口径。`);
    }
    return fingerprint(
      fields
        .map((f) => {
          const [path, fmt] = f.split(':');
          return render(at(record, path), fmt);
        })
        .join('|'),
    );
  }

  /** 该 kind 的指纹输入是否在条目之外。`external` 的指纹框架既不计算也不验证，但口径必须记录下来。 */
  externalFingerprint(kind: string): string | null {
    return this.specs.get(kind)?.fingerprint?.external ?? null;
  }
}

// ---------------------------------------------------------------- 纯函数

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function defaultRand(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  // 取不到密码学随机源时显式报错，不静默退回 Math.random：生成 id 必须使用密码学随机。
  if (!c?.getRandomValues) throw new Error('没有 crypto.getRandomValues。请通过 opts.rand 显式指定随机源。');
  return c.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

/** 26 位 ULID：10 位时间加 16 位随机，字典序近似时间序。 */
export function ulid(opts: MintOptions = {}): string {
  let t = (opts.now ?? Date.now)();
  let time = '';
  for (let i = 0; i < 10; i += 1) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rand = opts.rand ?? defaultRand;
  let out = '';
  for (let i = 0; i < 16; i += 1) out += CROCKFORD[Math.floor(rand() * 32)];
  return time + out;
}

/**
 * 指纹。`imul(h,31) + charCodeAt`，结果以 base36 表示。
 *
 * 这不是一个设计选择，而是既成的对外契约：book-mcp 的 416,906 条与 ccaas 的消费方都按它计算，
 * 且消费方记录了具体的指纹值。它只需满足「同文同指纹、改字换指纹」，不防碰撞攻击。
 *
 * ponytail: 已知缺陷：按 UTF-16 码元迭代，BMP 外字符在 Python 侧的码元数不同，会静默给出不同的指纹。
 * 修正它是单独一项工作，需要同时修改三份实现并全量重算。
 */
export function fingerprint(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** 按点号路径取值。指纹字段与字段声明的 `content` 用同一种写法，因此共用这一个实现。 */
export const valueAt = (obj: unknown, path: string): unknown => at(obj, path);

function at(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj);
}

/** `:n4`，定长 4 位小数。缺失值编码为空字符串，不填入推测值。 */
function render(v: unknown, fmt?: string): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => render(x, fmt)).join(',');
  if (fmt === 'n4') {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`:n4 只能用于数字，实际取值为 ${JSON.stringify(v)}`);
    return n.toFixed(4);
  }
  return String(v);
}
