# 命令行

```
resourcify <命令> [参数] [--registry <名称或路径>]
```

需要人工处理的信息输出到 stderr，结果输出到 stdout。

## 注册表的解析顺序

`--registry` 同时接受名称与路径。名称只是 `~/.kedge-agentic/resourcify/registries/` 下的目录名。

| 次序 | 来源 | 说明 |
|---|---|---|
| 1 | `--registry <名称或路径>` | 取值不含路径分隔符且 `registries/<名称>` 存在时按名称解析，否则按路径处理 |
| 2 | `$RESOURCIFY_REGISTRY` | |
| 3 | 当前目录本身 | 目录中有 `resourcify.json` 时生效。**只认清单，不认裸的 `kinds.json`**：类型声明可以出现在任何地方，仅凭它认定当前目录会指向错误的位置 |
| 4 | `./registry` | 仅当该目录确实存在。项目内的既有约定，裸的 `kinds.json` 也算 |
| 5 | 当前激活的注册表 | 由 `registry use` 设定，记录在 `~/.kedge-agentic/resourcify/config.json` |
| 6 | 都没有 | 提示运行 `resourcify init`，以退出码 1 结束 |

第 3、4 条排在第 5 条之前，理由与 git 相同：站在一个项目里，命令就应当作用于这个项目。

**写入类命令在运行之前把目标注册表打印到 stderr。** 解析链中「当前目录」与「当前激活的一份」并存，两者并存正是「提交到了错误的注册表」得以发生的条件，因此这一行必须在执行之前出现。写入类命令都在注册表的写锁内执行：另一个写入者持锁时以退出码 1 结束并说明持有者；超过十分钟未释放的锁视为失效，可以接管。`$RESOURCIFY_HOME` 可以改写使用者一级的配置目录，测试与多套环境并存时需要。

退出码：

| 退出码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 用法错误或数据错误 |
| 2 | 需要人工处理：对账存在无法配对的条目、空结果、评估指标下降、提交被检查拦下、`get` 或 `view` 未命中 |

## 注册表

| 命令 | 说明 |
|---|---|
| `init [--name <名称>] [--path <目录>] [--template note\|empty]` | 创建一份注册表并设为激活。写入起步模板的类型声明与清单；`--plugin <包名或路径>` 可以重复，把插件写入清单的 `plugins`。目录已经是注册表时只补写清单，不触碰类型声明与数据 |
| `registry list` | 列出已知的注册表，`*` 标出当前激活的一份 |
| `registry use <名称或路径>` | 切换当前激活的注册表。目标不是注册表时以退出码 1 结束 |
| `demo [--lang zh\|en] [--name <名称>] [--reset]` | 创建一份带内容的示范注册表。语料由程序化种子生成，每次真正跑一遍流水线，因此不会与实现脱节。`--reset` 重建并丢弃在其上做过的改动 |
| `add --segment <值> … (--text <正文> \| --file <路径>) [--kind note] [--title <标题>] [--source-kind source]` | 人工写入一条。先把正文登记为不可变的原件，再由它派生出条目。同一个 key 再次写入是修订，条目的 id 不变；此前那一次捕获的原件被本次取代并注销，仍然按 id 取得到 |
| `retire <id> --basis <理由> [--superseded-by <id>] [--from <日期>]` | 注销一条条目。`--basis` 必填，没有理由时以退出码 1 结束，与裁定文件中的注销、`inbox dismiss` 一致。不再进入索引，仍然按 id 取得到。不给替代者即为废止且无替代，所属容器被取代时也不继承；`--from` 只用于这种情况，记下废止的生效日期，只在读取时显式给出 `--as-of` 时比较 |
| `proposals [--json]` | 列出未决提案 |
| `proposals <id> [--json]` | 查看一份提案 |
| `proposals <id> --accept <序号>… [--reject <序号>… --basis <理由>]` | 逐项裁定。存在受阻的项时以退出码 2 结束 |
| `migrate --kind <kind> --to <新声明.json> [--keys <映射.json>] [--json]` | 迁移计划。不改动任何内容，受阻时以退出码 2 结束 |
| `migrate --kind <kind> --to <新声明.json> [--keys <映射.json>] --apply` | 应用迁移。计划写入 `_decisions/`。改 key 或重算指纹的条目记录新版本。未决提案不作废，接受时声明已经改变的项受阻 |
| `audit [--schema] [--json]` | 定期审计：积压了哪些需要决定的事。只读，不自动运行，也不定时打断 |
| `inbox [--kinds a,b] [--json]` | 未归档材料：已登记为原件但尚无派生条目。只代表「零派生产物」，不是完整性检查 |
| `inbox dismiss <id> --basis <理由>` | 明确决定不建模。原件条目本身不变，仍然按 id 取得到 |
| `connect claude-code\|claude-desktop\|dsh [--kinds a,b]` | 打印宿主的接入配置。**只打印，不写入宿主的配置文件**。从源码仓库运行时，配置指向本仓库的构建产物；否则指向 npm 包 |
| `describe <资源 id> [--kinds a,b] [--json]` | 资源描述：这个资源有哪些字段、各有多少单元、以什么形式提供。该 kind 没有声明 `fields` 时返回 `not-described`；id 不存在或不在范围内时返回 `not-found` / `out-of-scope`。三种情况都以退出码 2 结束 |
| `list <资源 id> <字段> [--offset n] [--limit n] [--kinds a,b] [--json]` | 列出资源某个字段下的单元：id、key、标题，按 key 排序，不含正文。`limit` 默认 50，最大 500。字段名不在声明中时返回 `no-such-field` 并附上已声明的字段；单元 kind 不在范围内时返回 `out-of-scope`；都以退出码 2 结束。分页参数不合法时以退出码 1 结束 |
| `describe [--kinds a,b] [--json]` | 自述：存储与指纹版本、每个 kind 的完整声明与条目数、关系条数与闭包是否一致、待裁定队列的深度、未归档材料。事实库与入口层的状态由插件报告，MCP、REST、dsh 的自述在 `facts`、`findability` 字段下合并给出 |

`init --template` 的两个取值都会写入 `source`：任何一份材料都必须能够先登记为原件，否则不匹配现有类型的材料无处安放。`note` 额外写入一个通用的笔记类型，它的用途是证据捕获，不是通用笔记。两者都是起步模板，不是建模的结果。

迁移按对已经发出去的引用造成的后果分级：增删改插件拥有的声明项（例如 `asserts` 与 `mentions`）是安全的，核心不解释它们；重命名段位也是安全的（段位名称不参与 key 的拼接）；改段数需要重算 key，而新的段值无法由框架推断，必须逐条提供；改指纹口径需要重算全部指纹；**改前缀被禁止**，因为 id 一次生成永不复用，换前缀等于换掉全部 id。

**id 在任何一级迁移中都不改变。** 迁移改的是位置与指纹口径，不是身份。

`describe` 回答「现在里面有什么」，`audit` 回答「有哪些事等着决定」。核心的审计覆盖未归档材料的聚类、段位区分不了版次的位置，以及没有用到框架任何机制的资源种类。反复出现的未命中与覆盖缺口由入口层插件的 `findability audit` 查看，现行值无法确定的事实（以及给出 `--as-of` 时那一天有效期已过但仍标为现行的事实）由事实插件的 `kg audit` 查看，待处理的提案由 `proposals` 查看。

**聚类阈值是 2：出现一次先不提，等它再出现。** 一份样本推不出稳定的段位，一次未命中也说明不了是不是系统性问题。阈值设得过低就退回到「依据一份样本建模」这个风险。

`inbox` 发现不了三种情况：抽取只完成了一部分、抽取结果错误但数量正常、以及登记本身就失败的材料（位置冲突时连原件都没有建起来，因此不在查询范围内）。前两种依靠验收与抽样目检。

`connect` 不修改宿主的配置文件：那是别的程序的配置，使用者可能手工调过其中的条目，宿主的格式也会随版本变化，一次错误的合并可以让整个宿主无法启动。每支持一个宿主都是一份长期维护负担，因此宿主列表保持很短，遇到无法识别的名称直接说明。

**可自动接受的项在产出提案时立即应用**，`proposals` 处理的是无法自动决定的部分。自动与否取决于产出方，不只取决于来源等级：Agent 产出的取代、注销、警示与事实（`assert-fact`）一律不自动接受，无论它声明的来源等级是什么：事实库只接受人工确认的写入。`correct` 模式在提交时即被拒绝，更正就是同一对象的新版本，请用 `revise`。

接受一项时会对照当前状态重新比对基线，不一致的项标记为受阻并写明原因，不应用，也不使其余各项失败。驳回必须写明理由。全部项处理完毕后提案归档到 `_decisions/` 并移出未决列表。

`add` 与 `retire` 走增量写入路径：只重写受影响的那一个分片，不重建整个 kind。这条路**仅供人工单条写入**，抽取器的批量产出仍然经由 `commit` 先清空再写入，因为只跳过、不清理的脚本会交付上一次的产物。两者的边界由 `test/layering.test.ts` 钉死。

`describe` 走与其他门面相同的读取路径，因此挂载范围同样生效：`--kinds` 限定范围后，范围之外的结构不会出现在自述中。资源描述同样如此：字段的单元 kind 不在范围内时，该字段标为 `out-of-scope`，不给出数量，因为数量本身就泄露了范围外的规模。单元数只计未注销的条目。`list` 与 `describe <资源 id>` 使用同一条归属规则，因此 `list` 返回的 `total` 与描述中的数量一致。

`--kinds` 接受逗号分隔的列表，可以重复给出。给出 `--kinds` 但其中没有任何 kind 时以退出码 1 结束：空列表不表示「全部」，不给出 `--kinds` 才表示挂载全部。

## 声明

| 命令 | 说明 |
|---|---|
| `kinds` | 列出本实例声明的资源类型、段位、指纹口径和条目数 |
| `keystat --kind <kind> --sample <文件或目录> [--candidate-sep <字符>]…` | 位置冲突与分隔符统计。样本为目录时跨文件统计；每个候选分隔符在段值中出现的次数应为 0 |
| `validate --kind <kind> --fixtures <目录>` | 运行两侧样本：`<目录>/pass/*.json` 必须通过，`<目录>/fail/*.json` 必须报错。没有 `fail/` 样本时以退出码 1 结束 |

## 引入

| 命令 | 说明 |
|---|---|
| `source add --kind <kind> --locator <路径> --segment <值>… [--title] [--media-type] [--doc-number <文号>] [--from <日期>] [--to <日期>] [--basis printed\|derived\|human] [--supersedes <旧文号>]… [--supersedes-text <原文>]` | 登记原件：字节指纹、获取方式、生效期。同一位置、相同字节时复用；同一位置、不同字节时以退出码 2 结束，提示补充版次段。`--supersedes` 依据印刷线索直接建立取代关系 |
| `ingest --kind <kind> --from <候选.json> [--source <src_id>] [--extractor-version <版本>]` | 拼接 key、计算指纹，写入 staging。`--source` 要求每条记录的 `sources[]` 包含该 id 且该 id 已登记。本轮 0 条而上一轮不为 0 时以退出码 2 结束 |
| `reconcile --kind <kind> [--against <上一版注册表根目录>]` | 四态对账。存在无法配对的条目时写入对账文件与待裁定队列，以退出码 2 结束，不写入已对账产物。新增条目的 key 与某个已注销条目相同时，输出并写入对账文件一条线索（旧 id 与注销理由），不阻塞 |
| `validate --kind <kind> [--report json]` | 验收已对账产物；没有时验收已写入的条目。存在 error 时以退出码 1 结束 |
| `commit --kind <kind>` | 写入注册表。核对已对账产物对应当前 staging，重新验收，存在 error 时以退出码 2 结束 |
| `index build --kind <kind>` | 建立索引。已注销的条目不进入索引 |

## 裁定

| 命令 | 说明 |
|---|---|
| `reconcile --pending --kind <kind>` | 呈现待裁定队列：旧条目、被引用次数、新版同范围条目、依据、可选动作 |
| `reconcile --apply <裁定.json>` | 按裁定文件建立关系、注销条目、记录 `keep`、重算闭包、写入裁定记录与状态变更。裁定文件必须包含 `by`；成环、第二个继任者或不存在的目标使整份裁定不写入 |

## 读取

| 命令 | 说明 |
|---|---|
| `get <id> [--version <版本 id>]` | 条目与伴随信息。给出版本 id 时取回那一版的完整记录，不在该对象历史中时返回 `version-not-found`。未命中或范围外时以退出码 2 结束 |
| `history <id>` | 一个对象的全部版本，按时间顺序：版本 id、上一版、时刻、变化范围（`added`、`content`、`metadata`）、指纹 |
| `resolve <ref>… [--as-of <日期>]` | 批量读取引用的现状，默认与日期无关；`--as-of` 只指生效时间，见[引用](protocol.md#引用)。`<ref>` 为 `ref://<kind>/<id>?v=<版本 id>` 或单独的 id；状态见[引用](protocol.md#引用)。有任何一条需要处理时以退出码 2 结束：不是现行、现行记录与引用的那一版不同（`changed`）、引用的版本查不到、带有警示、kind 写错、冲突、尚未生效（只在给出 `--as-of` 时判断），或取代链成环。继任者尚未生效（`pendingSuccessor`）和废止尚未生效（`pendingRetirement`）只是预告，不算 |
| `view <容器 id> [--as-of <日期>]` | 容器的现行视图。默认与日期无关；给出日期时按那一天的生效期取舍子项 |

## 入口层（插件 `@kedge-agentic/resourcify-findability`）

以下命令由入口层插件提供，注册表需要先声明它：`resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-findability`。场景覆盖声明 `coverage.json`、入口层候选与未命中记录都由这个插件读写。示范注册表：`resourcify demo --reset --plugin @kedge-agentic/resourcify-findability`。

| 命令 | 说明 |
|---|---|
| `entry find '<任务原话>'` | 依次尝试场景入口、别名、轴、索引。空结果输出类型并以退出码 2 结束 |
| `entry axes` | 列出轴 |
| `entry nominate --type alias --from <任务词> --to <材料词> --evidence <记录> [--provenance <来源>]` | 提交别名候选 |
| `entry nominate --type axis --name <轴名> (--value '<取值>=<id>,<id>')… \| --values <JSON> --evidence <记录>` | 提交轴候选 |
| `entry nominate --type entrypoint --scenario '<场景>' --ids <id>,<id> --evidence <记录>` | 提交场景入口候选 |
| `entry` | 列出待采纳的候选，`model:*` 来源排在后面 |
| `entry adopt --index <n>` | 采纳第 n 条候选 |
| `entry build` | 从已采纳的候选重建入口层 |
| `findability misses [--since <日期>] [--format json]` | 未命中记录按目的原话聚类 |
| `findability eval [--set <场景表>] [--baseline <上次结果>] [--out <文件>]` | 三项指标。给出基线且指标下降时以退出码 2 结束 |
| `findability audit [--format json]` | 未命中记录、覆盖声明的缺口（期望 id 已不在现行条目中、条目没有被任何场景声明）与待采纳的候选 |

## 事实（插件 `@kedge-agentic/resourcify-facts`）

以下命令由事实插件提供，注册表需要先声明它：`resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-facts`。示范注册表：`resourcify demo --reset --plugin @kedge-agentic/resourcify-facts`。

| 命令 | 说明 |
|---|---|
| `kg facts [--subject <主体>] [--as-of <日期>]` | 列出事实，`●` 为现行。不给 `--as-of` 时与日期无关：现行即登记状态为 `active`（未被取代）的那一条，生效期只作描述；给出日期时按那一天的有效期标记。无结果时以退出码 2 结束 |
| `kg assert --kind <kind> --subject <主体> --attribute <属性> --value <取值> --from <日期> [--to <日期>] --evidence <id> [--provenance <来源>]` | 登记事实。kind 必须声明了该属性的设立权，证据必须是已登记的条目 |
| `kg sweep --subject <主体> --attribute <属性>` | 在声明了 `mentions` 的 kind 中反查提及，依据登记状态为现行的事实产出警示候选。已有依据同一事实的警示（已裁定或在队列中）的条目不再提名 |
| `nominate --type fact\|entity-link\|advisory --basis <依据> --evidence <id> [字段]…` | 提交一条候选 |
| `nominate --from <候选.json>` | 批量提交候选 |
| `nominate --list` | 事实队列 |
| `nominate --apply <裁定.json>` | 按 `{ by, accept[], reject[] }` 裁定 |
| `kg audit [--as-of <日期>] [--format json]` | 同一主体·属性有多条未被取代的事实、事实候选队列；给出 `--as-of` 时另报那一天有效期已过但仍为现行的事实。有需要决定的事时以退出码 2 结束 |
| `kg kinds [--json]` | 哪些 kind 声明了 `asserts`（设立事实）与 `mentions`（参与反查），并检查这两项的形状；形状不对时以退出码 1 结束。核心的 `describe` 不显示这两项 |

## 变更

| 命令 | 说明 |
|---|---|
| `changes [--since <日期>] [--format json]` | 变更记录。新版本一行带变化范围与前后版本 id |

## 服务

| 命令 | 说明 |
|---|---|
| `serve [--port 8787] [--host 127.0.0.1] [--kinds a,b] [--token <token>]` | 启动 REST 服务。`--kinds` 为挂载范围。端口被占用时以退出码 1 结束 |
