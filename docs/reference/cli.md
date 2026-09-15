# 命令行

```
resourcify <命令> [参数] [--registry <目录>]
```

`--registry` 默认取 `$RESOURCIFY_REGISTRY`，未设置时为 `./registry`。需要人工处理的信息输出到 stderr，结果输出到 stdout。

退出码：

| 退出码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 用法错误或数据错误 |
| 2 | 需要人工处理：对账存在无法配对的条目、空结果、评估指标下降、提交被检查拦下、`get` 或 `view` 未命中 |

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
| `reconcile --kind <kind> [--against <上一版注册表根目录>]` | 四态对账。存在无法配对的条目时写入对账文件与待裁定队列，以退出码 2 结束，不写入已对账产物 |
| `validate --kind <kind> [--report json]` | 验收已对账产物；没有时验收已写入的条目。存在 error 时以退出码 1 结束 |
| `commit --kind <kind>` | 写入注册表。核对已对账产物对应当前 staging，重新验收，存在 error 时以退出码 2 结束 |
| `index build --kind <kind>` | 建立索引。已注销的条目不进入索引 |

## 裁定

| 命令 | 说明 |
|---|---|
| `reconcile --pending --kind <kind>` | 呈现待裁定队列：旧条目、被引用次数、新版同范围条目、依据、可选动作 |
| `reconcile --apply <裁定.json>` | 按裁定文件建立关系、注销条目、重算闭包、写入裁定记录。裁定文件必须包含 `by` |

## 读取

| 命令 | 说明 |
|---|---|
| `get <id>` | 条目与伴随信息。未命中或范围外时以退出码 2 结束 |
| `view <容器 id> [--as-of <日期>]` | 容器在指定日期的现行视图 |
| `entry find '<任务原话>'` | 依次尝试场景入口、别名、轴、索引。空结果输出类型并以退出码 2 结束 |

## 入口层

| 命令 | 说明 |
|---|---|
| `entry axes` | 列出轴 |
| `entry nominate --type alias --from <任务词> --to <材料词> --evidence <记录> [--provenance <来源>]` | 提交别名候选 |
| `entry nominate --type axis --name <轴名> (--value '<取值>=<id>,<id>')… \| --values <JSON> --evidence <记录>` | 提交轴候选 |
| `entry nominate --type entrypoint --scenario '<场景>' --ids <id>,<id> --evidence <记录>` | 提交场景入口候选 |
| `entry` | 列出待采纳的候选，`model:*` 来源排在后面 |
| `entry adopt --index <n>` | 采纳第 n 条候选 |
| `entry build` | 从已采纳的候选重建入口层 |
| `findability misses [--since <日期>] [--format json]` | 未命中记录按目的原话聚类 |
| `findability eval [--set <场景表>] [--baseline <上次结果>] [--out <文件>]` | 三项指标。给出基线且指标下降时以退出码 2 结束 |

## 事实

| 命令 | 说明 |
|---|---|
| `kg facts [--subject <主体>] [--as-of <日期>]` | 列出事实；无结果时以退出码 2 结束 |
| `kg assert --kind <kind> --subject <主体> --attribute <属性> --value <取值> --from <日期> [--to <日期>] --evidence <id> [--provenance <来源>]` | 登记事实。kind 必须声明了该属性的设立权，证据必须是已登记的条目 |
| `kg sweep --subject <主体> --attribute <属性>` | 在声明了 `mentions` 的 kind 中反查提及，产出警示候选 |
| `nominate --type fact\|entity-link\|advisory --basis <依据> --evidence <id> [字段]…` | 提交一条候选 |
| `nominate --from <候选.json>` | 批量提交候选 |
| `nominate --list` | 事实队列 |
| `nominate --apply <裁定.json>` | 按 `{ by, accept[], reject[] }` 裁定 |
| `changes [--since <日期>] [--format json]` | 变更记录 |

## 服务

| 命令 | 说明 |
|---|---|
| `serve [--port 8787] [--host 127.0.0.1] [--kinds a,b] [--token <token>]` | 启动 REST 服务。`--kinds` 为挂载范围。端口被占用时以退出码 1 结束 |
