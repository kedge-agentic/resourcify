/**
 * 挂到 `resourcify` 命令下的插件：`resourcify serve`。
 *
 * 在注册表清单 `resourcify.json` 的 `plugins` 中声明本包后，`resourcify serve` 可用：
 *
 *   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-gateway
 */
import { kindsFlag, one, openRegistry, PLUGIN_API, type Command, type Plugin } from '@kedge-agentic/resourcify';
import { declaredPlugins } from './plugins.js';
import { serve } from './server.js';

export const cmdServe: Command = async (root, a) => {
  const kinds = kindsFlag(a);
  const port = Number(one(a, 'port') ?? 8787);
  const reg = await openRegistry(root, { kinds }); // 先打开一次：挂载范围错误应在启动时报错，而不是等到第一个请求。
  const server = serve({ root, port, host: one(a, 'host'), kinds, token: one(a, 'token') });
  // 报告实际绑定的端口（`--port 0` 时由内核分配），而不是请求的端口。
  server.on('listening', () => {
    const bound = (server.address() as { port: number } | null)?.port ?? port;
    if (bound !== port) console.log(`（端口 ${port} → 实际绑定 ${bound}）`);
  });
  // 路由清单只列已声明插件的路由，与 handle 的判断同源。
  const has = declaredPlugins(root);
  const lines = [
    `  GET  /kinds`,
    `  GET  /entries/<id>                   条目与伴随信息（I4）`,
    `  GET  /entries/<id>?version=<版本 id>  取回那一版的完整记录 · 不在历史中 → 404 version-not-found`,
    `  GET  /history/<id>                   全部版本，按时间顺序`,
    `  GET  /entries?kind=&keyPrefix=&cursor=`,
    `  GET  /keys/<key>?kind=<kind>`,
    `  GET  /containers/<id>/view?asOf=     现行视图（S4）`,
    `  POST /resolve       {"refs":[…]}     批量读取引用的现状`,
    `  GET  /changes?since=`,
    `  GET  /describe · /audit · /inbox`,
    `  GET  /index/<kind>/<路径>.tsv        explore 使用的索引文件`,
    ...(has.has('findability') ? [`  GET  /find?q=<任务原话>               not-covered → 400 · not-found → 404（S5）`] : []),
    ...(has.has('facts') ? [`  GET  /kg/facts · GET|POST /nominations`] : []),
    ...(has.has('proposals') ? [`  GET|POST /proposals`] : []),
  ];
  console.log(
    `resourcify serve · ${one(a, 'host') ?? '127.0.0.1'}:${port}\n` +
      `挂载范围：${Object.keys(reg.mounted).join(' · ')}（${reg.entries.length} 条）\n` +
      `鉴权：${one(a, 'token') ? 'Bearer' : '无。隔离依据挂载范围，不依据 token'}\n` +
      lines.join('\n') +
      (has.size < 3 ? `\n未声明的插件，其路由返回 404 PLUGIN_NOT_DECLARED。` : ''),
  );
};

const plugin: Plugin = {
  api: PLUGIN_API,
  name: 'gateway',
  commands: { serve: cmdServe },
  usage: `  serve [--port 8787] [--host 127.0.0.1] [--kinds a,b] [--token <t>]
                                            REST 门面。--kinds 是挂载范围（I7），给出时不得为空：
                                            不同资源种类可以由不同实例分别提供，不能跨范围访问`,
};

export default plugin;
