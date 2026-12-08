/**
 * `@kedge-agentic/resourcify-facts`：事实库，作为插件挂到 `resourcify kg` 与 `resourcify nominate`。
 *
 * 注册表不维护内容内部的陈述在今天是否仍然成立：材料中的陈述是「某份材料在某日的表述」，
 * 这一命题永远为真；现行值由事实库回答。它不是版本维护，因此不在核心中。
 * 事实变更时资源正文不作任何修改，只经警示槽位（核心 `marks.advisory`）提示引用方复核。
 */
export * from './model.js';
export * from './nominations.js';
export * from './facts.js';
export * from './view.js';
export * from './declare.js';
export { kgDoc, queueDoc, KG_PATH, QUEUE_PATH } from './store.js';
export { seedFacts } from './seed.js';
export { cmdKg, cmdNominate } from './cli.js';
export { default } from './plugin.js';
