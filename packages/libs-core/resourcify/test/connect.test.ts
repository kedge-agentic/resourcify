/**
 * 接入配置。包尚未发布到 npm 时，从源码仓库运行必须给出本地构建的路径，
 * 否则打印出来的 npx 命令照做就失败。
 */
import { describe, expect, it } from 'vitest';
import { mcpCommand } from '../src/cli/connect.js';

describe('MCP 启动命令', () => {
  it('有本地构建时用 node 运行它', () => {
    expect(mcpCommand('/reg', ['a', 'b'], '/repo/packages/mcp/resourcify-mcp/dist/bin.js')).toEqual({
      command: 'node',
      args: ['/repo/packages/mcp/resourcify-mcp/dist/bin.js', '--registry', '/reg', '--kinds', 'a,b'],
    });
  });

  it('没有本地构建时经 npx 取 npm 包', () => {
    expect(mcpCommand('/reg', [], null)).toEqual({ command: 'npx', args: ['-y', '@kedge-agentic/resourcify-mcp', '--registry', '/reg'] });
  });
});
