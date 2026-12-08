/**
 * 插件：挂到 `resourcify` 命令下的扩展。
 *
 * 核心只做两件事：描述资源与维护版本。事实库、入口层、变更提案、REST 门面这类能力由插件提供，
 * 依赖方向只能是插件指向核心。因此核心从不引用任何插件的包名：插件由注册表清单
 * `resourcify.json` 的 `plugins` 声明，在运行时按名称加载。
 *
 * 插件只增加命令（以及示范语料中属于自己的那一部分）。读取路径仍然只有 `openRegistry` 一条，
 * 插件不能改变核心命令的行为。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Command } from './args.js';
import type { SeedExtension } from '../demo/seed.js';

/** 插件契约的版本。不兼容的变化只能通过提高这个数字引入。 */
export const PLUGIN_API = 1;

export interface Plugin {
  api: typeof PLUGIN_API;
  /** 出现在用法说明与错误信息中。 */
  name: string;
  /**
   * 子命令。键是一个或两个词，如 `serve`、`kg facts`。
   * 一个插件独占它使用的首词：首词与核心或其他插件重复时加载失败，不按顺序择一。
   */
  commands: Record<string, Command>;
  /** 用法说明，原样附在核心用法之后。 */
  usage?: string;
  /** 会写入注册表的命令。运行前把目标注册表打印到 stderr，与核心的写入命令相同。 */
  writes?: readonly string[];
  /** `resourcify demo --plugin <包>` 时，在核心内容写完之后补写本插件的示范数据。 */
  seed?: SeedExtension;
}

export interface Loaded {
  plugins: Plugin[];
  /** 命令到处理器。键与 `Plugin.commands` 相同。 */
  table: Map<string, Command>;
  writes: Set<string>;
}

const firstWord = (key: string): string => key.split(' ')[0];

function isPlugin(value: unknown): value is Plugin {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  if (typeof p.name !== 'string' || !p.name.trim()) return false;
  if (!p.commands || typeof p.commands !== 'object') return false;
  return Object.entries(p.commands as Record<string, unknown>).every(([k, fn]) => /^[a-z][a-z-]*( [a-z][a-z-]*)?$/.test(k) && typeof fn === 'function');
}

/** 清单中声明的插件。没有清单或没有声明时为空。清单损坏时报错，不当作没有插件。 */
export function declaredPlugins(root: string): string[] {
  const p = join(root, 'resourcify.json');
  if (!existsSync(p)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    throw new Error(`${p} 不是合法的 JSON，无法读取插件声明。`);
  }
  const list = (raw as { plugins?: unknown }).plugins;
  if (list === undefined) return [];
  if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.trim())) throw new Error(`${p} 中的 plugins 必须是非空字符串的数组。`);
  return list;
}

/**
 * 找到插件的入口文件。
 *
 * 以 `.` 开头或为绝对路径时相对于注册表根目录；否则是包名，先从注册表所在位置解析，
 * 再从核心包所在位置解析：前者对应插件装在项目里，后者对应插件与核心装在一起。
 */
function locate(root: string, spec: string): string {
  if (spec.startsWith('.') || isAbsolute(spec)) return resolve(root, spec);
  const tries = [join(root, 'resourcify.json'), import.meta.url];
  for (const from of tries) {
    try {
      return createRequire(from).resolve(spec);
    } catch {
      // 换下一个位置。两处都找不到时在下面统一报错。
    }
  }
  throw new Error(`插件 ${spec} 未安装：从注册表与核心包所在位置都找不到它。`);
}

/** 加载一份注册表声明的全部插件。任何一个加载失败、契约不符或命令冲突都整体失败。 */
export async function loadPlugins(root: string, coreCommands: readonly string[]): Promise<Loaded> {
  const owner = new Map<string, string>(coreCommands.map((c) => [firstWord(c), '核心']));
  const out: Loaded = { plugins: [], table: new Map(), writes: new Set() };
  for (const spec of declaredPlugins(root)) {
    const mod = (await import(pathToFileURL(locate(root, spec)).href)) as { default?: unknown };
    const p = mod.default;
    if (!isPlugin(p)) throw new Error(`插件 ${spec} 没有按契约默认导出 { api, name, commands }。`);
    if (p.api !== PLUGIN_API) throw new Error(`插件 ${spec} 使用第 ${String(p.api)} 版插件契约，本核心支持第 ${PLUGIN_API} 版。`);
    const words = new Set(Object.keys(p.commands).map(firstWord));
    for (const w of words) {
      const prior = owner.get(w);
      if (prior) throw new Error(`插件 ${p.name} 的命令 ${w} 与${prior === '核心' ? '核心命令' : `插件 ${prior}`}重复。一个首词只能属于一方。`);
    }
    for (const w of words) owner.set(w, p.name);
    for (const [k, fn] of Object.entries(p.commands)) out.table.set(k, fn);
    for (const w of p.writes ?? []) out.writes.add(w);
    out.plugins.push(p);
  }
  return out;
}

/** 路径所在的包名：从该路径向上找到第一个 `package.json`，取其中的 `name`。找不到时为 undefined。 */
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

/**
 * 注册表清单中声明的插件，按包名给出：包名原样返回，路径声明换成它所在包的名称（找不到时原样返回路径）。
 * 门面（MCP、dsh、REST 插件）据此决定暴露哪些插件的工具与路由。核心只读声明，不认识任何具体插件。
 * 清单损坏时报错，不当作没有插件。
 */
export function declaredPackages(root: string): string[] {
  return declaredPlugins(root).map((spec) => (spec.startsWith('.') || isAbsolute(spec) ? packageOf(resolve(root, spec)) ?? spec : spec));
}
