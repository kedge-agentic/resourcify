# 提供服务

本页说明如何将已经构建好的注册表提供给应用与 Agent。三种门面共用同一条读取路径：REST、标准 MCP、DeepSeek Harness bundle。挂载范围（`--kinds`）决定一个服务实例能读取哪些 kind；每类受众使用一个独立的实例。

## REST

REST 门面由插件 `@kedge-agentic/resourcify-gateway` 提供。`resourcify serve` 之前先在注册表中声明它；`GET /find` 另需入口层插件，事实查询另需事实库插件：

```bash
resourcify init --path /srv/registry --plugin @kedge-agentic/resourcify-gateway --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-facts
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token> --port 8787
```

- 不指定 `--kinds` 时挂载全部已声明的 kind；给出 `--kinds` 但其中没有任何 kind 时启动失败。范围外的 id 返回 `out-of-scope`，与 `not-found` 区分。
- `--token` 启用 Bearer 鉴权；不指定时不鉴权，只适用于本机与内网。隔离依靠挂载范围，不依靠 token。
- 端口被占用时进程以非零退出码结束。每个请求重新读取注册表，`commit` 之后不需要重启。
- 插件接口只在清单声明了对应插件时可用，未声明时返回 404 与 `PLUGIN_NOT_DECLARED`，正文给出需要声明的包名。

验证：

```bash
curl -H 'Authorization: Bearer <token>' localhost:8787/kinds
curl -H 'Authorization: Bearer <token>' 'localhost:8787/find?q=客户说钱退不回来'
curl -H 'Authorization: Bearer <token>' localhost:8787/entries/<id>
curl -H 'Authorization: Bearer <token>' localhost:8787/history/<id>
curl -H 'Authorization: Bearer <token>' 'localhost:8787/entries/<id>?version=<版本 id>'
```

后两条列出一个对象的全部版本，并取回引用时的那一版。版本不在该对象的历史中时返回 404 与 `version-not-found`。

接口清单见 [api.md](../reference/api.md)。

## 标准 MCP

```json
{ "mcpServers": { "resourcify": {
    "command": "node",
    "args": ["<仓库>/packages/mcp/resourcify-mcp/dist/bin.js", "--registry", "/srv/registry", "--kinds", "sop-stage,sop-step"] } } }
```

包尚未发布到 npm，`command` 用 node 运行源码仓库中的构建产物。`resourcify connect claude-code` 或 `connect claude-desktop` 打印填好路径的配置。发布之后改为 `"command": "npx", "args": ["-y", "@kedge-agentic/resourcify-mcp", …]`。

使用 stdio 传输。资源列表中枚举的是索引文件 `index://<kind>/<路径>.tsv`；客户端在索引中检索得到 id，再读取 `resource://{kind}/{id}` 取得正文与伴随信息。核心工具有七个，始终注册：`view`、`resolve`、`history`、`describe`、`list`、`inbox`、`audit`。插件工具按注册表清单 `resourcify.json` 的 `plugins` 声明注册：入口层插件提供 `find`，事实库插件提供 `current-value`，提案插件提供 `proposals` 与 `propose`。三个插件都声明时共有十一个工具。未声明的插件，其工具不出现在工具列表中。修改 `plugins` 之后重启服务。远程传输与认证需要另行适配。

```bash
resourcify init --path /srv/registry --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-facts --plugin @kedge-agentic/resourcify-proposals
```

只接受 `search` 与 `fetch` 两个工具的客户端，在 `args` 末尾加上 `"--shell", "search-fetch"`。`search` 由入口层插件回答，注册表没有声明它时外壳启动失败。见 [API 参考](../reference/api.md#search--fetch-外壳)。

## DeepSeek Harness

```bash
dsh plugin --profile web add link:<仓库>/packages/dsh/dsh-resourcify   # 发布之后改为 @kedge-agentic/dsh-resourcify
```

在 profile 的 `cordis.patch.yml` 中按 id 覆盖配置行，或者只设置环境变量 `RESOURCIFY_REGISTRY`：

```yaml
- id: resourcify
  name: '@kedge-agentic/dsh-resourcify'
  config:
    registry: /srv/registry
    kinds: [sop-stage, sop-step]
```

使用 `dsh web --dump-config | grep resourcify` 核对配置，然后向 Agent 提出一个注册表覆盖的问题。Agent 获得八个核心工具（`resourcify_get`、`resourcify_view`、`resourcify_history`、`resourcify_resolve`、`resourcify_describe`、`resourcify_list`、`resourcify_inbox`、`resourcify_audit`）、一段系统提示词和九个 skill。插件工具与 MCP 一样按清单的 `plugins` 声明注册：入口层插件提供 `resourcify_find`，事实库插件提供 `resourcify_current_value` 与 `resourcify_nominate`，提案插件提供 `resourcify_proposals` 与 `resourcify_propose`；三个插件都声明时共有十三个工具。一个组合对应一个注册表；另一类受众使用另一个 profile 或 agent preset。

dsh 的 MCP 客户端只桥接工具，不呈现 `resource://` 与 `index://` 资源，因此在 dsh 中使用 bundle 而不是标准 MCP。详见 [packages/dsh/dsh-resourcify](../../packages/dsh/dsh-resourcify/README.zh.md)。

## 自行编写宿主绑定

宿主框架的绑定由消费方在自己的仓库中维护，只依赖核心包的公开 API：

```ts
import { openContext, openRegistry } from '@kedge-agentic/resourcify';
import { openFindability } from '@kedge-agentic/resourcify-findability';
import { openFacts } from '@kedge-agentic/resourcify-facts';

const ctx = await openContext('/srv/registry');
const reg = await openRegistry(ctx, { kinds: ['sop-stage', 'sop-step'] });
reg.get(id);                                   // { entry, companion, containers } | { result: 'not-found' | 'out-of-scope' }
reg.view(containerId);                         // 不给日期时与日期无关；给出日期只按生效期过滤
await reg.history(id);                         // 全部版本
await openFindability(ctx, reg).find(purpose, { log: true });   // 入口层插件
await openFacts(ctx, reg).currentValue(subject, attribute);     // 事实库插件；不给日期时按登记状态，与日期无关
```

挂载范围只由 `openRegistry` 判断，插件视图使用它的结果。路由、鉴权、用户与租户由宿主负责。完整 API 见 [api.md](../reference/api.md)。

## 部署前提

- 按权限域使用独立的注册表目录与进程。
- 单写者、离线构建、验收后发布。
- 本地事实库不转发远程提供方；场景要求的外部核查由宿主按[外部系统协作](../reference/external-systems.md)执行。
