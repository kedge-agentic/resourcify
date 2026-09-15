#!/usr/bin/env node
/**
 * book-mcp 的产物 → 框架的候选文件。**这个脚本属于实例，不属于框架。**
 *
 *   node extract.mjs <resources.json 或 figures.json> <sourceId> <kind> > 候选.json
 *
 * 只做形状转换：把 `key` 拆回段、把 `sourceId` 挂上、按 kind 标 provenance。
 * 指纹口径在外部文件里的那两种（教参正文、练习册切片），把 book-mcp 已经算好的
 * `fingerprint` 原样带过来 —— 框架算不了那种，判据交。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [src, sourceId, wantKind, out] = process.argv.slice(2);
const doc = JSON.parse(readFileSync(src, 'utf8'));
const all = doc.resources ?? [];
const recs = wantKind ? all.filter((r) => r.kind === wantKind) : all;
if (!recs.length) throw new Error(`${src} 里没有 kind=${wantKind} 的记录`);
const kind = recs[0].kind;

/** I6 · 来源随字段走，不是整条一个值。 */
const provenanceOf = (r) => {
  if (kind === 'textbook-figure') {
    return {
      'data.bbox': 'derived',
      ...(r.data?.visual?.src === 'vision' ? { 'data.visual.desc': 'model:per-item' } : {}),
      // 实测误配率 17–27% 的那一档 —— 与逐条查看的 0–1% 差一个数量级，
      // 而它们在数据里长得一模一样。不标出来，下游会把不可信的当可信的用。
      ...(r.data?.descSource === 'transcript' ? { description: 'model:page-transcription' } : {}),
    };
  }
  if (kind === 'answer-zone') return { 'data.bbox': r.data?.bboxSource === 'cutout' ? 'derived' : 'human', 'data.zoneType': 'derived' };
  if (kind === 'workbook-figure') return { 'data.ref': 'derived' };
  if (kind === 'teacher-guide-section') return { title: 'printed', 'data.level': 'derived' };
  return {};
};

writeFileSync(
  out,
  JSON.stringify(
    {
      kind,
      extractorVersion: doc.meta?.extractorVersion ?? 'book-mcp/unknown',
      records: recs.map((r) => ({
        segments: r.key.split('/'),
        title: r.title,
        description: r.description,
        data: r.data,
        sources: (r.sources ?? []).map((s) => ({ sourceId, ...s })),
        provenance: provenanceOf(r),
        // 只有 external 口径的 kind 用得上；其余框架自己算，带了也会被忽略。
        fingerprint: r.fingerprint,
        origin: `${doc.meta?.segment ?? ''}/${doc.meta?.book ?? ''}`,
      })),
    },
    null,
    2,
  ),
);
console.log(`${recs.length} 条 ${kind} → ${out}`);
