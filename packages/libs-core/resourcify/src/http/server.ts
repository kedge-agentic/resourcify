/**
 * REST 门面 —— **`node:http`,零依赖。**
 *
 * 这一层只做三件事:路由、把 `Unreachable` 翻成状态码、鉴权。**取数与规则全在 `app/query.ts`**,
 * 因为 CLI、REST、MCP 必须走同一条读路径。
 *
 * 不提供 `relations`:S1/S3 已经把前向指针和闭包末端放进每一次返回,一个裸的 relations 接口
 * 只会招人自己去跟指针 —— 那正是 S3 存在的理由。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIsoDate } from '../domain/facts.js';
import { isNomination, nominationInScope } from '../domain/support.js';
import type { Registry, Scope } from '../app/query.js';
import { openRegistry } from '../open.js';

export interface ServeOptions extends Scope {
  root: string;
  port?: number;
  host?: string;
  /** Bearer token。不给就是不鉴权(本机、内网)。**隔离不靠它**,靠挂载范围(I7)。 */
  token?: string;
}

const json = (res: ServerResponse, code: number, body: unknown): void => {
  const s = JSON.stringify(body, null, 2);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s) });
  res.end(s);
};

/** 读一次 JSON body。**上限 1 MB** —— 提名是几行 JSON,收不下的一定是搞错了。 */
function body(req: IncomingMessage, res: ServerResponse, fn: (parsed: unknown) => void | Promise<void>): void {
  let buf = '';
  let over = false;
  req.on('data', (c) => {
    buf += c;
    if (buf.length > 1_000_000 && !over) {
      over = true;
      json(res, 413, { code: 'TOO_LARGE', message: 'body 上限 1 MB' });
      req.destroy();
    }
  });
  req.on('end', () => {
    if (over) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(buf || '{}');
    } catch {
      return json(res, 400, { code: 'BAD_REQUEST', message: 'body 不是合法 JSON' });
    }
    Promise.resolve(fn(parsed)).catch((e: Error) => json(res, 500, { code: 'INTERNAL', message: e.message }));
  });
}

/** `out-of-scope` 是 404 不是 403:403 等于承认这条存在,只是你不能看。 */
const MISS_CODE = { 'not-found': 404, 'out-of-scope': 404 } as const;

const sortByKey = <T extends { key: string }>(xs: T[]): T[] => xs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

export async function handle(reg: Registry, opts: ServeOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  const seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const q = (name: string) => url.searchParams.get(name);

  if (opts.token && req.headers.authorization !== `Bearer ${opts.token}`) return json(res, 401, { code: 'UNAUTHORIZED', message: '缺 Authorization: Bearer' });
  if (url.searchParams.has('asOf') && !isIsoDate(q('asOf'))) return json(res, 400, { code: 'BAD_REQUEST', message: 'asOf must be a valid YYYY-MM-DD date.' });

  // 挂载范围本身要能被问到 —— 调用方据此知道自己能问什么,而不是靠试。
  if (seg.length === 0 || (seg.length === 1 && seg[0] === 'kinds')) return json(res, 200, { root: reg.root, mounted: reg.mounted, count: reg.entries.length });

  // I4:条目与伴随信息在同一个返回里。
  if (seg[0] === 'entries' && seg.length === 2) {
    const r = reg.get(seg[1]);
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // 摘要列表。正文不在这里 —— 要正文按 id 取。
  if (seg[0] === 'entries' && seg.length === 1) {
    const kind = q('kind');
    const prefix = q('keyPrefix') ?? '';
    const limit = Math.min(Number(q('limit') ?? 200), 1000);
    const cursor = q('cursor') ?? '';
    const hits = sortByKey(reg.entries.filter((e) => (!kind || e.kind === kind) && e.key.startsWith(prefix) && e.key > cursor));
    const page = hits.slice(0, limit);
    return json(res, 200, {
      entries: page.map((e) => ({ id: e.id, key: e.key, kind: e.kind, title: e.title, fingerprint: e.fingerprint })),
      nextCursor: hits.length > limit ? page[page.length - 1]?.key : null,
    });
  }
  // key 不是身份,但人和旧脚本手上有的常常是 key。
  if (seg[0] === 'keys' && seg.length >= 2) {
    const key = seg.slice(1).join('/');
    const hit = reg.entries.find((e) => e.key === key);
    return hit ? json(res, 200, reg.get(hit.id)) : json(res, 404, { result: 'not-found', key });
  }
  // S4:要一串内容不要自己拼。
  if (seg[0] === 'containers' && seg[2] === 'view') {
    const r = reg.view(seg[1], q('asOf') ?? undefined);
    return 'result' in r ? json(res, MISS_CODE[r.result], r) : json(res, 200, r);
  }
  // §11:从任务的词出发。S5 的两种空分两个状态码 —— 压成一个,消费方只能从 body 里猜。
  if (seg[0] === 'find') {
    const purpose = q('q');
    if (!purpose) return json(res, 400, { code: 'BAD_REQUEST', message: '缺 ?q=<任务原话>' });
    const r = await reg.find(purpose, { log: true });
    if (r.empty?.result === 'not-covered') return json(res, 400, { code: 'NOT_COVERED', ...r.empty });
    return json(res, r.empty ? 404 : 200, r);
  }

  // ---------------------------------------------------------------- §10.4 的三个接口
  // 一 · 变更订阅。
  if (seg[0] === 'changes') return json(res, 200, { changes: await reg.changes(q('since') ?? undefined) });
  // 二 · KG 查询。**只读** —— 写事实要走提名。
  if (seg[0] === 'kg' && seg[1] === 'facts') {
    const subject = q('subject');
    const attribute = q('attribute');
    if (subject && attribute) {
      const f = await reg.currentValue(subject, attribute, q('asOf') ?? undefined);
      // 查不到回 404 而不是空对象:空对象会被当成「已经核对过,没有变更」。
      return f ? json(res, 200, f) : json(res, 404, { result: 'not-found', subject, attribute, note: '覆盖不全是常态 —— 查不到不等于事实没变' });
    }
    return json(res, 200, { facts: await reg.facts({ subject, attribute }) });
  }
  // 三 · 提名入口。**这是分析器唯一能写的地方** —— 它产提名,不产决定。
  if (seg[0] === 'nominations') {
    if (req.method === 'GET') return json(res, 200, { nominations: await reg.nominations() });
    if (req.method === 'POST') {
      return body(req, res, async (parsed) => {
        const raw = parsed && typeof parsed === 'object' ? (parsed as { nominations?: unknown }).nominations : undefined;
        if (!Array.isArray(raw) || !raw.length) return json(res, 400, { code: 'BAD_REQUEST', message: 'Expected a nonempty nominations array.' });
        const items = raw.map((item: unknown) => (item && typeof item === 'object' ? { provenance: 'model:per-item', ...item } : item));
        if (!items.every(isNomination)) return json(res, 400, { code: 'BAD_REQUEST', message: 'Invalid nomination type, fields, dates, evidence, or provenance.' });
        if (!items.every((item) => nominationInScope(item, reg.evidenceIds))) return json(res, 404, { code: 'NOT_FOUND', message: 'Nomination evidence or target is unavailable in this scope.' });
        json(res, 202, { ...(await reg.nominate(items)), note: '提名已进入审核队列，尚未形成裁定或外部更新确认。' });
      });
    }
    return json(res, 405, { code: 'METHOD_NOT_ALLOWED' });
  }

  // 消费方 pin 了指纹就要能批量核对。
  if (seg[0] === 'fingerprints' && req.method === 'POST') {
    return body(req, res, (parsed) => {
      const ids = (parsed as { ids?: string[] }).ids ?? [];
      json(res, 200, {
        results: ids.map((id) => {
          const r = reg.get(id);
          return 'result' in r ? { ...r } : { id, fingerprint: r.entry.fingerprint, status: r.companion.status, supersededBy: r.companion.supersededBy?.target ?? null };
        }),
      });
    });
  }

  // 索引 —— **`explore` 真正用的那条路**:ls / grep / cut 那一套,只是换成了 HTTP。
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
 * 起一个服务。**每个请求重开一次注册表**,不缓存 —— `commit` 之后不用重启。
 * ponytail: 真的顶不住了按 mtime 缓存 —— **先量,别先缓存**。
 */
export function serve(opts: ServeOptions): Server {
  const server = createServer((req, res) => {
    openRegistry(opts.root, { kinds: opts.kinds })
      .then((reg) => handle(reg, opts, req, res))
      .catch((e: Error) => json(res, 500, { code: 'INTERNAL', message: e.message }));
  });
  // **绑不上要出声。** 不处理的话 EADDRINUSE 是一个未捕获异常,而调用方常常把输出重定向掉了 ——
  // 于是看起来「服务起来了」,消费方打到的却是**占着这个端口的另一个实例**。
  server.on('error', (e: NodeJS.ErrnoException) => {
    const where = `${opts.host ?? '127.0.0.1'}:${opts.port ?? 8787}`;
    console.error(
      e.code === 'EADDRINUSE'
        ? `resourcify serve: ${where} 已经被占用 —— 换一个端口。\n  继续下去的话,消费方会打到占着这个端口的那个实例,读的是另一份注册表。`
        : `resourcify serve: ${e.message}`,
    );
    process.exit(1);
  });
  return server.listen(opts.port ?? 8787, opts.host ?? '127.0.0.1');
}
