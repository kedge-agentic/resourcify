/**
 * 验收。每一条检查都必须曾在真实的错误数据上报告过问题才予保留：永远为真的检查等同于没有检查。
 *
 * 目前仍缺一整类检查：「是否存在本不应存在的内容」（I8 反向校验）。它需要与原件比对，属于判定规则的职责；
 * V07 是目前能够做到的最低版本，只检查「这一条所指的原件是否已登记」。
 */
import { type Kinds } from './kind.js';
import { isProvenance, type Entry } from './entry.js';
import { hasContent, locatorProblem, unitDeclarations } from './fields.js';

export interface Finding {
  check: string;
  severity: 'error' | 'warn';
  key?: string;
  id?: string;
  message: string;
}

/**
 * `retired` 是已注销、随写入留档的条目。它们保留最后一次的 key，不参与 V01：
 * 位置只在现行条目之间唯一，编号重排后新条目可以落在旧条目留下的位置上。
 */
export function validateKind(kinds: Kinds, kind: string, entries: readonly Entry[], knownIds: ReadonlySet<string>, retired: ReadonlySet<string> = new Set()): Finding[] {
  const out: Finding[] = [];
  const spec = kinds.spec(kind);
  if (!spec) return [{ check: 'V00', severity: 'error', message: `'${kind}' 未在 kinds.json 中声明` }];

  // V01，位置冲突。同一批中 key 重复说明段位不足，需补充缺少的段，不应以哈希作为补救手段。
  const { locator: scheme, forms = [] } = unitDeclarations(kinds.toJSON()).get(kind) ?? {};
  const located = forms.filter((f) => f.content);
  const seen = new Map<string, Entry>();
  for (const e of entries) {
    if (retired.has(e.id)) continue;
    const first = seen.get(e.key);
    if (first) out.push({ check: 'V01', severity: 'error', key: e.key, id: e.id, message: `位置冲突：与 ${first.id} 同位置。段位不足，需补充缺少的段。` });
    else seen.set(e.key, e);
  }

  for (const e of entries) {
    // V02，id 形态。把 key 当作 id 传入，或引用其他 kind 的 id，都在这里被发现。
    if (!kinds.isMintedId(kind, e.id)) {
      out.push({ check: 'V02', severity: 'error', key: e.key, id: e.id, message: `id 不属于 ${kind}（前缀应为 '${spec.prefix}_'）` });
    }
    // V03，key 段数往返。
    if (spec.position) {
      try {
        kinds.parseKey(kind, e.key);
      } catch (err) {
        out.push({ check: 'V03', severity: 'error', key: e.key, id: e.id, message: (err as Error).message });
      }
    }
    // V04，指纹逐条重算。不一致说明产物是旧的，或两侧算法发生了偏离。
    if (spec.fingerprint?.external) {
      // 框架未验证这一条时必须明确说明。静默通过等于让人认为已经验证过。
      if (!e.fingerprint) out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: '指纹为空，而该 kind 的指纹应由判定规则提交' });
      else out.push({ check: 'V04', severity: 'warn', key: e.key, id: e.id, message: `指纹口径在条目之外（${spec.fingerprint.external}），框架未验证这一条` });
    } else if (spec.fingerprint) {
      try {
        const recomputed = kinds.fingerprintOf(kind, e);
        if (recomputed !== e.fingerprint) {
          out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: `指纹不一致：记录值为 ${e.fingerprint}，重算值为 ${recomputed}` });
        }
      } catch (err) {
        out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: (err as Error).message });
      }
    }
    // V05，I8 的最低要求：产物来自哪一份材料必须能够写出。
    const sids = (e.sources ?? []).map((s) => s.sourceId).filter(Boolean);
    if (sids.length === 0) out.push({ check: 'V05', severity: 'error', key: e.key, id: e.id, message: '没有 sources[].sourceId，产物来自哪一份材料无法验证' });
    // V06，I6 闭表。
    for (const [field, p] of Object.entries(e.provenance ?? {})) {
      if (!isProvenance(p)) out.push({ check: 'V06', severity: 'error', key: e.key, id: e.id, message: `provenance['${field}'] = '${p}' 不在闭表中` });
    }
    if (!e.provenance || Object.keys(e.provenance).length === 0) {
      out.push({ check: 'V06', severity: 'warn', key: e.key, id: e.id, message: '没有 provenance，下游会把不可信的数据当作可信数据使用' });
    }
    // V07，sourceId 指向一条已登记的原件。
    for (const sid of sids) {
      if (!knownIds.has(sid)) out.push({ check: 'V07', severity: 'error', key: e.key, id: e.id, message: `sourceId '${sid}' 没有对应的已登记条目，原件没有身份也没有字节指纹` });
    }
    // V08，定位值。某个字段为这一种单元声明了 locator 时，按方案检查 sources[].locator 的形状。
    // 缺失只警告：有的单元确实找不到位置；形状错误一律报错，下游会按错误的坐标去裁剪或跳转。
    if (scheme) {
      const located = (e.sources ?? []).filter((s) => s.locator !== undefined);
      if (!located.length) out.push({ check: 'V08', severity: 'warn', key: e.key, id: e.id, message: `没有 sources[].locator，无法回到原件中的位置（方案 ${scheme}）` });
      for (const s of located) {
        const p = locatorProblem(scheme, s.locator);
        if (p) out.push({ check: 'V08', severity: 'error', key: e.key, id: e.id, message: `sources[].locator 不符合 ${scheme}：${p}` });
      }
    }
    // V09，内容位置。一种形式声明了 content 时，单元必须在那个位置上有值：描述告诉 Agent 去那里取，那里却是空的。
    // 派生的形式只警告：它可以之后补上，缺了它，原件上的形式仍然可以取用。
    for (const f of located) {
      if (!hasContent(e, f.content!)) out.push({ check: 'V09', severity: f.derived ? 'warn' : 'error', key: e.key, id: e.id, message: `${f.content} 没有值，而字段声明 ${f.format}${f.derived ? '（派生）' : ''} 在这里` });
    }
    // V10，派生标记与逐项来源一致。声明为派生、条目却标为印刷，或者反过来，二者必有一处写错，Agent 会把转述当作原文引用。
    for (const f of located) {
      const p = e.provenance?.[f.content!];
      if (!p) continue;
      const derivedP = p === 'derived' || p.startsWith('model:');
      if (f.derived && p === 'printed') out.push({ check: 'V10', severity: 'warn', key: e.key, id: e.id, message: `${f.content} 声明为派生的形式，provenance 却是 printed` });
      if (!f.derived && derivedP) out.push({ check: 'V10', severity: 'warn', key: e.key, id: e.id, message: `${f.content} 的 provenance 是 ${p}，字段却没有把这种形式声明为派生` });
    }
  }
  // V10，指纹不含派生的形式。重新生成一段图片说明不是内容的修订，计入指纹就会误报修订。
  for (const f of located) {
    if (f.derived && spec.fingerprint?.fields?.includes(f.content!)) {
      out.push({ check: 'V10', severity: 'warn', message: `指纹的输入包含派生的形式 ${f.content}：重新生成它会被当作内容修订` });
    }
  }
  return out;
}

export interface Summary {
  check: string;
  severity: string;
  count: number;
  sample: string;
}

/** 按检查号汇总。逐条列出会输出上百万条错误，没有人会阅读。 */
export function summarize(findings: readonly Finding[]): Summary[] {
  const m = new Map<string, Summary>();
  for (const f of findings) {
    const k = `${f.check}/${f.severity}`;
    const hit = m.get(k);
    if (hit) hit.count += 1;
    else m.set(k, { check: f.check, severity: f.severity, count: 1, sample: `${f.key ?? f.id ?? ''} ${f.message}`.trim() });
  }
  return [...m.values()].sort((a, b) => (a.check < b.check ? -1 : 1));
}

export const hasErrors = (findings: readonly Finding[]): boolean => findings.some((f) => f.severity === 'error');

// ---------------------------------------------------------------- 两侧样本

/**
 * 只验证「应通过」的检查等同于没有验证，因为它可能永远为真。
 * `pass` 样本必须能够拼接出 key 并计算出指纹；`fail` 样本必须抛出错误，且错误信息能够说明违反了哪条规则。
 */
export interface FixtureResult {
  side: 'pass' | 'fail';
  file: string;
  ok: boolean;
  detail: string;
}

export function runFixture(kinds: Kinds, kind: string, side: 'pass' | 'fail', file: string, record: { segments?: unknown[]; [k: string]: unknown }): FixtureResult {
  try {
    const key = kinds.composeKey(kind, (record.segments ?? []) as never[]);
    const f = kinds.fingerprintOf(kind, record);
    const bad = Object.entries((record.provenance ?? {}) as Record<string, string>).filter(([, p]) => !isProvenance(p));
    if (bad.length) throw new Error(`provenance 取值不在闭表中：${bad.map(([k2, v]) => `${k2}=${v}`).join(', ')}`);
    return side === 'pass' ? { side, file, ok: true, detail: `${key}  ${f}` } : { side, file, ok: false, detail: `应当报错但通过了：${key}  ${f}` };
  } catch (err) {
    const msg = (err as Error).message;
    return { side, file, ok: side === 'fail', detail: msg };
  }
}
