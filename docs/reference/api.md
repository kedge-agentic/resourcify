# 接口

三种门面和库 API 共用同一条读取路径。挂载范围在读取路径上统一判断：条目、索引、事实、变更、候选按同一个范围过滤。

## REST

`resourcify serve` 启动。给出 `--kinds` 但其中没有任何 kind 时启动失败，空列表不表示「全部」。指定 `--token` 时所有请求需要 `Authorization: Bearer <token>`，否则返回 401。`asOf` 参数必须是合法的 `YYYY-MM-DD`，否则返回 400。

| 接口 | 返回 |
|---|---|
| `GET /kinds` | `{ root, mounted: { [kind]: KindSpec }, count }` |
| `GET /entries/<id>` | `{ entry, companion, containers }`。`containers` 是各级容器 `{ kind, id, key, title }`，由近及远，只含 fields 声明的容器 kind，挂载范围外的不列出。未命中时 404，正文为 `{ result: "not-found" }` 或 `{ result: "out-of-scope", kind }` |
| `GET /keys/<key>?kind=<kind>` | `{ entry, companion, containers }`，按位置查询。`kind` 必填，缺少时 400：key 只在 kind 内唯一。未命中时 404，正文为 `{ result: "not-found", kind, key }`；`kind` 已声明但不在挂载范围内时为 `{ result: "out-of-scope", kind, key }` |
| `GET /entries?kind=&keyPrefix=&limit=&cursor=` | `{ entries: [{ id, key, kind, title, fingerprint }], nextCursor }`，按 kind 再按 key 排序；`nextCursor` 形如 `<kind>/<key>`；`limit` 为正整数，上限 1000，不合法时 400 |
| `GET /containers/<id>/view?asOf=` | 现行视图 `{ container, asOf?, items, removed }`。不带 `asOf` 时与日期无关 |
| `GET /find?q=` | 命中时 200，返回 `{ via, candidates }`；`not-covered` 时 400，正文 `{ code: "NOT_COVERED", result, because }`；`not-found` 时 404，正文含 `empty` |
| `POST /resolve` `{ "refs": [], "asOf"? }` | `{ results: ResolvedRef[] }`，每条引用一个结果，顺序与输入相同。`refs` 的每一项是 `ref://<kind>/<id>?v=<版本 id>` 或单独的 id。状态见[引用](protocol.md#引用)。请求体形状不对，或任一引用形状不对时 400 |
| `GET /index/<kind>` | `{ kind, files }`；范围外的 kind 返回 404 |
| `GET /index/<kind>/<路径>.tsv` | 索引文件正文，`text/tab-separated-values` |
| `GET /changes?since=` | `{ changes: Change[] }`，只含挂载范围内的 kind |
| `GET /kg/facts?subject=&attribute=&asOf=` | 同时给出 `subject` 与 `attribute` 时返回一条事实或 404；否则返回 `{ facts }`，只含证据在范围内的事实 |
| `GET /describe` | 注册表自述。只含挂载范围内的结构 |
| `GET /describe/<id>` | 资源描述 `{ id, key, kind, title, fields }`；`not-described`、`not-found`、`out-of-scope` 时 404，正文为带类型的结果 |
| `GET /describe/<id>/<字段>?offset=&limit=` | 字段下的单元 `{ id, field, unit, total, offset, items }`，`items` 只含 id、key、标题。`no-such-field`、`out-of-scope` 等带类型的结果为 404；分页参数不合法时 400 |
| `GET /audit` | 定期审计：积压了哪些需要决定的事 |
| `GET /inbox` | `{ count, items }`，未归档材料。只代表「零派生产物」，不是完整性检查 |
| `GET /proposals` | `{ proposals }`，未决提案 |
| `GET /proposals/<id>` | 一份提案；已归档时返回 404 |
| `POST /proposals` `{ "items": [], "prompt"? }` | 202 `{ id, applied, open, outcomes }`；形状不合法时 400。**`by` 固定为 agent，不是请求字段** |
| `GET /nominations` | `{ nominations }`，按依据强度排序，只含范围内的候选 |
| `POST /nominations` `{ "nominations": [] }` | 202 `{ accepted, queued, note }`；形状不合法时 400；证据或目标不在范围内时 404 |

请求体上限 1 MB。不提供关系查询接口。

**三个门面都把提案的产出方固定为 `agent`，它不是参数。** 自动与否取决于产出方：让调用方自称人工，等于把唯一一个绕过人工裁定的开关交出去。因此 Agent 提交的取代、更正、注销与警示一律进入提案等人裁定，无论它声明的来源等级是什么。

## MCP

`resourcify-mcp --registry <目录> [--kinds a,b]`，stdio 传输。

| 类型 | 名称 | 说明 |
|---|---|---|
| 资源 | `index://<kind>/<路径>.tsv` | 在资源列表中枚举；只包含挂载范围内的 kind |
| 资源模板 | `resource://{kind}/{id}` | 条目与伴随信息；kind 与条目不符时报错 |
| 工具 | `find` `{ purpose }` | 候选 id 或带类型的空结果 |
| 工具 | `view` `{ containerId, asOf? }` | 现行视图 |
| 工具 | `resolve` `{ refs, asOf? }` | 每条引用的现状，同 `POST /resolve` |
| 工具 | `history` `{ id, version? }` | 不给 `version` 时列出全部版本；给出时取回那一版的完整记录，查不到为 `version-not-found` |
| 工具 | `current-value` `{ subject, attribute, asOf? }` | 事实现行值或 `{ result: "not-found" }` |
| 工具 | `describe` `{ id? }` | 给出 `id` 时返回资源描述，同 `GET /describe/<id>`；否则返回注册表自述。遵守挂载范围 |
| 工具 | `list` `{ id, field, offset?, limit? }` | 字段下的单元，同 `GET /describe/<id>/<字段>` |
| 工具 | `audit` | 定期审计 |
| 工具 | `inbox` | 未归档材料 |
| 工具 | `proposals` `{ id? }` | 未决提案，或其中一份 |
| 工具 | `propose` `{ items, prompt? }` | 提交变更提案。可自动接受的项立即应用 |

### search / fetch 外壳

`resourcify-mcp --registry <目录> [--kinds a,b] --shell search-fetch` 只暴露两个工具，供只接受这两个工具的客户端接入（例如 OpenAI deep research 的连接器）。它不是另一条读取路径：`search` 是 `find`，`fetch` 是 `get`，挂载范围照常生效。

| 工具 | 输入 | 返回 |
|---|---|---|
| `search` | `{ query }` | `{ results: [{ id, title, url }] }`。空结果附加 `empty: { result: "not-covered" \| "not-found", because }` |
| `fetch` | `{ id }` | `{ id, title, text, url, metadata }`。`metadata` 含 `kind`、`key`、`fingerprint`、`containers`、`companion`、`forms`；取不到时以 `isError` 返回带类型的结果 |

`url` 是 `ref://<kind>/<id>?v=<版本 id>`，之后可以用 `resolve` 核对引用写下的那一版是否仍然现行，也可以用 `history` 取回那一版。历史出现之前写入、尚未再次写入的条目没有版本 id，`v` 退回指纹。单元的主要内容（第一种非派生、声明了 `content` 的表现形式）是 `text/*` 时，`text` 是该位置上的正文；否则 `text` 是条目的 JSON。`metadata.forms` 列出全部表现形式 `{ format, path, value, derived }`，文件只给站内引用，不内联字节，由宿主解析；`derived: true` 的形式由程序或模型产生，不作原文引用。

## DeepSeek Harness

`@kedge-agentic/dsh-resourcify` 注册十三个工具：

| 工具 | 参数 | 返回 |
|---|---|---|
| `resourcify_find` | `purpose` | 同 `find` |
| `resourcify_get` | `id` | 条目与伴随信息，或 `not-found` / `out-of-scope` |
| `resourcify_view` | `containerId`, `asOf?` | 现行视图 |
| `resourcify_resolve` | `refs[]`, `asOf?` | 每条引用的现状，同 `POST /resolve` |
| `resourcify_history` | `id`, `version?` | 版本列表，或取回某一版，同 MCP `history` |
| `resourcify_current_value` | `subject`, `attribute`, `asOf?` | 事实现行值或 `not-found` |
| `resourcify_nominate` | `nominations[]` | `{ accepted, queued }`；候选不合法或不在范围内时报错 |
| `resourcify_describe` | `id?` | 给出 `id` 时返回资源描述；否则返回注册表自述。遵守挂载范围 |
| `resourcify_list` | `id`, `field`, `offset?`, `limit?` | 字段下的单元，同 `list` |
| `resourcify_audit` | 无 | 定期审计 |
| `resourcify_inbox` | 无 | 未归档材料 |
| `resourcify_proposals` | `id?` | 未决提案，或其中一份 |
| `resourcify_propose` | `items[]`, `prompt?` | 提交变更提案 |

配置项：`registry`（默认 `$RESOURCIFY_REGISTRY`）、`kinds`、`skills`（默认 `true`，注册九个 skill）。

## 库 API

```ts
import { openRegistry } from '@kedge-agentic/resourcify';

const reg = await openRegistry(root, { kinds });
reg.entries                                   // 挂载范围内的全部条目
reg.mounted                                   // { [kind]: KindSpec }
reg.evidenceIds                               // 范围内的 id 集合
reg.get(id)                                   // { entry, companion, containers } | Unreachable；containers 由近及远
reg.getByKey(kind, key)                       // { entry, companion, containers } | UnreachableKey；key 只在 kind 内唯一
reg.resolve(refs, asOf?)                      // ResolvedRef[]；不给 asOf 时与日期无关
reg.view(id, asOf?)                           // CurrentView | Unreachable；不给 asOf 时与日期无关
await reg.history(id)                         // VersionSummary[] | Unreachable，按时间顺序
await reg.version(id, version)                // VersionRecord | VersionMissing | Unreachable
reg.describe(id)                              // 资源描述
reg.list(id, field, { offset?, limit? })      // 字段下的单元，分页
await reg.indexFiles(kind)                    // string[] | null（范围外）
await reg.indexFile(kind, path)               // string | null
await reg.changes(since?)
```

入口层与事实库由插件提供，用法与核心相同：先打开注册表，再交给插件，例如 `openFindability(ctx, reg).find(purpose, { log })`（`@kedge-agentic/resourcify-findability`）、`openFacts(ctx, reg).currentValue(subject, attribute, asOf?)`（`@kedge-agentic/resourcify-facts`）。`currentValue` 与核心读取同一原则：不给 `asOf` 时返回登记状态为现行（未被取代）的那一条，不读取当前时间；`asOf` 只指生效时间。

写入路径是 `app/` 中的用例函数：`sourceAdd`、`ingest`、`reconcileStaged`、`validateStaged`、`commit`、`indexBuild`、`keystat`、`pendingOf`、`applyAdjudication`、`capture`、`retire`、`declareKind`、`planMigration`、`applyMigration`。它们接收 `Context`（由 `createContext(store)` 或 `openContext(root)` 创建）和输入参数，返回结果对象；需要人工裁定时抛出 `Blocked`。

领域层的纯函数可以直接使用：`Kinds`、`fingerprint`、`reconcile`、`buildClosure`、`companionOf`、`currentView`、`validateKind`、`parseRef`、`formatRef`、`needsAttention`、`isVersionId` 等。存储实现：`FsStore`、`MemoryStore`。
