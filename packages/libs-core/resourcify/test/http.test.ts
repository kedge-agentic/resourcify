/**
 * REST 门面。三件事:路由、状态码、**挂载范围**。
 *
 * 状态码那件最容易糊:`not-covered` 与 `not-found` 压成同一个码,消费方只能从 body 里
 * 猜 —— 而 S5 存在的全部理由就是不让人猜。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FsStore, Kinds, type Entry } from '../src/index.js';
import { serve } from '../src/http/server.js';

const KINDS = {
  'web-step': { prefix: 'wst', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
  /** 范围外的那一种 —— I7 的测点。 */
  'web-answer': { prefix: 'wan', position: { segments: ['流程', '题'] }, fingerprint: { fields: ['data.text'] } },
};

let root = '';
let server: Server;
let base = '';
let stepId = '';
let answerId = '';

const get = (p: string, init?: RequestInit) => fetch(`${base}${p}`, init);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'resourcify-http-'));
  writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
  writeFileSync(join(root, 'coverage.json'), JSON.stringify({ scenarios: [{ scenario: '月结规则', covered: false }] }));
  const K = new Kinds(KINDS);
  const store = new FsStore(root);

  const e: Entry = { id: K.mintId('web-step'), key: K.composeKey('web-step', ['退款', '01']), kind: 'web-step', title: '核对订单号', data: { text: '核对订单号与收款账户。' }, fingerprint: '' };
  e.fingerprint = K.fingerprintOf('web-step', e);
  stepId = e.id;
  await store.entries('web-step').write([e]);
  await store.index('web-step').build([e]);

  const a: Entry = { id: K.mintId('web-answer'), key: K.composeKey('web-answer', ['退款', 'q1']), kind: 'web-answer', title: '参考答案', data: { text: '答案' }, fingerprint: 'x' };
  answerId = a.id;
  await store.entries('web-answer').write([a]);
  await store.index('web-answer').build([a]);
  await store.kg.write({ entities: [], facts: [{ id: 'fact_private', subject: 'private', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' }] });
  await store.changes.append([{ id: answerId, kind: 'web-answer', key: a.key, what: 'added', at: '2026-09-15' }]);
  await store.factQueue.write([{ n: { type: 'advisory', id: answerId, text: 'SECRET' }, basis: 'private evidence', evidence: answerId, provenance: 'human', at: '2026-09-15' }]);

  // **只挂 web-step。** 答案那一种在同一份注册表里,但不在这个实例的范围内。
  server = serve({ root, port: 0, kinds: ['web-step'], token: 'T' });
  await new Promise<void>((r) => server.once('listening', () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server?.close(() => r()));
  if (root) rmSync(root, { recursive: true, force: true });
});

const auth = { headers: { authorization: 'Bearer T' } };

describe('鉴权', () => {
  it('没 token 一律 401', async () => {
    expect((await get('/kinds')).status).toBe(401);
  });
});

describe('I7 · 挂载范围', () => {
  it('/kinds 只列挂了的 —— 调用方据此知道能问什么,不靠试', async () => {
    const d = (await (await get('/kinds', auth)).json()) as { mounted: Record<string, unknown> };
    expect(Object.keys(d.mounted)).toEqual(['web-step']);
  });

  it('范围外的 id 回 out-of-scope,**不是 not-found**', async () => {
    const r = await get(`/entries/${answerId}`, auth);
    expect(r.status).toBe(404);
    // 两句不同的话:「不存在」让人去补内容,「不在你这个范围里」让人去找对的实例。
    expect((await r.json()) as unknown).toMatchObject({ result: 'out-of-scope', kind: 'web-answer' });
  });

  it('真不存在的回 not-found', async () => {
    expect((await (await get('/entries/wst_NOPE', auth)).json()) as unknown).toMatchObject({ result: 'not-found' });
  });

  it('范围外的索引也取不到', async () => {
    expect((await get('/index/web-answer', auth)).status).toBe(404);
  });
});

describe('I4 · 条目与伴随信息在同一个返回里', () => {
  it('/entries/<id>', async () => {
    const d = (await (await get(`/entries/${stepId}`, auth)).json()) as { entry: Entry; companion: unknown };
    expect(d.entry.key).toBe('退款/01');
    expect(d.companion).toBeDefined();
  });

  it('/keys/<key> 也带伴随信息 —— 两条读路径不能只有一条带', async () => {
    const d = (await (await get('/keys/退款/01', auth)).json()) as { companion?: unknown };
    expect(d.companion).toBeDefined();
  });
});

describe('S5 · 两种空,两个状态码', () => {
  it('not-covered → 400', async () => {
    const r = await get('/find?q=月结规则', auth);
    expect(r.status).toBe(400);
    expect((await r.json()) as unknown).toMatchObject({ code: 'NOT_COVERED' });
  });

  it('not-found → 404', async () => {
    const r = await get('/find?q=完全没声明过的东西', auth);
    expect(r.status).toBe(404);
    expect(((await r.json()) as { empty: { result: string } }).empty.result).toBe('not-found');
  });
});

describe('索引与批量核对', () => {
  it('/index/<kind>/<路径>.tsv 就是 explore 那套', async () => {
    const t = await (await get('/index/web-step/退款/01.tsv', auth)).text();
    expect(t.split('\n')[0].split('\t').slice(0, 2)).toEqual(['id', 'key']);
  });

  it('路径关死 —— kinds.json 与 _staging 不许被读出去', async () => {
    expect((await get('/index/web-step/..%2F..%2Fkinds.json', auth)).status).toBe(404);
  });

  it('/fingerprints 批量核对引用过没过期', async () => {
    const r = await get('/fingerprints', {
      method: 'POST',
      headers: { ...auth.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [stepId, answerId, 'wst_NOPE'] }),
    });
    const d = (await r.json()) as { results: Array<Record<string, unknown>> };
    expect(d.results[0]).toMatchObject({ id: stepId, status: 'active' });
    expect(d.results[1]).toMatchObject({ result: 'out-of-scope' });
    expect(d.results[2]).toMatchObject({ result: 'not-found' });
  });
});

describe('绑不上要出声', () => {
  it('端口被占时**非零退出**，不静默活着', async () => {
    // 不出声的后果：调用方常常把输出重定向掉了，于是看起来「服务起来了」，
    // 而消费方打到的是**占着这个端口的另一个实例**，读的是另一份注册表。
    // 数据全对，答案全错，没有任何检查会响。
    const { execFileSync } = await import('node:child_process');
    const cli = new URL('../dist/cli/main.js', import.meta.url).pathname;
    const port = (server.address() as { port: number }).port; // 已经被本测试的 server 占着
    let code = 0;
    try {
      execFileSync('node', [cli, '--registry', root, 'serve', '--port', String(port)], { stdio: 'pipe', timeout: 10_000 });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    expect(code).toBe(1);
  }, 15_000);
});

describe('§10.4 的三个接口', () => {
  it('restricts facts, change logs, and nominations to mounted evidence and targets', async () => {
    for (const path of ['/kg/facts', '/changes', '/nominations']) {
      const response = await get(path, auth);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain(answerId);
      expect(text).not.toContain('SECRET');
    }
    expect((await get('/kg/facts?subject=private&attribute=holder', auth)).status).toBe(404);
    const post = (nominations: unknown) => get('/nominations', { ...auth, method: 'POST', body: JSON.stringify({ nominations }) });
    const valid = { n: { type: 'advisory', id: stepId, text: 'Check evidence' }, basis: 'review', evidence: stepId };
    expect((await post([{ ...valid, evidence: answerId }])).status).toBe(404);
    expect((await post([{ ...valid, n: { ...valid.n, id: answerId } }])).status).toBe(404);
    expect((await post([null])).status).toBe(400);
    expect((await post([{ ...valid, provenance: 'unknown' }])).status).toBe(400);
    expect((await post([{ ...valid, n: { type: 'unknown' } }])).status).toBe(400);
    expect((await get('/kg/facts?asOf=2026-02-30', auth)).status).toBe(400);
  });
  it('变更订阅 —— 分析器据此知道该重新看哪几条', async () => {
    const r = await get('/changes', auth);
    expect(r.status).toBe(200);
    expect((await r.json()) as unknown).toHaveProperty('changes');
  });

  it('KG 只读:查不到回 404,**不回空对象**', async () => {
    // 空对象会被当成「已经核对过,没有变更」—— 而覆盖不全是常态。
    const r = await get('/kg/facts?subject=谁&attribute=role-holder', auth);
    expect(r.status).toBe(404);
    expect(((await r.json()) as { note: string }).note).toContain('不等于事实没变');
  });

  it('**提名是分析器唯一能写的地方**,而且只进队列', async () => {
    const post = (b: unknown) =>
      get('/nominations', { method: 'POST', headers: { ...auth.headers, 'content-type': 'application/json' }, body: JSON.stringify(b) });

    // 依据写不下来的不收 —— 那不叫提名,叫猜。
    const bad = await post({ nominations: [{ n: { type: 'advisory', id: 'x', text: 't' } }] });
    expect(bad.status).toBe(400);

    const ok = await post({
      nominations: [{ n: { type: 'advisory', id: stepId, text: 't' }, basis: '正文含「李明」', evidence: stepId, provenance: 'model:per-item' }],
    });
    expect(ok.status).toBe(202);
    // 202 不是 201:**没有创建任何东西**,只是排了个队等人裁定。
    expect(((await ok.json()) as { note: string }).note).toContain('尚未形成裁定');

    // 而且它**没有**碰 KG。
    expect((await get('/kg/facts?subject=x&attribute=y', auth)).status).toBe(404);
  });

  it('KG 与提名都要过 token —— 事实也是内容', async () => {
    expect((await get('/kg/facts')).status).toBe(401);
    expect((await get('/nominations')).status).toBe(401);
  });
});
