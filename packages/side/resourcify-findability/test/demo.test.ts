/**
 * 示范语料中属于入口层的部分：核心内容写完之后由本插件补写。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { corpusFor, initRegistry, openContext, openRegistry, seedDemo, type Context, type Registry, type SeedResult } from '@kedge-agentic/resourcify';
import { seedFindability } from '../src/seed.js';
import { describeFindability, openFindability } from '../src/view.js';

const PROBES = {
  zh: { reach: '客户说钱退不回来', outside: '财务为了核对口径需要月结规则' },
  en: { reach: 'the customer says the money never came back', outside: 'finance needs the month-end reconciliation rule' },
};

for (const lang of ['zh', 'en'] as const) {
  describe(`示范语料（${lang}）加上入口层插件`, () => {
    let seeded: SeedResult;
    let ctx: Context;
    let reg: Registry;

    beforeAll(async () => {
      const home = mkdtempSync(join(tmpdir(), `rsfy-find-demo-${lang}-`));
      const root = initRegistry({ env: { RESOURCIFY_HOME: home }, name: 'demo', template: 'empty', at: '2026-09-15' }).root;
      seeded = await seedDemo({ root, corpus: await corpusFor(lang), extensions: [seedFindability] });
      ctx = await openContext(root);
      reg = await openRegistry(ctx);
    }, 60_000);

    it('覆盖声明齐备：四个场景，两个覆盖、两个不覆盖；入口层有别名与场景入口，且来自真实的未命中记录', async () => {
      const d = await describeFindability(ctx, reg);
      expect(d.coverage).toEqual({ scenarios: 4, covered: 2, notCovered: 2 });
      expect(d.layer.aliases).toBe(1);
      expect(d.layer.entrypoints).toBe(1);
      expect(d.layer.adopted).toBe(2);
      expect(d.misses).toBeGreaterThanOrEqual(1);
      expect(seeded.extra.未命中记录).toBe(d.misses);
    });

    it('使用者的表述与材料上印刷的用词不一致时，经由别名到达步骤', async () => {
      const r = await openFindability(ctx, reg).find(PROBES[lang].reach);
      expect(r.empty).toBeUndefined();
      expect(r.via).toBe('alias');
      expect(r.candidates.length).toBeGreaterThan(0);
    });

    it('超出覆盖范围的问题返回带类型的空结果，不返回无类型的空结果', async () => {
      expect((await openFindability(ctx, reg).find(PROBES[lang].outside)).empty?.result).toBe('not-covered');
    });
  });
}
