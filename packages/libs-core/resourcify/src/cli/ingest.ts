/** ③ ingest 那条线的命令:打印用例的结果,规则一条都不在这里。 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CandidateFile } from '../domain/entry.js';
import { runFixture, type FixtureResult } from '../domain/validate.js';
import type { Adjudication } from '../domain/adjudicate.js';
import { commit, indexBuild, ingest, keystat, reconcileStaged, sourceAdd, validateStaged } from '../app/ingest.js';
import { applyAdjudication, pendingOf } from '../app/adjudicate.js';
import { Blocked } from '../app/context.js';
import { FsStore, byteFingerprint } from '../store/fs.js';
import { openContext, openRegistry } from '../open.js';
import { all, need, one, type Args, type Command } from './args.js';

const readJsonFile = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

export const cmdKinds: Command = async (root) => {
  const ctx = await openContext(root);
  for (const [k, s] of Object.entries(ctx.kinds.toJSON())) {
    const pos = s.position ? `${s.position.segments.join(' / ')}${s.position.lastOptional ? '(末段可选)' : ''}` : '(无段位)';
    const fp = s.fingerprint ? (s.fingerprint.fields?.join(' | ') ?? `**框架不算**(输入不在条目里:${s.fingerprint.external})`) : '**未声明** —— 各实现会算出不同指纹';
    console.log(`${k}\n  前缀 ${s.prefix}_\n  段位 ${pos}\n  指纹 ${fp}\n  条目 ${(await ctx.store.entries(k).read()).length}`);
  }
};

export const cmdSourceAdd: Command = async (root, a) => {
  const locator = need(a, 'locator');
  const segments = all(a, 'segment');
  if (!segments.length) throw new Error('缺 --segment —— 原件的 key 段位由实例定(至少能区分同一材料的不同版次)');
  if (!existsSync(locator)) throw new Error(`取不到 ${locator} —— 拿不到字节的原件登记一条人工确认的标识,provenance: human`);
  const r = await sourceAdd(await openContext(root), {
    kind: need(a, 'kind'),
    segments,
    locator,
    bytes: byteFingerprint(locator),
    title: one(a, 'title'),
    mediaType: one(a, 'media-type'),
    docNumber: one(a, 'doc-number'),
    validity: { from: one(a, 'from'), to: one(a, 'to'), basis: one(a, 'basis') },
    supersedes: all(a, 'supersedes'),
    supersedesText: one(a, 'supersedes-text'),
  });
  if (r.status === 'existing') {
    console.log(`同一份材料,已登记为 ${r.entry.id} —— 不必重登`);
    console.log('请继续检查场景 external 契约中的待处理更新与证据依赖；资源已登记不代表外部处理完成。');
    return;
  }
  const d = r.entry.data as { extent: number };
  console.log(`${r.entry.id}\t${r.entry.key}\t字节 sha256 ${r.entry.fingerprint.slice(0, 16)}…\t${d.extent} 字节`);
  if (r.asserts.length) {
    console.log(`  此 kind 可提供 ${r.asserts.join(' / ')} 的设立依据。请参考场景 external 契约，向已授权的提供方提交候选；仅在本地事实库承担维护职责时使用 kg assert。`);
  }
  console.log('  资源登记不代表外部处理完成。请按场景 external 契约检查事实、提及映射和证据依赖，并记录处理状态。');
  for (const e of r.edges) console.log(`  建边(印刷来源):${e.from} —supersededBy→ ${e.to}   依据:${e.doc}`);
};

export const cmdIngest: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await ingest(await openContext(root), { kind, file: readJsonFile<CandidateFile>(need(a, 'from')), extractorVersion: one(a, 'extractor-version'), sourceId: one(a, 'source') });
  console.log(`staging ${r.staged} 条 → ${join(root, '_staging', `${kind}.json`)}\n下一步:resourcify reconcile --kind ${kind}`);
};

export const cmdReconcile: Command = async (root, a) => {
  if (a.flags.has('pending')) return cmdPending(root, a);
  if (a.flags.has('apply')) return cmdApply(root, a);
  const kind = need(a, 'kind');
  const against = one(a, 'against');
  const r = await reconcileStaged(await openContext(root), { kind, against: against ? new FsStore(against) : undefined });
  if (r.report) {
    throw new Blocked(`${r.line}\n\n对账文件:${r.report}\n**不写盘。** 配不上的每一条都要人判断。\n下一步:resourcify reconcile --pending --kind ${kind}`);
  }
  console.log(`${r.line}\n下一步:resourcify validate --kind ${kind}`);
};

const cmdPending: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const p = await pendingOf(await openContext(root), kind);
  console.log(p ? p.rendered : `${kind} 没有待裁定的。`);
};

const cmdApply: Command = async (root, a) => {
  const path = one(a, 'apply');
  if (!path) throw new Error('用法:resourcify reconcile --apply <裁定文件>');
  const r = await applyAdjudication(await openContext(root), readJsonFile<Adjudication>(path));
  console.log(`落盘 ${r.applied} 条 · 跳过 ${r.skipped} 条 · 边共 ${r.relations} 条(闭包已重算)`);
  if (r.rest) console.log(`队列里还剩 ${r.rest} 条 —— 清空队列不是目标。`);
};

const cmdFixtures: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const dir = one(a, 'fixtures')!;
  const ctx = await openContext(root);
  const results: FixtureResult[] = [];
  for (const side of ['pass', 'fail'] as const) {
    const d = join(dir, side);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((x) => x.endsWith('.json')).sort()) results.push(runFixture(ctx.kinds, kind, side, f, readJsonFile(join(d, f))));
  }
  if (!results.length) throw new Error(`${dir} 下没有 pass/ 或 fail/ 样本`);
  const fail = results.filter((r) => !r.ok);
  const sides = new Set(results.map((r) => r.side));
  for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.side}/${r.file}\t${r.detail}`);
  // 只验「应通过」的检查等于没验 —— 它可能永远为真。
  if (!sides.has('fail')) console.log('\n⚠ 一条 fail/ 样本都没有。只验「应通过」的检查可能永远为真,等于没验。');
  console.log(`\n${results.length - fail.length} / ${results.length} 通过`);
  return fail.length || !sides.has('fail') ? 1 : 0;
};

export const cmdValidate: Command = async (root, a) => {
  if (a.flags.has('fixtures')) return cmdFixtures(root, a);
  const kind = need(a, 'kind');
  const r = await validateStaged(await openContext(root), kind);
  const where = r.source === 'resolved' ? join(root, '_staging', `${kind}.resolved.json`) : '已写盘的条目';
  if (one(a, 'report') === 'json') {
    console.log(JSON.stringify({ kind, source: where, count: r.entries.length, summary: r.summary, findings: r.findings }, null, 2));
  } else {
    console.log(`验收 ${kind} · ${r.entries.length} 条 · 来自 ${where}`);
    if (!r.summary.length) console.log('  全过。');
    for (const s of r.summary) console.log(`  ${s.check} ${s.severity === 'error' ? '错' : '警'} ×${s.count}\t${s.sample}`);
    // 「门槛全绿 ≠ 产物对」—— 留下的这几条量的是引用完整性,没有一条量得到「框歪没歪」。
    console.log('\n还要做的两件,检查抓不到:抽样目检(把判定出来的边界叠回原件看几处)、反向检查(产物里有没有原件里没有的东西)。');
  }
  return r.ok ? 0 : 1;
};

export const cmdCommit: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await commit(await openContext(root), kind);
  console.log(
    `写盘 ${r.written} 条${r.kept ? ` + 已注销留档 ${r.kept} 条` : ''} / ${r.shards} 个分片(先清空再写)\n` +
      `闭包重算:${r.relations} 条边\n下一步:resourcify index build --kind ${kind}`,
  );
  console.log('请按场景 external 契约处理本批新增、修订及退役资源的外部更新，保留证据版本与处理回执。');
};

export const cmdIndexBuild: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await indexBuild(await openContext(root), kind);
  console.log(`索引 ${r.indexed} 条 / ${r.shards} 个文件 → ${join(root, kind, 'index')}` + (r.hidden ? `\n已注销的 ${r.hidden} 条不进索引(仍然按 id 取得到)` : ''));
};

export const cmdKeystat: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const sample = need(a, 'sample');
  // 样本可以是一个文件,也可以是一个目录 —— 段值的统计要跨册跑才有意义。
  const paths = statSync(sample).isDirectory() ? readdirSync(sample).filter((f) => f.endsWith('.json')).sort().map((f) => join(sample, f)) : [sample];
  const records = paths.flatMap((p) => readJsonFile<CandidateFile>(p).records);
  const r = await keystat(await openContext(root), kind, records, all(a, 'candidate-sep').filter(Boolean));
  console.log(`样本 ${r.records} 条 / ${paths.length} 份 · 段值 ${r.values} 个 · 段位 ${r.segments.join(' / ') || '(无)'}`);
  for (const s of r.separators) {
    console.log(`  分隔符 '${s.sep}'\t出现在段值里 ${s.hits} 次\t${s.hits ? '✗ 不能用' : '✓'}${s.hits ? `\t例:${JSON.stringify(s.samples)}` : ''}`);
  }
  console.log(`  撞键 ${r.collisions.length} 组${r.collisions.length ? ` —— **段切少了**,补缺的那一段,别加哈希兜底` : ' ✓'}`);
  for (const [k, n] of r.collisions.slice(0, 10)) console.log(`    ${k}\t×${n}`);
};

/** I4 · 条目与伴随信息在**同一个返回里**。走 openRegistry —— 与任何绑定同一条读路径。 */
export const cmdGet: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error('用法:resourcify get <id>');
  const r = (await openRegistry(root)).get(id);
  console.log(JSON.stringify(r, null, 2));
  return 'result' in r ? 2 : 0;
};

/** S4 · 现行视图。**要一串内容,不要自己拼。** */
export const cmdView: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error('用法:resourcify view <容器 id> [--as-of <日期>]');
  const r = (await openRegistry(root)).view(id, one(a, 'as-of'));
  console.log(JSON.stringify(r, null, 2));
  return 'result' in r ? 2 : 0;
};

export type { Args };
