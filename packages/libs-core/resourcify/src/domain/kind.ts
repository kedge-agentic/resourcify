/**
 * 资源种类与身份三件套 —— I1 `id` · I2 `key` · I3 `fingerprint`。
 *
 * `Kinds` 是一个**值**,不是模块级全局:谁打开注册表谁持有一份,import 这个文件
 * 不产生任何副作用。两份声明就是两个真源,所以同一个 `Kinds` 里改口要抛。
 *
 * 这是本仓**自带的独立实现**。协议要能被不认识 kedge-ccaas 的人实现,所以不 import
 * 对面的包;代价是同一套算法有三份实现(本仓 / ccaas `resource-core` / book-mcp
 * `resource_core.py`)。兜住它的是 `test/conformance.test.ts`。
 *
 * 判据不进这里。「这里是不是一条边界」是实例的事,本文件只管身份怎么铸、位置怎么拼、
 * 内容改没改怎么答。
 */

/** 段的取值。`null` / `undefined` 表示这一段在这条资源上没有值,编码成空串。 */
export type Segment = string | number | null | undefined;

export interface StructuralPosition {
  /** 各段的名字,按顺序。只用于报错与文档,**不参与拼装**。 */
  segments: readonly string[];
  /** 末段可不可选(练习册的「小问」)。 */
  lastOptional?: boolean;
}

/**
 * 指纹的参与字段(I3 · `add-kind` 第 4 样)。每项是一条**点号路径**,可带一个格式后缀。
 *
 * 后缀是一张闭表,只有一个成员:`:n4` —— 数字(或数字数组)按 4 位小数定长格式化。
 * 浮点在 Python / JS 两侧字面量不同,不定长就跨语言算不出同一个指纹。
 *
 * ponytail: 闭表只有一个后缀。出现第二种真实需求(比如按字节数)再加,别先摆一张表。
 */
export type FingerprintField = string;

export interface KindSpec {
  /** id 前缀。小写字母开头,只含小写字母与数字。**认类型的唯一线索,不能共用。** */
  prefix: string;
  /** `key` 的段位。没有段位的 kind 也是资源,只是 `composeKey` / `parseKey` 对它不可用。 */
  position?: StructuralPosition;
  /**
   * 指纹口径。`{ fields }` 框架算;`{ external }` 输入不在条目里,框架算不了,判据交。
   * 第二种是实测出来的:教参取「章节 md 原文」、练习册配图取「切片字节数」,
   * 正文与切片都在外部文件里(语料 47 GB)。框架要求把口径写下来,并在验收时明说没验。
   */
  fingerprint?: { fields: readonly FingerprintField[]; external?: never } | { external: string; fields?: never };
  /** 冲突裁定策略。**没声明 = `none`** —— 冲突时的默认行为必须是「等人」。 */
  conflictPolicy?: 'latest-effective' | 'none';
  /** §10.3.2 · 设立性。只有声明了 `asserts` 的 kind 能更新 KG。 */
  asserts?: readonly string[];
  /** §12.10 · 哪些资源参与事实变更的反查。这个限定是人拍的:拍窄了漏报,拍宽了扫全库。 */
  mentions?: readonly string[];
}

export const KEY_SEPARATOR = '/';
const PREFIX_RE = /^[a-z][a-z0-9]*$/;

/** 框架自用的前缀。事实与实体的 id 同样一次铸造、永不复用,但它们不是资源,不进 kinds.json。 */
export const RESERVED_PREFIXES: Readonly<Record<string, string>> = { fact: 'kg-fact', ent: 'kg-entity' };

export interface MintOptions {
  /** 注入时钟与随机源 —— 测试要可复现。 */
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
    asserts: s.asserts ? [...s.asserts] : null,
    mentions: s.mentions ? [...s.mentions] : null,
  };
}

/** 一个实例声明产哪几种资源。`kinds.json` 就是它的序列化形态。 */
export class Kinds {
  private readonly specs = new Map<string, KindSpec>();

  constructor(specs: Record<string, KindSpec> = {}) {
    for (const [kind, spec] of Object.entries(specs)) this.register(kind, spec);
  }

  /** 注册一种资源。同一份声明幂等;**改口抛** —— 两份声明就是两个真源。 */
  register(kind: string, spec: KindSpec): this {
    if (!kind || kind.includes('/')) throw new Error(`资源种类名不合法:${JSON.stringify(kind)}`);
    if (!PREFIX_RE.test(spec.prefix)) {
      throw new Error(`'${kind}' 的前缀 ${JSON.stringify(spec.prefix)} 不合法:小写字母开头,只含小写字母与数字`);
    }
    if (spec.position && spec.position.segments.length === 0) {
      throw new Error(`'${kind}' 声明了段位却没有段 —— 没有段位就别给 position`);
    }
    const existing = this.specs.get(kind);
    if (existing) {
      if (JSON.stringify(normalizeSpec(existing)) === JSON.stringify(normalizeSpec(spec))) return this;
      throw new Error(`'${kind}' 已用另一份声明注册过 —— 两份声明就是两个真源。`);
    }
    const taken = RESERVED_PREFIXES[spec.prefix] ?? [...this.specs].find(([, s]) => s.prefix === spec.prefix)?.[0];
    if (taken) throw new Error(`前缀 '${spec.prefix}' 已被 '${taken}' 用了 —— 前缀是认类型的唯一线索,不能共用`);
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

  /** 认 id 属于哪一种。范围外的 kind 也要认得出 —— 否则「不在你这个范围里」会退化成「不存在」。 */
  kindOf(id: string): string | undefined {
    for (const [kind, s] of this.specs) if (id.startsWith(`${s.prefix}_`)) return kind;
    return undefined;
  }

  private describe(): string {
    return this.specs.size ? [...this.specs.keys()].join(' / ') : '(一个都没注册 —— 先 registerKinds)';
  }

  private positionOf(kind: string): StructuralPosition {
    const s = this.specs.get(kind);
    if (!s) throw new Error(`未知的资源种类 '${kind}'。已注册的:${this.describe()}`);
    if (!s.position) throw new Error(`'${kind}' 没有段位(它的 key 不按段拼)。`);
    return s.position;
  }

  // ---------------------------------------------------------------- I2 · key

  /**
   * 拼 key。**抽取器不自己拼** —— 它只交出这几个段,拼装与撞了怎么办都在这里。
   *
   * 定长:段数必须等于声明的段数(末段可选时可以少一段)。空段编码成空串而不是被丢掉 ——
   * 丢了 `A//03` 与 `A/03` 就分不开。为什么分隔符是 `/`:实测课标语料里 97 个段值自带 `·`。
   */
  composeKey(kind: string, segments: readonly Segment[]): string {
    const { segments: names, lastOptional } = this.positionOf(kind);
    const min = lastOptional ? names.length - 1 : names.length;
    if (segments.length < min || segments.length > names.length) {
      const want = lastOptional ? `${min} 或 ${names.length}` : `${names.length}`;
      throw new Error(`${kind} 要 ${want} 段(${names.join(' / ')}),给了 ${segments.length} 段:${JSON.stringify(segments)}`);
    }
    // 末段可选时,「不给」与「给了个空」必须拼成同一个串,否则对账会把它们当两条。
    const last = segments[names.length - 1];
    const canonical =
      lastOptional && segments.length === names.length && (last === null || last === undefined || last === '')
        ? segments.slice(0, -1)
        : segments;
    return canonical
      .map((raw, i) => {
        const s = raw === null || raw === undefined ? '' : String(raw);
        // 静默拼坏比拼不出来糟得多:拼坏了解回来是另一条真实存在的资源,看着还挺像。
        if (s.includes(KEY_SEPARATOR)) {
          throw new Error(`${kind} 第 ${i + 1} 段(${names[i]})含分隔符 '${KEY_SEPARATOR}',无法解回:${JSON.stringify(s)}`);
        }
        return s;
      })
      .join(KEY_SEPARATOR);
  }

  /** 解回各段。空串解成 `null`,与 `composeKey` 对称;末段可选时补 `null`,段数恒定。 */
  parseKey(kind: string, key: string): (string | null)[] {
    const { segments: names, lastOptional } = this.positionOf(kind);
    const parts = key.split(KEY_SEPARATOR);
    const min = lastOptional ? names.length - 1 : names.length;
    if (parts.length < min || parts.length > names.length) {
      throw new Error(`key 与 ${kind} 的段位对不上:要 ${names.length} 段(${names.join(' / ')}),'${key}' 有 ${parts.length} 段`);
    }
    const out: (string | null)[] = parts.map((p) => (p === '' ? null : p));
    while (out.length < names.length) out.push(null);
    return out;
  }

  // ---------------------------------------------------------------- I1 · id

  /** 铸一个 id:`<前缀>_<ULID>`。**只在这个位置第一次出现时调用** —— 已见过的位置由对账带旧 id。 */
  mintId(kind: string, opts: MintOptions = {}): string {
    const spec = this.specs.get(kind);
    if (!spec) throw new Error(`${kind} 没有 id 前缀(未注册)。已注册的:${this.describe()}`);
    return `${spec.prefix}_${ulid(opts)}`;
  }

  /** 认不认得出这是某种资源的 id。用于早发现「把 key 当 id 传」。 */
  isMintedId(kind: string, id: string): boolean {
    const spec = this.specs.get(kind);
    return !!spec && id.startsWith(`${spec.prefix}_`);
  }

  // ---------------------------------------------------------------- I3 · fingerprint

  /**
   * 按 kind 声明的参与字段算指纹。字段值以 `|` 相连 —— 顺序即声明顺序。
   *
   * 没声明就抛。默认「全文哈希」看着方便,但它会把伴随信息一起卷进去,污染对账。
   */
  fingerprintOf(kind: string, record: unknown): string {
    const spec = this.specs.get(kind)?.fingerprint;
    if (spec?.external) {
      throw new Error(`'${kind}' 的指纹输入不在条目里(${spec.external})—— 框架算不了,判据要把 fingerprint 一并交出来。`);
    }
    const fields = spec?.fields;
    if (!fields || fields.length === 0) {
      throw new Error(`'${kind}' 没声明 fingerprint —— 各实现会算出不同指纹,对账全线报「改过」。走 add-kind 定下来。`);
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

  /** 这一 kind 的指纹输入在不在条目里。`external` 的框架不算、也不验,但口径必须写下来。 */
  externalFingerprint(kind: string): string | null {
    return this.specs.get(kind)?.fingerprint?.external ?? null;
  }

  /** 这一 kind 设立哪几类外部事实。**没声明 = 没有设立权。** */
  assertsOf(kind: string): readonly string[] {
    return this.specs.get(kind)?.asserts ?? [];
  }

  /** 哪几种 kind 参与某一类事实的反查提及。 */
  mentionKindsFor(attribute: string): string[] {
    return this.names().filter((k) => (this.specs.get(k)?.mentions ?? []).includes(attribute));
  }
}

// ---------------------------------------------------------------- 纯函数

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function defaultRand(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  // 拿不到就直说,不静默退回 Math.random —— 铸 id 本来就该用密码学随机。
  if (!c?.getRandomValues) throw new Error('没有 crypto.getRandomValues —— 传 opts.rand 显式指定随机源');
  return c.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

/** 26 位 ULID:10 位时间 + 16 位随机,字典序 ≈ 时间序。 */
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
 * 指纹。`imul(h,31) + charCodeAt` → base36。
 *
 * **这不是设计题,是既成的对外契约**:book-mcp 的 416,906 条与 ccaas 的消费方都按它算,
 * 且消费方 pin 了具体值。只要「同文同指纹、改字换指纹」,不防碰撞攻击。
 *
 * ponytail: 已知缺陷 —— 按 UTF-16 码元迭代,BMP 外字符在 Python 侧码元数不同,会静默给出
 * 不同指纹。修它是单独一项(要同时改三份实现 + 全量重算)。
 */
export function fingerprint(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function at(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj);
}

/** `:n4` —— 定长 4 位小数。缺失编成空串,不填推测值。 */
function render(v: unknown, fmt?: string): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => render(x, fmt)).join(',');
  if (fmt === 'n4') {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`:n4 只能用在数字上,拿到 ${JSON.stringify(v)}`);
    return n.toFixed(4);
  }
  return String(v);
}
