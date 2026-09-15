/**
 * 拿**真的 MCP 客户端**连一次。
 *
 * 不是「服务起来了」,是「协议面真的对得上」:`resources/list` 列不列得出索引、
 * `resource://` 解不解得开、tool 的返回形状对不对。这三件事里任何一件错了,
 * 服务端自己都不会报 —— 客户端拿到的是空列表或者一条 McpError,看起来像配置没配对。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FsStore, Kinds, type Entry } from '@kedge-agentic/resourcify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BIN = fileURLToPath(new URL('../dist/bin.js', import.meta.url));
const KINDS = {
  'mcp-step': {
    prefix: 'mst',
    position: { segments: ['流程', '阶段', '步'] },
    fingerprint: { fields: ['data.text'] },
  },
  /** 挂载范围之外的那一种 —— I7 要能把它和「不存在」分开。 */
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
  const K = new Kinds(KINDS);
  const store = new FsStore(root);

  // 标题与正文**故意不同**:索引第三列是 title,而「正文不在索引里」说的是 `data.text`。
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
  await store.kg.write({ entities: [], facts: [{ id: 'fact_private', subject: 'private-role', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' }] });

  client = new Client({ name: 'test', version: '0' });
  // **只挂 mcp-step。** 答案那一种在同一份注册表里,但不在这个实例的范围内。
  await client.connect(
    new StdioClientTransport({ command: 'node', args: [BIN, '--registry', root, '--kinds', 'mcp-step'] }),
  );
}, 30_000);

afterAll(async () => {
  await client?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('发现靠索引,不靠 list', () => {
  it('rejects direct index reads and facts backed by unmounted evidence', async () => {
    await expect(client.readResource({ uri: 'index://mcp-answer/退款/q1.tsv' })).rejects.toThrow();
    const result = await client.callTool({ name: 'current-value', arguments: { subject: 'private-role', attribute: 'holder' } });
    expect(JSON.stringify(result)).not.toContain('SECRET');
    expect(JSON.stringify(result)).toContain('not-found');
  });
  it('resources/list 列的是索引文件,不是十万条条目', async () => {
    const r = await client.listResources();
    expect(r.resources.map((x) => x.uri)).toEqual(['index://mcp-step/退款/初审.tsv']);
    // 范围外那一种的索引**不出现** —— 隔离做在类型上,不做在过滤上。
    expect(r.resources.some((x) => x.uri.includes('mcp-answer'))).toBe(false);
  });

  it('index:// 读出来就是 explore 那套 TSV:第一列 id、第二列 key、正文不在里面', async () => {
    const r = await client.readResource({ uri: 'index://mcp-step/退款/初审.tsv' });
    const lines = (r.contents[0].text as string).trim().split('\n');
    expect(lines[0].split('\t').slice(0, 2)).toEqual(['id', 'key']);
    expect(lines[1].split('\t')[0]).toMatch(/^mst_/);
    expect(r.contents[0].text).toContain('核对订单号'); // 标题在(第三列)
    expect(r.contents[0].text).not.toContain('收款账户'); // **正文不在** —— 一条几 KB 就 grep 不动了
  });

  it('索引路径关死 —— _staging 与裁定记录不许被读出去', async () => {
    await expect(client.readResource({ uri: 'index://mcp-step/../../kinds.json' })).rejects.toThrow();
  });
});

describe('resource:// 解引用', () => {
  it('返回 entry + companion,**伴随信息在同一个返回里**', async () => {
    const r = await client.readResource({ uri: `resource://mcp-step/${stepIds[0]}` });
    const d = JSON.parse(r.contents[0].text as string) as { entry: Entry; companion: { status: string } };
    expect(d.entry.key).toBe('退款/初审/01');
    expect((d.entry.data as { text: string }).text).toContain('收款账户'); // 正文按 id 取得到
    expect(d.companion.status).toBe('active');
  });

  it('**范围外的 id 与不存在的 id 分得开**（I7）', async () => {
    // 两句不同的话:「这条不存在」让人去补内容,「不在你这个范围里」让人去找对的实例。
    await expect(client.readResource({ uri: `resource://mcp-answer/${answerId}` })).rejects.toThrow(/out-of-scope/);
    await expect(client.readResource({ uri: 'resource://mcp-step/mst_NOPE' })).rejects.toThrow(/not-found/);
  });
});

describe('两个 tool', () => {
  it('find · view · current-value —— **没有 relations**', async () => {
    // 不加 relations:S1/S3 已经把前向指针与闭包末端放进每一次返回,
    // 一个裸的 relations 接口只会招人自己去跟指针。
    const t = await client.listTools();
    expect(t.tools.map((x) => x.name).sort()).toEqual(['current-value', 'find', 'view']);
  });

  it('current-value 查不到时**明说查不到** —— 覆盖不全是常态', async () => {
    const r = await client.callTool({ name: 'current-value', arguments: { subject: '谁', attribute: 'role-holder' } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { result: string; note: string };
    expect(d.result).toBe('not-found');
    // 「没有 advisory 不等于事实没变」—— agent 要在产出里标明这是材料在某日的表述。
    expect(d.note).toContain('不等于事实没变');
  });

  it('find 的空答案有形态(S5)', async () => {
    const r = await client.callTool({ name: 'find', arguments: { purpose: '月结规则' } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { empty: { result: string } };
    expect(d.empty.result).toBe('not-covered');
  });

  it('view 拼好有效子项序列(S4)', async () => {
    const r = await client.callTool({ name: 'view', arguments: { containerId: stepIds[0] } });
    const d = JSON.parse((r.content as Array<{ text: string }>)[0].text) as { container: { entry: Entry } };
    expect(d.container.entry.key).toBe('退款/初审/01');
  });
});
