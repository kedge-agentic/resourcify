# resourcify

[English](README.md) | 中文

将规程、SOP、教材、手册等既有内容转换为 AI Agent 能够可靠引用的资源：每条资源具有稳定的 id、可追溯的原件来源和现行状态；材料更新时 id 保持不变；材料未覆盖的问题返回明确的 `not-covered`，而不是空结果。

开发者预览版 · Apache-2.0 · Node.js 20.19 及以上 · 核心包无运行时依赖。

## 功能

- 为每条内容生成一次生成、永不复用的 id；位置以 key 表示，内容变化以 fingerprint 表示。
- 重新抽取时按位置配对：已修订的沿用 id，新增的生成新 id，无法配对的暂停并交由人工裁定，裁定完成前不写入。
- 读取一条资源时同时返回其现行状态：取代它的条目（已解析到链条末端）、生效期、冲突、警示，不需要二次查询。
- 按日期组装容器的现行视图：被取代的子项替换为目标，已废止的移除并保留记录，不由 Agent 自行拼接新旧步骤。
- 以任务原话检索：场景入口、别名、主题轴；空结果区分 `not-covered`（本库不覆盖）与 `not-found`（覆盖范围内未找到）。
- 材料中提及的事实（在任人员、额度等）单独治理，附带有效期与证据；事实变化时正文与指纹不变，受影响的条目附加警示。
- REST、标准 MCP、DeepSeek Harness bundle 三种门面共用同一条读取路径；挂载范围按 kind 隔离。
- 七个 `SKILL.md` 使 Agent 能够执行引入、裁定、检索和入口维护，只在必须由人工决定的位置暂停。

## 架构

```text
原件（内容方保管）──实例抽取器──▶ 候选记录 ──▶ resourcify 注册表 ──▶ REST · MCP · dsh ──▶ 宿主应用 / Agent
                                           id · key · fingerprint                         │
                                           对账 · 裁定 · 伴随信息 · 事实 ◀── 只能提交候选 ── 外部系统（事实 · 业务状态）
```

框架负责身份、更新、服务和一致性；从材料中识别边界的判定规则归实例，框架只调用它。

## 安装

```bash
# 命令行
npm install -g @kedge-agentic/resourcify
resourcify

# 标准 MCP 服务
npx @kedge-agentic/resourcify-mcp --registry /srv/registry --kinds sop-stage,sop-step

# DeepSeek Harness
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

从源码安装：

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build && npm test
```

## 使用

三条命令看到它做什么：

```bash
resourcify demo                              # 建出一份带内容的示范注册表
resourcify describe                          # 结构、关系、事实库、覆盖声明、队列
resourcify entry find '客户说钱退不回来'      # 从任务的原话出发
```

示范语料是客服退款 SOP：两个版次、一次跨层级取代、一次任职变更。它由程序化的种子每次真正跑一遍流水线建出来，因此不会与实现脱节。

建立自己的一份：

```bash
resourcify init                              # 写入 source 与 note 两个起步声明并设为激活
resourcify registry list                     # 列出已知的注册表
resourcify registry use <名称或路径>          # 切换当前激活的一份
```

起步模板不是建模的结果。真实语料请先走 `model-scenarios` 与 `add-kind` 确定段位与指纹口径。

引入一批材料：

```bash
resourcify source add --kind source --locator 规程.md --segment 客服规 --segment '客服规〔2026〕3号' --doc-number '客服规〔2026〕3号' --from 2026-05-01
resourcify ingest    --kind sop-step --from 候选.json --source <src_id> --extractor-version sop-md/1
resourcify reconcile --kind sop-step        # 存在无法配对的条目时退出码为 2，需要先裁定
resourcify validate  --kind sop-step
resourcify commit    --kind sop-step
resourcify index build --kind sop-step
```

读取：

```bash
resourcify entry find '客户说钱退不回来'      # 候选 id；不覆盖或未找到时退出码为 2
resourcify get  <id>                           # 条目与伴随信息
resourcify view <容器 id> --as-of 2026-09-15   # 现行视图
```

提供服务：

```bash
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token>
```

使用自带示例完整走一遍：[快速上手](docs/guide/quickstart.md)。

## 开发与验证

```bash
npm run build && npm run typecheck && npm test   # 核心包与 MCP
npm run test:dsh                                  # dsh bundle，使用 pnpm
node scripts/review-check.mjs                     # 评审回归
```

| 包 | 职责 |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | 核心：领域规则、存储端口、用例、CLI、REST |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | 标准 MCP 服务 |
| [`@kedge-agentic/resourcify-skills`](skills) | 七个 `SKILL.md` |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | DeepSeek Harness bundle |

代码结构与提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 边界

- 框架不提供抽取器。判定规则归实例；框架规定候选记录的格式、验收方式和发布方式。
- 发布尚未实现跨条目、索引、闭包、变更记录的原子事务。请使用单写者、离线构建、验收后发布的方式。
- kind 挂载控制的是资源范围，不是租户隔离。用户授权与租户隔离由部署与宿主负责。
- 本地事实库只回答本地登记的事实，不转发远程提供方。
- `view --as-of` 依据当前存储的正文与关系过滤生效期，不是历史快照。

完整清单见[已知限制](docs/contributing/limitations.md)。

## 文档

[docs/README.md](docs/README.md) 是索引：教程在 `docs/guide/`，参考在 `docs/reference/`，贡献者文档在 `docs/contributing/`，设计理由在 [`docs/rationale.md`](docs/rationale.md)，逐版本的变更与兼容性策略在 [CHANGELOG.md](CHANGELOG.md)。

## 许可

[Apache-2.0](LICENSE)
