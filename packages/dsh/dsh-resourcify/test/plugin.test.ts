/**
 * The bundle against a stub Cordis context: what it registers, and what each tool returns over a
 * real (temporary) registry. Tool schemas go through dsh's real `defineTool`, so a malformed
 * parameter spec fails here, not on the user's machine. Cordis wiring itself is covered by the
 * manual smoke in README (`dsh plugin --profile web add link:...`).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { SkillProvider } from '@deepseek-ai/dsh-skill';
import { FsStore, Kinds, newManifest, type Entry } from '@kedge-agentic/resourcify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apply, Config, PROMPT_TEXT, promptText, TOOL_NAMES } from '../src/index.js';
import { kgDoc } from '@kedge-agentic/resourcify-facts';

const KINDS = {
  'web-step': { prefix: 'wst', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
  /** 范围外的一种资源，用于验证 I7。 */
  'web-answer': { prefix: 'wan', position: { segments: ['流程', '题'] }, fingerprint: { fields: ['data.text'] } },
};

let root = '';
let stepId = '';
let answerId = '';
const tools: ToolDefinition[] = [];
const sections: Array<{ name: string; text: string | ((c: { scope?: unknown }) => string) }> = [];
const providers: SkillProvider[] = [];

const manifest = (plugins?: unknown) => JSON.stringify({ ...newManifest({ at: '2026-01-01T00:00:00Z' }), ...(plugins === undefined ? {} : { plugins }) });
const ALL_PLUGINS = ['@kedge-agentic/resourcify-facts', '@kedge-agentic/resourcify-findability', '@kedge-agentic/resourcify-proposals'];

/** 只模拟三个注册接口；其余 Cordis 行为不在本测试的范围内。 */
const stub = (tools: ToolDefinition[], sections: Array<{ name: string; text: string | ((c: { scope?: unknown }) => string) }>, providers: SkillProvider[]) => ({
  tools: {
    register: (d: ToolDefinition) => {
      tools.push(d);
      return () => {};
    },
    get: (name: string) => tools.find((t) => t.name === name),
  },
  systemPrompt: {
    section: (s: (typeof sections)[number]) => {
      sections.push(s);
      return () => {};
    },
  },
  skills: {
    registerProvider: (f: (control: { signal: AbortSignal; invalidate: () => void }) => SkillProvider) => {
      providers.push(f({ signal: new AbortController().signal, invalidate: () => {} }));
      return () => {};
    },
  },
} as unknown as Context);
const ctx = stub(tools, sections, providers);

const call = (name: (typeof TOOL_NAMES)[number], args: unknown) => tools.find((t) => t.name === name)!.execute(args, {} as ToolRunContext);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'dsh-resourcify-'));
  writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
  writeFileSync(join(root, 'coverage.json'), JSON.stringify({ scenarios: [{ scenario: '月结规则', covered: false }] }));
  // 插件工具只在清单声明了对应插件时注册。这里声明三个。
  writeFileSync(join(root, 'resourcify.json'), manifest(ALL_PLUGINS));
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
  await kgDoc(store).write({
    entities: [],
    facts: [
      { id: 'fact_public', subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, evidence: stepId, provenance: 'human', status: 'active' },
      { id: 'fact_private', subject: 'private', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' },
    ],
  });
  // 只挂载 web-step。答案类资源在同一份注册表中，但不在本组合的范围内。
  apply(ctx, Config({ registry: root, kinds: ['web-step'] }));
});

afterAll(() => root && rmSync(root, { recursive: true, force: true }));

describe('注册接口', () => {
  it('工具名称固定', () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(JSON.stringify(tools.find((t) => t.name === 'resourcify_find')!.parameters)).toContain('"purpose"');
  });

  it('Config 提供默认值；registry 缺失时 apply 立即抛出', () => {
    expect(Config({ registry: root }).skills).toBe(true);
    const saved = process.env.RESOURCIFY_REGISTRY;
    delete process.env.RESOURCIFY_REGISTRY;
    try {
      expect(() => apply(ctx, Config({}))).toThrow(/RESOURCIFY_REGISTRY/);
    } finally {
      if (saved !== undefined) process.env.RESOURCIFY_REGISTRY = saved;
    }
  });

  it('提示词只在工具可见时出现', () => {
    const s = sections.find((x) => x.name === 'tool:resourcify')!;
    const text = s.text as (c: { scope?: unknown }) => string;
    expect(text({})).toBe(PROMPT_TEXT);
    expect(PROMPT_TEXT).toContain('not-covered');
  });
});

describe('插件工具按清单声明注册', () => {
  const run = (plugins?: unknown) => {
    writeFileSync(join(root, 'resourcify.json'), manifest(plugins));
    const t: ToolDefinition[] = [];
    const s: Array<{ name: string; text: string | ((c: { scope?: unknown }) => string) }> = [];
    try {
      apply(stub(t, s, []), Config({ registry: root, kinds: ['web-step'], skills: false }));
    } finally {
      writeFileSync(join(root, 'resourcify.json'), manifest(ALL_PLUGINS));
    }
    return { names: t.map((x) => x.name).sort(), prompt: (s[0].text as (c: { scope?: unknown }) => string)({}), call: (name: string, args: unknown) => t.find((x) => x.name === name)!.execute(args, {} as ToolRunContext) };
  };

  it('没有声明插件时只注册八个核心工具，提示词不提插件工具', async () => {
    const r = run();
    expect(r.names).toEqual(['resourcify_audit', 'resourcify_describe', 'resourcify_get', 'resourcify_history', 'resourcify_inbox', 'resourcify_list', 'resourcify_resolve', 'resourcify_view']);
    expect(r.prompt).toBe(promptText(new Set()));
    expect(r.prompt).not.toMatch(/resourcify_find|resourcify_current_value|resourcify_nominate/);
    const d = (await r.call('resourcify_describe', {})) as Record<string, unknown>;
    expect(d).not.toHaveProperty('facts');
    expect(d).not.toHaveProperty('findability');
    expect(await r.call('resourcify_audit', {})).not.toHaveProperty('facts');
  });

  it('只声明部分插件时只注册这一部分；本包不认识的插件忽略', () => {
    expect(run(['@kedge-agentic/resourcify-findability', '@kedge-agentic/resourcify-gateway']).names).toContain('resourcify_find');
    expect(run(['@kedge-agentic/resourcify-findability']).names).not.toContain('resourcify_current_value');
    expect(run(['@kedge-agentic/resourcify-proposals']).names).toEqual(expect.arrayContaining(['resourcify_proposals', 'resourcify_propose']));
    expect(run(['@kedge-agentic/resourcify-proposals']).names).toHaveLength(10);
  });

  it('清单中的 plugins 形状不对时 apply 立即抛出，不当作没有插件', () => {
    expect(() => run('facts')).toThrow(/plugins 必须是/);
  });
});

describe('工具', () => {
  it('find：索引命中；声明不覆盖时返回 not-covered', async () => {
    expect(await call('resourcify_find', { purpose: '核对订单号' })).toMatchObject({ via: 'index', candidates: [{ id: stepId }] });
    expect(await call('resourcify_find', { purpose: '月结规则' })).toMatchObject({ empty: { result: 'not-covered' } });
  });

  it('get：条目与伴随信息；范围外与不存在可以区分（I7）', async () => {
    expect(await call('resourcify_get', { id: stepId })).toMatchObject({ entry: { key: '退款/01' }, companion: { status: 'active' } });
    expect(await call('resourcify_get', { id: answerId })).toMatchObject({ result: 'out-of-scope', kind: 'web-answer' });
    expect(await call('resourcify_get', { id: 'wst_NOPE' })).toMatchObject({ result: 'not-found' });
  });

  it('resolve：一次核对多条引用，状态互斥', async () => {
    expect(await call('resourcify_resolve', { refs: [stepId, answerId, 'wst_NOPE'] })).toMatchObject([
      { id: stepId, state: 'current' }, { id: answerId, state: 'out-of-scope' }, { id: 'wst_NOPE', state: 'not-found' },
    ]);
  });

  it('view：asOf 必须合法；容器没有子项时 items 为空', async () => {
    expect(await call('resourcify_view', { containerId: stepId, asOf: '2026-09-15' })).toMatchObject({ asOf: '2026-09-15', items: [] });
    await expect(call('resourcify_view', { containerId: stepId, asOf: '2026-02-30' })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it('current-value：只有证据在范围内的事实可见；查询不到时显式返回 not-found', async () => {
    expect(await call('resourcify_current_value', { subject: '复核人', attribute: 'role-holder', asOf: '2026-09-15' })).toMatchObject({ value: '王芳', evidence: stepId });
    expect(await call('resourcify_current_value', { subject: 'private', attribute: 'holder' })).toMatchObject({ result: 'not-found' });
  });

  it('nominate：只进入队列；缺少依据的不接受；证据在范围外的不接受', async () => {
    const ok = { n: { type: 'advisory', id: stepId, text: 'check' }, basis: 'review', evidence: stepId };
    expect(await call('resourcify_nominate', { nominations: [ok] })).toMatchObject({ accepted: 1, queued: 1 });
    await expect(call('resourcify_nominate', { nominations: [{ n: ok.n, evidence: stepId }] })).rejects.toThrow(/basis/);
    await expect(call('resourcify_nominate', { nominations: [{ ...ok, evidence: answerId }] })).rejects.toThrow(/mount scope/);
    // 并且未修改事实库。
    expect(await call('resourcify_current_value', { subject: 'x', attribute: 'y' })).toMatchObject({ result: 'not-found' });
  });
});

describe('skills', () => {
  it('九个 skill 来自 @kedge-agentic/resourcify-skills，正文不含 frontmatter', async () => {
    const list = await providers[0].list({});
    const names = (Array.isArray(list) ? list : list.candidates).map((c) => c.name).sort();
    expect(names).toEqual(['add-kind', 'curate-entry', 'explore', 'import-doc', 'ingest', 'migrate-kind', 'model-scenarios', 'reconcile', 'record-change']);
    const first = (Array.isArray(list) ? list : list.candidates)[0];
    const def = await providers[0].get(first, {});
    expect(def?.content.startsWith('---')).toBe(false);
    expect(def?.content).toContain('resourcify');
  });
});

describe('提案与自述的工具', () => {
  it('自述回答「这里面有什么」，并遵守挂载范围', async () => {
    const d = (await call('resourcify_describe', {})) as { kinds: Array<{ kind: string }>; entries: number };
    // 只挂载了 web-step。同一份注册表中的 web-answer 不得出现在自述里，否则自述会泄露范围之外的结构。
    expect(d.kinds.map((k) => k.kind)).toEqual(['web-step']);
    expect(d.entries).toBe(1);
  });

  it('未归档清单只代表零派生产物', async () => {
    const r = (await call('resourcify_inbox', {})) as { count: number; items: unknown[] };
    expect(r.items).toHaveLength(r.count);
  });

  /**
   * 自动与否取决于产出方。门面把 `by` 固定为 agent，因此调用方无法声称自己是人工，
   * 也就拿不到那个绕过裁定的开关。
   */
  it('Agent 提交的警示不自动接受，留在提案中等人裁定', async () => {
    const before = (await call('resourcify_proposals', {})) as unknown[];
    const r = (await call('resourcify_propose', {
      items: [{ mode: 'advise', payload: { id: 'wst_missing', text: '提及的人已变更' }, why: '测试' }],
      prompt: '某人不再担任该职务',
    })) as { applied: number; open: number; id: string };
    expect(r.applied).toBe(0);
    expect(r.open).toBe(1);
    expect(((await call('resourcify_proposals', {})) as unknown[]).length).toBe(before.length + 1);

    const one = (await call('resourcify_proposals', { id: r.id })) as { items: Array<{ auto: boolean; status: string }> };
    expect(one.items[0].auto).toBe(false);
    expect(one.items[0].status).toBe('pending');
  });

  it('模式不在闭表中时报错，不强行归入最接近的一种', async () => {
    await expect(call('resourcify_propose', { items: [{ payload: {} }] })).rejects.toThrow(/closed set/);
    await expect(call('resourcify_propose', { items: [] })).rejects.toThrow(/closed set/);
  });

  it('查看一份不存在的提案时明确说明它已归档', async () => {
    await expect(call('resourcify_proposals', { id: 'prop_nope' })).rejects.toThrow(/archived/);
  });
});
