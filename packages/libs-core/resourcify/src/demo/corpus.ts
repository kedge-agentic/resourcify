/**
 * 示范语料的形状。
 *
 * 语料是纯数据，不含任何逻辑：新增一套语言只需要增加一个数据文件，并在 `CORPORA` 中登记，
 * 不必修改抽取器与种子程序。这是「英文语料是纯数据补充」这一要求的落点。
 *
 * 语料内一律用 key 指代条目，不用 id：id 在运行时生成，语料写不出来。种子程序在需要时
 * 依据 key 解析出 id。
 */
import type { Provenance } from '../domain/entry.js';
import type { KindSpec } from '../domain/kind.js';

export const LANGS = ['zh', 'en'] as const;
export type Lang = (typeof LANGS)[number];

export function isLang(value: string): value is Lang {
  return (LANGS as readonly string[]).includes(value);
}

/** 一份随语料一同写入注册表的材料。种子程序把它写到磁盘，再按字节登记为原件。 */
export interface Material {
  file: string;
  text: string;
}

/** 一份原件的登记参数。`file` 指向 `materials` 中的同名条目。 */
export interface SourceSpec {
  kind: string;
  segments: string[];
  file: string;
  title: string;
  docNumber: string;
  from: string;
  basis: Provenance;
  mediaType: string;
  /** 废止清单中出现的旧文号。属于印刷来源，直接建立关系，不进入队列。 */
  supersedes?: string[];
  supersedesText?: string;
}

/**
 * 判定规则的参数。
 *
 * 正则以字符串保存，由抽取器构造：语料因此可以整体替换为另一种语言的排版习惯，
 * 而抽取器本身不必改动。
 */
export interface ExtractSpec {
  /** key 的第一段。 */
  process: string;
  /** 阶段标题行，第一个捕获组是阶段名。 */
  stagePattern: string;
  /** 步骤行，第一个捕获组是编号，第二个是正文。 */
  stepPattern: string;
  extractorVersion: string;
  /** 由步骤正文截取标题的长度。 */
  titleLength: number;
}

/** 预先录好的一条裁定。目标条目由 key 指定，运行时解析为 id。 */
export interface DecisionSpec {
  key: string;
  action: 'supersededBy' | 'retire' | 'inherit' | 'keep' | 'skip';
  targetKey?: string;
  provenance?: Provenance;
  basis?: string;
  reason?: string;
  /** 只用于 retire：废止的生效日期。 */
  from?: string;
}

export interface AdjudicationSpec {
  kind: string;
  by: string;
  decisions: DecisionSpec[];
}

/** 一个版次的处理：抽取哪几层，对账停下时用哪些裁定。 */
export interface EditionSpec {
  /** 这一版对应的原件文号。 */
  docNumber: string;
  /** 容器在前，子项在后。 */
  layers: Array<{ layer: 'stage' | 'step'; kind: string }>;
  adjudications?: AdjudicationSpec[];
}

/** 一条事实断言。证据由文号指定，运行时解析为原件的 id。 */
export interface FactSpec {
  kind: string;
  subject: string;
  attribute: string;
  value: string;
  from: string;
  evidenceDoc: string;
  provenance: Provenance;
}

/** 反查提及并裁定其产出的警示候选。 */
export interface SweepSpec {
  subject: string;
  attribute: string;
  by: string;
  /** 接受队列中的哪几条，序号从 1 起。 */
  accept: number[];
}

export type NominationSpec =
  | { type: 'alias'; from: string; to: string; evidence: string; provenance: Provenance }
  | { type: 'entrypoint'; scenario: string; idKind: string; idKeys: string[]; evidence: string; provenance: Provenance };

export interface Corpus {
  lang: Lang;
  /** 供命令输出使用的一句说明。 */
  summary: string;
  /** 材料写入注册表的哪个子目录。 */
  materialDir: string;
  materials: Material[];
  kinds: Record<string, KindSpec>;
  /** 覆盖声明。由入口层插件写入，核心不解释。 */
  coverage: { scenarios: Array<{ scenario: string; covered: boolean; expectedIds?: string[] }> };
  sources: SourceSpec[];
  extract: ExtractSpec;
  editions: EditionSpec[];
  facts: FactSpec[];
  sweep: SweepSpec;
  /** 在提交候选之前实际执行的查询，用于产生真实的未命中记录。 */
  probes: string[];
  nominations: NominationSpec[];
}

/**
 * 已经就绪的语料。补一种语言只需增加一个数据文件并在此登记，其余代码不必改动。
 *
 * 两套语料结构相同、内容独立，不是互为译文：中文语料的 key 中含中文段值，直接翻译会改变
 * key 与指纹。两份各自构建，互不影响。
 */
export const CORPORA: Partial<Record<Lang, () => Promise<Corpus>>> = {
  zh: async () => (await import('./corpus.zh.js')).ZH,
  en: async () => (await import('./corpus.en.js')).EN,
};

export function availableLangs(): Lang[] {
  return LANGS.filter((l) => CORPORA[l]);
}

export async function corpusFor(lang: Lang): Promise<Corpus> {
  const load = CORPORA[lang];
  if (!load) {
    throw new Error(`${lang} 语料尚未提供。当前可用的语料：${availableLangs().join('、')}。`);
  }
  return load();
}
