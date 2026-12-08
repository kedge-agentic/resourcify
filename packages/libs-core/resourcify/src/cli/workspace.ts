/** 注册表本身的命令：创建、列出、切换、示范。它们不需要一份已经存在的注册表。 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { isTemplate, TEMPLATES } from '../domain/template.js';
import { availableLangs, corpusFor, isLang, type Lang } from '../demo/corpus.js';
import { seedDemo } from '../demo/seed.js';
import { isRegistry, listRegistries, registriesDir, setActive } from '../workspace/config.js';
import { initRegistry } from '../workspace/init.js';
import { resolveRegistry } from '../workspace/resolve.js';
import { all, one, type Command } from './args.js';
import { loadPlugins } from './plugin.js';

const CORE_VERSION = '0.1.0';

export const cmdInit: Command = async (_root, a) => {
  const template = one(a, 'template') ?? 'note';
  if (!isTemplate(template)) throw new Error(`--template 只能是 ${TEMPLATES.join(' 或 ')}`);
  if (one(a, 'remote')) throw new Error('远端存储尚未提供。当前版本只支持本地目录，请使用 --path 或 --name。');

  const plugins = all(a, 'plugin').map((p) => p.trim());
  if (plugins.some((p) => !p)) throw new Error('--plugin 需要一个包名或路径。');
  const r = initRegistry({ name: one(a, 'name'), path: one(a, 'path'), template, core: CORE_VERSION, plugins });
  console.log(`注册表：${r.root}`);
  if (r.pluginsAdded.length) console.log(`已声明插件：${r.pluginsAdded.join('、')}。其命令挂在 resourcify 下，见 resourcify 的用法说明。`);
  if (r.created) {
    console.log(`已写入类型声明：${r.kinds.join('、')}`);
    console.log('这是起步模板，不是建模的结果。真实场景请通过 model-scenarios 与 add-kind 重新确定段位与指纹口径。');
    console.log('\n下一步：resourcify describe 查看结构，或 resourcify demo 创建一份带内容的示范注册表。');
  } else {
    const touched = r.manifestAdded ? '仅补写了清单' : r.pluginsAdded.length ? '仅追加了插件声明' : '';
    console.log(touched ? `该目录已经是一份注册表，${touched}，类型声明与数据未作改动。` : '该目录已经是一份注册表，清单也已存在，未作任何改动。');
  }
};

export const cmdRegistry: Command = async (_root, a) => {
  const [, sub, value] = a._;
  if (sub === 'list') {
    const known = listRegistries();
    if (!known.length) return void console.log('还没有任何注册表。运行 resourcify init 创建一份。');
    for (const r of known) console.log(`${r.active ? '*' : ' '} ${r.name ?? '(无名称)'}\t${r.root}`);
    return;
  }
  if (sub === 'use') {
    if (!value) throw new Error('用法：resourcify registry use <名称或路径>');
    const target = resolveRegistry({ flag: value });
    if (!target || !isRegistry(target.root)) throw new Error(`${value} 不是一份注册表。可用的注册表见 resourcify registry list。`);
    setActive(target.root);
    console.log(`已切换到 ${target.root}`);
    return;
  }
  throw new Error('用法：resourcify registry list|use');
};

const DEMO_NAME = 'demo';

/** 语料语言取自环境。取不到时用中文，因为目前只有中文语料。 */
function langFromEnv(env: NodeJS.ProcessEnv = process.env): Lang {
  const raw = (env.LC_ALL || env.LC_MESSAGES || env.LANG || '').toLowerCase();
  if (raw.startsWith('en')) return 'en';
  return 'zh';
}

export const cmdDemo: Command = async (_root, a) => {
  const requested = one(a, 'lang');
  if (requested && !isLang(requested)) throw new Error(`--lang 只能是 ${availableLangs().join(' 或 ')}`);
  const lang = (requested as Lang | undefined) ?? langFromEnv();
  const corpus = await corpusFor(lang);
  const name = one(a, 'name') ?? DEMO_NAME;
  const target = join(registriesDir(), name);

  if (a.flags.has('reset')) {
    console.log(`正在重建 ${name}：该注册表原有的内容全部丢弃，包括在其上做过的任何改动。`);
    rmSync(target, { recursive: true, force: true });
  } else if (isRegistry(target)) {
    throw new Error(`${name} 已经存在（${target}）。重建请加 --reset，该操作会丢弃其中的全部改动。`);
  }

  const plugins = all(a, 'plugin').map((p) => p.trim());
  if (plugins.some((p) => !p)) throw new Error('--plugin 需要一个包名或路径。');
  const created = initRegistry({ name, template: 'empty', core: CORE_VERSION, plugins });
  // 动态引入：main 引用本文件，静态引入会形成环。
  const { COMMANDS } = await import('./main.js');
  const loaded = await loadPlugins(created.root, COMMANDS);
  const r = await seedDemo({ root: created.root, corpus, extensions: loaded.plugins.flatMap((p) => (p.seed ? [p.seed] : [])) });

  console.log(`注册表：${r.root}`);
  console.log(`示范语料（${lang}）：${corpus.summary}`);
  const extra = Object.entries(r.extra).map(([k, n]) => ` · ${k} ${n}`).join('');
  console.log(`条目 ${r.entries} 条 · 警示 ${r.advisories} 条 · 未命中记录 ${r.misses} 条${extra}`);
  if (!plugins.length) console.log('未加载插件：事实库等示范数据由插件补写，例如 resourcify demo --reset --plugin @kedge-agentic/<插件包>。');
  if (r.adjudicated.length) {
    console.log(`对账在 ${[...new Set(r.adjudicated)].join('、')} 上因存在无法配对的记录而停下，已按语料自带的裁定处理，裁定记录保留在注册表中。`);
  }
  console.log('\n这是示范数据，不对应真实人员、文件或业务授权。');
  console.log('下一步：resourcify describe 查看结构，或 resourcify entry find \'<任务原话>\' 提出一个问题。');
};
