/**
 * 读取路径的复核缺陷：现行视图、闭包、冲突策略、key 的作用域、检索、REST。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { indexEntries } from '../src/domain/entry.js';
import { Kinds } from '../src/domain/kind.js';
import { buildClosure, companionOf, currentView, type CompanionContext, type Relation } from '../src/domain/companion.js';
import { decide, type PendingFile } from '../src/domain/adjudicate.js';
import { find, EMPTY_LAYER } from '../src/domain/findability.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';
import { handle } from '../src/http/server.js';

const SPECS = {
  source: { prefix: 'src', position: { segments: ['体系', '文号'] } },
  stage: { prefix: 'stg', position: { segments: ['流程', '阶段'] } },
  step: { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
  answer: { prefix: 'ans', position: { segments: ['流程', '阶段', '步'] } },
};
const K = new Kinds(SPECS);
const e = (id: string, key: string, kind: string, extra: Partial<Entry> = {}): Entry => ({ id, key, kind, title: key, fingerprint: 'f', ...extra });
const from = (d: string) => ({ data: { validity: { from: d, to: null } } });

function ctx(all: readonly Entry[], relations: readonly Relation[], over: Partial<CompanionContext> = {}): CompanionContext {
  return { closure: buildClosure(relations), marks: {}, entries: indexEntries(all), containerKinds: (k) => K.containerKinds(k), conflictPolicy: 'none', ...over };
}
const sup = (f: string, t: string): Relation => ({ from: f, type: 'supersededBy', to: t, provenance: 'human' });

describe('缺陷 6 · as-of 视图在继任者生效前显示旧条目', () => {
  it('继任者 2026-03-01 生效，查询 2025-06-01 时现行的是旧条目', () => {
    const all = [e('stg_C', '退款/受理', 'stage'), e('sop_O', '退款/受理/1', 'step', from('2024-01-01')), e('sop_N', '退款/受理/2', 'step', from('2026-03-01'))];
    const v = currentView(all[0], all, ctx(all, [sup('sop_O', 'sop_N')], { marks: { status: { sop_O: 'retired' } }, asOf: '2025-06-01' }));
    expect(v.items.map((i) => i.entry.id)).toEqual(['sop_O']);
    expect(v.removed.map((r) => r.id)).toEqual(['sop_N']);
  });

  it('链 A→B→C 中 C 未生效、B 已生效时，现行的是 B', () => {
    const all = [e('stg_C', '退款/受理', 'stage'), e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step', from('2025-01-01')), e('sop_X', '退款/受理/3', 'step', from('2027-01-01'))];
    const v = currentView(all[0], all, ctx(all, [sup('sop_A', 'sop_B'), sup('sop_B', 'sop_X')], { asOf: '2026-01-01' }));
    expect(v.items.find((i) => i.replaces === 'sop_A')?.entry.id).toBe('sop_B');
  });
});

describe('缺陷 7 · 环与多个继任者显式报告', () => {
  it('存量数据中的环在伴随信息中标出，视图不替换', () => {
    const all = [e('stg_C', '退款/受理', 'stage'), e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step')];
    const c = ctx(all, [sup('sop_A', 'sop_B'), sup('sop_B', 'sop_A')]);
    expect(companionOf(all[1], c).supersededBy?.cycle).toBe(true);
    expect(companionOf(all[1], c).supersededBy?.chain).toEqual(['sop_B', 'sop_A']);
    expect(currentView(all[0], all, c).items.map((i) => i.entry.id).sort()).toEqual(['sop_A', 'sop_B']);
  });

  it('同一条目的多个继任者不择一：给出全部候选，不给 supersededBy', () => {
    const all = [e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step'), e('sop_C', '退款/受理/3', 'step')];
    const c = companionOf(all[0], ctx(all, [sup('sop_A', 'sop_B'), sup('sop_A', 'sop_C')]));
    expect(c.supersededBy).toBeUndefined();
    expect(c.ambiguousSuccessors).toEqual(['sop_B', 'sop_C']);
    expect(c.retiredWithoutSuccessor).toBeUndefined();
  });

  const pending: PendingFile = { schema: 'resourcify/pending/1', kind: 'step', at: 'x', items: [{ key: '退款/受理/1', reason: 'missing', side: 'previous', entries: [{ id: 'sop_A', fingerprint: 'f' }], nearby: [] }] };
  const all = [e('sop_A', '退款/受理/1', 'step'), e('sop_B', '退款/受理/2', 'step'), e('sop_C', '退款/受理/3', 'step')];
  const adj = (target: string) => ({ kind: 'step', by: 'owner', decisions: [{ key: '退款/受理/1', action: 'supersededBy' as const, target }] });

  it('decide 拒绝成环、第二个继任者与不存在的目标', () => {
    expect(() => decide(adj('sop_B'), pending, all, [sup('sop_B', 'sop_A')], {})).toThrow(/环/);
    expect(() => decide(adj('sop_C'), pending, all, [sup('sop_A', 'sop_B')], {})).toThrow(/继任者/);
    expect(() => decide(adj('sop_NOPE'), pending, all, [], {})).toThrow(/不存在/);
    expect(() => decide(adj('sop_A'), pending, all, [], {})).toThrow(/环/);
  });
});

describe('缺陷 8 · 被整体取代的容器，视图不重复', () => {
  it('多个子项继承同一目标时目标只出现一次，并列出它替换的全部子项', () => {
    const all = [e('stg_C', '退款/受理', 'stage'), e('sop_x', '退款/受理/1', 'step'), e('sop_y', '退款/受理/2', 'step'), e('stg_D', '退款/复核', 'stage')];
    const v = currentView(all[0], all, ctx(all, [sup('stg_C', 'stg_D')], { marks: { status: { stg_C: 'retired' } } }));
    expect(v.items.map((i) => i.entry.id)).toEqual(['stg_D']);
    expect([v.items[0].replaces, ...(v.items[0].alsoReplaces ?? [])]).toEqual(['sop_x', 'sop_y']);
  });
});

describe('缺陷 9 · latest-effective 按生效日期选出一条', () => {
  const all = [e('sop_X', '退款/受理/1', 'step', from('2024-01-01')), e('sop_Y', '退款/受理/9', 'step', from('2026-01-01'))];
  const rel: Relation[] = [{ from: 'sop_X', type: 'conflictsWith', to: 'sop_Y', provenance: 'human' }];
  const c = (x: Entry, over: Partial<CompanionContext> = {}) => companionOf(x, ctx(all, rel, { conflictPolicy: 'latest-effective', asOf: '2026-09-15', ...over }));

  it('后生效的一条胜出并列出被压下的对端；被压下的一条指向胜出者', () => {
    expect(c(all[1])).toMatchObject({ resolvedBy: 'policy', supersededByPolicy: ['sop_X'] });
    expect(c(all[0]).resolvedBy).toBe('policy');
    expect(c(all[0]).policyWinner).toBe('sop_Y');
    expect(c(all[0]).supersededByPolicy).toBeUndefined();
  });

  it('生效日期缺失或相同：无法按策略决定，保持未裁定', () => {
    const tie = [e('sop_X', '退款/受理/1', 'step', from('2026-01-01')), e('sop_Y', '退款/受理/9', 'step', from('2026-01-01'))];
    expect(companionOf(tie[0], ctx(tie, rel, { conflictPolicy: 'latest-effective' })).resolvedBy).toBeUndefined();
  });
});

describe('缺陷 10 · key 只在 kind 内唯一', () => {
  it('其他 kind 恰好占用祖先 key 时不继承它的取代关系；容器 kind 仍然继承', () => {
    const src = e('src_S', '退款/受理', 'source');
    const step = e('sop_1', '退款/受理/1', 'step');
    const all = [src, step];
    expect(companionOf(step, ctx(all, [sup('src_S', 'src_T')])).supersededBy).toBeUndefined();
    const stage = e('stg_C', '退款/受理', 'stage');
    expect(companionOf(step, ctx([stage, step], [sup('stg_C', 'stg_D')])).supersededBy?.inherited?.via).toBe('stg_C');
  });

  it('同一 key 的另一种资源不是容器的直接下级', () => {
    const all = [e('stg_C', '退款/受理', 'stage'), e('sop_1', '退款/受理/1', 'step'), e('src_Z', '退款/受理/1', 'source')];
    expect(currentView(all[0], all, ctx(all, [])).items.map((i) => i.entry.id)).toEqual(['sop_1']);
  });
});

describe('缺陷 13 · find 不经由正文扫描返回已注销条目', () => {
  it('直接匹配跳过已注销条目', () => {
    const all = [e('sop_1', '退款/受理/1', 'step', { title: '核对订单' }), e('sop_2', '退款/受理/2', 'step', { title: '核对订单（旧）' })];
    const r = find('核对订单', EMPTY_LAYER, all, { scenarios: [] }, { sop_2: 'retired' });
    expect(r.candidates.map((x) => x.id)).toEqual(['sop_1']);
  });
});

// ---------------------------------------------------------------- REST

async function call(url: string, init: { method?: string; body?: unknown; kinds?: string[] } = {}) {
  const store = new MemoryStore(SPECS);
  await store.entries('step').write([e('sop_1', '退款/受理/1', 'step', { title: '步骤' })]);
  await store.entries('answer').write([e('ans_1', '退款/受理/1', 'answer', { title: '答案' })]);
  const ctx = await createContext(store);
  const opts = { root: 'mem', ...(init.kinds ? { kinds: init.kinds } : {}) };
  const out: { code?: number; body?: unknown } = {};
  const req = { url, method: init.method ?? 'GET', headers: {}, on: (ev: string, fn: (c?: string) => void) => (ev === 'data' ? init.body !== undefined && fn(JSON.stringify(init.body)) : fn()) } as unknown as IncomingMessage;
  const done = new Promise<void>((resolve) => {
    const res = { writeHead: (c: number) => { out.code = c; }, end: (b: string) => { out.body = JSON.parse(b); resolve(); } } as unknown as ServerResponse;
    openRegistry(ctx, init.kinds ? { kinds: init.kinds } : {})
      .then((reg) => handle(ctx, reg, opts, req, res))
      .catch((err: Error) => { out.code = 500; out.body = { message: err.message }; resolve(); });
  });
  await done;
  return out;
}

describe('缺陷 10 · REST 按 key 查询带 kind', () => {
  it('/keys/<key> 缺少 kind 时 400；带 kind 时取到该 kind 的条目', async () => {
    expect((await call('/keys/退款/受理/1')).code).toBe(400);
    expect(((await call('/keys/退款/受理/1?kind=answer')).body as { entry: Entry }).entry.id).toBe('ans_1');
    expect(((await call('/keys/退款/受理/1?kind=step')).body as { entry: Entry }).entry.id).toBe('sop_1');
  });

  it('/keys 指向范围外的 kind 时返回 out-of-scope', async () => {
    const r = await call('/keys/退款/受理/1?kind=answer', { kinds: ['step'] });
    expect(r).toMatchObject({ code: 404, body: { result: 'out-of-scope', kind: 'answer' } });
  });

  it('分页游标跨 kind：同 key 的两条都能翻到', async () => {
    const p1 = (await call('/entries?limit=1')).body as { entries: Entry[]; nextCursor: string };
    const p2 = (await call(`/entries?limit=1&cursor=${encodeURIComponent(p1.nextCursor)}`)).body as { entries: Entry[] };
    expect([...p1.entries, ...p2.entries].map((x) => x.id).sort()).toEqual(['ans_1', 'sop_1']);
  });
});

describe('缺陷 12 · REST 的空挂载范围', () => {
  it('挂载范围为空列表时不返回全库的自述', async () => {
    const r = await call('/describe', { kinds: [] });
    expect(r.code).toBe(500);
    expect((r.body as { message: string }).message).toMatch(/挂载范围为空/);
  });
});

describe('低 · POST /fingerprints 校验请求体', () => {
  it('ids 不是字符串数组时返回 400', async () => {
    expect((await call('/fingerprints', { method: 'POST', body: { ids: 'sop_1' } })).code).toBe(400);
    expect((await call('/fingerprints', { method: 'POST', body: { ids: ['sop_1'] } })).code).toBe(200);
  });
});
