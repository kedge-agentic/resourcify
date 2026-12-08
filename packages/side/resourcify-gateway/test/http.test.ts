/**
 * REST 门面。三件事：路由、状态码、挂载范围。
 *
 * 状态码最容易出错：`not-covered` 与 `not-found` 合并为同一个状态码时，消费方只能从 body
 * 推测，而 S5 设立的全部理由就是不让消费方推测。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FsStore, Kinds, type Entry } from '@kedge-agentic/resourcify';
import { serve } from '../src/server.js';
import { kgDoc, queueDoc } from '@kedge-agentic/resourcify-facts';

const KINDS = {
  'web-step': { prefix: 'wst', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
  /** 范围外的 kind，用于验证 I7。 */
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
  writeFileSync(join(root, 'resourcify.json'), JSON.stringify({ plugins: ['@kedge-agentic/resourcify-facts', '@kedge-agentic/resourcify-findability', '@kedge-agentic/resourcify-proposals', '@kedge-agentic/resourcify-gateway'] }));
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
  await kgDoc(store).write({ entities: [], facts: [{ id: 'fact_private', subject: 'private', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' }] });
  await store.changes.append([{ id: answerId, kind: 'web-answer', key: a.key, what: 'added', at: '2026-09-15' }]);
  await queueDoc(store).write([{ n: { type: 'advisory', id: answerId, text: 'SECRET' }, basis: 'private evidence', evidence: answerId, provenance: 'human', at: '2026-09-15' }]);

  // 只挂载 web-step。答案 kind 在同一份注册表中，但不在本实例的范围内。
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
  it('缺少 token 时一律返回 401', async () => {
    expect((await get('/kinds')).status).toBe(401);
  });
});

describe('I7 · 挂载范围', () => {
  it('/kinds 只列出已挂载的 kind，调用方据此得知可以查询的内容', async () => {
    const d = (await (await get('/kinds', auth)).json()) as { mounted: Record<string, unknown> };
    expect(Object.keys(d.mounted)).toEqual(['web-step']);
  });

  it('范围外的 id 返回 out-of-scope，而不是 not-found', async () => {
    const r = await get(`/entries/${answerId}`, auth);
    expect(r.status).toBe(404);
    // 两种不同的含义：「不存在」引导使用者补充内容，「不在当前范围内」引导使用者寻找正确的实例。
    expect((await r.json()) as unknown).toMatchObject({ result: 'out-of-scope', kind: 'web-answer' });
  });

  it('确实不存在的 id 返回 not-found', async () => {
    expect((await (await get('/entries/wst_NOPE', auth)).json()) as unknown).toMatchObject({ result: 'not-found' });
  });

  it('范围外的索引同样无法取得', async () => {
    expect((await get('/index/web-answer', auth)).status).toBe(404);
  });
});

describe('I4 · 条目与伴随信息在同一个返回中', () => {
  it('/entries/<id>', async () => {
    const d = (await (await get(`/entries/${stepId}`, auth)).json()) as { entry: Entry; companion: unknown };
    expect(d.entry.key).toBe('退款/01');
    expect(d.companion).toBeDefined();
  });

  it('/keys/<key> 同样带伴随信息，两条读取路径不能只有一条带', async () => {
    const d = (await (await get('/keys/退款/01?kind=web-step', auth)).json()) as { companion?: unknown };
    expect(d.companion).toBeDefined();
  });
});

/** 被引用的每一版都取得回来。经 REST 接入的消费方同样需要取回引用时的那一版。 */
describe('版本历史与按版本取回', () => {
  it('/history/<id> 列出各版，与 CLI history 相同', async () => {
    const r = await get(`/history/${stepId}`, auth);
    expect(r.status).toBe(200);
    const h = (await r.json()) as Array<{ version: string; scope: string; key: string }>;
    expect(h.map((x) => x.scope)).toEqual(['added']);
    expect(h[0]).toMatchObject({ key: '退款/01' });
    expect(h[0].version).toMatch(/^ver_/);
  });

  it('/entries/<id>?version= 取回那一版的完整记录', async () => {
    const [v] = (await (await get(`/history/${stepId}`, auth)).json()) as Array<{ version: string }>;
    const r = await get(`/entries/${stepId}?version=${v.version}`, auth);
    expect(r.status).toBe(200);
    expect((await r.json()) as unknown).toMatchObject({ id: stepId, version: v.version, scope: 'added', entry: { title: '核对订单号' } });
  });

  it('版本不在该对象的历史中时 404 并带类型 version-not-found，不退回现行版本', async () => {
    const r = await get(`/entries/${stepId}?version=ver_NOPE`, auth);
    expect(r.status).toBe(404);
    expect((await r.json()) as unknown).toEqual({ result: 'version-not-found', id: stepId, version: 'ver_NOPE' });
    expect((await get(`/entries/${stepId}?version=`, auth)).status).toBe(400);
  });

  it('范围外与不存在的处理与 /entries 相同', async () => {
    for (const p of [`/history/${answerId}`, `/entries/${answerId}?version=ver_X`]) {
      const r = await get(p, auth);
      expect(r.status).toBe(404);
      expect((await r.json()) as unknown).toMatchObject({ result: 'out-of-scope', kind: 'web-answer' });
    }
    for (const p of ['/history/wst_NOPE', '/entries/wst_NOPE?version=ver_X']) {
      const r = await get(p, auth);
      expect(r.status).toBe(404);
      expect((await r.json()) as unknown).toMatchObject({ result: 'not-found' });
    }
  });
});

describe('S5 · 两种空结果对应两个状态码', () => {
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
  it('/index/<kind>/<路径>.tsv 与 explore 使用的索引文件相同', async () => {
    const t = await (await get('/index/web-step/退款/01.tsv', auth)).text();
    expect(t.split('\n')[0].split('\t').slice(0, 2)).toEqual(['id', 'key']);
  });

  it('路径受限，kinds.json 与 _staging 不得被读取', async () => {
    expect((await get('/index/web-step/..%2F..%2Fkinds.json', auth)).status).toBe(404);
  });

  it('/resolve 批量读取引用的现状', async () => {
    const r = await get('/resolve', {
      method: 'POST',
      headers: { ...auth.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [`ref://web-step/${stepId}?v=old`, answerId, 'wst_NOPE'] }),
    });
    const d = (await r.json()) as { results: Array<Record<string, unknown>> };
    expect(d.results[0]).toMatchObject({ id: stepId, state: 'current', title: '核对订单号', changed: 'content' });
    expect(d.results[1]).toMatchObject({ id: answerId, state: 'out-of-scope', kind: 'web-answer' });
    expect(d.results[2]).toMatchObject({ id: 'wst_NOPE', state: 'not-found' });
  });

  it('/resolve 请求体或引用形状不对时返回 400', async () => {
    const post = (b: unknown) => get('/resolve', { method: 'POST', headers: { ...auth.headers, 'content-type': 'application/json' }, body: JSON.stringify(b) });
    expect((await post({ refs: 'x' })).status).toBe(400);
    expect((await post({ refs: ['ref://web-step'] })).status).toBe(400);
    const bad = await post({ refs: [], asOf: '2026-02-30' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe('BAD_REQUEST');
  });
});

describe('绑定失败必须显式报告', () => {
  it('端口被占用时以非零退出码结束，不静默运行', async () => {
    // 不报告的后果：调用方常常重定向了输出，表现为服务已启动，
    // 而消费方访问到的是占用该端口的另一个实例，读取的是另一份注册表。
    // 数据全部正确，答案全部错误，没有任何检查会告警。
    const { execFileSync } = await import('node:child_process');
    const cli = new URL('../dist/cli/main.js', import.meta.url).pathname;
    const port = (server.address() as { port: number }).port; // 已被本测试的 server 占用
    let code = 0;
    try {
      execFileSync('node', [cli, '--registry', root, 'serve', '--port', String(port)], { stdio: 'pipe', timeout: 10_000 });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    expect(code).toBe(1);
  }, 15_000);
});

describe('支持性系统的三个接口', () => {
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
  it('变更订阅：分析器据此得知需要重新处理的条目', async () => {
    const r = await get('/changes', auth);
    expect(r.status).toBe(200);
    expect((await r.json()) as unknown).toHaveProperty('changes');
  });

  it('事实库只读：查询不到时返回 404，不返回空对象', async () => {
    // 空对象会被理解为「已经核对过，没有变更」，而覆盖不完整属于正常情况。
    const r = await get('/kg/facts?subject=谁&attribute=role-holder', auth);
    expect(r.status).toBe(404);
    expect(((await r.json()) as { note: string }).note).toContain('不等于事实未发生变更');
  });

  it('候选入口是分析器唯一可以写入的位置，且只进入队列', async () => {
    const post = (b: unknown) =>
      get('/nominations', { method: 'POST', headers: { ...auth.headers, 'content-type': 'application/json' }, body: JSON.stringify(b) });

    // 无法写明依据的不予接收，不构成候选。
    const bad = await post({ nominations: [{ n: { type: 'advisory', id: 'x', text: 't' } }] });
    expect(bad.status).toBe(400);

    const ok = await post({
      nominations: [{ n: { type: 'advisory', id: stepId, text: 't' }, basis: '正文含「李明」', evidence: stepId, provenance: 'model:per-item' }],
    });
    expect(ok.status).toBe(202);
    // 202 而不是 201：没有创建任何内容，只是进入队列等待人工裁定。
    expect(((await ok.json()) as { note: string }).note).toContain('尚未形成裁定');

    // 并且没有修改事实库。
    expect((await get('/kg/facts?subject=x&attribute=y', auth)).status).toBe(404);
  });

  it('事实库与候选同样需要 token，事实也是内容', async () => {
    expect((await get('/kg/facts')).status).toBe(401);
    expect((await get('/nominations')).status).toBe(401);
  });
});

const AUTH = { headers: { authorization: 'Bearer T' } };

describe('自述、未归档与提案', () => {
  it('自述遵守挂载范围：范围之外的资源种类不出现', async () => {
    const d = (await (await get('/describe', AUTH)).json()) as { kinds: Array<{ kind: string }>; entries: number };
    expect(d.kinds.map((k) => k.kind)).toEqual(['web-step']);
  });

  it('未归档清单只代表零派生产物', async () => {
    const r = (await (await get('/inbox', AUTH)).json()) as { count: number; items: unknown[] };
    expect(r.items).toHaveLength(r.count);
  });

  /**
   * 自动与否取决于产出方。门面把 `by` 固定为 agent，因此调用方无法声称自己是人工，
   * 也就拿不到那个绕过裁定的开关。
   */
  it('提交的警示不自动接受，留在提案中等人裁定', async () => {
    const r = await get('/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer T' },
      body: JSON.stringify({ items: [{ mode: 'advise', payload: { id: 'wst_missing', text: '提及的人已变更' } }], prompt: '某人不再担任该职务' }),
    });
    expect(r.status).toBe(202);
    const d = (await r.json()) as { id: string; applied: number; open: number };
    expect(d.applied).toBe(0);
    expect(d.open).toBe(1);

    const list = (await (await get('/proposals', AUTH)).json()) as { proposals: Array<{ id: string }> };
    expect(list.proposals.map((p) => p.id)).toContain(d.id);
    expect((await get(`/proposals/${d.id}`, AUTH)).status).toBe(200);
  });

  it('形状不合法的提案以 400 拒绝，不猜测缺失的模式', async () => {
    const r = await get('/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer T' },
      body: JSON.stringify({ items: [{ payload: {} }] }),
    });
    expect(r.status).toBe(400);
  });

  it('整份拒绝的提案返回带类型的 400，不是 500', async () => {
    const post = (items: unknown) => get('/proposals', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer T' }, body: JSON.stringify({ items }) });
    const correct = await post([{ mode: 'correct', payload: { id: stepId } }]);
    expect(correct.status).toBe(400);
    expect(await correct.json()).toMatchObject({ code: 'REJECTED', reason: 'correct' });
    const retire = await post([{ mode: 'retire', payload: { id: stepId } }]);
    expect(retire.status).toBe(400);
    expect(await retire.json()).toMatchObject({ code: 'REJECTED', reason: 'no-basis' });
  });

  it('不存在的提案返回 404，并说明已处理完毕的提案在哪里', async () => {
    const r = await get('/proposals/prop_nope', AUTH);
    expect(r.status).toBe(404);
    expect(((await r.json()) as { message: string }).message).toContain('_decisions/');
  });
});

describe('HTTP 解析层的错误', () => {
  it('URL 中有未编码的非 ASCII 字符时返回带类型的 400', async () => {
    const { connect } = await import('node:net');
    const port = Number(new URL(base).port);
    const raw = await new Promise<string>((resolve, reject) => {
      let out = '';
      const s = connect(port, '127.0.0.1', () => s.write('GET /find?q=客户 HTTP/1.1\r\nHost: x\r\n\r\n'));
      s.on('data', (c) => (out += c.toString('utf8')));
      s.on('end', () => resolve(out));
      s.on('error', reject);
    });
    expect(raw).toMatch(/^HTTP\/1\.1 400/);
    expect(raw).toContain('"code":"BAD_REQUEST"');
  });
});
