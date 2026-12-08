#!/usr/bin/env node
/**
 * `resourcify` 命令，九个 skill 调用的唯一入口。
 *
 * skill 是这个框架的交付形态，而它们只调用这一个 CLI；因此这里的命令集就是需求规格，
 * 不多一条，不少一条。`test/skills.test.ts` 保证两者不发生偏离。
 *
 * 这一层只做三件事：解析 argv、调用用例、输出结果。规则不在这一层。
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Blocked } from '../app/context.js';
import { FactConflict } from '../domain/facts.js';
import { parse, type Args, type Command } from './args.js';
import { cmdCommit, cmdGet, cmdIndexBuild, cmdResolve, cmdIngest, cmdKeystat, cmdKinds, cmdReconcile, cmdSourceAdd, cmdValidate, cmdView } from './ingest.js';
import { cmdEntry, cmdFindability } from './findability.js';
import { cmdChanges, cmdKg, cmdNominate } from './facts.js';
import { cmdDescribe, cmdList } from './describe.js';
import { cmdDemo, cmdInit, cmdRegistry } from './workspace.js';
import { cmdAdd, cmdRetire } from './capture.js';
import { cmdProposals } from './proposal.js';
import { cmdInbox } from './inbox.js';
import { cmdConnect } from './connect.js';
import { cmdAudit } from './audit.js';
import { cmdMigrate } from './migrate.js';
import { NO_REGISTRY, resolveRegistry } from '../workspace/resolve.js';
import { loadPlugins, type Loaded } from './plugin.js';

const USAGE = `resourcify <命令>

  init [--name <名称> | --path <目录>] [--template note|empty] [--plugin <包名或路径> …]
                                            创建一份注册表。已经存在时只补写清单与插件声明，不触碰数据
  registry list | registry use <名称或路径>  列出已知的注册表 / 切换当前激活的一份
  demo [--lang zh|en] [--name <名称>] [--reset]
                                            创建一份带内容的示范注册表，独立于其他注册表
  describe [<资源 id>] [--kinds a,b] [--json]
                                            自述：结构、关系、事实库、入口层、覆盖声明与队列。
                                            给出 id 时描述这个资源：有哪些字段、各有多少单元、什么格式
  list <资源 id> <字段> [--offset n] [--limit n] [--kinds a,b] [--json]
                                            列出资源某个字段下的单元：id、key、标题，按 key 排序，不含正文
  add --segment <值> … (--text <正文> | --file <路径>) [--kind note] [--title <标题>] [--source-kind source]
                                            人工写入一条：先登记不可变的原件，再派生出条目
  retire <id> [--superseded-by <id>] [--basis <理由>]
                                            注销一条条目。仍然按 id 取得到，不再进入索引
  proposals [<id>] [--accept <序号>…] [--reject <序号>… --basis <理由>] [--json]
                                            变更提案。可自动接受的项在产出时已经应用，
                                            这里处理无法自动决定的部分
  audit [--schema] [--json]                 定期审计：积压了哪些需要决定的事。只读，不自动运行
  migrate --kind <kind> --to <新声明.json> [--keys <映射.json>] [--apply]
                                            类型声明的迁移。先出计划，确认后 --apply 执行。
                                            id 永不改变；禁止更换前缀
  inbox [dismiss <id> --basis <理由>]        未归档材料：已登记为原件但尚无派生条目
  connect claude-code|claude-desktop|dsh     打印宿主的接入配置。只打印，不写入
  kinds                                     列出本实例声明的资源种类
  source add --kind <kind> --locator <路径> --segment <值> … [--doc-number <文号>]
             [--supersedes <旧文号>]        登记一份原件：字节指纹与获取方式。
                                            --supersedes 依据印刷来源直接建立取代关系，不进入队列
  ingest --kind <kind> --from <候选.json> [--source <src_id>] [--extractor-version <v>]
                                            将判定规则的产物写入 staging：拼接 key，计算指纹
  reconcile --kind <kind>                   四态对账。存在无法配对的记录时停止（退出码 2），不写入
  validate --kind <kind> [--report json] [--fixtures <目录>]
                                            验收。--fixtures 运行两侧样本（应通过与应报错）
  commit --kind <kind>                      写入。先清空，再写入
  index build --kind <kind>                 建立索引：第一列 id，第二列 key，不含正文
  reconcile --pending --kind <kind>         列出待裁定项（无法配对的记录与候选）。只呈现，不代替人工决定
  reconcile --apply <裁定文件>               按裁定建立关系、注销条目，并重算闭包
  view <容器 id> [--as-of <日期>]            现行视图：由服务方组装的有效子项序列
  entry find '<任务原话>'                    依次尝试场景入口、别名、轴、索引
  entry axes                                列出全部轴
  entry nominate --type alias|axis|entrypoint … --evidence <未命中记录>
                                            提交候选。每一条都必须带 --evidence
  entry adopt --index <n> | entry build     采纳候选 / 重建入口层（整层可以删除并重建）
  findability misses [--since <日期>]        未命中记录，按目的原话聚类
  findability eval [--set <场景表>] [--baseline <上次结果>]
                                            首步收窄率、到达步数、空答案正确率
  kg facts [--subject <s>] [--as-of <日期>]  查询现行值。不修改注册表
  kg assert --subject --attribute --value --from --evidence <src_id> --kind <设立性 kind>
                                            登记事实。旧事实注销并建立取代关系，不静默覆盖
  kg sweep --subject <s> --attribute <a>     反查提及，产出警示候选而不是警示
  nominate --type fact|entity-link|advisory --basis <依据> --evidence <id> …
                                            候选入口。分析器没有直接写入权限
  nominate --from <候选文件>                 批量提交候选（事实判定规则运行完成后一次提交一批）
  nominate --list | --apply <裁定文件>       事实队列。与内容队列分开，裁定者不同
  changes [--since <日期>]                   变更订阅：新原件、指纹变更或状态变更
  keystat --kind <kind> --sample <候选.json> [--candidate-sep <字符>] …
                                            位置冲突与分隔符统计。确定段位之前先实际统计一遍
  get <id>                                  取得一条条目
  resolve <ref://kind/id?v=指纹 或 id> … [--as-of <日期>]
                                            批量读取引用的现状：现行 / 已被取代 / 已注销 / 不存在 / 不在范围。
                                            有任何一条不是现行或内容已改时退出码 2

插件：注册表清单 resourcify.json 的 plugins 中声明的插件，其命令挂在 resourcify 下，用法附在本说明之后。

全局参数：--registry <名称或路径>
  解析顺序：--registry → $RESOURCIFY_REGISTRY → 当前目录本身 → ./registry → 当前激活的注册表`;

/**
 * 可识别的命令。九个 skill 中出现的每一条都必须在这里。两者发生偏离时，使用者依据
 * skill 执行得到的将是用法说明，而不是报错。
 */
export const COMMANDS = [
  'init',
  'registry list',
  'registry use',
  'demo',
  'describe',
  'list',
  'add',
  'retire',
  'proposals',
  'audit',
  'migrate',
  'inbox',
  'inbox dismiss',
  'connect',
  'kinds',
  'source add',
  'ingest',
  'reconcile',
  'validate',
  'commit',
  'index build',
  'keystat',
  'get',
  'resolve',
  'view',
  'entry',
  'entry find',
  'entry axes',
  'entry nominate',
  'entry adopt',
  'entry build',
  'findability misses',
  'findability eval',
  'kg facts',
  'kg assert',
  'kg sweep',
  'nominate',
  'changes',
] as const;

const TABLE: Record<string, Command> = {
  init: cmdInit,
  registry: cmdRegistry,
  demo: cmdDemo,
  describe: cmdDescribe,
  list: cmdList,
  add: cmdAdd,
  retire: cmdRetire,
  proposals: cmdProposals,
  audit: cmdAudit,
  migrate: cmdMigrate,
  inbox: cmdInbox,
  connect: cmdConnect,
  kinds: cmdKinds,
  'source add': cmdSourceAdd,
  ingest: cmdIngest,
  reconcile: cmdReconcile,
  validate: cmdValidate,
  commit: cmdCommit,
  'index build': cmdIndexBuild,
  keystat: cmdKeystat,
  get: cmdGet,
  resolve: cmdResolve,
  view: cmdView,
  entry: cmdEntry,
  findability: cmdFindability,
  kg: cmdKg,
  nominate: cmdNominate,
  changes: cmdChanges,
};

function dispatch(a: Args): Command | undefined {
  const two = [a._[0], a._[1]].filter(Boolean).join(' ');
  return TABLE[two] ?? TABLE[a._[0] ?? ''];
}

/** 这两条不需要一份已经存在的注册表：它们的作用正是创建或选择注册表。 */
const WITHOUT_REGISTRY = new Set(['init', 'registry', 'demo']);

/**
 * 写入类的命令。运行前把目标注册表打印到 stderr。
 *
 * 解析链里「当前目录」与「当前激活的一份」并存，两者并存正是「提交到了错误的注册表」
 * 得以发生的条件。写完之后再说为时已晚，因此这一行在执行之前打印。
 */
const WRITES: ReadonlySet<string> = new Set(['source add', 'ingest', 'reconcile', 'commit', 'index build', 'entry nominate', 'entry adopt', 'entry build', 'kg assert', 'kg sweep', 'nominate', 'add', 'retire', 'proposals', 'inbox dismiss', 'migrate']);

/** 核心用法，加上已加载插件的用法。 */
function usage(loaded?: Loaded): string {
  const extra = (loaded?.plugins ?? []).filter((p) => p.usage).map((p) => `\n\n插件 ${p.name}：\n${p.usage}`);
  return USAGE + extra.join('');
}

/** 需要人工裁定的情况：退出码 2。插件可能装着另一份核心，因此也按名称识别，不只依据 instanceof。 */
const isBlocked = (e: unknown): boolean => e instanceof Blocked || e instanceof FactConflict || (e instanceof Error && (e.name === 'Blocked' || e.name === 'FactConflict'));

export async function main(argv: readonly string[]): Promise<number> {
  const a = parse(argv);
  const head = a._[0] ?? '';
  const two = [a._[0], a._[1]].filter(Boolean).join(' ');
  let cmd = dispatch(a);
  let root = '';
  let loaded: Loaded | undefined;
  let writes = WRITES;
  if (!cmd || !WITHOUT_REGISTRY.has(head)) {
    const found = resolveRegistry({ flag: a.flags.get('registry')?.[0] });
    if (found) {
      root = found.root;
      if (!cmd) {
        // 核心不认识的命令才去插件里找：插件不能改变核心命令的行为。
        try {
          loaded = await loadPlugins(root, COMMANDS);
        } catch (e) {
          console.error(`resourcify: ${(e as Error).message}`);
          return 1;
        }
        cmd = loaded.table.get(two) ?? loaded.table.get(head);
        writes = loaded.writes;
      }
    } else if (cmd) {
      console.error(`resourcify: ${NO_REGISTRY}`);
      return 1;
    }
  }
  if (!cmd) {
    console.log(usage(loaded));
    return a._.length ? 1 : 0;
  }
  if (root && (writes.has(two) || writes.has(head))) console.error(`注册表：${root}`);
  try {
    return (await cmd(root, a)) ?? 0;
  } catch (e) {
    if (isBlocked(e)) {
      console.error((e as Error).message);
      return 2;
    }
    console.error(`resourcify: ${(e as Error).message}`);
    return 1;
  }
}

/**
 * 是否以入口身份运行。被 import 时不执行，因为测试需要读取 `COMMANDS`。
 *
 * 比对真实路径，不比对文件名：安装之后 `resourcify` 是 `node_modules/.bin` 下的一个符号链接，
 * `process.argv[1]` 就是那个链接本身，它不以 `main.js` 结尾。按文件名判断时，装出来的命令
 * 会静默退出 0 而什么都不做 —— 失败得像成功，是这个仓库反复要避免的那一类错误。
 */
function isEntry(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// 只设置退出码，不主动调用 exit：serve 依靠事件循环保持运行，其余命令自然结束。
if (isEntry()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
