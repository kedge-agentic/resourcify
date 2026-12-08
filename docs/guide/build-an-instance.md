# 建立一个实例

本页说明如何为自己的材料建立注册表：声明资源类型、接入抽取器、编写场景表，完成第一次引入和一次更新。请先完成[快速上手](quickstart.md)。

一个实例需要提供两样东西：`kinds.json` 与产出候选文件的抽取器。框架不提供抽取器，也不要求以特定方式实现它。使用入口层插件 `@kedge-agentic/resourcify-findability` 时，另需提供 `coverage.json`。

## 1. 先列出场景，再阅读材料

每行一个场景：`<谁> 为了 <什么> 需要 <什么东西> 的 <什么形态>`。

```
客服 agent 为了 处理跨境退款 需要 那一步的操作要求 的 纯文本
质检 为了 核对是否照做 需要 那一步 的 稳定 id
系统 为了 判断要不要重新培训 需要 那一步 的 指纹
```

列不出三条具体场景时，这批材料暂时不需要资源化。将场景按「需要什么东西」归类，每一类是一种候选资源；每类中的「什么形态」是这种资源需要提供的表现形式。粒度的判断标准是是否有场景需要单独引用它；会被单独引用的每个层级都应当是一条资源，包括阶段、章、节这类容器。

使用入口层插件时，将场景表写入 `coverage.json`，标明本轮是否覆盖：

```json
{ "scenarios": [
    { "scenario": "客服 agent 为了处理跨境退款需要那一步的操作要求", "covered": true },
    { "scenario": "财务为了核对口径需要月结规则", "covered": false } ] }
```

这份声明决定 `entry find` 无结果时返回 `not-covered` 还是 `not-found`，同时作为可达性的评估集。见 [findability.md](../reference/findability.md)。

## 2. 声明资源类型

每种资源需要确定五项：key 的段位、段数与可选段、分隔符、指纹的参与字段、provenance 的取值范围。冲突一律交由人工裁定，不需要声明策略。段位的每一段必须表示位置而不是内容；标题进入 key 后，修改一个错字就会改变身份。

```json
{
  "source":   { "prefix": "src", "position": { "segments": ["体系", "文号"] },
                "fingerprint": { "fields": ["data.locator"] }, "asserts": ["role-holder"] },
  "sop-step": { "prefix": "sop", "position": { "segments": ["流程", "阶段", "步"] },
                "fingerprint": { "fields": ["data.text"] }, "mentions": ["role-holder"] }
}
```

字段含义见 [registry-format.md](../reference/registry-format.md)。`source` 表示原件，每个实例都需要声明。

定稿前对全部段值做一次统计。样本参数给目录时会跨文件统计：

```bash
resourcify keystat --kind sop-step --sample 候选目录/ --candidate-sep '/' --candidate-sep '·'
```

要求每个候选分隔符在段值中出现 0 次，位置冲突 0 组。出现冲突说明段位划分不足，应补充缺少的那一段，不应以哈希后缀规避。

为这种 kind 编写两侧样本：`fixtures/<kind>/pass/*.json` 必须能拼出 key 并算出指纹，`fixtures/<kind>/fail/*.json` 必须报错。只验证应通过的样本不能证明检查有效。

```bash
resourcify validate --kind sop-step --fixtures fixtures/sop-step
```

## 3. 编写抽取器

抽取器读取原件，输出候选文件。它只提供段值，不拼接 key；只提供字段，不计算指纹；不生成 id。

```json
{ "kind": "sop-step", "extractorVersion": "sop-md/1",
  "records": [
    { "segments": ["跨境退款", "初审", "01"],
      "title": "核对订单号、收款账户与下单账户是否一致。",
      "data": { "text": "核对订单号、收款账户与下单账户是否一致。" },
      "sources": [{ "sourceId": "src_…", "heading": "初审" }],
      "provenance": { "data.text": "printed", "title": "derived" },
      "origin": "退款操作规程-2026.md" } ] }
```

切分依据只使用材料自身印刷的结构：编号、标题层级、栏目名。载体无法提供的属性置空，不填入推测值。`provenance` 逐字段标注来源；模型整页转写与逐条查看的结果需要分别标注。

指纹的输入不在条目中时（正文在外部文件、切片按字节数计算），将 kind 声明为 `fingerprint: { external: "口径" }`，并在每条记录中自带 `fingerprint`。

抽取器的版本写入 `extractorVersion`。判定规则变更时升级版本，重新执行完整对账。

## 4. 第一次引入

```bash
export RESOURCIFY_REGISTRY=/srv/registry
resourcify init --path /srv/registry --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-facts
cp kinds.json coverage.json /srv/registry/

resourcify source add --kind source --locator 规程.md --segment 客服规 --segment '客服规〔2024〕7号' \
  --doc-number '客服规〔2024〕7号' --from 2024-03-01 --basis printed --media-type text/markdown
# 输出第一列是 src_… 形式的 id

node 抽取器.mjs 规程.md <src_id> > 候选.json
resourcify ingest    --kind sop-step --from 候选.json --source <src_id> --extractor-version sop-md/1
resourcify reconcile --kind sop-step
resourcify validate  --kind sop-step
resourcify commit    --kind sop-step
resourcify index build --kind sop-step
```

`init` 创建注册表并在清单 `resourcify.json` 中声明插件；只使用核心时省略 `--plugin`，也不需要复制 `coverage.json`。`ingest --source` 在验收之前检查每条记录的 `sources[]` 中包含该 id，且该 id 已经登记。第一次引入时对账结果全部为新增。`validate` 报告 error 时，`commit` 会拒绝提交。每一条写入的条目都产生一个版本 id（`ver_…`），`resourcify history <id>` 列出一个对象的全部版本。

使用入口层插件时，运行一次评估集并保存基线：

```bash
resourcify findability eval --out 基线.json
```

## 5. 一次更新

新版本材料进入时，先登记新原件。新文件的废止条款中出现旧文号时，用 `--supersedes` 直接建立取代关系：

```bash
resourcify source add --kind source --locator 规程-2026.md --segment 客服规 --segment '客服规〔2026〕3号' \
  --doc-number '客服规〔2026〕3号' --from 2026-05-01 --basis printed \
  --supersedes '客服规〔2024〕7号' --supersedes-text '本规程施行之日起废止《…》（客服规〔2024〕7号）。'
```

然后重新运行抽取、`ingest` 与 `reconcile`。对账有四种结果：

| 结果 | 处置 |
|---|---|
| 未变 | 沿用原 id |
| 已修订 | 沿用原 id，更新正文，产生新版本 |
| 新增 | 生成新 id |
| 无法配对 | 退出码 2，不写入；使用 `reconcile --pending --kind sop-step` 查看队列 |

无法配对的每一条需要人工裁定。裁定文件需注明裁定人、每条的动作与依据：

```json
{ "kind": "sop-step", "by": "内容负责人",
  "decisions": [
    { "key": "跨境退款/受理/01", "action": "supersededBy", "target": "sop_…", "provenance": "human", "basis": "…" },
    { "key": "跨境退款/受理/02", "action": "inherit", "reason": "所属阶段已被整体取代，不逐条对应" },
    { "key": "跨境退款/受理/03", "action": "retire", "reason": "新规程中没有对应的步骤" } ] }
```

`retire` 表示废止且无替代，所属阶段即使被整体取代，这一条也不继承；`inherit` 表示随所属阶段的取代取得答案，要求某一级容器已被取代。对账判为 `moved` 的条目（位置仍在，旧内容出现在新批的另一个位置上，常见于编号重排），确认是原地修订时用 `keep` 并写明理由，内容确实移到了别处时用 `supersededBy` 指向新位置上的条目。

```bash
resourcify reconcile --apply 裁定.json
resourcify reconcile --kind sop-step && resourcify validate --kind sop-step && resourcify commit --kind sop-step && resourcify index build --kind sop-step
resourcify findability eval --baseline 基线.json      # 入口层插件；指标下降时退出码 2
```

流程整体重组时，在容器这一层建立取代关系（旧阶段取代为新阶段），子项按继承规则取得答案，不逐条强行配对。继承的前提是阶段的 kind 在 `fields` 中声明了以步骤为单元的字段；没有这项声明，阶段不是步骤的容器。

## 6. 材料中提及的事实

材料中出现的人名、额度是「某份材料在某日的表述」，不进入注册表。事实由事实库插件 `@kedge-agentic/resourcify-facts` 维护。设立性的材料（例如任免通知）使用 `kg assert` 登记事实，`kg sweep` 反查提及并产出警示候选，事实负责人使用 `nominate --apply` 裁定。只有在 `kinds.json` 中声明了 `asserts` 的 kind 具有设立权。详见 [facts.md](../reference/facts.md)。

## 下一步

向应用与 Agent 提供注册表：[serve.md](serve.md)。九个 skill 让 Agent 执行以上步骤：[workflow.md](../reference/workflow.md)。
