#!/usr/bin/env node
/**
 * **这是实例的判据，不是框架的一部分。**
 *
 * 框架只调用它、不看它怎么实现；它认边界的依据是材料上印着的结构标记
 * （`## 第N阶段　X` 与 `N. ` 编号），不是语义相似度，也不是固定长度。
 *
 *   node extract.mjs <材料.md> <sourceId> <stage|step> > 候选.json
 */
import { readFileSync } from 'node:fs';

const [file, sourceId, layer] = process.argv.slice(2);
const text = readFileSync(file, 'utf8');
const 流程 = '跨境退款';

const stages = [];
let cur = null;
for (const raw of text.split('\n')) {
  const st = raw.match(/^##\s*第.阶段[　\s]+(.+?)\s*$/);
  if (st) {
    cur = { 阶段: st[1], steps: [] };
    stages.push(cur);
    continue;
  }
  const step = raw.match(/^(\d+)\.\s+(.+?)\s*$/);
  if (step && cur) cur.steps.push({ 步: step[1].padStart(2, '0'), text: step[2] });
}

const records =
  layer === 'stage'
    ? stages.map((s) => ({
        segments: [流程, s.阶段],
        title: s.阶段,
        data: { steps: s.steps.length },
        sources: [{ sourceId, heading: s.阶段 }],
        provenance: { title: 'printed' },
        origin: file,
      }))
    : stages.flatMap((s) =>
        s.steps.map((t) => ({
          segments: [流程, s.阶段, t.步],
          title: t.text.slice(0, 20),
          data: { text: t.text },
          sources: [{ sourceId, heading: s.阶段 }],
          provenance: { 'data.text': 'printed', title: 'derived' },
          origin: file,
        })),
      );

process.stdout.write(
  JSON.stringify({ kind: layer === 'stage' ? 'sop-stage' : 'sop-step', extractorVersion: `sop-md/1`, records }, null, 2),
);
