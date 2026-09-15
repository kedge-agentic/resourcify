/**
 * 对账四态 —— 重抽取时回答「这一条还是不是原来那条」。
 *
 * | 位置(`key`) | 指纹 | 结论 | 处置 |
 * |---|---|---|---|
 * | 在 | 一样 | 未变 | 沿用原 `id` |
 * | 在 | 变了 | 已修订 | **沿用原 `id`**,更新正文 —— 引用不断,而「改过了」看得见 |
 * | 只在新批 | — | 新增 | 铸新 `id` |
 * | 只在旧批 / 同批撞键 | — | **配不上** | **停。产对账文件,不写盘。** |
 *
 * 第四态**不能自动**:旧记录找不到位置意味着结构变了(被删、被合并、编号重排),
 * 任何自动决定都可能让一条既有引用悄悄指向别的东西,**而且不报错**。
 *
 * 配对靠 `key` 不靠 `id`:抽取器算得出位置,算不出身份。`id` 是**结果**。
 */

/** 对账只看这三样,不关心资源的其余部分。 */
export interface Reconcilable {
  key: string;
  fingerprint: string;
  /** 新抽出来的那一批可以没有 —— 对账负责把它填上。 */
  id?: string;
  /** 这一条从哪来(文件名 / 段落号)。只进对账报告。 */
  origin?: string;
}

export interface Discrepancy<T extends Reconcilable> {
  key: string;
  /** `duplicate` = 同一批里同一个 key 出现多次;`missing` = 旧批有、新批没了。 */
  reason: 'duplicate' | 'missing';
  /** 哪一批出的问题。`duplicate` 时它决定「先修哪边」。 */
  side: 'previous' | 'next';
  entries: T[];
}

export interface Reconciliation<T extends Reconcilable> {
  unchanged: Array<T & { id: string }>;
  modified: Array<{ before: T & { id: string }; after: T & { id: string } }>;
  added: Array<T & { id: string }>;
  /** **要人判断的那一堆。** 非空就该挡住流程。 */
  unmatched: Array<Discrepancy<T>>;
}

function groupByKey<T extends Reconcilable>(items: readonly T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const b = m.get(it.key);
    if (b) b.push(it);
    else m.set(it.key, [it]);
  }
  return m;
}

/**
 * 分四堆,并把 `id` 定下来:对上的带旧的,新增的铸新的(`mint` 由调用方给,对账不认识 kind)。
 *
 * `previous` 传空数组就是第一次抽取 —— 一切都是 `added`,但**同批内撞键仍然落进
 * `unmatched`**:撞了说明段切少了,补缺的那一段,别加哈希兜底。
 */
export function reconcile<T extends Reconcilable>(previous: readonly T[], next: readonly T[], mint: () => string): Reconciliation<T> {
  const out: Reconciliation<T> = { unchanged: [], modified: [], added: [], unmatched: [] };
  const nextByKey = groupByKey(next);
  const prevByKey = groupByKey(previous);

  // 同批内的重复。**两批都要查** —— 旧批那边如果也有重复,直接塞进 Map 会静默只留最后一条。
  for (const [key, entries] of nextByKey) {
    if (entries.length > 1) out.unmatched.push({ key, reason: 'duplicate', side: 'next', entries });
  }
  for (const [key, entries] of prevByKey) {
    if (entries.length > 1) out.unmatched.push({ key, reason: 'duplicate', side: 'previous', entries });
  }

  for (const [key, entries] of nextByKey) {
    if (entries.length > 1) continue; // 已进 unmatched
    const prevEntries = prevByKey.get(key);
    if (prevEntries && prevEntries.length > 1) continue; // 旧批就是坏的,先修那边
    const after = entries[0];
    const before = prevEntries?.[0];
    if (!before) {
      out.added.push({ ...after, id: after.id ?? mint() });
      continue;
    }
    const id = before.id;
    if (!id) {
      throw new Error(`旧批里 '${key}' 没有 id —— 对账要靠它把身份带过来。旧产物是铸 id 之前的版本?先跑一次迁移补上。`);
    }
    const carried = { ...after, id };
    if (before.fingerprint === after.fingerprint) out.unchanged.push(carried);
    else out.modified.push({ before: { ...before, id }, after: carried });
  }

  for (const [key, entries] of prevByKey) {
    if (entries.length > 1) continue; // 已作为 duplicate 报过
    if (!nextByKey.has(key)) out.unmatched.push({ key, reason: 'missing', side: 'previous', entries });
  }
  return out;
}

/** `unmatched` 非空 = 有要人判断的东西。调用方该挡住流程(CLI 退出码 2)。 */
export function hasDiscrepancies<T extends Reconcilable>(r: Reconciliation<T>): boolean {
  return r.unmatched.length > 0;
}

/** 对上的三堆摊平 —— 这就是要写盘的那一批。 */
export function resolvedOf<T extends Reconcilable>(r: Reconciliation<T>): Array<T & { id: string }> {
  return [...r.unchanged, ...r.modified.map((m) => m.after), ...r.added];
}

export function summaryLine<T extends Reconcilable>(r: Reconciliation<T>): string {
  return `未变 ${r.unchanged.length} · 已修订 ${r.modified.length} · 新增 ${r.added.length} · 配不上 ${r.unmatched.length}`;
}

/**
 * 渲染对账文件。**只在 `unmatched` 非空时才值得写盘** —— 一切正常时也写一份「没问题」,
 * 下次它就变成背景噪音,跟日志一个下场。
 */
export function renderReport<T extends Reconcilable>(
  r: Reconciliation<T>,
  ctx: { kind: string; scope: string; extractorVersion?: string },
): string {
  const L: string[] = [];
  L.push(`# 资源对账 · ${ctx.scope}`, '');
  L.push(`种类:\`${ctx.kind}\``);
  if (ctx.extractorVersion) L.push(`判据版本:\`${ctx.extractorVersion}\``);
  L.push('');
  L.push(`未变 ${r.unchanged.length} · 已修订 ${r.modified.length} · 新增 ${r.added.length} · **配不上 ${r.unmatched.length}**`, '');
  if (!r.unmatched.length) return L.join('\n');
  L.push('---', '', '## 配不上 —— 逐条要人判断', '');
  L.push('旧记录找不到位置意味着结构变了(被删、被合并、编号重排)。', '自动决定会让一条既有引用悄悄指向别的东西,而且不报错。', '');
  for (const d of r.unmatched) {
    const what = d.reason === 'duplicate' ? `同批撞键(${d.side === 'next' ? '新批' : '旧批'})` : '旧批有、新批没了';
    L.push(`### \`${d.key}\` — ${what}`, '');
    for (const e of d.entries) L.push(`- \`${e.id ?? '(未铸)'}\`  指纹 \`${e.fingerprint}\`${e.origin ? `  来自 ${e.origin}` : ''}`);
    L.push('');
  }
  return L.join('\n');
}
