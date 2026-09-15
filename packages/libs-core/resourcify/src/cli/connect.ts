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
import { all, type Command } from './args.js';

const MCP_PACKAGE = '@kedge-agentic/resourcify-mcp';
const DSH_BUNDLE = '@kedge-agentic/dsh-resourcify';

const HOSTS = ['claude-code', 'claude-desktop', 'dsh'] as const;
type Host = (typeof HOSTS)[number];
const isHost = (v: string): v is Host => (HOSTS as readonly string[]).includes(v);

function render(host: Host, root: string, kinds: string[]): string[] {
  const scope = kinds.length ? ['--kinds', kinds.join(',')] : [];
  const args = ['-y', MCP_PACKAGE, '--registry', root, ...scope];
  switch (host) {
    case 'claude-code':
      return ['在项目目录中执行：', '', '```bash', `claude mcp add resourcify -- npx ${args.join(' ')}`, '```'];
    case 'claude-desktop':
      return [
        '把这一段并入 claude_desktop_config.json 的 mcpServers，然后重启应用：',
        '',
        '```json',
        JSON.stringify({ mcpServers: { resourcify: { command: 'npx', args } } }, null, 2),
        '```',
      ];
    case 'dsh':
      return [
        '安装 bundle：',
        '',
        '```bash',
        `dsh plugin --profile web add ${DSH_BUNDLE}`,
        '```',
        '',
        '再在 profile 的 cordis.patch.yml 中按 id 覆盖配置行：',
        '',
        '```yaml',
        '- id: resourcify',
        `  name: '${DSH_BUNDLE}'`,
        '  config:',
        `    registry: ${root}`,
        ...(kinds.length ? [`    kinds: [${kinds.join(', ')}]`] : []),
        '```',
      ];
  }
}

export const cmdConnect: Command = async (root, a) => {
  const host = a._[1];
  if (!host) throw new Error(`用法：resourcify connect <${HOSTS.join('|')}>`);
  if (!isHost(host)) throw new Error(`未知的宿主 ${host}。已支持：${HOSTS.join('、')}。宿主的配置格式不归本项目控制，因此只支持验证过的这几个。`);
  const kinds = all(a, 'kinds').flatMap((v) => v.split(',')).filter(Boolean);
  console.log(render(host, root, kinds).join('\n'));
  console.log('\n以上只是打印，没有修改任何文件。请自行应用这段配置。');
};
