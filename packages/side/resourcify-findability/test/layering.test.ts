/**
 * 插件包的两条硬性规则：每个源文件不超过 500 行；只经由公开接口依赖核心与其他插件包。
 * 深入核心内部的引用会让核心的内部结构变成插件的契约，核心因此无法再调整。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
const files = [...walk(join(PKG, 'src')), ...walk(join(PKG, 'test'))].map((f) => relative(PKG, f));
const imports = (f: string): string[] => [...readFileSync(join(PKG, f), 'utf8').matchAll(/^import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);

describe('插件包的硬性规则', () => {
  it('没有任何源文件超过 500 行', () => {
    expect(files.filter((f) => readFileSync(join(PKG, f), 'utf8').split('\n').length > 500)).toEqual([]);
  });

  it('只引用 node: 内置模块、本包文件与核心或其他插件包的公开入口', () => {
    const bad = files.filter((f) => f.startsWith('src/')).flatMap((f) => imports(f).filter((i) => !i.startsWith('.') && !i.startsWith('node:') && !/^@kedge-agentic\/resourcify(-[a-z]+)?$/.test(i)).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });
});
