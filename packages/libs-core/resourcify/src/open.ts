/**
 * 组合根:一个注册表根目录 → 文件系统存储 → 用例上下文。
 *
 * 这是唯一一处把 `store/fs` 与 `app` 接在一起的地方。CLI、REST、MCP、Nest 都从这里进。
 */
import { FsStore } from './store/fs.js';
import { createContext, type Context } from './app/context.js';
import { openRegistry as query, type Registry, type Scope } from './app/query.js';

export function openContext(root: string): Promise<Context> {
  return createContext(new FsStore(root));
}

/** 打开一份注册表(读路径)。给根目录或已有的上下文都行。 */
export async function openRegistry(root: string | Context, scope: Scope = {}): Promise<Registry> {
  return query(typeof root === 'string' ? await openContext(root) : root, scope);
}
