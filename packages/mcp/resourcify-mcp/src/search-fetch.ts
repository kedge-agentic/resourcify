/**
 * search / fetch 外壳：同一份注册表的另一种投影。
 *
 * 一部分客户端（如 OpenAI deep research 的连接器）只接受恰好两个工具：`search` 返回
 * `{ results: [{ id, title, url }] }`，`fetch` 返回 `{ id, title, text, url, metadata }`。
 * 这一模式只暴露这两个工具，多出任何一个都可能使这类客户端拒绝接入。
 *
 * 它不是第二条读取路径：`search` 是 `find`，`fetch` 是 `get`，挂载范围照常生效。
 * 这类约定没有带类型空结果的位置，因此空结果附加 `empty`，取不到时抛出带类型的错误，
 * 不返回无类型的空列表让模型转而依据自身知识作答。
 *
 * `url` 是 `ref://<kind>/<id>?v=<版本 id>`：引用写下的是哪一版，之后可以用 `resolve` 核对，也可以取回那一版。
 * 历史出现之前写入、尚未再次写入的条目没有版本 id，退回旧写法，写指纹。
 *
 * `search` 由入口层插件 `@kedge-agentic/resourcify-findability` 回答。注册表清单没有声明它时，
 * 本外壳启动即失败，不改用核心能力拼出一个检索：
 *
 * - 从一句任务原话找到资源是入口层的职责。在门面里用标题或索引做子串匹配，等于在插件之外
 *   另立一条判定规则，而且它的命中与入口层的命中不同，消费方无从得知用的是哪一种。
 * - 空结果必须带类型。`not-covered` 与 `not-found` 的区分来自入口层的覆盖声明；没有它，
 *   空结果只能是无类型的，而这正是本外壳要避免的。
 * - 这类客户端只认两个工具，不能少一个，也不能让 `search` 每次调用都报错。启动失败最早暴露问题。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { formatRef, openContext, openRegistry, unitContent, unitForms, type Entry } from '@kedge-agentic/resourcify';
import { openFindability } from '@kedge-agentic/resourcify-findability';
import type { McpOptions } from './index.js';
import { declaredPlugins, PLUGIN_PACKAGES } from './plugins.js';

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
const urlOf = (e: Entry) => formatRef({ kind: e.kind, id: e.id, version: e.version ?? e.fingerprint });

export async function createSearchFetchServer(opts: McpOptions): Promise<McpServer> {
  const server = new McpServer({ name: 'resourcify-search-fetch', version: '0.1.0' });
  const open = () => openRegistry(opts.root, { kinds: opts.kinds });
  // 启动时打开一次：范围不成立（空列表、未声明的 kind）时立即失败，而不是等到第一次调用。
  await open();
  if (!declaredPlugins(opts.root).has('findability')) {
    throw new Error(`--shell search-fetch 需要入口层插件：search 由它回答。先在注册表清单 resourcify.json 的 plugins 中声明它（resourcify init --path <注册表> --plugin ${PLUGIN_PACKAGES.findability}）。`);
  }
  const specs = async () => (await openContext(opts.root)).kinds.toJSON();

  server.registerTool(
    'search',
    {
      title: '查找资源',
      description:
        'Search the registry with the task in your own words. Returns results with id, title and url; pass an id to fetch. '
        + 'An empty result carries empty.result: not-covered means the registry does not cover this need at all, not-found means it may exist but was not reached. Do not answer from your own knowledge in either case.',
      inputSchema: { query: z.string().describe('任务原话，一句话') },
    },
    async ({ query }) => {
      const ctx = await openContext(opts.root);
      const reg = await openRegistry(ctx, { kinds: opts.kinds });
      const r = await openFindability(ctx, reg).find(query, { log: true });
      const byId = new Map(reg.entries.map((e) => [e.id, e]));
      const results = r.candidates.map((c) => byId.get(c.id)).filter((e): e is Entry => !!e).map((e) => ({ id: e.id, title: e.title, url: urlOf(e) }));
      return text(r.empty ? { results, empty: r.empty } : { results });
    },
  );

  server.registerTool(
    'fetch',
    {
      title: '取得资源',
      description:
        'Fetch one resource by id. text is the content when the resource is text, otherwise a JSON rendering of the entry; metadata carries kind, key, fingerprint, version, containers (the enclosing resources, nearest first; fetch one to move up) and the companion information (supersession, corrections, conflicts, validity). '
        + 'When metadata.companion says the resource is superseded or retired, say so and fetch the successor instead of quoting it as current. A file is never inlined: metadata.forms lists every representation with its format and in-site reference, which the host resolves. A form with derived: true was produced by a program or model (a figure description, a transcript); use it to choose, never quote it as source text.',
      inputSchema: { id: z.string().describe('search 结果中的 id') },
    },
    async ({ id }) => {
      const r = (await open()).get(id);
      // I5：「不存在」与「不在当前范围内」是两种结果，前者引导补充内容，后者引导去找正确的实例。
      if ('result' in r) throw new McpError(ErrorCode.InvalidParams, JSON.stringify(r), r);
      const { entry, companion, containers } = r;
      const s = await specs();
      const c = unitContent(entry, s);
      const forms = unitForms(entry, s);
      return text({
        id: entry.id,
        title: entry.title,
        text: c?.isText ? (c.value as string) : JSON.stringify({ title: entry.title, description: entry.description, data: entry.data }, null, 2),
        url: urlOf(entry),
        metadata: {
          kind: entry.kind,
          key: entry.key,
          fingerprint: entry.fingerprint,
          version: entry.version,
          companion,
          containers,
          // 全部形式都列出：正文之外的文件只给站内引用，派生的形式带 derived，不当作原文。
          ...(forms.length ? { forms } : {}),
        },
      });
    },
  );

  return server;
}
