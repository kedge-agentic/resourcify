/**
 * 使用 kedge-book-mcp 的存量产物验证一件事：`fingerprint` 的两种声明形态是否足以表达
 * 真实语料中的几种口径。
 *
 * 对方的判定规则把口径记录为中文散文（`meta.fingerprintInput`）。`add-kind` 要求它成为
 * 机器可读的形式。本仓库的答案是「点号路径加只含 `:n4` 的格式后缀闭表」，
 * 无法表达的口径显式声明为 `external`。本测试是该答案的证据。
 *
 * 语料不存在时（干净的检出，或其他人的机器）跳过：语料有 47 GB，且不能公开。
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Kinds } from '../src/domain/kind.js';

/** 语料是私有的，只通过环境变量定位；未设置时跳过。 */
const BOOK = process.env.BOOK_MCP ?? '';
const S = `${BOOK}/sample-data/structured`;

/** 与 `examples/kedge-corpus/kinds.json` 是同一份声明。两者发生偏离时此处会先失败。 */
const KINDS = {
  'corpus-figure': {
    prefix: 'cfig',
    position: { segments: ['套系', '册', '页', '图序'] },
    // 口径：bbox 四个坐标各取 4 位小数，逗号分隔，再以 | 连接 description
    fingerprint: { fields: ['data.bbox:n4', 'description'] },
  },
  'corpus-zone': {
    prefix: 'czn',
    position: { segments: ['套系', '册', '页', '题序', '区序'] },
    // 口径：四个坐标各取 4 位小数，逗号分隔，再以 | 连接 zoneType 与 gradingChannel
    fingerprint: { fields: ['data.bbox:n4', 'data.zoneType', 'data.gradingChannel'] },
  },
  'corpus-wfig': {
    prefix: 'cwfg',
    position: { segments: ['套系', '册', '页', '图序'] },
    fingerprint: { external: '切片的字节数' },
  },
} as const;

/** `<文件、产物中的 kind、本地声明的 kind>` */
const CASES: Array<[string, string, string]> = [
  [`${S}/小学_数学北师/数学三下/book/materials/figures.json`, 'textbook-figure', 'corpus-figure'],
  [`${S}/小学_数学北师练习/数学三上/book/resources.json`, 'answer-zone', 'corpus-zone'],
  [`${S}/小学_数学北师练习/数学三上/book/resources.json`, 'workbook-figure', 'corpus-wfig'],
];

const available = !!BOOK && CASES.every(([f]) => existsSync(f));
if (!available) console.warn('[corpus] 跳过存量语料比对：请设置 BOOK_MCP 指向 kedge-book-mcp 的检出目录');

const load = (file: string, kind: string) =>
  (JSON.parse(readFileSync(file, 'utf8')) as { resources: Array<{ key: string; kind: string; fingerprint: string }> }).resources.filter(
    (r) => r.kind === kind,
  );

describe('kedge-book-mcp 存量指纹', () => {
  const t = available ? it : it.skip;
  const K = new Kinds(KINDS as never);

  t('textbook-figure · 546 条逐条重算，与存储的指纹相同', () => {
    const recs = load(CASES[0][0], 'textbook-figure');
    expect(recs.length).toBeGreaterThan(100);
    expect(recs.filter((r) => K.fingerprintOf('corpus-figure', r) !== r.fingerprint).map((r) => r.key)).toEqual([]);
  });

  t('answer-zone · 249 条逐条重算，与存储的指纹相同', () => {
    const recs = load(CASES[1][0], 'answer-zone');
    expect(recs.length).toBeGreaterThan(100);
    expect(recs.filter((r) => K.fingerprintOf('corpus-zone', r) !== r.fingerprint).map((r) => r.key)).toEqual([]);
  });

  t('workbook-figure · 口径在条目之外：框架明确说明无法计算，不静默给出一个值', () => {
    // 输入是切片 png 的字节数。判定规则持有它，条目中没有：语料有 47 GB，无法放入条目。
    // 静默计算出一个值的后果是：对账把每一条都判定为已修订，而这看起来像材料确实发生了变化。
    expect(K.externalFingerprint('corpus-wfig')).toBe('切片的字节数');
    const recs = load(CASES[2][0], 'workbook-figure');
    expect(recs.length).toBeGreaterThan(100);
    expect(() => K.fingerprintOf('corpus-wfig', recs[0])).toThrow(/输入不在条目内/);
    // 那批指纹确实存在：它们由判定规则提交，框架只负责保存它们。
    expect(recs.every((r) => !!r.fingerprint)).toBe(true);
  });
});
