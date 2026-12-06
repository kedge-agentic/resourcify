/**
 * 资源描述：一种 kind 声明 fields 之后，它的每条条目都是一个可以被描述的资源。
 *
 * 字段的单元按 key 前缀归属到资源。这里检查三件事：声明不成立时整份拒绝，而不是静默丢掉字段；
 * 数量只按 key 的取值统计，不受段位名称影响；挂载范围外的单元不给出数量。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { describeResource, listField, locatorProblem, unitContent } from '../src/domain/fields.js';
import { validateKind } from '../src/domain/validate.js';
import { planChanges } from '../src/domain/migrate.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';
import type { Entry } from '../src/domain/entry.js';

const TEXTBOOK: KindSpec = {
  prefix: 'edt',
  position: { segments: ['套系', '册'] },
  fingerprint: { fields: ['title'] },
  fields: {
    figures: { description: '书中的配图', unit: 'textbook-figure', granularity: ['图'], format: 'image/jpeg', locator: 'page-rect' },
    statements: { description: '可以引用的教材陈述', unit: 'textbook-statement', format: 'text/plain', locator: 'char-range' },
  },
};
const KINDS: Record<string, KindSpec> = {
  textbook: TEXTBOOK,
  // 段位名称故意与教材不同：归属只看 key 的取值，不看名称。
  'textbook-figure': { prefix: 'fig', position: { segments: ['系列', '分册', '页', '图序'] }, fingerprint: { fields: ['title'] } },
  'textbook-statement': { prefix: 'tst', position: { segments: ['套系', '册', '节点号', '名称'] }, fingerprint: { fields: ['title'] } },
};

const e = (id: string, kind: string, key: string): Entry => ({ id, key, kind, title: key, fingerprint: `fp-${id}` });
const BOOK = e('edt_1', 'textbook', '初中_生物人教/生物七上');
const ENTRIES: Entry[] = [
  BOOK,
  e('edt_2', 'textbook', '初中_生物人教/生物七下'),
  e('fig_1', 'textbook-figure', '初中_生物人教/生物七上/011/f1'),
  e('fig_2', 'textbook-figure', '初中_生物人教/生物七上/011/f2'),
  e('fig_3', 'textbook-figure', '初中_生物人教/生物七下/005/f1'),
  // key 以「生物七上」开头但不是它的下级：前缀必须带分隔符，否则会被误算进来。
  e('fig_4', 'textbook-figure', '初中_生物人教/生物七上册/001/f1'),
  e('tst_1', 'textbook-statement', '初中_生物人教/生物七上/U01-C01/细胞是生命活动的基本单位'),
];

describe('字段声明的检查', () => {
  it('成立的声明可以注册', () => {
    expect(() => new Kinds(KINDS)).not.toThrow();
  });

  it('单元 kind 未声明时整份拒绝', () => {
    const { 'textbook-statement': _, ...rest } = KINDS;
    expect(() => new Kinds(rest)).toThrow(/textbook-statement.*未在 kinds.json 中声明/);
  });

  it('单元的 key 段数不多于资源时整份拒绝：没有任何单元能归属到资源下', () => {
    const flat = { ...KINDS, 'textbook-figure': { prefix: 'fig', position: { segments: ['套系', '册'] } } };
    expect(() => new Kinds(flat)).toThrow(/段数必须多于/);
  });

  it('locator 不在闭表中时拒绝', () => {
    const bad = { ...KINDS, textbook: { ...TEXTBOOK, fields: { figures: { ...TEXTBOOK.fields!.figures, locator: 'pixel-box' } } } } as unknown as Record<string, KindSpec>;
    expect(() => new Kinds(bad)).toThrow(/不在闭表中/);
  });

  it('资源没有段位，或末段可选时拒绝', () => {
    expect(() => new Kinds({ ...KINDS, textbook: { ...TEXTBOOK, position: undefined } })).toThrow(/没有段位/);
    expect(() => new Kinds({ ...KINDS, textbook: { ...TEXTBOOK, position: { segments: ['套系', '册'], lastOptional: true } } })).toThrow(/末段可选/);
  });

  it('缺少 description 或 format 时拒绝', () => {
    const bad = { ...KINDS, textbook: { ...TEXTBOOK, fields: { figures: { unit: 'textbook-figure' } } } } as unknown as Record<string, KindSpec>;
    expect(() => new Kinds(bad)).toThrow(/缺少 description/);
  });

  it('字段的书写顺序不同，仍是同一份声明', () => {
    const k = new Kinds(KINDS);
    const reordered: KindSpec = { ...TEXTBOOK, fields: { statements: TEXTBOOK.fields!.statements, figures: TEXTBOOK.fields!.figures } };
    expect(() => k.register('textbook', reordered)).not.toThrow();
  });

  it('改动 fields 是安全的迁移：不触碰条目、id、key 与指纹', () => {
    const changes = planChanges(TEXTBOOK, { ...TEXTBOOK, fields: { figures: TEXTBOOK.fields!.figures } });
    expect(changes).toEqual([expect.objectContaining({ field: 'fields', tier: 'safe' })]);
  });
});

describe('资源描述', () => {
  const all = new Set(Object.keys(KINDS));

  it('按 key 前缀统计每个字段的单元数，不受段位名称影响', () => {
    const d = describeResource(BOOK, TEXTBOOK, ENTRIES, all);
    expect(d).toMatchObject({ id: 'edt_1', fields: { figures: { count: 2, format: 'image/jpeg', locator: 'page-rect' }, statements: { count: 1 } } });
  });

  it('已注销的单元不计入', () => {
    const d = describeResource(BOOK, TEXTBOOK, ENTRIES, all, { fig_1: 'retired' });
    expect(d).toMatchObject({ fields: { figures: { count: 1 } } });
  });

  it('单元 kind 不在挂载范围内时不给数量', () => {
    const d = describeResource(BOOK, TEXTBOOK, ENTRIES, new Set(['textbook', 'textbook-statement']));
    expect(d).toMatchObject({ fields: { figures: { result: 'out-of-scope' } } });
    expect('count' in (d as { fields: Record<string, object> }).fields.figures).toBe(false);
  });

  it('没有声明 fields 的 kind 返回带类型的 not-described', () => {
    expect(describeResource(ENTRIES[2], KINDS['textbook-figure'], ENTRIES, all)).toEqual({ result: 'not-described', id: 'fig_1', kind: 'textbook-figure' });
  });
});

describe('读取路径上的资源描述', () => {
  async function registry(kinds?: string[]) {
    const store = new MemoryStore(KINDS);
    const ctx = await createContext(store);
    for (const k of Object.keys(KINDS)) await store.entries(k).write(ENTRIES.filter((x) => x.kind === k));
    return openRegistry(ctx, kinds ? { kinds } : {});
  }

  it('describe(id) 给出资源描述', async () => {
    expect((await registry()).describe('edt_1')).toMatchObject({ fields: { figures: { count: 2 }, statements: { count: 1 } } });
  });

  it('范围外的资源 id 返回 out-of-scope，不存在的返回 not-found', async () => {
    expect((await registry(['textbook-figure'])).describe('edt_1')).toEqual({ result: 'out-of-scope', id: 'edt_1', kind: 'textbook' });
    expect((await registry()).describe('edt_404')).toEqual({ result: 'not-found', id: 'edt_404' });
  });
});

describe('列出字段下的单元', () => {
  const all = new Set(Object.keys(KINDS));

  it('按 key 排序，只含 id、key、标题；total 与描述中的数量一致', () => {
    const r = listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all);
    expect(r).toEqual({
      id: 'edt_1', field: 'figures', unit: 'textbook-figure', total: 2, offset: 0,
      items: [
        { id: 'fig_1', key: '初中_生物人教/生物七上/011/f1', title: '初中_生物人教/生物七上/011/f1' },
        { id: 'fig_2', key: '初中_生物人教/生物七上/011/f2', title: '初中_生物人教/生物七上/011/f2' },
      ],
    });
  });

  it('分页', () => {
    expect(listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all, {}, { offset: 1, limit: 1 })).toMatchObject({ total: 2, offset: 1, items: [{ id: 'fig_2' }] });
  });

  it('分页参数不合法时报错，不换成默认值', () => {
    expect(() => listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all, {}, { limit: 0 })).toThrow(/limit/);
    expect(() => listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all, {}, { offset: -1 })).toThrow(/offset/);
    expect(() => listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all, {}, { limit: Number.NaN })).toThrow(/limit/);
  });

  it('已注销的单元不列出', () => {
    expect(listField(BOOK, TEXTBOOK, 'figures', ENTRIES, all, { fig_1: 'retired' })).toMatchObject({ total: 1, items: [{ id: 'fig_2' }] });
  });

  it('字段名不在声明中时返回 no-such-field，附上已声明的字段', () => {
    expect(listField(BOOK, TEXTBOOK, 'pages', ENTRIES, all)).toEqual({ result: 'no-such-field', id: 'edt_1', field: 'pages', fields: ['figures', 'statements'] });
    // 原型链上的名字不是字段。
    expect(listField(BOOK, TEXTBOOK, 'toString', ENTRIES, all)).toMatchObject({ result: 'no-such-field' });
  });

  it('单元 kind 不在挂载范围内时返回 out-of-scope', () => {
    expect(listField(BOOK, TEXTBOOK, 'figures', ENTRIES, new Set(['textbook']))).toEqual({ result: 'out-of-scope', id: 'edt_1', field: 'figures', kind: 'textbook-figure' });
  });

  it('没有声明 fields 的 kind 返回 not-described', () => {
    expect(listField(ENTRIES[2], KINDS['textbook-figure'], 'x', ENTRIES, all)).toEqual({ result: 'not-described', id: 'fig_1', kind: 'textbook-figure' });
  });
});

describe('读取路径上的字段列表', () => {
  it('list(id, field) 与 describe 走同一个范围判断', async () => {
    const store = new MemoryStore(KINDS);
    const ctx = await createContext(store);
    for (const k of Object.keys(KINDS)) await store.entries(k).write(ENTRIES.filter((x) => x.kind === k));
    const reg = await openRegistry(ctx, { kinds: ['textbook', 'textbook-statement'] });
    expect(reg.list('edt_1', 'statements')).toMatchObject({ total: 1, items: [{ id: 'tst_1' }] });
    expect(reg.list('edt_1', 'figures')).toMatchObject({ result: 'out-of-scope', kind: 'textbook-figure' });
    expect(reg.list('fig_1', 'figures')).toEqual({ result: 'out-of-scope', id: 'fig_1', kind: 'textbook-figure' });
    expect(() => reg.list('edt_404', 'figures', { limit: 9999 })).toThrow(/limit/);
  });
});

describe('定位值的形状', () => {
  it('每种方案的合法与不合法形状', () => {
    expect(locatorProblem('page-rect', { page: 11, rect: [0, 0, 0.25, 0.485] })).toBeUndefined();
    expect(locatorProblem('page-rect', { page: 0, rect: [0, 0, 0.25, 0.485] })).toMatch(/page/);
    expect(locatorProblem('page-rect', { page: 11, rect: [0, 0, 250, 485] })).toMatch(/0 到 1/);
    expect(locatorProblem('page-rect', { page: 11, rect: [0.5, 0, 0.25, 0.4] })).toMatch(/x0 < x1/);
    // 一条陈述占两行：几个矩形写 rects。
    expect(locatorProblem('page-rect', { page: 36, rects: [[0.2818, 0.4095, 0.8923, 0.4279], [0.1644, 0.438, 0.7747, 0.4563]] })).toBeUndefined();
    expect(locatorProblem('page-rect', { page: 36, rects: [] })).toMatch(/非空/);
    expect(locatorProblem('page-rect', { page: 36, rects: [[0, 0, 1, 1], [0, 0, 2, 1]] })).toMatch(/0 到 1/);
    expect(locatorProblem('page-rect', { page: 36, rect: [0, 0, 1, 1], rects: [[0, 0, 1, 1]] })).toMatch(/只给出一个/);
    expect(locatorProblem('page-rect', { page: 36 })).toMatch(/只给出一个/);
    // 文字单元：页码加原文，原文取自 content；重复文字附带前后几个字。
    expect(locatorProblem('page-quote', { page: 36 })).toBeUndefined();
    expect(locatorProblem('page-quote', { page: 36, prefix: '主要观点是：', suffix: '能够产生新细胞' })).toBeUndefined();
    expect(locatorProblem('page-quote', { page: 36, exact: '细胞学说……' })).toMatch(/content/);
    expect(locatorProblem('page-quote', { page: 36, prefix: '' })).toMatch(/prefix/);
    expect(locatorProblem('page-quote', { page: 0 })).toMatch(/page/);
    expect(locatorProblem('char-range', { start: 3, end: 10 })).toBeUndefined();
    expect(locatorProblem('char-range', { start: 10, end: 10 })).toMatch(/小于/);
    expect(locatorProblem('char-range', { start: 1.5, end: 10 })).toMatch(/整数/);
    expect(locatorProblem('time-range', { start: 1.5, end: 9.25 })).toBeUndefined();
    expect(locatorProblem('time-range', { start: -1, end: 2 })).toMatch(/秒/);
    expect(locatorProblem('table-cell', { row: 0, col: 3, sheet: '附表1' })).toBeUndefined();
    expect(locatorProblem('table-cell', { row: 0, col: 3, sheet: '' })).toMatch(/sheet/);
    expect(locatorProblem('char-range', '3-10')).toMatch(/对象/);
  });

  it('page-quote 必须声明 content：原文从那里取', () => {
    const quote = (content?: string) => ({ ...KINDS, textbook: { ...TEXTBOOK, fields: { statements: { ...TEXTBOOK.fields!.statements, locator: 'page-quote', ...(content ? { content } : {}) } } } }) as Record<string, KindSpec>;
    expect(() => new Kinds(quote())).toThrow(/必须声明 content/);
    expect(() => new Kinds(quote('data.text'))).not.toThrow();
  });

  it('同一种单元在两个字段里声明了不同的方案时整份拒绝', () => {
    const twice = { ...KINDS, textbook: { ...TEXTBOOK, fields: { ...TEXTBOOK.fields, crops: { description: '裁剪', unit: 'textbook-figure', format: 'image/png', locator: 'char-range' } } } } as Record<string, KindSpec>;
    expect(() => new Kinds(twice)).toThrow(/只能有一种 locator/);
  });

  it('V08：形状错误报 error，缺失报 warn，没有声明方案的单元不检查', () => {
    const kinds = new Kinds(KINDS);
    const fig = (id: string, locator?: unknown): Entry => ({ ...e(id, 'textbook-figure', `a/b/1/${id}`), sources: [{ sourceId: 'src_1', ...(locator === undefined ? {} : { locator }) }] });
    const v08 = (kind: string, xs: Entry[]) => validateKind(kinds, kind, xs, new Set(['src_1'])).filter((f) => f.check === 'V08').map((f) => [f.id, f.severity]);
    expect(v08('textbook-figure', [fig('fig_1', { page: 1, rect: [0, 0, 1, 1] }), fig('fig_2', { page: 1, rect: [0, 0, 2, 1] }), fig('fig_3')])).toEqual([
      ['fig_2', 'error'],
      ['fig_3', 'warn'],
    ]);
    expect(v08('textbook', [{ ...BOOK, sources: [{ sourceId: 'src_1' }] }])).toEqual([]);
  });
});

describe('容器关系由 fields 推出', () => {
  it('声明了以 B 为单元的字段，A 就是 B 的容器；段位名称不同也成立', () => {
    expect(new Kinds(KINDS).containerKinds('textbook-figure')).toEqual(['textbook-figure', 'textbook']);
  });

  it('段位名称是前缀但没有声明字段时，不是容器', () => {
    const k = new Kinds({ stage: { prefix: 'stg', position: { segments: ['流程', '阶段'] } }, step: { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } } });
    expect(k.containerKinds('step')).toEqual(['step']);
  });

  it('可以传递：A 包含 B，B 包含 C，A 也是 C 的容器', () => {
    const f = (unit: string) => ({ x: { description: 'x', unit, format: 'text/plain' } });
    const k = new Kinds({
      a: { prefix: 'aa', position: { segments: ['1'] }, fields: f('b') },
      b: { prefix: 'bb', position: { segments: ['1', '2'] }, fields: f('c') },
      c: { prefix: 'cc', position: { segments: ['1', '2', '3'] } },
    });
    expect(k.containerKinds('c')).toEqual(['c', 'b', 'a']);
  });
});

describe('内容位置 content', () => {
  const WITH = { ...KINDS, textbook: { ...TEXTBOOK, fields: { ...TEXTBOOK.fields, figures: { ...TEXTBOOK.fields!.figures, content: 'data.ref' } } } } as Record<string, KindSpec>;

  it('写进描述，告诉 Agent 去哪里取', () => {
    expect(describeResource(BOOK, WITH.textbook, ENTRIES, new Set(Object.keys(KINDS)))).toMatchObject({ fields: { figures: { content: 'data.ref' } } });
  });

  it('不是点号路径时拒绝；同一种单元两处声明不同位置时拒绝', () => {
    const bad = (content: unknown) => ({ ...WITH, textbook: { ...WITH.textbook, fields: { figures: { ...WITH.textbook.fields!.figures, content } } } }) as unknown as Record<string, KindSpec>;
    expect(() => new Kinds(bad('data..file'))).toThrow(/点号路径/);
    expect(() => new Kinds(bad(''))).toThrow(/点号路径/);
    const twice = { ...WITH, textbook: { ...WITH.textbook, fields: { ...WITH.textbook.fields, crops: { description: 'c', unit: 'textbook-figure', format: 'image/png', content: 'data.crop' } } } } as Record<string, KindSpec>;
    expect(() => new Kinds(twice)).toThrow(/只能有一种 content/);
  });

  it('V09：单元在声明的位置上没有值时报错', () => {
    const kinds = new Kinds(WITH);
    const fig = (id: string, data?: unknown): Entry => ({ ...e(id, 'textbook-figure', `a/b/1/${id}`), data, sources: [{ sourceId: 'src_1' }] });
    const v09 = validateKind(kinds, 'textbook-figure', [fig('fig_1', { ref: 'fig/1.jpg' }), fig('fig_2', { ref: '' }), fig('fig_3')], new Set(['src_1']))
      .filter((f) => f.check === 'V09').map((f) => [f.id, f.severity]);
    expect(v09).toEqual([['fig_2', 'error'], ['fig_3', 'error']]);
  });
});

describe('单元内容：正文还是站内引用', () => {
  const specs = (format: string, content = 'data.body') =>
    ({ ...KINDS, textbook: { ...TEXTBOOK, fields: { statements: { ...TEXTBOOK.fields!.statements, format, content } } } }) as Record<string, KindSpec>;
  const stmt: Entry = { ...ENTRIES[6], data: { body: '细胞是生命活动的基本单位。' } };

  it('全部字段格式为 text/* 且取到字符串时是正文', () => {
    expect(unitContent(stmt, specs('text/plain'))).toEqual({ path: 'data.body', value: '细胞是生命活动的基本单位。', isText: true });
  });

  it('格式不是文本时原样交给调用方，不当作正文', () => {
    expect(unitContent(stmt, specs('image/jpeg'))).toMatchObject({ isText: false });
  });

  it('没有声明 content 时返回 undefined', () => {
    expect(unitContent(stmt, KINDS)).toBeUndefined();
  });
});
