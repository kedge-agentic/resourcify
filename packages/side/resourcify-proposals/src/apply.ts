/**
 * 把一个变更模式落到实处，以及接受之前的前提校验。
 *
 * ## 为什么每一项都要重新校验前提
 *
 * 提案生成时算出的 `auto` 是预测，不是承诺。两份依据同一版内容生成的提案先后接受时，
 * 「key 仍在、id 未变」这类检查全部通过，而前一次修改被静默覆盖。基线比对是拦住这件事的
 * 唯一一道检查：不一致即为受阻，不应用，也不使整份提案失败。
 *
 * ## 关于重试
 *
 * 免费版不提供整批事务。数据写入与提案状态更新之间崩溃时，重试会再执行一次，因此每种效果
 * 都要么本身幂等（按位置写入、设置状态、去重后追加），要么在重复时明确报错而不是产生第二条。
 */
import {
  allEntries,
  allIds,
  assertSupersession,
  buildClosure,
  capture,
  declareKind,
  isIsoDate,
  isProvenance,
  retire,
  settleStatus,
  type Advisory,
  type Context,
  type Entry,
  type KindSpec,
  type Provenance,
  type RelationType,
  type Status,
} from '@kedge-agentic/resourcify';
import { assertFactFor, currentValue, kgDoc } from '@kedge-agentic/resourcify-facts';
import { adoptedDoc, buildLayer, coverageDoc, layerDoc, type Nomination } from '@kedge-agentic/resourcify-findability';
import { relationDigest, type ChangeMode, type ProposalItem } from './model.js';

export interface Applied {
  /** 本次产出或改动的标识，供复核与重试跳过。 */
  ids: string[];
  note?: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const pick = (p: Record<string, unknown>, k: string): string | undefined => (text(p[k]) ? (p[k] as string) : undefined);

/**
 * 位置上的既有条目是否正是本项要写的内容。
 *
 * 效果已经写入而 `applied` 标记尚未落盘时崩溃，重试会看到自己刚写的那一条。把它判成冲突
 * 会让这一项永远卡住，因此这里按内容识别：同一位置、同一指纹，就是同一次写入。
 */
function sameAsIntended(ctx: Context, kind: string, payload: Record<string, unknown>, hit: Entry): boolean {
  const body = pick(payload, 'text');
  if (!body) return false;
  try {
    return hit.fingerprint === ctx.kinds.fingerprintOf(kind, { ...hit, data: { text: body } });
  } catch {
    return false;
  }
}

/**
 * 一项涉及哪几种资源。
 *
 * 载荷的形状按模式而异，因此两处都取：显式的 `kind` 字段，以及各类 id 的前缀所指向的种类。
 * 挂载范围的判断依据它，所以宁可多认出一个也不要漏掉一个 —— 漏掉的那个正是会被越权写入的。
 */
export function kindsTouched(ctx: Context, mode: ChangeMode, payload: Record<string, unknown>): string[] {
  const out = new Set<string>();
  if (text(payload.kind)) out.add(payload.kind);
  if (text(payload.sourceKind)) out.add(payload.sourceKind);
  for (const field of ['id', 'from', 'to', 'supersededBy', 'evidence', 'entityId'] as const) {
    const v = payload[field];
    if (!text(v)) continue;
    const kind = ctx.kinds.kindOf(v);
    if (kind) out.add(kind);
  }
  // 入口层指向的 id 也要算进去：一条别名可以把范围外的条目摆到使用者面前。
  if (Array.isArray(payload.ids)) {
    for (const v of payload.ids) {
      const kind = text(v) ? ctx.kinds.kindOf(v) : undefined;
      if (kind) out.add(kind);
    }
  }
  if (mode === 'axis' && payload.values && typeof payload.values === 'object') {
    for (const list of Object.values(payload.values as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      for (const v of list) {
        const kind = text(v) ? ctx.kinds.kindOf(v) : undefined;
        if (kind) out.add(kind);
      }
    }
  }
  return [...out];
}

/** 找一条条目。提案中的目标一律用 id 指代，不用 key：key 会随迁移变化，id 不会。 */
async function entryById(ctx: Context, id: string): Promise<Entry | undefined> {
  return (await allEntries(ctx)).find((e) => e.id === id);
}

/**
 * 接受之前重新比对基线。返回受阻原因，`undefined` 表示可以应用。
 *
 * 各模式取用 `base` 的不同字段。**缺少基线不等于放行。** 模式本身已经声明了意图：`add` 说
 * 这个位置是新的，`revise` 说这个位置已经存在而我要改它。因此 `add` 无条件要求位置未被占用，
 * `revise` 无条件要求带上生成时的指纹 —— 没有它就无法判断中间是否有人改过，而「判断不了」
 * 必须表现为受阻，不能表现为通过。
 */
export async function precondition(ctx: Context, item: ProposalItem): Promise<string | undefined> {
  const { mode, base, payload } = item;
  const relations = await ctx.store.relations.read();
  const status = (await ctx.store.marks.read()).status ?? {};

  if (mode === 'add' || mode === 'revise') {
    const kind = pick(payload, 'kind');
    const segments = Array.isArray(payload.segments) ? (payload.segments as string[]) : undefined;
    if (!kind || !segments) return '载荷缺少 kind 或 segments';
    if (!ctx.kinds.has(kind)) return `'${kind}' 未声明`;
    const key = ctx.kinds.composeKey(kind, segments);
    const hit = (await ctx.store.entries(kind).read()).find((e) => e.key === key);

    if (mode === 'add') {
      if (text(base?.fingerprint)) return 'add 表示这个位置是新的，不应当携带既有条目的指纹。修改既有条目请使用 revise。';
      if (!hit) return undefined;
      // 位置已被占用。若占用者正是本项要写的内容，说明这一项此前已经应用过而标记未落盘，
      // 重试时应当跳过而不是报冲突；否则就是一次真正的覆盖，必须拦下。
      return sameAsIntended(ctx, kind, payload, hit) ? undefined : `位置 ${key} 上已经有条目 ${hit.id}。add 不覆盖既有条目，修改请使用 revise 并带上它当前的指纹。`;
    }

    if (!hit) return `位置 ${key} 上的条目不存在，无法修订`;
    if (!text(base?.fingerprint)) return 'revise 必须带 base.fingerprint：没有它就判断不出中间是否有人改过，而判断不了必须受阻。';
    if (hit.fingerprint !== base.fingerprint) {
      return `位置 ${key} 上的内容已经改变（当前 ${hit.fingerprint.slice(0, 12)}…，生成提案时为 ${base.fingerprint.slice(0, 12)}…）`;
    }
    return undefined;
  }

  if (mode === 'correct') return '更正不再建立 correctedBy 关系：更正就是同一对象的新版本。请改用 revise，修改条目本身。';

  if (mode === 'retire' || mode === 'supersede' || mode === 'conflict' || mode === 'advise') {
    const target = pick(payload, 'id') ?? pick(payload, 'from');
    if (!target) return '载荷缺少目标条目';
    const hit = await entryById(ctx, target);
    if (!hit) return `目标条目 ${target} 不存在`;
    if (base?.status && (status[target] ?? 'active') !== base.status) return `目标条目的状态已经改变（当前 ${status[target] ?? 'active'}）`;
    if (base?.relations !== undefined && relationDigest(relations, target) !== base.relations) return '目标条目的关系已经改变';
    const to = pick(payload, 'supersededBy') ?? pick(payload, 'to');
    if (to && !(await allIds(ctx)).has(to)) return `目标 ${to} 不是一条已登记的条目`;
    return undefined;
  }

  if (mode === 'assert-fact') {
    const subject = pick(payload, 'subject');
    const attribute = pick(payload, 'attribute');
    const evidence = pick(payload, 'evidence');
    if (!subject || !attribute || !evidence) return '载荷缺少 subject、attribute 或 evidence';
    if (!(await allIds(ctx)).has(evidence)) return `证据 ${evidence} 不是一条已登记的条目`;
    if (base?.currentValue !== undefined) {
      const now = currentValue(await kgDoc(ctx.store).read(), subject, attribute)?.value ?? null;
      if (now !== base.currentValue) return `${subject}·${attribute} 的现行值已经改变（当前 ${now ?? '无'}，生成提案时为 ${base.currentValue ?? '无'}）`;
    }
    return undefined;
  }

  return undefined;
}

/** 模式到效果。这里只执行，不判断可否自动接受，也不比对基线。 */
export async function applyItem(ctx: Context, item: ProposalItem): Promise<Applied> {
  const p = item.payload;
  switch (item.mode) {
    case 'add':
    case 'revise':
      return applyCapture(ctx, p);
    case 'retire':
      return applyRetire(ctx, p, item.why);
    case 'correct':
      throw new Error('更正不再建立 correctedBy 关系：更正就是同一对象的新版本。请改用 revise。');
    case 'supersede':
    case 'conflict':
      return applyRelation(ctx, item.mode, p);
    case 'advise':
      return applyAdvise(ctx, p);
    case 'assert-fact':
      return applyFact(ctx, p);
    case 'link-entity':
      return applyEntityLink(ctx, p);
    case 'alias':
    case 'axis':
    case 'entrypoint':
      return applyLayer(ctx, item.mode, p);
    case 'out-of-coverage':
      return applyCoverage(ctx, p);
    case 'declare-kind':
      return applyDeclareKind(ctx, p);
    case 'migrate-kind':
      // 迁移必须先出计划再应用，而计划要回答「会影响多少条、哪些 key 会变」。提案里放不下
      // 一次逐条的段值映射，因此这一项只指路，不代替 resourcify migrate 执行。
      throw new Error(`迁移不经由提案执行：请运行 resourcify migrate --kind ${pick(p, 'kind') ?? '<kind>'} --to <新声明.json> 先查看计划，确认后再 --apply。`);
  }
}

/**
 * 新增一种资源声明。
 *
 * 免费版对证据要求只提示不阻拦：依据单份样本声明一个 kind 是允许的，声明标注为暂定，
 * 后续审计在样本增多之后复核段位是否仍然成立。过多的仪式会阻碍采用，而没有人采用的
 * 治理机制等于没有治理。
 */
async function applyDeclareKind(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const kind = pick(p, 'kind');
  const spec = p.spec as KindSpec | undefined;
  if (!kind || !spec || typeof spec !== 'object' || !text(spec.prefix)) throw new Error('载荷缺少 kind 或 spec.prefix');
  const notes = provisionalNotes(p);
  const r = await declareKind(ctx, kind, spec);
  return { ids: [], note: [`已声明 ${r.kind}，共 ${r.total} 种资源`, ...notes].join('；') };
}

/** 证据不足时标注为暂定并说明缺什么，而不是拒绝。 */
function provisionalNotes(p: Record<string, unknown>): string[] {
  const evidence = (p.evidence ?? {}) as { samples?: unknown; keystat?: unknown; scenarios?: unknown };
  const samples = Array.isArray(evidence.samples) ? evidence.samples.length : 0;
  const out: string[] = [];
  if (!evidence.keystat) out.push('暂定：未提供 keystat 统计，请运行 resourcify keystat 核对分隔符与位置冲突');
  if (samples < 2) out.push(`暂定：样本 ${samples} 份，一份样本推不出稳定的段位，后续审计会在样本增多后复核`);
  if (!Array.isArray(evidence.scenarios) || !evidence.scenarios.length) out.push('暂定：未说明这一类材料服务哪些场景，无法判断粒度是否合适');
  return out;
}

async function applyCapture(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const kind = pick(p, 'kind');
  const locator = pick(p, 'locator');
  const bytes = p.bytes as { hash: string; extent: number } | undefined;
  const segments = p.segments as string[] | undefined;
  const body = pick(p, 'text');
  if (!kind || !segments?.length || !body || !locator || !text(bytes?.hash)) throw new Error('载荷缺少 kind、segments、text、locator 或 bytes');
  const provenance = isProvenance(p.provenance) ? (p.provenance as Provenance) : 'model:per-item';
  const r = await capture(ctx, {
    kind,
    sourceKind: pick(p, 'sourceKind') ?? 'source',
    segments,
    sourceSegments: (p.sourceSegments as string[] | undefined) ?? [...segments, ctx.now().toISOString()],
    title: pick(p, 'title') ?? body.trim().split('\n')[0].slice(0, 40),
    text: body,
    locator,
    bytes: bytes as { hash: string; extent: number },
    provenance,
  });
  return { ids: [r.entry.id, r.source.id], note: r.created ? '新增' : '已修订' };
}

/** 注销必须写明理由：载荷的 basis，没有时取这一项的 why。两者都没有时不执行。 */
async function applyRetire(ctx: Context, p: Record<string, unknown>, why?: string): Promise<Applied> {
  const id = pick(p, 'id');
  if (!id) throw new Error('载荷缺少 id');
  const basis = pick(p, 'basis') ?? (why?.trim() ? why : undefined);
  if (!basis) throw new Error('注销需要理由：载荷缺少 basis，这一项也没有 why。');
  const r = await retire(ctx, { id, basis, ...(pick(p, 'supersededBy') ? { supersededBy: pick(p, 'supersededBy') as string } : {}) });
  return { ids: [r.entry.id] };
}

/** 关系去重后追加：重试时不产生第二条同样的关系。 */
async function applyRelation(ctx: Context, mode: 'supersede' | 'conflict', p: Record<string, unknown>): Promise<Applied> {
  const from = pick(p, 'from');
  const to = pick(p, 'to');
  if (!from || !to) throw new Error('载荷缺少 from 或 to');
  const type: RelationType = mode === 'supersede' ? 'supersededBy' : 'conflictsWith';
  const provenance: Provenance = isProvenance(p.provenance) ? (p.provenance as Provenance) : 'human';
  const current = await ctx.store.relations.read();
  const exists = current.some((r) => r.from === from && r.type === type && r.to === to);
  if (!exists && type === 'supersededBy') {
    const ids = await allIds(ctx);
    assertSupersession(current, from, to, (x) => ids.has(x));
  }
  const relations = exists ? current : [...current, { from, type, to, provenance, ...(pick(p, 'basis') ? { basis: pick(p, 'basis') as string } : {}) }];
  if (!exists) {
    await ctx.store.relations.write(relations);
    await ctx.store.closure.write(buildClosure(relations));
  }
  if (type === 'supersededBy') {
    const marks = await ctx.store.marks.read();
    const before = marks.status ?? {};
    const status: Record<string, Status> = { ...before, [from]: 'retired' };
    await ctx.store.marks.write({ ...marks, status });
    await settleStatus(ctx, [from], before, ctx.now().toISOString());
  }
  return { ids: [from, to], ...(exists ? { note: '关系已存在，未重复建立' } : {}) };
}

/** 警示按目标与正文去重：条目正文不动，指纹不变，对账不受影响。 */
async function applyAdvise(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const id = pick(p, 'id');
  const body = pick(p, 'text');
  if (!id || !body) throw new Error('载荷缺少 id 或 text');
  const marks = await ctx.store.marks.read();
  const list = marks.advisory ?? [];
  if (list.some((a) => a.id === id && a.text === body)) return { ids: [id], note: '同样的警示已存在，未重复添加' };
  const adv: Advisory = {
    id,
    text: body,
    provenance: isProvenance(p.provenance) ? (p.provenance as Provenance) : 'model:per-item',
    ...(pick(p, 'evidence') ? { evidence: pick(p, 'evidence') as string } : {}),
    at: ctx.now().toISOString(),
    ...(isIsoDate(pick(p, 'from')) ? { from: pick(p, 'from') as string } : {}),
    ...(pick(p, 'fact') ? { fact: pick(p, 'fact') as string } : {}),
  };
  await ctx.store.marks.write({ ...marks, advisory: [...list, adv] });
  return { ids: [id] };
}

async function applyFact(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const required = ['kind', 'subject', 'attribute', 'value', 'from', 'evidence'] as const;
  for (const k of required) if (!pick(p, k)) throw new Error(`载荷缺少 ${k}`);
  const r = await assertFactFor(ctx, {
    kind: pick(p, 'kind') as string,
    subject: pick(p, 'subject') as string,
    attribute: pick(p, 'attribute') as string,
    value: pick(p, 'value') as string,
    from: pick(p, 'from') as string,
    to: p.to === null || text(p.to) ? (p.to as string | null) : null,
    evidence: pick(p, 'evidence') as string,
    ...(isProvenance(p.provenance) ? { provenance: p.provenance as Provenance } : {}),
  });
  return { ids: [r.fact.id, ...r.retired.map((f) => f.id)], ...(r.retired.length ? { note: `旧事实注销 ${r.retired.length} 条并建立取代关系` } : {}) };
}

/** 实体解析只能由人工确认，因此这一项永远不自动接受，这里只负责落实已经作出的确认。 */
async function applyEntityLink(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const name = pick(p, 'name');
  const entityId = pick(p, 'entityId');
  if (!name || !entityId) throw new Error('载荷缺少 name 或 entityId');
  const kg = await kgDoc(ctx.store).read();
  const hit = kg.entities.find((e) => e.id === entityId);
  if (!hit) throw new Error(`实体 ${entityId} 不存在`);
  if (hit.aliases.includes(name)) return { ids: [entityId], note: '别名已存在' };
  await kgDoc(ctx.store).write({ ...kg, entities: kg.entities.map((e) => (e.id === entityId ? { ...e, aliases: [...e.aliases, name] } : e)) });
  return { ids: [entityId] };
}

/** 入口层整层可以删除并重建，因此采纳之后立即重建，不留下待重建的中间状态。 */
async function applyLayer(ctx: Context, mode: 'alias' | 'axis' | 'entrypoint', p: Record<string, unknown>): Promise<Applied> {
  const n = { ...p, type: mode, at: ctx.now().toISOString() } as unknown as Nomination;
  const current = await adoptedDoc(ctx.store).read();
  // 去重时不比对 `at`：同一条采纳在重试时时间戳会不同，比对它等于永远认不出重复。
  const same = (a: Nomination, b: Nomination): boolean => JSON.stringify({ ...a, at: '' }) === JSON.stringify({ ...b, at: '' });
  if (current.some((x) => same(x, n))) return { ids: [], note: '该条已经采纳过，未重复加入' };
  const adopted = [...current, n];
  await adoptedDoc(ctx.store).write(adopted);
  await layerDoc(ctx.store).write(buildLayer(adopted));
  return { ids: [], note: `入口层已重建（已采纳 ${adopted.length} 条）` };
}

/** 决定不做某件事同样是决定，因此它要留在覆盖声明里，而不是不了了之。 */
async function applyCoverage(ctx: Context, p: Record<string, unknown>): Promise<Applied> {
  const scenario = pick(p, 'scenario');
  if (!scenario) throw new Error('载荷缺少 scenario');
  const coverage = await coverageDoc(ctx.store).read();
  if (coverage.scenarios.some((s) => s.scenario === scenario)) return { ids: [], note: '该场景已在覆盖声明中' };
  await coverageDoc(ctx.store).write({ scenarios: [...coverage.scenarios, { scenario, covered: false }] });
  return { ids: [], note: '已声明为本轮不覆盖' };
}

