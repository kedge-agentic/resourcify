/**
 * 示范语料中属于入口层的部分：覆盖声明、探查问题（产生未命中记录）、候选的提交与采纳、入口层重建。
 * `resourcify demo --plugin @kedge-agentic/resourcify-findability` 在核心内容写完之后调用。
 */
import { idByKey, openRegistry, type SeedExtension } from '@kedge-agentic/resourcify';
import type { Nomination } from './model.js';
import { adoptNomination, nominateEntry, rebuildLayer } from './findability.js';
import { coverageDoc, missesLog } from './store.js';
import { openFindability } from './view.js';

export const seedFindability: SeedExtension = async (ctx, corpus) => {
  await coverageDoc(ctx.store).write(corpus.coverage);
  // 先查询再提交候选：别名必须指向一次真实的未命中记录，凭想象编写的同义词会使入口层膨胀。
  const view = openFindability(ctx, await openRegistry(ctx));
  for (const purpose of corpus.probes) await view.find(purpose, { log: true });

  const at = ctx.now().toISOString();
  for (const n of corpus.nominations) {
    const nomination: Nomination =
      n.type === 'alias'
        ? { type: 'alias', at, from: n.from, to: n.to, evidence: n.evidence, provenance: n.provenance }
        : {
            type: 'entrypoint',
            at,
            scenario: n.scenario,
            ids: await Promise.all(n.idKeys.map((k) => idByKey(ctx, n.idKind, k))),
            evidence: n.evidence,
            provenance: n.provenance,
          };
    await nominateEntry(ctx, nomination);
  }
  for (let i = 0; i < corpus.nominations.length; i += 1) await adoptNomination(ctx, 1);
  await rebuildLayer(ctx);

  return { 未命中记录: (await missesLog(ctx.store).read()).length };
};
