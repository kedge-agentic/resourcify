# 主循环与九个 skill

九个 skill 是框架的交付形态：由 Agent 执行的工序，在固定的几个点上交由人工裁定。skill 遵守三条约束：不包含任何判定规则的描述；每一步对应一条命令；不使用宿主专有特性。`skills/` 下的九份 `SKILL.md` 使用英文编写。

```
   新的目标场景
        │
        ▼
 ① model-scenarios ──→ 该场景需要哪几类资源、什么粒度、哪些表现形式
        │
        ▼
 ② add-kind ─────────→ 段位 / 指纹输入 / provenance 取值 → 注册
        │
        ▼
 ③ ingest ───────────→ 执行判定规则 → 对账 → 写入
        │
        ├─ 无法配对 ──→ ④ reconcile ──→ 逐条交负责人裁定
        ▼
     可提供服务
        │
        ▼
 ⑤ explore ──────────→ Agent 按目的检索 → 取得 id → 写入产出
        │
        ├─ 未命中 / 绕行 / 空结果 ──→ ⑥ curate-entry ──→ 更新入口层 → 回到 ⑤
        └─ 材料更新 / 勘误 / 冲突 ──→ 回到 ③

 ⑦ import-doc：一份新文档进入时执行 ③ 的工序，并额外判断它设立了哪些事实
```

③ 与 ⑥ 是两条循环：③ 因材料变化而运行，产物是注册表；⑥ 因使用中暴露的可达性缺口而运行，产物是入口层。入口层不包含新的 id，出错时可以整层重建；注册表出错时需要迁移。

| skill | 职责 | 交由人工裁定的位置 |
|---|---|---|
| `model-scenarios` | 目标场景建模，产出候选资源表与覆盖声明 | 粒度取值；本轮不支持的场景 |
| `add-kind` | 将一种新资源写入类型声明 | 段位取值的来源；可选段的语义 |
| `ingest` | 登记原件、执行判定规则、对账、验收、写入 | 对账出现无法配对的条目 |
| `reconcile` | 呈现无法配对的条目与候选关系 | 每一条 |
| `explore` | 带目的检索、取得 id、写入产出 | 无 |
| `curate-entry` | 从未命中记录中形成别名、轴、场景入口 | 别名与轴的采纳；组织缺陷的判定 |
| `import-doc` | 一份文档同时进入注册表与事实侧 | 对账无法配对；事实候选 |
| `record-change` | 有人口头说了一件事，把它变成证据、事实与一份提案 | 提案中无法自动接受的每一项 |
| `migrate-kind` | 变更一份已经发布的类型声明 | 迁移计划本身 |

## ① model-scenarios

输入是一个业务目标与一批材料样本，输出是候选资源表：kind、粒度、表现形式、数量级、服务的场景。

1. 先列出场景，每行一个：`<谁> 为了 <什么> 需要 <什么东西> 的 <什么形态>`。列不出三条时停止。
2. 按「需要什么东西」归类，每一类是一种候选资源。
3. 每类中的「什么形态」是这种资源需要提供的表现形式。保存生成源优于保存像素。没有场景需要的形态不做。
4. 确定粒度：是否有场景需要单独引用它。
5. 边界检查：会被外部按 id 引用、有出处且非用户创作、对使用方只读。

产出的场景表写入 `coverage.json`。方案层声明可用的外部能力，场景层声明调用触发、输入、所需结果与降级方式，见 [external-systems.md](external-systems.md)。

## ② add-kind

| 需要确定的 | 确定方式 |
|---|---|
| `key` 段位 | 每段表示位置而非内容 |
| 段数与可选段 | 定长；空段编码为空串 |
| 分隔符 | 对全部段值做统计 |
| `fingerprint` 参与字段 | 声明哪几个字段进入指纹 |
| `provenance` 取值 | 从闭表中选择 |

```bash
resourcify keystat --kind <kind> --sample <候选文件或目录> --candidate-sep '/' --candidate-sep '·'
resourcify validate --kind <kind> --fixtures fixtures/<kind>
```

## ③ ingest

```bash
resourcify source add --kind source --locator <原件> --segment <段>… [--doc-number] [--from] [--basis printed] [--supersedes <旧文号>]
resourcify ingest    --kind <kind> --from <候选.json> --source <src_id> --extractor-version <版本>
resourcify reconcile --kind <kind> [--against <上一版注册表>]
resourcify validate  --kind <kind> [--report json]
resourcify commit    --kind <kind>
resourcify index build --kind <kind>
```

规则：

- 产出目录由写入方独占：先清空，再写入。
- 对账出现无法配对的条目时停止：产出对账文件与待裁定队列，不写入已对账的产物。`commit` 核对已对账产物对应的是否为当前批次的 staging，不一致时拒绝。
- `commit` 重新验收待写入的条目，存在 error 时拒绝。
- 判定规则变更时升级 `extractorVersion`，执行完整对账。本轮产出 0 条而上一轮不为 0 时停止。
- 对账时生成的 id 保存在 `_staging/<kind>.minted.json`，下一轮沿用；已注销的条目不参与对账。

对账四种状态：

| 状态 | 判定条件 | 处置 |
|---|---|---|
| 未变 | 位置存在，指纹一致 | 沿用原 id |
| 已修订 | 位置存在，指纹变化 | 沿用原 id，更新正文 |
| 新增 | 仅存在于新一批 | 生成新 id。位置曾属于某个已注销条目时（例如手工注销之后重新导入），位置照常复用，但对账输出与 `_reports/` 列出「该位置曾属于已注销的 <id>」及注销理由，作为线索交由人工判断，不阻塞、不自动配对 |
| 无法配对 | 仅存在于旧一批，或同批内位置冲突；或位置仍在、内容已变，而旧指纹出现在新批的另一个位置上（`moved`，疑似编号重排） | 停止，产出对账文件，不写入 |

## ④ reconcile

```bash
resourcify reconcile --pending --kind <kind>
resourcify reconcile --apply <裁定.json>
```

队列中的每一项呈现四部分：旧条目（标题、指纹、来源、被引用次数）、新版同范围的条目、依据、可选动作。裁定文件：

```json
{ "kind": "sop-stage", "by": "内容负责人",
  "decisions": [
    { "key": "…", "action": "supersededBy", "target": "<id>", "provenance": "human", "basis": "…" },
    { "key": "…", "action": "retire", "reason": "…", "from": "2026-05-01" },
    { "key": "…", "action": "inherit", "reason": "…" },
    { "key": "…", "action": "keep", "reason": "…" },
    { "key": "…", "action": "skip" } ] }
```

更正不再是一种裁定：更正就是同一对象的新版本，修改条目后重新提交即可；`correctedBy` 被拒绝。`retire` 表示废止且无替代：记入 `marks.json` 的 `noSuccessor`，所属容器即使被整体取代，这一条也不继承，读取时返回 `retired`。`from` 可选，只用于 `retire`，记下废止的生效日期（通常是新版原件的施行日期）：读取时显式给出 `--as-of` 且早于这一天，这一条仍为现行并带 `pendingRetirement`；不给日期时注销立即成立。`inherit` 表示注销并随所属容器的取代取得答案，用于容器被整体取代、子项无法逐条对应的情况；裁定执行之后，它的某一级容器必须已被取代，否则整份裁定不写入。`retire`、`inherit` 与 `keep` 都必须填写 `reason`，`supersededBy` 必须填写 `basis`（也接受 `reason`）：取代、注销与保留都是决定，理由必须写得下来，写不出时选 `skip`。`keep` 表示保留为现行条目：理由与这份队列对应的 staging 指纹记入 `marks.json` 的 `kept`，对同一批 staging 重新对账时把该条原样带入，不再判为无法配对。对 `moved` 的 keep 表示确认按位置配对，这一条是修订；内容确实移到了别处时，用 `supersededBy` 指向新位置上的条目。旧批缺失的条目若在新批另一个位置上有相同指纹，队列项带 `seenAt` 列出这些位置，只作对照，不据此自动改配。keep 只对这一次缺失有效：换了一批 staging（包括修正抽取后重新 ingest）之后同一条再次缺失，重新进入队列。旧批内位置冲突上的 keep 必须在同一份裁定中注销同一 key 下的其余各条，否则整份裁定不写入。`supersededBy` 的目标必须是已登记或本轮新生成的 id，且不能形成环、不能给同一条目第二个继任者，否则整份裁定不写入。新批内的位置冲突只能 `skip`，需要先修正抽取；旧批内的位置冲突用 `id` 字段指明裁定的是哪一条。未裁定的条目保留在队列中。每次 apply 在 `_decisions/` 中写入一份裁定记录。

## ⑤ explore

```bash
resourcify entry find '<任务原话>'
resourcify get <id>
resourcify view <容器 id> [--as-of <日期>]
```

收窄四步：`ls` 确定 kind，`ls` 确定范围，在范围内 grep，`cut -f1` 取回 id。停止条件：取得可写入产出的 id；当前层级已足以回答问题；连续两次收窄范围没有缩小。路径无法缩小范围时切换检索轴，不退回全库 grep。取得条目后先处理伴随信息。未命中时区分 `not-covered` 与 `not-found` 报告，不转而依据模型自身的知识作答。写入产出时只写 id。资源命中之外，场景要求的外部核查按 [external-systems.md](external-systems.md) 执行。

## ⑥ curate-entry

```bash
resourcify findability misses [--since <日期>]
resourcify entry nominate --type alias --from <任务词> --to <材料词> --evidence <未命中记录> [--provenance human]
resourcify entry nominate --type axis --name <轴名> --value '<取值>=<id>,<id>' --evidence <未命中记录>
resourcify entry nominate --type entrypoint --scenario '<场景原话>' --ids <id>,<id> --evidence <未命中记录>
resourcify entry adopt --index <n>
resourcify entry build
resourcify findability eval --baseline <上次结果>
```

每一条候选都对应一次真实的未命中。判定为组织缺陷的写入交付物，不以别名掩盖。见 [findability.md](findability.md)。

## ⑦ import-doc

在 ③ 的工序之后判断这份文档设立了什么。设立性的材料（例如任免通知）使用 `kg assert` 登记事实；仅提及的材料不设立事实，但可能需要实体映射与核对。见 [facts.md](facts.md)。

```bash
resourcify kg assert --kind <设立性 kind> --subject <s> --attribute <a> --value <v> --from <日期> --evidence <src_id>
resourcify kg sweep  --subject <s> --attribute <a>
resourcify nominate --list
```

## ⑧ record-change

触发时机与 ⑦ 不同：那时有一份文档，这时只有一句话。因此第一步是把这句话本身变成一条不可变的原件，它才能充当事实的证据。

```bash
resourcify add --segment <分组> --segment <标识> --text '<原话>'
resourcify kg sweep --subject <主体> --attribute <属性>
resourcify proposals
```

`add` 先登记原件再派生条目：条目可以被修订，原件不可以，因此事实的证据指向原件。受影响的记录合成一份提案，可自动接受的项在产出时已经应用，其余等人裁定。缺少的字段显式询问，不猜测：一条日期不明的事实会悄悄成为后来某个问题的答案。

## ⑨ migrate-kind

触发时机是一份已经发布的声明必须变更。它与 ② 的区别不在动作，而在代价：② 写一份还不存在的声明，⑨ 改一份已经有条目、也已经被引用的声明。

```bash
resourcify migrate --kind <kind> --to <新声明.json>            # 先看计划，不改动任何内容
resourcify migrate --kind <kind> --to <新声明.json> --apply    # 确认后执行
```

分级依据是对已经发出去的引用造成什么后果：增删改插件拥有的声明项（例如事实库插件的 `asserts` 与 `mentions`）是安全的，核心不解释它们，也不据此读写条目，对插件数据的影响见该插件；重命名段位也是安全的，因为段位的名称不参与 key 的拼接；改段数需要重算 key，而新的段值无法由框架推断，必须逐条提供；改指纹口径需要重算全部指纹，记录了指纹的消费方会把整库判定为已修订；改前缀被禁止。

**id 在任何一级迁移中都不改变。** 改 key 或重算指纹的条目各记录一个新版本，引用方经版本核对看到 `changed`。未决提案不作废：提案生成时记下所涉资源种类的声明摘要，接受时声明已经改变的项受阻。
