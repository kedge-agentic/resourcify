/** 写入路径的命令：输出用例的结果，规则不在这一层。 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CandidateFile } from '../domain/entry.js';
import { runFixture, type FixtureResult } from '../domain/validate.js';
import type { Adjudication } from '../domain/adjudicate.js';
import { needsAttention } from '../domain/ref.js';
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
    const pos = s.position ? `${s.position.segments.join(' / ')}${s.position.lastOptional ? '（末段可选）' : ''}` : '（无段位）';
    const fp = s.fingerprint ? (s.fingerprint.fields?.join(' | ') ?? `框架不计算（输入不在条目内：${s.fingerprint.external}）`) : '未声明。各实现会计算出不同的指纹';
    console.log(`${k}\n  前缀 ${s.prefix}_\n  段位 ${pos}\n  指纹 ${fp}\n  条目 ${(await ctx.store.entries(k).read()).length}`);
  }
};

export const cmdSourceAdd: Command = async (root, a) => {
  const locator = need(a, 'locator');
  const segments = all(a, 'segment');
  if (!segments.length) throw new Error('缺少 --segment。原件的 key 段位由实例确定，至少需要能区分同一材料的不同版次。');
  if (!existsSync(locator)) throw new Error(`无法读取 ${locator}。无法取得字节的原件应登记一条人工确认的标识，provenance 为 human。`);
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
    console.log(`同一份材料已登记为 ${r.entry.id}，无需重复登记。`);
    for (const e of r.edges) console.log(`  已核对关系（印刷来源）：${e.from} —supersededBy→ ${e.to}   依据：${e.doc}。上次登记中途失败时，缺少的关系、状态与索引已补齐。`);
    console.log('请继续检查场景 external 契约中的待处理更新与证据依赖；资源已登记不代表外部处理完成。');
    return;
  }
  const d = r.entry.data as { extent: number };
  console.log(`${r.entry.id}\t${r.entry.key}\t字节 sha256 ${r.entry.fingerprint.slice(0, 16)}…\t${d.extent} 字节`);
  if (r.asserts.length) {
    console.log(`  此 kind 可提供 ${r.asserts.join(' / ')} 的设立依据。请参考场景 external 契约，向已授权的提供方提交候选；仅在本地事实库承担维护职责时使用 kg assert。`);
  }
  console.log('  资源登记不代表外部处理完成。请按场景 external 契约检查事实、提及映射和证据依赖，并记录处理状态。');
  for (const e of r.edges) console.log(`  建立关系（印刷来源）：${e.from} —supersededBy→ ${e.to}   依据：${e.doc}`);
};

export const cmdIngest: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await ingest(await openContext(root), { kind, file: readJsonFile<CandidateFile>(need(a, 'from')), extractorVersion: one(a, 'extractor-version'), sourceId: one(a, 'source') });
  console.log(`staging ${r.staged} 条 → ${join(root, '_staging', `${kind}.json`)}\n下一步：resourcify reconcile --kind ${kind}`);
};

export const cmdReconcile: Command = async (root, a) => {
  if (a.flags.has('pending')) return cmdPending(root, a);
  if (a.flags.has('apply')) return cmdApply(root, a);
  const kind = need(a, 'kind');
  const against = one(a, 'against');
  const r = await reconcileStaged(await openContext(root), { kind, against: against ? new FsStore(against) : undefined });
  if (r.report) {
    throw new Blocked(`${r.line}\n\n对账报告：${r.report}\n不写入。无法配对的每一条都需要人工裁定。\n下一步：resourcify reconcile --pending --kind ${kind}`);
  }
  console.log(`${r.line}\n下一步：resourcify validate --kind ${kind}`);
};

const cmdPending: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const p = await pendingOf(await openContext(root), kind);
  console.log(p ? p.rendered : `${kind} 没有待裁定项。`);
};

const cmdApply: Command = async (root, a) => {
  const path = one(a, 'apply');
  if (!path) throw new Error('用法：resourcify reconcile --apply <裁定文件>');
  const r = await applyAdjudication(await openContext(root), readJsonFile<Adjudication>(path));
  console.log(`写入 ${r.applied} 条 · 跳过 ${r.skipped} 条 · 关系共 ${r.relations} 条（闭包已重算）`);
  if (r.rest) console.log(`队列中尚余 ${r.rest} 条。清空队列不是目标。`);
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
  // 只验证「应通过」样本的检查可能永远为真，等于没有检查。
  if (!sides.has('fail')) console.log('\n⚠ 没有任何 fail/ 样本。只验证「应通过」样本的检查可能永远为真，等于没有检查。');
  console.log(`\n${results.length - fail.length} / ${results.length} 通过`);
  return fail.length || !sides.has('fail') ? 1 : 0;
};

export const cmdValidate: Command = async (root, a) => {
  if (a.flags.has('fixtures')) return cmdFixtures(root, a);
  const kind = need(a, 'kind');
  const r = await validateStaged(await openContext(root), kind);
  const where = r.source === 'resolved' ? join(root, '_staging', `${kind}.resolved.json`) : '已写入的条目';
  if (one(a, 'report') === 'json') {
    console.log(JSON.stringify({ kind, source: where, count: r.entries.length, summary: r.summary, findings: r.findings }, null, 2));
  } else {
    console.log(`验收 ${kind} · ${r.entries.length} 条 · 来自 ${where}`);
    if (!r.summary.length) console.log('  全部通过。');
    for (const s of r.summary) console.log(`  ${s.check} ${s.severity === 'error' ? '错误' : '警告'} ×${s.count}\t${s.sample}`);
    // 检查全部通过不等于产物正确：这几项检查测量的是引用完整性，没有一项测量边界是否偏移。
    console.log('\n以下两项检查无法覆盖，需要另行完成：抽样目检（把判定出来的边界叠加回原件核对若干处）、反向检查（产物中是否存在原件中没有的内容）。');
  }
  return r.ok ? 0 : 1;
};

export const cmdCommit: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await commit(await openContext(root), kind);
  console.log(
    `写入 ${r.written} 条${r.kept ? ` + 已注销留档 ${r.kept} 条` : ''} / ${r.shards} 个分片（先清空，再写入）\n` +
      `闭包重算：${r.relations} 条关系\n下一步：resourcify index build --kind ${kind}`,
  );
  console.log('请按场景 external 契约处理本批新增、修订及退役资源的外部更新，保留证据版本与处理回执。');
};

export const cmdIndexBuild: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const r = await indexBuild(await openContext(root), kind);
  console.log(`索引 ${r.indexed} 条 / ${r.shards} 个文件 → ${join(root, kind, 'index')}` + (r.hidden ? `\n已注销的 ${r.hidden} 条不进入索引，仍可按 id 取得` : ''));
};

export const cmdKeystat: Command = async (root, a) => {
  const kind = need(a, 'kind');
  const sample = need(a, 'sample');
  // 样本可以是一个文件，也可以是一个目录。段值的统计需要跨文件进行才有意义。
  const paths = statSync(sample).isDirectory() ? readdirSync(sample).filter((f) => f.endsWith('.json')).sort().map((f) => join(sample, f)) : [sample];
  const records = paths.flatMap((p) => readJsonFile<CandidateFile>(p).records);
  const r = await keystat(await openContext(root), kind, records, all(a, 'candidate-sep').filter(Boolean));
  console.log(`样本 ${r.records} 条 / ${paths.length} 份 · 段值 ${r.values} 个 · 段位 ${r.segments.join(' / ') || '（无）'}`);
  for (const s of r.separators) {
    console.log(`  分隔符 '${s.sep}'\t在段值中出现 ${s.hits} 次\t${s.hits ? '✗ 不可用' : '✓'}${s.hits ? `\t例：${JSON.stringify(s.samples)}` : ''}`);
  }
  console.log(`  位置冲突 ${r.collisions.length} 组${r.collisions.length ? `。段位不足，需补充缺少的段，不应以哈希作为补救手段` : ' ✓'}`);
  for (const [k, n] of r.collisions.slice(0, 10)) console.log(`    ${k}\t×${n}`);
};

/** I4 · 条目与伴随信息在同一个返回中。经由 openRegistry，与所有绑定共用同一条读取路径。 */
export const cmdGet: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error('用法：resourcify get <id> [--version <版本 id>]');
  const v = one(a, 'version');
  const reg = await openRegistry(root);
  const r = v ? await reg.version(id, v) : reg.get(id);
  console.log(JSON.stringify(r, null, 2));
  return 'result' in r ? 2 : 0;
};

/** 一个对象的全部版本。每一版都可以用 get --version 取回。 */
export const cmdHistory: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error('用法：resourcify history <id>');
  const r = await (await openRegistry(root)).history(id);
  console.log(JSON.stringify(r, null, 2));
  return 'result' in r ? 2 : 0;
};

/** 批量读取引用的现状。全部现行、未改过且没有警示时退出码 0，否则退出码 2，供脚本检查文档中的引用。 */
export const cmdResolve: Command = async (root, a) => {
  const refs = a._.slice(1);
  if (!refs.length) throw new Error('用法：resourcify resolve <ref://kind/id?v=版本 id 或 id> … [--as-of <日期>]');
  const r = (await openRegistry(root)).resolve(refs, one(a, 'as-of'));
  console.log(JSON.stringify(r, null, 2));
  return r.some(needsAttention) ? 2 : 0;
};

/** S4 · 现行视图。需要成串内容时由服务方组装，调用方不自行拼接。 */
export const cmdView: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error('用法：resourcify view <容器 id> [--as-of <日期>]');
  const r = (await openRegistry(root)).view(id, one(a, 'as-of'));
  console.log(JSON.stringify(r, null, 2));
  return 'result' in r ? 2 : 0;
};

export type { Args };
