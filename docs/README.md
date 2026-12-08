# 文档

教程在 `guide/`，按任务组织；参考在 `reference/`，按主题组织，只陈述当前行为；贡献者文档在 `contributing/`；设计理由在 `rationale.md`；逐版本的变更与兼容性策略在 [CHANGELOG.md](../CHANGELOG.md)。

## 教程

| 页 | 内容 |
|---|---|
| [quickstart.md](guide/quickstart.md) | 使用自带的示例语料，从两份规程到一次带证据的应答 |
| [build-an-instance.md](guide/build-an-instance.md) | 为自己的材料编写 `kinds.json`、接入抽取器，完成第一次引入与一次更新 |
| [serve.md](guide/serve.md) | 通过 REST、标准 MCP 或 DeepSeek Harness 向应用与 Agent 提供注册表 |

## 参考

| 页 | 内容 |
|---|---|
| [concepts.md](reference/concepts.md) | 资源的定义、五层产物、粒度、框架与判定规则的边界 |
| [protocol.md](reference/protocol.md) | 八项不变量、文档引用的写法、版本核对与 `resolve` 的状态、服务层五条规则、时效关系、伴随信息、生效期、验收检查 |
| [workflow.md](reference/workflow.md) | 主循环、九个 skill 的职责与人工裁定点、每一步对应的命令 |
| [findability.md](reference/findability.md) | 入口层插件：入口层、覆盖声明、可达性的三项指标 |
| [facts.md](reference/facts.md) | 事实插件：事实的治理、支持性系统的三个接口、写入权限规则 |
| [external-systems.md](reference/external-systems.md) | 方案层与场景层的外部能力声明，引入侧与检索侧的义务 |
| [cli.md](reference/cli.md) | 每条命令的参数与退出码 |
| [registry-format.md](reference/registry-format.md) | `kinds.json`、候选文件、注册表目录布局、各类文件的格式 |
| [api.md](reference/api.md) | REST 接口、MCP 资源与工具、dsh 工具、库 API |

## 贡献者

| 页 | 内容 |
|---|---|
| [architecture.md](contributing/architecture.md) | 代码地图：分层结构、强制规则、存储端口、读取路径、包与依赖 |
| [testing.md](contributing/testing.md) | 如何运行测试、各测试套件的覆盖范围、环境变量 |
| [limitations.md](contributing/limitations.md) | 已知限制与未经验证的方面 |

## 设计理由

[rationale.md](rationale.md)：为什么需要一个框架、五处静默错误、实例的经验、各项设计的代价、尚未解决的设计问题。
