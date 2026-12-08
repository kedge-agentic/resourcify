# resourcify

[English](README.md) | 中文

resourcify 把规程、SOP、教材、手册这类已有材料转换成 AI Agent 能浏览、能可靠引用的资源。每个资源描述自己提供什么：有哪些字段，每个字段有多少单元、以什么形式提供，每个单元在原件上的位置。Agent 先读描述，只取需要的单元，再向上回到所在的章节，或者横向移到相邻的单元。材料改版以后，已发出的引用仍然有效，并且指向现行内容。

检索文本片段是这一模型的一种投影，即只有一个字段的资源。仓库附带一个 `search` + `fetch` 外壳，供只接受这两个工具的客户端使用。

## 设计原则

resourcify 是内容单元的版本登记处。它只做两件事：**描述资源**，**维护资源的版本**。

1. **被引用的每一版都取得回来。** 每个单元有永久的 id。单元记录的任何变化，包括标题或出处的变化，都记录一个不可变的新版本，版本 id（`ver_…`）不透明。历史只追加。引用同时写出两者：`ref://<kind>/<id>?v=<版本 id>`，引用写到的那一版始终可以取回。
2. **过期检出是版本的推论。** 既然知道引用的是哪一版，核对一条引用就是一次比较：仍是现行版本、正文改过、只有元数据改过、已被谁取代、已注销。这一步称为版本核对。skill 可以按 id 和版本缓存资源，使用前用 `resolve` 或索引的版本列核对。
3. **消费之后不再负责。** resourcify 不跟踪资源用在哪里，也不推送更新。引用要不要跟进、何时跟进，由业务系统决定。

这一安排与软件包登记处相同。对象 id 相当于包名，版本 id 相当于发布后不再改变的版本号，文档中的引用相当于锁文件，取代与注销相当于弃用声明。升级策略由使用方决定，与软件包的情形一样。

| 角色 | 负责 |
|---|---|
| resourcify | 描述资源；发放永久 id 与版本 id；保存历史，维护取代与注销；回答「引用的那一版是否仍是现行，不是的话现行的是哪一个」 |
| 内容负责人 | 导入新版材料，裁定新旧对不上的单元，迁移种类声明 |
| 消费方 skill / Agent | 取用资源，按 id 与版本缓存，使用前做版本核对 |
| 业务系统 | 决定引用是否跟进，以及资源之外的一切：事实、权限、查找入口 |

一个功能是否进入核心，只问一句：**它是描述资源或维护版本（含版本核对）吗？** 不是，就作为插件包挂在 `resourcify` 命令下，核心不依赖它。事实库、入口层、变更提案与 REST 服务都是这样的插件，注册表声明自己用到的那几个。理由见[设计理由](docs/rationale.md#范围描述与版本)。

开发者预览版 · 尚未发布到 npm，从源码安装 · Apache-2.0 · Node.js 20.19 及以上 · 核心包没有运行时依赖

## 它解决的问题

一个客服 Agent 按退款规程作答，在工单里引用了「受理阶段第 1 步」。三个月后规程改版，「受理」阶段改名为「初审」，步骤也重新编排。

| 情况 | 常见做法的结果 | resourcify 的做法 |
|---|---|---|
| 材料里改了一个错字 | 按内容哈希生成的 id 全部变化，所有引用失效 | id 不变，记录一个新版本，旧版本仍可取回 |
| 新版重组了流程 | 重新切分后覆盖旧数据，旧引用指向另一条内容，不报错 | 新旧对不上的条目暂停写入，由人确认「新的初审阶段取代旧的受理阶段」之后才发布 |
| Agent 读取旧引用 | 照常返回旧步骤，Agent 按作废的流程作答 | 同一次返回中给出「已被取代，应改用 ……」 |
| 问到材料没有覆盖的事 | 返回空结果，Agent 转而凭自己的知识作答 | 使用入口层插件时返回 `not-covered`，与「覆盖范围内没找到」（`not-found`）区分 |

这四种错误的共同点是：错误答案与正确答案在数据上看不出区别，没有任何检查会报警。resourcify 把它们变成显式的状态。

## 三分钟看效果

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
npm install -g ./packages/libs-core/resourcify    # 得到 resourcify 命令

resourcify demo --lang zh                          # 建一份示范注册表：客服退款规程的两个版本
```

查看一个资源提供什么，再列出其中一个字段。两次调用都不返回正文：

```console
$ resourcify describe stg_01M9A3P4QGWTN17FZFTTG07QJW
初审
  sop-stage  stg_01M9A3P4QGWTN17FZFTTG07QJW  跨境退款/初审

steps	这一阶段的操作步骤
  单元 sop-step   2 个单元   形式 text/plain @ data.text
$ resourcify list stg_01M9A3P4QGWTN17FZFTTG07QJW steps
steps（sop-step）  第 1–2 个，共 2 个
sop_01M9A3P4QSH30HJN9RWQFCAYNS	跨境退款/初审/01	核对订单号、收款账户与下单账户是否一致。
sop_01M9A3P4QSNPJRGZ0KJHPW2BVD	跨境退款/初审/02	确认是否在可退期内（自签收日起 15 日
```

`resourcify get <id>` 返回一个单元，并由近及远附带它的各级容器，Agent 据此回到所在的阶段。

再核对两条按第一版写下的引用。`changes` 列出记录过的每一个版本，id 与版本 id 从中取：

```console
$ resourcify resolve 'ref://sop-step/sop_01M9A3P4QBYX6QYRPKHXBXCAMF?v=ver_01M9A3P4QDEX0QJ53WWWQAVS0T' \
                     'ref://sop-step/sop_01M9A3P4QBWXDA6PYPAXKV8E2Z?v=ver_01M9A3P4QD1GAB20B89T9SSYYR'
[{ "state": "current", "title": "金额 ≤ 800 元由值班主管审批。",
   "version": "ver_01M9A3P4QXWY8MVZ6S5CZFBTQK", "changed": "content", … },
 { "state": "superseded", "title": "核对订单号与收款账户。",
   "supersededBy": "stg_01M9A3P4QGWTN17FZFTTG07QJW",
   "inherited": { "via": "stg_01M9A3P4Q7WYYXS72VFD35VPFQ" }, … }]
```

两条引用都需要处理，命令以退出码 2 结束。审批步骤仍是现行，但引用之后正文改过。受理步骤没有逐条对应的新步骤：它所属的「受理」阶段被「初审」整体取代，`inherited` 标明了这一点。

第一条引用写到的那一版仍然可以取回：

```console
$ resourcify get sop_01M9A3P4QBYX6QYRPKHXBXCAMF --version ver_01M9A3P4QDEX0QJ53WWWQAVS0T
{ "version": "ver_01M9A3P4QDEX0QJ53WWWQAVS0T", "scope": "added",
  "entry": { "title": "金额 ≤ 500 元由值班主管审批。",
             "data": { "text": "金额 ≤ 500 元由值班主管审批。" }, … } }
```

`resourcify history <id>` 列出一个资源的全部版本。每次生成的 id 不同，请用 `changes` 的输出替换上面的 id。`resourcify describe` 列出注册表里有什么。

用使用者自己的说法找到内容（例如 `entry find '客户说钱退不回来'`）由入口层插件提供：`resourcify demo --reset --lang zh --plugin @kedge-agentic/resourcify-findability`。

## 接入 Agent

```bash
resourcify connect claude-code      # 打印 claude mcp add 命令，不修改任何文件
resourcify connect claude-desktop   # 打印要并入 claude_desktop_config.json 的片段
resourcify serve --kinds sop-stage,sop-step --token <token>   # REST 服务
```

`resourcify serve` 由 REST 插件 `@kedge-agentic/resourcify-gateway` 提供，先用 `resourcify init --plugin` 声明。三种接入方式读取同一条路径，结果相同：

| 门面 | 用途 |
|---|---|
| MCP（`resourcify-mcp`） | Claude Code、Claude Desktop 等 MCP 客户端。核心工具：`describe`、`list`、`history`、`view`、`resolve` 等；注册表清单声明了入口层、事实库、提案插件时，另有 `find`、`current-value`、`proposals`、`propose`；单元按资源模板 `resource://{kind}/{id}` 读取，没有单独的 `get` 工具。加上 `--shell search-fetch` 时只暴露 `search` 与 `fetch` |
| REST（`resourcify serve`） | 宿主应用的后端 |
| DeepSeek Harness bundle | dsh 中的 Agent |

`--kinds` 决定这个实例能看到哪几种资源。受限内容放在单独的种类里，由单独的实例提供：id 前缀属于未挂载的种类时返回 `out-of-scope`，不返回 `not-found`，也不读取那条记录。

## 在文档里引用资源

```text
[核对订单号、收款账户与下单账户](ref://sop-step/sop_01M9A3P4QSH30HJN9RWQFCAYNS?v=ver_01M9A3P4QXZDY3MTKK4WET45R0)
```

- `id` 是身份，只认它。
- `v` 是引用时的版本 id，可以省略。给出时，`resolve` 能报告引用之后记录是否改过，引用的那一版也可以取回。不以 `ver_` 开头的旧写法按内容指纹理解。
- 名称是引用时的快照，显示时以 `resolve` 返回的 `title` 为准。

保存或显示文档时，用 `resolve`（CLI、`POST /resolve`、MCP 工具 `resolve`）一次核对全部引用。每条引用得到一个状态：

| 状态 | 含义 |
|---|---|
| `current` | 现行 |
| `superseded` | 已被取代，`supersededBy` 给出现行的那一条 |
| `retired` | 已注销，没有替代 |
| `not-found` | 本注册表中没有这个 id |
| `out-of-scope` | id 属于这个实例没有挂载的种类 |

结果还可能带 `version`（现行版本 id）、`changed`（现行记录与引用的那一版相比：正文不同为 `content`，只有标题、出处、来源不同为 `metadata`；改过又改回则不出现）、`versionNotFound`（引用的版本不在这个资源的历史中）、`inherited`（取代来自被整体取代的容器，不是逐条对应）、`advisory`（警示：条目提及的事实已经变化，例如写到的人已经离任）与 `conflict`（与另一条冲突，需要向读者说明）。任何一条需要处理时 CLI 以退出码 2 结束：不是现行、记录改过、引用的版本查不到、带警示、kind 写错，或存在冲突。完整字段见[协议](docs/reference/protocol.md#引用)。

读取与日期无关。登记的取代立即成立，生效期只作为描述返回。`--as-of <日期>` 显式询问生效时间：继任者在那一天尚未生效时报告 `pendingSuccessor`，条目本身尚未生效时报告 `notYetEffective`。它不还原旧正文，旧正文按版本 id 取回。

是否把文档中的引用改成新的那一条，由作者或 Agent 决定。resourcify 不改写文档。

## 几个概念

| 名称 | 含义 |
|---|---|
| 资源 | 一条可以被外部按 id 引用的内容：一个步骤、一节课、一条课标。它来自某份原件，对使用方只读 |
| 种类（kind） | 一类资源，例如 `sop-step`。种类声明位置由哪几段组成、提供哪些字段 |
| 字段 | 资源中可以列出和取用的一部分，例如阶段的步骤、教材的插图。字段写明单元的种类、表现形式，以及单元在原件上如何定位 |
| 表现形式 | 单元的一种表示，例如图像文件，或模型为它写的文字说明。由原件派生的形式标记为 `derived` |
| 容器 | 字段中包含另一种资源的资源：阶段包含步骤，章包含节。容器被取代时，下级单元随之继承，明确裁定为废止的单元除外 |
| `id` | 身份，例如 `sop_01M927…`。生成一次，永不复用，不含业务信息 |
| `key` | 在材料中的位置，例如 `跨境退款/初审/01`。重新抽取时用它把新旧条目配对 |
| 版本 | 资源记录的一个不可变状态，用不透明的版本 id（`ver_…`）标识。记录的任何变化都记录一个新版本，历史只追加 |
| 指纹 | 内容的摘要。只回答「内容改过没有」，不回答「是不是同一条」，也不回答「是哪一版」 |
| 对账 | 新一批抽取结果与注册表按 `key` 配对，分为没变、改过、新增、对不上四类。有对不上的条目时停止，等人裁定 |
| 伴随信息 | 随条目一起返回的现行状态：是否被取代、生效期（单元自己没有时取自原件）、冲突、警示 |
| 事实 | 材料之外随时间变化的值，例如谁担任某一职务。由事实插件记录，带有效期与证据，不写回材料 |
| 现行视图 | 一个容器（阶段、章节）现在（或在显式给出的某一天）应当照做的子项序列，由服务方组装，Agent 不自己拼接新旧步骤 |

完整定义见[概念](docs/reference/concepts.md)，设计理由见[设计理由](docs/rationale.md)。

## 用自己的材料

```bash
resourcify init                 # 建一份空注册表并设为当前
resourcify describe             # 告诉你还缺什么
```

从材料中识别边界（哪里是一个步骤、一节课）的规则由你写，放在实例的抽取器中，resourcify 只负责身份、对账、发布和读取。流程是：

1. 登记原件：`resourcify source add …`
2. 写入抽取结果：`resourcify ingest --kind <kind> --from 候选.json …`
3. 对账：`resourcify reconcile --kind <kind>`。退出码为 2 时有条目对不上，先裁定。
4. 验收、发布、建索引：`validate`、`commit`、`index build`。

完整步骤与示例见[为自己的材料建立实例](docs/guide/build-an-instance.md)和[快速上手](docs/guide/quickstart.md)。`skills/` 下的九个 `SKILL.md` 让 Agent 执行这些步骤，只在必须由人决定的地方停下。

## 当前限制

- 尚未发布到 npm。`resourcify connect` 在源码仓库中运行时，打印本地构建的路径。
- 命令行的提示信息目前只有中文。
- 写入用文件锁保证单写者。没有跨条目、索引、闭包的原子事务，请采用离线构建、验收后发布的方式。
- 挂载范围控制的是资源范围，不是租户隔离。用户授权由部署方负责。
- `--as-of` 依据现行记录按生效期取舍，不是历史快照。以前的状态按版本 id 取回。

完整清单见[已知限制](docs/contributing/limitations.md)。

## 仓库结构

| 包 | 职责 |
|---|---|
| [`packages/libs-core/resourcify`](packages/libs-core/resourcify) | 核心：身份、版本、对账、伴随信息、存储、CLI |
| [`packages/side/resourcify-facts`](packages/side/resourcify-facts) | 插件：事实库与警示（`kg`、`nominate`） |
| [`packages/side/resourcify-findability`](packages/side/resourcify-findability) | 插件：入口层与可达性评估（`entry`、`findability`） |
| [`packages/side/resourcify-proposals`](packages/side/resourcify-proposals) | 插件：变更提案（`proposals`） |
| [`packages/side/resourcify-gateway`](packages/side/resourcify-gateway) | 插件：REST 服务（`serve`） |
| [`packages/mcp/resourcify-mcp`](packages/mcp/resourcify-mcp) | 标准 MCP 服务 |
| [`packages/dsh/dsh-resourcify`](packages/dsh/dsh-resourcify) | DeepSeek Harness bundle |
| [`skills`](skills) | 九个 `SKILL.md` |

开发与验证：

```bash
npm run build && npm run typecheck && npm test
node scripts/review-check.mjs && node scripts/check-links.mjs
```

代码结构与提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)，逐版本的变化见 [CHANGELOG.md](CHANGELOG.md)，文档索引见 [docs/README.md](docs/README.md)。

## 许可

[Apache-2.0](LICENSE)
