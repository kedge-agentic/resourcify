/**
 * 「配不上」与提名的队列 —— `reconcile --pending` / `--apply`。
 *
 * **这一层的职责是呈现,不是决定。** 旧记录找不到位置意味着结构变了,任何自动决定
 * 都可能让一条既有引用悄悄指向别的东西,**而且不报错**。所以这里没有「自动处理完剩下的」。
 */
import type { Entry } from './entry.js';
import type { Reconcilable, Reconciliation } from './reconcile.js';
import { buildClosure, type Closure, type Marks, type Relation } from './companion.js';

export interface PendingItem {
  key: string;
  reason: 'duplicate' | 'missing';
  side: 'previous' | 'next';
  entries: Array<{ id?: string; fingerprint: string; origin?: string; title?: string }>;
  /** 新批里同范围的条目,给人做旧新对照。 */
  nearby: Array<{ key: string; id?: string; title?: string; state: string }>;
}

export interface PendingFile {
  schema: 'resourcify/pending/1';
  kind: string;
  at: string;
  items: PendingItem[];
}

/**
 * 把对账的第四态摊成队列项,并把**同范围的条目**带上 —— 没有旧新对照就是让人凭印象裁定。
 * 邻条的状态取自对账结果本身,不是「有没有 id」:新抽出来的那一批一条都没有 id。
 */
export function toPending<T extends Reconcilable & { title?: string }>(r: Reconciliation<T>): PendingItem[] {
  const state = new Map<string, string>();
  for (const x of r.unchanged) state.set(x.key, '未变');
  for (const m of r.modified) state.set(m.after.key, '已修订');
  for (const x of r.added) state.set(x.key, '新增');
  const next = [...r.unchanged, ...r.modified.map((m) => m.after), ...r.added] as readonly T[];
  return r.unmatched.map((d) => {
    // 直接同级一条都没有时**往上退一层再找**。「整页只有这一幅图」恰恰是最需要看到邻页的情况。
    const segs = d.key.split('/');
    let nearby: PendingItem['nearby'] = [];
    for (let up = 1; up < segs.length && !nearby.length; up += 1) {
      const scope = segs.slice(0, segs.length - up).join('/');
      if (!scope) break;
      nearby = next
        .filter((n) => n.key !== d.key && n.key.startsWith(`${scope}/`))
        .slice(0, 8)
        .map((n) => ({ key: n.key, id: n.id, title: n.title, state: state.get(n.key) ?? '?' }));
    }
    return {
      key: d.key,
      reason: d.reason,
      side: d.side,
      entries: d.entries.map((e) => ({ id: e.id, fingerprint: e.fingerprint, origin: e.origin, title: e.title })),
      nearby,
    };
  });
}

/**
 * **被引用多少处** —— 必须给出来。它决定这条决定的代价。
 * ponytail: 在注册表里全文搜 id 字符串。跨仓引用数不到 —— 数不到的那一部分**明说数不到**。
 */
function referenceCount(id: string, all: readonly Entry[], relations: readonly Relation[]): { edges: number; entries: number } {
  return {
    edges: relations.filter((r) => r.to === id || r.from === id).length,
    entries: all.filter((e) => e.id !== id && JSON.stringify(e).includes(id)).length,
  };
}

/** 固定四块。缺一块就等于在让人凭印象裁定。 */
export function renderPending(file: PendingFile, all: readonly Entry[], relations: readonly Relation[]): string {
  const byId = new Map(all.map((e) => [e.id, e]));
  const L: string[] = [];
  L.push(`# 待裁定 · ${file.kind}`, '', `${file.items.length} 条。**每一条都要人看过** —— 这里没有「自动处理完剩下的」。`, '');
  file.items.forEach((it, i) => {
    L.push('```');
    L.push(`[${i + 1}/${file.items.length}]  ${it.entries[0]?.id ?? '(未铸)'}   ${it.key}`);
    L.push('─'.repeat(60));
    L.push('旧');
    for (const e of it.entries) {
      const full = e.id ? byId.get(e.id) : undefined;
      L.push(`        标题:${e.title ?? full?.title ?? '—'}`);
      L.push(`        指纹:${e.fingerprint}${e.origin ? `   来自 ${e.origin}` : ''}`);
      if (e.id) {
        const rc = referenceCount(e.id, all, relations);
        L.push(`        被引用:边 ${rc.edges} 处 · 本注册表内条目 ${rc.entries} 处（**对外发出的数不到**）`);
      }
      const src = full?.sources?.[0]?.sourceId;
      if (src) L.push(`        来源:${src}`);
    }
    L.push('新版同范围的条目');
    if (!it.nearby.length) L.push('        （同范围一条都没有 —— 整节可能被重组或删掉了）');
    for (const n of it.nearby) L.push(`        ${n.key}  「${n.title ?? ''}」  ${n.state}`);
    L.push('依据');
    L.push(it.reason === 'missing' ? '        旧批有、新批找不到位置 —— 结构变了（删、合并、编号重排）' : `        同批撞键（${it.side === 'next' ? '新批' : '旧批'}）—— 段切少了`);
    L.push('可选动作');
    L.push('        a) supersededBy → 指向 <新条目 id>');
    L.push('        b) supersededBy → 指向 <容器 id>（整节重组，逐条对不上）');
    L.push('        c) retire（废止无替代）');
    L.push('        d) keep（判断为误报，**写理由**）');
    L.push('        e) skip（本轮不决定）');
    L.push('```', '');
  });
  L.push('---', '', '不预选默认动作。裁定写成 JSON 后:`resourcify reconcile --apply <裁定文件>`', '');
  L.push('```json');
  L.push(JSON.stringify({ kind: file.kind, by: '<裁定人>', decisions: [{ key: file.items[0]?.key ?? '…', action: 'supersededBy', target: '<id>', provenance: 'human', basis: '<依据>' }] }, null, 2));
  L.push('```');
  return L.join('\n');
}

export interface Decision {
  key: string;
  action: 'supersededBy' | 'correctedBy' | 'retire' | 'keep' | 'skip';
  target?: string;
  provenance?: Relation['provenance'];
  basis?: string;
  /** `keep` 必须写理由 —— 写不出理由就选 `skip`。 */
  reason?: string;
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
  /** 没裁定完的留在队列里 —— 清空队列不是目标。 */
  rest: PendingItem[];
  log: unknown[];
  applied: number;
  skipped: number;
}

/**
 * 把裁定算成新的边、状态与闭包。**纯函数,不落盘** —— 落盘归用例层。
 *
 * - **取代 = `retired` + 一条出边**;**消失 = `retired` 无出边**。不新增状态取值。
 * - `id` 永不复用,`retired` 条目保留最后一次的 key、指纹、source。
 */
export function decide(adj: Adjudication, pending: PendingFile, all: readonly Entry[], relations: readonly Relation[], marks: Marks): Decided {
  const byKey = new Map(all.map((e) => [e.key, e]));
  const pendingByKey = new Map(pending.items.map((i) => [i.key, i]));
  const rels = [...relations];
  const status = { ...(marks.status ?? {}) };
  const log: unknown[] = [];
  let applied = 0;
  let skipped = 0;

  for (const d of adj.decisions) {
    const item = pendingByKey.get(d.key);
    if (!item) throw new Error(`裁定里的 '${d.key}' 不在待裁定队列里 —— 队列是哪一批出的问题的真源`);
    const id = item.entries.find((e) => e.id)?.id ?? byKey.get(d.key)?.id;
    if (d.action === 'skip') {
      skipped += 1;
      continue;
    }
    if (d.action === 'keep') {
      if (!d.reason) throw new Error(`'${d.key}' 选了 keep 但没写理由 —— 写不出理由就选 skip,不要为了清空队列选 keep`);
      applied += 1;
      log.push({ key: d.key, id, action: 'keep', reason: d.reason });
      continue;
    }
    if (!id) throw new Error(`'${d.key}' 没有 id —— 撞键那一类要先修抽取,不是在这里裁定`);
    if (d.action === 'retire') {
      status[id] = 'retired';
      applied += 1;
      log.push({ key: d.key, id, action: 'retire' });
      continue;
    }
    if (!d.target) throw new Error(`'${d.key}' 选了 ${d.action} 但没给 --target`);
    rels.push({ from: id, type: d.action, to: d.target, provenance: d.provenance ?? 'human', basis: d.basis });
    // 取代 = retired + 出边;更正 = 原条目仍有效,不动状态。
    if (d.action === 'supersededBy') status[id] = 'retired';
    applied += 1;
    log.push({ key: d.key, id, action: d.action, target: d.target, provenance: d.provenance ?? 'human', basis: d.basis });
  }

  const rest = pending.items.filter((i) => !adj.decisions.some((d) => d.key === i.key && d.action !== 'skip'));
  return { relations: rels, marks: { ...marks, status }, closure: buildClosure(rels), rest, log, applied, skipped };
}
