/**
 * 注册表的解析顺序。命令行、MCP、dsh 共用这一条链。
 *
 * 第 3 条（当前目录本身）不可省略：任意路径上的注册表要做到「站在它的目录里访问」，
 * 就必须先认出当前目录，否则命令会越过它落到全局激活的那一份，而写完之后再打印目标为时已晚。
 * 它只认清单，不认裸的 `kinds.json`：类型声明可以出现在任何地方，仅凭它认定当前目录
 * 会指向错误的位置。第 4 条不同，一个名为 `registry` 的目录本身就是足够强的信号。
 *
 * 第 3、4 条排在第 5 条之前，理由与 git 相同：站在一个项目里，命令就应当作用于这个项目，
 * 目录上下文压过全局配置是使用者已经熟悉的约定。
 */
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { isRegistry, isSelfDeclared, readConfig, registriesDir } from './config.js';

export type Via = 'flag-name' | 'flag-path' | 'env' | 'cwd' | 'project' | 'active';

export interface Resolved {
  root: string;
  via: Via;
}

export interface ResolveInput {
  /** `--registry` 的取值，名称或路径。 */
  flag?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

const looksLikePath = (v: string): boolean => v.includes('/') || v.includes(sep) || v.startsWith('.') || isAbsolute(v);

export function resolveRegistry(input: ResolveInput = {}): Resolved | undefined {
  const env = input.env ?? process.env;
  const cwd = input.cwd ?? process.cwd();

  if (input.flag) {
    if (!looksLikePath(input.flag)) {
      const named = join(registriesDir(env), input.flag);
      if (isRegistry(named)) return { root: named, via: 'flag-name' };
    }
    return { root: resolve(cwd, input.flag), via: 'flag-path' };
  }
  if (env.RESOURCIFY_REGISTRY) return { root: resolve(cwd, env.RESOURCIFY_REGISTRY), via: 'env' };
  if (isSelfDeclared(cwd)) return { root: cwd, via: 'cwd' };
  const project = join(cwd, 'registry');
  if (existsSync(project) && isRegistry(project)) return { root: project, via: 'project' };
  const active = readConfig(env).active;
  if (active && isRegistry(active)) return { root: active, via: 'active' };
  return undefined;
}

export const NO_REGISTRY = '没有找到注册表。请运行 resourcify init 创建一份，或通过 --registry 指定路径。';
