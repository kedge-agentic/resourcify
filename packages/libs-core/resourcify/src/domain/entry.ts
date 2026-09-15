/**
 * 一条资源，以及判定规则提交的候选记录。
 *
 * `status`、`validity`、前向指针、advisory 不在 `Entry` 中（§6.4）：它们是伴随信息，
 * 在材料未变时也会变化，放入条目会污染对账。serve 层随条目一起返回它们，但不存储在条目内。
 */

/** 来源闭表（I6）。后缀是取值的一部分，不做结构化拆分（book-mcp `DECISIONS.md` D04）。 */
export const PROVENANCE = ['printed', 'ocr', 'derived', 'model:per-item', 'model:page-transcription', 'human'] as const;
export type Provenance = (typeof PROVENANCE)[number];

export function isProvenance(v: unknown): v is Provenance {
  return (PROVENANCE as readonly unknown[]).includes(v);
}

/** 与 ccaas `resource-core` 的 `Resource` 逐字段对齐，只多出 `provenance` 一项。 */
export interface Entry {
  /** I1。一次生成、永不复用、不含业务信息、不含分隔符。 */
  id: string;
  /** I2。位置，不是身份。重新抽取时的配对键，在 kind 内唯一。 */
  key: string;
  kind: string;
  title: string;
  description?: string;
  /** 正文或生成源。存储生成源优于存储像素。 */
  data?: unknown;
  /** I3。只回答内容是否变化，不回答是否为同一条。 */
  fingerprint: string;
  /** 至少包含 `sourceId`。没有它，产物来自哪一份材料无法验证（I8）。 */
  sources?: Array<{ sourceId: string; [k: string]: unknown }>;
  extractorVersion?: string;
  /**
   * I6，来源按字段记录，而不是整条一个值。键是点号路径，值取自闭表。
   * `model:page-transcription`（实测误配率 17 至 27 个百分点）与 `model:per-item`（0 至 1 个百分点）在数据中的形态完全相同。
   */
  provenance?: Record<string, Provenance>;
}

/** 判定规则提交的一条候选记录。框架负责拼接 key、计算指纹、生成 id；抽取器不自行拼接。 */
export interface Candidate {
  segments: (string | number | null)[];
  title: string;
  description?: string;
  data?: unknown;
  sources?: Entry['sources'];
  provenance?: Entry['provenance'];
  /** 只进入对账报告，不进入条目。 */
  origin?: string;
  /** 只有 `external` 指纹的 kind 才携带此项。框架无法计算该类指纹，由判定规则提交。 */
  fingerprint?: string;
}

/** 候选文件。框架只调用判定规则，不关心它的实现方式。 */
export interface CandidateFile {
  kind: string;
  extractorVersion?: string;
  records: Candidate[];
}

/** 已拼接 key、已计算指纹、尚未确定 id 的一条记录。它是 ingest 的产物，也是 reconcile 的输入。 */
export interface Staged extends Omit<Entry, 'id'> {
  id?: string;
  origin?: string;
}
