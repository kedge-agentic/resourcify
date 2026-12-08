# @kedge-agentic/resourcify-findability

resourcify 的入口层插件。挂到 `resourcify entry` 与 `resourcify findability` 下。

核心保证的是取得 id 之后的性质：身份、版本、取代与注销。从一个任务的用词出发能否到达对应的 id，由入口层负责：别名、轴、场景入口都来自真实的未命中记录，经人工采纳后重建；覆盖声明区分「本库不覆盖」（not-covered）与「应当有但没找到」（not-found）。入口层是一层完全可重建的派生物，只指向已存在的 id，不生成 id，不修改条目。

## 安装与声明

```sh
npm install @kedge-agentic/resourcify @kedge-agentic/resourcify-findability
resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-findability
```

声明之后，把场景覆盖声明 `coverage.json` 放进注册表目录，格式见 [docs/reference/registry-format.md](../../../docs/reference/registry-format.md#coveragejson)。`resourcify init` 不创建它；只使用核心的注册表不需要它。

示范注册表：`resourcify demo --reset --plugin @kedge-agentic/resourcify-findability`。

## 命令

| 命令 | 作用 |
|---|---|
| `entry find '<任务原话>'` | 依次尝试场景入口、别名、轴、索引；空结果带类型 |
| `entry axes` | 列出全部轴 |
| `entry nominate …` | 提交别名、轴或场景入口候选，必须带 `--evidence` |
| `entry adopt --index <n>`、`entry build` | 采纳候选、重建入口层 |
| `findability misses` | 未命中记录按目的原话聚类 |
| `findability eval` | 首步收窄率、到达步数、空答案正确率 |
| `findability audit` | 反复出现的未命中、覆盖缺口与内容候选 |

## 库接口

`openFindability(ctx, registry).find(purpose)` 在一个挂载范围内查找，范围判断仍由核心 `openRegistry` 完成。`describeFindability`、`findabilityAudit` 供 MCP 等门面合并进自述与审计。数据存放在注册表的 `coverage.json`、`entry/` 与 `_derived/entry.json`。
