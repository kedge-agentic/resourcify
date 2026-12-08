/** 变更订阅。业务系统据此决定是否跟进，核心只负责把变化记下来。 */
import { openContext } from '../open.js';
import { one, type Command } from './args.js';

export const cmdChanges: Command = async (root, a) => {
  const cs = await (await openContext(root)).store.changes.read(one(a, 'since'));
  if (one(a, 'format') === 'json') return void console.log(JSON.stringify(cs, null, 2));
  if (!cs.length) return void console.log('没有变更记录。');
  for (const c of cs) {
    const v = c.what === 'version' ? `\t${c.scope ?? ''}\t${c.previous ?? '-'} → ${c.version ?? ''}` : '';
    console.log(`${c.at}\t${c.what}\t${c.kind}\t${c.id}\t${c.key}${v}`);
  }
};
