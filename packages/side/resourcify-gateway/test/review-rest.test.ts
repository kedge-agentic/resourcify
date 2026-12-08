/**
 * REST 的复核缺陷：按 key 查询带 kind、分页游标跨 kind、空挂载范围。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createContext, MemoryStore, openRegistry, type Entry } from '@kedge-agentic/resourcify';
import { handle } from '../src/server.js';

const SPECS = {
  source: { prefix: 'src', position: { segments: ['体系', '文号'] } },
  stage: { prefix: 'stg', position: { segments: ['流程', '阶段'] }, fields: { steps: { description: '步骤', unit: 'step', forms: [{ format: 'text/plain' }] } } },
  step: { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
  answer: { prefix: 'ans', position: { segments: ['流程', '阶段', '步'] } },
};
const e = (id: string, key: string, kind: string, extra: Partial<Entry> = {}): Entry => ({ id, key, kind, title: key, fingerprint: 'f', ...extra });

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


describe('只暴露已声明的插件', () => {
  it('未声明插件时，插件接口返回 PLUGIN_NOT_DECLARED，自述与审计不含插件部分', async () => {
    for (const [url, plugin] of [
      ['/kg/facts', 'facts'],
      ['/nominations', 'facts'],
      ['/find?q=x', 'findability'],
      ['/proposals', 'proposals'],
    ] as const) {
      const r = await call(url);
      expect(r).toMatchObject({ code: 404, body: { code: 'PLUGIN_NOT_DECLARED', plugin: `@kedge-agentic/resourcify-${plugin}` } });
    }
    for (const url of ['/describe', '/audit']) {
      const r = await call(url);
      expect(r.code).toBe(200);
      expect(r.body).not.toHaveProperty('facts');
      expect(r.body).not.toHaveProperty('findability');
    }
  });
});
