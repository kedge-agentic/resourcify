# @kedge-agentic/dsh-resourcify

[English](README.md) | 中文

[resourcify](../../../README.zh.md) 的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）bundle。给 Agent 五个读注册表的工具、一段禁止在材料里没有时退回模型知识的系统提示词，以及七个 resourcify skill。

## 安装

```sh
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

从本仓库的检出安装（要先构建核心包）：

```sh
npm run build                                   # 仓库根目录
dsh plugin --profile web add link:$PWD/packages/dsh/dsh-resourcify
```

然后指定注册表根目录：环境变量 `RESOURCIFY_REGISTRY`，或者在 profile 的 `cordis.patch.yml` 里按 id 覆盖这一行：

```yaml
- id: resourcify
  name: '@kedge-agentic/dsh-resourcify'
  config:
    registry: /srv/registry
    kinds: [sop-stage, sop-step]     # 挂载范围;不给就挂全部声明的 kind
```

用 `dsh web --dump-config | grep resourcify` 核对，然后问 Agent 一个注册表覆盖的问题。

## Agent 拿到什么

| 工具 | 做什么 | 绝不 |
|---|---|---|
| `resourcify_find` | 从任务原话找候选 id；`not-covered` 与 `not-found` 是最终答案 | 退回模型知识 |
| `resourcify_get` | 一条条目连同伴随信息（取代、生效期、冲突、警示），同一个返回 | 只给裸条目 |
| `resourcify_view` | 容器在某个日期的现行视图，由服务方组装 | 让 Agent 自己交错拼新旧步骤 |
| `resourcify_current_value` | 事实的现行值与证据，只在证据处于范围内时可见 | 调外部提供方 |
| `resourcify_nominate` | 把事实、实体链接、警示排进人工审核队列 | 写下决定 |

系统提示词那一段把同样的规矩讲给模型听，只在工具可见的范围里出现。

纳入不是工具。随包的七个 skill（`model-scenarios`、`add-kind`、`ingest`、`reconcile`、`import-doc`、`explore`、`curate-entry`）通过宿主的 shell 调 `resourcify` CLI；两道人工门（`reconcile --apply`、`nominate --apply`）要求带署名的裁定文件，模型没有绕过去的捷径。

## 边界

- 一个组合一个注册表：工具名固定。另一个受众用另一个 profile 或 agent preset，这就是 dsh 里的挂载范围（I7）。
- 这一版只支持本地注册表。远端注册表走 `resourcify serve`（REST）或远端 `Store` 后端，都不在这个 bundle 里。
- dsh 是开发者预览版。peer 版本钉在 `0.1.5-rc.2`，升级要有意为之。
- Node 22.19 以上与 pnpm，与 dsh 一致。这个包有意不进仓库的 npm workspace：在这里 `pnpm install`，在根目录 `npm run test:dsh`。

## 开发

```sh
cd packages/dsh/dsh-resourcify
pnpm install
pnpm test          # 在临时注册表上测每个工具,schema 走 dsh 真实的 defineTool
pnpm build
```

发布前把两个 `link:` 依赖换成已发布的 `@kedge-agentic/resourcify` 与 `@kedge-agentic/resourcify-skills` 的版本范围。
