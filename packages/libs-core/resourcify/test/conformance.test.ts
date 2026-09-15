/**
 * 三份实现的一致性：这是「本仓库自带一份独立实现」这一决定的成立条件。
 *
 * 身份算法目前有三份实现：本仓库（TS）、kedge-ccaas `@kedge-agentic/resource-core`（TS）、
 * kedge-book-mcp `sample-data/scripts/resource_core.py`（Python）。
 * 它们发生偏离时不会导致任何引用断裂，也不会触发任何检查：指纹计算不一致的表现是对账把全部条目判定为已修订，
 * key 拼接不一致的表现是静默指向另一条真实存在的资源。因此唯一的保障就是这份测试。
 *
 * 两个对照实现都是可选依赖：不存在时跳过并说明，不让干净的检出在 CI 上失败。
 * 存在而结果不一致时立即失败：分歧本身就是需要调查的对象。
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, beforeAll } from 'vitest';
import { Kinds, fingerprint } from '../src/domain/kind.js';
import { reconcile } from '../src/domain/reconcile.js';

/** 两个对照实现都在私有仓库中，只通过环境变量定位；未设置时跳过并说明。 */
const CCAAS = process.env.CCAAS_RESOURCE_CORE ?? '';
const PY = process.env.BOOK_MCP_RESOURCE_CORE ?? '';

/** 两侧都能接受的同一份声明。段位形状覆盖：定长、末段可选、中文段值。 */
const KINDS = {
  'conf-fixed': { prefix: 'cfx', position: { segments: ['套系', '册', '节点号'] } },
  'conf-optional': { prefix: 'copt', position: { segments: ['册', '题号', '小问'], lastOptional: true } },
};

/**
 * 指纹的输入语料。每一条都来自一次真实发生过的问题，不是随机字符串：
 * 中点（课程标准语料中 97 个段值自带）、全角字符、emoji（BMP 外，已知会在 Python 侧产生分歧）、
 * 空字符串、长文本、纯数字。
 */
const TEXTS = [
  '',
  'a',
  '退款/跨境订单/03',
  '第一学段（1-2年级·一年级·二年级）',
  '沪教数学三上|U2S4|２３４',
  '0.0000,0.1250,1.0000,0.5000|货架上的商品',
  '一二三四五六七八九十'.repeat(50),
  '1234567890',
  '𝄞 BMP 外字符',
];

/** 段值语料：分隔符、空段、数字段、中文。 */
const SEGMENT_CASES: Array<[string, (string | number | null)[]]> = [
  ['conf-fixed', ['小学_数学沪教', '沪教数学三上', 'U2S4']],
  ['conf-fixed', ['小学_数学沪教', '沪教数学三上', '']],
  ['conf-fixed', ['套·系', '册', 1]],
  ['conf-optional', ['三上', 'q1', null]],
  ['conf-optional', ['三上', 'q1', '(2)']],
  ['conf-optional', ['三上', 'q1']],
];

const K = new Kinds(KINDS);
const composeKey = K.composeKey.bind(K);
const parseKey = K.parseKey.bind(K);

describe('本仓库与 kedge-ccaas resource-core 的一致性', () => {
  const available = !!CCAAS && existsSync(CCAAS);
  const t = available ? it : it.skip;
  if (!available) console.warn('[conformance] 跳过 ccaas 比对：请设置 CCAAS_RESOURCE_CORE 指向 resource-core 的 dist/index.js');

  let ccaas: any;
  beforeAll(async () => {
    if (available) ccaas = await import(CCAAS);
  });

  t('fingerprint 逐条相同', () => {
    for (const s of TEXTS) expect([s, fingerprint(s)]).toEqual([s, ccaas.fingerprint(s)]);
  });

  t('composeKey 与 parseKey 逐条相同', () => {
    ccaas.registerResourceKinds(KINDS);
    try {
      for (const [kind, segs] of SEGMENT_CASES) {
        expect([kind, segs, composeKey(kind, segs)]).toEqual([kind, segs, ccaas.composeId(kind, segs)]);
        const key = composeKey(kind, segs);
        expect(parseKey(kind, key)).toEqual(ccaas.parseId(kind, key));
      }
    } finally {
      Object.keys(KINDS).forEach((k) => ccaas.unregisterResourceKind(k));
    }
  });

  t('composeKey 在段值含分隔符时两侧都抛出错误', () => {
    ccaas.registerResourceKinds(KINDS);
    try {
      expect(() => composeKey('conf-fixed', ['a/b', 'c', 'd'])).toThrow();
      expect(() => ccaas.composeId('conf-fixed', ['a/b', 'c', 'd'])).toThrow();
    } finally {
      Object.keys(KINDS).forEach((k) => ccaas.unregisterResourceKind(k));
    }
  });

  t('对账四态的分组相同', () => {
    ccaas.registerResourceKinds(KINDS);
    try {
      const prev = [
        { key: 'a/b/1', fingerprint: 'f1', id: 'cfx_OLD1' },
        { key: 'a/b/2', fingerprint: 'f2', id: 'cfx_OLD2' },
        { key: 'a/b/3', fingerprint: 'f3', id: 'cfx_OLD3' },
      ];
      const next = [
        { key: 'a/b/1', fingerprint: 'f1' }, // 未变
        { key: 'a/b/2', fingerprint: 'CHANGED' }, // 已修订
        { key: 'a/b/4', fingerprint: 'f4' }, // 新增
        // a/b/3 在新批中不存在，属于无法配对
      ];
      const mine = reconcile(prev, next, () => K.mintId('conf-fixed', { now: () => 0, rand: () => 0 }));
      const theirs = ccaas.reconcile(prev, next, 'conf-fixed', { now: () => 0, rand: () => 0 });
      const shape = (r: any) => ({
        unchanged: r.unchanged.map((e: any) => [e.key, e.id]),
        modified: r.modified.map((m: any) => [m.after.key, m.after.id]),
        added: r.added.map((e: any) => e.key),
        unmatched: r.unmatched.map((d: any) => [d.key, d.reason]).sort(),
      });
      expect(shape(mine)).toEqual(shape(theirs));
    } finally {
      Object.keys(KINDS).forEach((k) => ccaas.unregisterResourceKind(k));
    }
  });
});

describe('本仓库与 kedge-book-mcp resource_core.py 的一致性', () => {
  const available = !!PY && existsSync(PY);
  const t = available ? it : it.skip;
  if (!available) console.warn('[conformance] 跳过 Python 比对：请设置 BOOK_MCP_RESOURCE_CORE 指向 resource_core.py');

  t('fingerprint 逐条相同', () => {
    const script = `
import json, sys, importlib.util
spec = importlib.util.spec_from_file_location("rc", ${JSON.stringify(PY)})
rc = importlib.util.module_from_spec(spec); spec.loader.exec_module(rc)
print(json.dumps([rc.fingerprint(t) for t in json.loads(sys.stdin.read())]))
`;
    const out = execFileSync('python3', ['-c', script], { input: JSON.stringify(TEXTS), encoding: 'utf8' });
    const theirs: string[] = JSON.parse(out);
    // `𝄞` 这一条是这组语料中唯一一条曾经报告过问题的：Python 按码点迭代，与 JS 的码元数相差一个，
    // `resource_core.py` 为此显式采用了 utf-16-le。语料中目前没有任何 BMP 外字符，
    // 因此这是一种不会立即暴露的错误：出现第一个 BMP 外字符时，整批会被判定为已修订。
    TEXTS.forEach((s, i) => expect([s, fingerprint(s)]).toEqual([s, theirs[i]]));
  });
});
