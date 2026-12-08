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
 * ## tool
 *
 * 核心工具始终注册：`view`、`history`、`resolve`、`describe`、`list`、`inbox`、`audit`。
 * `view` 无法用 resource 表达，它需要 `asOf`。`describe` 与 `inbox` 回答「这里面有什么」与「哪些材料还没处理」，
 * 客户端连上一份陌生的注册表时第一件事应当是问它，而不是从检索结果里猜。
 * `describe` 给出 id 时描述一个资源有哪些字段；`list` 列出某个字段下的单元，只含身份，正文经资源模板取得。
 * 不增加 `relations`：前向指针与闭包末端已经随每一次返回给出，单独的关系接口会引导调用方沿指针逐跳查询。
 *
 * 插件工具只在注册表清单 `resourcify.json` 的 `plugins` 声明了对应插件时注册（见 `plugins.ts`）：
 *
 * | 插件 | 工具 | 另外合并的部分 |
 * |---|---|---|
 * | `@kedge-agentic/resourcify-findability` | `find`（输入是一句任务原话） | `describe`、`audit` 中的 `findability` |
 * | `@kedge-agentic/resourcify-facts` | `current-value`（查询本地事实库） | `describe`、`audit` 中的 `facts`；`describe`、`inbox`、`audit` 把事实证据算作已被引用 |
 * | `@kedge-agentic/resourcify-proposals` | `proposals`、`propose`（变更的唯一入口） | 无 |
 *
 * ## 写入
 *
 * 客户端不直接写入。它提交提案，提案的每一项都取自闭表，接受之前对照当前状态重新比对基线，
 * 只有机械的那几种（新增、修订、条件满足的事实）不经人工。**`by` 固定为 agent，不是参数**：
 * 自动与否取决于产出方，让调用方自称人工等于把绕过裁定的开关交出去。
 *
 * 取数与范围判断全部在核心包的 `openRegistry` 中完成。本层只做协议转换，除了清单中的插件声明，不读取文件系统。
 */
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  audit,
  describeRegistry,
  isIsoDate,
  openContext,
  openRegistry,
  unfiled,
  type Scope,
} from '@kedge-agentic/resourcify';
import { describeFacts, factAudit, factUses, openFacts } from '@kedge-agentic/resourcify-facts';
import { describeFindability, findabilityAudit, openFindability } from '@kedge-agentic/resourcify-findability';
import { getProposal, listProposals, propose, type DraftItem } from '@kedge-agentic/resourcify-proposals';
import { declaredPlugins } from './plugins.js';

export { createSearchFetchServer } from './search-fetch.js';
export { declaredPlugins, PLUGIN_PACKAGES, type PluginName } from './plugins.js';

export interface McpOptions extends Scope {
  root: string;
}

export async function createServer(opts: McpOptions): Promise<McpServer> {
  const server = new McpServer({ name: 'resourcify', version: '0.1.0' });
  // 每次调用重新打开注册表。`commit` 之后不需要重启，下一次调用读取到的即是新内容。
  const open = () => openRegistry(opts.root, { kinds: opts.kinds });
  const openCtx = () => openContext(opts.root);
  // 事实库在插件中。范围判断仍由 openRegistry 完成，事实视图只用它的结果。
  const withFacts = async () => {
    const ctx = await openCtx();
    const reg = await openRegistry(ctx, { kinds: opts.kinds });
    return { ctx, reg, facts: openFacts(ctx, reg) };
  };
  // 空列表不是「全部」：openRegistry 与提案共用 assertScope，范围为空时启动即报错。
  const scope: Scope = opts.kinds ? { kinds: opts.kinds } : {};
  const mounted = Object.keys((await open()).mounted);
  const plugins = declaredPlugins(opts.root);
  // 插件没有声明时，它那一部分不出现，核心部分照常返回。
  const uses = async (ctx: Awaited<ReturnType<typeof openCtx>>, reg: Awaited<ReturnType<typeof open>>) => (plugins.has('facts') ? await factUses(ctx, reg) : {});
  const extras = async (ctx: Awaited<ReturnType<typeof openCtx>>, reg: Awaited<ReturnType<typeof open>>, what: 'describe' | 'audit') => ({
    ...(plugins.has('facts') ? { facts: what === 'describe' ? await describeFacts(ctx, reg) : await factAudit(ctx, reg) } : {}),
    ...(plugins.has('findability') ? { findability: what === 'describe' ? await describeFindability(ctx, reg) : await findabilityAudit(ctx, reg) } : {}),
  });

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
        `containers lists the enclosing resources, nearest first; read one of them to move up. ` +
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
  const asOf = z.string().refine(isIsoDate, 'Expected a valid YYYY-MM-DD date').optional().describe('YYYY-MM-DD, effective date only. Omit it to read without regard to dates: a registered successor applies at once and validity is only reported.');

  if (plugins.has('findability')) server.registerTool(
    'find',
    {
      title: '依据任务原话查找资源',
      description:
        'Find candidate resource IDs by scenario, aliases, and index fields. Distinguish not-covered from not-found. Do not invent missing evidence. A resource match does not satisfy external requirements declared by the scenario.',
      inputSchema: { purpose: z.string().describe('使用者的任务原话，一句话') },
    },
    async ({ purpose }) => {
      const { ctx, reg } = await withFacts();
      return text(await openFindability(ctx, reg).find(purpose, { log: true }));
    },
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

  server.registerTool(
    'history',
    {
      title: '版本历史与取回',
      description:
        'Without version: every version of one resource, oldest first (version id, time, scope added/content/metadata). With version: the full record of that version, as it was when cited. Versions are immutable; a cited version can always be read back. version-not-found means the id is not a version of this resource.',
      inputSchema: { id: z.string().describe('资源 id'), version: z.string().optional().describe('版本 id（ver_ 开头）') },
    },
    async ({ id, version }) => {
      const reg = await open();
      return text(version ? await reg.version(id, version) : await reg.history(id));
    },
  );

  /** 文档保存或显示前，一次核对其中全部引用的现状。 */
  server.registerTool(
    'resolve',
    {
      title: '引用的现状',
      description:
        'Check the references cited in a document in one call. Each ref is ref://<kind>/<id>?v=<version id> or a bare id (an older ref may carry a fingerprint in v). Every result has one state: current, superseded (follow supersededBy; if successors or cycle is given instead, report it and do not choose one), retired (no replacement), not-found, or out-of-scope. pendingSuccessor (only with asOf) on a current entry names a successor that is not yet effective on that date; pendingRetirement (only with asOf) gives the date a withdrawal with no successor takes effect. conflict means the entry contradicts another one: report both sides, do not choose one. version is the current version id. changed means the current record differs from the cited version: content (the text differs) or metadata (title, sources or provenance differ, the text does not); without changed the record matches the cited version even if version is a newer id; the cited version can still be read with the history tool. versionNotFound means the cited version is not in the history of this resource: report it, do not treat the ref as unchanged. inherited.via means the entry was not replaced one-to-one: its container was replaced as a whole. advisory reports a change outside the material (for example a person it names has changed): the entry is still current, but tell the author. Malformed refs fail the whole call.',
      inputSchema: { refs: z.array(z.string()).min(1).max(200).describe('引用，ref://<kind>/<id>?v=<版本 id> 或单独的 id'), asOf },
    },
    async ({ refs, asOf: at }) => text((await open()).resolve(refs, at)),
  );

  /** §10.5：需要现行值时查询此处，不修改原条目。材料中的陈述作为带日期的陈述读取。 */
  if (plugins.has('facts')) server.registerTool(
    'current-value',
    {
      title: '事实的现行值',
      description:
        'Query the local fact store. Without asOf the answer does not depend on today: the latest registered value applies, and its from date is reported. With asOf it gives the value effective on that date. This tool does not call external providers. Use it only when the scenario assigns authority to this store. Verify entity, dates, and evidence versions; absence of an advisory does not waive verification. Missing facts leave the dependent conclusion unresolved.',
      inputSchema: { subject: z.string().describe('主体，如「跨境订单财务复核人」'), attribute: z.string().describe('属性，如 role-holder'), asOf },
    },
    async ({ subject, attribute, asOf: at }) => {
      const f = await (await withFacts()).facts.currentValue(subject, attribute, at);
      return text(f ? { value: f.value, from: f.from, to: f.to, evidence: f.evidence, provenance: f.provenance } : { result: 'not-found', subject, attribute, note: '事实库的覆盖不完整属于正常情况，查询不到不等于事实未发生变更。' });
    },
  );

  server.registerTool(
    'describe',
    {
      title: '注册表自述与资源描述',
      description:
        'Without id: what this registry contains: storage and fingerprint version, every kind with its key segments, fingerprint rule, declared fields and entry count, relation counts, the content queue depth and unfiled material; the fact store (facts) and the entry layer with the coverage declaration (findability) only when the registry declares those plugins. Ask this first on an unfamiliar registry. '
        + 'With id: the description of one resource (for example a textbook): each field it offers, with its description, unit kind, granularity, format, locator scheme and unit count. Units of a field are entries of the unit kind whose key starts with the resource key. A field whose unit kind is outside the mounted scope is marked out-of-scope instead of counted. A kind without declared fields returns not-described. Respects the mounted scope.',
      inputSchema: { id: z.string().optional().describe('资源的 id；省略时返回注册表自述') },
    },
    async ({ id }) => {
      if (id) return text((await open()).describe(id));
      const ctx = await openCtx();
      const reg = await openRegistry(ctx, scope);
      return text({ ...(await describeRegistry(ctx, scope, await uses(ctx, reg))), ...(await extras(ctx, reg, 'describe')) });
    },
  );

  server.registerTool(
    'list',
    {
      title: '列出字段下的单元',
      description:
        'Units of one field of a resource, sorted by key: id, key and title only, no body. Read field names from describe with id first; fetch a unit with resource://{kind}/{id}. '
        + 'total equals the count in the description. An unknown field returns no-such-field with the declared field names; a field whose unit kind is outside the mounted scope returns out-of-scope. Respects the mounted scope.',
      inputSchema: {
        id: z.string().describe('资源的 id'),
        field: z.string().describe('字段名，取自 describe 的 fields'),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional().describe('默认 50'),
      },
    },
    async ({ id, field, offset, limit }) => text((await open()).list(id, field, { offset, limit })),
  );

  server.registerTool(
    'inbox',
    {
      title: '未归档材料',
      description:
        'Material registered as an original that has produced no derived entries yet. It means "zero derived output" and is not a completeness check: partial extraction and wrong-but-complete extraction do not appear here.',
      inputSchema: {},
    },
    async () => {
      const ctx = await openCtx();
      const list = await unfiled(ctx, scope, await uses(ctx, await openRegistry(ctx, scope)));
      return text({ count: list.length, items: list.map((u) => ({ id: u.entry.id, key: u.entry.key, waiting: u.waiting })) });
    },
  );

  server.registerTool(
    'audit',
    {
      title: '定期审计',
      description:
        'What has piled up that needs a decision: unfiled material clustered by shape, positions where key segments cannot tell editions apart, and kinds that exercise none of the framework mechanisms; recurring misses and coverage gaps (findability) and facts past their validity but still marked current (facts) only when the registry declares those plugins. A cluster seen only once is held rather than reported. Read-only.',
      inputSchema: {},
    },
    async () => {
      const ctx = await openCtx();
      const reg = await openRegistry(ctx, scope);
      return text({ ...(await audit(ctx, scope, await uses(ctx, reg))), ...(await extras(ctx, reg, 'audit')) });
    },
  );

  if (plugins.has('proposals')) server.registerTool(
    'proposals',
    {
      title: '未决提案',
      description: 'Open proposals: changes that could not be decided mechanically and are waiting for a person. Pass an id to read one in full.',
      inputSchema: { id: z.string().optional().describe('提案 id，形如 prop_01M2…；省略则列出全部未决提案') },
    },
    async ({ id }) => {
      const c = await openCtx();
      if (!id) return text(await listProposals(c, scope));
      const one = await getProposal(c, id, scope);
      if (!one) throw new McpError(ErrorCode.InvalidParams, `提案 ${id} 不在未决列表中，已处理完毕的提案归档在 _decisions/ 下。`);
      return text(one);
    },
  );

  if (plugins.has('proposals')) server.registerTool(
    'propose',
    {
      title: '提交变更提案',
      description:
        'Submit a change proposal. Every item needs a `mode` from the closed set (add, revise, supersede, correct, retire, conflict, advise, assert-fact, link-entity, alias, axis, entrypoint, declare-kind, migrate-kind, out-of-coverage) and a `payload`. Record `base` so a stale item is refused instead of overwriting an edit made in between. Mechanical items apply at once; anything needing judgement waits for a person. Stop and report material that fits no mode rather than forcing it into the nearest one.',
      inputSchema: {
        items: z.array(z.record(z.string(), z.unknown())).min(1).describe('形如 { mode, payload, why?, dependsOn?, base? } 的项。dependsOn 是本提案内从 1 起的序号'),
        prompt: z.string().optional().describe('使用者的任务原话，留档供复核'),
      },
    },
    async ({ items, prompt }) => {
      if (!items.every((i) => typeof i.mode === 'string')) throw new McpError(ErrorCode.InvalidParams, '每一项都需要闭表中的一个 mode 与一个 payload。');
      // `by` 固定为 agent：自动与否取决于产出方，因此它永远不是参数。
      const r = await propose(await openCtx(), { by: 'agent', scope, ...(prompt ? { prompt } : {}), items: items as unknown as DraftItem[] });
      return text({ id: r.proposal.id, applied: r.applied, open: r.open, outcomes: r.outcomes });
    },
  );

  return server;
}
