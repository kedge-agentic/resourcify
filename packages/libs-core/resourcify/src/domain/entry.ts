/**
 * 一条资源,以及判据交出来的候选。
 *
 * **`status` / `validity` / 前向指针 / advisory 不在 `Entry` 里**(§6.4):它们是伴随信息,
 * 材料没变也会变,进了条目会污染对账。serve 层随条目返回,不存在条目里。
 */

/** 来源闭表(I6)。后缀是取值的一部分,不做结构化拆分(book-mcp `DECISIONS.md` D04)。 */
export const PROVENANCE = ['printed', 'ocr', 'derived', 'model:per-item', 'model:page-transcription', 'human'] as const;
export type Provenance = (typeof PROVENANCE)[number];

export function isProvenance(v: unknown): v is Provenance {
  return (PROVENANCE as readonly unknown[]).includes(v);
}

/** 与 ccaas `resource-core` 的 `Resource` 逐字对齐,多出来的只有 `provenance`。 */
export interface Entry {
  /** I1。铸造一次、永不复用、不含业务信息、不含分隔符。 */
  id: string;
  /** I2。位置,不是身份。重抽取时的配对键。kind 内唯一。 */
  key: string;
  kind: string;
  title: string;
  description?: string;
  /** 正文 / 生成源。存生成源优于存像素。 */
  data?: unknown;
  /** I3。只答「变没变」,不答「是不是同一条」。 */
  fingerprint: string;
  /** 至少含 `sourceId` —— 没有它,产物来自哪一份材料无法验证(I8)。 */
  sources?: Array<{ sourceId: string; [k: string]: unknown }>;
  extractorVersion?: string;
  /**
   * I6 · **来源随字段走**,不是整条一个值。键是点号路径,值取自闭表。
   * `model:page-transcription`(实测误配 17–27%)与 `model:per-item`(0–1%)在数据里长得一模一样。
   */
  provenance?: Record<string, Provenance>;
}

/** 判据交出来的一条。框架负责拼 key、算指纹、铸 id —— **抽取器不自己拼**。 */
export interface Candidate {
  segments: (string | number | null)[];
  title: string;
  description?: string;
  data?: unknown;
  sources?: Entry['sources'];
  provenance?: Entry['provenance'];
  /** 只进对账报告,不进条目。 */
  origin?: string;
  /** 只有 `external` 指纹的 kind 才带 —— 框架算不了那种,判据交。 */
  fingerprint?: string;
}

/** 候选文件。框架只调用判据,不看它怎么实现。 */
export interface CandidateFile {
  kind: string;
  extractorVersion?: string;
  records: Candidate[];
}

/** 已拼 key、已算指纹、还没定 id 的一条 —— ingest 的产物,reconcile 的输入。 */
export interface Staged extends Omit<Entry, 'id'> {
  id?: string;
  origin?: string;
}
