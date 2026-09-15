/**
 * 两道门。**两道都是跑例子时才炸出来的** —— 单元测试和验收指标全绿的时候，
 * 它们各自让一件不该发生的事静默发生了一次。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../dist/cli/main.js', import.meta.url));
const KINDS = {
  source: { prefix: 'src', position: { segments: ['document'] }, fingerprint: { fields: ['data.text'] } },
  'gate-step': {
    prefix: 'gst',
    position: { segments: ['流程', '步'] },
    fingerprint: { fields: ['data.text'] },
  },
};

let root = '';
afterEach(() => root && rmSync(root, { recursive: true, force: true }));

function setup(): string {
  root = mkdtempSync(join(tmpdir(), 'resourcify-gate-'));
  writeFileSync(join(root, 'kinds.json'), JSON.stringify(KINDS));
  writeFileSync(join(root, 'source.txt'), 'Gate test source');
  const source = run(['source', 'add', '--kind', 'source', '--locator', join(root, 'source.txt'), '--segment', 'source', '--title', 'Source']);
  if (source.code) throw new Error(source.out);
  return root;
}

function run(args: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync('node', [CLI, '--registry', root, ...args], { encoding: 'utf8' }) };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

function candidates(steps: Array<[string, string]>): string {
  const p = join(root, 'cand.json');
  writeFileSync(
    p,
    JSON.stringify({
      kind: 'gate-step',
      records: steps.map(([n, text]) => ({
        segments: ['退款', n],
        title: text.slice(0, 8),
        data: { text },
        sources: [{ sourceId: JSON.parse(readFileSync(join(root, 'source', 'entries', 'source.json'), 'utf8')).entries[0].id }],
        provenance: { 'data.text': 'printed' },
      })),
    }),
  );
  return p;
}

/** 一轮完整的 ingest。`--source` 那道门这里不走（没登记 source），所以不传。 */
function cycle(steps: Array<[string, string]>): { code: number; out: string } {
  const p = candidates(steps);
  run(['ingest', '--kind', 'gate-step', '--from', p, '--extractor-version', 'gate/1']);
  return run(['reconcile', '--kind', 'gate-step']);
}

describe('commit 的门', () => {
  it('rejects invalid sources without changing published entries or the change log', () => {
    setup();
    cycle([['01', 'Valid']]);
    expect(run(['commit', '--kind', 'gate-step']).code).toBe(0);
    const entryPath = join(root, 'gate-step', 'entries', '退款/01.json');
    const before = readFileSync(entryPath, 'utf8');
    const changes = readFileSync(join(root, '_changes', 'log.jsonl'), 'utf8');
    const file = candidates([['01', 'Invalid revision']]);
    const candidate = JSON.parse(readFileSync(file, 'utf8'));
    candidate.records[0].sources[0].sourceId = 'src_MISSING';
    writeFileSync(file, JSON.stringify(candidate));
    expect(run(['ingest', '--kind', 'gate-step', '--from', file, '--extractor-version', 'gate/1']).code).toBe(0);
    expect(run(['reconcile', '--kind', 'gate-step']).code).toBe(0);
    expect(run(['commit', '--kind', 'gate-step']).out).toContain('V07');
    expect(readFileSync(entryPath, 'utf8')).toBe(before);
    expect(readFileSync(join(root, '_changes', 'log.jsonl'), 'utf8')).toBe(changes);
  });
  it('对账正挡着的时候，commit **不许**写盘', () => {
    setup();
    cycle([
      ['01', '核对订单号'],
      ['02', '确认可退期'],
    ]);
    run(['commit', '--kind', 'gate-step']);
    const before = readFileSync(join(root, 'gate-step', 'entries', '退款/01.json'), 'utf8');

    // 删掉一条 → 配不上 → 对账停住、不写 resolved
    const blocked = cycle([['02', '确认可退期']]);
    expect(blocked.code).toBe(2);

    // 这一步以前会成功：commit 读的是**上一轮**的 resolved，把对账挡住的那一批绕过去了。
    const commit = run(['commit', '--kind', 'gate-step']);
    expect(commit.code).toBe(2);
    expect(commit.out).toMatch(/不是当前这一批 staging/);
    expect(readFileSync(join(root, 'gate-step', 'entries', '退款/01.json'), 'utf8')).toBe(before);
  });

  it('对账通过时照常写盘', () => {
    setup();
    expect(cycle([['01', '核对订单号']]).code).toBe(0);
    expect(run(['commit', '--kind', 'gate-step']).code).toBe(0);
  });
});

describe('已铸未提交的 id', () => {
  it('对账被挡住时铸的 id，下一轮必须**还是同一个**', () => {
    setup();
    cycle([['01', '核对订单号']]);
    run(['commit', '--kind', 'gate-step']);

    // 新增一条 + 删掉一条 → 新的那条铸了 id 并印进待裁定队列给人看
    cycle([['02', '确认可退期']]);
    const pending = run(['reconcile', '--pending', '--kind', 'gate-step']).out;
    const shown = readFileSync(join(root, '_staging', 'gate-step.minted.json'), 'utf8');
    const id = (JSON.parse(shown) as { ids: Record<string, string> }).ids['退款/02'];
    expect(id).toMatch(/^gst_/);
    expect(pending).toContain('退款/02');

    // 再跑一轮：**不能重铸**。重铸的话人照着队列写的裁定指向一个从不存在的 id，
    // 而且不报错 —— 没有任何检查量得到「这个 target 是幽灵」。
    cycle([['02', '确认可退期']]);
    const again = (JSON.parse(readFileSync(join(root, '_staging', 'gate-step.minted.json'), 'utf8')) as {
      ids: Record<string, string>;
    }).ids['退款/02'];
    expect(again).toBe(id);
  });
});
