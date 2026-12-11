# 变更记录

本仓库的四个包共用一个版本号，一并发布。

## 兼容性策略

**1.0.0 之前允许破坏性变更**，但每一次都必须写进本文件。

这条自由有一个例外。以下三项从现在起就是契约，不随版本放宽：

| 契约 | 为什么 |
|---|---|
| `ulid()` 生成的 id | 一次生成、永不复用。消费方保存的每一条引用都依赖它 |
| `fingerprint()` 的计算 | 消费方保存了具体的指纹值，算法一变，整库被判定为已修订 |
| key 的拼接与分隔符 | 位置一变，既有引用会解析到另一条真实存在的资源，而不会报错 |

版本号救不了已经存在的数据。这三项有三份独立实现（本仓库、ccaas、book-mcp），一致性由 `test/conformance.test.ts` 保证；变更需要三份同时迁移，代价与版本号无关。

指纹算法的版本记录在注册表清单的 `fingerprintVersion` 中，不写进指纹的值。值上的版本前缀要与迁移命令、旧格式读取策略、`external` 指纹的处理一并落地，不单独引入。

## 0.1.0（2026-12-11）

首次发布到 npm。下面各节是相对于此前从源码使用的开发版本的变更；用开发版本建过注册表的，按“破坏性变更”迁移。开发版本的内容见本文件末尾的“开发版本”一节。

### 破坏性变更

- 读取默认与日期无关。`resolve`、`view`、`get` 不给 `asOf` 时，登记的取代立即成立，生效期只作为描述返回，不再按当天判断尚未生效（`notYetEffective`）、已过期（`retiredWithoutSuccessor`）或继任者尚未生效（`pendingSuccessor`）；警示的 `from` 同样只在给出日期时比较。`asOf`（CLI `--as-of`）只指生效时间，必须显式给出，给出时行为与此前相同。`CurrentView.asOf` 改为可选；`today` 不再导出。
- 删除 `latest-effective`：冲突一律交由人工裁定，框架不按生效日期选出一条。`Companion` 删除 `resolvedBy`、`supersededByPolicy`、`policyWinner`；`ResolvedRef.conflict` 只剩 `with`，带 `conflict` 一律计入 `needsAttention`；`CompanionContext.conflictPolicy` 与自述中 kind 的 `conflictPolicy` 删除。`kinds.json` 声明 `conflictPolicy: "latest-effective"` 时整份拒绝并提示删去，`none` 照常接受。
- 更正即新版本，不再新建 `correctedBy`：裁定动作 `correctedBy` 被拒绝，`Decision.action` 删除这一取值；提案的 `correct` 模式受阻并提示改用 `revise`。既有数据中的 `correctedBy` 关系照旧读出。
- 入口层拆为插件包 `@kedge-agentic/resourcify-findability`，命令 `entry …`（含 `entry find`）、`findability …` 挂在它下面，另增 `findability audit`。`add`、`capture` 留在核心。数据位置不变（`coverage.json`、`entry/nominations.json`、`entry/adopted.json`、`entry/misses.jsonl`、`_derived/entry.json`），既有注册表声明插件即可：`resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-findability`。
  - 核心删除：`Store` 的 `nominations`、`adopted`、`layer`、`coverage`、`misses`；`Registry.find`；`domain/findability`、`app/findability` 的导出（改用插件的 `openFindability(ctx, registry)`、`buildLayer`、`evaluate` 等）。
  - 核心 `describeRegistry` 不再带 `layer`、`coverage`、`misses` 与 `queues.contentNominations`；`audit` 不再带 `misses`、`coverage` 与队列。MCP、REST、dsh 的自述与审计照旧带出，放在 `findability` 字段下（插件的 `describeFindability`、`findabilityAudit`）。MCP 的 `find` 工具、search/fetch 外壳与 REST `GET /find` 改为依赖该包。
  - `resourcify init` 不再创建 `coverage.json`。`resourcify demo` 的入口层与未命中部分由 `--plugin @kedge-agentic/resourcify-findability` 补写；`SeedResult.misses` 删除。
  - 变更提案的 `adopt` 类条目改为依赖该包。
- 事实库拆为插件包 `@kedge-agentic/resourcify-facts`，命令 `kg …`、`nominate …` 挂在它下面，另增 `kg audit`。数据位置不变（`kg/store.json`、`_pending/facts.json`），既有注册表声明插件即可：`resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-facts`。
  - 核心删除：`Store.kg`、`Store.factQueue`；`Registry.facts`、`currentValue`、`nominations`、`nominate`（改用插件的 `openFacts(ctx, registry)`）；`domain/facts`、事实候选（`isNomination`、`sortNominations`、`sweepMentions` 等）与 `app/facts` 的导出。`isIsoDate` 留在核心。
  - 核心 `describeRegistry` 不再带 `facts` 与 `queues.factNominations`；`audit` 不再带 `expiredFacts` 与 `queues.factNominations`。MCP、REST、dsh 的自述与审计照旧带出这些内容，放在 `facts` 字段下（插件的 `describeFacts`、`factAudit`）。
  - `unfiled`、`describeRegistry`、`audit` 增加第三个参数 `{ referenced }`：核心之外的用途（充当事实证据）由调用方传入。核心命令 `inbox`、`describe` 不加载插件，只充当事实证据、没有带出警示的原件会列为未归档。
  - `resourcify demo` 只写核心内容；`--plugin <包>` 声明插件并由插件补写它那一部分（插件契约新增可选的 `seed`）。`SeedResult.facts` 改为 `extra`。
  - `Blocked` 带 `blocked: true`，CLI 据此识别插件抛出的需要人工裁定的错误（如 `FactConflict`），不再按名称硬编码。
- 核心导出 `domain/version`（`VersionRecord`、`isVersionId` 等）。
- 版本历史进入核心。对象 id 永久不变；条目记录的任何变化（内容、标题、出处、来源、key，包括回退到旧内容）都产生一个新版本，版本 id 为 `ver_` 加 ULID，不透明。历史写在 `<kind>/history.jsonl`，只追加、不修改，是事实之源；条目文件是现行视图，条目带 `version` 字段。存储层统一记录，调用方传入的 `version` 被忽略。旧注册表首次写入时补记现有条目（`backfill: true`）。
- `EntriesDoc.write` 的第二个参数改为 `{ extractorVersion?, at?, batch? }`，返回 `{ shards, versions }`；`upsert` 同样接受选项，返回值增加 `version` 与 `recorded`；新增 `history(id?)`。
- 变更记录中新版本写作 `what: "version"`，带 `version`、`previous`、`scope`（`added`、`content`、`metadata`）。`added`、`fingerprint` 不再新写。`diffEntries` 删除，改用 `versionChanges`。对账判为「未变」而元数据变化的条目，此前被静默覆盖，现在记为 `metadata` 版本。
- 引用写作 `ref://<kind>/<id>?v=<版本 id>`；不以 `ver_` 开头的 `v` 按旧写法视为指纹，继续接受。`resolve` 结果增加 `version`（现行版本 id）；`changed` 由 `true` 改为 `"content"` 或 `"metadata"`；引用的版本不在该对象历史中时带 `versionNotFound`，计入 `needsAttention`。
- 索引 TSV 增加第 5 列 `version`。已有索引在下一次 `index build` 时补上。
- 新增 `Registry.history(id)`、`Registry.version(id, version)`，CLI `history <id>`、`get <id> --version <版本 id>`，MCP 工具 `history`，dsh 工具 `resourcify_history`。search/fetch 外壳的 `url` 改写版本 id。
- 核心收缩为「描述资源与维护版本」，其余能力拆为插件包，挂到 `resourcify` 命令下。插件由注册表清单 `resourcify.json` 的 `plugins` 声明（`resourcify init --plugin <包名或路径>`），核心不引用任何插件。插件的命令首词与核心或其他插件重复时整体加载失败。
- REST 门面移出核心，成为插件 `@kedge-agentic/resourcify-gateway`。`resourcify serve` 需要先在清单中声明该插件；`serve`、`handle`、`ServeOptions` 不再由核心导出，改由该包导出。
- 变更提案移出核心，成为插件 `@kedge-agentic/resourcify-proposals`（`resourcify proposals`）。`propose`、`decideProposal`、`applyItem` 等不再由核心导出。提案仍保存在 `_pending/proposals.json`，既有注册表无需迁移。REST、MCP、dsh 的提案接口改为依赖该包。
- 类型声明迁移不再作废未决提案，`MigrationPlan.supersedes` 与 `MigrateResult.superseded` 删除。提案生成时记下所涉资源种类的声明摘要，接受时声明已经改变的项受阻。
- `audit` 的队列不再统计提案（`queues.proposals`、`pendingItems`、`oldestProposalAt` 删除）。未决提案用 `resourcify proposals` 查看。
- 裁定动作 `retire` 改为表示废止且无替代：记入 `marks.json` 的 `noSuccessor`，所属容器被整体取代时这一条不再继承，读取时返回 `retired`。随容器取得答案的子项改用新动作 `inherit`；没有任何一级容器被取代时 `inherit` 被拒绝。`resourcify retire` 不给替代者时同样记为废止且无替代。已有数据中没有 `noSuccessor` 标记的已注销条目，仍按容器继承。
- 事实的区间冲突改为抛出 `FactConflict`（列出对端事实 id），消息改为中文：与更晚事实重叠的补录、同一天两项有效事实。CLI 以退出码 2 结束（此前为 1），REST `GET /kg/facts` 返回 409 `CONFLICT`（此前为 500）。
- 警示增加 `from` 与 `fact`：查询日期早于 `from` 时伴随信息与 `resolve` 不返回这条警示，此前对任何查询日期都返回。`kg sweep` 产生的候选自动填入；`nominate --type advisory` 增加 `--from`、`--fact`，`advise` 提案的载荷同样接受这两项。已有的警示没有 `from`，行为不变。
- 已注销的条目保留最后一次的 key，这个位置之后可以由新条目占用：提交时 V01 只在现行条目之间检查位置冲突（此前编号重排后提交必然失败）；`validateKind` 增加第五个参数 `retired`；`indexEntries` 增加第二个参数 `isRetired`，同一位置上有现行条目时按位置查找取现行的那一条。
- 对账的无法配对增加原因 `moved`：位置仍在、指纹不同，而旧指纹出现在新批的另一个位置上（疑似编号重排）。这样的条目不再按修订处理，停止写入，交由人工裁定；`keep` 确认按位置配对，`supersededBy` 指向内容的新位置。`Discrepancy` 与 `PendingItem` 增加 `seenAt`，旧批缺失的条目同样带上同一指纹在新批中的位置。 待裁定清单在 `moved` 项的邻近条目中列出该位置上的新记录（状态为「位置相同、内容不同（待裁定）」），邻近条目按 key 排序。
- `resourcify resolve` 的退出码另外覆盖三种现行但需要处理的情况：引用写的 kind 与实际不符（`kindMismatch`）、冲突未裁定、在查询日期尚未生效；取代链成环同样以 2 结束。此前这几种情况以 0 结束，流水线会放行。判定抽成 `needsAttention`（由 `domain/ref.ts` 导出）。
- 单元没有自己的生效期时，读取来源记录的 `validity`（protocol.md 原本就这样规定，此前没有实现）。`--as-of` 早于继任者来源的施行日期时，单元返回 `current` 与 `pendingSuccessor`，此前返回 `superseded`。来源的 kind 不在挂载范围内时也读取生效期。伴随信息增加 `validityVia` 与 `validityConflict`；`CompanionContext` 增加 `sourceValidity`；导出 `validityOf`。
- `resolve` 的结果增加 `inherited: { via }`（经由容器继承的取代）与 `advisory`（警示）。带警示时 CLI `resolve` 以退出码 2 结束。
- 字段声明的 `format`、`content` 改为 `forms: [{ format, content?, derived? }]`：一个单元可以有几种表现形式，例如图像文件与模型写的文字说明。旧写法注册时整份拒绝，并提示改法。同一种单元只能有一组 `forms`。`unitContent` 返回第一种非派生的形式；新增 `unitForms`；search/fetch 外壳的 `metadata.content` 改为 `metadata.forms`。验收 V09 按每种形式检查，派生的形式缺值只警告；新增 V10，检查派生标记与 `provenance` 是否一致、指纹是否包含派生的形式。
- REST `POST /fingerprints` 由 `POST /resolve` 替代：请求体为 `{ refs, asOf? }`，每条引用返回五种状态之一（`current`、`superseded`、`retired`、`not-found`、`out-of-scope`），内容在引用之后改过时带 `changed`。见 [protocol.md 的「引用」](docs/reference/protocol.md#引用)。
- REST `GET /keys/<key>` 必须带 `?kind=<kind>`，缺少时返回 400。key 只在 kind 内唯一。未命中的正文改为 `{ result, kind, key }`，范围外的 kind 返回 `out-of-scope`。新增库 API `Registry.getByKey(kind, key)`。
- REST `GET /entries` 按 kind 再按 key 排序，`nextCursor` 改为 `<kind>/<key>`；`limit` 不合法时返回 400。
- 给出挂载范围但为空列表（如 `--kinds ,`）时报错，不再当作「全部」。影响 `openRegistry`、`propose`、`listProposals`、CLI 的 `--kinds`、REST 与 MCP 服务。
- `CompanionContext` 的 `byKey` 改为 `entries`（`indexEntries` 的结果）与 `containerKinds`；`directChildren` 增加第三个参数 `containerKinds`。祖先继承与直接下级只在容器 kind（段位是本 kind 段位真前缀的 kind，以及本 kind）中按「kind + key」查找。
- `Closure` 增加 `ambiguous`；`Supersession` 增加 `cycle`、`ambiguous`。环不再静默截断，同一条目的多个继任者不再取最后一条。伴随信息增加 `ambiguousSuccessors`，视图条目增加 `alsoReplaces`。
- 现行视图中，继任者在查询日期尚未生效时显示原条目，此前原条目被移除。
- `decide` 的第六个参数改为 `{ at?, mintedIds? }`；`Decision` 增加 `id`。`supersededBy` 拒绝不存在的目标、成环与第二个继任者；新批内的位置冲突只接受 `skip`，不再按 key 回查注册表。
- `Reconciliation` 增加 `kept`；`reconcile` 增加第四个参数 `keep`。`Marks` 增加 `kept`。
- `marks.kept[id]` 增加 `staging`，`PendingFile` 增加 `stagedFingerprint`。keep 只对裁定时那一批 staging 有效；没有 `staging` 的旧 keep 视为已失效，对应条目重新进入队列。旧批位置冲突上的 keep 要求同一份裁定注销其余各条。
- `SourceAddResult` 的 `existing` 分支增加 `edges`。
- `find` 与 `evaluate` 增加可选参数 `status`：按材料用词扫描时跳过已注销条目。
- 删除未使用的导出 `PROVENANCE_VALUES`。
- 容器关系改由 `fields` 推出，不再按段位名称推断：A 声明了以 B 为单元的字段，A 才是 B 的容器（可传递）。祖先继承（S3）与现行视图的直接下级（S4）随之改变。**依赖旧推断的实例必须给容器 kind 补上 `fields` 声明**，否则阶段被取代时步骤不再继承，`view` 也列不出步骤；SOP 示范与 `demo` 已经补上。`StructuralPosition.segments` 的名称此后只用于报错与文档。

- 插件同样遵守核心的原则，以下修正改变了插件的行为：
  - 事实库：`currentValue`、`kg facts`、扫描与审计不给 `asOf` 时与日期无关，取登记的最新值并报告其生效日期；给出 `asOf` 时取那一天生效的值。审计增加 `unresolved`，扫描增加 `skipped`：无法判断的条目显式列出。
  - 提案：Agent 提交的 `assert-fact` 不再自动写入事实库，一律等人裁定；`correct` 模式被拒绝；`retire` 项的载荷缺少 `basis` 且没有 `why` 时被拒绝。
- 核心不再解释插件的声明。`KindSpec` 接受插件自己的键；核心只校验 `CORE_SPEC_KEYS`。`assertsOf`、`mentionKindsFor` 移到事实库插件，新增 `resourcify kg kinds [--json]`。`describe` 不再打印「设立事实」与「参与反查」；`source add`、`commit` 不再提示外部契约。
- 版本核对按记录比较。`resolve` 记下被引用那一版的完整记录，现行记录与它相同时不带 `changed`，即使版本 id 更新（例如改动后又改回）。此前只比较指纹。
- 注销与取代必须写理由。`resourcify retire` 必须给出 `--basis`；裁定中 `retire` 与 `inherit` 必须填写 `reason`，与 `keep` 相同；`supersededBy` 必须填写 `basis`（也接受 `reason`）。写不出理由时选 `skip`。
- 提案在进入队列之前被整份拒绝时抛出 `ProposalRejected`（带 `code`）。REST 据此返回 400（范围外为 404），正文 `{ code: "REJECTED", reason, message }`，不再是 500。
- 对账复用已注销条目留下的位置时，`reconcileStaged` 返回 `reused`，CLI 打印线索，待裁定文件增加 `_reports` 段。线索不阻塞提交。
- 接入方式只暴露已声明的插件：
  - MCP：七个核心工具始终注册；`find`、`current-value`、`proposals` 与 `propose` 只在清单 `plugins` 声明对应插件时注册。search/fetch 外壳在未声明入口层插件时启动失败。
  - dsh：八个核心工具始终注册，插件工具按声明注册，系统提示词只提到已注册的工具。
  - REST：插件路由未声明时返回 404，正文 `code` 为 `PLUGIN_NOT_DECLARED`；`/describe` 与 `/audit` 只合并已声明插件的部分；`resourcify serve` 启动时的路由清单只列已声明插件的路由。
  - 核心导出 `declaredPackages(root)`：把清单中的插件声明（包名或相对路径）解析为包名。三个接入方式共用它，不再各自解析清单。
- REST 增加 `GET /history/<id>` 与 `GET /entries/<id>?version=<版本 id>`，经 REST 接入的消费方也能取回被引用的那一版。版本不在历史中时 404，正文 `result` 为 `version-not-found`。
- REST：请求在 HTTP 解析层被拒绝时（如 URL 中有未编码的中文）返回带类型的 400 正文 `{ code: "BAD_REQUEST", message }`，不再是空的 400。

### 资源描述

- `kinds.json` 的 kind 可以声明 `fields`：这一种条目有哪些字段可以取到，每个字段的单元 kind、说明、格式、粒度标签、定位方案（闭表）与内容位置。单元按 key 前缀归属到资源，只比较 key 的取值。见 [registry-format.md](docs/reference/registry-format.md#资源描述-fields)。
- `describe <资源 id>` 给出资源描述；`list <资源 id> <字段>` 分页列出字段下的单元。CLI、REST、MCP、dsh 同时提供。取不到时返回 `not-described`、`no-such-field`、`not-found`、`out-of-scope` 之一。
- 单元的定位值写在 `sources[].locator`。验收增加 V08（定位值形状）与 V09（`content` 位置上有值）。`page-rect` 可以写一个矩形 `rect`，也可以写几个矩形 `rects`。页面上的文字单元用 `page-quote`：页码加原文，原文取自 `content`，前端搜索并高亮，不记录坐标。
- `get` 与 `getByKey` 的结果增加 `containers`：各级容器 `{ kind, id, key, title }`，由近及远，供 Agent 向上移动。容器 kind 由 `fields` 声明得出，挂载范围外的容器不列出。REST、MCP 资源、dsh `resourcify_get`、search/fetch 外壳的 `metadata` 同时提供。
- 字段的单元必须逐条登记；没有「只报数量」的字段。
- `resourcify-mcp --shell search-fetch` 只暴露 `search` 与 `fetch`，供只接受这两个工具的客户端接入。

### 引用

- 文档引用资源的写法定为 `[名称](ref://<kind>/<id>?v=<版本 id>)`，新增 `parseRef`、`formatRef`、`formatRefLink`。
- 新增 `Registry.resolve`，在 CLI（`resourcify resolve`）、REST（`POST /resolve`）、MCP（`resolve`）、dsh（`resourcify_resolve`）上提供，用于一次核对一份文档中的全部引用。
- `resolve` 与现行视图使用同一组规则：只把查询日期已生效的继任者当作取代（尚未生效时本条仍为 `current`，带 `pendingSuccessor`）；生效期已过且没有替代时为 `retired`；冲突带 `conflict`（对端、是否按策略裁定、选中者）；继任者不在挂载范围时带 `successorOutOfScope`。`asOf` 写法不对时整次调用失败。
- 修正：挂载范围不包含容器时，经由容器继承的取代仍报 `superseded` 并带 `successorOutOfScope`，不再报为 `retired`；未知命令在标准错误中提示可能是未声明的插件命令；入口层插件的 `not-found` 理由只在有覆盖声明时才说“在覆盖范围内”。
- 修正：`migrate` 不再重算原件的字节指纹（`provenance.fingerprint` 为 `derived`），只改 key 的迁移记为 metadata 版本；引用中含空白时报形状不对；`changes --since` 按时刻比较；`describe` 只在存在既有更正关系时显示其数目；裁定记录写入 `retire` 的 `from`。
- 废止且无替代可以记下生效日期：裁定的 `retire` 与 `resourcify retire` 接受 `from`（`--from`）。显式给出 `--as-of` 且早于这一天时，这一条仍为 `current`，带 `pendingRetirement`，现行视图也保留它；不给日期时注销立即成立。
- `explore` skill 说明如何核对已有引用、如何在文档中写引用。

### 修正

- `audit` 不再把尚未生效的事实报告为「有效期已过」。此前预先登记的任免（生效日在审计日之后）会被误报。
- `connect` 从源码仓库运行时打印本仓库构建产物的路径（MCP 用 `node <路径>`，dsh 用 `link:<路径>`）。包尚未发布到 npm，此前打印的 `npx` 命令照做会失败。
- README 重写：先说明解决的问题与示范，再给接入方式与概念。快速上手改为从源码安装，示范命令带 `--lang`。旧引用的 id 从 `resourcify changes` 中取。
- `keep` 保留为现行条目：此后对账把它原样带入，不再判为无法配对，提交时不丢失。
- 受阻轮次记下的 key → id 只保存新增条目，恢复时跳过已登记与已注销的 id。已注销的 id 不再带着新内容复活。
- 文件写入改为临时文件加 rename；条目与索引目录先完整写入再切换，切换中断时读者读取上一份完整内容。`commit` 按「变更记录（带批次标识）→ 条目 → 闭包 → 清空 minted」的顺序执行，中途失败时重新执行即可恢复，变更记录不重复。
- 所有写入用例在写锁内执行（`withLock`）。接管失效锁时先取得 `_lock.takeover`，并核对锁文件仍是判定失效的那一把，不会删除别人刚取得的锁。
- `reconcile --apply` 的注销与取代、`source add --supersedes` 都写入 `status` 变更记录。
- `source add --supersedes` 先写状态再建索引，被取代的旧版不进入索引。
- 注销与取代的五条写入路径（`source add --supersedes`、`reconcile --apply`、`retire`、提案的 `supersede`、`add` 改写）统一写入 `status` 变更记录并重建已有的索引。此前提案的 `supersede` 与 `add` 改写不写变更记录、不刷新索引，`reconcile --apply` 不刷新索引。
- `add` 改写时，原件仍被另一条条目引用则不取代它；取代关系在写入条目之前核对，不会给同一份原件第二个继任者，也不会成环。
- `source add` 中途失败后用同一输入重试，补齐缺少的取代关系、注销状态、变更记录与索引。此前重试直接返回「已登记」，缺少的部分不会再补上。
- 变更记录末尾不完整的一行（追加时崩溃）在读取时被忽略，下一次追加前截掉；中间行损坏仍然报错。此前一行残缺会使所有提交与变更查询失败。
- 写锁的创建改为先写临时文件再 `link`，读者不会看到空的锁文件；空的或不完整的锁文件视为被持有。释放、接管与清理接管标记都先改名再核对内容，不删除其他写入者的锁。
- 条目目录与索引目录整体替换时，并发读取前后比对目录 inode，遇到 ENOENT 或目录被换掉时重读，不再报错，也不会读到两个版本混在一起的内容。
- `connect` 打印的命令按 shell 规则给每个参数加单引号，dsh 配置中的 `registry` 写成带引号的字符串。路径含空格或单引号时照做不再失败。

## 开发版本（未发布到 npm）

只能从源码使用，没有发布到 npm。

### 注册表

- `init` 创建一份注册表并设为激活，写入起步模板（`source` 与 `note`）、空的覆盖声明与清单。对已经是注册表的目录只补写清单，不触碰类型声明与数据。
- `registry list` 与 `registry use` 列出与切换。名称只是 `registries/` 下的目录名，不是另一套概念。
- 注册表的解析顺序：`--registry`（名称或路径）→ `$RESOURCIFY_REGISTRY` → 当前目录本身 → `./registry` → 当前激活的一份。当前目录只认清单，不认裸的 `kinds.json`：类型声明可以出现在任何地方，仅凭它认定当前目录会指向错误的位置。
- 写入类命令在运行之前把目标注册表打印到 stderr。
- `resourcify.json` 清单记录存储后端与指纹算法版本。**没有清单的注册表照常工作**，按第 1 版处理。
- `demo` 一条命令建出带内容的示范注册表，中英两套语料（`--lang zh|en`）。语料由程序化的种子生成，每次真正跑一遍流水线，因此不会随实现演进而失效。两套结构相同、内容独立，不是互为译文：中文语料的 key 中含中文段值，直接翻译会改变 key 与指纹。
- `describe` 自述：结构、关系、事实库及其设立方与反查范围、入口层、覆盖声明、队列深度、未归档材料。
- `connect` 打印宿主的接入配置。**只打印，不写入宿主的配置文件。**

### 人工单条写入

- `add` 先把正文登记为不可变的原件，再由它派生出条目。同一个 key 再次写入是修订，条目的 id 不变，而此前那一次捕获被本次取代并注销，仍然按 id 取得到。事实与警示的证据因此始终指得回当时的原话。
- `retire` 显式注销一条条目。不再进入索引，仍然按 id 取得到。
- 两者走增量写入路径，只重写受影响的那一个分片。这条路**仅供人工单条写入**，抽取器的批量产出仍然先清空再写入，边界由 `test/layering.test.ts` 钉死。

### 变更提案

- 十五种变更模式的闭表。Agent 只能从中选择，遇到无法归入的情况必须停止并报告。
- **自动与否取决于产出方，不只取决于来源等级。** 来源等级描述的是材料，不是提取者的可靠性。Agent 产出的取代、更正、注销与警示一律不自动接受。三个门面都把产出方固定为 `agent`，它不是参数。
- 可自动接受的项在产出时立即应用，提案只保留无法自动决定的部分。响应本身就是通知面。
- 接受一项时对照当前状态重新比对基线，不一致的项标记为受阻。**缺了这一条，两份依据同一版内容生成的提案先后接受时，前一次修改会被静默覆盖，而其余检查全部通过。**
- 提案持久化，重启之后仍然列得出来。全部处理完毕后归档为决定记录并移出未决列表。
- 写入安全：单写者锁（带失效接管）、项的稳定 id、已应用项的标记因而重试跳过。效果本身也做了幂等，因为标记的写入同样可能失败。

### 定期审计与迁移

- `audit` 回答「有哪些事等着决定」：未归档聚类、段位不足、未命中聚类、队列深度、过期事实、覆盖缺口、适用性提示。聚类阈值为 2，出现一次先不提。只读，不自动运行。
- `inbox` 列出未归档材料，`inbox dismiss` 明确决定不建模。该清单只代表「零派生产物」，不是完整性检查。
- `migrate` 变更一份已经发布的类型声明。先出计划再应用。**id 在任何一级迁移中都不改变**；改前缀被禁止。段数变化时新的段值无法由框架推断，必须逐条提供。应用之后涉及该资源的未决提案整批作废。

### 门面

命令行、REST、标准 MCP、DeepSeek Harness bundle 四者共用同一条读取路径，挂载范围只在那里判断。后三者各提供九个工具：`find`、`get`（MCP 为 `resource://` 资源）、`view`、`current-value`、`nominate`、`describe`、`audit`、`inbox`、`proposals`、`propose`。

### 九个 skill

`model-scenarios`、`add-kind`、`migrate-kind`、`ingest`、`reconcile`、`import-doc`、`record-change`、`explore`、`curate-entry`。每个只调用 `resourcify` 命令行，不使用任何宿主专有特性。

### 一次独立审阅查出的十二处问题，全部已修

发布之前做了一次外部模型的独立审阅，重点是「数据看起来正常、不报错、既有检查也不告警」这一类。以下各条都补了两侧样本：

| 问题 | 后果 |
|---|---|
| `add`/`revise` 缺少 `base` 时直接放行 | 一条不带基线的提案可以静默改写既有条目。改为由模式声明意图：`add` 要求位置未被占用，`revise` 要求带指纹 |
| 挂载范围不约束提案 | 受限的调用方可以写入它看不见的资源。四个提案接口全部接受范围，范围外整份拒绝 |
| 闭表没有运行时校验 | 拼错的模式写进文件后从查询中消失，接口却返回成功 |
| 锁的取得不是原子的 | 两个进程可同时判定锁不存在而双双写入。改用独占创建 |
| 释放锁不核对持有者 | 被接管的旧持有者退出时会删掉新持有者的锁 |
| 归档先移出未决列表再留档 | 两次写入之间崩溃会让提案在两处都不存在，而效果已生效 |
| `retire` 与入口层采纳会重复追加 | 崩溃后重试产生重复的关系与采纳记录 |
| 迁移中只改 key 时不重算指纹 | 指纹口径含 `key` 时留下一批按旧 key 算出的值 |
| `lastOptional` 被归为安全变更 | 放宽会产生指同一位置的两个 id，收紧会留下解析不了的 key |
| 指纹口径改为 `external` 时假装重算 | 计划声称全部重算，实际保留旧值 |
| 计划与应用之间没有基线 | 其间新增的条目会以旧形状的 key 留在新声明下 |
| 自述与未归档清单泄露范围外数量 | 关系只看一端、实体个数、入口层与候选都未按范围过滤 |

### 对此前直接依赖本仓库的消费方

发布之前，ccaas 与 book-mcp 通过 `file:` 路径直接引用本仓库。以下变更对它们是破坏性的：

| 变更 | 需要做什么 |
|---|---|
| `Store` 端口新增 `manifest`、`proposals`、`dismissed`、`rejections`、`lock()`、`declareKinds()` | 自行实现的存储后端需要补齐这些成员。契约测试 `test/store.test.ts` 是完整清单 |
| `EntriesDoc` 与 `IndexDoc` 新增 `upsert` | 同上。批量路径的 `write` 语义不变 |
| `handle()` 的第一个参数改为 `Context` | 直接调用 REST 处理函数的代码需要先 `openContext(root)` 再传入 |
| 命令行不再默认使用 `./registry` | 该目录不存在时会落到当前激活的注册表；显式传 `--registry` 的调用不受影响 |
| 起步模板的 `source` 段位增加可选的末段 | 只影响 `init` 新建的注册表，已有的不变 |

身份三要素（id、key、指纹）的算法没有变化，因此已有数据不需要迁移。
