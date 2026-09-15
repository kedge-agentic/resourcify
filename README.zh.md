# resourcify

[English](README.md) | 中文

**把一个行业既有的内容，变成 AI Agent 能可靠引用的资源。**

规程、SOP、教材、产品手册、工艺卡：有出处、只读、会被反复引用的内容。resourcify 给其中每一条一个稳定的身份、可追溯的来源、可查的时效状态，以及在材料里没有时一句诚实的回答。宿主应用和它的 Agent 通过 REST、MCP 或宿主原生插件读取，不必猜手里拿到的是不是现行版本。

resourcify 由[即见](https://github.com/kedge-agentic)（Kedge Agentic）构建。开发者预览版。Apache-2.0。Node.js 20.19 及以上（ESM）。核心包零运行时依赖。

## 它解决的问题

Agent 回答「客户说钱退不回来，金额 900 元，该怎么办」时，有五处会出错。五处的共同点是：错误答案与正确答案在数据上无法区分，不报错，没有任何检查会响。

| 出错的位置 | 没有相应机制时 | resourcify 的机制 |
|---|---|---|
| 使用者的词与材料的词不一致 | 检索为空，Agent 悄悄退回自己的知识作答 | 入口层：别名、主题轴、场景入口，全部指向已有 id |
| 版本已被取代 | 返回一条已废止的条目，不报错 | 前向指针随条目返回，而且已经指向链的末端 |
| 需要成串内容 | Agent 把新版步骤和旧版剩余步骤交错排列，这个顺序没有任何材料依据 | 现行视图由服务方组装：未变者沿用、被取代者换目标、废止者移除并留记录 |
| 内容里提到的事实已变更 | 返回已失效的人名、额度或电话 | 事实存在注册表之外，带有效期与证据；受影响条目附加警示，正文与指纹不动 |
| 问题在语料之外 | 返回空，Agent 用自己的知识补上 | 覆盖声明与两种有形态的空：`not-covered` 与 `not-found` |

## 八条不变量

协议就是八条不变量，加上让它们可验证的最小机制。仓库里的其余一切都是推论。

| | 不变量 |
|---|---|
| I1 | 引用只认 `id`：一次铸造、永不复用、不含业务信息、可进 URI |
| I2 | 位置是配对键，不是身份：`key` 人可读、机器算得出、kind 内唯一 |
| I3 | 内容变化可检出且不改身份：`fingerprint` 只答「变没变」，不答「是不是同一条」 |
| I4 | 读到一条，同一个返回里就有它的现行状态：取代、生效期、冲突、警示 |
| I5 | 不能自动的必须出声：冲突、配不上、未裁定、未命中 |
| I6 | 来源随字段走：`printed`、`ocr`、`derived`、`model:per-item`、`model:page-transcription`、`human` |
| I7 | 隔离做在类型上，不做在过滤上：挂载范围是一组 kind，范围外的 id 与不存在的 id 分得开 |
| I8 | 完整性双向可查：产物能定位到原件，原件的每一段能查到覆盖它的产物或一条「有意不覆盖」的记录 |

## 各部分怎么接在一起

```mermaid
flowchart TD
  M["原始材料<br/>留在内容方"]
  C["候选记录<br/>由实例的抽取器产出"]
  R["resourcify 注册表<br/>id · key · fingerprint · 伴随信息 · 事实"]
  H["宿主应用 / Agent<br/>REST · MCP · 宿主插件"]
  X["外部系统<br/>事实 · 关系 · 业务状态"]
  M --> C
  C -->|"对账 · 裁定 · 提交"| R
  R -->|"条目 + 伴随信息 · 现行视图 · 现行值"| H
  H -->|"场景要求的外部核查"| X
  X -.->|"只能提名，不能直接写"| R
```

注册表里面：身份（`id` · `key` · `fingerprint`）、带人工裁定的对账、伴随信息（取代、生效期、冲突、警示）、可整层重建的入口层（别名、轴、场景入口），以及存在条目之外、带有效期与证据的事实。

框架管身份、更新、服务和一致性。**「一条资源从哪里到哪里」的判据归实例**，在它的抽取器里。七个 skill 把框架变成一套由 Agent 执行、只在必须由人决定的地方停下的工序。

## 快速开始

```bash
npm install
npm run build
npm test
npm run example
```

示例用两版退款规程和一份任免通知建一个注册表，走完对账与人工裁定，用 REST 和 MCP 提供服务，最后回答上面那个问题，五处陷阱逐处堵住。

## 资源生命周期

```bash
resourcify source add --kind source --locator <原件> --segment <位置>
resourcify ingest    --kind <kind> --from <候选.json> --extractor-version <版本>
resourcify reconcile --kind <kind>
resourcify validate  --kind <kind>
resourcify commit    --kind <kind>
resourcify index build --kind <kind>
```

候选记录由实例的抽取器产出。框架拼位置 key、算内容指纹、铸稳定 id。对账有四种结果：未变、已修订（沿用 id，更新正文）、新增、配不上。**配不上就停**，产出一份给人裁定的队列；每一条都裁定完之前不写盘。`commit` 会重新验收这一批，有 error 就拒绝发布。

事实单独治理（`kg assert`、`kg sweep`、`nominate`）：只有声明了设立权的 kind 能写事实，旧事实注销加取代边而不是覆盖，分析器只能提名。

## 服务

```bash
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token>
resourcify-mcp   --registry /srv/registry --kinds sop-stage,sop-step
```

`--kinds` 就是挂载范围（I7）：一个受众一个服务实例，学生用书和答案册不会因为漏了一个过滤条件而混在一起。

| REST | 用途 |
|---|---|
| `GET /kinds` | 挂载范围 |
| `GET /entries/<id>`、`GET /keys/<key>` | 条目与伴随信息，同一个返回 |
| `GET /entries`、`GET /index/<kind>/<路径>.tsv` | 摘要与可 grep 的索引 |
| `GET /containers/<id>/view?asOf=` | 容器在某个日期的现行视图 |
| `GET /find?q=` | `not-covered`（400）不是 `not-found`（404） |
| `POST /fingerprints` | 批量核对 pin 住的引用过没过期 |
| `GET /changes` | 给分析器的变更订阅 |
| `GET /kg/facts` | 证据在范围内的本地事实 |
| `GET /nominations`、`POST /nominations` | 分析器唯一的写入口；202 表示排队，不表示裁定 |

MCP 服务用 `index://<kind>/<路径>.tsv` 做发现，`resource://{kind}/{id}` 返回条目与伴随信息，另有 `find`、`view`、`current-value` 三个工具。DeepSeek Harness bundle 提供 `resourcify_find`、`resourcify_get`、`resourcify_view`、`resourcify_current_value`、`resourcify_nominate` 五个工具。所有门面共用一条读路径，伴随信息不会在其中一条上悄悄缺席。

## Skill

[`skills/`](skills/) 里的七个 skill 是框架的交付形态。每个只调 `resourcify` CLI，不用任何宿主专有特性，所以能装进任何读 `SKILL.md` 的 Agent 宿主。

| Skill | 在什么地方停下等人 |
|---|---|
| `model-scenarios` | 粒度没定，或某个场景这一轮不覆盖 |
| `add-kind` | key 段位的取值来源、冲突策略要人拍 |
| `ingest` | 对账报出配不上 |
| `reconcile` | 每条配不上的都带旧新对照呈现出来，不替人决定 |
| `import-doc` | 一份文档设立了事实（而不只是提及） |
| `explore` | 答案是 `not-covered` 或 `not-found`，禁止退回模型知识 |
| `curate-entry` | 从真实未命中长出来的别名与轴要采纳 |

## 软件包

| 包 | 职责 |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | 核心：领域规则、带文件系统与内存两种后端的存储端口、用例、CLI、REST。零运行时依赖 |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | 标准 MCP 服务 |
| [`@kedge-agentic/resourcify-skills`](skills) | 七个 skill 打成的包，每个宿主 bundle 靠依赖拿到同一份 `SKILL.md` |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle：五个工具、一段提示词、随包的 skill。pnpm 管理，不在 npm workspace 里 |

宿主框架的绑定（NestJS 等）由各消费方在自己的仓库里维护，只依赖核心包的公开 API。

核心包分四层，依赖方向由测试强制：`domain/`（纯规则）、`store/`（异步持久化端口，新后端过一份契约测试即可）、`app/`（用例）、`cli/` 与 `http/`（适配器）。每个源文件不超过 500 行，同样由测试强制。

## 它不是什么

- **不是 RAG。** RAG 优化的是命中率；resourcify 解决的是取出来的东西能不能直接用、能不能引用。可达性住在一层可重建的入口层里，不进注册表。
- **不是 ETL。** ETL 的产物可以整批重算。标识符不能：id 一旦发出去，每一次重抽取都必须续得上。
- **不是知识图谱。** 只记材料上印着的关系：取代、更正、冲突。语义关联是挂在 id 上的标注。
- **不是事实库。** 某份材料在某日这么写的，永远为真。今天什么是真的由事实侧回答，两者在服务层合流。

## 状态与边界

- 资源的 `validity.to` 是包含截止日；事实区间是 `[from, to)`。
- `view` 使用当前存储的正文与关系，不是完整的历史快照。
- 发布尚未做到跨条目、索引、闭包、变更日志的原子事务。请单写者、离线构建后发布；快照切换与故障恢复是生产前的工程工作。
- kind 挂载控制的是资源范围。用户授权与租户隔离属于部署与宿主。

## 文档

- [完整规格](resourcify.md)：八条不变量、五条 serve 规则、分层，以及每条边界背后的理由
- [技术说明](技术说明.md)：一次完整应答的路径与实例
- [外部系统协作契约](docs/external-systems.md)：资源命中之外宿主还必须核查什么
- [工程评审](docs/project-review.md) 与 [`docs/review-check.mjs`](docs/review-check.mjs)：已复现的问题与回归检查
- [示例](examples/)：可运行的 SOP 语料，以及可选的私有语料比对

## 验证

```bash
npm run build
npm run typecheck
npm test
node docs/review-check.mjs
```

测试覆盖领域规则、两种后端上的存储契约、CLI 门禁、REST、MCP 和自带示例的端到端执行。与相邻实现的交叉一致性检查在 `CCAAS_RESOURCE_CORE` 或 `BOOK_MCP_RESOURCE_CORE` 指向它们时运行，否则跳过。

## 许可

[Apache-2.0](LICENSE)
