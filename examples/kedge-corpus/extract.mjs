#!/usr/bin/env node
/**
 * 将 book-mcp 的产物转换为框架的候选文件。本脚本属于实例，不属于框架。
 *
 *   node extract.mjs <resources.json 或 figures.json> <sourceId> <kind> > 候选.json
 *
 * 只做形状转换：将 `key` 拆分为段，附加 `sourceId`，按 kind 标注 provenance。
 * 指纹口径位于外部文件的两种（教参正文、练习册切片）原样携带 book-mcp 已经计算的
 * `fingerprint`；框架无法计算这类指纹，由判定规则提交。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [src, sourceId, wantKind, out] = process.argv.slice(2);
const doc = JSON.parse(readFileSync(src, 'utf8'));
const all = doc.resources ?? [];
const recs = wantKind ? all.filter((r) => r.kind === wantKind) : all;
if (!recs.length) throw new Error(`${src} 中没有 kind=${wantKind} 的记录`);
const kind = recs[0].kind;

/** I6 · 来源按字段标注，而不是整条记录一个值。 */
const provenanceOf = (r) => {
  if (kind === 'textbook-figure') {
    return {
      'data.bbox': 'derived',
      ...(r.data?.visual?.src === 'vision' ? { 'data.visual.desc': 'model:per-item' } : {}),
      // 实测误配率为 17 至 27 个百分点的一类；逐条查看为 0 至 1 个百分点，两者相差一个数量级，
      // 而在数据中形态完全相同。不加标注时，下游会把不可信的数据当作可信数据使用。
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
        // 只有 external 口径的 kind 使用该字段；其余 kind 由框架计算，携带的值会被忽略。
        fingerprint: r.fingerprint,
        origin: `${doc.meta?.segment ?? ''}/${doc.meta?.book ?? ''}`,
      })),
    },
    null,
    2,
  ),
);
console.log(`${recs.length} 条 ${kind} → ${out}`);
