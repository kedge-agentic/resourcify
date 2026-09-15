/**
 * 装出来的命令必须真的能运行。
 *
 * 安装之后 `resourcify` 是 `node_modules/.bin` 下的一个符号链接，`process.argv[1]` 就是那个
 * 链接本身。入口守卫此前按文件名判断，因此装出来的命令静默退出 0 而什么都不做，
 * 失败得像成功。在仓库里始终以 `node dist/cli/main.js` 运行，这个问题不会出现。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../dist/cli/main.js', import.meta.url));
let dir = '';
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

const run = (bin: string): string => execFileSync(process.execPath, [bin], { encoding: 'utf8' });

describe('入口', () => {
  it('直接运行时输出用法说明', () => {
    expect(run(CLI)).toContain('resourcify <命令>');
  });

  it('经由符号链接运行时同样输出用法说明，不静默退出', () => {
    dir = mkdtempSync(join(tmpdir(), 'resourcify-bin-'));
    const link = join(dir, 'resourcify');
    symlinkSync(CLI, link);
    expect(run(link)).toContain('resourcify <命令>');
  });
});
