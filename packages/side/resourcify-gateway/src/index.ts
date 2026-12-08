/**
 * `@kedge-agentic/resourcify-gateway`：注册表的 REST 门面，作为插件挂到 `resourcify serve`。
 *
 * 网络接口是适配器，不是核心：核心只描述资源、维护版本。本包只依赖核心的公开接口。
 */
export { handle, serve, type ServeOptions } from './server.js';
export { cmdServe } from './plugin.js';
export { default } from './plugin.js';
