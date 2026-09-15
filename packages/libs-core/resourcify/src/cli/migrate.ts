/** 迁移的呈现与参数解析。规则在 `app/migrate.ts` 与 `domain/migrate.ts`。 */
import { readFileSync } from 'node:fs';
import type { KindSpec, Segment } from '../domain/kind.js';
import type { MigrationTier } from '../domain/migrate.js';
import type { MigrationPlan } from '../app/migrate.js';
import { applyMigration, planMigration } from '../app/migrate.js';
import { openContext } from '../open.js';
import { need, one, type Command } from './args.js';

const TIER: Record<MigrationTier, string> = {
  safe: '安全：不触碰数据',
  refingerprint: '重算指纹：全部指纹变化',
  rekey: '重算 key：全部位置变化，id 不变',
  forbidden: '禁止',
};

function render(plan: MigrationPlan, applied: boolean): string {
  const L: string[] = [];
  L.push(`迁移计划 · ${plan.kind} · ${TIER[plan.tier]}`, '');
  if (!plan.changes.length) L.push('两份声明没有差异，无需迁移。');
  for (const c of plan.changes) {
    L.push(`${c.field}`);
    L.push(`  ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
    L.push(`  ${c.consequence}`);
  }
  L.push('', `受影响的条目：${plan.entries} 条`);
  if (plan.refingerprint) L.push(`指纹重算：${plan.refingerprint} 条。记录了指纹的消费方会把整库判定为已修订。`);
  if (plan.rekey.length) {
    L.push(`key 重算：${plan.rekey.length} 条。id 不变。`);
    for (const r of plan.rekey.slice(0, 5)) L.push(`  ${r.id}\t${r.from} → ${r.to}`);
    if (plan.rekey.length > 5) L.push(`  … 另有 ${plan.rekey.length - 5} 条`);
  }
  if (plan.supersedes.length) L.push(`会被作废的未决提案：${plan.supersedes.length} 份。依据旧声明写出的提案不再成立，需要重新生成。`);
  if (plan.blocked) L.push('', `不能应用：${plan.blocked}`);
  else L.push('', applied ? '已应用。计划已写入 _decisions/。' : '以上只是计划，没有改动任何内容。确认后加 --apply 执行。');
  return L.join('\n');
}

export const cmdMigrate: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const next = JSON.parse(readFileSync(need(a, 'to'), 'utf8')) as KindSpec;
  const keysFile = one(a, 'keys');
  const keys = keysFile ? (JSON.parse(readFileSync(keysFile, 'utf8')) as Record<string, Segment[]>) : undefined;

  const ctx = await openContext(root);
  const plan = await planMigration(ctx, { kind, next, ...(keys ? { keys } : {}) });

  if (!a.flags.has('apply')) {
    console.log(a.flags.has('json') ? JSON.stringify(plan, null, 2) : render(plan, false));
    return plan.blocked ? 2 : undefined;
  }

  const r = await applyMigration(ctx, plan);
  console.log(render(plan, true));
  console.log(`重写 ${r.rewritten} 条 · 作废未决提案 ${r.superseded} 份`);
  console.log(`计划留档：${r.decision}`);
  if (plan.refingerprint) console.log('下一步：通知记录了指纹的消费方，它们此刻会把整库判定为已修订。');
  return undefined;
};
