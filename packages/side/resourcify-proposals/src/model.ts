/**
 * 变更提案：Agent 与人之间的交换形态，也是未决建议的存储形态。
 *
 * Agent 不直接修改数据。它产出提案，提案中每一项带一个变更模式与一个可否自动接受的判定，
 * 人查看提案，接受或驳回。可自动接受的项在产出时立即应用，提案只保留无法自动决定的部分。
 *
 * ## 两条支点
 *
 * **变更模式是闭表。** Agent 只能从这些里面选，不能发明第十六种改法；遇到无法归入的情况
 * 必须停止并报告。没有闭表时，一个不认识的情况会被强行归入最接近的模式，而这件事没有任何
 * 检查会发现。
 *
 * **接受时重新校验前提。** 生成时算出的 `auto` 是预测，不是承诺。缺了基线校验，两份依据
 * 同一版内容生成的提案先后接受时，前一次修改会被静默覆盖：key 在、id 未变，一切检查都通过，
 * 而结果是错的。
 */
import type { Provenance, Relation } from '@kedge-agentic/resourcify';

export const PROPOSAL_SCHEMA = 'resourcify/proposal/1';

/** 系统已经知道的全部变更形态。新增一种改法必须先进这张表。 */
export const CHANGE_MODES = [
  'add',
  'revise',
  'supersede',
  'correct',
  'retire',
  'conflict',
  'advise',
  'assert-fact',
  'link-entity',
  'alias',
  'axis',
  'entrypoint',
  'declare-kind',
  'migrate-kind',
  'out-of-coverage',
] as const;
export type ChangeMode = (typeof CHANGE_MODES)[number];

/** 类型声明是兼容性契约，触及它的提案需要串行，见 `schemaImpact`。 */
export const SCHEMA_MODES: ReadonlySet<ChangeMode> = new Set(['declare-kind', 'migrate-kind']);

/**
 * 产出方。
 *
 * 自动与否取决于产出方，不只取决于来源等级：来源等级描述的是材料，不是提取者的可靠性。
 * 一份文件上印着废止条款，这件事的 provenance 确实是 `printed`，但「这段文字是废止条款」
 * 以及「它指向哪一份旧文件」是 Agent 的判断。把来源等级当作自动接受的开关，等于给 Agent
 * 留了一个绕过裁定的标签。
 */
export type Producer = 'human' | 'agent';

/** 这次处理有没有触及类型声明。日常使用中绝大多数导入不触及，标记让使用者不必逐份核对。 */
export type SchemaImpact = 'fits' | 'deferred' | 'blocked';

export type ItemStatus = 'pending' | 'accepted' | 'rejected' | 'blocked';
export type ProposalStatus = 'open' | 'accepted' | 'rejected' | 'superseded';

/**
 * 生成这一项时所依据的状态。接受时逐一比对，不一致即为受阻。
 *
 * 各字段按模式取用：`add` 记录当时该位置为空，`revise` 记录条目的指纹，
 * 取代与更正记录目标的关系摘要，事实类记录当时的现行值。
 */
export interface Base {
  /** 条目在生成时的指纹。`null` 表示当时该位置上没有条目。 */
  fingerprint?: string | null;
  /** 目标条目当时的出向关系摘要。 */
  relations?: string;
  /** 主体与属性在生成时的现行值。`null` 表示当时没有现行值。 */
  currentValue?: string | null;
  /** 条目当时的状态。 */
  status?: 'active' | 'retired';
}

export interface ProposalItem {
  /** 提案内唯一。依赖、重试跳过、结果记录都以它为准。 */
  id: string;
  mode: ChangeMode;
  /** 生成时算出的预测，不是承诺。接受时重新判定。 */
  auto: boolean;
  status: ItemStatus;
  /** 受阻或驳回的原因。必须写得下来。 */
  reason?: string;
  /** 同一提案内的前置项 id。前置项未成功时本项不执行。 */
  dependsOn?: string[];
  base?: Base;
  /** 为什么需要这一项，供人查看提案时判断。 */
  why?: string;
  /**
   * 模式各自的载荷。形状由 `mode` 决定。
   *
   * 这里不用判别联合：载荷可能来自 Agent，是不可信输入，编译期的类型约束对它不起作用，
   * 校验只能在应用时进行。
   */
  payload: Record<string, unknown>;
  /** 应用之后的产物标识，供复核与重试跳过。 */
  applied?: { at: string; ids?: string[] };
}

export interface ProposalOrigin {
  by: Producer;
  /** 触发这次处理的原话或命令。 */
  prompt?: string;
  at: string;
}

export interface Proposal {
  schema: typeof PROPOSAL_SCHEMA;
  id: string;
  status: ProposalStatus;
  origin: ProposalOrigin;
  schemaImpact: SchemaImpact;
  items: ProposalItem[];
  /** `superseded` 时必填：作废的原因，例如被更新的提案取代。 */
  reason?: string;
  /**
   * 生成时各项涉及的资源种类的声明摘要。接受时声明已经改变的项受阻：依据旧声明写出的项
   * 不再成立。比对在本包内完成，核心的迁移不需要知道提案的存在。
   */
  declared?: Record<string, string>;
  supersededBy?: string;
}

/**
 * 可否自动接受。
 *
 * 划线的依据是**有没有唯一正确答案**，不是风险高低。可自动的那些是机械的，算得出来也
 * 复算得出来；不可自动的那些需要判断：结构是否变了、两者是否矛盾、这两个名字是不是同一个人、
 * 这一类材料值不值得单独建一种资源。
 */
export function isAutoAcceptable(mode: ChangeMode, producer: Producer): boolean {
  switch (mode) {
    case 'add':
    case 'revise':
      return true;
    case 'assert-fact':
      // 事实库只接受人工确认的写入：Agent 产出的事实一律只进入队列（Agent 只能提交候选）。
      return producer === 'human';
    case 'advise':
      // 人工录入的警示随条目返回；Agent 产出的一律只进入队列。
      return producer === 'human';
    default:
      return false;
  }
}

/** 关系摘要：目标条目当时的出向关系。排序后拼接，因此顺序变化不构成差异。 */
export function relationDigest(relations: readonly Relation[], of: string): string {
  return relations
    .filter((r) => r.from === of)
    .map((r) => `${r.type}>${r.to}`)
    .sort()
    .join(',');
}

/** 只要还有 `pending` 或 `blocked` 项，整份提案保持 `open`，受阻项不会因此消失。 */
export function statusOf(items: readonly ProposalItem[]): ProposalStatus {
  if (items.some((i) => i.status === 'pending' || i.status === 'blocked')) return 'open';
  return items.some((i) => i.status === 'accepted') ? 'accepted' : 'rejected';
}

export const isOpen = (p: Proposal): boolean => p.status === 'open';

/** 前置项未被接受时本项不执行。依赖只在同一份提案内有效。 */
export function unmetDependency(item: ProposalItem, items: readonly ProposalItem[]): string | undefined {
  for (const dep of item.dependsOn ?? []) {
    const hit = items.find((i) => i.id === dep);
    if (!hit) return `依赖的项 ${dep} 不在本提案中`;
    if (hit.status !== 'accepted') return `前置项 ${dep} 尚未被接受（当前为 ${hit.status}）`;
  }
  return undefined;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function isChangeMode(v: unknown): v is ChangeMode {
  return (CHANGE_MODES as readonly unknown[]).includes(v);
}

/** 不可信输入进入队列前先校验形状。载荷的内容由应用时按模式校验。 */
export function isProposalItem(value: unknown): value is ProposalItem {
  if (!value || typeof value !== 'object') return false;
  const i = value as Record<string, unknown>;
  if (!text(i.id) || !isChangeMode(i.mode) || typeof i.auto !== 'boolean') return false;
  if (!['pending', 'accepted', 'rejected', 'blocked'].includes(i.status as string)) return false;
  if (i.dependsOn !== undefined && (!Array.isArray(i.dependsOn) || !i.dependsOn.every(text))) return false;
  return !!i.payload && typeof i.payload === 'object';
}

export function isProposal(value: unknown): value is Proposal {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  if (p.schema !== PROPOSAL_SCHEMA || !text(p.id)) return false;
  if (!['open', 'accepted', 'rejected', 'superseded'].includes(p.status as string)) return false;
  if (!['fits', 'deferred', 'blocked'].includes(p.schemaImpact as string)) return false;
  const o = p.origin as Record<string, unknown> | undefined;
  if (!o || (o.by !== 'human' && o.by !== 'agent') || !text(o.at)) return false;
  return Array.isArray(p.items) && p.items.every(isProposalItem);
}

/** 供人阅读的呈现。与待裁定清单同构：固定几个部分，缺任何一部分都等于让人凭印象裁定。 */
export function renderProposal(p: Proposal): string {
  const L: string[] = [];
  const open = p.items.filter((i) => i.status === 'pending' || i.status === 'blocked');
  L.push(`# 提案 ${p.id} · ${p.status}`, '');
  L.push(`产出方：${p.origin.by === 'agent' ? 'Agent' : '人工'}${p.origin.prompt ? `　原话：${p.origin.prompt}` : ''}`);
  L.push(`时间：${p.origin.at}　类型声明：${schemaImpactText(p.schemaImpact)}`);
  L.push(`共 ${p.items.length} 项，已应用 ${p.items.filter((i) => i.status === 'accepted').length} 项，待处理 ${open.length} 项。`, '');
  if (p.reason) L.push(`作废原因：${p.reason}${p.supersededBy ? `，已由 ${p.supersededBy} 取代` : ''}`, '');

  p.items.forEach((it, n) => {
    L.push('```');
    L.push(`[${n + 1}/${p.items.length}] ${it.id}　${it.mode}　${statusText(it.status)}`);
    if (it.why) L.push(`  为什么：${it.why}`);
    if (it.reason) L.push(`  原因：${it.reason}`);
    if (it.dependsOn?.length) L.push(`  前置：${it.dependsOn.join('、')}`);
    L.push(`  载荷：${JSON.stringify(it.payload)}`);
    L.push('```');
  });
  if (open.length) {
    L.push('', '不预选默认动作。逐项决定后执行：', '', '```bash', `resourcify proposals ${p.id} --accept <序号>`, `resourcify proposals ${p.id} --reject <序号> --basis '<理由>'`, '```');
  }
  return L.join('\n');
}

const statusText = (s: ItemStatus): string => ({ pending: '待处理', accepted: '已应用', rejected: '已驳回', blocked: '受阻' })[s];

const schemaImpactText = (s: SchemaImpact): string =>
  ({ fits: '未触及', deferred: '有材料不匹配，已留在未归档清单', blocked: '必须先变更类型声明' })[s];

/** 事实与警示等需要来源等级的载荷共用这一条校验。 */
export const isProvenanceValue = (v: unknown, closed: readonly Provenance[]): v is Provenance => (closed as readonly unknown[]).includes(v);
