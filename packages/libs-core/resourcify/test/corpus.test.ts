/**
 * 拿 kedge-book-mcp 的存量产物验一件事:**`fingerprint` 的两种声明形态,够不够
 * 表达真实语料里那几种口径。**
 *
 * 那边的判据把口径记成中文散文(`meta.fingerprintInput`)。`add-kind` 要求它变成
 * 机器可读的形式 —— 本仓的答案是「点号路径 + 只含 `:n4` 的格式后缀闭表」,
 * 表达不了的显式声明成 `external`。这个测试就是那个答案的证据。
 *
 * 语料不在(干净 clone / 别人的机器)就跳过 —— 47 GB 且永远不能公开。
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Kinds } from '../src/domain/kind.js';

/** 语料私有,只认环境变量;没设就跳过。 */
const BOOK = process.env.BOOK_MCP ?? '';
const S = `${BOOK}/sample-data/structured`;

/** 与 `examples/kedge-corpus/kinds.json` 是同一份声明 —— 发生偏离时此处会先失败。 */
const KINDS = {
  'corpus-figure': {
    prefix: 'cfig',
    position: { segments: ['套系', '册', '页', '图序'] },
    // 「bbox 四个坐标各 4 位小数、逗号分隔,再 | 接 description」
    fingerprint: { fields: ['data.bbox:n4', 'description'] },
  },
  'corpus-zone': {
    prefix: 'czn',
    position: { segments: ['套系', '册', '页', '题序', '区序'] },
    // 「四个坐标各 4 位小数逗号分隔,再 |zoneType|gradingChannel」
    fingerprint: { fields: ['data.bbox:n4', 'data.zoneType', 'data.gradingChannel'] },
  },
  'corpus-wfig': {
    prefix: 'cwfg',
    position: { segments: ['套系', '册', '页', '图序'] },
    fingerprint: { external: '切片的字节数' },
  },
} as const;

/** `<文件, 产物里的 kind, 本地声明的 kind>` */
const CASES: Array<[string, string, string]> = [
  [`${S}/小学_数学北师/数学三下/book/materials/figures.json`, 'textbook-figure', 'corpus-figure'],
  [`${S}/小学_数学北师练习/数学三上/book/resources.json`, 'answer-zone', 'corpus-zone'],
  [`${S}/小学_数学北师练习/数学三上/book/resources.json`, 'workbook-figure', 'corpus-wfig'],
];

const available = !!BOOK && CASES.every(([f]) => existsSync(f));
if (!available) console.warn('[corpus] 跳过存量语料比对:设 BOOK_MCP 指向 kedge-book-mcp 的检出目录');

const load = (file: string, kind: string) =>
  (JSON.parse(readFileSync(file, 'utf8')) as { resources: Array<{ key: string; kind: string; fingerprint: string }> }).resources.filter(
    (r) => r.kind === kind,
  );

describe('kedge-book-mcp 存量指纹', () => {
  const t = available ? it : it.skip;
  const K = new Kinds(KINDS as never);

  t('textbook-figure · 546 条逐条重算,与盘上记着的相同', () => {
    const recs = load(CASES[0][0], 'textbook-figure');
    expect(recs.length).toBeGreaterThan(100);
    expect(recs.filter((r) => K.fingerprintOf('corpus-figure', r) !== r.fingerprint).map((r) => r.key)).toEqual([]);
  });

  t('answer-zone · 249 条逐条重算,与盘上记着的相同', () => {
    const recs = load(CASES[1][0], 'answer-zone');
    expect(recs.length).toBeGreaterThan(100);
    expect(recs.filter((r) => K.fingerprintOf('corpus-zone', r) !== r.fingerprint).map((r) => r.key)).toEqual([]);
  });

  t('workbook-figure · 口径在条目之外 —— 框架**明说算不了**,不静默给一个值', () => {
    // 输入是切片 png 的字节数。判据手上有,条目里没有 —— 语料 47 GB,塞不进条目。
    // 静默算一个出来的后果是:对账每一条都判「改过」,而那看起来像材料真的变了。
    expect(K.externalFingerprint('corpus-wfig')).toBe('切片的字节数');
    const recs = load(CASES[2][0], 'workbook-figure');
    expect(recs.length).toBeGreaterThan(100);
    expect(() => K.fingerprintOf('corpus-wfig', recs[0])).toThrow(/输入不在条目里/);
    // 但那批指纹**确实存在** —— 它们由判据交,框架只负责别把它们弄丢。
    expect(recs.every((r) => !!r.fingerprint)).toBe(true);
  });
});
