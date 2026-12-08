/** 事实库的命令：`resourcify kg …` 与 `resourcify nominate …`。 */
import { readFileSync } from 'node:fs';
import { isIsoDate, need, one, openContext, openRegistry, type Args, type Command, type Provenance } from '@kedge-agentic/resourcify';
import { isCurrent } from './model.js';
import { admissibleAdvisory, isNomination, type FactNomination, type Nominated } from './nominations.js';
import { applyFactDecisions, assertFactFor, enqueueNominations, factQueue, listFacts, sweep } from './facts.js';
import { factAudit } from './view.js';
import { declarations } from './declare.js';

const readJsonFile = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

export const cmdKg: Command = async (root, a) => {
  const sub = a._[1];
  const ctx = await openContext(root);
  if (sub === 'facts') {
    const subject = one(a, 'subject');
    const asOf = one(a, 'as-of');
    const hits = await listFacts(ctx, subject);
    if (!hits.length) {
      // I5：查询不到时显式报告。没有警示不等于事实未变更；事实库的覆盖不完整属于正常情况。
      console.log(JSON.stringify({ result: 'not-found', subject, note: '事实库的覆盖不完整属于正常情况，查询不到不等于事实未发生变更。' }, null, 2));
      return 2;
    }
    // 不给 --as-of 时与日期无关：● 标记登记状态为现行（未被取代）的事实，与 status 一致；生效期只作描述。
    // 给出 --as-of 时只指生效时间：● 标记那一天落在有效期内的事实。
    if (asOf !== undefined && !isIsoDate(asOf)) throw new Error(`日期的写法不对：${asOf}。应为 YYYY-MM-DD。`);
    for (const f of hits) {
      console.log(`${isCurrent(f, asOf) ? '●' : '○'} ${f.id}  ${f.subject}·${f.attribute} = ${f.value}  [${f.from} → ${f.to ?? '未设截止'}]  ${f.provenance}  证据 ${f.evidence}` + (f.supersededBy ? `  已被 ${f.supersededBy} 取代` : ''));
    }
    return;
  }
  if (sub === 'assert') {
    const { fact, retired } = await assertFactFor(ctx, {
      kind: need(a, 'kind'),
      subject: need(a, 'subject'),
      attribute: need(a, 'attribute'),
      value: need(a, 'value'),
      from: need(a, 'from'),
      to: one(a, 'to') ?? null,
      evidence: need(a, 'evidence'),
      provenance: one(a, 'provenance') as Provenance | undefined,
    });
    console.log(`${fact.id}  ${fact.subject}·${fact.attribute} = ${fact.value}  自 ${fact.from}`);
    for (const r of retired) console.log(`  旧事实注销并建立取代关系：${r.id} = ${r.value}  有效期截至 ${r.to ?? '未设'}`);
    if (fact.supersededBy) console.log(`  历史补录：时间线上已有更晚的事实，本条登记时即被 ${fact.supersededBy} 取代`);
    console.log(`\n下一步：resourcify kg sweep --subject '${fact.subject}'，反查提及该主体的资源`);
    return;
  }
  if (sub === 'sweep') {
    const r = await sweep(ctx, need(a, 'subject'), need(a, 'attribute'));
    console.log(`在 ${r.scope.join(' / ')} 中反查 ${r.names.map((n) => `「${n}」`).join('、')}`);
    const skipped = new Set(r.skipped);
    for (const h of r.hits) console.log(`  ${h.entry.id}  ${h.entry.key}  提及「${h.name}」（${h.where}）` + (skipped.has(h.entry.id) ? '  已有依据该事实的警示，不再提名' : ''));
    console.log(
      `\n→ ${r.hits.length} 条提及，新提名 ${r.hits.length - r.skipped.length} 条，依据事实 ${r.fact.id}（${r.fact.value}，自 ${r.fact.from} 生效）。\n` +
        `  产出的是警示候选而不是警示，分析器没有直接写入权限。\n` +
        `  正文中的名字与任免通知中的名字是否为同一人，姓名匹配只能产生候选。\n` +
        `下一步：resourcify nominate --list`,
    );
    return;
  }
  if (sub === 'kinds') {
    // 核心不解释 asserts 与 mentions，它们的呈现与形状检查在这里。
    const d = declarations(ctx.kinds.toJSON());
    if (a.flags.has('json')) {
      console.log(JSON.stringify(d, null, 2));
      return d.problems.length ? 1 : 0;
    }
    const used = d.kinds.filter((k) => k.asserts.length || k.mentions.length);
    if (!used.length && !d.problems.length) console.log('没有任何 kind 声明 asserts 或 mentions：kg assert 没有可用的设立依据，kg sweep 没有反查范围。');
    for (const k of used) {
      console.log(k.kind);
      if (k.asserts.length) console.log(`  设立事实：${k.asserts.join('、')}`);
      if (k.mentions.length) console.log(`  参与反查：${k.mentions.join('、')}`);
    }
    for (const p of d.problems) console.error(`✗ ${p}`);
    return d.problems.length ? 1 : 0;
  }
  if (sub === 'audit') {
    const r = await factAudit(ctx, await openRegistry(ctx), { asOf: one(a, 'as-of') });
    if (one(a, 'format') === 'json') return void console.log(JSON.stringify(r, null, 2));
    if (!r.expiredFacts.length && !r.unresolved.length && !r.factNominations) return void console.log('事实库没有需要决定的事。');
    if (r.unresolved.length) {
      console.log('同一主体·属性有多条未被取代的事实，不给日期时的现行值无法确定：');
      for (const u of r.unresolved) console.log(`  ${u.subject} · ${u.attribute}\t${u.facts.join('、')}`);
      console.log('  请登记取代关系，或明确注销其中一条。');
    }
    if (r.expiredFacts.length) {
      console.log(`按 ${r.asOf} 有效期已过但状态仍为现行的事实：`);
      for (const f of r.expiredFacts) console.log(`  ${f.id}\t${f.subject} · ${f.attribute} = ${f.value}\t截至 ${f.to ?? '未设'}`);
      console.log('  过期的事实库会使自动化程序以为已经核对过。请登记新的现行值，或明确注销。');
    }
    if (r.factNominations) console.log(`事实候选 ${r.factNominations} 条。下一步：resourcify nominate --list`);
    return 2;
  }
  throw new Error('用法：resourcify kg facts|assert|sweep|audit|kinds');
};

function parseFactNomination(a: Args): FactNomination {
  const type = need(a, 'type') as FactNomination['type'];
  if (type === 'fact') return { type, subject: need(a, 'subject'), attribute: need(a, 'attribute'), value: need(a, 'value'), from: need(a, 'from'), to: one(a, 'to') ?? null };
  if (type === 'entity-link') return { type, name: need(a, 'name'), entityId: need(a, 'entity-id') };
  if (type === 'advisory') {
    const from = one(a, 'from');
    const fact = one(a, 'fact');
    return { type, id: need(a, 'id'), text: need(a, 'text'), ...(from ? { from } : {}), ...(fact ? { fact } : {}) };
  }
  throw new Error('候选类型必须为 fact、entity-link 或 advisory');
}

export const cmdNominate: Command = async (root, a) => {
  const ctx = await openContext(root);
  if (a.flags.has('list')) {
    const q = await factQueue(ctx);
    if (!q.length) return void console.log('事实队列为空。');
    console.log(`事实队列 ${q.length} 条。与内容队列分开，裁定者不同（事实负责人与内容负责人）。\n`);
    q.forEach((n, i) => {
      console.log(`[${i + 1}] ${n.n.type}  [${n.provenance}]${admissibleAdvisory(n) ? '' : '  ← 低置信度：只进入队列，不随条目返回'}`);
      console.log(`    ${JSON.stringify(n.n, null, 0)}`);
      console.log(`    依据：${n.basis}   证据：${n.evidence}`);
    });
    console.log('\n裁定：resourcify nominate --apply <裁定文件>  （形如 {"by":"…","accept":[1,3]}）');
    return;
  }
  if (a.flags.has('apply')) {
    const r = await applyFactDecisions(ctx, readJsonFile(one(a, 'apply')!));
    console.log(`采纳 ${r.accepted} 条 · 驳回 ${r.rejected} 条 · 队列尚余 ${r.remaining} 条\n条目正文不作修改，指纹不变，对账不受影响。`);
    return;
  }
  // 批量提交：Agent 运行完事实判定规则后一次提交一批，而不是逐条通过参数提交。
  if (a.flags.has('from')) {
    const file = readJsonFile<{ nominations?: unknown } | null>(one(a, 'from')!);
    if (!Array.isArray(file?.nominations) || !file.nominations.length) throw new Error('文件必须包含非空 nominations 数组');
    const items = file.nominations.map((item: unknown) => (item && typeof item === 'object' ? { provenance: 'model:per-item', ...item } : item));
    if (!items.every(isNomination)) throw new Error('候选的类型、字段、日期、依据、证据或来源等级无效');
    const r = await enqueueNominations(ctx, items);
    console.log(`接收 ${r.accepted} 条候选，队列共 ${r.queued} 条。分析器没有直接写入权限，只产生候选，不产生裁定。`);
    console.log('下一步：resourcify nominate --list');
    return;
  }
  // 候选入口：分析器只写入这里，不写入事实库与警示。
  const basis = one(a, 'basis');
  if (!basis) throw new Error('缺少 --basis。依据必须能够写明；无法写明依据的不构成候选。');
  const item: Omit<Nominated, 'at'> = { n: parseFactNomination(a), basis, provenance: (one(a, 'provenance') ?? 'model:per-item') as Provenance, evidence: need(a, 'evidence') };
  if (!isNomination(item)) throw new Error('候选的字段、日期、依据、证据或来源等级无效');
  const r = await enqueueNominations(ctx, [item]);
  console.log(`候选已进入事实队列（第 ${r.queued} 条）。分析器没有直接写入权限，只产生候选，不产生裁定。`);
};
