/**
 * 注册表清单 `resourcify.json` 中声明的插件。
 *
 * 核心只描述资源、维护版本。事实库、入口层、变更提案是插件，由注册表在 `plugins` 中声明；
 * 门面据此决定注册哪些插件工具，不因为本包依赖了插件包就全部暴露。没有声明的插件，
 * 它的工具不出现，它在自述与审计中的那一部分也不出现。
 *
 * 读取声明由核心的 `declaredPackages` 完成（路径声明换成它所在包的名称）；这里只把包名对到
 * 本门面认识的插件。本门面不认识的插件（REST 门面、自定义插件）忽略。
 * 清单在 `apply` 时读取一次：工具在那时注册。修改 `plugins` 之后需要重新加载本插件。
 */
import { declaredPackages } from '@kedge-agentic/resourcify';

export type PluginName = 'facts' | 'findability' | 'proposals';

export const PLUGIN_PACKAGES: Record<PluginName, string> = {
  facts: '@kedge-agentic/resourcify-facts',
  findability: '@kedge-agentic/resourcify-findability',
  proposals: '@kedge-agentic/resourcify-proposals',
};

const byPackage = new Map(Object.entries(PLUGIN_PACKAGES).map(([k, v]) => [v, k as PluginName]));

/** 清单中声明、且本门面认识的插件。没有清单或没有声明时为空集。清单损坏时报错，不当作没有插件。 */
export function declaredPlugins(root: string): ReadonlySet<PluginName> {
  const out = new Set<PluginName>();
  for (const name of declaredPackages(root)) {
    const hit = byPackage.get(name);
    if (hit) out.add(hit);
  }
  return out;
}
