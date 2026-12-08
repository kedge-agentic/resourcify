/**
 * `@kedge-agentic/resourcify-proposals`：变更提案，作为插件挂到 `resourcify proposals`。
 *
 * 提案是 Agent 写入注册表的一条路径：每一项取自闭表，接受之前对照当前状态重新比对基线，
 * 只有机械的那几种不经人工。它不是版本维护本身，因此不在核心中。本包只依赖核心的公开接口。
 */
export * from './model.js';
export * from './proposal.js';
export * from './apply.js';
export { proposalsDoc, PROPOSALS_PATH } from './store.js';
export { cmdProposals } from './cli.js';
export { default } from './plugin.js';
