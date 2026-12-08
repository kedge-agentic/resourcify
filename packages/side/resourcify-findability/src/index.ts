/**
 * `@kedge-agentic/resourcify-findability`：入口层，作为插件挂到 `resourcify entry` 与 `resourcify findability`。
 *
 * 从一个任务出发能否到达对应的 id，身份与版本的不变量都不涉及。入口层是一层完全可重建的派生物：
 * 只指向已存在的 id，不生成 id，不修改条目。它不是版本维护，因此不在核心中。
 */
export * from './model.js';
export * from './findability.js';
export * from './view.js';
export { adoptedDoc, coverageDoc, layerDoc, missesLog, nominationsDoc, ADOPTED_PATH, COVERAGE_PATH, LAYER_PATH, MISSES_PATH, NOMINATIONS_PATH } from './store.js';
export { seedFindability } from './seed.js';
export { cmdEntry, cmdFindability } from './cli.js';
export { default } from './plugin.js';
