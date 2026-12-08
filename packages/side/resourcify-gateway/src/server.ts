/**
 * REST 门面，基于 `node:http`，没有外部依赖。
 *
 * 这一层只做三件事：路由、把 `Unreachable` 转换为状态码、鉴权。取数与规则全部在核心包的
 * `openRegistry` 中，因为 CLI、REST、MCP 必须共用同一条读取路径。
 *
 * 不提供关系查询接口：S1 与 S3 已经把前向指针和闭包末端放进每一次返回，单独的关系接口
 * 会引导调用方沿指针逐跳查询，而 S3 正是为避免这一点而设立。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  audit,
  compareKey,
  describeRegistry,
  isIsoDate,
  openContext,
  openRegistry,
  unfiled,
  type Context,
  type Registry,
  type Scope,
} from '@kedge-agentic/resourcify';
import { describeFacts, factAudit, FactConflict, factUses, isNomination, nominationInScope, openFacts } from '@kedge-agentic/resourcify-facts';
import { describeFindability, findabilityAudit, openFindability } from '@kedge-agentic/resourcify-findability';
import { getProposal, listProposals, propose, ProposalRejected, type DraftItem } from '@kedge-agentic/resourcify-proposals';
import { declaredPlugins, PLUGIN_PACKAGES, type PluginName } from './plugins.js';

export interface ServeOptions extends Scope {
  root: string;
  port?: number;
  host?: string;
  /** Bearer token。未指定时不鉴权（本机或内网使用）。隔离不依据它，依据挂载范围（I7）。 */
  token?: string;
  /** 已声明的插件。未指定时按 `root` 下 resourcify.json 的 plugins 读取；只有声明的插件才暴露接口。 */
  plugins?: ReadonlySet<PluginName>;
}

/**
 * 插件未声明时，它的接口按「不存在」处理并带类型返回。核心不替未声明的插件作答，
 * 也不返回无类型的空结果：调用方据此知道要在 resourcify.json 中声明哪个包。
 */
const notDeclared = (res: ServerResponse, name: PluginName): void =>
  json(res, 404, { code: 'PLUGIN_NOT_DECLARED', plugin: PLUGIN_PACKAGES[name], message: `本注册表没有声明 ${PLUGIN_PACKAGES[name]}，该接口不可用。在 resourcify.json 的 plugins 中声明后重试。` });

const json = (res: ServerResponse, code: number, body: unknown): void => {
  const s = JSON.stringify(body, null, 2);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s) });
  res.end(s);
};

/** 读取一次 JSON body。上限 1 MB：候选只有几行 JSON，超出上限的请求视为错误。 */
function body(req: IncomingMessage, res: ServerResponse, fn: (parsed: unknown) => void | Promise<void>): void {
  let buf = '';
  let over = false;
  req.on('data', (c) => {
    buf += c;
    if (buf.length > 1_000_000 && !over) {
      over = true;
      json(res, 413, { code: 'TOO_LARGE', message: 'body 上限为 1 MB' });
      req.destroy();
    }
  });
  req.on('end', () => {
    if (over) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(buf || '{}');
    } catch {
      return json(res, 400, { code: 'BAD_REQUEST', message: 'body 不是合法的 JSON' });
    }
    Promise.resolve(fn(parsed)).catch((e: Error) => json(res, 500, { code: 'INTERNAL', message: e.message }));
  });
}

/** `out-of-scope` 返回 404 而不是 403：403 等于承认该条目存在，只是调用方无权查看。 */
const MISS_CODE = { 'not-found': 404, 'out-of-scope': 404 } as const;

/** 列表按 kind 再按 key 排序。key 只在 kind 内唯一，游标因此是 `<kind>/<key>`（kind 不含 `/`）。 */
const byKindKey = <T extends { kind: string; key: string }>(a: T, b: T): number => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : compareKey(a, b));
const cursorOf = (e: { kind: string; key: string }): string => `${e.kind}/${e.key}`;
function afterCursor(cursor: string): (e: { kind: string; key: string }) => boolean {
  if (!cursor) return () => true;
  const cut = cursor.indexOf('/');
  const c = cut === -1 ? { kind: cursor, key: '' } : { kind: cursor.slice(0, cut), key: cursor.slice(cut + 1) };
  return (e) => byKindKey(e, c) > 0;
}

export async function handle(ctx: Context, reg: Registry, opts: ServeOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  const seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const q = (name: string) => url.searchParams.get(name);
  // 空列表不是「全部」：openRegistry 与这里共用 assertScope 的判断，范围为空时两者都报错。
  const scope: Scope = opts.kinds ? { kinds: opts.kinds } : {};
  const plugins = opts.plugins ?? declaredPlugins(opts.root);
  const has = (name: PluginName): boolean => plugins.has(name);
  const uses = async () => (has('facts') ? factUses(ctx, reg) : undefined);

  if (opts.token && req.headers.authorization !== `Bearer ${opts.token}`) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺少 Authorization: Bearer' });
  if (url.searchParams.has('asOf') && !isIsoDate(q('asOf'))) return json(res, 400, { code: 'BAD_REQUEST', message: 'asOf must be a valid YYYY-MM-DD date.' });

  // 挂载范围本身必须可以查询。调用方据此得知可以查询的内容，而不是通过尝试得知。
  if (seg.length === 0 || (seg.length === 1 && seg[0] === 'kinds')) return json(res, 200, { root: reg.root, mounted: reg.mounted, count: reg.entries.length });

  // I4：条目与伴随信息在同一个返回中。给出 version 时取回那一版的完整记录，与 CLI 的 get --version 相同：
  // 引用钉住的那一版始终取得回来。版本不在该对象的历史中时 404 并带类型 version-not-found，
  // 不退回现行版本：退回等于把旧引用当作未改过。
  if (seg[0] === 'entries' && seg.length === 2) {
    if (url.searchParams.has('version')) {
      const v = q('version');
      if (!v) return json(res, 400, { code: 'BAD_REQUEST', message: 'version must be a version id such as ver_01M1….' });
      const r = await reg.version(seg[1], v);
      return 'result' in r ? json(res, 404, r) : json(res, 200, r);
    }
    const r = reg.get(seg[1]);
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // 一个对象的全部版本，按时间顺序，与 CLI 的 history 相同。每一版都可以用 /entries/<id>?version= 取回。
  if (seg[0] === 'history' && seg.length === 2) {
    const r = await reg.history(seg[1]);
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // 摘要列表。不含正文，正文按 id 取得。
  if (seg[0] === 'entries' && seg.length === 1) {
    const kind = q('kind');
    const prefix = q('keyPrefix') ?? '';
    const limit = Math.min(Number(q('limit') ?? 200), 1000);
    const cursor = q('cursor') ?? '';
    if (!Number.isInteger(limit) || limit < 1) return json(res, 400, { code: 'BAD_REQUEST', message: 'limit must be a positive integer.' });
    const after = afterCursor(cursor);
    const hits = reg.entries.filter((e) => (!kind || e.kind === kind) && e.key.startsWith(prefix) && after(e)).sort(byKindKey);
    const page = hits.slice(0, limit);
    return json(res, 200, {
      entries: page.map((e) => ({ id: e.id, key: e.key, kind: e.kind, title: e.title, fingerprint: e.fingerprint, version: e.version })),
      nextCursor: hits.length > limit ? cursorOf(page[page.length - 1]) : null,
    });
  }
  // key 不是身份，但人工与旧脚本持有的常常是 key。key 只在 kind 内唯一，因此 kind 必填。
  if (seg[0] === 'keys' && seg.length >= 2) {
    const kind = q('kind');
    if (!kind) return json(res, 400, { code: 'BAD_REQUEST', message: '缺少 ?kind=<kind>。key 只在 kind 内唯一。' });
    const r = reg.getByKey(kind, seg.slice(1).join('/'));
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // S4：成串内容由服务方组装，调用方不自行拼接。
  if (seg[0] === 'containers' && seg[2] === 'view') {
    const r = reg.view(seg[1], q('asOf') ?? undefined);
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // 入口层：从任务的用词出发。S5 的两种空结果对应两个状态码；合并为一个时，消费方只能从 body 推测。
  if (seg[0] === 'find') {
    if (!has('findability')) return notDeclared(res, 'findability');
    const purpose = q('q');
    if (!purpose) return json(res, 400, { code: 'BAD_REQUEST', message: '缺少 ?q=<任务原话>' });
    const r = await openFindability(ctx, reg).find(purpose, { log: true });
    if (r.empty?.result === 'not-covered') return json(res, 400, { code: 'NOT_COVERED', ...r.empty });
    return json(res, r.empty ? 404 : 200, r);
  }

  // ---------------------------------------------------------------- 支持性系统的三个接口
  // 一 · 变更订阅。
  if (seg[0] === 'changes') return json(res, 200, { changes: await reg.changes(q('since') ?? undefined) });
  // 二 · 事实库查询。只读；写入事实必须经由候选。
  if (seg[0] === 'kg' && seg[1] === 'facts') {
    if (!has('facts')) return notDeclared(res, 'facts');
    const subject = q('subject');
    const attribute = q('attribute');
    if (subject && attribute) {
      let f: Awaited<ReturnType<ReturnType<typeof openFacts>['currentValue']>>;
      try {
        f = await openFacts(ctx, reg).currentValue(subject, attribute, q('asOf') ?? undefined);
      } catch (e) {
        // 区间冲突需要人工裁定，以明确的类型返回，不当作内部错误。
        if (e instanceof FactConflict) return json(res, 409, { code: 'CONFLICT', message: e.message, facts: e.facts });
        throw e;
      }
      // 查询不到时返回 404 而不是空对象：空对象会被理解为「已经核对过，没有变更」。
      return f ? json(res, 200, f) : json(res, 404, { result: 'not-found', subject, attribute, note: '事实库的覆盖不完整属于正常情况，查询不到不等于事实未发生变更。' });
    }
    return json(res, 200, { facts: await openFacts(ctx, reg).facts({ subject, attribute }) });
  }
  // 自述与未归档清单走同一条读取路径，因此挂载范围同样生效：范围之外的结构不出现在这里。
  // 事实库在插件中：自述与审计在这里合并它那一部分，形状与拆分之前相同。
  if (seg.length === 1 && seg[0] === 'describe') {
    return json(res, 200, {
      ...(await describeRegistry(ctx, scope, await uses())),
      ...(has('facts') ? { facts: await describeFacts(ctx, reg) } : {}),
      ...(has('findability') ? { findability: await describeFindability(ctx, reg) } : {}),
    });
  }
  // 一个资源的描述。该 kind 没有声明 fields 时 404 并带类型：它不是一个被描述的资源，不是不存在。
  if (seg.length === 2 && seg[0] === 'describe') {
    const r = reg.describe(seg[1]);
    return 'result' in r ? json(res, 404, r) : json(res, 200, r);
  }
  // 一个字段下的单元。分页参数不合法时 400，不悄悄换成默认值。
  if (seg.length === 3 && seg[0] === 'describe') {
    const num = (k: string) => (q(k) === null ? undefined : Number(q(k)));
    let r;
    try {
      r = reg.list(seg[1], seg[2], { offset: num('offset'), limit: num('limit') });
    } catch (e) {
      return json(res, 400, { code: 'BAD_REQUEST', message: (e as Error).message });
    }
    return 'result' in r ? json(res, 404, r) : json(res, 200, r);
  }
  if (seg.length === 1 && seg[0] === 'audit') {
    return json(res, 200, {
      ...(await audit(ctx, scope, await uses())),
      ...(has('facts') ? { facts: await factAudit(ctx, reg) } : {}),
      ...(has('findability') ? { findability: await findabilityAudit(ctx, reg) } : {}),
    });
  }
  if (seg.length === 1 && seg[0] === 'inbox') {
    const list = await unfiled(ctx, scope, await uses());
    return json(res, 200, { count: list.length, items: list.map((u) => ({ id: u.entry.id, key: u.entry.key, waiting: u.waiting })) });
  }

  /**
   * 变更提案。调用方不直接写入：每一项取自闭表，接受之前对照当前状态重新比对基线，
   * 只有机械的那几种不经人工。`by` 固定为 agent，不是请求字段：自动与否取决于产出方，
   * 让调用方自称人工等于把绕过裁定的开关交出去。
   */
  if (seg[0] === 'proposals') {
    if (!has('proposals')) return notDeclared(res, 'proposals');
    if (req.method === 'GET') {
      if (seg.length === 2) {
        const one = await getProposal(ctx, seg[1], scope);
        return one ? json(res, 200, one) : json(res, 404, { code: 'NOT_FOUND', message: '该提案不在未决列表中，已处理完毕的提案归档在 _decisions/ 下。' });
      }
      return json(res, 200, { proposals: await listProposals(ctx, scope) });
    }
    if (req.method === 'POST' && seg.length === 1) {
      return body(req, res, async (parsed) => {
        const raw = parsed && typeof parsed === 'object' ? (parsed as { items?: unknown; prompt?: unknown }) : {};
        const items = Array.isArray(raw.items) ? raw.items : [];
        if (!items.length || !items.every((i) => !!i && typeof i === 'object' && typeof (i as { mode?: unknown }).mode === 'string')) {
          return json(res, 400, { code: 'BAD_REQUEST', message: '每一项都需要闭表中的一个 mode 与一个 payload。' });
        }
        let r: Awaited<ReturnType<typeof propose>>;
        try {
          r = await propose(ctx, { by: 'agent', scope, ...(typeof raw.prompt === 'string' ? { prompt: raw.prompt } : {}), items: items as DraftItem[] });
        } catch (e) {
          // 整份拒绝是请求的问题，不是服务的问题。范围外按 404 处理，与读取一致。
          if (e instanceof ProposalRejected) return json(res, e.code === 'out-of-scope' ? 404 : 400, { code: 'REJECTED', reason: e.code, message: e.message });
          throw e;
        }
        json(res, 202, { id: r.proposal.id, applied: r.applied, open: r.open, outcomes: r.outcomes });
      });
    }
    return json(res, 405, { code: 'METHOD_NOT_ALLOWED' });
  }

  // 三 · 候选入口。这是分析器唯一可以写入的位置，只产生候选，不产生裁定。
  if (seg[0] === 'nominations') {
    if (!has('facts')) return notDeclared(res, 'facts');
    if (req.method === 'GET') return json(res, 200, { nominations: await openFacts(ctx, reg).nominations() });
    if (req.method === 'POST') {
      return body(req, res, async (parsed) => {
        const raw = parsed && typeof parsed === 'object' ? (parsed as { nominations?: unknown }).nominations : undefined;
        if (!Array.isArray(raw) || !raw.length) return json(res, 400, { code: 'BAD_REQUEST', message: 'Expected a nonempty nominations array.' });
        const items = raw.map((item: unknown) => (item && typeof item === 'object' ? { provenance: 'model:per-item', ...item } : item));
        if (!items.every(isNomination)) return json(res, 400, { code: 'BAD_REQUEST', message: 'Invalid nomination type, fields, dates, evidence, or provenance.' });
        if (!items.every((item) => nominationInScope(item, reg.evidenceIds))) return json(res, 404, { code: 'NOT_FOUND', message: 'Nomination evidence or target is unavailable in this scope.' });
        json(res, 202, { ...(await openFacts(ctx, reg).nominate(items)), note: '候选已进入审核队列，尚未形成裁定或外部更新确认。' });
      });
    }
    return json(res, 405, { code: 'METHOD_NOT_ALLOWED' });
  }

  // 批量读取引用的现状：文档保存或显示时，一次核对其中全部引用。
  if (seg[0] === 'resolve' && req.method === 'POST') {
    return body(req, res, (parsed) => {
      const { refs, asOf } = parsed as { refs?: unknown; asOf?: unknown };
      if (!Array.isArray(refs) || !refs.every((x) => typeof x === 'string') || (asOf !== undefined && typeof asOf !== 'string')) {
        return json(res, 400, { code: 'BAD_REQUEST', message: 'Expected { "refs": string[], "asOf"?: string }.' });
      }
      if (asOf !== undefined && !isIsoDate(asOf)) return json(res, 400, { code: 'BAD_REQUEST', message: 'asOf must be a valid YYYY-MM-DD date.' });
      try {
        json(res, 200, { results: reg.resolve(refs, asOf) });
      } catch (e) {
        json(res, 400, { code: 'BAD_REF', message: (e as Error).message });
      }
    });
  }

  // 索引：`explore` 实际使用的读取方式，与 ls、grep、cut 的用法相同，只是经由 HTTP。
  if (seg[0] === 'index') {
    const kind = seg[1];
    if (!kind) return json(res, 200, Object.fromEntries(await Promise.all(Object.keys(reg.mounted).map(async (k) => [k, await reg.indexFiles(k)]))));
    const files = await reg.indexFiles(kind);
    if (files === null) return json(res, 404, { result: 'out-of-scope', kind });
    if (seg.length === 2) return json(res, 200, { kind, files });
    const text = await reg.indexFile(kind, seg.slice(2).join('/'));
    if (text === null) return json(res, 404, { result: 'not-found', path: seg.slice(2).join('/') });
    res.writeHead(200, { 'content-type': 'text/tab-separated-values; charset=utf-8' });
    return void res.end(text);
  }

  json(res, 404, { code: 'NO_ROUTE', message: url.pathname });
}

/**
 * 启动服务。每个请求重新打开一次注册表，不缓存，因此 `commit` 之后无需重启。
 * ponytail: 读取成本不可接受时按 mtime 缓存。先测量，再决定是否缓存。
 */
export function serve(opts: ServeOptions): Server {
  const server = createServer((req, res) => {
    openContext(opts.root)
      .then(async (ctx) => handle(ctx, await openRegistry(ctx, { kinds: opts.kinds }), opts, req, res))
      .catch((e: Error) => json(res, 500, { code: 'INTERNAL', message: e.message }));
  });
  // 请求在 HTTP 解析层就被拒绝时（如 URL 中有未编码的字符），也返回带类型的正文，不返回空的 400。
  server.on('clientError', (e: NodeJS.ErrnoException, socket) => {
    if (!socket.writable) return socket.destroy();
    const s = JSON.stringify({ code: 'BAD_REQUEST', message: `请求无法解析（${e.code ?? e.message}）。查询参数中的非 ASCII 字符须先做 URL 编码。` });
    socket.end(`HTTP/1.1 400 Bad Request\r\ncontent-type: application/json; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(s)}\r\nconnection: close\r\n\r\n${s}`);
  });
  // 绑定失败必须显式报告。不处理时 EADDRINUSE 是一个未捕获异常，而调用方常常重定向了输出，
  // 表现为服务已启动，消费方访问到的却是占用该端口的另一个实例。
  server.on('error', (e: NodeJS.ErrnoException) => {
    const where = `${opts.host ?? '127.0.0.1'}:${opts.port ?? 8787}`;
    console.error(
      e.code === 'EADDRINUSE'
        ? `resourcify serve: ${where} 已被占用，请更换端口。\n  继续运行时，消费方会访问到占用该端口的实例，读取的是另一份注册表。`
        : `resourcify serve: ${e.message}`,
    );
    process.exit(1);
  });
  return server.listen(opts.port ?? 8787, opts.host ?? '127.0.0.1');
}
