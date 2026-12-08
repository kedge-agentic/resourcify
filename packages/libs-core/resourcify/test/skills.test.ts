/**
 * 九个 skill 是这个框架的交付形态，而它们只调用这一个 CLI。
 *
 * 因此 skill 中列出的每一条命令都必须真实存在。发生偏离时，使用者依据 skill 执行，
 * 得到的是用法说明，表现为输入错误，而不是文档过期。
 * 曾经发生过的偏离：`ingest` 的用法缺少 `--from`，`validate` 的 `--fixtures` 尚未实现。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS as CORE } from '../src/cli/main.js';
import type { Plugin } from '../src/cli/plugin.js';

/**
 * skill 可以调用插件的命令：插件挂在 `resourcify` 下，使用者看到的是同一个命令。
 * 命令表因此是核心加上 `packages/side/` 下每个插件包声明的命令。只有测试读取插件包，
 * 核心的源码不引用它们。
 */
const SIDE = fileURLToPath(new URL('../../../side', import.meta.url));
const plugins = await Promise.all(
  readdirSync(SIDE, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map(async (e) => ((await import(join(SIDE, e.name, 'src', 'plugin.ts'))) as { default: Plugin }).default),
);
const COMMANDS: readonly string[] = [...CORE, ...plugins.flatMap((p) => Object.keys(p.commands))];

/** skill 位于仓库根目录而不在包内：它们是框架的交付形态，不是这个包的源码。 */
const SKILLS = fileURLToPath(new URL('../../../../skills', import.meta.url));
const names = readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

/** 从正文中提取每一处 `resourcify <子命令>`，取前两个词。 */
function invocations(text: string): string[] {
  return [...text.matchAll(/resourcify\s+([a-z-]+)(?:\s+([a-z-]+))?/g)].map((m) =>
    // 第二个词是子命令（如 `source add`）还是选项或参数，依据它是否在命令表中判断。
    m[2] && COMMANDS.includes(`${m[1]} ${m[2]}`) ? `${m[1]} ${m[2]}` : m[1],
  );
}

describe('skills ↔ CLI', () => {
  it('九个 skill 全部存在', () => {
    // 工作流的六个，加上 `import-doc` 与 `record-change`。增加它们的理由与拆分 `add-kind` 相同：
    // 触发时机不同。`ingest` 因材料变化而运行；`import-doc` 因一份新文档进入而运行；
    // `record-change` 因有人口头说了一件事而运行，而那一刻既没有文档也没有一批材料；
    // `migrate-kind` 因一份已经发布的声明必须变更而运行，它的代价落在已经发出去的引用上。
    expect(names.sort()).toEqual(['add-kind', 'curate-entry', 'explore', 'import-doc', 'ingest', 'migrate-kind', 'model-scenarios', 'reconcile', 'record-change']);
  });

  for (const name of names) {
    it(`${name} 中调用的每条命令都存在`, () => {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      const unknown = [...new Set(invocations(text))].filter((c) => !COMMANDS.includes(c));
      expect(unknown).toEqual([]);
    });
  }

  it('skill 中不出现任何宿主专有特性', () => {
    // skill 的三条约束之一。使用宿主专有特性会绑定到某一个宿主，而框架必须能够在其他宿主上运行。
    for (const name of names) {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      expect(text).not.toMatch(/\bclaude code\b|\bmcp__|\bTodoWrite\b|\bAgent tool\b/i);
    }
  });
});

describe('示例脚本', () => {
  // 示例位于仓库根目录而不在包内。与 skills 相同，它们是框架的交付形态，不是这个包的源码。
  const EX = fileURLToPath(new URL('../../../../examples', import.meta.url));
  const scripts = readdirSync(EX, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((d) => readdirSync(join(EX, d.name)).filter((f) => f.endsWith('.sh')).map((f) => join(EX, d.name, f)));

  it('`$VAR` 后紧接全角字符时必须加花括号', () => {
    // bash 会把 `$NOTICE（…` 中的全角括号并入变量名，在 set -u 下报 unbound variable。
    // 这种情况只在中文文本中出现，本机运行时长期未被发现，曾经两次造成故障。
    const bad = scripts.flatMap((f) => {
      const hits = [...readFileSync(f, 'utf8').matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)(?=[^\x00-\x7f])/g)];
      return hits.map((m) => `${f}: $${m[1]}`);
    });
    expect(bad).toEqual([]);
  });

  it('不写死端口：遗留的服务会占用该端口，请求会发送到那个实例', () => {
    // 这类问题出现过三次：脚本重定向了 serve 的输出，端口被占用时 serve 正确地失败了，
    // 但脚本继续执行 curl，读取的是另一份注册表。数据全部正确，答案全部错误。
    const bad = scripts.filter((f) => /--port\s+["']?\d{4}/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
