# 接入与部署

## 一个实例要交出三样东西

框架不提供、也不要求提供判据的任何部分。引入 resourcify 的实例要提供：

1. **类型声明** `kinds.json`：每种资源的 id 前缀、位置段位、指纹口径、冲突策略；涉及外部事实的，另声明设立性与提及性。
2. **判据**：从材料里认出条目边界的实现，产出候选文件。框架只调用，不看它怎么实现。
3. **场景表与覆盖声明** `coverage.json`：由 `model-scenarios` 产出，同时是可达性评估集。

### kinds.json

```jsonc
{
  "source":    { "prefix": "src", "position": { "segments": ["体系", "文号"] },
                 "fingerprint": { "fields": ["data.locator"] },
                 "asserts": ["role-holder"] },                       // 设立性：这种材料能设立哪类事实
  "sop-stage": { "prefix": "stg", "position": { "segments": ["流程", "阶段"] },
                 "fingerprint": { "fields": ["title"] },
                 "conflictPolicy": "latest-effective" },
  "sop-step":  { "prefix": "sop", "position": { "segments": ["流程", "阶段", "步"] },
                 "fingerprint": { "fields": ["data.text"] },
                 "conflictPolicy": "latest-effective",
                 "mentions": ["role-holder"] }                        // 参与哪类事实变更的反查
}
```

| 字段 | 含义 |
|---|---|
| `prefix` | id 前缀。小写字母开头，只含小写字母与数字。认类型的唯一线索，不能共用；`fact`、`ent` 是框架保留的 |
| `position.segments` | `key` 的段位，定长；`lastOptional: true` 时末段可选（练习册的「小问」） |
| `fingerprint.fields` | 参与指纹的字段，点号路径，可带 `:n4` 后缀把数字定长成 4 位小数 |
| `fingerprint.external` | 指纹输入不在条目里时写口径。框架不算、不验，候选记录必须自带 `fingerprint` |
| `conflictPolicy` | `latest-effective` 或 `none`；不声明就是 `none` |
| `asserts` | 这种 kind 能设立哪些事实属性；没声明就没有设立权 |
| `mentions` | 这种 kind 参与哪些事实属性的反查 |

同一份声明幂等，改口抛错：两份声明就是两个真源。

### 候选文件

```jsonc
{ "kind": "sop-step", "extractorVersion": "sop-md/1",
  "records": [
    { "segments": ["跨境退款", "初审", "01"],             // 只交段，key 由框架拼
      "title": "核对订单号、收款账户与下单账户是否一致。",
      "data": { "text": "核对订单号、收款账户与下单账户是否一致。" },
      "sources": [{ "sourceId": "src_01M2…", "heading": "初审" }],   // 至少含 sourceId
      "provenance": { "data.text": "printed", "title": "derived" },  // 来源随字段走
      "origin": "退款操作规程-2026.md" } ] }                          // 只进对账报告
```

框架拼 `key`、算 `fingerprint`、铸 `id`。`external` 指纹的 kind 要在记录里自带 `fingerprint`。`sources[].sourceId` 必须指向一条已登记的原件，`ingest --source` 会在验收之前就检查这一点。

## 注册表的盘上形态

```
<root>/
  kinds.json                     这个实例产哪几种
  coverage.json                  场景覆盖声明，同时是评估集
  <kind>/entries/<分片>.json      条目全文，分片路径的前两段就是 key 的前两段
  <kind>/index/<分片>.tsv         第一列 id · 第二列 key · 第三列 title · 正文不在里面
  relations.json                 关系层
  marks.json                     伴随信息：状态与警示
  kg/store.json                  事实与实体
  entry/                         入口层的提名、已采纳、未命中日志
  _staging/                      ingest 的中间产物、已铸未提交的 id、对过账的产物
  _pending/                      待裁定队列：内容类按 kind 一份，事实类 facts.json
  _reports/  _decisions/         对账文件、裁定记录
  _derived/                      传递闭包、入口层：均可整层重建
  _changes/log.jsonl             变更订阅
```

索引按 `key` 铺开，所以 `ls`、`grep`、`cut -f1` 直接可用，不需要专门的深层检索接口。存储端口是抽象的：文件系统之外还有内存实现，对象存储或数据库照契约测试再加，见[代码结构](architecture.md)。

## 命令行

```
resourcify <命令> [--registry <目录>]      默认 $RESOURCIFY_REGISTRY 或 ./registry
```

| 组 | 命令 |
|---|---|
| 声明 | `kinds` · `keystat --kind --sample [--candidate-sep]` · `validate --kind --fixtures <目录>` |
| 引入 | `source add` · `ingest` · `reconcile` · `validate` · `commit` · `index build` |
| 裁定 | `reconcile --pending --kind` · `reconcile --apply <裁定文件>` |
| 读取 | `get <id>` · `view <容器 id> [--as-of]` · `entry find '<任务原话>'` |
| 入口层 | `entry axes` · `entry nominate` · `entry adopt --index` · `entry build` · `findability misses` · `findability eval [--set] [--baseline] [--out]` |
| 事实 | `kg facts` · `kg assert` · `kg sweep` · `nominate` · `nominate --from` · `nominate --list` · `nominate --apply` · `changes` |
| 服务 | `serve [--port] [--kinds a,b] [--token]` |

退出码：0 成功；1 用法或数据错误；**2 需要人判断**（对账配不上、空答案、评估指标变差、提交被门禁拦住）。需要人处理的信息写到 stderr，结果写到 stdout。

## 独立提供服务

```bash
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token>
resourcify-mcp   --registry /srv/registry --kinds sop-stage,sop-step
```

`--kinds` 是挂载范围：一个受众一个服务实例。`--token` 是 Bearer 鉴权，不给就是不鉴权（本机、内网）；隔离不靠它，靠挂载范围。每个请求重开一次注册表，不缓存，所以 `commit` 之后不用重启。端口被占时非零退出，不静默活着。

### REST

| 接口 | 用途 |
|---|---|
| `GET /kinds` | 挂载范围与声明 |
| `GET /entries/<id>` · `GET /keys/<key>` | 条目 + 伴随信息，同一个返回；范围外与不存在都是 404，body 里分 `out-of-scope` / `not-found` |
| `GET /entries?kind=&keyPrefix=&limit=&cursor=` | 摘要列表，正文不在里面 |
| `GET /containers/<id>/view?asOf=` | 现行视图 |
| `GET /find?q=` | `not-covered` → 400 `NOT_COVERED`；`not-found` → 404；命中 → 200 |
| `POST /fingerprints {"ids":[…]}` | 批量核对 pin 住的引用：指纹、状态、取代目标 |
| `GET /index/<kind>` · `GET /index/<kind>/<路径>.tsv` | explore 那条路，只是换成了 HTTP；路径关死 |
| `GET /changes?since=` | 变更订阅 |
| `GET /kg/facts?subject=&attribute=&asOf=` | 事实现行值；查不到 404 |
| `GET /nominations` · `POST /nominations` | 提名入口；202 表示排队 |

不提供关系查询接口：前向指针和闭包末端已经在每一次返回里。

### MCP

`index://<kind>/<路径>.tsv` 列在资源列表里做发现；`resource://{kind}/{id}` 只作为模板不枚举，返回条目 + 伴随信息；工具三个：`find`、`view`、`current-value`。条目动辄十万条，全量列出对任何客户端都不可用，所以发现靠索引不靠列表。

```json
{ "mcpServers": { "resourcify": {
    "command": "npx", "args": ["resourcify-mcp", "--registry", "/srv/registry", "--kinds", "sop-stage,sop-step"] } } }
```

### DeepSeek Harness

`@kedge-agentic/dsh-resourcify` 是 dsh 的 bundle：五个工具（`resourcify_find` `get` `view` `current_value` `nominate`）、一段系统提示词、七个 skill。dsh 的 MCP 客户端只桥接工具，看不见 `resource://` 与 `index://`，所以要原生 bundle。

```bash
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

配置见 [`packages/dsh/dsh-resourcify`](../packages/dsh/dsh-resourcify/README.zh.md)。一个组合一个注册表，工具名固定；另一个受众用另一个 profile 或 agent preset。

## 自建宿主绑定

宿主框架的绑定由消费方在自己的仓库里维护，只依赖核心包的公开 API。读路径就一个入口：

```ts
import { openRegistry } from '@kedge-agentic/resourcify';

const reg = await openRegistry('/srv/registry', { kinds: ['sop-stage', 'sop-step'] });
reg.get(id);                         // { entry, companion } | { result: 'not-found' | 'out-of-scope' }
reg.view(containerId, asOf);         // 现行视图
await reg.find(purpose, { log: true });
await reg.currentValue(subject, attribute, asOf);
await reg.nominate(items);           // 先用 isNomination / nominationInScope 验形状与范围
```

写路径是 `app/` 里的用例函数（`ingest`、`reconcileStaged`、`commit` 等），输入参数、输出结果对象，要人判断的抛 `Blocked`。路由、鉴权、用户与租户归宿主：公开档真公开，身份档要认宿主的用户与权限，绑定包里的控制器带不了宿主的装饰器。

## 部署前提

- Node.js 20.19 以上，核心包零运行时依赖，ESM。
- 按权限域使用独立的注册表目录与进程。kind 挂载是资源范围控制，不等于租户隔离。
- 单写者、离线构建、验收后发布。发布尚未做到跨条目、索引、闭包、变更日志的原子事务。
- 事实侧的 `current-value` 与 `/kg/facts` 只查本地事实库，不转发远程请求；外部提供方的接入、实体映射、幂等、权限传递由实例适配，见[外部系统协作](external-systems.md)。
