/**
 * 对账四态：重新抽取时回答「这一条是否仍是原来那一条」。
 *
 * | 位置（`key`） | 指纹 | 结论 | 处置 |
 * |---|---|---|---|
 * | 存在 | 相同 | 未变 | 沿用原 `id` |
 * | 存在 | 不同 | 已修订 | 沿用原 `id`，更新正文。引用不断裂，且「已修改」这一事实可见 |
 * | 只在新批 | 不适用 | 新增 | 生成新 `id` |
 * | 只在旧批，或同批位置冲突 | 不适用 | 无法配对 | 停止。产出对账文件，不写入 |
 * | 存在 | 不同，且旧指纹出现在新批的另一个位置上 | 无法配对（疑似移位） | 停止。产出对账文件，不写入 |
 *
 * 第四态不能自动处理：旧记录找不到位置意味着结构发生了变化（被删除、被合并、编号重排），
 * 任何自动决定都可能使一条既有引用静默指向另一个对象，且不产生任何报错。
 *
 * 配对依据 `key` 而不是 `id`：抽取器能够计算位置，不能计算身份。`id` 是对账的结果。
 *
 * 编号重排时，按位置配对会把旧 `id` 交给另一段内容，指纹不同，看起来与一次修订完全相同。
 * 旧指纹出现在新批的另一个位置上，是内容移位的迹象：这一条不按修订处理，交由人工裁定。
 * 指纹相同只是迹象，不是身份，因此只报告，不据此自动改配。
 */

/** 对账只读取这三项，不关心资源的其余部分。 */
export interface Reconcilable {
  key: string;
  fingerprint: string;
  /** 新抽取的一批可以没有 id，由对账负责填入。 */
  id?: string;
  /** 这一条的来源（文件名或段落号）。只进入对账报告。 */
  origin?: string;
}

export interface Discrepancy<T extends Reconcilable> {
  key: string;
  /**
   * `duplicate` 表示同一批中同一个 key 出现多次；`missing` 表示旧批存在而新批不存在；
   * `moved` 表示位置仍在、内容已变，而旧内容出现在新批的另一个位置上。
   */
  reason: 'duplicate' | 'missing' | 'moved';
  /** 问题出现在哪一批。`duplicate` 时它决定应先修正哪一侧。 */
  side: 'previous' | 'next';
  entries: T[];
  /** 新批中与旧条目指纹相同、位置不同的 key。只是迹象，供裁定者对照。 */
  seenAt?: string[];
  /** `moved` 时，新批在同一位置上的记录。裁定者需要看到这个位置上现在是什么。 */
  after?: T;
}

export interface Reconciliation<T extends Reconcilable> {
  unchanged: Array<T & { id: string }>;
  modified: Array<{ before: T & { id: string }; after: T & { id: string } }>;
  added: Array<T & { id: string }>;
  /** 旧批存在、新批不存在，但已裁定为 `keep` 的记录：保留为现行条目，原样带入。 */
  kept: Array<T & { id: string }>;
  /** 需要人工判断的记录。非空时应阻止流程继续。 */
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
 * 分为四组，并确定 `id`：配对成功的沿用旧 id，新增的生成新 id（`mint` 由调用方提供，对账不识别 kind）。
 *
 * `previous` 传入空数组即表示第一次抽取：全部记录为 `added`，但同批内的位置冲突仍然进入
 * `unmatched`。位置冲突说明段位不足，需补充缺少的段，不应以哈希作为补救手段。
 */
export function reconcile<T extends Reconcilable>(previous: readonly T[], next: readonly T[], mint: () => string, keep: (before: T & { id: string }) => boolean = () => false): Reconciliation<T> {
  const out: Reconciliation<T> = { unchanged: [], modified: [], added: [], kept: [], unmatched: [] };
  const nextByKey = groupByKey(next);
  const prevByKey = groupByKey(previous);
  // 旧条目的指纹在新批的哪些其他位置出现。那个位置在旧批上已有同一指纹时不算：内容原本就在那里。
  const seenAt = (before: T): string[] =>
    next.filter((n) => n.key !== before.key && n.fingerprint === before.fingerprint && !(prevByKey.get(n.key) ?? []).some((p) => p.fingerprint === before.fingerprint)).map((n) => n.key);

  // 同批内的重复。两批都需要检查：旧批若也存在重复，直接放入 Map 会静默只保留最后一条。
  for (const [key, entries] of nextByKey) {
    if (entries.length > 1) out.unmatched.push({ key, reason: 'duplicate', side: 'next', entries });
  }
  for (const [key, entries] of prevByKey) {
    if (entries.length > 1) out.unmatched.push({ key, reason: 'duplicate', side: 'previous', entries });
  }

  for (const [key, entries] of nextByKey) {
    if (entries.length > 1) continue; // 已进入 unmatched
    const prevEntries = prevByKey.get(key);
    if (prevEntries && prevEntries.length > 1) continue; // 旧批本身存在问题，应先修正旧批
    const after = entries[0];
    const before = prevEntries?.[0];
    if (!before) {
      out.added.push({ ...after, id: after.id ?? mint() });
      continue;
    }
    const id = before.id;
    if (!id) {
      throw new Error(`旧批中 '${key}' 没有 id。对账依靠它沿用身份。旧产物可能是生成 id 之前的版本，需要先运行一次迁移补齐。`);
    }
    const carried = { ...after, id };
    if (before.fingerprint === after.fingerprint) {
      out.unchanged.push(carried);
      continue;
    }
    const moved = seenAt(before);
    // 已裁定为 keep：人工确认按位置配对是对的，这一条是修订，不是移位。
    if (moved.length && !keep({ ...before, id })) out.unmatched.push({ key, reason: 'moved', side: 'previous', entries: [before], seenAt: moved, after });
    else out.modified.push({ before: { ...before, id }, after: carried });
  }

  for (const [key, entries] of prevByKey) {
    if (entries.length > 1) continue; // 已作为 duplicate 报告
    if (nextByKey.has(key)) continue;
    const before = entries[0];
    // 已裁定为 keep：人工判断这一条仍然有效，原样带入，不再每轮重新报告。
    if (before.id && keep(before as T & { id: string })) out.kept.push(before as T & { id: string });
    else {
      const moved = seenAt(before);
      out.unmatched.push({ key, reason: 'missing', side: 'previous', entries, ...(moved.length ? { seenAt: moved } : {}) });
    }
  }
  return out;
}

/**
 * 新增条目落在一个已注销条目留下的位置上。位置可以由新条目占用（已注销条目不参与对账），
 * 但这可能是手工注销之后重新导入了同一处材料：新条目得到新 id，引用旧 id 的一方看到的仍是「已注销」。
 * 对账因此把它作为线索报告，不阻塞，也不自动配对：是不是同一个对象只有人能判断。
 */
export interface ReusedPosition {
  key: string;
  /** 新增条目的 id。 */
  id: string;
  /** 曾占用该位置、现已注销的条目。 */
  retired: string;
  /** 注销时记下的理由；取代时为关系的依据。没有记录时不出现。 */
  reason?: string;
  /** 已注销条目被取代时的继任者。 */
  supersededBy?: string;
}

/** 新增条目中 key 与已注销条目相同的各条。`retired` 是同一 kind 中已注销的条目及其注销记录。 */
export function reusedPositions(
  added: ReadonlyArray<{ key: string; id: string }>,
  retired: ReadonlyArray<{ key: string; id: string; reason?: string; supersededBy?: string }>,
): ReusedPosition[] {
  return added.flatMap((a) =>
    retired.filter((x) => x.key === a.key && x.id !== a.id).map((x) => ({ key: a.key, id: a.id, retired: x.id, ...(x.reason ? { reason: x.reason } : {}), ...(x.supersededBy ? { supersededBy: x.supersededBy } : {}) })),
  );
}

/** 一条线索的文字。CLI 与对账报告共用。 */
export function describeReused(u: ReusedPosition): string {
  const why = u.reason ? `${u.supersededBy ? '取代依据' : '注销理由'}：${u.reason}` : `${u.supersededBy ? '取代' : '注销'}时未记录理由`;
  return `\`${u.key}\` 新增为 \`${u.id}\`。该位置曾属于${u.supersededBy ? '已被取代' : '已注销'}的 \`${u.retired}\`（${why}${u.supersededBy ? `；已被 \`${u.supersededBy}\` 取代` : ''}）。是否为同一对象由人工判断，对账不自动配对。`;
}

function renderReused(reused: readonly ReusedPosition[]): string[] {
  if (!reused.length) return [];
  return ['## 线索：新增条目占用了已注销或已被取代的条目留下的位置', '', '不阻塞。手工注销之后重新导入同一处材料时会出现这种情况，新条目得到新 id。', '', ...reused.map((u) => `- ${describeReused(u)}`), ''];
}

/** `unmatched` 非空表示存在需要人工判断的记录。调用方应阻止流程继续（CLI 退出码 2）。 */
export function hasDiscrepancies<T extends Reconcilable>(r: Reconciliation<T>): boolean {
  return r.unmatched.length > 0;
}

/** 配对成功的三组合并为一个列表，即需要写入的那一批。 */
export function resolvedOf<T extends Reconcilable>(r: Reconciliation<T>): Array<T & { id: string }> {
  return [...r.unchanged, ...r.modified.map((m) => m.after), ...r.added, ...r.kept];
}

export function summaryLine<T extends Reconcilable>(r: Reconciliation<T>): string {
  return `未变 ${r.unchanged.length} · 已修订 ${r.modified.length} · 新增 ${r.added.length}${r.kept.length ? ` · 保留 ${r.kept.length}` : ''} · 无法配对 ${r.unmatched.length}`;
}

/**
 * 渲染对账文件。只在 `unmatched` 非空或有线索（`reused`）时才值得写入：一切正常时也写一份「没有问题」的报告，
 * 它很快会成为背景噪音，与日志的结局相同。
 */
export function renderReport<T extends Reconcilable>(
  r: Reconciliation<T>,
  ctx: { kind: string; scope: string; extractorVersion?: string; reused?: readonly ReusedPosition[] },
): string {
  const L: string[] = [];
  L.push(`# 资源对账 · ${ctx.scope}`, '');
  L.push(`种类：\`${ctx.kind}\``);
  if (ctx.extractorVersion) L.push(`判定规则版本：\`${ctx.extractorVersion}\``);
  L.push('');
  L.push(`未变 ${r.unchanged.length} · 已修订 ${r.modified.length} · 新增 ${r.added.length} · **无法配对 ${r.unmatched.length}**`, '');
  L.push(...renderReused(ctx.reused ?? []));
  if (!r.unmatched.length) return L.join('\n');
  L.push('---', '', '## 无法配对的记录，需要逐条人工判断', '');
  L.push('旧记录找不到位置意味着结构发生了变化（被删除、被合并、编号重排）。', '自动决定会使一条既有引用静默指向另一个对象，且不产生任何报错。', '');
  for (const d of r.unmatched) {
    const what = d.reason === 'duplicate' ? `同批位置冲突（${d.side === 'next' ? '新批' : '旧批'}）` : d.reason === 'moved' ? '位置仍在、内容已变，旧内容出现在别处' : '旧批存在、新批不存在';
    L.push(`### \`${d.key}\`：${what}`, '');
    for (const e of d.entries) L.push(`- \`${e.id ?? '（未生成）'}\`  指纹 \`${e.fingerprint}\`${e.origin ? `  来源 ${e.origin}` : ''}`);
    if (d.seenAt?.length) L.push(`- 同一指纹在新批中出现于：${d.seenAt.map((k) => `\`${k}\``).join('、')}`);
    L.push('');
  }
  return L.join('\n');
}
