# 测试

```bash
npm run build && npm run typecheck && npm test      # 核心包、插件包与 MCP
npm run test:dsh                                     # dsh bundle，使用 pnpm
node scripts/review-check.mjs                        # 评审回归
```

## 核心包

| 测试 | 覆盖范围 |
|---|---|
| `kind.test.ts` | 身份三件套的两侧样本：段位文法、空段、分隔符、指纹口径、来源闭表 |
| `store.test.ts` | 存储契约，文件系统与内存各运行一遍；已注销条目的保留与索引排除；分片 |
| `version.test.ts` | 版本历史的存储契约，两个后端各运行一遍：每一次记录变化产生新版本，历史只追加 |
| `resolve.test.ts` | 引用写法 `ref://kind/id?v=` 与五种状态；版本核对 |
| `date-free.test.ts` | 不给日期时读取与日期无关；`--as-of` 只指生效时间；冲突不按策略选出一条；更正即新版本 |
| `serve.test.ts` | S1 至 S4：闭包、层级继承、冲突标记、现行视图、生效期 |
| `plugin.test.ts` | 插件不能改变核心命令；首词冲突时整体加载失败；插件抛出的 `Blocked` 以退出码 2 结束 |
| `gates.test.ts` | 两道写入检查：对账未通过时 commit 不写入；已生成未提交的 id 不重新生成 |
| `skills.test.ts` | 九个 skill 中调用的每条命令都存在于 CLI；不出现宿主专有特性 |
| `examples.test.ts` | 自带语料的五个示例脚本实际执行，执行后不残留后台进程 |
| `entrypoint.test.ts` | 直接运行与经由符号链接运行都要输出用法说明。安装之后命令是 `node_modules/.bin` 下的符号链接，按文件名判断入口会使装出来的命令静默退出 0 |
| `layering.test.ts` | 500 行上限与依赖方向；核心不引用任何插件 |
| `conformance.test.ts` | 与两套既有实现（一套 TypeScript、一套 Python）逐条比对身份算法。设置 `CCAAS_RESOURCE_CORE`、`BOOK_MCP_RESOURCE_CORE` 时运行，否则跳过 |
| `corpus.test.ts` | 在一个私有教材语料上逐条重算指纹。设置 `BOOK_MCP` 时运行，否则跳过 |

发布之前还要实际装一次：`npm pack` 打出 tarball，在一个干净目录里 `npm install`，用 `node_modules/.bin/resourcify` 而不是 `node dist/cli/main.js` 运行一遍 `demo`、`describe`、`entry find`。在仓库里始终以脚本路径运行，符号链接这条路走不到。

示例脚本作为测试实际执行，而不是静态检查，因为只在干净环境中实际运行才能发现的问题（变量后紧接全角字符、写死端口、辅助函数定义在使用之后）静态检查无法发现。

## 插件包

每个插件包都有自己的 `layering.test.ts`：每个源文件不超过 500 行，只经由公开接口依赖核心与其他插件包。

| 包 | 测试 | 覆盖范围 |
|---|---|---|
| `resourcify-facts` | `kg.test.ts`、`advisory-from.test.ts`、`audit.test.ts`、`date-free.test.ts`、`demo.test.ts` | 设立性与提及性、事实时效与取代、反查、候选排序；警示的起算日；事实库审计；不给日期时读取、反查、审计与系统时钟无关；示范数据补写 |
| `resourcify-findability` | `findability.test.ts`、`audit.test.ts`、`demo.test.ts` | 四条检索路径、S5 空结果类型、三项指标；覆盖缺口与反复出现的未命中；示范数据补写 |
| `resourcify-proposals` | `proposal.test.ts`、`moved.test.ts` | 变更提案的产出、裁定与受阻 |
| `resourcify-gateway` | `http.test.ts`、`review-rest.test.ts` | 挂载范围、状态码、支持性系统的接口、路径限制、端口占用时的退出；按 key 查询与分页 |

## MCP

`packages/mcp/resourcify-mcp/test/mcp.test.ts` 使用真实的 MCP 客户端连接：索引发现、资源解引用、工具闭表与各工具（含 `history`）、范围外证据的访问限制、search/fetch 外壳。

## dsh bundle

`packages/dsh/dsh-resourcify/test/plugin.test.ts` 使用桩上下文调用 `apply`，工具 schema 经过 dsh 真实的 `defineTool`，在临时注册表上验证工具名称闭表、范围隔离、候选检查与 skill 列表。Cordis 层面的接线通过手工安装验证：`dsh plugin --profile web add link:<路径>`。

## 评审回归

`scripts/review-check.mjs` 复现五项曾经存在的问题，断言修复后的行为：索引读取越过挂载范围、事实与支持性接口未继承范围、commit 绕过验收、未生效子项进入视图、有限区间的旧事实被取代后仍返回。

## 三份实现的一致性

身份算法在不同代码库中有三份实现。它们发生偏离时不会导致引用断裂，也不会触发现有检查：指纹计算不一致的表现是对账全部判定为已修订，key 拼接不一致的表现是解析到另一条真实存在的资源。`conformance.test.ts` 是「本仓库自带独立实现」这一决定的成立条件。两个对照实现均为可选依赖：不存在时跳过并说明，存在而结果不一致时失败。
