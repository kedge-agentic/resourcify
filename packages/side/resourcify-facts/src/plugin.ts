/**
 * 挂到 `resourcify` 命令下的插件：`resourcify kg …` 与 `resourcify nominate …`。
 *
 *   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-facts
 */
import { PLUGIN_API, type Plugin } from '@kedge-agentic/resourcify';
import { cmdKg, cmdNominate } from './cli.js';
import { seedFacts } from './seed.js';

const plugin: Plugin = {
  api: PLUGIN_API,
  name: 'facts',
  commands: { kg: cmdKg, nominate: cmdNominate },
  writes: ['kg assert', 'kg sweep', 'nominate'],
  seed: seedFacts,
  usage: `  kg facts [--subject <s>] [--as-of <日期>]  列出事实，● 为现行。不给日期时按登记状态，与日期无关
  kg assert --subject --attribute --value --from --evidence <src_id> --kind <设立性 kind>
                                            登记事实。旧事实注销并建立取代关系，登记即成立，不静默覆盖
  kg sweep --subject <s> --attribute <a>     反查提及，产出警示候选而不是警示
  kg audit [--as-of <日期>] [--format json]  未被取代的多条事实、事实候选队列；给出日期时另查那天已过期的事实
  kg kinds [--json]                         哪些 kind 声明了 asserts（设立事实）与 mentions（参与反查），并检查形状
  nominate --type fact|entity-link|advisory --basis <依据> --evidence <id> …
                                            候选入口。分析器没有直接写入权限
  nominate --from <候选文件>                 批量提交候选（事实判定规则运行完成后一次提交一批）
  nominate --list | --apply <裁定文件>       事实队列。与内容队列分开，裁定者不同`,
};

export default plugin;
