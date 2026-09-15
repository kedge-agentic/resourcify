/**
 * 类型声明的变更分级。
 *
 * 已发布的 key 与指纹规则是兼容性契约。分级依据是**对已经发出去的引用造成什么后果**，
 * 不是改动看起来有多大。
 *
 * **id 永不改变。** 迁移改的是位置与指纹口径，不是身份。改前缀等于更换全部 id，因此它被禁止，
 * 而不是被归入某一级。
 *
 * 段位的名称只用于报错与文档，不参与 key 的拼接：key 由段值拼成。因此重命名一段不会改变任何
 * key，真正改变 key 的只有段数变化。
 */
import type { KindSpec } from './kind.js';

export type MigrationTier = 'safe' | 'rekey' | 'refingerprint' | 'forbidden';

export interface MigrationChange {
  field: string;
  from: unknown;
  to: unknown;
  tier: MigrationTier;
  consequence: string;
}

const TIER_ORDER: Record<MigrationTier, number> = { safe: 0, refingerprint: 1, rekey: 2, forbidden: 3 };

/** 取最重的一级：一次变更里只要有一项被禁止，整次就不能进行。 */
export function tierOf(changes: readonly MigrationChange[]): MigrationTier {
  return changes.reduce<MigrationTier>((worst, c) => (TIER_ORDER[c.tier] > TIER_ORDER[worst] ? c.tier : worst), 'safe');
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const segmentsOf = (s: KindSpec): readonly string[] => s.position?.segments ?? [];

/** 逐字段比较两份声明，给出每一项的后果。 */
export function planChanges(before: KindSpec, after: KindSpec): MigrationChange[] {
  const out: MigrationChange[] = [];

  if (before.prefix !== after.prefix) {
    out.push({
      field: 'prefix',
      from: before.prefix,
      to: after.prefix,
      tier: 'forbidden',
      consequence: 'id 一次生成、永不复用。更换前缀等于更换全部 id，已经发出去的每一条引用都会失效。',
    });
  }

  const [b, a] = [segmentsOf(before), segmentsOf(after)];
  if (b.length !== a.length) {
    out.push({
      field: 'position.segments',
      from: b,
      to: a,
      tier: 'rekey',
      consequence: `段数由 ${b.length} 变为 ${a.length}，全部 key 需要重算。id 不变，但新的段值无法由框架推断，必须逐条提供。`,
    });
  } else if (!same(b, a)) {
    out.push({
      field: 'position.segments',
      from: b,
      to: a,
      tier: 'safe',
      consequence: '只是段位的名称变化。名称用于报错与文档，不参与拼接，因此没有任何 key 改变。',
    });
  }

  if (!!before.position?.lastOptional !== !!after.position?.lastOptional) {
    out.push({
      field: 'position.lastOptional',
      from: !!before.position?.lastOptional,
      to: !!after.position?.lastOptional,
      tier: 'safe',
      consequence: '只影响此后的校验，已有的 key 不变。由可选改为必填时，缺末段的旧条目将无法通过验收。',
    });
  }

  if (!same(before.fingerprint, after.fingerprint)) {
    out.push({
      field: 'fingerprint',
      from: before.fingerprint,
      to: after.fingerprint,
      tier: 'refingerprint',
      consequence: '全部指纹重算。记录了指纹的消费方会把整库判定为已修订，而这正是指纹应起的作用。',
    });
  }

  if (!same(before.conflictPolicy ?? 'none', after.conflictPolicy ?? 'none')) {
    out.push({
      field: 'conflictPolicy',
      from: before.conflictPolicy ?? 'none',
      to: after.conflictPolicy ?? 'none',
      tier: 'safe',
      consequence: '只影响伴随信息的计算，条目不变。由策略裁定改为人工裁定后，此前自动裁定过的冲突会重新出现。',
    });
  }

  for (const field of ['asserts', 'mentions'] as const) {
    if (!same(before[field] ?? [], after[field] ?? [])) {
      const removed = (before[field] ?? []).filter((x) => !(after[field] ?? []).includes(x));
      out.push({
        field,
        from: before[field] ?? [],
        to: after[field] ?? [],
        tier: 'safe',
        consequence: removed.length
          ? `不触碰数据。移除了 ${removed.join('、')}，此后这一种资源不再${field === 'asserts' ? '设立' : '参与反查'}该属性，已有的事实与警示保留。`
          : '纯附加，不触碰数据。',
      });
    }
  }

  return out;
}

/** 新增一种声明时的形状检查。前缀是识别类型的唯一线索，因此不能与任何既有的重复。 */
export function conflictsWith(name: string, spec: KindSpec, existing: Readonly<Record<string, KindSpec>>): string | undefined {
  if (existing[name]) return `'${name}' 已经声明过。变更既有声明请使用迁移，不要重新声明。`;
  const taken = Object.entries(existing).find(([, s]) => s.prefix === spec.prefix);
  if (taken) return `前缀 '${spec.prefix}' 已被 '${taken[0]}' 使用。前缀是识别类型的唯一线索，不能共用。`;
  return undefined;
}
