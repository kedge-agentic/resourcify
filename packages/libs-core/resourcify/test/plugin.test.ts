/**
 * 插件：挂到 `resourcify` 命令下的扩展，由注册表清单声明。
 *
 * 三件事必须由测试保证：核心命令不能被插件改变；首词冲突时整体失败而不是按顺序择一；
 * 插件抛出的 Blocked 与核心一样以退出码 2 结束，即使它带着另一份核心。
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMANDS, main } from '../src/cli/main.js';
import { declaredPlugins, loadPlugins } from '../src/cli/plugin.js';
import { initRegistry } from '../src/workspace/init.js';

let root: string;
let out: string[];
let err: string[];

/** 写一个插件模块。不依赖核心包：契约只是一个默认导出的对象。 */
function plugin(file: string, body: string): void {
  writeFileSync(join(root, file), body);
}
const manifest = (plugins: string[]) => writeFileSync(join(root, 'resourcify.json'), JSON.stringify({ schema: 'resourcify/registry/1', createdAt: '2026-12-08', storage: { kind: 'local', path: '.' }, fingerprintVersion: 1, plugins }));
const run = (...argv: string[]) => main(['--registry', root, ...argv]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rsfy-plugin-'));
  writeFileSync(join(root, 'kinds.json'), JSON.stringify({ note: { prefix: 'nte', position: { segments: ['题目'] } } }));
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
});
afterEach(() => vi.restoreAllMocks());

describe('插件的声明', () => {
  it('没有清单或没有 plugins 时没有插件', () => {
    expect(declaredPlugins(root)).toEqual([]);
    manifest([]);
    expect(declaredPlugins(root)).toEqual([]);
  });

  it('init --plugin 追加声明，重复运行不重复追加，也不触碰数据', () => {
    const env = { RESOURCIFY_HOME: mkdtempSync(join(tmpdir(), 'rsfy-home-')) };
    const a = initRegistry({ path: root, env, plugins: ['./a.mjs'] });
    expect(a.pluginsAdded).toEqual(['./a.mjs']);
    const b = initRegistry({ path: root, env, plugins: ['./a.mjs', './b.mjs'] });
    expect(b.pluginsAdded).toEqual(['./b.mjs']);
    expect(declaredPlugins(root)).toEqual(['./a.mjs', './b.mjs']);
  });
});

describe('插件的命令', () => {
  it('声明的插件命令可以运行，并出现在用法说明中', async () => {
    plugin('hello.mjs', `export default { api: 1, name: 'hello', commands: { hello: async (root) => { console.log('hi ' + root); } }, usage: '  hello  打招呼' };`);
    manifest(['./hello.mjs']);
    expect(await run('hello')).toBe(0);
    expect(out).toEqual([`hi ${root}`]);
    out.length = 0;
    expect(await run('nope')).toBe(1);
    expect(out.join('\n')).toContain('插件 hello：\n  hello  打招呼');
  });

  it('未声明时插件命令不存在：输出用法，退出码 1', async () => {
    plugin('hello.mjs', `export default { api: 1, name: 'hello', commands: { hello: async () => {} } };`);
    expect(await run('hello')).toBe(1);
  });

  it('两个词的命令先于一个词匹配', async () => {
    plugin('zz.mjs', `export default { api: 1, name: 'zz', commands: { 'zz facts': async () => { console.log('facts'); }, zz: async () => { console.log('zz'); } } };`);
    manifest(['./zz.mjs']);
    await run('zz', 'facts');
    await run('zz', 'other');
    expect(out).toEqual(['facts', 'zz']);
  });

  it('插件抛出 Blocked（按名称识别）时退出码 2', async () => {
    plugin('stop.mjs', `export default { api: 1, name: 'stop', commands: { stop: async () => { const e = new Error('需要人工裁定'); e.name = 'Blocked'; throw e; } } };`);
    manifest(['./stop.mjs']);
    expect(await run('stop')).toBe(2);
    expect(err).toContain('需要人工裁定');
  });

  it('写入命令运行前打印目标注册表', async () => {
    plugin('w.mjs', `export default { api: 1, name: 'w', commands: { put: async () => {} }, writes: ['put'] };`);
    manifest(['./w.mjs']);
    await run('put');
    expect(err).toEqual([`注册表：${root}`]);
  });
});

describe('插件的冲突与错误', () => {
  it('首词与核心命令重复时整体失败', async () => {
    plugin('bad.mjs', `export default { api: 1, name: 'bad', commands: { 'get all': async () => {} } };`);
    manifest(['./bad.mjs']);
    await expect(loadPlugins(root, COMMANDS)).rejects.toThrow(/命令 get 与核心命令重复/);
  });

  it('两个插件使用同一首词时整体失败，不按声明顺序择一', async () => {
    plugin('a.mjs', `export default { api: 1, name: 'a', commands: { x: async () => {} } };`);
    plugin('b.mjs', `export default { api: 1, name: 'b', commands: { 'x y': async () => {} } };`);
    manifest(['./a.mjs', './b.mjs']);
    await expect(loadPlugins(root, COMMANDS)).rejects.toThrow(/插件 b 的命令 x 与插件 a重复/);
    expect(await run('x')).toBe(1);
  });

  it('契约版本不符、导出不符、未安装都明确报错', async () => {
    plugin('v2.mjs', `export default { api: 2, name: 'v2', commands: {} };`);
    manifest(['./v2.mjs']);
    await expect(loadPlugins(root, COMMANDS)).rejects.toThrow(/第 2 版插件契约/);
    plugin('shape.mjs', `export const commands = {};`);
    manifest(['./shape.mjs']);
    await expect(loadPlugins(root, COMMANDS)).rejects.toThrow(/没有按契约默认导出/);
    manifest(['@example/not-installed']);
    await expect(loadPlugins(root, COMMANDS)).rejects.toThrow(/未安装/);
  });

  it('核心命令不加载插件：插件损坏不影响核心命令', async () => {
    manifest(['./missing.mjs']);
    expect(await run('kinds')).toBe(0);
  });
});
