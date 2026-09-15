# 参与开发

## 环境

- Node.js 20.19 及以上；npm 10。
- dsh bundle 另需 pnpm 8 及以上，该包不在 npm workspace 中。
- 可选：设置 `CCAAS_RESOURCE_CORE`、`BOOK_MCP_RESOURCE_CORE`、`BOOK_MCP` 后，与相邻实现的一致性检查和私有语料比对会运行；未设置时跳过。

```bash
npm install
npm run build
npm run typecheck
npm test
npm run test:dsh
node scripts/review-check.mjs
```

## 仓库布局

```
packages/libs-core/resourcify   核心包：domain / store / app / cli / http 四层
packages/mcp/resourcify-mcp     标准 MCP 服务
packages/dsh/dsh-resourcify     DeepSeek Harness bundle，使用 pnpm 单独安装
skills/                         七个 SKILL.md，同时是一个包
examples/                       自带语料的示例脚本，作为测试实际执行
docs/                           guide 教程 · reference 参考 · contributing 贡献者文档 · rationale 设计理由
scripts/                        发布与回归脚本
```

代码地图见 [docs/contributing/architecture.md](docs/contributing/architecture.md)。

## 修改代码前

- 核心包有两条由测试强制的规则：每个源文件不超过 500 行；依赖方向只能向内（`domain` 不引用 `node:*` 与其他层，`app` 只引用存储端口，只有 `store/fs.ts` 访问文件系统）。超出时拆分文件，不调整阈值。
- 新增或修改用例时，保持它不输出到控制台、不调用 `process.exit`、不访问文件系统；需要人工裁定的情况抛出 `Blocked`。
- 新增存储后端：实现 `store/store.ts` 中的接口，并将其加入 `test/store.test.ts` 的后端列表。
- 新增宿主适配：调用 `openRegistry`，不复制读取路径；挂载范围的判断只在 `app/query.ts` 中进行。
- 修改 CLI 命令后，`skills/` 中的 skill 与 `test/skills.test.ts` 需要同时通过。

## 修改文档前

- 一个事实只在一处记录。参考页只陈述当前行为，不记录历史、不标注实现状态、不叙述事故经过；理由与经验写入 [docs/rationale.md](docs/rationale.md)。
- 教程按步骤编写，每一步给出可验证的输出。
- 使用正式、完整的句子，不使用口语和标语式表述。
- 相对链接指向仓库内的文件；修改后运行 `node scripts/check-links.mjs`。

## 破坏性变更

1.0.0 之前允许破坏性变更，但每一次都必须写进 [CHANGELOG.md](CHANGELOG.md)。

这条自由有一个例外：`ulid()` 生成的 id、`fingerprint()` 的计算、key 的拼接与分隔符从现在起就是契约。版本号救不了已经存在的数据，而这三项各有三份独立实现，变更需要三份同时迁移。

## 提交

- 提交信息使用中文，主题行说明修改内容，正文以短句列出要点。不附带工具署名尾行。
- 一个提交只做一件事。修改行为时附带测试。
- 不提交 `private/` 目录下的内容，不提交合作方资料与内部仓库的路径。

## 许可

贡献的代码按 [Apache-2.0](LICENSE) 授权。
