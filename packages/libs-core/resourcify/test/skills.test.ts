/**
 * **六个 skill 是这个框架的交付形态,而它们从头到尾只调一条命令。**
 *
 * 所以 skill 中列出的每一条命令都必须真实存在。发生偏离时，使用者依据 skill 执行，
 * 拿到的是「用法」那一屏 —— 看起来像自己敲错了,而不是像文档过期了。
 * 这一次就漂过:`ingest` 那行少了 `--from`,`validate` 那行的 `--fixtures` 根本没实现。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/cli/main.js';

/** skill 在仓库根,不在包里 —— 它们是框架的交付形态,不是这个包的源码。 */
const SKILLS = fileURLToPath(new URL('../../../../skills', import.meta.url));
const names = readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

/** 从正文里抠出每一处 `resourcify <子命令>`,取前两个词。 */
function invocations(text: string): string[] {
  return [...text.matchAll(/resourcify\s+([a-z-]+)(?:\s+([a-z-]+))?/g)].map((m) =>
    // 第二个词是子命令(`source add`)还是选项/参数,看它在不在命令表里。
    m[2] && (COMMANDS as readonly string[]).includes(`${m[1]} ${m[2]}`) ? `${m[1]} ${m[2]}` : m[1],
  );
}

describe('skills ↔ CLI', () => {
  it('六个 skill 都在', () => {
    // 七个 —— §5 的六个,加上 `import-doc`。加它的理由与拆 `add-kind` 的一样:
    // **触发时机不同**。`ingest` 因材料变化而跑;`import-doc` 因一份新文档进来而跑,
    // 而「这份文档设立了哪些事实」这个问题只在那时出现。
    expect(names.sort()).toEqual(['add-kind', 'curate-entry', 'explore', 'import-doc', 'ingest', 'model-scenarios', 'reconcile']);
  });

  for (const name of names) {
    it(`${name} 里调的每条命令都存在`, () => {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      const unknown = [...new Set(invocations(text))].filter((c) => !(COMMANDS as readonly string[]).includes(c));
      expect(unknown).toEqual([]);
    });
  }

  it('skill 里不出现任何 harness 专有特性', () => {
    // skill 的纪律三条之一。用了就绑死在某一个 harness 上,而框架要能被别人跑。
    for (const name of names) {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      expect(text).not.toMatch(/\bclaude code\b|\bmcp__|\bTodoWrite\b|\bAgent tool\b/i);
    }
  });
});

describe('例子脚本', () => {
  // 例子在仓库根,不在包里 —— 与 skills 一样,它们是框架的交付形态,不是这个包的源码。
  const EX = fileURLToPath(new URL('../../../../examples', import.meta.url));
  const scripts = readdirSync(EX, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((d) => readdirSync(join(EX, d.name)).filter((f) => f.endsWith('.sh')).map((f) => join(EX, d.name, f)));

  it('`$VAR` 后面紧跟全角字符要加花括号', () => {
    // bash 把 `$NOTICE（…` 里的全角括号并进变量名,set -u 下当场 unbound variable。
    // **这条路只在中文行文里才走到**,所以本机跑一直看不见 —— 这个坑咬过两次。
    const bad = scripts.flatMap((f) => {
      const hits = [...readFileSync(f, 'utf8').matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)(?=[^\x00-\x7f])/g)];
      return hits.map((m) => `${f}: $${m[1]}`);
    });
    expect(bad).toEqual([]);
  });

  it('不写死端口 —— 别人留下的服务会占着它,而请求会发到那个实例', () => {
    // 这类问题出现过三次:脚本把 serve 的输出重定向掉,端口被占时它正确地失败了,
    // 但脚本继续往下 curl,读到的是另一份注册表。数据全对,答案全错。
    const bad = scripts.filter((f) => /--port\s+["']?\d{4}/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
