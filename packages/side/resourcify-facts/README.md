# @kedge-agentic/resourcify-facts

resourcify 的事实库插件。挂到 `resourcify kg` 与 `resourcify nominate` 下。

注册表只维护资源的身份与版本，不回答「材料中的陈述今天是否仍然成立」。现行值（谁任局长、阈值是多少）由事实库回答：每条事实带有效区间与证据，旧事实注销并建立取代关系，不静默覆盖。事实变更后，反查提及它的资源，产出警示候选，经人工裁定后写入核心的警示槽位；资源正文不作修改。

## 安装与声明

```sh
npm install @kedge-agentic/resourcify @kedge-agentic/resourcify-facts
resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-facts
```

示范注册表：`resourcify demo --reset --plugin @kedge-agentic/resourcify-facts`。

## 命令

| 命令 | 作用 |
|---|---|
| `kg facts [--subject] [--as-of]` | 查询事实与现行值 |
| `kg assert …` | 登记事实。只有声明了 `asserts` 的 kind 可以设立 |
| `kg sweep --subject --attribute` | 反查提及，产出警示候选 |
| `kg audit` | 过期事实与事实候选队列 |
| `nominate …` | 候选入口与事实负责人裁定 |

## 库接口

`openFacts(ctx, registry)` 给出一个挂载范围内的只读视图（`facts`、`currentValue`、`nominations`、`nominate`），可见性依据核心 `Registry.evidenceIds`。`describeFacts`、`factAudit` 供 MCP 等门面合并进自述与审计。数据存放在注册表的 `kg/store.json` 与 `_pending/facts.json`，与拆分之前相同。
