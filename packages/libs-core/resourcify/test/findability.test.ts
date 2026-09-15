/**
 * 入口层与可达性(§11)。
 *
 * 这一层的失效方式与别处都不同:**错了不会有任何检查报警。** 所以这组测试就是那个「唯一能发现它的东西」。
 */
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { EMPTY_LAYER, clusterMisses, evaluate, find, type Coverage, type EntryLayer, type Miss } from '../src/domain/findability.js';

const e = (id: string, key: string, title: string): Entry => ({ id, key, kind: 'fnd-step', title, fingerprint: 'f' });

const ALL = [
  e('fnd_1', '逆向交易/差错处理/1', '逆向交易差错处理·受理'),
  e('fnd_2', '逆向交易/差错处理/2', '逆向交易差错处理·审批'),
  e('fnd_3', '正向交易/下单/1', '下单校验'),
];
const EMPTY = EMPTY_LAYER;
const NO_COVERAGE: Coverage = { scenarios: [] };

describe('find · 四条路,按代价排', () => {
  it('词不对齐:任务的词 grep 不中材料的词', () => {
    expect(find('钱退不回来', EMPTY, ALL, NO_COVERAGE).candidates).toHaveLength(0);
  });

  it('别名把任务的词翻成材料的词', () => {
    const layer: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '差错处理', evidence: 'm1', provenance: 'human' }] };
    const r = find('客户说钱退不回来', layer, ALL, NO_COVERAGE);
    expect(r.via).toBe('alias');
    expect(r.candidates.map((c) => c.id)).toEqual(['fnd_1', 'fnd_2']);
  });

  it('场景入口优先于别名 —— 它是 human 来源且直接给 id', () => {
    const layer: EntryLayer = {
      aliases: [{ from: '退款', to: '正向交易', evidence: 'm1', provenance: 'model:per-item' }],
      axes: [],
      entrypoints: [{ scenario: '退款', ids: ['fnd_1'], provenance: 'human' }],
    };
    expect(find('退款', layer, ALL, NO_COVERAGE).via).toBe('entrypoint');
  });

  it('轴是正交于 key 的第二条路', () => {
    const layer: EntryLayer = { ...EMPTY, axes: [{ name: '业务线', values: { 跨境: ['fnd_2'] }, provenance: 'derived' }] };
    const r = find('跨境的那一步', layer, ALL, NO_COVERAGE);
    expect(r.via).toBe('axis');
    expect(r.candidates.map((c) => c.id)).toEqual(['fnd_2']);
  });

  it('指向不存在的 id 时不返回幽灵 —— 入口层只指向已存在的 id', () => {
    const layer: EntryLayer = { ...EMPTY, entrypoints: [{ scenario: '退款', ids: ['fnd_GONE'], provenance: 'human' }] };
    const r = find('退款', layer, ALL, NO_COVERAGE);
    expect(r.candidates).toHaveLength(0);
    expect(r.empty?.result).toBe('not-found');
  });
});

describe('S5 · 空答案要有形态', () => {
  const coverage: Coverage = { scenarios: [{ scenario: '处理跨境退款', covered: true }, { scenario: '月结规则', covered: false }] };

  it('声明为不覆盖 → not-covered', () => {
    expect(find('月结规则', EMPTY, ALL, coverage).empty).toEqual({ result: 'not-covered', because: '覆盖声明:「月结规则」本轮不覆盖' });
  });

  it('声明为覆盖但没找到 → not-found', () => {
    expect(find('处理跨境退款', EMPTY, ALL, coverage).empty?.result).toBe('not-found');
  });

  it('**声明缺失时一律 not-found,不许猜成 not-covered**', () => {
    expect(find('完全没声明过的东西', EMPTY, ALL, coverage).empty?.result).toBe('not-found');
  });

  it('永远不返回裸空:命中为空时一定带 empty', () => {
    const r = find('查无此物', EMPTY, ALL, NO_COVERAGE);
    expect(r.candidates).toHaveLength(0);
    expect(r.empty).toBeDefined();
  });
});

describe('evaluate · 三个数', () => {
  const coverage: Coverage = { scenarios: [{ scenario: '钱退不回来', covered: true, expectedIds: ['fnd_1'] }, { scenario: '月结规则', covered: false }] };

  it('入口层为空时:覆盖的那条未命中,不覆盖的那条判对', () => {
    const r = evaluate(coverage, EMPTY, ALL);
    expect(r.covered).toEqual({ total: 1, hit: 0 });
    expect(r.notCovered).toEqual({ total: 1, correct: 1 });
    expect(r.meanSteps).toBeNull();
  });

  it('加一条正确的别名之后命中,到达步数 1', () => {
    const layer: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '差错处理', evidence: 'm1', provenance: 'human' }] };
    const r = evaluate(coverage, layer, ALL);
    expect(r.covered).toEqual({ total: 1, hit: 1 });
    expect(r.meanSteps).toBe(1);
    expect(r.firstStepNarrowing).toBeCloseTo(2 / 3);
  });

  it('**一条错的别名不会让任何东西报错,只会让人到不了** —— 这就是它要被量的理由', () => {
    const wrong: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '下单', evidence: 'm1', provenance: 'model:per-item' }] };
    const r = evaluate(coverage, wrong, ALL);
    expect(r.rows[0].candidates).toBe(1); // 找得到东西(fnd_3),但**不是对的那条**
    expect(r.covered.hit).toBe(0);
  });

  it('宽的声明不许盖掉窄的 —— 否则结果跟声明的书写顺序有关', () => {
    const both: Coverage = { scenarios: [{ scenario: '月结', covered: false }, { scenario: '月结规则怎么查', covered: true, expectedIds: ['fnd_1'] }] };
    expect(find('月结规则怎么查', EMPTY, ALL, both).empty?.result).toBe('not-found');
    expect(find('月结对账', EMPTY, ALL, both).empty?.result).toBe('not-covered');
  });

  it('使用者的原话不是声明的原文时,才可能被误判成不覆盖', () => {
    const c: Coverage = { scenarios: [{ scenario: '月结', covered: false }] };
    expect(find('月结规则怎么查', EMPTY, ALL, c).empty?.result).toBe('not-covered');
  });
});

describe('clusterMisses', () => {
  const m = (purpose: string, at: string): Miss => ({ purpose, path: ['entry find'], result: 'not-found', at });

  it('**出现一次的先不处理** —— 单次未命中里有相当比例是提问方式的偶然', () => {
    const c = clusterMisses([m('钱退不回来', '2026-09-01'), m('退款卡住了', '2026-09-02'), m('钱退不回来', '2026-09-03')]);
    expect(c[0]).toMatchObject({ purpose: '钱退不回来', count: 2, hold: false });
    expect(c[1]).toMatchObject({ purpose: '退款卡住了', count: 1, hold: true });
  });
});
