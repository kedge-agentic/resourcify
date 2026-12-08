/**
 * 变更提案。
 *
 * 两条支点各有两侧样本：
 * 1. 自动与否取决于产出方，不只取决于来源等级。来源等级描述的是材料，不是提取者的可靠性。
 * 2. 接受时重新比对基线。缺了它，两份依据同一版内容生成的提案先后接受时，前一次修改被静默覆盖。
 */
import { describe, expect, it } from 'vitest';
import { capture, createContext, MemoryStore, templateKinds } from '@kedge-agentic/resourcify';
import { decideProposal, getProposal, listProposals, propose, supersedeProposals } from '../src/proposal.js';
import { CHANGE_MODES, isAutoAcceptable, relationDigest, statusOf } from '../src/model.js';
import { applyItem, precondition } from '../src/apply.js';
import { proposalsDoc } from '../src/store.js';
import { kgDoc } from '@kedge-agentic/resourcify-facts';
import { coverageDoc } from '@kedge-agentic/resourcify-findability';

const KINDS = { ...templateKinds('note'), notice: { prefix: 'ntc', position: { segments: ['体系', '文号'] }, asserts: ['role-holder'] } };
let clock = Date.parse('2026-09-15T10:00:00.000Z');
const ctxOf = async () => createContext(new MemoryStore(KINDS), { now: () => new Date((clock += 1000)) });

const noteItem = (text: string, at: string, segments = ['人事', '变更']) => ({
  mode: 'add' as const,
  payload: { kind: 'note', segments, text, locator: `/tmp/${at}.md`, bytes: { hash: `sha-${text.length}-${at}`, extent: text.length }, sourceSegments: [...segments, at], provenance: 'human' },
});

const captureInput = (text: string, at: string, segments = ['人事', '变更']) => ({
  kind: 'note', sourceKind: 'source', segments, sourceSegments: [...segments, at],
  title: text.slice(0, 10), text, locator: `/tmp/${at}.md`, bytes: { hash: `sha-${text.length}-${at}`, extent: text.length },
});

describe('闭表与自动接受', () => {
  it('十五种模式，新增一种改法必须先进这张表', () => {
    expect(CHANGE_MODES).toHaveLength(15);
    expect(new Set(CHANGE_MODES).size).toBe(15);
  });

  it('新增与内容修订可自动；结构变化、冲突、实体解析、入口层一律不自动', () => {
    for (const m of ['add', 'revise'] as const) expect(isAutoAcceptable(m, 'agent')).toBe(true);
    // 事实只接受人工确认的写入：Agent 产出的事实进入队列。
    expect(isAutoAcceptable('assert-fact', 'agent')).toBe(false);
    expect(isAutoAcceptable('assert-fact', 'human')).toBe(true);
    for (const m of ['supersede', 'correct', 'retire', 'conflict', 'link-entity', 'alias', 'axis', 'entrypoint', 'declare-kind', 'migrate-kind', 'out-of-coverage'] as const) {
      expect(isAutoAcceptable(m, 'human')).toBe(false);
    }
  });

  it('correct 不再建立 correctedBy：受阻，提示改用 revise', async () => {
    const ctx = await ctxOf();
    const item = { mode: 'correct' as const, payload: { from: 'a', to: 'b' } } as Parameters<typeof precondition>[1];
    expect(await precondition(ctx, item)).toMatch(/新版本.*revise/);
    await expect(applyItem(ctx, item)).rejects.toThrow(/revise/);
  });

  /** 一份文件上印着废止条款，这件事的来源等级确实是 printed；但那段文字是不是废止条款、
   *  它指向哪一份旧文件，是 Agent 的判断。把来源等级当作开关等于留了一个绕过裁定的标签。 */
  it('警示取决于产出方：人工录入随条目返回，Agent 产出的只进队列', () => {
    expect(isAutoAcceptable('advise', 'human')).toBe(true);
    expect(isAutoAcceptable('advise', 'agent')).toBe(false);
  });

  it('只要还有待处理或受阻的项，整份提案保持 open', () => {
    const at = { id: 'i1', mode: 'add' as const, auto: true, payload: {} };
    expect(statusOf([{ ...at, status: 'accepted' }, { ...at, id: 'i2', status: 'blocked' }])).toBe('open');
    expect(statusOf([{ ...at, status: 'accepted' }, { ...at, id: 'i2', status: 'rejected' }])).toBe('accepted');
    expect(statusOf([{ ...at, status: 'rejected' }])).toBe('rejected');
  });
});

describe('产出提案', () => {
  it('可自动接受的项立即应用，其余留在提案中', async () => {
    const ctx = await ctxOf();
    const r = await propose(ctx, {
      by: 'agent',
      prompt: '李明不再担任复核人',
      items: [noteItem('李明不再担任复核人。', 'T1'), { mode: 'advise', payload: { id: 'note_x', text: '提及的人已变更' } }],
    });
    expect(r.applied).toBe(1);
    expect(r.open).toBe(1);
    expect(r.proposal.items[0].status).toBe('accepted');
    expect(r.proposal.items[1].status).toBe('pending');
    expect((await ctx.store.entries('note').read())).toHaveLength(1);
  });

  it('未决提案持久化，重启之后仍然列得出来', async () => {
    const ctx = await ctxOf();
    const r = await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: '月结规则' } }] });
    const again = await getProposal(ctx, r.proposal.id);
    expect(again?.id).toBe(r.proposal.id);
    expect(again?.status).toBe('open');
    expect(r.proposal.id.startsWith('prop_')).toBe(true);
  });

  it('空提案不予接收', async () => {
    const ctx = await ctxOf();
    await expect(propose(ctx, { by: 'agent', items: [] })).rejects.toThrow(/至少要有一项/);
  });
});

describe('接受时的基线校验', () => {
  it('位置上已有条目而基线说当时为空：受阻，不覆盖', async () => {
    const ctx = await ctxOf();
    await capture(ctx, captureInput('已经存在的一条。', 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [{ ...noteItem('后来的一条。', 'T1'), base: { fingerprint: null } }] });
    expect(r.proposal.items[0].status).toBe('blocked');
    expect(r.proposal.items[0].reason).toMatch(/已经有条目/);
  });

  /**
   * 两份提案依据同一版内容生成，先接受其中一份，再接受另一份时 key 仍在、id 未变，
   * 若不比对生成时的指纹，前一次修改就被静默覆盖。
   */
  it('内容已经改变时受阻，不静默覆盖前一次修改', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, captureInput('第一版正文。', 'T0'));
    const stale = { ...noteItem('依据第一版写出的改动。', 'T1'), mode: 'revise' as const, base: { fingerprint: first.entry.fingerprint } };
    await capture(ctx, captureInput('别人先改成了第二版。', 'T2'));

    const r = await propose(ctx, { by: 'agent', items: [stale] });
    expect(r.proposal.items[0].status).toBe('blocked');
    expect(r.proposal.items[0].reason).toMatch(/内容已经改变/);
    expect((await ctx.store.entries('note').read())[0].data).toEqual({ text: '别人先改成了第二版。' });
  });

  it('基线一致时正常应用', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, captureInput('第一版正文。', 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [{ ...noteItem('依据第一版写出的改动。', 'T1'), mode: 'revise' as const, base: { fingerprint: first.entry.fingerprint } }] });
    expect(r.proposal.items[0].status).toBe('accepted');
    expect((await ctx.store.entries('note').read())[0].data).toEqual({ text: '依据第一版写出的改动。' });
  });

  it('事实的现行值已经改变时受阻', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f1' }]);
    await kgDoc(ctx.store).write({ facts: [{ id: 'fact_1', subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', to: null, evidence: 'ntc_1', provenance: 'printed', status: 'active' }], entities: [] });
    const r = await propose(ctx, {
      by: 'human',
      items: [{ mode: 'assert-fact', payload: { kind: 'notice', subject: '复核人', attribute: 'role-holder', value: '赵强', from: '2026-08-01', evidence: 'ntc_1' }, base: { currentValue: '李明' } }],
    });
    expect(r.proposal.items[0].status).toBe('blocked');
    expect(r.proposal.items[0].reason).toMatch(/现行值已经改变/);
  });
});

describe('Agent 只能提交候选', () => {
  it('Agent 产出的事实不自动写入，留在队列中', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f1' }]);
    const r = await propose(ctx, { by: 'agent', items: [{ mode: 'assert-fact', payload: { kind: 'notice', subject: '复核人', attribute: 'role-holder', value: '赵强', from: '2026-08-01', evidence: 'ntc_1' } }] });
    expect(r.proposal.items[0].auto).toBe(false);
    expect(r.proposal.items[0].status).toBe('pending');
    expect((await kgDoc(ctx.store).read()).facts).toEqual([]);
  });

  it('correct 在提交时即被拒绝', async () => {
    const ctx = await ctxOf();
    await expect(propose(ctx, { by: 'human', items: [{ mode: 'correct', payload: { from: 'a', to: 'b' } }] })).rejects.toThrow(/revise/);
  });
});

describe('裁定与归档', () => {
  it('逐项接受与驳回，受阻项不使其余各项失败', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, {
      by: 'agent',
      items: [
        { mode: 'out-of-coverage', payload: { scenario: '月结规则' } },
        { mode: 'advise', payload: { id: '不存在的条目', text: '会受阻' } },
      ],
    });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1, 2] });
    expect(r.outcomes.map((o) => o.status)).toEqual(['accepted', 'blocked']);
    expect((await coverageDoc(ctx.store).read()).scenarios).toHaveLength(1);
    expect(r.proposal.status).toBe('open');
  });

  it('全部处理完毕后归档为决定记录，并移出未决列表', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: '月结规则' } }] });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect(r.archived).toBeTruthy();
    expect(await listProposals(ctx)).toEqual([]);
  });

  it('驳回必须留下理由', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: '月结规则' } }] });
    const r = await decideProposal(ctx, { id: created.proposal.id, reject: [1], basis: '这个场景本轮要做' });
    expect(r.proposal.items[0].reason).toBe('这个场景本轮要做');
    expect((await coverageDoc(ctx.store).read()).scenarios).toEqual([]);
  });

  it('前置项未被接受时本项不执行', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, {
      by: 'agent',
      items: [
        { mode: 'conflict', payload: { from: '不存在', to: '也不存在' } },
        { mode: 'out-of-coverage', payload: { scenario: '依赖前一项' }, dependsOn: [1] },
      ],
    });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1, 2] });
    expect(r.outcomes[1].status).toBe('blocked');
    expect(r.outcomes[1].reason).toMatch(/前置项/);
  });

  /**
   * 数据写入与提案状态更新之间崩溃时，重试会再执行一次。第一道防线是项上的 `applied` 标记：
   * 带标记的项直接跳过。
   */
  it('已经应用过的项在重试时跳过，不重复执行', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, { by: 'human', items: [{ mode: 'out-of-coverage', payload: { scenario: '只应用一次' } }] });
    const done = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect(done.proposal.items[0].applied?.at).toBeTruthy();

    // 归档之后不再接受裁定。把带着 applied 标记的那一份放回未决列表，模拟崩溃后的重试。
    await proposalsDoc(ctx).write([{ ...done.proposal, status: 'open' }]);
    const again = await decideProposal(ctx, { id: done.proposal.id, accept: [1] });
    expect(again.outcomes[0].note).toMatch(/此前已经应用/);
    expect((await coverageDoc(ctx.store).read()).scenarios).toHaveLength(1);
  });

  /**
   * 第二道防线是效果本身幂等：标记一并丢失时，重复应用也不产生第二条。两道都要有，
   * 因为标记的写入本身也可能失败。
   */
  it('标记丢失时，效果本身也不产生第二条', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, { by: 'human', items: [{ mode: 'out-of-coverage', payload: { scenario: '只应用一次' } }] });
    const done = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    const item = { ...done.proposal.items[0], status: 'pending' as const };
    delete (item as { applied?: unknown }).applied;
    await proposalsDoc(ctx).write([{ ...done.proposal, status: 'open', items: [item] }]);

    const again = await decideProposal(ctx, { id: done.proposal.id, accept: [1] });
    expect(again.outcomes[0].status).toBe('accepted');
    expect(again.outcomes[0].note).toMatch(/已在覆盖声明中/);
    expect((await coverageDoc(ctx.store).read()).scenarios).toHaveLength(1);
  });

  /**
   * 免费版对证据要求只提示不阻拦：依据单份样本声明是允许的，声明标注为暂定，
   * 后续审计在样本增多之后复核。过多的仪式会阻碍采用。
   */
  it('新增一种声明可以接受，证据不足时标注为暂定而不是拒绝', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, {
      by: 'human',
      items: [{ mode: 'declare-kind', payload: { kind: 'meeting-note', spec: { prefix: 'mtg', position: { segments: ['年月', '会议'] }, fingerprint: { fields: ['data.text'] } }, evidence: { samples: ['src_1'] } } }],
    });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect(r.outcomes[0].status).toBe('accepted');
    expect(r.outcomes[0].note).toMatch(/暂定：未提供 keystat/);
    expect(r.outcomes[0].note).toMatch(/暂定：样本 1 份/);
    expect(Object.keys(await ctx.store.kinds())).toContain('meeting-note');
  });

  it('前缀已被占用时拒绝：前缀是识别类型的唯一线索', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, {
      by: 'human',
      items: [{ mode: 'declare-kind', payload: { kind: 'another', spec: { prefix: 'note' } } }],
    });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect(r.outcomes[0].status).toBe('blocked');
    expect(r.outcomes[0].reason).toMatch(/不能共用/);
  });

  it('迁移不经由提案执行，这一项只指路', async () => {
    const ctx = await ctxOf();
    const created = await propose(ctx, { by: 'human', items: [{ mode: 'migrate-kind', payload: { kind: 'note' } }] });
    const r = await decideProposal(ctx, { id: created.proposal.id, accept: [1] });
    expect(r.outcomes[0].status).toBe('blocked');
    expect(r.outcomes[0].reason).toMatch(/resourcify migrate --kind note/);
  });
});

describe('作废与关系摘要', () => {
  it('整批作废时写明原因并归档', async () => {
    const ctx = await ctxOf();
    await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: 'a' } }] });
    await propose(ctx, { by: 'agent', items: [{ mode: 'out-of-coverage', payload: { scenario: 'b' } }] });
    expect(await supersedeProposals(ctx, { reason: '类型声明已变更，需要重新生成' })).toBe(2);
    expect(await listProposals(ctx)).toEqual([]);
  });

  it('关系摘要排序后拼接，顺序变化不构成差异', () => {
    const rels = [
      { from: 'a', type: 'supersededBy' as const, to: 'c', provenance: 'human' as const },
      { from: 'a', type: 'correctedBy' as const, to: 'b', provenance: 'human' as const },
      { from: 'z', type: 'supersededBy' as const, to: 'y', provenance: 'human' as const },
    ];
    expect(relationDigest(rels, 'a')).toBe('correctedBy>b,supersededBy>c');
    expect(relationDigest([rels[1], rels[0], rels[2]], 'a')).toBe(relationDigest(rels, 'a'));
    expect(relationDigest(rels, 'nothing')).toBe('');
  });
});

/**
 * 以下三组守的是一次独立审阅查出的三处缺陷。三处的共同点是：数据看起来完全正常，
 * 没有报错，既有检查也不告警 —— 正是这个框架声称要消灭的那一类。
 */
describe('缺少基线时不得放行', () => {
  it('add 落在已被占用的位置上必须受阻，即使完全不带 base', async () => {
    const ctx = await ctxOf();
    await capture(ctx, captureInput('原有正文。', 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [noteItem('覆盖进来的正文。', 'T1')] });
    expect(r.proposal.items[0].status).toBe('blocked');
    expect(r.proposal.items[0].reason).toMatch(/add 不覆盖既有条目/);
    expect((await ctx.store.entries('note').read())[0].data).toEqual({ text: '原有正文。' });
  });

  it('revise 不带 base 必须受阻：判断不了必须表现为受阻，不能表现为通过', async () => {
    const ctx = await ctxOf();
    await capture(ctx, captureInput('原有正文。', 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [{ ...noteItem('改写。', 'T1'), mode: 'revise' as const }] });
    expect(r.proposal.items[0].status).toBe('blocked');
    expect(r.proposal.items[0].reason).toMatch(/必须带 base.fingerprint/);
  });

  it('add 携带既有指纹是自相矛盾的，应当受阻并指向 revise', async () => {
    const ctx = await ctxOf();
    const first = await capture(ctx, captureInput('原有正文。', 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [{ ...noteItem('改写。', 'T1'), base: { fingerprint: first.entry.fingerprint } }] });
    expect(r.proposal.items[0].reason).toMatch(/请使用 revise/);
  });

  /** 效果已写而标记未落盘时崩溃，重试会看到自己刚写的那一条，不能把它判成冲突。 */
  it('位置上的内容恰好就是本项要写的，视为此前已经应用，放行', async () => {
    const ctx = await ctxOf();
    const same = '一模一样的正文。';
    await capture(ctx, captureInput(same, 'T0'));
    const r = await propose(ctx, { by: 'agent', items: [noteItem(same, 'T1')] });
    expect(r.proposal.items[0].status).toBe('accepted');
    expect(await ctx.store.entries('note').read()).toHaveLength(1);
  });
});

describe('挂载范围约束提案', () => {
  it('范围外的目标整份拒绝，不进入队列', async () => {
    const ctx = await ctxOf();
    await expect(
      propose(ctx, {
        by: 'agent',
        scope: { kinds: ['note'] },
        items: [{ mode: 'add', payload: { kind: 'notice', segments: ['体系', '1号'], text: 'x', locator: '/tmp/x.md', bytes: { hash: 'h', extent: 1 } } }],
      }),
    ).rejects.toThrow(/不在挂载范围内/);
    expect(await proposalsDoc(ctx).read()).toEqual([]);
  });

  it('范围内的目标照常接收', async () => {
    const ctx = await ctxOf();
    const r = await propose(ctx, { by: 'agent', scope: { kinds: ['note', 'source'] }, items: [noteItem('范围内。', 'T1')] });
    expect(r.applied).toBe(1);
  });

  it('按 id 指向范围外条目的项同样被拒绝', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f' }]);
    await expect(
      propose(ctx, { by: 'agent', scope: { kinds: ['note'] }, items: [{ mode: 'advise', payload: { id: 'ntc_1', text: '越界的警示' } }] }),
    ).rejects.toThrow(/不在挂载范围内/);
  });

  it('范围外的既有提案对受限的调用方不可见，也无法裁定', async () => {
    const ctx = await ctxOf();
    await ctx.store.entries('notice').write([{ id: 'ntc_1', key: '体系/1号', kind: 'notice', title: '通知', fingerprint: 'f' }]);
    const wide = await propose(ctx, { by: 'agent', items: [{ mode: 'advise', payload: { id: 'ntc_1', text: '范围外' } }] });
    expect(await listProposals(ctx, { kinds: ['note'] })).toEqual([]);
    expect(await getProposal(ctx, wide.proposal.id, { kinds: ['note'] })).toBeUndefined();
    await expect(decideProposal(ctx, { id: wide.proposal.id, scope: { kinds: ['note'] }, accept: [1] })).rejects.toThrow(/不在未决列表中/);
  });
});

describe('闭表在写入之前校验', () => {
  it('不认识的模式整份拒绝，不写进文件', async () => {
    const ctx = await ctxOf();
    await expect(propose(ctx, { by: 'agent', items: [{ mode: 'typo' as never, payload: {} }] })).rejects.toThrow(/闭表/);
    expect(await proposalsDoc(ctx).read()).toEqual([]);
  });
});
