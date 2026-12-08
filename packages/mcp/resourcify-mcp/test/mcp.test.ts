/**
 * 使用真实的 MCP 客户端连接一次。
 *
 * 验证的不是「服务已启动」，而是「协议面一致」：`resources/list` 能否列出索引、
 * `resource://` 能否解引用、tool 的返回形状是否正确。这三件事中任何一件出错，
 * 服务端自身都不会报告，客户端得到的是空列表或一条 McpError，表现与配置错误相同。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { FsStore, Kinds, newManifest, type Entry } from '@kedge-agentic/resourcify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kgDoc } from '@kedge-agentic/resourcify-facts';

const BIN = fileURLToPath(new URL('../dist/bin.js', import.meta.url));
const KINDS = {
  'mcp-step': {
    prefix: 'mst',
    position: { segments: ['流程', '阶段', '步'] },
    fingerprint: { fields: ['data.text'] },
  },
  /** 挂载范围之外的一种资源。I7 要求将它与「不存在」区分开。 */
  'mcp-answer': {
    prefix: 'man',
    position: { segments: ['流程', '题'] },
    fingerprint: { fields: ['data.text'] },
  },
};

let root = '';
let client: Client;
let stepIds: string[] = [];
let answerId = '';

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'resourcify-mcp-'));
  writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
  writeFileSync(
    join(root, 'coverage.json'),
    JSON.stringify({ scenarios: [{ scenario: '月结规则', covered: false }] }),
  );
  // 插件工具只在清单声明了对应插件时注册。这里声明三个：事实库、入口层、变更提案。
  writeFileSync(join(root, 'resourcify.json'), JSON.stringify({ ...newManifest({ at: '2026-01-01T00:00:00Z' }), plugins: ['@kedge-agentic/resourcify-facts', '@kedge-agentic/resourcify-findability', '@kedge-agentic/resourcify-proposals', '@kedge-agentic/resourcify-gateway'] }));
  const K = new Kinds(KINDS);
  const store = new FsStore(root);

  // 标题与正文有意不同：索引第三列是 title，「正文不在索引中」指的是 `data.text`。
  const step = (阶段: string, 步: string, title: string, text: string): Entry => {
    const e = { id: K.mintId('mcp-step'), key: K.composeKey('mcp-step', ['退款', 阶段, 步]), kind: 'mcp-step', title, data: { text }, fingerprint: '' };
    e.fingerprint = K.fingerprintOf('mcp-step', e);
    return e;
  };
  const steps = [
    step('初审', '01', '核对订单号', '核对订单号、收款账户与下单账户是否一致。'),
    step('初审', '02', '确认可退期', '确认是否在可退期内（自签收日起 15 日内）。'),
  ];
  stepIds = steps.map((s) => s.id);
  await store.entries('mcp-step').write(steps);
  await store.index('mcp-step').build(steps);

  const ans: Entry = { id: K.mintId('mcp-answer'), key: K.composeKey('mcp-answer', ['退款', 'q1']), kind: 'mcp-answer', title: '参考答案', data: { text: '答案' }, fingerprint: 'x' };
  answerId = ans.id;
  await store.entries('mcp-answer').write([ans]);
  await store.index('mcp-answer').build([ans]);
  await kgDoc(store).write({ entities: [], facts: [{ id: 'fact_private', subject: 'private-role', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' }] });

  client = new Client({ name: 'test', version: '0' });
  // 只挂载 mcp-step。答案类资源在同一份注册表中，但不在本实例的范围内。
  await client.connect(
    new StdioClientTransport({ command: 'node', args: [BIN, '--registry', root, '--kinds', 'mcp-step'] }),
  );
}, 30_000);

afterAll(async () => {
  await client?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('发现依靠索引，而不是 list', () => {
  it('rejects direct index reads and facts backed by unmounted evidence', async () => {
    await expect(client.readResource({ uri: 'index://mcp-answer/退款/q1.tsv' })).rejects.toThrow();
    const result = await client.callTool({ name: 'current-value', arguments: { subject: 'private-role', attribute: 'holder' } });
    expect(JSON.stringify(result)).not.toContain('SECRET');
    expect(JSON.stringify(result)).toContain('not-found');
  });
  it('resources/list 列出的是索引文件，而不是全部条目', async () => {
    const r = await client.listResources();
    expect(r.resources.map((x) => x.uri)).toEqual(['index://mcp-step/退款/初审.tsv']);
    // 范围外资源的索引不出现。隔离建立在类型上，而不是过滤上。
    expect(r.resources.some((x) => x.uri.includes('mcp-answer'))).toBe(false);
  });

  it('index:// 返回 explore 使用的 TSV：第一列为 id，第二列为 key，不含正文', async () => {
    const r = await client.readResource({ uri: 'index://mcp-step/退款/初审.tsv' });
    const lines = (r.contents[0].text as string).trim().split('\n');
    expect(lines[0].split('\t').slice(0, 2)).toEqual(['id', 'key']);
    expect(lines[1].split('\t')[0]).toMatch(/^mst_/);
    expect(r.contents[0].text).toContain('核对订单号'); // 标题位于第三列
    expect(r.contents[0].text).not.toContain('收款账户'); // 正文不在索引中。单条数 KB 的正文会使 grep 无法使用。
  });

  it('索引路径受限：_staging 与裁定记录不得被读取', async () => {
    await expect(client.readResource({ uri: 'index://mcp-step/../../kinds.json' })).rejects.toThrow();
  });
});

describe('resource:// 解引用', () => {
  it('返回 entry 与 companion，伴随信息在同一个返回中', async () => {
    const r = await client.readResource({ uri: `resource://mcp-step/${stepIds[0]}` });
    const d = JSON.parse(r.contents[0].text as string) as { entry: Entry; companion: { status: string } };
    expect(d.entry.key).toBe('退款/初审/01');
    expect((d.entry.data as { text: string }).text).toContain('收款账户'); // 正文可按 id 取得
    expect(d.companion.status).toBe('active');
  });

  it('范围外的 id 与不存在的 id 可以区分（I7）', async () => {
    // 两种结果的处理不同：「该条目不存在」需要补充内容，「不在当前范围内」需要改用正确的实例。
    await expect(client.readResource({ uri: `resource://mcp-answer/${answerId}` })).rejects.toThrow(/out-of-scope/);
    await expect(client.readResource({ uri: 'resource://mcp-step/mst_NOPE' })).rejects.toThrow(/not-found/);
  });
});

describe('工具', () => {
  it('工具是一张闭表，其中没有 relations', async () => {
    // 不提供 relations：S1 与 S3 已将前向指针与闭包末端放进每一次返回，
    // 单独的关系接口只会引导调用方沿指针逐跳查询。
    const t = await client.listTools();
    expect(t.tools.map((x) => x.name).sort()).toEqual(['audit', 'current-value', 'describe', 'find', 'history', 'inbox', 'list', 'proposals', 'propose', 'resolve', 'view']);
  });

  it('history 列出各版，并按版本 id 取回那一版', async () => {
    const call = async (args: Record<string, string>) => JSON.parse((await client.callTool({ name: 'history', arguments: args }) as { content: Array<{ text: string }> }).content[0].text);
    const h = await call({ id: stepIds[0] }) as Array<{ version: string; scope: string }>;
    expect(h.map((x) => x.scope)).toEqual(['added']);
    expect(await call({ id: stepIds[0], version: h[0].version })).toMatchObject({ id: stepIds[0], version: h[0].version });
    expect(await call({ id: stepIds[0], version: 'ver_NOPE' })).toMatchObject({ result: 'version-not-found' });
  });

  it('自述回答「这里面有什么」，并遵守挂载范围', async () => {
    const d = JSON.parse((await client.callTool({ name: 'describe', arguments: {} }) as { content: Array<{ text: string }> }).content[0].text) as { kinds: Array<{ kind: string }> };
    expect(d.kinds.map((k) => k.kind)).toEqual(['mcp-step']);
  });

  /**
   * 自动与否取决于产出方。门面把 `by` 固定为 agent，因此调用方无法声称自己是人工，
   * 也就拿不到那个绕过裁定的开关。
   */
  it('提交的警示不自动接受，留在提案中等人裁定', async () => {
    const r = JSON.parse((await client.callTool({
      name: 'propose',
      arguments: { items: [{ mode: 'advise', payload: { id: 'mcp_missing', text: '提及的人已变更' } }], prompt: '某人不再担任该职务' },
    }) as { content: Array<{ text: string }> }).content[0].text) as { applied: number; open: number };
    expect(r.applied).toBe(0);
    expect(r.open).toBe(1);

    const open = JSON.parse((await client.callTool({ name: 'proposals', arguments: {} }) as { content: Array<{ text: string }> }).content[0].text) as unknown[];
    expect(open).toHaveLength(1);
  });

  it('current-value 查询不到时显式返回 not-found，覆盖不完整属于正常情况', async () => {
    const r = await client.callTool({ name: 'current-value', arguments: { subject: '谁', attribute: 'role-holder' } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { result: string; note: string };
    expect(d.result).toBe('not-found');
    // 没有警示不等于事实未变更。Agent 需要在产出中标明这是材料在某日的表述。
    expect(d.note).toContain('不等于事实未发生变更');
  });

  it('find 的空结果带有类型（S5）', async () => {
    const r = await client.callTool({ name: 'find', arguments: { purpose: '月结规则' } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { empty: { result: string } };
    expect(d.empty.result).toBe('not-covered');
  });

  it('view 返回组装完成的有效子项序列（S4）', async () => {
    const r = await client.callTool({ name: 'view', arguments: { containerId: stepIds[0] } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { container: { entry: Entry } };
    expect(d.container.entry.key).toBe('退款/初审/01');
  });

  it('resolve 一次核对多条引用，状态互斥', async () => {
    const r = await client.callTool({ name: 'resolve', arguments: { refs: [stepIds[0], 'nope_01X'] } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as Array<{ id: string; state: string }>;
    expect(d.map((x) => [x.id, x.state])).toEqual([[stepIds[0], 'current'], ['nope_01X', 'not-found']]);
  });
});

describe('插件工具按清单声明注册', () => {
  let bare = '';
  let c: Client;
  const tools = async (cl: Client) => (await cl.listTools()).tools.map((x) => x.name).sort();

  beforeAll(async () => {
    // 同样的内容，清单没有声明任何插件。
    bare = mkdtempSync(join(tmpdir(), 'resourcify-mcp-bare-'));
    writeFileSync(join(bare, 'kinds.json'), JSON.stringify(KINDS));
    writeFileSync(join(bare, 'resourcify.json'), JSON.stringify(newManifest({ at: '2026-01-01T00:00:00Z' })));
    const K = new Kinds(KINDS);
    const e: Entry = { id: K.mintId('mcp-step'), key: K.composeKey('mcp-step', ['退款', '初审', '01']), kind: 'mcp-step', title: '核对订单号', data: { text: '核对' }, fingerprint: '' };
    e.fingerprint = K.fingerprintOf('mcp-step', e);
    const store = new FsStore(bare);
    await store.entries('mcp-step').write([e]);
    await store.index('mcp-step').build([e]);
    c = new Client({ name: 'test-bare', version: '0' });
    await c.connect(new StdioClientTransport({ command: 'node', args: [BIN, '--registry', bare] }));
  }, 30_000);
  afterAll(async () => {
    await c?.close();
    if (bare) rmSync(bare, { recursive: true, force: true });
  });

  it('没有声明插件时只有核心工具，插件工具不出现在 tools/list 中', async () => {
    expect(await tools(c)).toEqual(['audit', 'describe', 'history', 'inbox', 'list', 'resolve', 'view']);
  });

  it('自述与审计不含未声明插件的那一部分', async () => {
    const read = async (name: string) => JSON.parse(((await c.callTool({ name, arguments: {} })).content as Array<{ text: string }>)[0].text) as Record<string, unknown>;
    const d = await read('describe');
    expect(d.entries).toBe(1);
    expect(d).not.toHaveProperty('facts');
    expect(d).not.toHaveProperty('findability');
    const a = await read('audit');
    expect(a).not.toHaveProperty('facts');
    expect(a).not.toHaveProperty('findability');
  });

  it('只声明部分插件时只注册这一部分；路径声明按所在的包识别', async () => {
    const { createServer } = await import('../src/index.js');
    const { declaredPlugins } = await import('../src/plugins.js');
    writeFileSync(join(bare, 'resourcify.json'), JSON.stringify({ ...newManifest({ at: '2026-01-01T00:00:00Z' }), plugins: ['@kedge-agentic/resourcify-proposals'] }));
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await (await createServer({ root: bare })).connect(st);
    const mem = new Client({ name: 'test-mem', version: '0' });
    await mem.connect(ct);
    const names = await tools(mem);
    await mem.close();
    expect(names).toEqual(['audit', 'describe', 'history', 'inbox', 'list', 'proposals', 'propose', 'resolve', 'view']);
    const facts = fileURLToPath(new URL('../../../side/resourcify-facts', import.meta.url));
    writeFileSync(join(bare, 'resourcify.json'), JSON.stringify({ ...newManifest({ at: '2026-01-01T00:00:00Z' }), plugins: [facts] }));
    expect([...declaredPlugins(bare)]).toEqual(['facts']);
  });

  it('清单中的 plugins 形状不对时启动失败，不当作没有插件', async () => {
    const { createServer } = await import('../src/index.js');
    writeFileSync(join(bare, 'resourcify.json'), JSON.stringify({ ...newManifest({ at: '2026-01-01T00:00:00Z' }), plugins: 'facts' }));
    await expect(createServer({ root: bare })).rejects.toThrow(/plugins 必须是/);
  });

  it('search-fetch 外壳在入口层插件未声明时启动失败', async () => {
    const { createSearchFetchServer } = await import('../src/index.js');
    writeFileSync(join(bare, 'resourcify.json'), JSON.stringify(newManifest({ at: '2026-01-01T00:00:00Z' })));
    await expect(createSearchFetchServer({ root: bare })).rejects.toThrow(/入口层插件/);
  });
});

describe('挂载范围为空', () => {
  it('--kinds 解析为空列表时启动失败，不当作「全部」', async () => {
    const { createServer } = await import('../src/index.js');
    await expect(createServer({ root, kinds: [] })).rejects.toThrow(/挂载范围为空/);
  });
});

describe('search / fetch 外壳', () => {
  let sf: Client;
  const call = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(((await sf.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0].text) as Record<string, unknown>;

  beforeAll(async () => {
    sf = new Client({ name: 'test-sf', version: '0' });
    await sf.connect(new StdioClientTransport({ command: 'node', args: [BIN, '--registry', root, '--kinds', 'mcp-step', '--shell', 'search-fetch'] }));
  }, 30_000);
  afterAll(async () => {
    await sf?.close();
  });

  it('只暴露 search 与 fetch 两个工具，也不列出资源', async () => {
    expect((await sf.listTools()).tools.map((t) => t.name).sort()).toEqual(['fetch', 'search']);
  });

  it('search 走 find：url 是带版本 id 的引用，可以之后用 resolve 核对', async () => {
    const d = (await call('search', { query: '核对订单号' })) as { results: Array<{ id: string; title: string; url: string }> };
    expect(d.results[0]).toMatchObject({ id: stepIds[0], title: '核对订单号' });
    expect(d.results[0].url).toMatch(new RegExp(`^ref://mcp-step/${stepIds[0]}\\?v=`));
  });

  it('search 的空结果带有类型，不是无类型的空列表', async () => {
    expect(await call('search', { query: '月结规则' })).toMatchObject({ results: [], empty: { result: 'not-covered' } });
  });

  it('fetch 走 get：伴随信息在 metadata 中', async () => {
    const d = await call('fetch', { id: stepIds[0] });
    expect(d).toMatchObject({ id: stepIds[0], title: '核对订单号', metadata: { kind: 'mcp-step', key: '退款/初审/01', companion: { status: 'active' } } });
    expect(d.text).toContain('收款账户');
  });

  it('fetch 区分不存在与不在范围内', async () => {
    // 工具中的错误以 isError 返回，模型读得到带类型的原因。
    const miss = async (id: string) => {
      const r = (await sf.callTool({ name: 'fetch', arguments: { id } })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(r.isError).toBe(true);
      return r.content[0].text;
    };
    expect(await miss(answerId)).toMatch(/out-of-scope/);
    expect(await miss('mst_NOPE')).toMatch(/not-found/);
  });
});
