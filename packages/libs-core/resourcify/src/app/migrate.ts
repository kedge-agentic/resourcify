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
import type { ChangeMode } from '../domain/proposal.js';
import { kindsTouched } from './apply.js';
import { listProposals, supersedeProposals } from './proposal.js';
import { Blocked, withLock, type Context } from './context.js';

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
export function declareKind(ctx: Context, kind: string, spec: KindSpec): Promise<DeclareResult> {
  return withLock(ctx, 'declare-kind', (locked) => declareKindLocked(locked, kind, spec));
}

async function declareKindLocked(ctx: Context, kind: string, spec: KindSpec): Promise<DeclareResult> {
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
  /**
   * 生成计划时的状态摘要：当时的类型声明，以及该资源全部条目的 id 与 key。
   *
   * 应用时重新算一遍并比对。不比对的话，计划与应用之间新增的条目不在 rekey 映射里，
   * 会以旧形状的 key 留在新声明之下；而一份旧计划还会覆盖此间保存的声明。
   */
  base: string;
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

  // 指纹会变的不只是「指纹口径变了」这一种。口径里含 `key` 时，换了位置的那些条目指纹也会变。
  // 漏掉这一种会留下一批按旧 key 算出的指纹，而下一次重新抽取会把它们全部判定为已修订。
  const ruleChanged = changes.some((c) => c.tier === 'refingerprint');
  const keyDependent = (input.next.fingerprint?.fields ?? []).some((f) => f === 'key' || f.startsWith('key:'));
  const refingerprint = ruleChanged ? entries.length : keyDependent ? rekey.length : 0;
  const open = await listProposals(ctx);
  const supersedes = open.filter((p) => touches(ctx, p.items, input.kind)).map((p) => p.id);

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
    base: baselineOf(before, entries),
  };
}

/** 声明与全部条目的位置。任一处发生变化，此前算出的计划就不再适用。 */
function baselineOf(spec: KindSpec, entries: readonly Entry[]): string {
  const rows = entries.map((e) => `${e.id}\t${e.key}`).sort();
  return JSON.stringify({ spec, rows });
}

/**
 * 一份提案是否涉及某一种资源。
 *
 * 只看 `payload.kind` 是不够的：`advise`、`retire`、`supersede` 这些模式的载荷里没有 kind，
 * 只有 id，而它们同样会因声明变更而不再成立。
 */
function touches(ctx: Context, items: ReadonlyArray<{ mode: ChangeMode; payload: Record<string, unknown> }>, kind: string): boolean {
  return items.some((i) => kindsTouched(ctx, i.mode, i.payload).includes(kind));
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
  return withLock(ctx, 'migrate', async (ctx) => {
    const declared = await ctx.store.kinds();
    // 取得锁之后重新比对基线：计划与应用之间可能新增了条目，也可能有人改过声明。
    const now = baselineOf(declared[plan.kind] ?? ({} as KindSpec), await ctx.store.entries(plan.kind).read());
    if (now !== plan.base) {
      throw new Blocked(`注册表在计划生成之后发生了变化（条目或类型声明）。请重新生成计划：resourcify migrate --kind ${plan.kind} --to <新声明.json>`);
    }
    const next = { ...declared, [plan.kind]: plan.next };
    const kinds = new Kinds(next);
    await ctx.store.declareKinds(next);

    const entries = await ctx.store.entries(plan.kind).read();
    const byId = new Map(plan.rekey.map((r) => [r.id, r.to]));
    const rewritten: Entry[] = entries.map((e) => {
      // id 不变。这是整次迁移的不变量：改的是位置与指纹口径，不是身份。
      const moved: Entry = { ...e, key: byId.get(e.id) ?? e.key };
      // 先换 key 再算指纹：指纹口径可以包含 key，按换之前的那一份算会留下一批对不上的指纹。
      // 只要口径是框架能算的，就无条件重算：内容没变时结果相同，而「忘了重算」这一类错误
      // 不会留下任何痕迹，判断什么时候该算不如每次都算。
      const computable = !!kinds.spec(plan.kind)?.fingerprint?.fields?.length;
      return computable ? { ...moved, fingerprint: kinds.fingerprintOf(plan.kind, moved) } : moved;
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
  });
}
