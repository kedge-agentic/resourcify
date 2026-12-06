/**
 * 表现形式 forms：同一个单元可以有几种形式，例如图像文件与模型写的文字说明。
 *
 * 检查四件事：声明本身是否成立；描述把全部形式告诉 Agent；验收按每种形式检查取值（V09），
 * 派生标记与逐项来源、指纹口径是否一致（V10）；取用时主要内容是第一种非派生的形式。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { describeResource, unitContent, unitForms } from '../src/domain/fields.js';
import { validateKind } from '../src/domain/validate.js';
import type { Entry } from '../src/domain/entry.js';
import type { FormSpec } from '../src/domain/fields.js';

const IMAGE: FormSpec = { format: 'image/jpeg', content: 'data.ref' };
const CAPTION: FormSpec = { format: 'text/plain', content: 'description', derived: true };

const kinds = (figureForms: unknown, statementForms: unknown = [{ format: 'text/plain', content: 'data.text' }], extra: Partial<KindSpec> = {}) =>
  ({
    textbook: {
      prefix: 'edt',
      position: { segments: ['套系', '册'] },
      fields: {
        figures: { description: '配图', unit: 'figure', forms: figureForms, locator: 'page-rect' },
        statements: { description: '陈述', unit: 'statement', forms: statementForms, locator: 'page-quote' },
      },
    },
    figure: { prefix: 'fig', position: { segments: ['套系', '册', '页', '图'] }, fingerprint: { fields: ['data.ref'] }, ...extra },
    statement: { prefix: 'tst', position: { segments: ['套系', '册', '节', '序'] }, fingerprint: { fields: ['data.text'] } },
  }) as unknown as Record<string, KindSpec>;

const fig = (id: string, data: Record<string, unknown>, description?: string, provenance?: Entry['provenance']): Entry => ({
  id, key: `生物/七上/035/${id}`, kind: 'figure', title: id, fingerprint: 'x', data,
  ...(description === undefined ? {} : { description }),
  ...(provenance ? { provenance } : {}),
  sources: [{ sourceId: 'src_1', locator: { page: 35, rect: [0.33, 0.05, 0.835, 0.295] } }],
});

describe('forms 的声明', () => {
  it('图像与派生的文字说明可以同时声明', () => {
    expect(() => new Kinds(kinds([IMAGE, CAPTION]))).not.toThrow();
  });

  it('旧写法 format、content 整份拒绝，并说明怎么改', () => {
    const old = kinds([IMAGE]);
    (old.textbook.fields!.figures as unknown as Record<string, unknown>).format = 'image/jpeg';
    expect(() => new Kinds(old)).toThrow(/已改为 forms/);
  });

  it('没有任何形式时拒绝', () => {
    expect(() => new Kinds(kinds([]))).toThrow(/缺少 forms/);
  });

  it('有几种形式时每一种都要写 content，且位置不能重复', () => {
    expect(() => new Kinds(kinds([{ format: 'image/jpeg' }, CAPTION]))).toThrow(/缺少 content/);
    expect(() => new Kinds(kinds([IMAGE, { ...CAPTION, content: 'data.ref' }]))).toThrow(/与另一种形式相同/);
  });

  it('只有一种形式时可以不写 content', () => {
    expect(() => new Kinds(kinds([{ format: 'image/jpeg' }]))).not.toThrow();
  });

  it('derived 只能是布尔值', () => {
    expect(() => new Kinds(kinds([IMAGE, { ...CAPTION, derived: 'yes' }]))).toThrow(/derived/);
  });

  it('page-quote 需要一种声明了位置的文字形式：原文从那里取', () => {
    expect(() => new Kinds(kinds([IMAGE], [{ format: 'text/plain' }]))).toThrow(/page-quote/);
    expect(() => new Kinds(kinds([IMAGE], [{ format: 'image/png', content: 'data.crop' }]))).toThrow(/page-quote/);
    expect(() => new Kinds(kinds([IMAGE], [{ format: 'text/markdown', content: 'data.text' }]))).not.toThrow();
  });

  it('同一种单元在两个字段里声明了不同的形式时整份拒绝', () => {
    const k = kinds([IMAGE, CAPTION]);
    k.textbook.fields!.crops = { description: '裁剪', unit: 'figure', forms: [IMAGE], locator: 'page-rect' };
    expect(() => new Kinds(k)).toThrow(/只能有一种 forms/);
  });
});

describe('描述与取用', () => {
  const K = kinds([IMAGE, CAPTION]);
  const book: Entry = { id: 'edt_1', key: '生物/七上', kind: 'textbook', title: '生物七上', fingerprint: 'b' };
  const f1 = fig('fig_1', { ref: 'figures/035-f1.jpg' }, '结构模式图。');

  it('描述列出全部形式，派生的带 derived', () => {
    expect(describeResource(book, K.textbook, [book, f1], new Set(Object.keys(K)))).toMatchObject({
      fields: { figures: { count: 1, forms: [IMAGE, CAPTION] } },
    });
  });

  it('unitForms 按声明顺序给出每种形式的取值', () => {
    expect(unitForms(f1, K)).toEqual([
      { format: 'image/jpeg', path: 'data.ref', value: 'figures/035-f1.jpg', derived: false },
      { format: 'text/plain', path: 'description', value: '结构模式图。', derived: true },
    ]);
  });

  it('主要内容是第一种非派生的形式；图像不是正文', () => {
    expect(unitContent(f1, K)).toMatchObject({ path: 'data.ref', isText: false });
    const captionFirst = kinds([CAPTION, IMAGE]);
    expect(unitContent(f1, captionFirst)).toMatchObject({ path: 'data.ref' });
  });

  it('文字形式取到字符串时是正文', () => {
    const s: Entry = { id: 'tst_1', key: '生物/七上/S03/05', kind: 'statement', title: '细胞学说', fingerprint: 's', data: { text: '细胞学说的主要观点是……' } };
    expect(unitContent(s, K)).toMatchObject({ path: 'data.text', value: '细胞学说的主要观点是……', isText: true });
  });

  it('只有一种形式且没写 content 时没有可取的内容', () => {
    expect(unitContent(f1, kinds([{ format: 'image/jpeg' }]))).toBeUndefined();
  });
});

describe('验收', () => {
  const run = (k: Record<string, KindSpec>, xs: Entry[], check: string) =>
    validateKind(new Kinds(k), 'figure', xs, new Set(['src_1'])).filter((f) => f.check === check).map((f) => [f.id ?? '-', f.severity, f.message]);

  it('V09：原件上的形式缺值报 error，派生的形式缺值报 warn', () => {
    const out = run(kinds([IMAGE, CAPTION]), [fig('fig_1', { ref: 'a.jpg' }, '说明'), fig('fig_2', { ref: '' }, '说明'), fig('fig_3', { ref: 'c.jpg' })], 'V09');
    expect(out.map(([id, sev]) => [id, sev])).toEqual([['fig_2', 'error'], ['fig_3', 'warn']]);
  });

  it('V10：派生标记与逐项来源不一致时警告', () => {
    const out = run(kinds([IMAGE, CAPTION]), [
      fig('fig_1', { ref: 'a.jpg' }, '说明', { description: 'model:per-item' }),
      fig('fig_2', { ref: 'b.jpg' }, '说明', { description: 'printed' }),
      fig('fig_3', { ref: 'c.jpg' }, '说明', { 'data.ref': 'derived' }),
    ], 'V10');
    expect(out.map(([id, sev]) => [id, sev])).toEqual([['fig_2', 'warn'], ['fig_3', 'warn']]);
  });

  it('V10：指纹的输入包含派生的形式时警告', () => {
    const out = run(kinds([IMAGE, CAPTION], undefined, { fingerprint: { fields: ['data.ref', 'description'] } }), [], 'V10');
    expect(out).toEqual([['-', 'warn', expect.stringMatching(/description/)]]);
  });
});
