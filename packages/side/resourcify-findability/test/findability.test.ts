/**
 * 入口层与可达性（§11）。
 *
 * 这一层的失效方式与其他部分不同：出错时没有任何检查会报警。因此这组测试是唯一能够发现问题的手段。
 */
import { describe, expect, it } from 'vitest';
import type { Entry } from '@kedge-agentic/resourcify';
import { EMPTY_LAYER, clusterMisses, evaluate, find, type Coverage, type EntryLayer, type Miss } from '../src/model.js';

const e = (id: string, key: string, title: string): Entry => ({ id, key, kind: 'fnd-step', title, fingerprint: 'f' });

const ALL = [
  e('fnd_1', '逆向交易/差错处理/1', '逆向交易差错处理·受理'),
  e('fnd_2', '逆向交易/差错处理/2', '逆向交易差错处理·审批'),
  e('fnd_3', '正向交易/下单/1', '下单校验'),
];
const EMPTY = EMPTY_LAYER;
const NO_COVERAGE: Coverage = { scenarios: [] };

describe('find · 四条路径按代价排序', () => {
  it('用词不一致：任务的用词无法通过 grep 命中材料的用词', () => {
    expect(find('钱退不回来', EMPTY, ALL, NO_COVERAGE).candidates).toHaveLength(0);
  });

  it('别名把任务的用词转换为材料的用词', () => {
    const layer: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '差错处理', evidence: 'm1', provenance: 'human' }] };
    const r = find('客户说钱退不回来', layer, ALL, NO_COVERAGE);
    expect(r.via).toBe('alias');
    expect(r.candidates.map((c) => c.id)).toEqual(['fnd_1', 'fnd_2']);
  });

  it('场景入口优先于别名：它是 human 来源，且直接给出 id', () => {
    const layer: EntryLayer = {
      aliases: [{ from: '退款', to: '正向交易', evidence: 'm1', provenance: 'model:per-item' }],
      axes: [],
      entrypoints: [{ scenario: '退款', ids: ['fnd_1'], provenance: 'human' }],
    };
    expect(find('退款', layer, ALL, NO_COVERAGE).via).toBe('entrypoint');
  });

  it('轴是正交于 key 的第二条路径', () => {
    const layer: EntryLayer = { ...EMPTY, axes: [{ name: '业务线', values: { 跨境: ['fnd_2'] }, provenance: 'derived' }] };
    const r = find('跨境的那一步', layer, ALL, NO_COVERAGE);
    expect(r.via).toBe('axis');
    expect(r.candidates.map((c) => c.id)).toEqual(['fnd_2']);
  });

  it('指向不存在的 id 时不返回不存在的条目：入口层只指向已存在的 id', () => {
    const layer: EntryLayer = { ...EMPTY, entrypoints: [{ scenario: '退款', ids: ['fnd_GONE'], provenance: 'human' }] };
    const r = find('退款', layer, ALL, NO_COVERAGE);
    expect(r.candidates).toHaveLength(0);
    expect(r.empty?.result).toBe('not-found');
  });
});

describe('S5 · 空结果必须带有类型', () => {
  const coverage: Coverage = { scenarios: [{ scenario: '处理跨境退款', covered: true }, { scenario: '月结规则', covered: false }] };

  it('声明为不覆盖时返回 not-covered', () => {
    expect(find('月结规则', EMPTY, ALL, coverage).empty).toEqual({ result: 'not-covered', because: '覆盖声明：「月结规则」不在本轮覆盖范围内' });
  });

  it('声明为覆盖但未找到时返回 not-found', () => {
    expect(find('处理跨境退款', EMPTY, ALL, coverage).empty?.result).toBe('not-found');
  });

  it('声明缺失时一律返回 not-found，不得推测为 not-covered', () => {
    expect(find('完全没声明过的东西', EMPTY, ALL, coverage).empty?.result).toBe('not-found');
  });

  it('永远不返回无类型的空结果：候选为空时一定带有 empty', () => {
    const r = find('查无此物', EMPTY, ALL, NO_COVERAGE);
    expect(r.candidates).toHaveLength(0);
    expect(r.empty).toBeDefined();
  });
});

describe('evaluate · 三项指标', () => {
  const coverage: Coverage = { scenarios: [{ scenario: '钱退不回来', covered: true, expectedIds: ['fnd_1'] }, { scenario: '月结规则', covered: false }] };

  it('入口层为空时：覆盖的场景未命中，不覆盖的场景判定正确', () => {
    const r = evaluate(coverage, EMPTY, ALL);
    expect(r.covered).toEqual({ total: 1, hit: 0 });
    expect(r.notCovered).toEqual({ total: 1, correct: 1 });
    expect(r.meanSteps).toBeNull();
  });

  it('加入一条正确的别名后命中，到达步数为 1', () => {
    const layer: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '差错处理', evidence: 'm1', provenance: 'human' }] };
    const r = evaluate(coverage, layer, ALL);
    expect(r.covered).toEqual({ total: 1, hit: 1 });
    expect(r.meanSteps).toBe(1);
    expect(r.firstStepNarrowing).toBeCloseTo(2 / 3);
  });

  it('一条错误的别名不会使任何检查报错，只会使使用者无法到达正确的条目，这正是需要度量它的理由', () => {
    const wrong: EntryLayer = { ...EMPTY, aliases: [{ from: '钱退不回来', to: '下单', evidence: 'm1', provenance: 'model:per-item' }] };
    const r = evaluate(coverage, wrong, ALL);
    expect(r.rows[0].candidates).toBe(1); // 能够找到条目（fnd_3），但不是正确的那一条
    expect(r.covered.hit).toBe(0);
  });

  it('宽泛的声明不得覆盖具体的声明，否则结果依赖声明的书写顺序', () => {
    const both: Coverage = { scenarios: [{ scenario: '月结', covered: false }, { scenario: '月结规则怎么查', covered: true, expectedIds: ['fnd_1'] }] };
    expect(find('月结规则怎么查', EMPTY, ALL, both).empty?.result).toBe('not-found');
    expect(find('月结对账', EMPTY, ALL, both).empty?.result).toBe('not-covered');
  });

  it('只有使用者的原话不是声明的原文时，才可能被误判为不覆盖', () => {
    const c: Coverage = { scenarios: [{ scenario: '月结', covered: false }] };
    expect(find('月结规则怎么查', EMPTY, ALL, c).empty?.result).toBe('not-covered');
  });
});

describe('clusterMisses', () => {
  const m = (purpose: string, at: string): Miss => ({ purpose, path: ['entry find'], result: 'not-found', at });

  it('只出现一次的暂不处理：单次未命中中有相当比例来自提问方式的偶然性', () => {
    const c = clusterMisses([m('钱退不回来', '2026-09-01'), m('退款卡住了', '2026-09-02'), m('钱退不回来', '2026-09-03')]);
    expect(c[0]).toMatchObject({ purpose: '钱退不回来', count: 2, hold: false });
    expect(c[1]).toMatchObject({ purpose: '退款卡住了', count: 1, hold: true });
  });
});

describe('缺陷 13 · find 不经由正文扫描返回已注销条目', () => {
  it('直接匹配跳过已注销条目', () => {
    const all = [{ id: 'sop_1', key: '退款/受理/1', kind: 'step', title: '核对订单', fingerprint: 'f' }, { id: 'sop_2', key: '退款/受理/2', kind: 'step', title: '核对订单（旧）', fingerprint: 'f' }];
    const r = find('核对订单', EMPTY_LAYER, all, { scenarios: [] }, { sop_2: 'retired' });
    expect(r.candidates.map((x) => x.id)).toEqual(['sop_1']);
  });
});
