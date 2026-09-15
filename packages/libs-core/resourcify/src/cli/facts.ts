/** §10 · 支持性系统的命令。 */
import { readFileSync } from 'node:fs';
import type { Provenance } from '../domain/entry.js';
import { admissibleAdvisory, isNomination, type FactNomination, type Nominated } from '../domain/support.js';
import { applyFactDecisions, assertFactFor, changesSince, enqueueNominations, factQueue, listFacts, sweep } from '../app/facts.js';
import { openContext } from '../open.js';
import { need, one, type Args, type Command } from './args.js';

const readJsonFile = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

export const cmdChanges: Command = async (root, a) => {
  const cs = await changesSince(await openContext(root), one(a, 'since'));
  if (one(a, 'format') === 'json') return void console.log(JSON.stringify(cs, null, 2));
  if (!cs.length) return void console.log('没有变更记录。');
  for (const c of cs) console.log(`${c.at}\t${c.what}\t${c.kind}\t${c.id}\t${c.key}`);
};

export const cmdKg: Command = async (root, a) => {
  const sub = a._[1];
  const ctx = await openContext(root);
  if (sub === 'facts') {
    const subject = one(a, 'subject');
    const asOf = one(a, 'as-of');
    const hits = await listFacts(ctx, subject);
    if (!hits.length) {
      // I5:查不到就说查不到。**「没有 advisory 不等于事实没变」** —— KG 覆盖不全是常态。
      console.log(JSON.stringify({ result: 'not-found', subject, note: 'KG 覆盖不全是常态 —— 查不到不等于事实没变' }, null, 2));
      return 2;
    }
    for (const f of hits) {
      const live = !asOf || (f.from <= asOf && (f.to === null || f.to > asOf));
      console.log(`${live ? '●' : '○'} ${f.id}  ${f.subject}·${f.attribute} = ${f.value}  [${f.from} → ${f.to ?? '至今'}]  ${f.provenance}  证据 ${f.evidence}` + (f.supersededBy ? `  已被 ${f.supersededBy} 取代` : ''));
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
    for (const r of retired) console.log(`  旧事实注销(加取代边):${r.id} = ${r.value}  有效期截到 ${r.to}`);
    console.log(`\n下一步:resourcify kg sweep --subject '${fact.subject}' —— 反查哪些资源在讲它`);
    return;
  }
  if (sub === 'sweep') {
    const r = await sweep(ctx, need(a, 'subject'), need(a, 'attribute'));
    console.log(`在 ${r.scope.join(' / ')} 里反查 ${r.names.map((n) => `「${n}」`).join('、')}`);
    for (const h of r.hits) console.log(`  ${h.entry.id}  ${h.entry.key}  提到「${h.name}」(${h.where})`);
    console.log(
      `\n→ ${r.hits.length} 条提及。产出的是 **advisory 提名**,不是 advisory —— 分析器没有直接写权限。\n` +
        `  「正文里的这个名字」与「任免通知里的那个名字」是不是同一个,姓名匹配只能提名(§10.3.3)。\n` +
        `下一步:resourcify nominate --list`,
    );
    return;
  }
  throw new Error('用法:resourcify kg facts|assert|sweep');
};

function parseFactNomination(a: Args): FactNomination {
  const type = need(a, 'type') as FactNomination['type'];
  if (type === 'fact') return { type, subject: need(a, 'subject'), attribute: need(a, 'attribute'), value: need(a, 'value'), from: need(a, 'from'), to: one(a, 'to') ?? null };
  if (type === 'entity-link') return { type, name: need(a, 'name'), entityId: need(a, 'entity-id') };
  if (type === 'advisory') return { type, id: need(a, 'id'), text: need(a, 'text') };
  throw new Error('提名类型须为 fact、entity-link 或 advisory');
}

export const cmdNominate: Command = async (root, a) => {
  const ctx = await openContext(root);
  if (a.flags.has('list')) {
    const q = await factQueue(ctx);
    if (!q.length) return void console.log('事实队列是空的。');
    console.log(`事实队列 ${q.length} 条。**与内容队列分开** —— 裁定者不同(事实负责人 vs 内容负责人)。\n`);
    q.forEach((n, i) => {
      console.log(`[${i + 1}] ${n.n.type}  [${n.provenance}]${admissibleAdvisory(n) ? '' : '  ← 低置信度:只进队列,不上返回'}`);
      console.log(`    ${JSON.stringify(n.n, null, 0)}`);
      console.log(`    依据:${n.basis}   证据:${n.evidence}`);
    });
    console.log('\n裁定:resourcify nominate --apply <裁定文件>  （形如 {"by":"…","accept":[1,3]}）');
    return;
  }
  if (a.flags.has('apply')) {
    const r = await applyFactDecisions(ctx, readJsonFile(one(a, 'apply')!));
    console.log(`采纳 ${r.accepted} 条 · 驳回 ${r.rejected} 条 · 队列还剩 ${r.remaining} 条\n**条目正文一字未动,指纹不变,对账不受影响。**`);
    return;
  }
  // 批量:agent 跑完事实判据之后一次交一批,不是一条一条敲 flag。
  if (a.flags.has('from')) {
    const file = readJsonFile<{ nominations?: unknown } | null>(one(a, 'from')!);
    if (!Array.isArray(file?.nominations) || !file.nominations.length) throw new Error('文件必须包含非空 nominations 数组');
    const items = file.nominations.map((item: unknown) => (item && typeof item === 'object' ? { provenance: 'model:per-item', ...item } : item));
    if (!items.every(isNomination)) throw new Error('提名的类型、字段、日期、依据、证据或来源等级无效');
    const r = await enqueueNominations(ctx, items);
    console.log(`收 ${r.accepted} 条提名,队列共 ${r.queued} 条。**分析器没有直接写权限** —— 它产提名,不产决定。`);
    console.log('下一步:resourcify nominate --list');
    return;
  }
  // 提名入口:分析器往这里写,不往 KG 与 L4 写。
  const basis = one(a, 'basis');
  if (!basis) throw new Error('缺 --basis —— 依据必须写得下来。写不下来的不叫提名,叫猜。');
  const item: Omit<Nominated, 'at'> = { n: parseFactNomination(a), basis, provenance: (one(a, 'provenance') ?? 'model:per-item') as Provenance, evidence: need(a, 'evidence') };
  if (!isNomination(item)) throw new Error('提名的字段、日期、依据、证据或来源等级无效');
  const r = await enqueueNominations(ctx, [item]);
  console.log(`提名进**事实队列**(第 ${r.queued} 条)。分析器没有直接写权限 —— 它产提名,不产决定。`);
};
