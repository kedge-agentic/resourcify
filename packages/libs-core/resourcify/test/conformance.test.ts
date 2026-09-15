/**
 * 三份实现的一致性 —— **「本仓自带一份独立实现」这个决定的成立条件。**
 *
 * 身份算法今天有三份:本仓(TS)、kedge-ccaas `@kedge-agentic/resource-core`(TS)、
 * kedge-book-mcp `sample-data/scripts/resource_core.py`(Python)。
 * 如果两者发生偏离，不会有任何引用断掉、也不会有任何检查变红 —— 指纹算错只是「对账全线报改过」，
 * key 拼错只是「悄悄指向另一条真实存在的资源」。所以兜底只能是这一份。
 *
 * 两个对面都是**可选依赖**:找不到就跳过(带说明),不让干净 clone 上 CI 变红。
 * 找得到而对不上,**当场炸** —— 分歧本身就是要查的东西。
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, beforeAll } from 'vitest';
import { Kinds, fingerprint } from '../src/domain/kind.js';
import { reconcile } from '../src/domain/reconcile.js';

/** 两个对面都是私有仓,只认环境变量;没设就跳过(带说明)。 */
const CCAAS = process.env.CCAAS_RESOURCE_CORE ?? '';
const PY = process.env.BOOK_MCP_RESOURCE_CORE ?? '';

/** 两侧都要能吃的同一份声明。段位形状覆盖:定长、末段可选、中文段值。 */
const KINDS = {
  'conf-fixed': { prefix: 'cfx', position: { segments: ['套系', '册', '节点号'] } },
  'conf-optional': { prefix: 'copt', position: { segments: ['册', '题号', '小问'], lastOptional: true } },
};

/**
 * 指纹的输入语料。**每一条都是一次真实踩过的坑**,不是随机串:
 * 中点(课标 97 个段值自带)、全角、emoji(BMP 外 —— 已知会在 Python 侧分歧)、
 * 空串、长文本、纯数字。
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

/** 段值语料:分隔符、空段、数字段、中文。 */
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

describe('本仓 ↔ kedge-ccaas resource-core', () => {
  const available = !!CCAAS && existsSync(CCAAS);
  const t = available ? it : it.skip;
  if (!available) console.warn('[conformance] 跳过 ccaas 比对:设 CCAAS_RESOURCE_CORE 指向 resource-core 的 dist/index.js');

  let ccaas: any;
  beforeAll(async () => {
    if (available) ccaas = await import(CCAAS);
  });

  t('fingerprint 逐条相同', () => {
    for (const s of TEXTS) expect([s, fingerprint(s)]).toEqual([s, ccaas.fingerprint(s)]);
  });

  t('composeKey / parseKey 逐条相同', () => {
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

  t('composeKey 在段值含分隔符时两侧都抛', () => {
    ccaas.registerResourceKinds(KINDS);
    try {
      expect(() => composeKey('conf-fixed', ['a/b', 'c', 'd'])).toThrow();
      expect(() => ccaas.composeId('conf-fixed', ['a/b', 'c', 'd'])).toThrow();
    } finally {
      Object.keys(KINDS).forEach((k) => ccaas.unregisterResourceKind(k));
    }
  });

  t('对账四态的分堆相同', () => {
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
        // a/b/3 没了 —— 配不上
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

describe('本仓 ↔ kedge-book-mcp resource_core.py', () => {
  const available = !!PY && existsSync(PY);
  const t = available ? it : it.skip;
  if (!available) console.warn('[conformance] 跳过 Python 比对:设 BOOK_MCP_RESOURCE_CORE 指向 resource_core.py');

  t('fingerprint 逐条相同', () => {
    const script = `
import json, sys, importlib.util
spec = importlib.util.spec_from_file_location("rc", ${JSON.stringify(PY)})
rc = importlib.util.module_from_spec(spec); spec.loader.exec_module(rc)
print(json.dumps([rc.fingerprint(t) for t in json.loads(sys.stdin.read())]))
`;
    const out = execFileSync('python3', ['-c', script], { input: JSON.stringify(TEXTS), encoding: 'utf8' });
    const theirs: string[] = JSON.parse(out);
    // `𝄞` 那条是这一组里唯一一条**已经报过警**的:Python 按码点迭代会与 JS 的
    // 码元差一个,`resource_core.py` 为此显式走了 utf-16-le。语料里今天一个 BMP 外
    // 字符都没有,所以它是那种「不会当场炸」的错 —— 出现第一个 𝑥 时整批判成「改过」。
    TEXTS.forEach((s, i) => expect([s, fingerprint(s)]).toEqual([s, theirs[i]]));
  });
});
