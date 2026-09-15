/**
 * 类型声明的新增与迁移。
 *
 * 迁移先出计划，再单独应用：计划回答「会影响多少条、哪些 key 会变、哪些消费方会看到整库已修订」，
 * 这些问题必须在动手之前回答，而不是之后解释。
 *
 * **id 永不改变。** 迁移改的是位置与指纹口径，不是身份。
 */
import { Kinds, type KindSpec, type Segment } from '../domain/kind.js';
import { conflictsWith, planChanges, tierOf, type MigrationChange, type MigrationTier } from '../domain/migrate.js';
import { indexable } from '../domain/companion.js';
import type { Entry } from '../domain/entry.js';
import { listProposals, supersedeProposals } from './proposal.js';
import { Blocked, type Context } from './context.js';

export interface DeclareResult {
  kind: string;
  spec: KindSpec;
  total: number;
}

/**
 * 新增一种声明。
 *
 * 它不触碰任何数据，因此不需要计划：没有条目属于一种尚未存在的资源。
 */
export async function declareKind(ctx: Context, kind: string, spec: KindSpec): Promise<DeclareResult> {
  const existing = await ctx.store.kinds();
  const clash = conflictsWith(kind, spec, existing);
  if (clash) throw new Error(clash);
  // 先构造一次：形状不合法时在写入之前就抛出，而不是写进去之后在下一次打开时才发现。
  const next = { ...existing, [kind]: spec };
  new Kinds(next);
  await ctx.store.declareKinds(next);
  return { kind, spec, total: Object.keys(next).length };
}

export interface RekeyRow {
  id: string;
  from: string;
  to: string;
}

export interface MigrationPlan {
  kind: string;
  changes: MigrationChange[];
  tier: MigrationTier;
  /** 受影响的条目数。 */
  entries: number;
  /** key 的新旧映射。只有需要重算 key 时才有内容。 */
  rekey: RekeyRow[];
  /** 指纹会变化的条目数。 */
  refingerprint: number;
  /** 应用之后会被作废的未决提案。类型声明一变，依据旧声明写出的提案全部不再成立。 */
  supersedes: string[];
  /** 非空时不能应用，内容是原因。 */
  blocked?: string;
  next: KindSpec;
}

export interface MigrateInput {
  kind: string;
  next: KindSpec;
  /** 段数变化时，每条条目的新段值。框架推断不出它，必须逐条提供。 */
  keys?: Readonly<Record<string, readonly Segment[]>>;
}

export async function planMigration(ctx: Context, input: MigrateInput): Promise<MigrationPlan> {
  const declared = await ctx.store.kinds();
  const before = declared[input.kind];
  if (!before) throw new Error(`'${input.kind}' 未声明。新增一种声明请使用 add-kind，不要使用迁移。`);

  const changes = planChanges(before, input.next);
  const tier = tierOf(changes);
  const entries = await ctx.store.entries(input.kind).read();
  const after = new Kinds({ ...declared, [input.kind]: input.next });

  const rekey: RekeyRow[] = [];
  let blocked: string | undefined;
  if (tier === 'forbidden') {
    blocked = changes.find((c) => c.tier === 'forbidden')?.consequence;
  } else if (changes.some((c) => c.tier === 'rekey')) {
    const missing: string[] = [];
    for (const e of entries) {
      const segments = input.keys?.[e.id];
      if (!segments) {
        missing.push(e.id);
        continue;
      }
      rekey.push({ id: e.id, from: e.key, to: after.composeKey(input.kind, segments) });
    }
    if (missing.length) {
      blocked = `段数发生变化，${missing.length} / ${entries.length} 条条目缺少新的段值。新的段值无法由框架推断，请逐条提供（--keys）。示例：${missing.slice(0, 3).join('、')}`;
    } else {
      const seen = new Map<string, string>();
      for (const r of rekey) {
        const taken = seen.get(r.to);
        if (taken) blocked = `新的段值造成位置冲突：${taken} 与 ${r.id} 都落在 ${r.to}。位置在同一种资源内必须唯一。`;
        seen.set(r.to, r.id);
      }
    }
  }

  const refingerprint = changes.some((c) => c.tier === 'refingerprint') ? entries.length : 0;
  const open = await listProposals(ctx);
  const supersedes = open.filter((p) => touches(p.items, input.kind)).map((p) => p.id);

  return {
    kind: input.kind,
    changes,
    tier,
    entries: entries.length,
    rekey,
    refingerprint,
    supersedes,
    ...(blocked ? { blocked } : {}),
    next: input.next,
  };
}

/** 一份提案是否涉及某一种资源。载荷的形状按模式而异，因此只看它提到的 kind。 */
function touches(items: ReadonlyArray<{ payload: Record<string, unknown> }>, kind: string): boolean {
  return items.some((i) => i.payload.kind === kind);
}

export interface MigrateResult {
  plan: MigrationPlan;
  rewritten: number;
  superseded: number;
  decision: string;
}

/**
 * 应用一次迁移。
 *
 * 顺序是刻意的：先写声明，再重算条目，最后作废提案。声明写在前面，因为重算要按新的声明进行；
 * 作废放在最后，因为它依赖的是「声明已经变了」这个既成事实。
 */
export async function applyMigration(ctx: Context, plan: MigrationPlan): Promise<MigrateResult> {
  if (plan.blocked) throw new Blocked(`不能应用这次迁移：${plan.blocked}`);
  const release = await ctx.store.lock('migrate');
  try {
    const declared = await ctx.store.kinds();
    const next = { ...declared, [plan.kind]: plan.next };
    const kinds = new Kinds(next);
    await ctx.store.declareKinds(next);

    const entries = await ctx.store.entries(plan.kind).read();
    const byId = new Map(plan.rekey.map((r) => [r.id, r.to]));
    const rewritten: Entry[] = entries.map((e) => {
      const key = byId.get(e.id) ?? e.key;
      // id 不变。这是整次迁移的不变量：改的是位置与指纹口径，不是身份。
      const fingerprint = plan.refingerprint && kinds.spec(plan.kind)?.fingerprint?.fields ? kinds.fingerprintOf(plan.kind, e) : e.fingerprint;
      return { ...e, key, fingerprint };
    });
    if (plan.rekey.length || plan.refingerprint) {
      await ctx.store.entries(plan.kind).write(rewritten);
      await ctx.store.index(plan.kind).build(indexable(rewritten, (await ctx.store.marks.read()).status ?? {}));
    }

    // 依据旧声明写出的未决提案不再成立。整批作废比逐项重新判定更简单，出错的可能也更小，
    // 而类型声明的变更很少发生且必然经过人工批准。
    const superseded = plan.supersedes.length ? await supersedeProposals(ctx, { reason: `'${plan.kind}' 的类型声明已变更，依据旧声明写出的提案需要重新生成。`, ids: plan.supersedes }) : 0;
    const decision = await ctx.store.decision(`migrate-${plan.kind}`, plan, ctx.now().toISOString());
    return { plan, rewritten: plan.rekey.length || plan.refingerprint ? rewritten.length : 0, superseded, decision };
  } finally {
    await release();
  }
}
