# 主循环与七个 skill

框架提供的不是一套写死的管线，而是一组由 Agent 执行、在固定的几个点上交人裁定的工序。判据归实例，词与轴随使用长出来，人只在不可自动的地方出现。

```
   新的目标场景
        │
        ▼
 ① model-scenarios ──→ 这个场景要哪几类资源、什么粒度、露几个面
        │                （可能发现：需要一种今天还没有的 kind）
        ▼
 ② add-kind ─────────→ 定段位 / 指纹输入 / provenance 取值 / 冲突策略 → 注册
        │
        ▼
 ③ ingest ───────────→ 跑判据 → 对账 → 写盘   （判据归实例，框架只调用）
        │
        ├─ 有「配不上」的 ──→ ④ reconcile ──→ 停下，逐条交负责人判断
        ▼
     可被 serve
        │
        ▼
 ⑤ explore ──────────→ Agent 按目的检索 → 拿到 id → 写进产出
        │
        ├─ 未命中 / 绕远 / 空答案 ──→ ⑥ curate-entry ──→ 入口层更新 → 回到 ⑤
        │
        └─ 材料更新 / 发现勘误 / 出现冲突 ──→ 回到 ③

 ⑦ import-doc：一份新文档进来时走的路 —— ③ 的工序，加一步「它设立了哪些事实」的判断
```

③ 与 ⑥ 是两条不同的循环：③ 因材料变化而跑，产物是注册表；⑥ 因使用暴露的可达性缺口而跑，产物是入口层。入口层不含任何新的 id，所以 ⑥ 跑错了可以整层重建，而 ③ 跑错了要走迁移。

skill 的纪律三条：**不出现任何判据描述**（「遇到 X 情况可以这样处理」是要去改词表或改脚本，不是往 skill 里打补丁）；每一步对应一条命令；不用任何宿主专有特性。`skills/` 下的七份 `SKILL.md` 用英文写，装进任何读 `SKILL.md` 的 Agent 宿主。

| skill | 职责 | 停下等人的地方 |
|---|---|---|
| `model-scenarios` | 目标场景建模，产出候选资源表与覆盖声明 | 粒度先粗还是先细；哪些场景这一轮不支持 |
| `add-kind` | 把一种新资源落进类型声明 | 段位取值的来源；可选段的语义；冲突策略 |
| `ingest` | 登记原件、跑判据、对账、验收、写盘 | 对账出现配不上的条目 |
| `reconcile` | 呈现配不上的条目与候选关系 | 每一条 |
| `explore` | Agent 带目的检索、取得 id、写进产出 | 无；但 `not-covered` / `not-found` 时禁止退回模型知识 |
| `curate-entry` | 从未命中里长出别名、轴、场景入口 | 别名与轴的采纳；「这是组织缺陷」的判定 |
| `import-doc` | 一份文档同时落进注册表与事实侧 | 对账配不上；它设立了哪些事实 |

## ① model-scenarios

输入是一个业务目标加一批材料样本，输出是一张候选资源表：kind 名、粒度、露几个面、量级，以及它服务的是哪一行场景。五步：

1. **先列场景，不要先打开材料。** 一行一个：`<谁> 为了 <什么> 需要 <什么东西> 的 <什么形态>`。列不出三条具体场景就停，这批材料现在还不需要资源化。
2. 场景按「需要什么东西」归堆，每堆是一类候选资源。
3. 每堆里的「什么形态」就是这类资源要露的面：正文、生成源、渲染图、指纹。存生成源优于存像素。没有场景要的形态，不做。
4. 定粒度：判据是有没有一个场景要单独引用它。
5. 边界检查：会被外部按 id 引用、有出处不是用户创作、对使用方只读，三条同时成立才是资源。

反模式：跳过第 1 步直接看材料，按版面结构切。每一个都对，合起来没用。场景表同时是覆盖声明和可达性评估集。方案层还要声明可用的外部能力，场景层声明调用触发、输入、所需结果和降级，见[外部系统协作](external-systems.md)。

## ② add-kind

第 ① 步发现「需要一种今天没有的 kind」之后走这个。和 ① 分开是因为触发时机不同：① 是想清楚要什么，② 是已经想清楚了要落进声明。混在一个 skill 里，人会在还没想清楚的时候就开始写 JSON。

| 要定的 | 确定方式 | 不通过时 |
|---|---|---|
| `key` 段位 | 每段必须是「位置」不是「内容」 | 标题或正文进了 key，改个错字就换身份 |
| 段数与可选段 | 定长；空段编码成空串，不能丢 | 丢空段，两条不同的资源拼出同一个串 |
| 分隔符 | 实跑一遍全部段值的统计再定 | 带分隔符的段值会静默拼坏 |
| `fingerprint` 参与字段 | 声明哪几个字段进指纹 | 没声明，各实现算出不同指纹，对账全线报「改过」 |
| `provenance` 取值 | 从闭表里选这一 kind 用得到的 | |
| `conflictPolicy` | `latest-effective` 或 `none` | 没声明就是 `none`，冲突时一律等人 |

```bash
resourcify keystat --kind sop-step --sample 候选.json --candidate-sep '/' --candidate-sep '·'
resourcify validate --kind sop-step --fixtures fixtures/sop-step     # pass/ 与 fail/ 两侧样本
```

## ③ ingest

判据（归实例）→ 对账 → 写盘。框架只调用判据，不看它怎么实现。

```bash
resourcify source add --kind source --locator <原件> --segment <段>… --doc-number <文号> --from <生效日> --basis printed
resourcify ingest    --kind <kind> --from <候选.json> --source <src_id> --extractor-version <版本>
resourcify reconcile --kind <kind>            # 配不上 → 退出码 2，不写盘
resourcify validate  --kind <kind>
resourcify commit    --kind <kind>            # 再验收一次，有 error 拒绝
resourcify index build --kind <kind>
```

三条规则：

- **产出目录由生成它的脚本独占：先清空，再写。** 只写不删的脚本会在「这一轮没有产物」的位置留下上一次的产物，下游读到的是同一个路径，分不出新旧。实测出过一整篇附录的正文来自另一次构建。
- **注册表的门开在写盘之前。** 对账发现「结构位没了」必须拦住并交人，不能先覆盖产物再报告错误。`commit` 核对 resolved 对的是不是当前这一批 staging，对不上就拒绝。
- **判据变更即迁移。** 升 `extractorVersion`，走完整对账，留记录。这一轮产出 0 条而上一轮不是 0，当作判据失效处理，不当作「这批材料没有」。

对账四态：

| 状态 | 判据 | 处置 |
|---|---|---|
| 未变 | 位置在，指纹一样 | 沿用原 id |
| 已修订 | 位置在，指纹变了 | 沿用原 id，更新正文。引用不断，而「改过了」看得见 |
| 新增 | 只在新的一批里 | 铸新 id |
| 配不上 | 只在旧的一批里，或同批撞键 | 停下，产对账文件，不写盘 |

对账在配不上时也会给新增的条目铸 id，而那批 id 已经印在待裁定队列里给人看过了，所以它们落盘在 `_staging/<kind>.minted.json`，下一轮带回来。不带的话重铸一批，人写的裁定指向的是一个从不存在的 id，而且不报错。已注销的条目不参加对账，否则裁定过的每轮重进队列，人会开始整批滑过。

## ④ reconcile

第四态不能自动：旧记录找不到位置意味着结构变了（被删、被合并、编号重排），任何自动决定都可能让一条既有引用悄悄指向别的东西，而且不报错。skill 的职责是呈现，不替人做决定。

```bash
resourcify reconcile --pending --kind <kind>   # 逐条：旧条目、被引用次数、新版同范围的条目、依据、可选动作
resourcify reconcile --apply 裁定.json
```

呈现固定四块，缺一块就等于在让人凭印象裁定：旧条目（标题、指纹、来源、被引用多少处，对外发出的数不到就明说数不到）、新版同范围的条目（直接同级一条都没有时往上退一层再找）、依据、可选动作。裁定文件必须有 `by`：

```json
{ "kind": "sop-stage", "by": "客服内容负责人",
  "decisions": [
    { "key": "跨境退款/受理", "action": "supersededBy", "target": "stg_…", "provenance": "human", "basis": "…" },
    { "key": "跨境退款/受理/03", "action": "retire", "reason": "登记差错单改由业务系统自动生成" },
    { "key": "…", "action": "keep", "reason": "写不出理由就选 skip" },
    { "key": "…", "action": "skip" } ] }
```

取代 = `retired` + 一条出边；消失 = `retired` 无出边。`keep` 必须写理由，写不出理由就选 `skip`，不要为了清空队列选 `keep`。没裁定完的留在队列里，清空队列不是目标。每次 apply 留一份记录：裁定人、时间、依据、每条的动作。

## ⑤ explore

探索靠 grep，引用靠 id，`key` 是两者之间的桥。索引按 `key` 铺在文件系统上，路径的前几段就是 key 的前几段，所以 `ls`、`grep`、读文件那一套直接可用，不需要专门的深层检索接口。

收窄四步：`ls` 定类 → `ls` 定范围（路径就是 key，先用它砍掉 90%）→ 在范围里 grep → `cut -f1` 顺回 id。三个停止条件：拿到能写下来的 id 了；这一层已经够回答问题了；连着两次收窄没变小。最常见的浪费是拿到 id 之后继续读完整节、再读所有子项。

```bash
resourcify entry find '客户说钱退不回来'      # 场景入口 → 别名 → 轴 → 索引；空答案退出码 2
resourcify get <id>                            # 条目 + 伴随信息
resourcify view <容器 id> --as-of 2026-09-15   # 现行视图
```

取到条目时，伴随信息与正文一样重要：前向指针、生效期、警示都在同一个返回里，读到就要处理。路径砍不动时切换检索轴，不得退回全库 grep。未命中要报未命中，本库不覆盖与可能有但没找到分开说，**任何一种情况都不得退回模型自身知识作答**。写进产出时只写 id。

资源命中只表示材料已定位。场景要求现行事实、交易状态、权限时，还要按[外部系统协作](external-systems.md)完成核查；没有警示也不能省略必需核查。

## ⑥ curate-entry

输入是一批未命中与绕远的记录，输出是入口层的增量，以及一份「这些缺口其实是组织缺陷」的清单。别名表不靠人一次写完，也不靠模型一次生成，它从未命中里长出来。产出的每一条都是提名，走同一个队列。见[可达性](findability.md)。

```bash
resourcify findability misses
resourcify entry nominate --type alias|axis|entrypoint … --evidence <未命中记录>
resourcify entry adopt --index <n> && resourcify entry build && resourcify findability eval --baseline 基线.json
```

## ⑦ import-doc

`ingest` 因材料变化而跑；`import-doc` 因一份新文档进来而跑，而「这份文档设立了哪些事实」这个问题只在那时出现，而且它停下来等的是另一个人：事实负责人，不是内容负责人。它不引入新机制，只把既有工序串起来，加一步判断：设立还是提及。任免通知**设立**「王芳任复核人」；某份规程里写「复核人：李明」只是**提及**。只有声明了 `asserts` 的 kind 能登记事实。见[事实与支持性系统](facts.md)。

```bash
resourcify source add … --kind source          # 回显会告诉你这一 kind 有没有设立权
resourcify kg assert --kind source --subject 跨境订单财务复核人 --attribute role-holder --value 王芳 --from 2026-07-01 --evidence <src_id>
resourcify kg sweep  --subject 跨境订单财务复核人 --attribute role-holder     # 反查提及 → advisory 提名
resourcify nominate --list                     # 事实队列，等事实负责人
```
