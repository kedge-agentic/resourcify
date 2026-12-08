/**
 * `@kedge-agentic/dsh-resourcify` — the resourcify bundle for DeepSeek Harness.
 *
 * Three contributions, all thin: up to thirteen tools over the registry's shared read path (eight
 * core tools, plus the tools of each plugin the registry's manifest declares), one
 * system-prompt section carrying the S5 discipline, and the nine resourcify skills as a
 * bundled `ctx.skills` provider. Ingestion is not a tool: the skills run the `resourcify` CLI
 * through the host's shell, and the two human gates (`reconcile --apply`, `nominate --apply`)
 * stay outside the model's reach.
 *
 * @module @kedge-agentic/dsh-resourcify
 */
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {} from '@deepseek-ai/dsh-system-prompt';
import type {} from '@deepseek-ai/dsh-skill';
import { openContext, openRegistry } from '@kedge-agentic/resourcify';
import { registerTools } from './tools.js';
import { PROMPT_ORDER, promptText } from './prompt.js';
import { createSkillProvider } from './skills.js';
import { declaredPlugins } from './plugins.js';

export { PLUGIN_TOOLS, TOOL_NAMES, toolNames, type ToolName } from './tools.js';
export { PROMPT_TEXT, promptText } from './prompt.js';
export { declaredPlugins, PLUGIN_PACKAGES, type PluginName } from './plugins.js';
export { createSkillProvider, listSkills, parseSkill } from './skills.js';

export const name = 'resourcify';
export const inject = ['tools', 'systemPrompt', 'skills'];

export interface Config {
  /** Registry root directory. Defaults to `$RESOURCIFY_REGISTRY`, the CLI convention. */
  registry?: string;
  /** Mount scope (I7): the kinds this composition may read. Omit to mount every declared kind. */
  kinds?: string[];
  /** Register the nine resourcify skills as a bundled provider. */
  skills?: boolean;
}

export const Config: Schema<Config> = Schema.object({
  registry: Schema.string().description('Registry root directory. Defaults to $RESOURCIFY_REGISTRY.'),
  kinds: Schema.array(Schema.string()).description('Mount scope: the kinds this composition may read. Omit to mount every declared kind.'),
  skills: Schema.boolean().default(true).description('Register the nine resourcify skills as a bundled provider.'),
});

export function apply(ctx: Context, config: Config): void {
  const root = config.registry || process.env.RESOURCIFY_REGISTRY;
  if (!root) throw new Error('dsh-resourcify: set config.registry or $RESOURCIFY_REGISTRY to the registry root directory');
  const kinds = config.kinds?.length ? config.kinds : undefined;
  // 每次调用重新打开注册表，不缓存。commit 之后不需要重启，下一次调用读取到的即是新内容。
  const open = () => openRegistry(root, { kinds });
  const openCtx = () => openContext(root);
  // 插件工具按注册表清单的 plugins 声明注册。清单损坏时 apply 立即抛出，不当作没有插件。
  const plugins = declaredPlugins(root);
  const text = promptText(plugins);

  ctx.systemPrompt.section({
    name: 'tool:resourcify',
    order: PROMPT_ORDER,
    // resourcify_get 是核心工具，始终注册；以它判断工具在当前范围内是否可见。
    text: ({ scope }) => (ctx.tools.get('resourcify_get', scope) === undefined ? '' : text),
  });
  registerTools(ctx, open, openCtx, kinds ? { kinds } : {}, plugins);
  if (config.skills !== false) ctx.skills.registerProvider(() => createSkillProvider());
}
