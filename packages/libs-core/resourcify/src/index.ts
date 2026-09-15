/**
 * `@kedge-agentic/resourcify` —— 框架那一半。**判据归实例,不在这里。**
 *
 * 分四层,依赖单向(`test/layering.test.ts` 钉着):
 *
 * | 层 | 管什么 | 不许碰 |
 * |---|---|---|
 * | `domain/` | 身份、对账、伴随信息、验收、入口层、事实 —— 纯规则 | node:*、全局状态、别的层 |
 * | `store/` | 持久化端口 `Store`(异步)与两个实现 `FsStore` / `MemoryStore` | app、cli |
 * | `app/` | 用例:输入参数、输出结果对象 | node:fs、console、process.exit |
 * | `cli/` `http/` | 适配器:argv / HTTP → 用例 → 打印 | 业务规则 |
 *
 * 这个包**必须 framework-free**:core 一旦 import 任何非 node 内置的运行时依赖,分层测试让构建失败。
 * 宿主框架的绑定由消费方自己维护;标准 MCP 在 `@kedge-agentic/resourcify-mcp`。
 */
export * from './domain/kind.js';
export * from './domain/entry.js';
export * from './domain/reconcile.js';
export * from './domain/companion.js';
export * from './domain/validate.js';
export * from './domain/adjudicate.js';
export * from './domain/findability.js';
export * from './domain/facts.js';
export * from './domain/support.js';
export * from './store/store.js';
export * from './store/layout.js';
export * from './store/fs.js';
export * from './store/memory.js';
export * from './app/context.js';
export type { Registry, Scope, Unreachable } from './app/query.js';
export * from './app/ingest.js';
export * from './app/adjudicate.js';
export * from './app/findability.js';
export * from './app/facts.js';
export * from './open.js';
export * from './http/server.js';
