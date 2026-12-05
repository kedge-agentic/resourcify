/**
 * 状态变化的记账。
 *
 * 注销与取代改变了「应当如何对待一条条目」：订阅方经变更记录得知，索引不再列出已注销的条目。
 * 写入状态的路径有五条（source add 的废止清单、对账裁定、retire、提案的 supersede、捕获改写），
 * 都在写入状态之后调用这里，因此变更记录与索引的行为一致。
 *
 * 重试安全：中途失败后重新执行，状态可能已经写入而变更记录与索引没有。这里不只比较本次
 * 写入前后的状态，还查看变更记录中该条目最近的一条：状态为注销而最近一条不是 status 时补写。
 * 索引按受影响的 kind 整体重建，重复执行结果相同。该 kind 尚未建立索引时不建立：只有一个
 * 分片的索引比没有索引更容易误导读者。整体重建而不是按分片增量写入，是因为这条路径也服务
 * 批量写入（对账裁定），批量路径不使用增量写入（见 test/layering.test.ts）。
 */
import type { Entry } from '../domain/entry.js';
import { indexable, type Status } from '../domain/companion.js';
import { allEntries, type Context } from './context.js';

export async function settleStatus(ctx: Context, ids: readonly string[], before: Readonly<Record<string, Status>>, at: string): Promise<void> {
  if (!ids.length) return;
  const { store } = ctx;
  const status = (await store.marks.read()).status ?? {};
  const all = await allEntries(ctx);
  const byId = new Map(all.map((e) => [e.id, e]));
  const touched = [...new Set(ids)].map((id) => byId.get(id)).filter((e): e is Entry => !!e);

  const log = await store.changes.read();
  const last = new Map(log.map((c) => [c.id, c.what]));
  const due = touched.filter((e) => before[e.id] !== status[e.id] || (status[e.id] === 'retired' && last.get(e.id) !== 'status'));
  await store.changes.append(due.map((e) => ({ kind: e.kind, id: e.id, key: e.key, what: 'status' as const, at })));

  for (const kind of new Set(touched.map((e) => e.kind))) {
    if (!(await store.index(kind).files()).length) continue;
    await store.index(kind).build(indexable(all.filter((x) => x.kind === kind), status));
  }
}
