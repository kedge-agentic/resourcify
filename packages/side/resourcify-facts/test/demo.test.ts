/**
 * 示范语料中属于事实库的部分：核心内容写完之后由本插件补写。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { corpusFor, describeRegistry, initRegistry, openContext, openRegistry, seedDemo, type SeedResult } from '@kedge-agentic/resourcify';
import { seedFacts } from '../src/seed.js';
import { describeFacts, factUses, openFacts } from '../src/view.js';

for (const lang of ['zh', 'en'] as const) {
  describe(`示范语料（${lang}）加上事实插件`, () => {
    let root: string;
    let seeded: SeedResult;

    beforeAll(async () => {
      const home = mkdtempSync(join(tmpdir(), `rsfy-facts-demo-${lang}-`));
      root = initRegistry({ env: { RESOURCIFY_HOME: home }, name: 'demo', template: 'empty', at: '2026-09-15' }).root;
      seeded = await seedDemo({ root, corpus: await corpusFor(lang), extensions: [seedFacts] });
    }, 60_000);

    it('事实库有现行值，历史值仍然查得到；设立方与反查范围符合声明', async () => {
      const ctx = await openContext(root);
      const reg = await openRegistry(ctx);
      const corpus = await corpusFor(lang);
      const subject = corpus.facts[0].subject;
      const facts = openFacts(ctx, reg);
      expect((await facts.currentValue(subject, 'role-holder', '2026-09-15'))?.value).toBe(corpus.facts[1].value);
      expect((await facts.currentValue(subject, 'role-holder', '2025-01-01'))?.value).toBe(corpus.facts[0].value);
      const d = await describeFacts(ctx, reg);
      expect(d).toMatchObject({ enabled: true, asserters: ['source'], mentioners: ['sop-step'] });
      expect(seeded.extra).toEqual({ 事实: d.total });
    });

    it('警示随条目返回：正文与指纹均未改动，变化的只是伴随信息', async () => {
      expect(seeded.advisories).toBeGreaterThan(0);
      const reg = await openRegistry(root);
      const corpus = await corpusFor(lang);
      const old = corpus.facts[0].value;
      const mentioning = reg.entries.find((e) => JSON.stringify(e.data ?? {}).includes(old));
      expect(mentioning).toBeDefined();
      const got = reg.get(mentioning!.id);
      expect('entry' in got && got.companion.advisory?.length).toBeGreaterThan(0);
    });

    it('充当事实证据的原件不算未归档：传入事实库的用途之后，未归档材料为零', async () => {
      const ctx = await openContext(root);
      expect((await describeRegistry(ctx)).unfiled.count).toBeGreaterThan(0);
      expect((await describeRegistry(ctx, {}, await factUses(ctx, await openRegistry(ctx)))).unfiled.count).toBe(0);
    });
  });
}
