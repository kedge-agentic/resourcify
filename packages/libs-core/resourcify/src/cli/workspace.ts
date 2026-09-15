/** 注册表本身的命令：创建、列出、切换。它们不需要一份已经存在的注册表。 */
import { isTemplate, TEMPLATES } from '../domain/template.js';
import { isRegistry, listRegistries, setActive } from '../workspace/config.js';
import { initRegistry } from '../workspace/init.js';
import { resolveRegistry } from '../workspace/resolve.js';
import { one, type Command } from './args.js';

const CORE_VERSION = '0.1.0';

export const cmdInit: Command = async (_root, a) => {
  const template = one(a, 'template') ?? 'note';
  if (!isTemplate(template)) throw new Error(`--template 只能是 ${TEMPLATES.join(' 或 ')}`);
  if (one(a, 'remote')) throw new Error('远端存储尚未提供。当前版本只支持本地目录，请使用 --path 或 --name。');

  const r = initRegistry({ name: one(a, 'name'), path: one(a, 'path'), template, core: CORE_VERSION });
  console.log(`注册表：${r.root}`);
  if (r.created) {
    console.log(`已写入类型声明：${r.kinds.join('、')}`);
    console.log('这是起步模板，不是建模的结果。真实场景请通过 model-scenarios 与 add-kind 重新确定段位与指纹口径。');
    console.log('\n下一步：resourcify describe 查看结构，或 resourcify demo 创建一份带内容的示范注册表。');
  } else {
    console.log(r.manifestAdded ? '该目录已经是一份注册表，仅补写了清单，类型声明与数据未作改动。' : '该目录已经是一份注册表，清单也已存在，未作任何改动。');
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
