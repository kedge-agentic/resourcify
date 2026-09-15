/** 未归档清单的呈现。 */
import { dismiss, unfiled } from '../app/inbox.js';
import { openContext } from '../open.js';
import { all, need, type Command } from './args.js';

export const cmdInbox: Command = async (root, a) => {
  const ctx = await openContext(root);
  const sub = a._[1];
  const kinds = all(a, 'kinds').flatMap((v) => v.split(',')).filter(Boolean);

  if (sub === 'dismiss') {
    const id = a._[2];
    if (!id) throw new Error("用法：resourcify inbox dismiss <id> --basis '<理由>'");
    const r = await dismiss(ctx, { id, basis: need(a, 'basis') });
    console.log(`${r.id} 已标记为不建模，不再出现在未归档清单中（共 ${r.total} 份）。`);
    console.log('原件条目本身不变，仍然按 id 取得到。');
    return;
  }
  if (sub) throw new Error('用法：resourcify inbox [dismiss <id> --basis <理由>]');

  const list = await unfiled(ctx, kinds.length ? { kinds } : {});
  if (a.flags.has('json')) return void console.log(JSON.stringify(list, null, 2));
  if (!list.length) return void console.log('没有未归档的材料。');
  console.log(`未归档材料 ${list.length} 份：`);
  for (const u of list) console.log(`${u.entry.id}\t${u.entry.key}\t已登记，尚无派生条目`);
  console.log('\n该清单只代表「零派生产物」，不是完整性检查：部分抽取与错误抽取都不在其中。');
  console.log("决定不建模：resourcify inbox dismiss <id> --basis '<理由>'");
};
