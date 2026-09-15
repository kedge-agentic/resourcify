/**
 * 验收。**每一条检查都要能在真实坏数据上报过警才留下** —— 永远为真的检查等于没有。
 *
 * 还缺一整类:**「有没有本不该存在的东西」**(I8 反向检查)。它要拿原件比对,那是判据的事;
 * V07 是它今天能做到的最低版 —— 只问「这条指的那份原件登记过没有」。
 */
import { type Kinds } from './kind.js';
import { isProvenance, type Entry } from './entry.js';

export interface Finding {
  check: string;
  severity: 'error' | 'warn';
  key?: string;
  id?: string;
  message: string;
}

export function validateKind(kinds: Kinds, kind: string, entries: readonly Entry[], knownIds: ReadonlySet<string>): Finding[] {
  const out: Finding[] = [];
  const spec = kinds.spec(kind);
  if (!spec) return [{ check: 'V00', severity: 'error', message: `'${kind}' 未在 kinds.json 里声明` }];

  // V01 · 撞键。同一批里 key 撞了就是**段切少了**,补缺的那一段,别加哈希兜底。
  const seen = new Map<string, Entry>();
  for (const e of entries) {
    const first = seen.get(e.key);
    if (first) out.push({ check: 'V01', severity: 'error', key: e.key, id: e.id, message: `撞键 —— 与 ${first.id} 同位置。段切少了,补缺的那一段` });
    else seen.set(e.key, e);
  }

  for (const e of entries) {
    // V02 · id 形态。把 key 当 id 传、或者拿别的 kind 的 id 来引,都在这里现形。
    if (!kinds.isMintedId(kind, e.id)) {
      out.push({ check: 'V02', severity: 'error', key: e.key, id: e.id, message: `id 不是 ${kind} 的(前缀应为 '${spec.prefix}_')` });
    }
    // V03 · key 段数往返。
    if (spec.position) {
      try {
        kinds.parseKey(kind, e.key);
      } catch (err) {
        out.push({ check: 'V03', severity: 'error', key: e.key, id: e.id, message: (err as Error).message });
      }
    }
    // V04 · 指纹逐条重算。对不上说明产物是旧的,或者两侧算法漂了。
    if (spec.fingerprint?.external) {
      // **框架没验这一条,就要说出来。** 静默通过等于让人以为验过了。
      if (!e.fingerprint) out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: '指纹为空,而这一 kind 的指纹要判据交' });
      else out.push({ check: 'V04', severity: 'warn', key: e.key, id: e.id, message: `指纹口径在条目之外(${spec.fingerprint.external})—— **框架没有验这一条**` });
    } else if (spec.fingerprint) {
      try {
        const recomputed = kinds.fingerprintOf(kind, e);
        if (recomputed !== e.fingerprint) {
          out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: `指纹对不上:记着 ${e.fingerprint},重算是 ${recomputed}` });
        }
      } catch (err) {
        out.push({ check: 'V04', severity: 'error', key: e.key, id: e.id, message: (err as Error).message });
      }
    }
    // V05 · I8 的最低要求:产物来自哪一份材料必须写得出来。
    const sids = (e.sources ?? []).map((s) => s.sourceId).filter(Boolean);
    if (sids.length === 0) out.push({ check: 'V05', severity: 'error', key: e.key, id: e.id, message: '没有 sources[].sourceId —— 产物来自哪一份材料无法验证' });
    // V06 · I6 闭表。
    for (const [field, p] of Object.entries(e.provenance ?? {})) {
      if (!isProvenance(p)) out.push({ check: 'V06', severity: 'error', key: e.key, id: e.id, message: `provenance['${field}'] = '${p}' 不在闭表里` });
    }
    if (!e.provenance || Object.keys(e.provenance).length === 0) {
      out.push({ check: 'V06', severity: 'warn', key: e.key, id: e.id, message: '没有 provenance —— 下游会把不可信的当可信的用' });
    }
    // V07 · sourceId 指向一条登记过的原件。
    for (const sid of sids) {
      if (!knownIds.has(sid)) out.push({ check: 'V07', severity: 'error', key: e.key, id: e.id, message: `sourceId '${sid}' 没有对应的已登记条目 —— 原件没有身份也没有字节指纹` });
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

/** 按检查号汇总。逐条列全会把一百万条错误刷屏,而那没人看。 */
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

// ---------------------------------------------------------------- 两侧 fixtures

/**
 * **只验「应通过」的检查等于没验** —— 它可能永远为真。
 * `pass` 的必须拼得出 key、算得出指纹;`fail` 的必须**抛**,且抛的那条要说得出是哪条规则。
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
    if (bad.length) throw new Error(`provenance 取值越界:${bad.map(([k2, v]) => `${k2}=${v}`).join(', ')}`);
    return side === 'pass' ? { side, file, ok: true, detail: `${key}  ${f}` } : { side, file, ok: false, detail: `**本该报错却通过了** → ${key}  ${f}` };
  } catch (err) {
    const msg = (err as Error).message;
    return { side, file, ok: side === 'fail', detail: msg };
  }
}
