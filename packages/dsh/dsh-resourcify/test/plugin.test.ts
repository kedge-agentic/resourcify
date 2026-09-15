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
import { FsStore, Kinds, type Entry } from '@kedge-agentic/resourcify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apply, Config, PROMPT_TEXT, TOOL_NAMES } from '../src/index.js';

const KINDS = {
  'web-step': { prefix: 'wst', position: { segments: ['流程', '步'] }, fingerprint: { fields: ['data.text'] } },
  /** 范围外的那一种 —— I7 的测点。 */
  'web-answer': { prefix: 'wan', position: { segments: ['流程', '题'] }, fingerprint: { fields: ['data.text'] } },
};

let root = '';
let stepId = '';
let answerId = '';
const tools: ToolDefinition[] = [];
const sections: Array<{ name: string; text: string | ((c: { scope?: unknown }) => string) }> = [];
const providers: SkillProvider[] = [];

/** 只桩三个注册面;其余 Cordis 行为不在这份测试的范围里。 */
const ctx = {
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
} as unknown as Context;

const call = (name: (typeof TOOL_NAMES)[number], args: unknown) => tools.find((t) => t.name === name)!.execute(args, {} as ToolRunContext);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'dsh-resourcify-'));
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
  await store.kg.write({
    entities: [],
    facts: [
      { id: 'fact_public', subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, evidence: stepId, provenance: 'human', status: 'active' },
      { id: 'fact_private', subject: 'private', attribute: 'holder', value: 'SECRET', from: '2020-01-01', to: null, evidence: answerId, provenance: 'human', status: 'active' },
    ],
  });
  // **只挂 web-step。** 答案那一种在同一份注册表里,但不在这个组合的范围内。
  apply(ctx, Config({ registry: root, kinds: ['web-step'] }));
});

afterAll(() => root && rmSync(root, { recursive: true, force: true }));

describe('注册面', () => {
  it('五个工具,名字固定', () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(JSON.stringify(tools.find((t) => t.name === 'resourcify_find')!.parameters)).toContain('"purpose"');
  });

  it('Config 给默认值;registry 缺失时 apply 当场抛', () => {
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

describe('工具', () => {
  it('find:索引命中;声明不覆盖 → not-covered', async () => {
    expect(await call('resourcify_find', { purpose: '核对订单号' })).toMatchObject({ via: 'index', candidates: [{ id: stepId }] });
    expect(await call('resourcify_find', { purpose: '月结规则' })).toMatchObject({ empty: { result: 'not-covered' } });
  });

  it('get:条目与伴随信息;范围外与不存在分得开(I7)', async () => {
    expect(await call('resourcify_get', { id: stepId })).toMatchObject({ entry: { key: '退款/01' }, companion: { status: 'active' } });
    expect(await call('resourcify_get', { id: answerId })).toMatchObject({ result: 'out-of-scope', kind: 'web-answer' });
    expect(await call('resourcify_get', { id: 'wst_NOPE' })).toMatchObject({ result: 'not-found' });
  });

  it('view:asOf 要合法;容器没有子项时 items 为空', async () => {
    expect(await call('resourcify_view', { containerId: stepId, asOf: '2026-09-15' })).toMatchObject({ asOf: '2026-09-15', items: [] });
    await expect(call('resourcify_view', { containerId: stepId, asOf: '2026-02-30' })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it('current-value:证据在范围内的才可见;查不到明说', async () => {
    expect(await call('resourcify_current_value', { subject: '复核人', attribute: 'role-holder', asOf: '2026-09-15' })).toMatchObject({ value: '王芳', evidence: stepId });
    expect(await call('resourcify_current_value', { subject: 'private', attribute: 'holder' })).toMatchObject({ result: 'not-found' });
  });

  it('nominate:只进队列;没依据的不收;证据在范围外的不收', async () => {
    const ok = { n: { type: 'advisory', id: stepId, text: 'check' }, basis: 'review', evidence: stepId };
    expect(await call('resourcify_nominate', { nominations: [ok] })).toMatchObject({ accepted: 1, queued: 1 });
    await expect(call('resourcify_nominate', { nominations: [{ n: ok.n, evidence: stepId }] })).rejects.toThrow(/basis/);
    await expect(call('resourcify_nominate', { nominations: [{ ...ok, evidence: answerId }] })).rejects.toThrow(/mount scope/);
    // 而且它没有碰 KG。
    expect(await call('resourcify_current_value', { subject: 'x', attribute: 'y' })).toMatchObject({ result: 'not-found' });
  });
});

describe('skills', () => {
  it('七个 skill 来自 @kedge-agentic/resourcify-skills,正文不含 frontmatter', async () => {
    const list = await providers[0].list({});
    const names = (Array.isArray(list) ? list : list.candidates).map((c) => c.name).sort();
    expect(names).toEqual(['add-kind', 'curate-entry', 'explore', 'import-doc', 'ingest', 'model-scenarios', 'reconcile']);
    const first = (Array.isArray(list) ? list : list.candidates)[0];
    const def = await providers[0].get(first, {});
    expect(def?.content.startsWith('---')).toBe(false);
    expect(def?.content).toContain('resourcify');
  });
});
