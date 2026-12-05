/**
 * 接入配置。包尚未发布到 npm 时，从源码仓库运行必须给出本地构建的路径，
 * 否则打印出来的 npx 命令照做就失败。
 */
import { describe, expect, it } from 'vitest';
import { mcpCommand, renderConnect, shq } from '../src/cli/connect.js';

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

describe('打印的命令按 shell 规则加引号', () => {
  const root = "/tmp/my reg/o'neil";

  it('shq 用单引号包住，内部单引号转义', () => {
    expect(shq("a b")).toBe("'a b'");
    expect(shq("o'neil")).toBe("'o'\\''neil'");
  });

  it('claude-code 命令中路径含空格与单引号时，shell 拆出的参数与 mcpCommand 一致', async () => {
    const { execFileSync } = await import('node:child_process');
    const mcp = mcpCommand(root, ['a'], '/repo dir/bin.js');
    const lines = renderConnect('claude-code', root, ['a'], mcp, undefined);
    const cmd = lines.find((l) => l.startsWith('claude mcp add'))!;
    const argv = JSON.parse(execFileSync('bash', ['-c', `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${cmd.replace(/^claude mcp add resourcify -- /, '')}`]).toString());
    expect(argv).toEqual([mcp.command, ...mcp.args]);
  });

  it('dsh 的 bundle 路径与 registry 加引号', () => {
    const lines = renderConnect('dsh', root, [], mcpCommand(root, [], null), '/repo dir/dsh');
    expect(lines).toContain(`dsh plugin --profile web add ${shq('link:/repo dir/dsh')}`);
    expect(lines).toContain(`    registry: ${JSON.stringify(root)}`);
  });
});
