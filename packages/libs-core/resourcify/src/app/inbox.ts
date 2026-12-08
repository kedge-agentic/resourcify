/**
 * 未归档材料：已登记为原件、但尚未产生任何派生条目的材料。
 *
 * ## 这是一个查询，不是新的存储区
 *
 * 定义是：没有 `sources` 的条目（即原件），没有任何条目的 `sources[].sourceId` 指向它，
 * 没有充当事实或警示的证据，没有被注销，也没有被明确决定不建模。因此不需要新的目录、
 * 新的状态字段、新的状态机。
 *
 * ## 它只代表「零派生产物」
 *
 * 它发现不了三种情况：抽取只完成了一部分、抽取结果错误但数量正常、以及登记本身就失败的材料
 * （位置冲突时连原件都没有建起来，因此不在查询范围内）。前两种依靠验收与抽样目检，
 * 第三种必须在登记失败时单独记录。**把这个查询当作完整性检查会得出错误的结论。**
 */
import type { Entry } from '../domain/entry.js';
import { openRegistry, type Scope } from './query.js';
import { withLock, type Context } from './context.js';

/** 原件没有 `sources`，派生条目一定有（验收的 V05 要求）。据此区分，不依赖 kind 的命名。 */
export const isOriginal = (e: Entry): boolean => !e.sources?.length;

export interface Unfiled {
  entry: Entry;
  /** 卡在哪里。目前只有一种：已登记，但没有任何派生条目。 */
  waiting: 'no-derived';
}

/**
 * 核心之外的用途。事实库这类插件把原件当作证据使用，核心看不到；调用方（MCP、REST 等门面）
 * 从插件取得这些 id 传进来。只能让材料从清单中消失，不能让它出现。
 */
export interface Uses {
  referenced?: Iterable<string>;
}

export async function unfiled(ctx: Context, scope: Scope = {}, uses: Uses = {}): Promise<Unfiled[]> {
  const reg = await openRegistry(ctx, scope);
  const [marks, dismissed] = await Promise.all([ctx.store.marks.read(), ctx.store.dismissed.read()]);
  const status = marks.status ?? {};
  const away = new Set(dismissed.map((d) => d.id));
  // 被引用有两种形态：产出了派生条目，或者充当了警示的证据。任免通知一类的材料
  // 只做后者，它不产生任何条目，但它已经完成了自己的用途，不属于未归档。
  // 事实库在插件中：只充当事实证据、没有带出警示的原件，核心看不到这一用途，会列在这里。
  const referenced = new Set([
    ...reg.entries.flatMap((e) => (e.sources ?? []).map((s) => s.sourceId)),
    ...(uses.referenced ?? []),
    // 只算范围内条目收到的警示。范围外条目的警示若引用了范围内的原件，会让这份原件从清单中
    // 消失，而调用方由此可以察觉不可见那一侧的使用情况。
    ...(marks.advisory ?? []).filter((a) => reg.entries.some((e) => e.id === a.id)).map((a) => a.evidence).filter((v): v is string => !!v),
  ]);
  return reg.entries
    .filter((e) => isOriginal(e) && !referenced.has(e.id) && status[e.id] !== 'retired' && !away.has(e.id))
    .map((entry) => ({ entry, waiting: 'no-derived' as const }));
}

/**
 * 明确决定不建模。
 *
 * 原件条目本身不变，仍然按 id 取得到；改变的只是它不再出现在未归档清单中。
 * 理由是必填的：只进不出的清单等于没有清单，而没有理由的排除等于悄悄遗忘。
 */
export function dismiss(ctx: Context, input: { id: string; basis: string }): Promise<{ id: string; total: number }> {
  return withLock(ctx, 'inbox dismiss', (locked) => dismissLocked(locked, input));
}

async function dismissLocked(ctx: Context, input: { id: string; basis: string }): Promise<{ id: string; total: number }> {
  if (!input.basis.trim()) throw new Error('缺少 --basis。决定不建模同样是决定，理由必须写得下来。');
  const reg = await openRegistry(ctx);
  const hit = reg.entries.find((e) => e.id === input.id);
  if (!hit) throw new Error(`${input.id} 不是一条已登记的条目。`);
  if (!isOriginal(hit)) throw new Error(`${input.id} 是一条派生条目，不是原件。未归档清单只统计原件。`);
  const current = await ctx.store.dismissed.read();
  if (current.some((d) => d.id === input.id)) return { id: input.id, total: current.length };
  const next = [...current, { id: input.id, basis: input.basis, at: ctx.now().toISOString() }];
  await ctx.store.dismissed.write(next);
  return { id: input.id, total: next.length };
}
