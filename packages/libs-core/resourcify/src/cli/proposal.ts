/** 提案的呈现与裁定。规则在 `app/proposal.ts`，这一层只负责呈现与参数解析。 */
import { renderProposal, type ItemStatus } from '../domain/proposal.js';
import { decideProposal, getProposal, listProposals, type DecideOutcome } from '../app/proposal.js';
import { openContext } from '../open.js';
import { all, one, type Args, type Command } from './args.js';

const refs = (a: Args, name: string): number[] =>
  all(a, name)
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} 只接受从 1 起的序号，收到 ${v}`);
      return n;
    });

const STATUS: Record<ItemStatus, string> = { accepted: '已应用', rejected: '已驳回', blocked: '受阻', pending: '待处理' };
const line = (o: DecideOutcome): string => `${STATUS[o.status]}\t${o.mode}\t${o.reason ?? o.note ?? ''}`;

export const cmdProposals: Command = async (root, a) => {
  const ctx = await openContext(root);
  const id = a._[1];
  const json = a.flags.has('json');

  if (!id) {
    const open = await listProposals(ctx);
    if (json) return void console.log(JSON.stringify(open, null, 2));
    if (!open.length) return void console.log('没有未决提案。');
    console.log(`未决提案 ${open.length} 份：`);
    for (const p of open) {
      const waiting = p.items.filter((i) => i.status === 'pending' || i.status === 'blocked').length;
      console.log(`${p.id}\t${p.origin.by === 'agent' ? 'Agent' : '人工'}\t待处理 ${waiting}/${p.items.length}\t${p.origin.prompt ?? ''}`);
    }
    console.log('\n查看一份：resourcify proposals <id>');
    return;
  }

  const accept = refs(a, 'accept');
  const reject = refs(a, 'reject');
  if (!accept.length && !reject.length) {
    const p = await getProposal(ctx, id);
    if (!p) throw new Error(`提案 ${id} 不在未决列表中。已处理完毕的提案归档在 _decisions/ 下。`);
    return void console.log(json ? JSON.stringify(p, null, 2) : renderProposal(p));
  }

  if (reject.length && !one(a, 'basis')) throw new Error('驳回必须写明理由：缺少 --basis。写不下来的不叫裁定。');
  const r = await decideProposal(ctx, { id, accept, reject, ...(one(a, 'basis') ? { basis: one(a, 'basis') as string } : {}) });
  for (const o of r.outcomes) console.log(line(o));
  const waiting = r.proposal.items.filter((i) => i.status === 'pending' || i.status === 'blocked').length;
  console.log(r.archived ? `全部处理完毕，已归档到 ${r.archived}` : `提案仍然未决，剩余 ${waiting} 项。受阻的项重新生成提案后再试。`);
  return r.outcomes.some((o) => o.status === 'blocked') ? 2 : undefined;
};
