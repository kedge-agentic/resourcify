#!/usr/bin/env node
/**
 * stdio 传输 —— 本地 agent 最常用的那种接法。
 *
 *   resourcify-mcp --registry <目录> [--kinds a,b]
 *
 * `--kinds` 是**挂载范围**(I7):学生用书一个实例、答案册另一个。
 * 隔离做在类型上,不做在过滤上 —— 按实例分离是想混也混不了的那种。
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './index.js';

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};

const root = flag('registry') ?? process.env.RESOURCIFY_REGISTRY;
if (!root) {
  console.error('用法:resourcify-mcp --registry <目录> [--kinds a,b]');
  process.exit(1);
}

// stdout 归协议所有 —— 任何 console.log 都会把 JSON-RPC 流搅坏。日志一律走 stderr。
async function main(): Promise<void> {
  const server = await createServer({ root: root!, kinds: flag('kinds')?.split(',').map((x) => x.trim()).filter(Boolean) });
  await server.connect(new StdioServerTransport());
  console.error(`resourcify-mcp · ${root}`);
}

main().catch((e: Error) => {
  console.error(`resourcify-mcp: ${e.message}`);
  process.exit(1);
});
