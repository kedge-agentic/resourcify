/**
 * 挂到 `resourcify` 命令下的插件：`resourcify proposals`。
 *
 *   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-proposals
 */
import { PLUGIN_API, type Plugin } from '@kedge-agentic/resourcify';
import { cmdProposals } from './cli.js';

const plugin: Plugin = {
  api: PLUGIN_API,
  name: 'proposals',
  commands: { proposals: cmdProposals },
  writes: ['proposals'],
  usage: `  proposals [<id>] [--accept <序号>…] [--reject <序号>… --basis <理由>] [--json]
                                            变更提案。可自动接受的项在产出时已经应用，
                                            这里处理无法自动决定的部分`,
};

export default plugin;
