/**
 * 示范语料的种子程序。
 *
 * 这份测试同时是一次端到端验收：种子程序调用的全部是用例层的函数，走的是命令行的同一条路，
 * 因此它跑通就意味着从登记原件到入口层重建的整条链路都成立。
 *
 * 断言写在自述的结果上，而不是写在文件布局上：布局是实现细节，自述是对外的承诺。
 */
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { describe as describeRegistry, type Description } from '../src/app/describe.js';
import { openContext, openRegistry } from '../src/open.js';
import { ZH } from '../src/demo/corpus.zh.js';
import { EN } from '../src/demo/corpus.en.js';
import { availableLangs, corpusFor, isLang } from '../src/demo/corpus.js';
import { splitStages } from '../src/demo/extract.js';
import { seedDemo, type SeedResult } from '../src/demo/seed.js';
import { initRegistry } from '../src/workspace/init.js';

let root: string;
let seeded: SeedResult;
let d: Description;

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'rsfy-demo-home-'));
  const created = initRegistry({ env: { RESOURCIFY_HOME: home }, name: 'demo', template: 'empty', at: '2026-09-15' });
  root = created.root;
  seeded = await seedDemo({ root, corpus: ZH });
  d = await describeRegistry(await openContext(root));
}, 60_000);

describe('种子程序建出来的注册表', () => {
  it('四种资源种类，条目数与语料一致', () => {
    expect(d.kinds.map((k) => k.kind).sort()).toEqual(['note', 'sop-stage', 'sop-step', 'source']);
    // 原件 4 条；阶段 3 条（受理已注销留档，审批、初审）；步骤 7 条（受理三条注销留档，初审两条新增，审批两条为修订）。
    expect(d.entries).toBe(seeded.entries);
    expect(d.kinds.find((k) => k.kind === 'source')?.entries).toBe(4);
    expect(d.entries).toBeGreaterThan(10);
  });

  it('取代关系存在：2026 版废止 2024 版，且阶段层级建立了跨层级的取代关系', () => {
    // 一条来自印刷的废止条款（原件之间），一条来自人工裁定（阶段之间）。
    expect(d.relations.supersededBy).toBeGreaterThanOrEqual(2);
    expect(d.relations.closureConsistent).toBe(true);
  });

  it('对账确实在无法配对处停下过，裁定记录保留在注册表中', () => {
    expect(seeded.adjudicated).toContain('sop-stage');
    expect(seeded.adjudicated).toContain('sop-step');
    const decisions = readdirSync(join(root, '_decisions'));
    expect(decisions.some((f) => f.startsWith('sop-stage'))).toBe(true);
    expect(decisions.some((f) => f.startsWith('sop-step'))).toBe(true);
  });

  it('事实库有现行值，设立方与反查范围符合声明', async () => {
    expect(d.facts.enabled).toBe(true);
    expect(d.facts.asserters).toEqual(['source']);
    expect(d.facts.mentioners).toEqual(['sop-step']);
    const reg = await openRegistry(root);
    const now = await reg.currentValue('跨境订单财务复核人', 'role-holder', '2026-09-15');
    expect(now?.value).toBe('王芳');
    const before = await reg.currentValue('跨境订单财务复核人', 'role-holder', '2025-01-01');
    expect(before?.value).toBe('李明');
  });

  it('警示随条目返回：正文与指纹均未改动，变化的只是伴随信息', async () => {
    expect(seeded.advisories).toBeGreaterThan(0);
    const reg = await openRegistry(root);
    const mentioning = reg.entries.find((e) => JSON.stringify(e.data ?? {}).includes('李明'));
    expect(mentioning).toBeDefined();
    const got = reg.get(mentioning!.id);
    expect('entry' in got).toBe(true);
    if ('entry' in got) {
      expect((got.entry.data as { text: string }).text).toContain('李明');
      expect(got.companion.advisory?.length).toBeGreaterThan(0);
    }
  });

  it('覆盖声明齐备：四个场景，两个覆盖、两个不覆盖', () => {
    expect(d.coverage).toEqual({ scenarios: 4, covered: 2, notCovered: 2 });
  });

  it('入口层有别名与场景入口，且来自真实的未命中记录', () => {
    expect(d.layer.aliases).toBe(1);
    expect(d.layer.entrypoints).toBe(1);
    expect(d.layer.adopted).toBe(2);
    expect(d.misses).toBeGreaterThanOrEqual(1);
  });

  it('未归档材料为零：四份原件要么产出了条目，要么充当了事实证据', () => {
    expect(d.unfiled.count).toBe(0);
  });
});

describe('从任务原话到达条目', () => {
  it('使用者的表述与材料上印刷的用词不一致时，经由入口层到达步骤', async () => {
    const reg = await openRegistry(root);
    const r = await reg.find('客户说钱退不回来');
    expect(r.empty).toBeUndefined();
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.via).toBeTruthy();
  });

  it('超出覆盖范围的问题返回带类型的空结果，不返回无类型的空结果', async () => {
    const reg = await openRegistry(root);
    const r = await reg.find('财务为了核对口径需要月结规则');
    expect(r.empty?.result).toBe('not-covered');
  });
});

describe('语料与抽取器', () => {
  it('抽取依据材料上印刷的结构标记切分', () => {
    const stages = splitStages(ZH.materials[1].text, ZH.extract);
    expect(stages.map((s) => s.name)).toEqual(['初审', '审批']);
    expect(stages[0].steps.map((s) => s.no)).toEqual(['01', '02']);
  });

  it('材料随注册表一同写入，可以重跑流水线', () => {
    for (const m of ZH.materials) expect(existsSync(join(root, ZH.materialDir, m.file))).toBe(true);
  });

  it('语言取值受限，未提供的语料明确报错而不是静默退化', async () => {
    expect(availableLangs().sort()).toEqual(['en', 'zh']);
    expect(isLang('zh')).toBe(true);
    expect(isLang('de')).toBe(false);
    // 未登记的语言必须报错而不是退回默认语料：静默退化会让使用者以为拿到的是他要的那一份。
    await expect(corpusFor('de' as never)).rejects.toThrow(/尚未提供/);
  });
});

/**
 * 英文语料与中文语料结构相同、内容独立，不是互为译文：中文语料的 key 中含中文段值，
 * 直接翻译会改变 key 与指纹。因此它不是「同一份数据的另一种呈现」，而是另一份数据，
 * 必须自己跑一遍才算数。
 */
describe('英文语料', () => {
  let enRoot: string;
  let en: Description;

  beforeAll(async () => {
    const home = mkdtempSync(join(tmpdir(), 'rsfy-demo-en-'));
    enRoot = initRegistry({ env: { RESOURCIFY_HOME: home }, name: 'demo', template: 'empty', at: '2026-09-16' }).root;
    await seedDemo({ root: enRoot, corpus: EN });
    en = await describeRegistry(await openContext(enRoot));
  }, 60_000);

  it('与中文语料建出同样的形状：条目数、资源种类、关系、事实、覆盖', () => {
    expect(en.entries).toBe(d.entries);
    expect(en.kinds.map((k) => k.kind).sort()).toEqual(d.kinds.map((k) => k.kind).sort());
    expect(en.relations.supersededBy).toBe(d.relations.supersededBy);
    expect(en.facts.total).toBe(d.facts.total);
    expect(en.coverage).toEqual(d.coverage);
    expect(en.unfiled.count).toBe(0);
  });

  it('段值不含空格：段值会成为索引文件名与 index:// 的路径', () => {
    const keys = Object.values(EN.kinds)
      .flatMap((s) => s.position?.segments ?? [])
      .concat(EN.editions.flatMap((e) => (e.adjudications ?? []).flatMap((a) => a.decisions.map((x) => x.key))));
    expect(keys.filter((k) => k.includes(' '))).toEqual([]);
  });

  it('用词不一致时经由入口层到达步骤', async () => {
    const reg = await openRegistry(enRoot);
    const r = await reg.find('the customer says the money never came back', { log: false });
    expect(r.via).toBe('alias');
    expect(r.candidates.length).toBeGreaterThan(0);
  });

  it('超出覆盖范围的问题返回带类型的空结果', async () => {
    const reg = await openRegistry(enRoot);
    const r = await reg.find('finance needs the month-end reconciliation rule', { log: false });
    expect(r.empty?.result).toBe('not-covered');
  });

  it('现行值是接任者，历史值仍然查得到', async () => {
    const reg = await openRegistry(enRoot);
    expect((await reg.currentValue('cross-border finance reviewer', 'role-holder'))?.value).toBe('Robin Avery');
    expect((await reg.currentValue('cross-border finance reviewer', 'role-holder', '2025-01-01'))?.value).toBe('Lee Morgan');
  });

  it('两种语料都已登记，命令行的 --lang 两者都接受', () => {
    expect(availableLangs().sort()).toEqual(['en', 'zh']);
  });
});
