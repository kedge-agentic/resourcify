/**
 * 无法配对记录的待裁定队列：`reconcile --pending` 与 `--apply`。
 *
 * 这一层的职责是呈现，不是决定。旧记录找不到位置意味着结构发生了变化，任何自动决定
 * 都可能使一条既有引用静默指向另一个对象，且不产生任何报错。因此这里不存在「自动处理剩余部分」的选项。
 */
import type { Entry } from './entry.js';
import { isIsoDate } from './date.js';
import { KEY_SEPARATOR } from './kind.js';
import type { Reconcilable, Reconciliation } from './reconcile.js';
import { assertSupersession, buildClosure, type Closure, type Marks, type Relation } from './companion.js';

export interface PendingItem {
  key: string;
  reason: 'duplicate' | 'missing' | 'moved';
  side: 'previous' | 'next';
  entries: Array<{ id?: string; fingerprint: string; origin?: string; title?: string }>;
  /** 新批中与旧条目指纹相同、位置不同的 key。只是迹象。 */
  seenAt?: string[];
  /** 新批中同范围的条目，供裁定者进行新旧对照。 */
  nearby: Array<{ key: string; id?: string; title?: string; state: string }>;
}

export interface PendingFile {
  schema: 'resourcify/pending/1';
  kind: string;
  at: string;
  /** 产生这份队列的 staging 指纹。keep 只对这一批有效，裁定时随 kept 一起记录。 */
  stagedFingerprint?: string;
  items: PendingItem[];
}

/**
 * 把对账的第四态展开为队列项，并附带同范围的条目：没有新旧对照，裁定者只能凭印象裁定。
 * 邻近条目的状态取自对账结果本身，而不是「是否有 id」：新抽取的一批全部没有 id。
 */
export function toPending<T extends Reconcilable & { title?: string }>(r: Reconciliation<T>): PendingItem[] {
  const state = new Map<string, string>();
  for (const x of r.unchanged) state.set(x.key, '未变');
  for (const m of r.modified) state.set(m.after.key, '已修订');
  for (const x of r.added) state.set(x.key, '新增');
  // moved 的条目不在以上三组中，但它所在的位置上仍有一条新记录，裁定者必须能看到它。
  const movedAfter = r.unmatched.flatMap((d) => (d.reason === 'moved' && d.after ? [d.after] : []));
  for (const x of movedAfter) state.set(x.key, '位置相同、内容不同（待裁定）');
  const next = [...r.unchanged, ...r.modified.map((m) => m.after), ...r.added, ...movedAfter].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) as readonly T[];
  return r.unmatched.map((d) => {
    // 直接同级没有任何条目时向上退一层再查找。「整页只有这一幅图」正是最需要看到邻页的情况。
    const segs = d.key.split('/');
    let nearby: PendingItem['nearby'] = [];
    for (let up = 1; up < segs.length && !nearby.length; up += 1) {
      const scope = segs.slice(0, segs.length - up).join('/');
      if (!scope) break;
      nearby = next
        .filter((n) => (n.key !== d.key || d.reason === 'moved') && n.key.startsWith(`${scope}/`))
        .slice(0, 8)
        .map((n) => ({ key: n.key, id: n.id, title: n.title, state: state.get(n.key) ?? '?' }));
    }
    return {
      key: d.key,
      reason: d.reason,
      side: d.side,
      entries: d.entries.map((e) => ({ id: e.id, fingerprint: e.fingerprint, origin: e.origin, title: e.title })),
      nearby,
      ...(d.seenAt?.length ? { seenAt: d.seenAt } : {}),
    };
  });
}

/**
 * 被引用的次数必须给出，它决定这条裁定的代价。
 * ponytail: 在注册表内全文搜索 id 字符串。跨仓库的引用无法统计，无法统计的部分明确说明无法统计。
 */
function referenceCount(id: string, all: readonly Entry[], relations: readonly Relation[]): { edges: number; entries: number } {
  return {
    edges: relations.filter((r) => r.to === id || r.from === id).length,
    entries: all.filter((e) => e.id !== id && JSON.stringify(e).includes(id)).length,
  };
}

/** 固定四个部分。缺少任何一部分都等于让裁定者凭印象裁定。 */
export function renderPending(file: PendingFile, all: readonly Entry[], relations: readonly Relation[]): string {
  const byId = new Map(all.map((e) => [e.id, e]));
  const L: string[] = [];
  L.push(`# 待裁定 · ${file.kind}`, '', `${file.items.length} 条。每一条都需要人工查看，不存在「自动处理剩余部分」的选项。`, '');
  file.items.forEach((it, i) => {
    L.push('```');
    L.push(`[${i + 1}/${file.items.length}]  ${it.entries[0]?.id ?? '（未生成）'}   ${it.key}`);
    L.push('─'.repeat(60));
    L.push('旧');
    for (const e of it.entries) {
      const full = e.id ? byId.get(e.id) : undefined;
      L.push(`        标题：${e.title ?? full?.title ?? '（无）'}`);
      L.push(`        指纹：${e.fingerprint}${e.origin ? `   来源 ${e.origin}` : ''}`);
      if (e.id) {
        const rc = referenceCount(e.id, all, relations);
        L.push(`        被引用：关系 ${rc.edges} 处 · 本注册表内条目 ${rc.entries} 处（对外发出的引用无法统计）`);
      }
      const src = full?.sources?.[0]?.sourceId;
      if (src) L.push(`        来源：${src}`);
    }
    L.push('新版同范围的条目');
    if (!it.nearby.length) L.push('        （同范围没有任何条目，整节可能已被重组或删除）');
    for (const n of it.nearby) L.push(`        ${n.key}  「${n.title ?? ''}」  ${n.state}`);
    L.push('依据');
    L.push(
      it.reason === 'missing' ? '        旧批存在、新批找不到位置：结构发生了变化（删除、合并、编号重排）'
        : it.reason === 'moved' ? '        位置仍在但内容已变，旧内容出现在新批的另一个位置：可能是编号重排。按位置配对会把这个 id 交给另一段内容'
        : `        同批位置冲突（${it.side === 'next' ? '新批' : '旧批'}）：段位不足`,
    );
    if (it.seenAt?.length) L.push(`        同一指纹在新批中出现于：${it.seenAt.join('、')}`);
    L.push('可选动作');
    L.push('        a) supersededBy → 指向 <新条目 id>（内容移到了别处时，指向新位置上的条目；必须在 basis 中写依据）');
    L.push('        b) supersededBy → 指向 <容器 id>（整节重组，无法逐条对应；必须在 basis 中写依据）');
    L.push('        c) inherit（所属容器已被整体取代，随容器取得答案；必须填写理由）');
    L.push('        d) retire（废止且无替代；必须填写理由）');
    L.push(it.reason === 'moved' ? '        e) keep（确认按位置配对，这一条是修订；必须填写理由）' : '        e) keep（判断为误报，必须填写理由）');
    L.push('        f) skip（本轮不决定）');
    L.push('```', '');
  });
  L.push('---', '', '不预选默认动作。裁定写成 JSON 后执行：`resourcify reconcile --apply <裁定文件>`', '');
  L.push('```json');
  L.push(JSON.stringify({ kind: file.kind, by: '<裁定人>', decisions: [{ key: file.items[0]?.key ?? '…', action: 'supersededBy', target: '<id>', provenance: 'human', basis: '<依据>' }] }, null, 2));
  L.push('```');
  return L.join('\n');
}

export interface Decision {
  key: string;
  /**
   * `retire`：废止且无替代，容器被取代时也不继承。`inherit`：注销并随所属容器的取代取得答案，
   * 用于容器被整体取代、子项无法逐条对应的情况；要求某一级容器在裁定之后已被取代。
   */
  action: 'supersededBy' | 'retire' | 'inherit' | 'keep' | 'skip';
  /** 旧批内位置冲突时，同一个 key 下有多条已登记的条目，必须指明裁定的是哪一条。 */
  id?: string;
  target?: string;
  provenance?: Relation['provenance'];
  basis?: string;
  /** `keep` 必须填写理由。无法写出理由时应选择 `skip`。 */
  reason?: string;
  /** 只用于 `retire`：废止的生效日期（YYYY-MM-DD），通常是新版原件的施行日期。只在显式给出查询日期时比较。 */
  from?: string;
}

export interface Adjudication {
  kind: string;
  by: string;
  decisions: Decision[];
}

export interface Decided {
  relations: Relation[];
  marks: Marks;
  closure: Closure;
  /** 尚未裁定的项留在队列中。清空队列不是目标。 */
  rest: PendingItem[];
  log: unknown[];
  applied: number;
  skipped: number;
}

/**
 * 把裁定计算为新的关系、状态与闭包。这是纯函数，不写入；写入由用例层负责。
 *
 * - 取代等于 `retired` 加一条出向关系；废止无替代等于 `retired` 且无出向关系。不新增状态取值。
 * - `id` 永不复用，`retired` 的条目保留最后一次的 key、指纹与 source。
 */
export function decide(
  adj: Adjudication,
  pending: PendingFile,
  all: readonly Entry[],
  relations: readonly Relation[],
  marks: Marks,
  opts: { at?: string; /** 本轮对账新生成、尚未提交的 id。它们已在队列中呈现，可以作为取代目标。 */ mintedIds?: readonly string[] } = {},
): Decided {
  const { at } = opts;
  const known = new Set([...all.map((e) => e.id), ...(opts.mintedIds ?? [])]);
  const pendingByKey = new Map(pending.items.map((i) => [i.key, i]));
  const rels = [...relations];
  const status = { ...(marks.status ?? {}) };
  const kept = { ...(marks.kept ?? {}) };
  const noSuccessor = { ...(marks.noSuccessor ?? {}) };
  const log: unknown[] = [];
  let applied = 0;
  let skipped = 0;

  for (const d of adj.decisions) {
    const item = pendingByKey.get(d.key);
    if (!item) throw new Error(`裁定中的 '${d.key}' 不在待裁定队列中。队列是哪一批出现问题的唯一依据。`);
    if (d.action === 'skip') {
      skipped += 1;
      continue;
    }
    if ((d.action as string) === 'correctedBy') {
      throw new Error(`'${d.key}' 选择了 correctedBy。更正不再建立关系：更正就是同一对象的新版本，修改条目后重新提交即可，引用方经版本核对看到 changed。`);
    }
    const id = targetOf(d, item);
    if (d.action === 'keep') {
      if (!d.reason) throw new Error(`'${d.key}' 选择了 keep 但未填写理由。无法写出理由时应选择 skip，不应为了清空队列而选择 keep。`);
      // 保留为现行条目：对同一批 staging 重新对账时把它原样带入，不再判为无法配对。
      // 只对这一次缺失有效：记下 staging 指纹，换了一批之后同一条再次缺失时重新进入队列。
      kept[id] = { reason: d.reason, by: adj.by, ...(at ? { at } : {}), ...(pending.stagedFingerprint ? { staging: pending.stagedFingerprint } : {}) };
      delete status[id];
      applied += 1;
      log.push({ key: d.key, id, action: 'keep', reason: d.reason });
      continue;
    }
    if (d.from !== undefined && (d.action !== 'retire' || !isIsoDate(d.from))) {
      throw new Error(d.action !== 'retire' ? `'${d.key}' 给出了 from，但 from 只用于 retire。` : `'${d.key}' 的 from 写法不对：${d.from}。应为 YYYY-MM-DD。`);
    }
    if (d.action === 'retire' || d.action === 'inherit') {
      if (!d.reason?.trim()) throw new Error(`'${d.key}' 选择了 ${d.action} 但未填写 reason。注销是一项决定，理由必须写得下来；无法写出理由时应选择 skip。`);
      status[id] = 'retired';
      delete kept[id];
      if (d.action === 'retire') noSuccessor[id] = { ...(d.reason ? { reason: d.reason } : {}), by: adj.by, ...(at ? { at } : {}), ...(d.from ? { from: d.from } : {}) };
      else delete noSuccessor[id];
      applied += 1;
      log.push({ key: d.key, id, action: d.action, ...(d.reason ? { reason: d.reason } : {}), ...(d.from ? { from: d.from } : {}) });
      continue;
    }
    if (!d.target) throw new Error(`'${d.key}' 选择了 ${d.action} 但未提供 --target。`);
    assertSupersession(rels, id, d.target, (x) => known.has(x));
    const basis = d.basis?.trim() || d.reason?.trim();
    if (!basis) throw new Error(`'${d.key}' 选择了 ${d.action} 但未填写 basis。取代与注销一样是一项决定，依据必须写得下来；无法写出时应选择 skip。`);
    rels.push({ from: id, type: d.action, to: d.target, provenance: d.provenance ?? 'human', basis });
    // 取代等于 retired 加出向关系。
    status[id] = 'retired';
    delete kept[id];
    delete noSuccessor[id];
    applied += 1;
    log.push({ key: d.key, id, action: d.action, target: d.target, provenance: d.provenance ?? 'human', basis });
  }

  // 旧批位置冲突上的 keep：对账排除已注销的条目，同一 key 下只剩一条时冲突才消除，keep 才有意义。
  // 在全部裁定执行之后检查，同一份裁定中「注销其余各条并 keep 一条」与先后顺序无关。
  for (const d of adj.decisions) {
    const item = pendingByKey.get(d.key)!;
    if (d.action !== 'keep' || item.reason !== 'duplicate' || item.side !== 'previous') continue;
    const live = item.entries.filter((e) => e.id && status[e.id] !== 'retired').map((e) => e.id);
    if (live.length > 1) {
      throw new Error(`'${d.key}' 在旧批中有 ${live.length} 条未注销的条目（${live.join('、')}）。keep 其中一条之前，须在同一份裁定中注销其余各条，否则位置冲突仍然存在。`);
    }
  }

  // inherit 只在某一级容器已被取代时成立，否则这一条就成了没有去向、也没有说明的注销。
  // 同一 key 前缀上的条目都算：容器 kind 的判断在读取时进行，这里只确认取代确实存在。
  const superseded = new Set(rels.filter((r) => r.type === 'supersededBy').map((r) => r.from));
  for (const d of adj.decisions) {
    if (d.action !== 'inherit') continue;
    const parts = d.key.split(KEY_SEPARATOR);
    const ancestors = parts.slice(1).map((_, i) => parts.slice(0, parts.length - 1 - i).join(KEY_SEPARATOR));
    if (!all.some((e) => ancestors.includes(e.key) && superseded.has(e.id))) {
      throw new Error(`'${d.key}' 选择了 inherit，但它的任何一级容器都没有被取代。先在容器上建立取代关系，或改为 retire（废止且无替代）。`);
    }
  }

  const rest = pending.items.filter((i) => !adj.decisions.some((d) => d.key === i.key && d.action !== 'skip'));
  return { relations: rels, marks: { ...marks, status, kept, noSuccessor }, closure: buildClosure(rels), rest, log, applied, skipped };
}

/**
 * 裁定落在哪一条已登记的条目上。只取队列项本身记录的 id，不按 key 回查注册表：
 * key 只在 kind 内唯一，而且新批内的位置冲突根本没有已登记的条目可以裁定。
 */
function targetOf(d: Decision, item: PendingItem): string {
  if (item.reason === 'duplicate' && item.side === 'next') {
    throw new Error(`'${d.key}' 是新批内的位置冲突：段位不足，需要先修正抽取或补充段位，不在此处裁定。只能选择 skip。`);
  }
  const ids = item.entries.map((e) => e.id).filter((x): x is string => !!x);
  if (item.reason === 'duplicate') {
    if (!d.id || !ids.includes(d.id)) throw new Error(`'${d.key}' 是旧批内的位置冲突，有 ${ids.length} 条已登记的条目（${ids.join('、')}）。请用 id 字段指明裁定的是哪一条。`);
    return d.id;
  }
  if (!ids[0]) throw new Error(`'${d.key}' 没有 id。`);
  return ids[0];
}
