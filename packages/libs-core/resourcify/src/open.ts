/**
 * 组合根：从一个注册表根目录得到文件系统存储，再得到用例上下文。
 *
 * 这是唯一一处把 `store/fs` 与 `app` 连接在一起的地方。CLI、REST、MCP、Nest 都从这里进入。
 */
import { FsStore } from './store/fs.js';
import { createContext, type Context } from './app/context.js';
import { openRegistry as query, type Registry, type Scope } from './app/query.js';

export function openContext(root: string): Promise<Context> {
  return createContext(new FsStore(root));
}

/** 打开一份注册表（读取路径）。参数可以是根目录，也可以是已创建的上下文。 */
export async function openRegistry(root: string | Context, scope: Scope = {}): Promise<Registry> {
  return query(typeof root === 'string' ? await openContext(root) : root, scope);
}
