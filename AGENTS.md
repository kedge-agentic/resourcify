# AGENTS.md

resourcify 将既有行业内容转换为 Agent 能够可靠引用的资源。修改 `packages/` 之前先阅读 [docs/contributing/architecture.md](docs/contributing/architecture.md)；修改文档时遵守 [CONTRIBUTING.md](CONTRIBUTING.md) 中的文档规则。

## 始终遵守的规则

- 核心只做两件事：描述资源与维护版本（含版本核对）。资源被消费后不再负责，是否跟进由业务系统决定。新功能先问「它是描述资源或维护版本吗」，不是就做成插件包（`packages/side/`，由 `resourcify.json` 的 `plugins` 声明），核心不得依赖它。见 [docs/rationale.md](docs/rationale.md#范围描述与版本)。
- 插件同样遵守这些规则：读取默认与日期无关、无法决定时显式报告、Agent 只提交候选、每种接入方式都能取回被引用的那一版。核心不处理插件的概念，接入方式只暴露已声明的插件。插件冻结指不加新功能，违反原则的行为仍须修正。见 [docs/rationale.md](docs/rationale.md#范围描述与版本)。
- 判定规则归实例。框架代码和 skill 中不得出现任何「如何从材料中识别边界」的规则。
- 无法自动决定的情况必须显式报告并交由人工确认：无法配对、冲突、空结果一律以明确的类型返回，不得静默选择其一，不得返回无类型的空结果，不得转而依据模型自身的知识作答。
- 分析器和 Agent 对关系层与事实库只能提交候选，不能直接写入。
- 版本历史只追加，不修改、不删除。读取默认与日期无关，`--as-of` 只指生效时间且必须显式给出。
- 每个源文件不超过 500 行；依赖方向只能向内。`test/layering.test.ts` 强制这两条，超出时拆分文件，不调整阈值。
- 读取路径只有 `openRegistry` 一条；挂载范围的判断只在 `app/query.ts` 中进行。
- 提交信息使用中文，不附带工具署名尾行。

## 仓库布局

```
packages/
  libs-core/resourcify/   核心包，npm workspace
    src/domain/             纯规则，无 I/O、无全局状态
    src/store/              存储端口（异步）及文件系统、内存两个实现
    src/app/                用例：输入参数、输出结果对象；需要人工裁定时抛出 Blocked
    src/cli/  src/http/     适配器
  mcp/resourcify-mcp/     标准 MCP 服务，npm workspace
  dsh/dsh-resourcify/     DeepSeek Harness bundle，使用 pnpm 单独安装
skills/                   九个 SKILL.md，同时是 npm workspace 中的一个包
examples/                 示例脚本，作为测试实际执行
docs/                     guide / reference / contributing / rationale.md
scripts/                  publish.sh · review-check.mjs · check-links.mjs
private/                  已在 .gitignore 中，不进入仓库
```

## 需要运行的检查

修改核心包或 MCP：`npm run build && npm run typecheck && npm test`。修改 dsh bundle：`npm run test:dsh`。修改文档：`node scripts/check-links.mjs`。修改 CLI 命令：同时更新 `skills/`，并确认 `test/skills.test.ts` 通过。
