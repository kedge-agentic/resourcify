/**
 * 注册表清单。自描述，随数据一起搬移。
 *
 * 没有清单的注册表照常工作，按第 1 版指纹处理。清单回答的是「这一份库是什么、用的是哪一版
 * 指纹算法、存储在哪」，它不参与任何读取路径的判断，因此缺失时不影响任何既有行为。
 */

export const MANIFEST_SCHEMA = 'resourcify/registry/1';

/**
 * 当前的指纹算法版本。
 *
 * 版本记录在清单里，不写进指纹的值：值一旦改变格式，验收会逐条失败，对账会把整库判定为已修订。
 * 值上的版本前缀要与迁移命令、旧格式读取策略、`external` 指纹的处理一并落地，不单独引入。
 */
export const FINGERPRINT_VERSION = 1;

export type Storage = { kind: 'local'; path: string } | { kind: 'remote'; endpoint: string; workspace?: string; credential?: string };

export interface Manifest {
  schema: typeof MANIFEST_SCHEMA;
  /** 放在 `registries/` 下时与目录名一致。任意路径上的注册表没有名称。 */
  name?: string;
  createdAt: string;
  /** 凭据不写入清单，`credential` 只保存一个引用（钥匙串条目或环境变量名）。 */
  storage: Storage;
  fingerprintVersion: number;
  /** 创建时的核心包版本，仅供排查问题。 */
  core?: string;
  /**
   * 挂到 `resourcify` 命令下的插件：包名或相对于注册表根目录的路径。
   *
   * 插件属于这一份注册表，而不属于核心：核心只描述资源、维护版本，其余能力由插件提供，
   * 核心从不引用任何插件的包名。插件只增加命令，不参与读取路径的判断。
   */
  plugins?: string[];
}

export function newManifest(input: { at: string; name?: string; core?: string }): Manifest {
  return {
    schema: MANIFEST_SCHEMA,
    ...(input.name ? { name: input.name } : {}),
    createdAt: input.at,
    storage: { kind: 'local', path: '.' },
    fingerprintVersion: FINGERPRINT_VERSION,
    ...(input.core ? { core: input.core } : {}),
  };
}

export function isManifest(value: unknown): value is Manifest {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  if (m.schema !== MANIFEST_SCHEMA || typeof m.createdAt !== 'string') return false;
  if (typeof m.fingerprintVersion !== 'number' || !Number.isInteger(m.fingerprintVersion) || m.fingerprintVersion < 1) return false;
  if (m.plugins !== undefined && !(Array.isArray(m.plugins) && m.plugins.every((p) => typeof p === 'string' && p.trim().length > 0))) return false;
  const s = m.storage as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') return false;
  if (s.kind === 'local') return typeof s.path === 'string';
  return s.kind === 'remote' && typeof s.endpoint === 'string';
}

/** 没有清单的注册表按第 1 版处理。这是「旧库照常工作」的落点。 */
export function fingerprintVersionOf(manifest: Manifest | undefined): number {
  return manifest?.fingerprintVersion ?? FINGERPRINT_VERSION;
}

/**
 * 读取时拒绝无法处理的版本。
 *
 * 未知版本必须阻断而不是继续：继续下去的表现是整库被判定为已修订，而原因不会出现在任何地方。
 */
export function assertReadable(manifest: Manifest | undefined): void {
  const v = fingerprintVersionOf(manifest);
  if (v !== FINGERPRINT_VERSION) {
    throw new Error(`该注册表的指纹算法为第 ${v} 版，本实现支持第 ${FINGERPRINT_VERSION} 版。请升级本实现，或运行迁移命令。`);
  }
}
