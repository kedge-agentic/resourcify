/**
 * 资源描述：一种 kind 声明 fields 之后，它的每条条目都是一个可以被描述的资源。
 *
 * 字段的单元按 key 前缀归属到资源。这里检查三件事：声明不成立时整份拒绝，而不是静默丢掉字段；
 * 数量只按 key 的取值统计，不受段位名称影响；挂载范围外的单元不给出数量。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { describeResource } from '../src/domain/fields.js';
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
