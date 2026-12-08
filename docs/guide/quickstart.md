# 快速上手：从两份规程到一次应答

## 最短的一条路

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
npm install -g ./packages/libs-core/resourcify   # 包尚未发布到 npm，从源码安装
resourcify demo --lang zh --plugin @kedge-agentic/resourcify-findability   # 建出一份带内容的示范注册表
resourcify describe         # 看清里面有什么
resourcify entry find '客户说钱退不回来'
```

不给 `--lang` 时按系统语言选择语料。`entry find` 由入口层插件 `@kedge-agentic/resourcify-findability` 提供，`--plugin` 在示范注册表中声明它，并由它补写入口层的示范数据。最后一条命令输出 `via alias · 3 条`，第一行是「初审」阶段的 id。

示范语料是客服退款 SOP：两个版次、一次跨层级取代、一次任职变更。它由程序化的种子每次真正跑一遍流水线建出来，因此不会与实现脱节。原件与裁定记录都保留在注册表中，可以逐条查看。

要从零建立自己的一份，用 `resourcify init`：它写入 `source` 与 `note` 两个起步声明；需要插件时用 `--plugin <包名>` 声明，随后 `resourcify describe` 会告诉你还缺什么。起步模板不是建模的结果，真实语料请走 `model-scenarios` 与 `add-kind`。

## 完整的一遍

以下使用仓库自带的示例脚本完整走一遍：登记原件、抽取、对账、裁定、发布、检索、事实变更、最终应答。大约需要十分钟，只需要 Node.js 20.19 及以上。

语料在 `examples/sop-refund/材料/`：一份 2024 版退款规程、一份流程经过重组的 2026 版规程、一份任免通知。抽取器是 `examples/sop-refund/extract.mjs`，它属于实例，不属于框架。

## 1. 构建

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
```

执行 `node packages/libs-core/resourcify/dist/cli/main.js` 能看到命令一览，即构建成功。

## 2. 引入 2024 版

```bash
examples/sop-refund/run.sh /tmp/reg
```

脚本先用 `init --plugin` 声明三个插件：事实库、入口层与 REST 门面，随后按 `ingest` skill 的顺序执行。请留意输出中的以下内容：

- `位置冲突 0 组`：确定段位之前对全部段值做过统计，候选分隔符在段值中出现 0 次，位置冲突 0 组。
- 2024 版的三个阶段与若干步骤写入注册表，索引建立完成。`ls /tmp/reg/sop-step/index/跨境退款/` 可以看到按阶段划分的 TSV 索引文件。

## 3. 引入 2026 版，出现无法配对的条目

同一个脚本随后导入 2026 版。2026 版将「受理」阶段改名为「初审」并减少了一个步骤，因此对账报告 `无法配对 1`，退出码为 2，不写入注册表。

脚本接着展示待裁定队列（`reconcile --pending`），写入一份裁定文件在阶段这一层建立取代关系，再对步骤这一层裁定。中间有一次刻意的 `commit` 被拒绝：两条标记为 `skip` 的条目尚未裁定，对账未通过时不允许写入。裁定完成后提交，输出中包含 `已注销留档`：被取代的旧条目保留在注册表中，外部已经发出的引用仍然可以解析。

脚本最后演示入口层插件：`entry find '客户说钱退不回来'` 起初未命中；提交一条别名候选并采纳之后，再次查询即可经别名到达「初审」。

## 4. 事实变更

```bash
examples/sop-refund/kg.sh /tmp/reg
```

规程正文写着「复核人：李明」。脚本导入任免通知，用 `kg assert` 登记王芳自 2026-07-01 起担任复核人，旧事实注销并建立取代关系；`kg sweep` 反查哪些条目提及李明，产出警示候选；事实负责人裁定后，警示附加到条目上。

请查看输出末尾的这一行：

```
指纹：<x>（变更前 <x>）
```

两个值相同：事实变更后，条目正文与指纹没有任何修改。

## 5. 一次完整应答

```bash
examples/sop-refund/answer.sh /tmp/reg
```

问题是「客户说钱退不回来，金额 900 元，该怎么办」。脚本逐步展示：

| 步骤 | 命令 | 输出 |
|---|---|---|
| 到达 | `entry find '客户说钱退不回来'` | `via alias`，经别名到达候选 id |
| 现行状态 | `get <旧 id>` | `状态 retired；已被取代 → <新 id>`，并标明继承自所属阶段，非逐条对应 |
| 成串内容 | `view <审批阶段 id> --as-of 2026-09-15` | 服务方组装的有效子项序列 |
| 事实 | `get <步骤 id>` | 正文仍为「复核人：李明」，伴随信息中的警示注明李明已登记由王芳继任、所依据的事实 id、生效日期与证据；现行值另向事实库查询 |
| 超出范围 | `entry find '财务为了核对口径需要月结规则'` | `not-covered`，退出码 2 |

最后是应当写出的答案：按 `sop_…` 执行报财务复核，并说明三点：引用的是取代之后的版本、复核人已经变更、月结分录不在覆盖范围内。产出中只写 id。

## 6. 通过接口取得同一条答案

```bash
examples/sop-refund/serve.sh /tmp/reg
```

启动一个只挂载 `sop-stage,sop-step` 的 REST 服务。脚本演示挂载范围（`source` 未挂载，查询它返回 `out-of-scope`）、使用旧 id 查询得到取代目标、容器视图、批量核对引用（`POST /resolve`）、两种空结果对应的两个状态码，以及 MCP 的配置写法。

## 下一步

- 为自己的材料建立实例：[build-an-instance.md](build-an-instance.md)。
- 向应用与 Agent 提供注册表：[serve.md](serve.md)。
- 这五步为什么属于协议：[reference/protocol.md](../reference/protocol.md)。
