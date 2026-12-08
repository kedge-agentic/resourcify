# @kedge-agentic/dsh-resourcify

[English](README.md) | 中文

[resourcify](../../../README.zh.md) 的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）bundle。为 Agent 提供八个读取注册表的核心工具，以及注册表所声明插件的至多五个工具、一段要求在材料未覆盖时不得依据模型自身知识作答的系统提示词，以及九个 resourcify skill。

## 安装

```sh
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

从本仓库的检出安装（要先构建核心包）：

```sh
npm run build                                   # 仓库根目录
dsh plugin --profile web add link:$PWD/packages/dsh/dsh-resourcify
```

然后指定注册表根目录：设置环境变量 `RESOURCIFY_REGISTRY`，或在 profile 的 `cordis.patch.yml` 中按 id 覆盖这一行：

```yaml
- id: resourcify
  name: '@kedge-agentic/dsh-resourcify'
  config:
    registry: /srv/registry
    kinds: [sop-stage, sop-step]     # 挂载范围；未指定时挂载全部已声明的 kind
```

插件工具只为注册表清单（`resourcify.json` 的 `plugins`）中声明的插件注册：

```sh
resourcify init --path /srv/registry --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-facts --plugin @kedge-agentic/resourcify-proposals
```

清单在 bundle 加载（`apply`）时读取一次。修改 `plugins` 之后重新加载插件。`plugins` 形状不对时 `apply` 抛出错误。

使用 `dsh web --dump-config | grep resourcify` 核对，然后向 Agent 提出一个注册表覆盖的问题。

## Agent 获得的能力

| 工具 | 作用 | 不会 |
|---|---|---|
| `resourcify_find` | 依据任务原话查找候选 id；`not-covered` 与 `not-found` 是最终答案（入口层插件） | 转而依据模型自身的知识作答 |
| `resourcify_get` | 一条条目连同伴随信息（取代、生效期、冲突、警示），在同一个返回中 | 只返回条目而不带伴随信息 |
| `resourcify_view` | 容器的现行视图，由服务方组装；默认与日期无关，给出 `asOf` 时只按生效时间取舍 | 由 Agent 自行拼接新旧步骤 |
| `resourcify_resolve` | 一次核对全部引用；引用的版本不再是现行时，`changed` 为 `content` 或 `metadata`（版本核对） | 把查不到的版本当作未改 |
| `resourcify_history` | 列出一个对象的全部版本，或取回某个版本 id 的完整记录 | 改写或丢弃过去的版本 |
| `resourcify_current_value` | 事实的现行值与证据（事实插件），只在证据处于范围内时可见 | 调用外部提供方 |
| `resourcify_nominate` | 将事实、实体链接、警示提交到人工审核队列（事实插件） | 直接写入决定 |

核心工具始终注册：`resourcify_get`、`resourcify_view`、`resourcify_resolve`、`resourcify_history`、`resourcify_describe`、`resourcify_list`、`resourcify_inbox`、`resourcify_audit`。插件工具只在声明时注册：`@kedge-agentic/resourcify-findability` 提供 `resourcify_find`；`@kedge-agentic/resourcify-facts` 提供 `resourcify_current_value` 与 `resourcify_nominate`；`@kedge-agentic/resourcify-proposals` 提供 `resourcify_proposals` 与 `resourcify_propose`。三个插件都声明时共十三个工具。未声明的插件，在 `resourcify_describe`、`resourcify_inbox`、`resourcify_audit` 中也没有它的那一部分。

系统提示词向模型陈述同样的规则，只提到已注册的工具，只在工具可见的范围内出现。

引入不是工具。随包的九个 skill（`model-scenarios`、`add-kind`、`migrate-kind`、`ingest`、`reconcile`、`import-doc`、`record-change`、`explore`、`curate-entry`）通过宿主的 shell 调用 `resourcify` CLI；两处人工裁定（`reconcile --apply`、`nominate --apply`）要求带署名的裁定文件，模型无法绕过。

## 边界

- 一个组合对应一个注册表：工具名固定。另一类受众使用另一个 profile 或 agent preset，这对应 resourcify 的挂载范围（I7）。
- 当前版本只支持本地注册表。远端注册表通过 `resourcify serve`（REST）或远端 `Store` 后端访问，两者都不在本 bundle 中。
- dsh 是开发者预览版。peer 依赖固定在 `0.1.5-rc.2`，升级需要有意进行。
- Node 22.19 及以上与 pnpm，与 dsh 一致。本包有意不加入仓库的 npm workspace：在本目录执行 `pnpm install`，在根目录执行 `npm run test:dsh`。

## 开发

```sh
cd packages/dsh/dsh-resourcify
pnpm install
pnpm test          # 在临时注册表上验证每个工具，schema 经过 dsh 真实的 defineTool
pnpm build
```

发布前将 `link:` 依赖替换为已发布的 `@kedge-agentic/resourcify`、`@kedge-agentic/resourcify-facts`、`@kedge-agentic/resourcify-findability`、`@kedge-agentic/resourcify-proposals` 与 `@kedge-agentic/resourcify-skills` 的版本范围。
