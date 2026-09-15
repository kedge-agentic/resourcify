/**
 * 使用者一级的配置：注册表放在哪，当前激活的是哪一份。
 *
 * 这里不属于任何一份注册表，因此不在 `Store` 端口内。它与 `store/fs.ts` 一样是适配器：
 * 触碰文件系统，不含任何规则。
 *
 * 名称不是新概念，只是 `registries/` 下的目录名，因此配置只需要记住激活的那一份，
 * 不维护名称到路径的映射。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const HOME_ENV = 'RESOURCIFY_HOME';
export const CONFIG_SCHEMA = 'resourcify/workspace/1';

export interface WorkspaceConfig {
  schema: typeof CONFIG_SCHEMA;
  /** 当前激活的注册表，保存为绝对路径，因此任意位置的注册表都可以被激活。 */
  active?: string;
}

/** 可以通过 `RESOURCIFY_HOME` 改写，测试与多套环境并存时需要。 */
export function workspaceRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env[HOME_ENV] ? resolve(env[HOME_ENV]) : join(homedir(), '.kedge-agentic', 'resourcify');
}

export const registriesDir = (env?: NodeJS.ProcessEnv): string => join(workspaceRoot(env), 'registries');
export const configPath = (env?: NodeJS.ProcessEnv): string => join(workspaceRoot(env), 'config.json');

export function readConfig(env?: NodeJS.ProcessEnv): WorkspaceConfig {
  const p = configPath(env);
  if (!existsSync(p)) return { schema: CONFIG_SCHEMA };
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<WorkspaceConfig>;
    return { schema: CONFIG_SCHEMA, ...(typeof raw.active === 'string' ? { active: raw.active } : {}) };
  } catch {
    // 配置损坏不应当使命令无法运行：它只记录一个偏好，重新 use 一次即可恢复。
    return { schema: CONFIG_SCHEMA };
  }
}

export function writeConfig(config: WorkspaceConfig, env?: NodeJS.ProcessEnv): void {
  const p = configPath(env);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(config, null, 2)}\n`);
}

export function setActive(root: string, env?: NodeJS.ProcessEnv): void {
  writeConfig({ ...readConfig(env), active: isAbsolute(root) ? root : resolve(root) }, env);
}

/**
 * 一个目录是不是注册表。用于显式指定的目标：`--registry`、环境变量、`registry use`。
 * 没有清单的旧注册表照常工作，因此只有类型声明也算。
 */
export function isRegistry(dir: string): boolean {
  return existsSync(join(dir, 'resourcify.json')) || existsSync(join(dir, 'kinds.json'));
}

/**
 * 自称是注册表：目录里有清单。
 *
 * 只有这一条才能用于「把当前目录当作注册表」。一份 `kinds.json` 可以出现在任何地方，
 * 示例语料就在待导入的材料旁边放了一份模板；仅凭它把当前目录认作注册表会指向错误的位置。
 * 显式指定的目标不受此限，因为那是使用者自己说的。
 */
export function isSelfDeclared(dir: string): boolean {
  return existsSync(join(dir, 'resourcify.json'));
}

export interface Known {
  /** 位于 `registries/` 下时有名称，任意路径上的注册表没有。 */
  name?: string;
  root: string;
  active: boolean;
}

/** 列出已知的注册表：`registries/` 下的全部，加上激活的那一份（它可能在别处）。 */
export function listRegistries(env?: NodeJS.ProcessEnv): Known[] {
  const active = readConfig(env).active;
  const dir = registriesDir(env);
  const out: Known[] = [];
  if (existsSync(dir)) {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const root = join(dir, e.name);
      if (e.isDirectory() && isRegistry(root)) out.push({ name: e.name, root, active: root === active });
    }
  }
  if (active && !out.some((r) => r.root === active)) out.unshift({ root: active, active: true });
  return out;
}
