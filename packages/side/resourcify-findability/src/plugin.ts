/**
 * 挂到 `resourcify` 命令下的插件：`resourcify entry …` 与 `resourcify findability …`。
 *
 *   resourcify init --path <注册表> --plugin @kedge-agentic/resourcify-findability
 */
import { PLUGIN_API, type Plugin } from '@kedge-agentic/resourcify';
import { cmdEntry, cmdFindability } from './cli.js';
import { seedFindability } from './seed.js';

const plugin: Plugin = {
  api: PLUGIN_API,
  name: 'findability',
  commands: { entry: cmdEntry, findability: cmdFindability },
  writes: ['entry nominate', 'entry adopt', 'entry build'],
  seed: seedFindability,
  usage: `  entry find '<任务原话>'                    依次尝试场景入口、别名、轴、索引
  entry axes                                列出全部轴
  entry nominate --type alias|axis|entrypoint … --evidence <未命中记录>
                                            提交候选。每一条都必须带 --evidence
  entry adopt --index <n> | entry build     采纳候选 / 重建入口层（整层可以删除并重建）
  findability misses [--since <日期>]        未命中记录，按目的原话聚类
  findability eval [--set <场景表>] [--baseline <上次结果>]
                                            首步收窄率、到达步数、空答案正确率
  findability audit [--format json]         反复出现的未命中、覆盖缺口与内容候选`,
};

export default plugin;
