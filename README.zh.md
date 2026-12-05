# resourcify

[English](README.md) | 中文

resourcify 把规程、SOP、教材、手册这类已有材料转换成 AI Agent 能可靠引用的资源。材料改版以后，已发出的引用仍然有效，并且指向现行内容。

开发者预览版 · 尚未发布到 npm，从源码安装 · Apache-2.0 · Node.js 20.19 及以上 · 核心包没有运行时依赖

## 它解决的问题

一个客服 Agent 按退款规程作答，在工单里引用了「受理阶段第 1 步」。三个月后规程改版，「受理」阶段改名为「初审」，步骤也重新编排。

| 情况 | 常见做法的结果 | resourcify 的做法 |
|---|---|---|
| 材料里改了一个错字 | 按内容哈希生成的 id 全部变化，所有引用失效 | id 不变，只有表示内容的指纹变化 |
| 新版重组了流程 | 重新切分后覆盖旧数据，旧引用指向另一条内容，不报错 | 新旧对不上的条目暂停写入，由人确认「新的初审阶段取代旧的受理阶段」之后才发布 |
| Agent 读取旧引用 | 照常返回旧步骤，Agent 按作废的流程作答 | 同一次返回中给出「已被取代，应改用 ……」 |
| 问到材料没有覆盖的事 | 返回空结果，Agent 转而凭自己的知识作答 | 返回 `not-covered`，与「覆盖范围内没找到」（`not-found`）区分 |

这四种错误的共同点是：错误答案与正确答案在数据上看不出区别，没有任何检查会报警。resourcify 把它们变成显式的状态。

## 三分钟看效果

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
npm install -g ./packages/libs-core/resourcify    # 得到 resourcify 命令

resourcify demo --lang zh                          # 建一份示范注册表：客服退款规程的两个版本
```

用客户的原话找到内容：

```console
$ resourcify entry find '客户说钱退不回来'
via alias · 3 条
stg_01M928FQV8CSW9AN8AGN1R1D0D	跨境退款/初审	初审
sop_01M928FQVE0Y0PZBYW012J1NFS	跨境退款/初审/01	核对订单号、收款账户与下单账户是否一致。
…
```

核对一条旧引用。旧版「受理」阶段已被取代，`entry find` 不再返回它的步骤，它们的 id 从变更记录中取：

```console
$ resourcify changes | grep 'added.*受理/01'
…	added	sop-step	sop_01M928FQV5H6X7D8W34TPSW853	跨境退款/受理/01
$ resourcify resolve 'ref://sop-step/sop_01M928FQV5H6X7D8W34TPSW853'
[{ "state": "superseded", "title": "核对订单号与收款账户。",
   "supersededBy": "stg_01M928FQV8CSW9AN8AGN1R1D0D", … }]
```

问一件材料没有覆盖的事：

```console
$ resourcify entry find '财务为了核对口径需要月结规则'
{ "result": "not-covered", … }
本库不覆盖这类问题，需要另找来源。不得转而依据模型自身的知识作答。
```

每次生成的 id 不同，请用 `entry find` 或 `changes` 的输出替换上面的 id。`resourcify describe` 列出注册表里有什么。

## 接入 Agent

```bash
resourcify connect claude-code      # 打印 claude mcp add 命令，不修改任何文件
resourcify connect claude-desktop   # 打印要并入 claude_desktop_config.json 的片段
resourcify serve --kinds sop-stage,sop-step --token <token>   # REST 服务
```

三种接入方式读取同一条路径，结果相同：

| 门面 | 用途 |
|---|---|
| MCP（`resourcify-mcp`） | Claude Code、Claude Desktop 等 MCP 客户端。工具：`find`、`view`、`resolve`、`current-value` 等 |
| REST（`resourcify serve`） | 宿主应用的后端 |
| DeepSeek Harness bundle | dsh 中的 Agent |

`--kinds` 决定这个实例能看到哪几种资源。受限内容放在单独的种类里，由单独的实例提供：id 前缀属于未挂载的种类时返回 `out-of-scope`，不返回 `not-found`，也不读取那条记录。

## 在文档里引用资源

```text
[核对订单号、收款账户与下单账户](ref://sop-step/sop_01M928FQVE0Y0PZBYW012J1NFS?v=168p44l)
```

- `id` 是身份，只认它。
- `v` 是引用时的指纹，可以省略。给出时，`resolve` 能报告「引用之后内容改过」。
- 名称是引用时的快照，显示时以 `resolve` 返回的 `title` 为准。

保存或显示文档时，用 `resolve`（CLI、`POST /resolve`、MCP 工具 `resolve`）一次核对全部引用。每条引用得到一个状态：

| 状态 | 含义 |
|---|---|
| `current` | 现行。继任者已登记但尚未生效时带 `pendingSuccessor` |
| `superseded` | 已被取代，`supersededBy` 给出现行的那一条 |
| `retired` | 已注销或已过期，没有替代 |
| `not-found` | 本注册表中没有这个 id |
| `out-of-scope` | id 属于这个实例没有挂载的种类 |

结果还可能带 `changed`（引用之后内容改过）与 `conflict`（与另一条冲突，需要向读者说明）。完整字段见[协议](docs/reference/protocol.md#引用)。

是否把文档中的引用改成新的那一条，由作者或 Agent 决定。resourcify 不改写文档。

## 几个概念

| 名称 | 含义 |
|---|---|
| 资源 | 一条可以被外部按 id 引用的内容：一个步骤、一节课、一条课标。它来自某份原件，对使用方只读 |
| 种类（kind） | 一类资源，例如 `sop-step`。种类声明位置由哪几段组成、哪些字段算作内容 |
| `id` | 身份，例如 `sop_01M927…`。生成一次，永不复用，不含业务信息 |
| `key` | 在材料中的位置，例如 `跨境退款/初审/01`。重新抽取时用它把新旧条目配对 |
| 指纹 | 内容的摘要。只回答「内容改过没有」，不回答「是不是同一条」 |
| 对账 | 新一批抽取结果与注册表按 `key` 配对，分为没变、改过、新增、对不上四类。有对不上的条目时停止，等人裁定 |
| 伴随信息 | 随条目一起返回的现行状态：是否被取代、生效期、冲突、警示 |
| 现行视图 | 一个容器（阶段、章节）在某一天应当照做的子项序列，由服务方组装，Agent 不自己拼接新旧步骤 |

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
- `view --as-of` 依据当前存储的内容过滤生效期，不是历史快照。

完整清单见[已知限制](docs/contributing/limitations.md)。

## 仓库结构

| 包 | 职责 |
|---|---|
| [`packages/libs-core/resourcify`](packages/libs-core/resourcify) | 核心：身份、对账、伴随信息、存储、CLI、REST |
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
