/**
 * **真跑一遍自带语料的四个例子。**
 *
 * 静态检查在这一类问题上连续失手四次：变量后紧跟全角字符、写死端口（两次）、
 * 辅助函数定义在使用之后。四次的共同点是**只在干净环境真跑时才现形**：
 * 语法检查过、本机跑过、正则扫过，都看不见。
 *
 * 所以这里不再加第五条静态规则，改成执行。代价是测试从 1.5 秒变成 30 秒左右。
 *
 * 只跑自带语料的那四个 —— `kedge-corpus` 依赖私有语料，在别人的机器上会跳过，
 * 跳过的东西当不了检查。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { FsStore, openRegistry } from '../src/index.js';

const EX = fileURLToPath(new URL('../../../../examples/sop-refund', import.meta.url));
const built = existsSync(fileURLToPath(new URL('../dist/cli/main.js', import.meta.url)));
if (!built) console.warn('[examples] 跳过:dist 还没构建(先 npm run build)');

/** 四个脚本共用一个临时注册表,顺序即依赖顺序 —— `run.sh` 建库,其余三个用它。 */
const REG = built ? mkdtempSync(join(tmpdir(), 'resourcify-ex-')) : '';
afterAll(() => REG && rmSync(REG, { recursive: true, force: true }));

/**
 * 两条流都要收。**命令把「需要人处理的」写到 stderr**(对账停住、空结果、拒绝),
 * 把结果写到 stdout —— 只读一条流会漏掉一半,而漏掉的恰好是这个框架最要紧的那一半。
 */
function run(script: string): string {
  return execFileSync('bash', ['-c', `"$0" "$1" 2>&1`, join(EX, script), REG], {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('自带语料的例子', () => {
  const t = built ? it : it.skip;

  t('run.sh —— 七项作业规程走一遍', () => {
    const out = run('run.sh');
    expect(out).toContain('撞键 0 组');
    // 跨版本重组:阶段级建边,子项按继承。
    expect(out).toContain('配不上 1');
    expect(out).toMatch(/已注销留档/);
  }, 130_000);

  t('serve.sh —— 挂载范围与两种空结果', () => {
    const out = run('serve.sh');
    expect(out).toContain('out-of-scope');
    expect(out).toContain('本库不覆盖 → 400');
    expect(out).toContain('该有没找到 → 404');
  }, 130_000);

  t('kg.sh —— 事实变了,正文与指纹一个字没动', async () => {
    const out = run('kg.sh');
    // 这一条是 §10 的全部纪律:事实变更不得触碰资源正文。
    const fp = out.match(/指纹：(\w+)（改之前 (\w+)）/);
    expect(fp, `输出里没有指纹对照:\n${out.slice(-400)}`).not.toBeNull();
    expect(fp![1]).toBe(fp![2]);
    expect(out).toContain('advisory：本条提及的「李明」');
    const registry = await openRegistry(REG);
    for (const fact of (await new FsStore(REG).kg.read()).facts) {
      const evidence = registry.get(fact.evidence);
      expect('entry' in evidence).toBe(true);
      if ('entry' in evidence) expect((evidence.entry.data as { docNumber: string }).docNumber).toBe(fact.value === '王芳' ? '客服人〔2026〕11号' : '客服人〔2024〕1号');
    }
  }, 130_000);

  t('answer.sh —— 一次完整应答,五处静默错误逐处堵住', () => {
    const out = run('answer.sh');
    // 一、词不对齐:使用者说「钱退不回来」,材料印的是「初审」。
    expect(out).toContain('via alias');
    // 二、版本已被取代:旧标识符要拿到继任者,而且标明是继承不是逐条对应。
    expect(out).toMatch(/状态 retired；已被取代 →/);
    expect(out).toContain('非逐条对应');
    // 三、内容内的事实变了:正文不动,伴随信息给现行值。
    expect(out).toContain('复核人：李明');
    expect(out).toContain('现行为 王芳');
    // 四、超出覆盖范围:明确回答不覆盖,而不是返回空值。
    expect(out).toContain('not-covered');
    // 五、产出只写标识符。
    expect(out).toMatch(/按 sop_\w+ 执行/);
  }, 130_000);

  t('import-doc.sh —— 分析器写完之后 KG 没有变', () => {
    const out = run('import-doc.sh');
    expect(out).toContain('无 basis       → 400');
    expect(out).toContain('带 basis       → 202');
    // 提名只进队列。这一行是「分析器没有直接写权限」在端到端层面的断言。
    expect(out).toContain('KG 变了吗？          → 404');
  }, 130_000);
});

describe('例子不留进程', () => {
  const t = built ? it : it.skip;

  /**
   * 跑完之后不留后台服务。
   *
   * 这一条是实测出来的:`trap 'kill %1' EXIT` 里的 `%1` 是**作业号**,而非交互
   * shell 默认关闭作业控制,`kill %1` 在那里会失败,后面的 `|| true` 把失败吞掉,
   * 服务留活。交互式执行时作业控制是开的,所以手工运行看不见 ——
   * 本仓一次测试跑下来曾遗留三十余个服务进程,最终触发系统内存不足。
   */
  t('跑完之后不留后台服务', async () => {
    const { execFileSync } = await import('node:child_process');
    const count = () => {
      try {
        return execFileSync('pgrep', ['-f', `main.js --registry ${REG}`], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).length;
      } catch {
        return 0; // pgrep 无匹配时退出码非零
      }
    };
    expect(count()).toBe(0);
  }, 30_000);
});
