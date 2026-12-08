/**
 * 创建一份注册表。
 *
 * 对已经存在的注册表运行 `init` 只补写清单与插件声明，不触碰类型声明与任何数据：没有清单的旧注册表
 * 照常工作，补写清单是纯附加的动作。
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { newManifest, type Manifest } from '../domain/manifest.js';
import { templateKinds, type TemplateName } from '../domain/template.js';
import { writeJson } from '../store/fs.js';
import { isRegistry, registriesDir, setActive } from './config.js';

export const DEFAULT_NAME = 'default';

export interface InitInput {
  /** 名称与路径二选一。都不给时创建名为 `default` 的一份。 */
  name?: string;
  path?: string;
  template?: TemplateName;
  at?: string;
  core?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** 创建后是否设为激活。默认设为激活：刚建好的那一份通常就是接下来要用的。 */
  activate?: boolean;
  /** 追加到清单的插件声明。已经声明的不重复追加。 */
  plugins?: readonly string[];
}

export interface InitResult {
  root: string;
  /** 目录此前不存在注册表，本次新建。为 false 时只补写了清单。 */
  created: boolean;
  manifestAdded: boolean;
  kinds: string[];
  manifest: Manifest;
  /** 本次新增的插件声明。 */
  pluginsAdded: string[];
}

export function initRegistry(input: InitInput = {}): InitResult {
  const env = input.env ?? process.env;
  const cwd = input.cwd ?? process.cwd();
  const name = input.path ? undefined : (input.name ?? DEFAULT_NAME);
  const root = input.path ? resolve(cwd, input.path) : join(registriesDir(env), name as string);
  const at = input.at ?? new Date().toISOString().slice(0, 10);
  const existing = isRegistry(root);
  const manifestPath = join(root, 'resourcify.json');
  const manifestAdded = !existsSync(manifestPath);
  const base = manifestAdded ? newManifest({ at, ...(name ? { name } : {}), ...(input.core ? { core: input.core } : {}) }) : (JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest);
  const have = base.plugins ?? [];
  const pluginsAdded = [...new Set(input.plugins ?? [])].filter((p) => !have.includes(p));
  const manifest: Manifest = pluginsAdded.length ? { ...base, plugins: [...have, ...pluginsAdded] } : base;

  mkdirSync(root, { recursive: true });
  if (!existing) {
    const kinds = templateKinds(input.template ?? 'note');
    writeJson(join(root, 'kinds.json'), kinds);
    // 覆盖声明是 not-covered 的唯一依据。空表意味着一切未命中都报 not-found，这是正确的起点。
    writeJson(join(root, 'coverage.json'), { scenarios: [] });
  }
  if (manifestAdded || pluginsAdded.length) writeJson(manifestPath, manifest);
  if (input.activate !== false) setActive(root, env);

  return {
    root,
    created: !existing,
    manifestAdded,
    kinds: existing ? [] : Object.keys(templateKinds(input.template ?? 'note')),
    manifest,
    pluginsAdded,
  };
}
