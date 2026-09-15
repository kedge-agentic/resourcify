# resourcify

[English](README.md) | 中文

**把一个行业既有的内容，变成 AI Agent 能可靠引用的资源。**

规程、SOP、教材、手册：有出处、只读、会被反复引用的内容。resourcify 给其中每一条一个稳定的身份、可追溯的来源、可查的时效状态，以及在材料里没有时一句诚实的回答。

由[即见](https://github.com/kedge-agentic)（Kedge Agentic）构建 · 开发者预览版 · Apache-2.0 · Node.js 20.19 及以上 · 核心包零运行时依赖。

## 为什么

Agent 回答「客户说钱退不回来，金额 900 元，该怎么办」时，有五处会出错。五处的共同点是：错误答案与正确答案在数据上无法区分，不报错，没有任何检查会响。

| 静默的错法 | resourcify 返回的是 |
|---|---|
| 使用者的词不是材料的词，检索为空，Agent 凭记忆作答 | 指向已有 id 的别名与场景入口 |
| 一条已被取代的步骤被当作现行版本返回 | 继任者的 id 随条目返回，而且已经是链的末端 |
| 新旧两版的步骤按编号交错排列，这个顺序没有任何材料依据 | 由服务方组装的现行序列 |
| 正文里引用的人名或额度在那之后变了 | 正文不动，附一条警示：现行值与它的证据 |
| 问题在语料之外，Agent 自己把空补上 | `not-covered`，与 `not-found` 分开 |

[一个问题，五处陷阱](docs/answer-path.md)从头到尾走一遍。

## 你拿到什么

- **经得住更新的身份。** `id` 一次铸造、永不复用；`key` 是位置也是配对键；`fingerprint` 只答内容变没变。重抽取时修订的条目沿用 id，结构变了就停下等人。
- **现行状态在同一个返回里。** 每次读取都带取代、生效期、冲突、警示。不用二次查询，不用跟指针。
- **不能自动的地方有人把关。** 配不上的条目、冲突、事实变更进队列，由署名的裁定处理；分析器和 Agent 只能提名。

## 快速开始

```bash
npm install && npm run build && npm test
npm run example
```

示例用两版退款规程和一份任免通知建一个注册表，走完对账与人工裁定，用 REST 和 MCP 提供服务，最后回答上面那个问题。

## 接着读什么

| 你想… | 读 |
|---|---|
| 理解设计 | [概念与边界](docs/overview.md) → [协议](docs/protocol.md) |
| 建一个实例 | [接入与部署](docs/integration.md) → [主循环与七个 skill](docs/workflow.md) |
| 让 Agent 找得到 | [可达性](docs/findability.md) |
| 处理会变的事实 | [事实与支持性系统](docs/facts.md) → [外部系统协作](docs/external-systems.md) |
| 参与开发 | [代码结构与验证](docs/architecture.md) → [实现状态与已知限制](docs/status.md) |

## 软件包

| 包 | 职责 |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | 核心：领域规则、存储端口、用例、CLI、REST |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | 标准 MCP 服务 |
| [`@kedge-agentic/resourcify-skills`](skills) | 七个 `SKILL.md`，任何读它的宿主都能用 |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle：工具、提示词、skill |

宿主框架的绑定（NestJS 等）由各消费方在自己的仓库里维护，只依赖核心包的公开 API。

## 许可

[Apache-2.0](LICENSE)
