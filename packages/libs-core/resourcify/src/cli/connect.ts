/**
 * 生成宿主的接入配置。
 *
 * **只打印，不写入宿主的配置文件。** 那是别的程序的配置：使用者可能手工调过其中的条目，
 * 宿主的配置格式会随版本变化，一次错误的合并可以让整个宿主无法启动。应用这段配置由使用者
 * 自己完成。
 *
 * 每支持一个宿主都是一份长期维护负担，因为配置格式不归我们控制。宿主列表因此保持很短，
 * 遇到无法识别的名称直接说明，不做推测。
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { all, kindsFlag, type Command } from './args.js';

const MCP_PACKAGE = '@kedge-agentic/resourcify-mcp';
const DSH_BUNDLE = '@kedge-agentic/dsh-resourcify';

const HOSTS = ['claude-code', 'claude-desktop', 'dsh'] as const;
type Host = (typeof HOSTS)[number];
const isHost = (v: string): v is Host => (HOSTS as readonly string[]).includes(v);

/**
 * 从源码仓库运行时，同一仓库中已构建的 MCP 服务的路径。`dist/cli/` 与 `src/cli/` 到仓库根的层数相同。
 * 没有时返回 undefined，改用 npm 包。
 */
export function localMcpBin(from: string = import.meta.url): string | undefined {
  const bin = fileURLToPath(new URL('../../../../mcp/resourcify-mcp/dist/bin.js', from));
  return existsSync(bin) ? bin : undefined;
}

/** 从源码仓库运行时，同一仓库中的 dsh bundle 目录。没有时返回 undefined，改用 npm 包。 */
export function localDshBundle(from: string = import.meta.url): string | undefined {
  const dir = fileURLToPath(new URL('../../../../dsh/dsh-resourcify/', from));
  return existsSync(`${dir}package.json`) ? dir.replace(/\/$/, '') : undefined;
}

/** 启动 MCP 服务的命令。有本地构建时用 node 直接运行它，否则经 npx 取 npm 包。 */
export function mcpCommand(root: string, kinds: string[], bin: string | null = localMcpBin() ?? null): { command: string; args: string[] } {
  const tail = ['--registry', root, ...(kinds.length ? ['--kinds', kinds.join(',')] : [])];
  return bin ? { command: 'node', args: [bin, ...tail] } : { command: 'npx', args: ['-y', MCP_PACKAGE, ...tail] };
}

/** 按 shell 规则加引号：整体包进单引号，内部的单引号写成 '\''。 */
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** 宿主接入配置的各行。mcp 与 dsh bundle 可传入，便于测试。 */
export function renderConnect(
  host: Host,
  root: string,
  kinds: string[],
  mcp: { command: string; args: string[] } = mcpCommand(root, kinds),
  dshBundle: string | undefined = localDshBundle(),
): string[] {
  switch (host) {
    case 'claude-code':
      return ['在项目目录中执行：', '', '```bash', `claude mcp add resourcify -- ${[mcp.command, ...mcp.args].map(shq).join(' ')}`, '```'];
    case 'claude-desktop':
      return [
        '把这一段并入 claude_desktop_config.json 的 mcpServers，然后重启应用：',
        '',
        '```json',
        JSON.stringify({ mcpServers: { resourcify: mcp } }, null, 2),
        '```',
      ];
    case 'dsh':
      return [
        '安装 bundle：',
        '',
        '```bash',
        `dsh plugin --profile web add ${shq(dshBundle ? `link:${dshBundle}` : DSH_BUNDLE)}`,
        '```',
        '',
        '再在 profile 的 cordis.patch.yml 中按 id 覆盖配置行：',
        '',
        '```yaml',
        '- id: resourcify',
        `  name: '${DSH_BUNDLE}'`,
        '  config:',
        `    registry: ${JSON.stringify(root)}`,
        ...(kinds.length ? [`    kinds: [${kinds.join(', ')}]`] : []),
        '```',
      ];
  }
}

export const cmdConnect: Command = async (root, a) => {
  const host = a._[1];
  if (!host) throw new Error(`用法：resourcify connect <${HOSTS.join('|')}>`);
  if (!isHost(host)) throw new Error(`未知的宿主 ${host}。已支持：${HOSTS.join('、')}。宿主的配置格式不归本项目控制，因此只支持验证过的这几个。`);
  const kinds = kindsFlag(a) ?? [];
  console.log(renderConnect(host, root, kinds).join('\n'));
  console.log('\n以上只是打印，没有修改任何文件。请自行应用这段配置。');
};
