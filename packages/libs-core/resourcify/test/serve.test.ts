/**
 * serve 的五条规则（§6.2）。它们是协议的一部分，不是某个实现的细节：
 * 一个不实现它们的 serve 层，数据可以全部正确，消费方仍然会取得过期的答案。
 */
import { describe, expect, it } from 'vitest';
import { indexEntries, type Entry } from '../src/domain/entry.js';
import { Kinds } from '../src/domain/kind.js';
import { buildClosure, companionOf, currentView, directChildren, type CompanionContext, type Relation } from '../src/domain/companion.js';

const e = (id: string, key: string, kind: string, extra: Partial<Entry> = {}): Entry => ({
  id, key, kind, title: key, fingerprint: 'f', ...extra,
});

const K = new Kinds({
  'sop-stage': { prefix: 'stg', position: { segments: ['流程', '阶段'] }, fields: { steps: { description: '步骤', unit: 'sop-step', forms: [{ format: 'text/plain' }] } } },
  'sop-step': { prefix: 'sop', position: { segments: ['流程', '阶段', '步'] } },
});
const containerKinds = (k: string) => K.containerKinds(k);

function ctx(all: readonly Entry[], relations: readonly Relation[], over: Partial<CompanionContext> = {}): CompanionContext {
  return { closure: buildClosure(relations), marks: {}, entries: indexEntries(all), containerKinds, conflictPolicy: 'none', ...over };
}

describe('S3 · 闭包由服务方计算', () => {
  it('A→B→C 时，查询 A 直接得到 C，并保留完整链', () => {
    const all = [e('sop_A', '退款/受理/1', 'sop-step'), e('sop_B', '退款/受理/2', 'sop-step'), e('sop_C', '退款/受理/3', 'sop-step')];
    const rel: Relation[] = [
      { from: 'sop_A', type: 'supersededBy', to: 'sop_B', provenance: 'printed' },
      { from: 'sop_B', type: 'supersededBy', to: 'sop_C', provenance: 'printed' },
    ];
    const c = companionOf(all[0], ctx(all, rel));
    // 调用方取得第一跳后即会停止，因此第一跳必须已经是末端。
    expect(c.supersededBy?.target).toBe('sop_C');
    expect(c.supersededBy?.chain).toEqual(['sop_B', 'sop_C']);
  });

  it('出现环时不死循环，并在伴随信息中标出环', () => {
    const all = [e('sop_A', '退款/受理/1', 'sop-step'), e('sop_B', '退款/受理/2', 'sop-step')];
    const rel: Relation[] = [
      { from: 'sop_A', type: 'supersededBy', to: 'sop_B', provenance: 'human' },
      { from: 'sop_B', type: 'supersededBy', to: 'sop_A', provenance: 'human' },
    ];
    const c = companionOf(all[0], ctx(all, rel));
    expect(c.supersededBy?.cycle).toBe(true);
    expect(c.supersededBy?.chain).toEqual(['sop_B', 'sop_A']);
  });

  it('祖先被整体取代时，子项也得到目标，并标明这是继承而不是逐条对应', () => {
    const all = [
      e('stg_OLD', '退款/受理', 'sop-stage'),
      e('sop_1', '退款/受理/1', 'sop-step'),
      e('stg_NEW', '退款/初审', 'sop-stage'),
    ];
    const rel: Relation[] = [{ from: 'stg_OLD', type: 'supersededBy', to: 'stg_NEW', provenance: 'printed', basis: '废止清单' }];
    const c = companionOf(all[1], ctx(all, rel));
    expect(c.supersededBy?.target).toBe('stg_NEW');
    // 新文件重组流程时，旧的第 3 至 5 步与新的第 2 至 3 步很少一一对应。
    // 不标明「继承」等于宣称存在逐条对应关系，而该关系没有材料依据。
    expect(c.supersededBy?.inherited).toEqual({ via: 'stg_OLD' });
  });
});

describe('S2 · 冲突必须显式报告', () => {
  const pair = () => {
    const all = [e('sop_X', '退款/受理/1', 'sop-step', { data: { validity: { from: '2026-01-01' } } }), e('sop_Y', '退款/受理/9', 'sop-step', { data: { validity: { from: '2024-01-01' } } })];
    const rel: Relation[] = [{ from: 'sop_X', type: 'conflictsWith', to: 'sop_Y', provenance: 'human' }];
    return { all, rel };
  };

  it('conflictPolicy 为 none：并列标出，不替人选择', () => {
    const { all, rel } = pair();
    const c = companionOf(all[0], ctx(all, rel, { conflictPolicy: 'none' }));
    expect(c.conflictsWith).toEqual(['sop_Y']);
    expect(c.resolvedBy).toBeUndefined(); // 未裁定，调用方必须把两条都列出
  });

  it('无向关系：两侧都能看到', () => {
    const { all, rel } = pair();
    expect(companionOf(all[1], ctx(all, rel)).conflictsWith).toEqual(['sop_X']);
  });

  it('conflictPolicy 为 latest-effective：允许择一，代价是披露', () => {
    const { all, rel } = pair();
    const c = companionOf(all[0], ctx(all, rel, { conflictPolicy: 'latest-effective' }));
    // S2 禁止的是静默择一，不是择一本身。
    expect(c.resolvedBy).toBe('policy');
    expect(c.supersededByPolicy).toEqual(['sop_Y']);
  });
});

describe('生效期与状态（§6.3 · §6.5）', () => {
  it('excludes future children; a future replacement target leaves the old entry in force', () => {
    const parent = e('stg_1', 'flow', 'sop-stage');
    const child = e('sop_1', 'flow/01', 'sop-step', { data: { validity: { from: '2027-01-01' } } });
    const all = [parent, child];
    const context = ctx(all, [], { asOf: '2026-09-15' });
    expect(companionOf(child, context).notYetEffective).toBe(true);
    expect(currentView(parent, all, context).items).toEqual([]);
    expect(currentView(parent, all, { ...context, asOf: '2027-01-01' }).items).toHaveLength(1);
    const old = e('sop_old', 'flow/02', 'sop-step');
    const replacementContext = ctx([...all, old], [{ from: old.id, to: child.id, type: 'supersededBy', provenance: 'human' }], { asOf: '2026-09-15' });
    const view = currentView(parent, [...all, old], replacementContext);
    expect(view.items.map((i) => i.entry.id)).toEqual(['sop_old']);
    expect(view.removed.map((r) => r.id)).toEqual(['sop_1']);
  });

  it('validity.to 已过且无出向关系即为废止无替代：这是最容易遗漏的情况，因为没有指针指向它', () => {
    const all = [e('sop_Z', '退款/受理/1', 'sop-step', { data: { validity: { from: '2020-01-01', to: '2024-12-31', basis: 'printed' } } })];
    const c = companionOf(all[0], ctx(all, [], { asOf: '2026-09-15' }));
    expect(c.retiredWithoutSuccessor).toBe(true);
  });

  it('有出向关系时不是废止无替代，而是被取代', () => {
    const all = [
      e('sop_Z', '退款/受理/1', 'sop-step', { data: { validity: { to: '2024-12-31' } } }),
      e('sop_N', '退款/受理/2', 'sop-step'),
    ];
    const rel: Relation[] = [{ from: 'sop_Z', type: 'supersededBy', to: 'sop_N', provenance: 'printed' }];
    const c = companionOf(all[0], ctx(all, rel, { asOf: '2026-09-15' }));
    expect(c.retiredWithoutSuccessor).toBeUndefined();
    expect(c.supersededBy?.target).toBe('sop_N');
  });

  it('生效期尚未到期的不报告为废止', () => {
    const all = [e('sop_Z', '退款/受理/1', 'sop-step', { data: { validity: { to: '2030-01-01' } } })];
    expect(companionOf(all[0], ctx(all, [], { asOf: '2026-09-15' })).retiredWithoutSuccessor).toBeUndefined();
  });
});

describe('S4 · 现行视图由服务方组装', () => {
  const build = () => {
    const all = [
      e('stg_R', '退款/受理', 'sop-stage'),
      e('sop_1', '退款/受理/1', 'sop-step'),
      e('sop_2', '退款/受理/2', 'sop-step', { data: { validity: { to: '2024-01-01' } } }),
      e('sop_3', '退款/受理/3', 'sop-step'),
      e('sop_3b', '退款/受理/3b', 'sop-step'),
      e('sop_deep', '退款/受理/3/a', 'sop-step'), // 孙辈，不是直接下级
    ];
    const rel: Relation[] = [{ from: 'sop_3', type: 'supersededBy', to: 'sop_3b', provenance: 'printed' }];
    return { all, rel };
  };

  it('直接下级按 key 层级判断，孙辈不包含在内', () => {
    const { all } = build();
    expect(directChildren(all[0], all, containerKinds).map((x) => x.id)).toEqual(['sop_1', 'sop_2', 'sop_3', 'sop_3b']);
  });

  it('被取代的条目替换为目标，并记录它替换的是哪一条', () => {
    const { all, rel } = build();
    const v = currentView(all[0], all, ctx(all, rel, { asOf: '2026-09-15' }));
    const replaced = v.items.find((i) => i.replaces === 'sop_3');
    expect(replaced?.entry.id).toBe('sop_3b');
  });

  it('已废止且无替代的条目移除并留下一条记录，不静默消失', () => {
    const { all, rel } = build();
    const v = currentView(all[0], all, ctx(all, rel, { asOf: '2026-09-15' }));
    expect(v.items.map((i) => i.entry.id)).not.toContain('sop_2');
    expect(v.removed.map((r) => r.id)).toContain('sop_2');
  });

  it('取代目标不在挂载范围内时显式报告，不静默沿用旧条目', () => {
    const all = [e('stg_R', '退款/受理', 'sop-stage'), e('sop_1', '退款/受理/1', 'sop-step')];
    const rel: Relation[] = [{ from: 'sop_1', type: 'supersededBy', to: 'sop_ELSEWHERE', provenance: 'printed' }];
    const v = currentView(all[0], all, ctx(all, rel));
    expect(v.items).toHaveLength(0);
    expect(v.removed[0].reason).toMatch(/不在本挂载范围内/);
  });
});
