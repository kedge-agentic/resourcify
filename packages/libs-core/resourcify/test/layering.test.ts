/**
 * 分层的 fitness function —— 两条硬规则,靠测试而不是靠约定:
 *
 * 1. **每个源文件不超过 500 行**(含测试)。超了就拆,不许调阈值。
 * 2. **依赖单向**:domain 不碰 node:* 与别的层;app 只认端口不认文件系统;
 *    只有 `store/fs.ts` 能 import `node:fs`;整个包不许 import 任何非 node 内置的运行时依赖。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const MAX_LINES = 500;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}
const files = [...walk(join(PKG, 'src')), ...walk(join(PKG, 'test'))].map((f) => relative(PKG, f));
const imports = (f: string): string[] => [...readFileSync(join(PKG, f), 'utf8').matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);

describe('硬规则 · 文件长度', () => {
  it(`没有任何源文件超过 ${MAX_LINES} 行`, () => {
    const over = files.map((f) => [f, readFileSync(join(PKG, f), 'utf8').split('\n').length] as const).filter(([, n]) => n > MAX_LINES);
    expect(over).toEqual([]);
  });
});

describe('硬规则 · 依赖方向', () => {
  const src = files.filter((f) => f.startsWith('src/'));
  const layer = (f: string) => f.split('/')[1];

  it('domain 只依赖 domain:不碰 node:*、不认识 store / app / cli / http', () => {
    const bad = src.filter((f) => layer(f) === 'domain').flatMap((f) => imports(f).filter((i) => !i.startsWith('./')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('app 只认端口:不 import node:*,不 import 任何具体的 store 实现', () => {
    const bad = src.filter((f) => layer(f) === 'app').flatMap((f) => imports(f).filter((i) => i.startsWith('node:') || /store\/(fs|memory|layout)/.test(i) || i.includes('/cli/') || i.includes('/http/')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('只有 store/fs.ts 碰文件系统 —— 端口是异步的,对象存储与数据库照 store.test 的契约接', () => {
    const bad = src.filter((f) => f !== 'src/store/fs.ts' && layer(f) !== 'cli').flatMap((f) => imports(f).filter((i) => i === 'node:fs' || i === 'node:path').map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('core 是 framework-free 的:除 node: 内置外没有任何运行时 import', () => {
    const bad = src.flatMap((f) => imports(f).filter((i) => !i.startsWith('.') && !i.startsWith('node:')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });
});
