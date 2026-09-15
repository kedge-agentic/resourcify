/**
 * 把一套示范语料建成一份注册表。
 *
 * 种子程序真正跑一遍流水线，而不是复制一份预先构建好的产物：预构建的产物会随实现演进
 * 而失效，并且失效时不会有任何报错；程序化的种子每次都走同一条路径，因此不会与实现脱节。
 *
 * 它调用的全部是用例层的函数，与命令行走的是同一条路。唯一额外的动作是把材料写到磁盘，
 * 因为原件的身份依据的是字节。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Entry } from '../domain/entry.js';
import type { Adjudication } from '../domain/adjudicate.js';
import type { Nomination } from '../domain/findability.js';
import { Blocked, type Context } from '../app/context.js';
import { commit, indexBuild, ingest, reconcileStaged, sourceAdd, validateStaged } from '../app/ingest.js';
import { applyAdjudication } from '../app/adjudicate.js';
import { applyFactDecisions, assertFactFor, sweep } from '../app/facts.js';
import { adoptNomination, nominateEntry, rebuildLayer } from '../app/findability.js';
import { byteFingerprint, writeJson } from '../store/fs.js';
import { openContext, openRegistry } from '../open.js';
import type { AdjudicationSpec, Corpus } from './corpus.js';
import { extract } from './extract.js';

export interface SeedResult {
  root: string;
  entries: number;
  /** 对账在哪几个 kind 上因无法配对而停下，并交由预先录好的裁定处理。 */
  adjudicated: string[];
  facts: number;
  advisories: number;
  misses: number;
}

/** 语料以文号指代原件，运行时在此解析为 id。 */
function sourceIdByDoc(entries: readonly Entry[], docNumber: string): string {
  const hit = entries.find((e) => (e.data as { docNumber?: string } | undefined)?.docNumber === docNumber);
  if (!hit) throw new Error(`示范语料中的文号 ${docNumber} 没有对应的原件。`);
  return hit.id;
}

/** 语料以 key 指代条目，运行时在此解析为 id。已写入的优先，其次是本轮已生成尚未提交的。 */
async function idByKey(ctx: Context, kind: string, key: string): Promise<string> {
  const hit = (await ctx.store.entries(kind).read()).find((e) => e.key === key);
  if (hit) return hit.id;
  const minted = (await ctx.store.minted(kind).read())[key];
  if (!minted) throw new Error(`示范语料中的 ${kind} 位置 ${key} 既未写入也未生成 id。`);
  return minted;
}

async function toAdjudication(ctx: Context, spec: AdjudicationSpec): Promise<Adjudication> {
  const decisions = await Promise.all(
    spec.decisions.map(async (d) => ({
      key: d.key,
      action: d.action,
      ...(d.targetKey ? { target: await idByKey(ctx, spec.kind, d.targetKey) } : {}),
      ...(d.provenance ? { provenance: d.provenance } : {}),
      ...(d.basis ? { basis: d.basis } : {}),
      ...(d.reason ? { reason: d.reason } : {}),
    })),
  );
  return { kind: spec.kind, by: spec.by, decisions };
}

/**
 * 写入材料与声明，然后把语料建起来。
 *
 * `root` 必须已经是一份注册表（由 `initRegistry` 创建）。本函数覆盖其中的类型声明与
 * 覆盖声明：示范语料自带一套，起步模板的那一套对它不适用。
 */
export async function seedDemo(input: { root: string; corpus: Corpus }): Promise<SeedResult> {
  const { root, corpus } = input;

  const dir = join(root, corpus.materialDir);
  mkdirSync(dir, { recursive: true });
  for (const m of corpus.materials) writeFileSync(join(dir, m.file), m.text);
  writeJson(join(root, 'kinds.json'), corpus.kinds);
  writeJson(join(root, 'coverage.json'), corpus.coverage);

  const ctx = await openContext(root);
  const adjudicated: string[] = [];

  // 登记原件。字节指纹回答「是否为同一份材料」，与正文是否修改是两个问题。
  for (const s of corpus.sources) {
    const locator = join(dir, s.file);
    await sourceAdd(ctx, {
      kind: s.kind,
      segments: s.segments,
      locator,
      bytes: byteFingerprint(locator),
      title: s.title,
      docNumber: s.docNumber,
      mediaType: s.mediaType,
      validity: { from: s.from, basis: s.basis },
      ...(s.supersedes ? { supersedes: s.supersedes } : {}),
      ...(s.supersedesText ? { supersedesText: s.supersedesText } : {}),
    });
  }

  for (const edition of corpus.editions) {
    const sourceId = sourceIdByDoc(await ctx.store.entries(corpus.sources[0].kind).read(), edition.docNumber);
    const material = corpus.materials.find((m) => m.file === corpus.sources.find((s) => s.docNumber === edition.docNumber)?.file);
    if (!material) throw new Error(`文号 ${edition.docNumber} 没有对应的材料。`);

    for (const { layer, kind } of edition.layers) {
      const file = extract({ kind, text: material.text, sourceId, layer, origin: material.file, spec: corpus.extract });
      await ingest(ctx, { kind, file, sourceId, extractorVersion: corpus.extract.extractorVersion });

      let r = await reconcileStaged(ctx, { kind });
      if (r.unmatched > 0) {
        // 对账在无法配对处停下，等待人工裁定。示范语料自带裁定，因此可以继续。
        adjudicated.push(kind);
        for (const spec of (edition.adjudications ?? []).filter((x) => x.kind === kind)) {
          await applyAdjudication(ctx, await toAdjudication(ctx, spec));
        }
        r = await reconcileStaged(ctx, { kind });
        if (r.unmatched > 0) throw new Blocked(`示范语料中的 ${kind} 仍有 ${r.unmatched} 条无法配对，预先录好的裁定不完整。`);
      }

      const v = await validateStaged(ctx, kind);
      if (!v.ok) throw new Blocked(`示范语料的 ${kind} 验收失败，共 ${v.findings.length} 项。`);
      await commit(ctx, kind);
      await indexBuild(ctx, kind);
    }
  }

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

  // 先查询再提交候选：别名必须指向一次真实的未命中记录，凭想象编写的同义词会使入口层膨胀。
  const reg = await openRegistry(ctx);
  for (const purpose of corpus.probes) await reg.find(purpose, { log: true });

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

  const all = await Promise.all(Object.keys(corpus.kinds).map((k) => ctx.store.entries(k).read()));
  return {
    root,
    entries: all.flat().length,
    adjudicated,
    facts: (await ctx.store.kg.read()).facts.length,
    advisories: ((await ctx.store.marks.read()).advisory ?? []).length,
    misses: (await ctx.store.misses.read()).length,
  };
}
