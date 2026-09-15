# 接口

三种门面和库 API 共用同一条读取路径。挂载范围在读取路径上统一判断：条目、索引、事实、变更、候选按同一个范围过滤。

## REST

`resourcify serve` 启动。指定 `--token` 时所有请求需要 `Authorization: Bearer <token>`，否则返回 401。`asOf` 参数必须是合法的 `YYYY-MM-DD`，否则返回 400。

| 接口 | 返回 |
|---|---|
| `GET /kinds` | `{ root, mounted: { [kind]: KindSpec }, count }` |
| `GET /entries/<id>` | `{ entry, companion }`；未命中时 404，正文为 `{ result: "not-found" }` 或 `{ result: "out-of-scope", kind }` |
| `GET /keys/<key>` | 同上，按位置查询 |
| `GET /entries?kind=&keyPrefix=&limit=&cursor=` | `{ entries: [{ id, key, kind, title, fingerprint }], nextCursor }`，`limit` 上限 1000 |
| `GET /containers/<id>/view?asOf=` | 现行视图 `{ container, asOf, items, removed }` |
| `GET /find?q=` | 命中时 200，返回 `{ via, candidates }`；`not-covered` 时 400，正文 `{ code: "NOT_COVERED", result, because }`；`not-found` 时 404，正文含 `empty` |
| `POST /fingerprints` `{ "ids": [] }` | `{ results: [{ id, fingerprint, status, supersededBy } \| { result, id }] }` |
| `GET /index/<kind>` | `{ kind, files }`；范围外的 kind 返回 404 |
| `GET /index/<kind>/<路径>.tsv` | 索引文件正文，`text/tab-separated-values` |
| `GET /changes?since=` | `{ changes: Change[] }`，只含挂载范围内的 kind |
| `GET /kg/facts?subject=&attribute=&asOf=` | 同时给出 `subject` 与 `attribute` 时返回一条事实或 404；否则返回 `{ facts }`，只含证据在范围内的事实 |
| `GET /nominations` | `{ nominations }`，按依据强度排序，只含范围内的候选 |
| `POST /nominations` `{ "nominations": [] }` | 202 `{ accepted, queued, note }`；形状不合法时 400；证据或目标不在范围内时 404 |

请求体上限 1 MB。不提供关系查询接口。

## MCP

`resourcify-mcp --registry <目录> [--kinds a,b]`，stdio 传输。

| 类型 | 名称 | 说明 |
|---|---|---|
| 资源 | `index://<kind>/<路径>.tsv` | 在资源列表中枚举；只包含挂载范围内的 kind |
| 资源模板 | `resource://{kind}/{id}` | 条目与伴随信息；kind 与条目不符时报错 |
| 工具 | `find` `{ purpose }` | 候选 id 或带类型的空结果 |
| 工具 | `view` `{ containerId, asOf? }` | 现行视图 |
| 工具 | `current-value` `{ subject, attribute, asOf? }` | 事实现行值或 `{ result: "not-found" }` |

## DeepSeek Harness

`@kedge-agentic/dsh-resourcify` 注册五个工具：

| 工具 | 参数 | 返回 |
|---|---|---|
| `resourcify_find` | `purpose` | 同 `find` |
| `resourcify_get` | `id` | 条目与伴随信息，或 `not-found` / `out-of-scope` |
| `resourcify_view` | `containerId`, `asOf?` | 现行视图 |
| `resourcify_current_value` | `subject`, `attribute`, `asOf?` | 事实现行值或 `not-found` |
| `resourcify_nominate` | `nominations[]` | `{ accepted, queued }`；候选不合法或不在范围内时报错 |

配置项：`registry`（默认 `$RESOURCIFY_REGISTRY`）、`kinds`、`skills`（默认 `true`，注册七个 skill）。

## 库 API

```ts
import { openRegistry } from '@kedge-agentic/resourcify';

const reg = await openRegistry(root, { kinds });
reg.entries                                   // 挂载范围内的全部条目
reg.mounted                                   // { [kind]: KindSpec }
reg.evidenceIds                               // 范围内的 id 集合
reg.get(id)                                   // { entry, companion } | Unreachable
reg.view(id, asOf?)                           // CurrentView | Unreachable
await reg.find(purpose, { log })              // FindResult；log 为 true 时记录未命中
await reg.indexFiles(kind)                    // string[] | null（范围外）
await reg.indexFile(kind, path)               // string | null
await reg.facts({ subject?, attribute? })     // Fact[]
await reg.currentValue(subject, attribute, asOf?)
await reg.changes(since?)
await reg.nominations()
await reg.nominate(items)                     // 调用方先用 isNomination 与 nominationInScope 校验
```

写入路径是 `app/` 中的用例函数：`sourceAdd`、`ingest`、`reconcileStaged`、`validateStaged`、`commit`、`indexBuild`、`keystat`、`pendingOf`、`applyAdjudication`、`nominateEntry`、`adoptNomination`、`rebuildLayer`、`runEval`、`assertFactFor`、`sweep`、`enqueueNominations`、`applyFactDecisions`。它们接收 `Context`（由 `createContext(store)` 或 `openContext(root)` 创建）和输入参数，返回结果对象；需要人工裁定时抛出 `Blocked`。

领域层的纯函数可以直接使用：`Kinds`、`fingerprint`、`reconcile`、`buildClosure`、`companionOf`、`currentView`、`validateKind`、`find`、`evaluate`、`assertFact`、`currentValue`、`isNomination` 等。存储实现：`FsStore`、`MemoryStore`。
