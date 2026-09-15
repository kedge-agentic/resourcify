/**
 * `@kedge-agentic/resourcify-mcp`：注册表的 MCP 门面。
 *
 * ## 为什么以 resources 为主，而不是 tools
 *
 * resources 在协议上是只读的，并且由应用控制：将哪一批材料放入上下文由人决定，
 * 不由模型在每一轮自行拉取。资源属于这一类。
 *
 * ## 两层 URI
 *
 * | URI | 内容 | 是否在 `resources/list` 中枚举 |
 * |---|---|---|
 * | `index://<kind>/<路径>.tsv` | 索引文件本身 | 枚举 |
 * | `resource://{kind}/{id}` | 一条资源的完整记录与伴随信息 | 只作为模板，不枚举 |
 *
 * 发现依靠索引，而不是 `list`：条目数量常以十万计，全量列出对任何客户端都不可用。
 *
 * ## 三个 tool
 *
 * `find` 与 `view` 无法用 resource 表达：前者的输入是一句任务原话，后者需要 `asOf`。
 * `current-value` 查询本地事实库。除此之外不增加 tool，尤其不增加 `relations`。
 *
 * 取数与范围判断全部在核心包的 `openRegistry` 中完成。本层只做协议转换，不访问文件系统。
 */
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { isIsoDate, openRegistry, type Scope } from '@kedge-agentic/resourcify';

export interface McpOptions extends Scope {
  root: string;
}

export async function createServer(opts: McpOptions): Promise<McpServer> {
  const server = new McpServer({ name: 'resourcify', version: '0.1.0' });
  // 每次调用重新打开注册表。`commit` 之后不需要重启，下一次调用读取到的即是新内容。
  const open = () => openRegistry(opts.root, { kinds: opts.kinds });
  const mounted = Object.keys((await open()).mounted);

  server.registerResource(
    'index',
    new ResourceTemplate('index://{+path}', {
      list: async () => {
        const reg = await open();
        const lists = await Promise.all(mounted.map(async (k) => ((await reg.indexFiles(k)) ?? []).map((p) => ({ uri: `index://${k}/${p}`, name: `${k}/${p}`, mimeType: 'text/tab-separated-values' }))));
        return { resources: lists.flat() };
      },
    }),
    {
      title: '资源索引',
      description:
        'Read-only TSV indexes organized by key. The first column is the resource ID. Narrow the path before searching, then read resource://{kind}/{id} for content and companion metadata.',
    },
    async (_uri, vars) => {
      const path = decodeURIComponent(String(vars.path));
      const [kind, ...rest] = path.split('/');
      const reg = await open();
      // 索引读取与列表共用同一个挂载范围。合法路径上的越权读取比路径穿越更常见。
      if (!kind || !(kind in reg.mounted)) throw new McpError(ErrorCode.InvalidParams, 'Index is outside the mounted scope.');
      const text = rest.length ? await reg.indexFile(kind, rest.join('/')) : null;
      if (text === null) throw new McpError(ErrorCode.InvalidParams, `索引中不存在 '${path}'`);
      return { contents: [{ uri: `index://${path}`, mimeType: 'text/tab-separated-values', text }] };
    },
  );

  server.registerResource(
    'resource',
    new ResourceTemplate('resource://{kind}/{id}', { list: undefined }),
    {
      title: '资源正文与伴随信息',
      description:
        `Read a discovered resource ID with its companion metadata: validity, supersession, corrections, conflicts, and advisories. ` +
        `Resource retrieval does not complete scenario-required external verification. Mounted kinds: ${mounted.join(', ')}.`,
      mimeType: 'application/json',
    },
    async (uri, vars) => {
      const r = (await open()).get(String(vars.id));
      // I5：区分「该条目不存在」与「该条目不在当前挂载范围内」。
      if ('result' in r) throw new McpError(ErrorCode.InvalidParams, JSON.stringify(r), r);
      if (r.entry.kind !== String(vars.kind)) throw new McpError(ErrorCode.InvalidParams, 'Resource kind does not match the requested URI.');
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(r, null, 2) }] };
    },
  );

  const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
  const asOf = z.string().refine(isIsoDate, 'Expected a valid YYYY-MM-DD date').optional().describe('YYYY-MM-DD; defaults to today');

  server.registerTool(
    'find',
    {
      title: '依据任务原话查找资源',
      description:
        'Find candidate resource IDs by scenario, aliases, and index fields. Distinguish not-covered from not-found. Do not invent missing evidence. A resource match does not satisfy external requirements declared by the scenario.',
      inputSchema: { purpose: z.string().describe('使用者的任务原话，一句话') },
    },
    async ({ purpose }) => text(await (await open()).find(purpose, { log: true })),
  );

  server.registerTool(
    'view',
    {
      title: '容器的现行视图',
      description:
        'Read an ordered container view using current stored content and relationships. Excludes ineffective children and reports removals. asOf filters validity; it does not reconstruct historical content or relationships. Apply scenario-required external checks before drawing business conclusions.',
      inputSchema: { containerId: z.string().describe('容器的 id'), asOf },
    },
    async ({ containerId, asOf: at }) => text((await open()).view(containerId, at)),
  );

  /** §10.5：需要现行值时查询此处，不修改原条目。材料中的陈述作为带日期的陈述读取。 */
  server.registerTool(
    'current-value',
    {
      title: '事实的现行值',
      description:
        'Query the local fact store at a specified date. This tool does not call external providers. Use it only when the scenario assigns authority to this store. Verify entity, dates, and evidence versions; absence of an advisory does not waive verification. Missing facts leave the dependent conclusion unresolved.',
      inputSchema: { subject: z.string().describe('主体，如「跨境订单财务复核人」'), attribute: z.string().describe('属性，如 role-holder'), asOf },
    },
    async ({ subject, attribute, asOf: at }) => {
      const f = await (await open()).currentValue(subject, attribute, at);
      return text(f ? { value: f.value, from: f.from, to: f.to, evidence: f.evidence, provenance: f.provenance } : { result: 'not-found', subject, attribute, note: '事实库的覆盖不完整属于正常情况，查询不到不等于事实未发生变更。' });
    },
  );

  return server;
}
