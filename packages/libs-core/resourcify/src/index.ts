/**
 * `@kedge-agentic/resourcify`，框架的一侧。判定规则归实例，不在本包中。
 *
 * 分为四层，依赖单向（由 `test/layering.test.ts` 强制）：
 *
 * | 层 | 职责 | 不得引用 |
 * |---|---|---|
 * | `domain/` | 身份、对账、伴随信息、验收、入口层、事实，全部为纯规则 | node:*、全局状态、其他层 |
 * | `store/` | 持久化端口 `Store`（异步）与两个实现 `FsStore`、`MemoryStore` | app、cli |
 * | `app/` | 用例：输入参数，输出结果对象 | node:fs、console、process.exit |
 * | `cli/` | 适配器：argv 到用例再到输出；插件的加载 | 业务规则 |
 *
 * 本包不依赖任何框架：core 一旦引用任何非 Node 内置的运行时依赖，分层测试会使构建失败。
 * 宿主框架的绑定由消费方自行维护；标准 MCP 在 `@kedge-agentic/resourcify-mcp` 中。
 * 核心之外的能力由插件提供，插件在注册表清单中声明，核心不引用任何插件。
 */
export * from './domain/kind.js';
export * from './domain/entry.js';
export * from './domain/reconcile.js';
export * from './domain/companion.js';
export * from './domain/validate.js';
export * from './domain/adjudicate.js';
export * from './domain/findability.js';
export * from './domain/facts.js';
export * from './domain/manifest.js';
export * from './domain/template.js';
export * from './domain/proposal.js';
export * from './domain/support.js';
export * from './domain/ref.js';
export * from './domain/fields.js';
export * from './store/store.js';
export * from './store/layout.js';
export * from './store/fs.js';
export * from './store/memory.js';
export * from './workspace/config.js';
export * from './workspace/resolve.js';
export * from './workspace/init.js';
export * from './demo/corpus.js';
export * from './demo/extract.js';
export * from './demo/seed.js';
export * from './app/context.js';
export type { Found, Registry, Scope, Unreachable, UnreachableKey } from './app/query.js';
export { assertScope } from './app/query.js';
export * from './app/ingest.js';
export * from './app/capture.js';
export * from './app/proposal.js';
export * from './app/inbox.js';
export * from './app/audit.js';
export * from './app/migrate.js';
export * from './domain/migrate.js';
// 改名导出：`describe` 与测试框架的同名函数冲突，消费方一律使用 describeRegistry。
export { describe as describeRegistry, type Description, type KindReport } from './app/describe.js';
export * from './app/apply.js';
export * from './app/adjudicate.js';
export * from './app/findability.js';
export * from './app/facts.js';
export * from './open.js';
// 插件契约与命令行参数的辅助函数：插件挂到 `resourcify` 命令下，需要与核心命令相同的参数解析。
export { all, kindsFlag, need, one, parse, type Args, type Command } from './cli/args.js';
export { PLUGIN_API, type Plugin } from './cli/plugin.js';
