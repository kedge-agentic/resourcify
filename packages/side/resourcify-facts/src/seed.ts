/**
 * 示范语料中属于事实库的部分：登记事实、反查提及、裁定警示候选。
 * `resourcify demo --plugin @kedge-agentic/resourcify-facts` 在核心内容写完之后调用。
 */
import { sourceIdByDoc, type SeedExtension } from '@kedge-agentic/resourcify';
import { applyFactDecisions, assertFactFor, sweep } from './facts.js';
import { kgDoc } from './store.js';

export const seedFacts: SeedExtension = async (ctx, corpus) => {
  // 事实不进入注册表：材料中的陈述永远为真，现行值由事实库回答。
  const sources = await ctx.store.entries(corpus.sources[0].kind).read();
  for (const f of corpus.facts) {
    await assertFactFor(ctx, {
      kind: f.kind,
      subject: f.subject,
      attribute: f.attribute,
      value: f.value,
      from: f.from,
      evidence: sourceIdByDoc(sources, f.evidenceDoc),
      provenance: f.provenance,
    });
  }
  // 反查提及产出的是警示候选，不是警示：姓名匹配只能产生候选。
  await sweep(ctx, corpus.sweep.subject, corpus.sweep.attribute);
  await applyFactDecisions(ctx, { by: corpus.sweep.by, accept: corpus.sweep.accept });
  return { 事实: (await kgDoc(ctx.store).read()).facts.length };
};
