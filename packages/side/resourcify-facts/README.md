# @kedge-agentic/resourcify-facts

resourcify 的事实库插件。挂到 `resourcify kg` 与 `resourcify nominate` 下。

注册表只维护资源的身份与版本，不回答「材料中的陈述今天是否仍然成立」。现行值（谁任局长、阈值是多少）由事实库回答：每条事实带有效区间与证据，旧事实注销并建立取代关系，不静默覆盖。事实变更后，反查提及它的资源，产出警示候选，经人工裁定后写入核心的警示槽位；资源正文不作修改。

## 读取与日期

与核心同一原则：读取默认与日期无关，`--as-of`（库接口中的 `asOf`）只指生效时间，必须显式给出。

- 不给日期时，现行事实是登记状态为 `active`（未被取代）的那一条。取代关系登记即成立：预先登记一项尚未生效的继任事实，旧事实立即注销。生效期 `[from, to)` 作为描述返回。插件不读取当前时间。
- 给出日期时，按那一天的有效期取舍。
- 两种读法下有多条候选时都抛出 `FactConflict`，不从中任选一项。
- `kg sweep` 写出的警示只陈述登记了什么、依据哪条事实、自何日生效，例如「本条提及的「李明」已登记由 王芳 继任（跨境订单财务复核人；事实 fact_…，自 2026-07-01 生效，证据 src_…）」。
- `kg audit` 不给日期时只报与日期无关的问题；「有效期已过但仍为现行」只在给出 `--as-of` 时按那一天检查。

## 安装与声明

```sh
npm install @kedge-agentic/resourcify @kedge-agentic/resourcify-facts
resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-facts
```

示范注册表：`resourcify demo --reset --plugin @kedge-agentic/resourcify-facts`。

## 命令

| 命令 | 作用 |
|---|---|
| `kg facts [--subject] [--as-of]` | 列出事实，`●` 为现行。不给 `--as-of` 时按登记状态，与日期无关 |
| `kg assert …` | 登记事实。只有声明了 `asserts` 的 kind 可以设立 |
| `kg sweep --subject --attribute` | 反查提及，产出警示候选。已有依据同一事实的警示时不再提名 |
| `kg audit [--as-of]` | 未被取代的多条事实与事实候选队列；给出 `--as-of` 时另报那一天已过期的事实 |
| `kg kinds [--json]` | 哪些 kind 声明了 `asserts` 与 `mentions`，并检查形状。核心原样保存这两项、不解释它们 |
| `nominate …` | 候选入口与事实负责人裁定 |

## 库接口

`openFacts(ctx, registry)` 给出一个挂载范围内的只读视图（`facts`、`currentValue`、`nominations`、`nominate`），可见性依据核心 `Registry.evidenceIds`。`describeFacts`、`factAudit(ctx, registry, { asOf? })` 供 MCP 等门面合并进自述与审计。数据存放在注册表的 `kg/store.json` 与 `_pending/facts.json`。
