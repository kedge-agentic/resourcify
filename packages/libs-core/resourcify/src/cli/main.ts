#!/usr/bin/env node
/**
 * `resourcify` —— 七个 skill 调的那条命令。
 *
 * skill 是这个框架的交付形态,而它们从头到尾只调一个 CLI;所以这里的命令集**就是**需求规格,
 * 不多一条不少一条。`test/skills.test.ts` 钉着两边不再漂。
 *
 * 这一层只做三件事:解 argv、调用例、打印。规则一条都不在这里。
 */
import { Blocked } from '../app/context.js';
import { parse, type Args, type Command } from './args.js';
import { cmdCommit, cmdGet, cmdIndexBuild, cmdIngest, cmdKeystat, cmdKinds, cmdReconcile, cmdSourceAdd, cmdValidate, cmdView } from './ingest.js';
import { cmdEntry, cmdFindability } from './findability.js';
import { cmdChanges, cmdKg, cmdNominate } from './facts.js';
import { cmdServe } from './serve.js';

const USAGE = `resourcify <命令>

  kinds                                     列出这个实例声明产哪几种
  source add --kind <kind> --locator <路径> --segment <值> … [--doc-number <文号>]
             [--supersedes <旧文号>]        登记一份原件(L0):字节指纹 + 获取方式。
                                            --supersedes 走印刷线索直接建边(§6.5),不进队列
  ingest --kind <kind> --from <候选.json> [--source <src_id>] [--extractor-version <v>]
                                            跑判据的产物进 staging:拼 key、算指纹
  reconcile --kind <kind>                   四态对账。**配不上就停**(退出码 2),不写盘
  validate --kind <kind> [--report json] [--fixtures <目录>]
                                            验收。--fixtures 跑两侧样本(应通过 / 应报错)
  commit --kind <kind>                      写盘。先清空,再写
  index build --kind <kind>                 建索引:第一列 id · 第二列 key · 正文不在里面
  reconcile --pending --kind <kind>         列出待裁定的(配不上 / 提名)。只呈现,不替人决定
  reconcile --apply <裁定文件>               按裁定落边、注销;重算闭包
  view <容器 id> [--as-of <日期>]            **现行视图** —— 服务方拼好的有效子项序列
  entry find '<任务原话>'                    换一条轴找:场景入口 → 别名 → 轴 → 索引
  entry axes                                有哪些轴
  entry nominate --type alias|axis|entrypoint … --evidence <未命中记录>
                                            提名。**每一条都要带 --evidence**
  entry adopt --index <n> | entry build     采纳 / 重建入口层(整层可删,可重建)
  findability misses [--since <日期>]        未命中记录,按目的原话聚堆
  findability eval [--set <场景表>] [--baseline <上次结果>]
                                            首步收窄率 · 到达步数 · **空答案正确率**
  kg facts [--subject <s>] [--as-of <日期>]  现行值。**注册表一个字都不动**
  kg assert --subject --attribute --value --from --evidence <src_id> --kind <设立性 kind>
                                            登记事实。旧的注销加取代边,不静默覆盖
  kg sweep --subject <s> --attribute <a>     反查提及 → 产 **advisory 提名**,不是 advisory
  nominate --type fact|entity-link|advisory --basis <依据> --evidence <id> …
                                            提名入口。**分析器没有直接写权限**
  nominate --from <提名文件>                 批量收提名(跑完事实判据一次交一批)
  nominate --list | --apply <裁定文件>       事实队列(与内容队列**分开** —— 裁定者不同)
  changes [--since <日期>]                   变更订阅:新 source、指纹或状态变了
  serve [--port 8787] [--kinds a,b] [--token <t>]
                                            REST 门面。--kinds 是**挂载范围**(I7):
                                            学生用书一个实例、答案册另一个,想混也混不了
  keystat --kind <kind> --sample <候选.json> [--candidate-sep <字符>] …
                                            撞键与分隔符统计。定段位之前实跑一遍
  get <id>                                  取一条

全局:--registry <目录>(默认 $RESOURCIFY_REGISTRY 或 ./registry)`;

/**
 * 认得的命令。**七个 skill 里出现的每一条都必须在这里** —— 两者发生偏离时,使用者依据
 * skill 执行的将是「用法」那一屏,而不是报错。
 */
export const COMMANDS = [
  'kinds',
  'source add',
  'ingest',
  'reconcile',
  'validate',
  'commit',
  'index build',
  'keystat',
  'get',
  'view',
  'entry',
  'entry find',
  'entry axes',
  'entry nominate',
  'entry adopt',
  'entry build',
  'findability misses',
  'findability eval',
  'serve',
  'kg facts',
  'kg assert',
  'kg sweep',
  'nominate',
  'changes',
] as const;

const TABLE: Record<string, Command> = {
  kinds: cmdKinds,
  'source add': cmdSourceAdd,
  ingest: cmdIngest,
  reconcile: cmdReconcile,
  validate: cmdValidate,
  commit: cmdCommit,
  'index build': cmdIndexBuild,
  keystat: cmdKeystat,
  get: cmdGet,
  view: cmdView,
  entry: cmdEntry,
  findability: cmdFindability,
  serve: cmdServe,
  kg: cmdKg,
  nominate: cmdNominate,
  changes: cmdChanges,
};

function dispatch(a: Args): Command | undefined {
  const two = [a._[0], a._[1]].filter(Boolean).join(' ');
  return TABLE[two] ?? TABLE[a._[0] ?? ''];
}

export async function main(argv: readonly string[]): Promise<number> {
  const a = parse(argv);
  const root = a.flags.get('registry')?.[0] ?? process.env.RESOURCIFY_REGISTRY ?? 'registry';
  const cmd = dispatch(a);
  if (!cmd) {
    console.log(USAGE);
    return a._.length ? 1 : 0;
  }
  try {
    return (await cmd(root, a)) ?? 0;
  } catch (e) {
    if (e instanceof Blocked) {
      console.error(e.message);
      return 2;
    }
    console.error(`resourcify: ${(e as Error).message}`);
    return 1;
  }
}

// 被 import 时不跑(测试要读 COMMANDS)。
// 只设退出码,不主动 exit:serve 要靠事件循环活着,其余命令自然结束。
if (process.argv[1]?.endsWith('main.js')) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
