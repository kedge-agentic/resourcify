import { serve } from '../http/server.js';
import { openRegistry } from '../open.js';
import { one, type Command } from './args.js';

export const cmdServe: Command = async (root, a) => {
  const kinds = one(a, 'kinds')?.split(',').map((x) => x.trim()).filter(Boolean);
  const port = Number(one(a, 'port') ?? 8787);
  const reg = await openRegistry(root, { kinds }); // 先开一次:范围写错要当场炸,不要等第一个请求
  const server = serve({ root, port, host: one(a, 'host'), kinds, token: one(a, 'token') });
  // 报**真的绑上的**那个端口(`--port 0` 时由内核挑),不是请求的那个。
  server.on('listening', () => {
    const bound = (server.address() as { port: number } | null)?.port ?? port;
    if (bound !== port) console.log(`(端口 ${port} → 实际绑定 ${bound})`);
  });
  console.log(
    `resourcify serve · ${one(a, 'host') ?? '127.0.0.1'}:${port}\n` +
      `挂载范围:${Object.keys(reg.mounted).join(' · ')}(${reg.entries.length} 条)\n` +
      `鉴权:${one(a, 'token') ? 'Bearer' : '**无** —— 隔离靠挂载范围,不靠 token'}\n` +
      `  GET  /kinds\n` +
      `  GET  /entries/<id>                   条目 + 伴随信息(I4)\n` +
      `  GET  /entries?kind=&keyPrefix=&cursor=\n` +
      `  GET  /keys/<key>\n` +
      `  GET  /containers/<id>/view?asOf=     现行视图(S4)\n` +
      `  GET  /find?q=<任务原话>               not-covered → 400 · not-found → 404(S5)\n` +
      `  POST /fingerprints  {"ids":[…]}      批量核对引用过没过期\n` +
      `  GET  /index/<kind>/<路径>.tsv        explore 用的那条路`,
  );
};
