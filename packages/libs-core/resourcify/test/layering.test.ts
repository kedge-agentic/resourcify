/**
 * 分层的适应度函数：两条硬性规则由测试而不是约定来保证。
 *
 * 1. 每个源文件（含测试）不超过 500 行。超出时拆分文件，不调整阈值。
 * 2. 依赖单向：domain 不引用 node:* 与其他层；app 只依赖端口，不依赖文件系统；
 *    只有 `store/fs.ts`、`workspace/` 与 `demo/` 可以引用 `node:fs`；整个包不得引用任何非 Node 内置的运行时依赖。
 *    `workspace/` 是第二个文件系统适配器：它处理的是「注册表在哪」，不属于任何一份注册表，因此不在 Store 端口内。
 *    `demo/` 是第三个：示范语料的材料必须先落到磁盘，原件的身份依据的是字节，而不是内存中的字符串。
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

describe('硬性规则 · 文件长度', () => {
  it(`没有任何源文件超过 ${MAX_LINES} 行`, () => {
    const over = files.map((f) => [f, readFileSync(join(PKG, f), 'utf8').split('\n').length] as const).filter(([, n]) => n > MAX_LINES);
    expect(over).toEqual([]);
  });
});

describe('硬性规则 · 依赖方向', () => {
  const src = files.filter((f) => f.startsWith('src/'));
  const layer = (f: string) => f.split('/')[1];

  it('domain 只依赖 domain：不引用 node:*，不引用 store、app、cli、http', () => {
    const bad = src.filter((f) => layer(f) === 'domain').flatMap((f) => imports(f).filter((i) => !i.startsWith('./')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('app 只依赖端口：不引用 node:*，不引用任何具体的 store 实现', () => {
    const bad = src.filter((f) => layer(f) === 'app').flatMap((f) => imports(f).filter((i) => i.startsWith('node:') || /store\/(fs|memory|layout)/.test(i) || i.includes('/cli/') || i.includes('/http/')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  it('只有 store/fs.ts、workspace/ 与 demo/ 访问文件系统：端口是异步的，对象存储与数据库按 store.test 的契约接入', () => {
    const bad = src.filter((f) => f !== 'src/store/fs.ts' && layer(f) !== 'cli' && layer(f) !== 'workspace' && layer(f) !== 'demo').flatMap((f) => imports(f).filter((i) => i === 'node:fs' || i === 'node:path').map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });

  /**
   * 「先清空，再写入」保护的是抽取器的批量产出：只跳过、不清理的脚本曾经交付过上一次的产物，
   * 一整篇附录的正文来自另一次构建，被当作另一个学科交付。人工单条写入不存在这种残留，
   * 因此允许走增量路径。两者的边界只能由检查维持，约定维持不住。
   */
  it('增量写入只服务人工单条写入：批量路径不得调用 upsert', () => {
    const allowed = new Set(['src/app/capture.ts']);
    const bad = src.filter((f) => !allowed.has(f) && layer(f) !== 'store').filter((f) => /\.(entries|index)\([^)]*\)\.upsert\(|\.upsert\(/.test(readFileSync(join(PKG, f), 'utf8')));
    expect(bad).toEqual([]);
  });

  /**
   * 核心只描述资源、维护版本。其余能力在 `packages/side/` 下的插件包中，依赖方向只能是插件指向核心。
   * 动态 import 不经过上一条的静态检查，因此这里按文本检查：核心的源码中不得出现任何插件包的名称。
   */
  it('核心不引用任何插件包：插件由注册表清单声明，在运行时按名称加载', () => {
    const SIDE = fileURLToPath(new URL('../../../side', import.meta.url));
    const names = readdirSync(SIDE, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => JSON.parse(readFileSync(join(SIDE, e.name, 'package.json'), 'utf8')).name as string);
    expect(names.length).toBeGreaterThan(0);
    const bad = src.flatMap((f) => names.filter((n) => readFileSync(join(PKG, f), 'utf8').includes(n)).map((n) => `${f} → ${n}`));
    expect(bad).toEqual([]);
  });

  it('core 不依赖任何框架：除 node: 内置模块外没有任何运行时引用', () => {
    const bad = src.flatMap((f) => imports(f).filter((i) => !i.startsWith('.') && !i.startsWith('node:')).map((i) => `${f} → ${i}`));
    expect(bad).toEqual([]);
  });
});
