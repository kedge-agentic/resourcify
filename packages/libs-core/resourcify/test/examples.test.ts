/**
 * 实际执行自带语料的示例脚本。
 *
 * 静态检查在这一类问题上连续四次未能发现缺陷：变量后紧接全角字符、写死端口（两次）、
 * 辅助函数定义在使用之后。四次的共同点是只有在干净环境中实际运行时才会出现：
 * 语法检查、本机运行、正则扫描均无法发现。
 *
 * 因此这里不再增加第五条静态规则，而是改为实际执行。代价是测试耗时从 1.5 秒增加到 30 秒左右。
 *
 * 只执行自带语料的示例；`kedge-corpus` 依赖私有语料，在其他机器上会跳过，
 * 而被跳过的检查不能作为检查。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { openRegistry } from '../src/index.js';

const EX = fileURLToPath(new URL('../../../../examples/sop-refund', import.meta.url));
const built = existsSync(fileURLToPath(new URL('../dist/cli/main.js', import.meta.url)));
if (!built) console.warn('[examples] 跳过：dist 尚未构建（请先运行 npm run build）');

/** 五个脚本共用一个临时注册表，顺序即依赖顺序：`run.sh` 建立注册表，其余脚本使用它。 */
const REG = built ? mkdtempSync(join(tmpdir(), 'resourcify-ex-')) : '';
afterAll(() => REG && rmSync(REG, { recursive: true, force: true }));

/**
 * 两条输出流都需要收集。命令把需要人工处理的信息（对账暂停、空结果、拒绝）写到 stderr，
 * 把结果写到 stdout；只读取一条流会遗漏一半，而遗漏的恰好是这个框架最重要的一半。
 */
function run(script: string): string {
  return execFileSync('bash', ['-c', `"$0" "$1" 2>&1`, join(EX, script), REG], {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('自带语料的示例', () => {
  const t = built ? it : it.skip;

  t('run.sh：完整执行资源治理流程', () => {
    const out = run('run.sh');
    expect(out).toContain('位置冲突 0 组');
    // 跨版本重组：在阶段层级建立取代关系，子项按继承处理。
    expect(out).toContain('无法配对 1');
    expect(out).toMatch(/已注销留档/);
  }, 130_000);

  t('serve.sh：挂载范围与两种空结果', () => {
    const out = run('serve.sh');
    expect(out).toContain('out-of-scope');
    expect(out).toContain('不在覆盖范围内（not-covered） → 400');
    expect(out).toContain('覆盖范围内但未找到（not-found） → 404');
  }, 130_000);

  t('kg.sh：事实变更后正文与指纹均未改动', async () => {
    const out = run('kg.sh');
    // 事实变更不得触碰资源正文。
    const fp = out.match(/指纹：(\w+)（变更前 (\w+)）/);
    expect(fp, `输出中没有指纹对照：\n${out.slice(-400)}`).not.toBeNull();
    expect(fp![1]).toBe(fp![2]);
    expect(out).toContain('警示：本条提及的「李明」');
    const registry = await openRegistry(REG);
    // 事实库属于插件，核心的测试不引用插件包，直接读它的文件。
    const kg = JSON.parse(readFileSync(join(REG, 'kg', 'store.json'), 'utf8')) as { facts: Array<{ evidence: string; value: string }> };
    for (const fact of kg.facts) {
      const evidence = registry.get(fact.evidence);
      expect('entry' in evidence).toBe(true);
      if ('entry' in evidence) expect((evidence.entry.data as { docNumber: string }).docNumber).toBe(fact.value === '王芳' ? '客服人〔2026〕11号' : '客服人〔2024〕1号');
    }
  }, 130_000);

  t('answer.sh：一次完整应答，五处静默错误逐处处理', () => {
    const out = run('answer.sh');
    // 一、用词不一致：使用者说「钱退不回来」，材料上印的是「初审」。
    expect(out).toContain('via alias');
    // 二、版本已被取代：旧标识符应取得继任者，并标明是继承而不是逐条对应。
    expect(out).toMatch(/状态 retired；已被取代 →/);
    expect(out).toContain('非逐条对应');
    // 三、内容中的事实已变更：正文不改动，伴随信息给出警示，现行值由事实库按登记状态回答。
    expect(out).toContain('复核人：李明');
    expect(out).toContain('现行为 王芳');
    // 四、超出覆盖范围：明确回答不覆盖，而不是返回空值。
    expect(out).toContain('not-covered');
    // 五、产出中只写标识符。
    expect(out).toMatch(/按 sop_\w+ 执行/);
  }, 130_000);

  t('import-doc.sh：分析器提交之后事实库未发生变更', () => {
    const out = run('import-doc.sh');
    expect(out).toContain('缺少 basis     → 400');
    expect(out).toContain('含有 basis     → 202');
    // 候选只进入队列。这一行是「分析器没有直接写入权限」在端到端层面的断言。
    expect(out).toContain('事实库是否变更       → 404');
  }, 130_000);
});

describe('示例不遗留进程', () => {
  const t = built ? it : it.skip;

  /**
   * 运行结束后不遗留后台服务。
   *
   * 这一条来自实际测量：`trap 'kill %1' EXIT` 中的 `%1` 是作业号，而非交互 shell
   * 默认关闭作业控制，`kill %1` 在其中会失败，其后的 `|| true` 会掩盖该失败，
   * 服务因此继续运行。交互式执行时作业控制处于开启状态，因此手工运行不会发现该问题；
   * 本仓库曾在一次测试运行后遗留三十余个服务进程，最终触发系统内存不足。
   */
  t('运行结束后不遗留后台服务', async () => {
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
