/**
 * 注册表清单 `resourcify.json` 中声明的插件。
 *
 * 核心只描述资源、维护版本。事实库、入口层、变更提案是插件，由注册表在 `plugins` 中声明；
 * 门面据此决定注册哪些插件工具，不因为本包依赖了插件包就全部暴露。没有声明的插件，
 * 它的工具不出现在 `tools/list` 中，它在自述与审计中的那一部分也不出现。
 *
 * 声明可以是包名，也可以是相对于注册表根目录的路径。路径按它所在的包识别：从该路径向上
 * 找到第一个 `package.json`，取其中的 `name`。本包不认识的插件（REST 门面、自定义插件）忽略。
 *
 * 清单在 `apply` 时读取一次：工具在那时注册。修改 `plugins` 之后需要重新加载本插件。
 *
 * 与 `@kedge-agentic/resourcify-mcp` 中的同名文件相同。核心的 `declaredPlugins` 不在公开入口中，
 * 两个门面各保留一份，不深入引用核心内部。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export type PluginName = 'facts' | 'findability' | 'proposals';

export const PLUGIN_PACKAGES: Record<PluginName, string> = {
  facts: '@kedge-agentic/resourcify-facts',
  findability: '@kedge-agentic/resourcify-findability',
  proposals: '@kedge-agentic/resourcify-proposals',
};

const byPackage = new Map(Object.entries(PLUGIN_PACKAGES).map(([k, v]) => [v, k as PluginName]));

/** 路径所在的包名。找不到 `package.json` 时为 undefined。 */
function packageOf(path: string): string | undefined {
  for (let dir = existsSync(path) && statSync(path).isDirectory() ? path : dirname(path); ; dir = dirname(dir)) {
    const p = join(dir, 'package.json');
    if (existsSync(p)) {
      try {
        const name = (JSON.parse(readFileSync(p, 'utf8')) as { name?: unknown }).name;
        return typeof name === 'string' ? name : undefined;
      } catch {
        return undefined;
      }
    }
    if (dirname(dir) === dir) return undefined;
  }
}

/** 清单中声明、且本包认识的插件。没有清单或没有声明时为空集。清单损坏时报错，不当作没有插件。 */
export function declaredPlugins(root: string): ReadonlySet<PluginName> {
  const p = join(root, 'resourcify.json');
  if (!existsSync(p)) return new Set();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    throw new Error(`${p} 不是合法的 JSON，无法读取插件声明。`);
  }
  const list = (raw as { plugins?: unknown } | null)?.plugins;
  if (list === undefined) return new Set();
  if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.trim())) throw new Error(`${p} 中的 plugins 必须是非空字符串的数组。`);
  const out = new Set<PluginName>();
  for (const spec of list as string[]) {
    const name = spec.startsWith('.') || isAbsolute(spec) ? packageOf(resolve(root, spec)) : spec;
    const hit = name ? byPackage.get(name) : undefined;
    if (hit) out.add(hit);
  }
  return out;
}
