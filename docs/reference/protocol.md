# 协议

符合本协议的实现可以互换。协议由八项不变量和使其可验证的最小机制构成。实现状态见 [limitations.md](../contributing/limitations.md)。

## 八项不变量

| | 不变量 |
|---|---|
| I1 | 引用只认 `id`。一次生成、永不复用、不含业务信息、不含分隔符 |
| I2 | 位置是配对键，不是身份。`key` 人可读、机器可计算、kind 内唯一；修改内容不改变 `key` |
| I3 | 内容变化可检出且不改变身份。`fingerprint` 只回答内容是否变化，不回答是否为同一条 |
| I4 | 读取一条资源时，同一个返回中包含它的现行状态：前向指针、生效期、未决标记 |
| I5 | 无法自动决定的情况必须显式报告并交由人工确认。冲突、无法配对、未裁定、未命中以明确的类型返回，不静默选择其一，不返回无类型的空结果 |
| I6 | 来源随字段记录。每个字段的可信度标记在数据中 |
| I7 | 隔离在类型层面实现，不在过滤层面实现。受限内容使用独立的 kind 和独立的挂载范围 |
| I8 | 完整性双向可查。产物能在原件中定位；原件的每一段能查到覆盖它的产物，或一条明确的不覆盖记录 |

## 身份

| | 形式 | 规则 |
|---|---|---|
| `id` | `<前缀>_<26 位 ULID>` | 前缀是识别 kind 的唯一线索，不能共用；`fact`、`ent` 由框架保留 |
| `key` | 各段以 `/` 相连 | 定长；末段可声明为可选；空段编码为空串；段值含分隔符时拒绝 |
| `fingerprint` | 参与字段以 `\|` 相连后哈希：`imul(h,31)+charCode`，转 base36 | 参与字段由 kind 声明，顺序即声明顺序；`:n4` 后缀将数字格式化为 4 位小数 |

指纹算法是对外契约：消费方记录了具体的指纹值，算法变更会被引用方检出。指纹输入不在条目中的 kind 声明 `fingerprint: { external: "口径" }`，框架不计算、不校验，并在验收时标注该项未经框架校验。

## 引用

文档（工单、教案、报告）引用资源时写成 Markdown 链接：

```text
[名称](ref://<kind>/<id>?v=<版本 id>)
```

| 部分 | 规则 |
|---|---|
| `id` | 身份，只认它（I1） |
| `kind` | 便于人阅读，也用于核对。与 id 实际所属的 kind 不一致时，读取结果带 `kindMismatch` |
| `v` | 可省略。引用时的版本 id（`ver_` 加 ULID）。读取时与现行版本比较，不同则带 `changed`；引用的那一版始终可以取回。不以 `ver_` 开头的值按旧写法视为指纹，只能回答内容是否改过 |
| 名称 | 引用时的快照，资源改名后不自动更新。显示时以读取结果的 `title` 为准 |

`parseRef`、`formatRef`、`formatRefLink` 解析与生成这一写法。

读取引用用 `resolve`（库 API `Registry.resolve`、REST `POST /resolve`、MCP `resolve`、dsh `resourcify_resolve`）。每条引用得到以下状态之一：

| `state` | 含义 | 附带字段 |
|---|---|---|
| `current` | 现行 | `title`、`fingerprint`、`version`（现行版本 id）；继任者尚未生效时带 `pendingSuccessor` |
| `superseded` | 已被取代，包括经所属容器继承的取代。只取查询日期已生效的继任者 | `supersededBy`（已生效的最后一个继任者）；经由容器继承时带 `inherited: { via }`，`via` 是被整体取代的那一级容器；有多个继任者时为 `successors`，不择一；取代链成环时为 `cycle`；继任者不在挂载范围时带 `successorOutOfScope` |
| `retired` | 已注销，或生效期已过，且没有已生效的替代。裁定为废止且无替代的条目（`marks.json` 的 `noSuccessor`）不继承容器的取代，也落在这里 | |
| `not-found` | 本注册表中没有这个 id | |
| `out-of-scope` | id 的前缀属于已声明的 kind，但该 kind 不在当前挂载范围。服务端不读取范围外的数据，因此不确认这条记录是否存在 | `kind` |

以上状态互斥。以下字段可以与任何已找到的状态同时出现：

| 字段 | 含义 |
|---|---|
| `changed` | 现行版本不是引用中的 `v`。`content`：指纹不同，正文改过；`metadata`：指纹相同，标题、出处、来源等其他字段改过。旧写法（`v` 为指纹）只能得出 `content` |
| `versionNotFound` | 引用中的版本 id 不在这个对象的历史中。无法判断是否改过，不按「未改」处理 |
| `kindMismatch` | 引用中的 `kind` 与 id 实际所属的 kind 不同 |
| `advisory` | 警示：材料之外的变化，例如条目提及的人员已经变更。内容与状态都没有变，引用仍需复核 |
| `notYetEffective` | 条目本身在查询日期尚未生效 |
| `conflict` | 与其他条目冲突：`with` 列出对端；`resolvedBy: "policy"` 时 `winner` 是按 `conflictPolicy` 选中的一条；没有 `resolvedBy` 时冲突未裁定，调用方不得自行选择 |

这一步称为版本核对。引用钉住的版本可以取回：`Registry.version(id, version)`、CLI `get <id> --version <版本 id>`、MCP `history`、dsh `resourcify_history`；`Registry.history(id)` 与 CLI `history <id>` 列出一个对象的全部版本。版本的记录规则见[注册表格式](registry-format.md)中的 `history.jsonl`。

判断规则与 `view`、`find` 返回的伴随信息一致：同一个日期下，现行视图中出现的条目，`resolve` 不会报告为 `superseded` 或 `retired`。`asOf` 必须是 `YYYY-MM-DD`，写法不对时整次调用失败。

形状不对的引用使整次调用失败，并列出这些引用。写错的引用与被删除的资源是两件事，不按 `not-found` 回答。是否把文档中的引用改为继任者，由文档的作者或 Agent 决定，`resolve` 不改写任何文档。

## 来源闭表（I6）

| 取值 | 含义 |
|---|---|
| `printed` | 直接读取材料上印刷的内容，作为基准 |
| `ocr` | 光学字符识别，存在识别错误率 |
| `derived` | 程序依据版面属性推断，判定规则变更时随之变化 |
| `model:per-item` | 模型逐条查看后写出 |
| `model:page-transcription` | 模型整页转写时一并记录 |
| `human` | 人工确认 |

后缀是取值的一部分，不做结构化拆分。

## 服务层的五条规则

不实现这些规则的服务层，即使数据完全正确，消费方仍会取得已过期的答案。

| | 规则 |
|---|---|
| S1 | 前向必达。任何返回条目的操作必须在同一个返回中带上「已被取代」「已被订正」及其目标 id |
| S2 | 冲突显式标记。存在未裁定冲突时必须标出并列出对端 id，不得静默返回其中一条。kind 声明 `conflictPolicy: latest-effective` 时，在查询日期已生效的各方中选生效日期最晚的一条：选中的一条标注 `resolvedBy: "policy"` 并在 `supersededByPolicy` 中列出被压下的对端，未选中的一条标注 `resolvedBy: "policy"` 并在 `policyWinner` 中给出选中者。任何一方缺少生效日期或最晚日期并列时不选择，冲突保持未裁定。人工裁定的方式是建立 `supersededBy` 关系或注销其中一条；裁定之后冲突不再存在，伴随信息中不再出现 `conflictsWith` |
| S3 | 传递闭包由服务方计算。A 被 B 取代、B 又被 C 取代时，查询 A 直接返回 C 并保留完整链条。祖先被整体取代的条目同样给出目标，并标明为继承而非逐条对应；祖先只在容器 kind 中查找：本 kind，以及经由 `fields` 声明能到达本 kind 的 kind（见 [registry-format.md](registry-format.md#资源描述-fields)）。出现环时把回到的条目记入链尾并标记 `cycle`；同一条目有多个继任者时不择一，在 `ambiguousSuccessors` 中全部列出。写入路径拒绝成环、第二个继任者与不存在的目标 |
| S4 | 现行视图由服务方组装。请求一个容器在某时点的内容时，返回已处理时效的有效子项序列：未变者沿用，被取代者沿取代链换为查询日期已生效的最后一条（继任者尚未生效时仍为原条目），多个子项换为同一目标时目标只出现一次并在 `alsoReplaces` 中列出其余子项，成环或有多个继任者时原条目留在原位并附说明，被更正者附更正，冲突者并列标出，已废止且无替代者移除并保留记录。跨层级替换时，新容器作为整体放在旧位置，不与旧容器的其余子项交错 |
| S5 | 空结果必须带有明确的类型。`not-covered`：本库不覆盖此类问题，依据是覆盖声明；`not-found`：在覆盖范围内但本次未找到 |

## 三种时效关系

| 类型 | 方向 | 语义 | 调用方的处置 |
|---|---|---|---|
| `supersededBy` | 有向 | 整条被替代 | 改用目标 |
| `correctedBy` | 有向 | 原条目仍有效，某一处以目标为准 | 原条目继续使用，该处以目标为准 |
| `conflictsWith` | 无向 | 两条均有效且互相矛盾 | 不自行选择 |

`conflictsWith` 只由人工建立；程序可以提交候选。取代的目标可以位于另一个层级，此时在容器层建立关系，子项按 S3 的继承规则取得答案。

状态只有两个取值：`active`、`retired`。`retired` 且有出边表示被取代；`retired` 且无出边表示废止无替代。

## 伴随信息

| | 回答 | 变化时机 |
|---|---|---|
| 条目 | 这一条是什么 | 材料变更时 |
| 伴随信息 | 应当如何对待它 | 材料未变也可能变化 |

伴随信息随条目返回，分开存储，不进入指纹。返回形态：

```jsonc
{ "status": "active" | "retired",
  "validity": { "from": "2026-03-01", "to": null, "basis": "printed" },
  "supersededBy": { "target": "sop_…", "chain": ["sop_…", "sop_…"], "inherited": { "via": "stg_…" }, "cycle": true, "ambiguous": ["sop_…"] },
  "ambiguousSuccessors": ["sop_…", "sop_…"],   // 多个直接继任者，未经裁定
  "correctedBy": ["sop_…"],
  "conflictsWith": ["sop_…"], "resolvedBy": "policy", "supersededByPolicy": ["sop_…"], "policyWinner": "sop_…",
  "advisory": [{ "id": "sop_…", "text": "…", "provenance": "human", "evidence": "src_…", "at": "2026-12-07",
                  "from": "2026-07-01", "fact": "fact_…" }],   // 查询日期早于 from 时不返回
  "notYetEffective": true,            // 查询日期早于 validity.from
  "retiredWithoutSuccessor": true }    // 已失效且没有出边
```

## 生效期

`validity` 只取材料上印刷的时效信息：发文日期、施行日期、废止条款、文号。

- 派生条目默认继承 `source` 的 `validity`：条目自己没有记录日期时，读取 `sources[]` 中各条来源记录的 `validity`，伴随信息以 `validityVia` 列出读自哪几条来源。条目自身有更细的生效表述时覆盖。
- 来源的 kind 不在挂载范围内时仍读取它的生效期，但不返回来源条目本身。
- 各来源记录的日期不一致时不择一：伴随信息带 `validityConflict`（列出这几条来源），这一条不按日期判断是否生效。
- `to` 有值且已过表示已失效；有出边表示被取代，无出边表示废止无替代。
- 无法取得的字段置空，不按发文日期推测施行日期。
- 资源的 `validity.to` 为包含截止日；事实的区间为 `[from, to)`。

## 原件（I8）

原件是一条 `source` 资源：`fingerprint` 取原件字节的 sha256，`data.locator` 记录获取方式，`data.docNumber` 单独记录文号，`data.validity` 记录生效期，不包含原件本身。无法取得字节的原件登记一条人工确认的标识。派生条目的 `sources[]` 至少包含 `sourceId`。

覆盖记录：`extent`、`produced`、`covered`、`uncovered[{ range, reason }]`。反向校验按 `provenance` 分档：`printed` 与 `ocr` 双向校验，产物的每一段去除空白后能在原文中找到；`derived` 双向校验，但比对它依赖的属性；`model:*` 单向校验，只要求产物能指回原件的位置。

## 挂载范围（I7）

一个挂载范围是一组 kind，对应一个服务实例。给出的挂载范围不得为空列表；不给出表示挂载全部。范围外的 id 返回 `out-of-scope`，与 `not-found` 区分；REST 层两者均为 404。事实、变更、候选、索引在门面上按同一个范围过滤：证据不在范围内的事实不可见，继任者不在范围内时连同指针一起隐藏。

## 验收检查

| 检查 | 条件 |
|---|---|
| V01 | 同一批内 `key` 重复。只在现行条目之间检查：已注销条目保留最后一次的 key，这个位置可以由新条目占用 |
| V02 | `id` 前缀不属于该 kind |
| V03 | `key` 段数与声明不符 |
| V04 | 指纹逐条重算不一致；`external` 口径的标注为未校验 |
| V05 | 缺少 `sources[].sourceId` |
| V06 | `provenance` 取值不在闭表中；缺少 `provenance` 时给出警告 |
| V07 | `sourceId` 没有对应的已登记原件 |
| V08 | 某个字段为这一种单元声明了 `locator` 时，`sources[].locator` 不符合方案的形状；全部 `sources[]` 都没有 `locator` 时给出警告 |
| V09 | 字段为这一种单元声明的某种表现形式写了 `content`，条目在该位置上没有值。原件上的形式报错，派生的形式警告 |
| V10 | 派生标记与条目逐项的 `provenance` 不一致，或指纹的输入包含派生的形式。警告 |

每种 kind 附带两侧样本：`pass/` 必须通过，`fail/` 必须报错并指明违反的规则。
