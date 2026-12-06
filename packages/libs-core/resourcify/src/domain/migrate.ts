/**
 * 类型声明的变更分级。
 *
 * 已发布的 key 与指纹规则是兼容性契约。分级依据是**对已经发出去的引用造成什么后果**，
 * 不是改动看起来有多大。
 *
 * **id 永不改变。** 迁移改的是位置与指纹口径，不是身份。改前缀等于更换全部 id，因此它被禁止，
 * 而不是被归入某一级。
 *
 * 段位的名称不参与 key 的拼接：key 由段值拼成。因此重命名一段不会改变任何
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
      consequence: '只是段位的名称变化。名称不参与拼接，也不参与容器关系的判断，因此没有任何 key 改变，已发出的引用、继承与现行视图都不受影响。',
    });
  }

  if (!!before.position?.lastOptional !== !!after.position?.lastOptional) {
    const toOptional = !!after.position?.lastOptional;
    out.push({
      field: 'position.lastOptional',
      from: !!before.position?.lastOptional,
      to: toOptional,
      // 不是安全变更：它改变的是 key 的合法形态，而已有的 key 不会随之调整。
      tier: 'rekey',
      consequence: toOptional
        ? '由必填改为可选。此后同一逻辑位置省略末段会拼出另一个 key，从而生成第二个 id，两条在数据上都合法却指同一处。已有的 key 需要逐条核对。'
        : '由可选改为必填。缺末段的旧条目在新声明下段数不足，既无法通过验收，也无法再被解析。这些条目需要补上末段。',
    });
  }

  if (!same(before.fingerprint, after.fingerprint)) {
    // 框架只能重算 `fields` 形态的指纹。新声明是 external 或干脆没有时，指纹归判定规则提交，
    // 迁移无从代劳；此时声称「全部重算」而实际保留旧值，是最典型的静默错误。
    const computable = !!after.fingerprint?.fields?.length;
    out.push({
      field: 'fingerprint',
      from: before.fingerprint,
      to: after.fingerprint,
      tier: computable ? 'refingerprint' : 'forbidden',
      consequence: computable
        ? '全部指纹重算。记录了指纹的消费方会把整库判定为已修订，而这正是指纹应起的作用。'
        : '新的指纹口径不由框架计算（external 或未声明），迁移无法代为重算。直接改会留下一批按旧口径算出的指纹，而没有任何检查会报告。请重新抽取这一种资源，由判定规则提交新的指纹。',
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

  if (!same(before.fields ?? {}, after.fields ?? {})) {
    const removed = Object.keys(before.fields ?? {}).filter((k) => !(k in (after.fields ?? {})));
    out.push({
      field: 'fields',
      from: before.fields ?? {},
      to: after.fields ?? {},
      tier: 'safe',
      consequence: removed.length
        ? `不触碰条目、id、key 与指纹。移除了字段 ${removed.join('、')}，读取资源描述的消费方此后看不到它们；单元条目本身仍可按 id 取得。容器关系由 fields 推出，被移除字段的单元不再继承这一种资源的取代关系，也不再出现在它的现行视图中。`
        : '不触碰条目、id、key 与指纹。改变资源描述；字段的单元种类有变化时，容器关系随之变化，需核对继承与现行视图。',
    });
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
