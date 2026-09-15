/** 审计结果的呈现。规则在 `app/audit.ts`，这一层只负责呈现与参数解析。 */
import { actionable, audit, type AuditReport } from '../app/audit.js';
import { openContext } from '../open.js';
import { all, type Command } from './args.js';

function renderSchema(r: AuditReport, L: string[]): void {
  const clusters = r.unfiled.filter((c) => !c.hold);
  if (clusters.length) {
    L.push('', '未归档材料，同一形态出现多次：');
    for (const c of clusters) L.push(`  ${c.shape}\t${c.count} 份\t${c.ids.slice(0, 3).join(' ')}${c.ids.length > 3 ? ' …' : ''}`);
    L.push('  出现两份以上才提示。可以据此声明一种新的资源，或用 inbox dismiss 决定不建模。');
  }
  const single = r.unfiled.filter((c) => c.hold);
  if (single.length) L.push('', `另有 ${single.length} 种形态各只出现一次，先不提示，等它再出现。`);

  const gaps = r.segments.filter((c) => !c.hold);
  if (gaps.length) {
    L.push('', '段位区分不了版次，同一位置上出现过字节不同的登记：');
    for (const g of gaps) L.push(`  ${g.kind}\t${g.key}\t${g.count} 次`);
    L.push('  这一类材料连原件都建不起来。补一段能区分版次的段位需要迁移，见 resourcify migrate。');
  }
}

function render(r: AuditReport): string {
  const L: string[] = [];
  if (r.quiet) return '没有需要决定的事。';
  L.push(`审计 · ${r.at.slice(0, 10)}`);
  renderSchema(r, L);

  const misses = r.misses.filter((c) => !c.hold);
  if (misses.length) {
    L.push('', '反复出现的未命中：');
    for (const m of misses.slice(0, 10)) L.push(`  ×${m.count}\t${m.purpose}`);
    L.push('  可以据此补别名或场景入口（curate-entry），也可以声明为本轮不覆盖。');
  }

  if (r.coverage.undeclared.length) {
    L.push('', '反复出现却没有写进覆盖声明的目的：');
    for (const c of r.coverage.undeclared.slice(0, 10)) L.push(`  ×${c.count}\t${c.purpose}`);
    L.push('  未声明时这一类问题会持续返回 not-found，而不是 not-covered。');
  }
  if (r.coverage.brokenExpectations.length) {
    L.push('', '覆盖声明引用了已经不存在的 id：');
    for (const b of r.coverage.brokenExpectations) L.push(`  ${b.scenario}\t缺失 ${b.missing.join(' ')}`);
  }

  if (r.expiredFacts.length) {
    L.push('', '有效期已过但状态仍为现行的事实：');
    for (const f of r.expiredFacts) L.push(`  ${f.id}\t${f.subject} · ${f.attribute} = ${f.value}\t截至 ${f.to ?? '未设'}`);
    L.push('  过期的事实库会使自动化程序以为已经核对过。请登记新的现行值，或明确注销。');
  }

  const q = r.queues;
  if (q.pendingItems || q.contentNominations || q.factNominations) {
    L.push('', `队列：提案 ${q.proposals} 份（待处理 ${q.pendingItems} 项）· 内容候选 ${q.contentNominations} · 事实候选 ${q.factNominations}`);
    if (q.oldestProposalAt) L.push(`  最久的一份提案来自 ${q.oldestProposalAt.slice(0, 10)}。`);
  }

  for (const f of r.fitness) {
    L.push('', `${f.kind} 实际上没有用到框架的任何机制：`);
    for (const reason of f.reasons) L.push(`  ${reason}`);
    L.push('  继续这样使用时，框架提供的只有 id 永久与全文检索。用数据库写博客是合法的，只是通常不划算。');
  }

  L.push('', `需要决定的部分：${actionable(r).join('、')}`);
  return L.join('\n');
}

export const cmdAudit: Command = async (root, a) => {
  const kinds = all(a, 'kinds').flatMap((v) => v.split(',')).filter(Boolean);
  const r = await audit(await openContext(root), kinds.length ? { kinds } : {});
  if (a.flags.has('json')) return void console.log(JSON.stringify(r, null, 2));
  // --schema 只看与类型声明有关的部分：日常查看时其余各项是噪音。
  if (a.flags.has('schema')) {
    const L: string[] = [];
    renderSchema(r, L);
    return void console.log(L.length ? L.join('\n').trimStart() : '类型声明方面没有需要决定的事。');
  }
  console.log(render(r));
};
