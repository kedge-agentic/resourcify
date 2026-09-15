/**
 * 示范语料的判定规则。
 *
 * 判定规则不属于框架，实例各写各的；此处内置一份，仅为使示范语料可以由一条命令建起来。
 * 它识别边界的依据是材料上印刷的结构标记（阶段标题与步骤编号），不是语义相似度，
 * 也不是固定长度。
 *
 * 与 `examples/sop-refund/extract.mjs` 逻辑相同，区别只在于标记的样式由语料参数化，
 * 因此换一种语言的排版习惯不需要改动本文件。
 */
import type { Candidate, CandidateFile } from '../domain/entry.js';
import type { ExtractSpec } from './corpus.js';

export type Layer = 'stage' | 'step';

interface Stage {
  name: string;
  steps: Array<{ no: string; text: string }>;
}

/** 按印刷的结构标记切分：阶段标题开启一个容器，步骤编号归入当前容器。 */
export function splitStages(text: string, spec: ExtractSpec): Stage[] {
  const stageRe = new RegExp(spec.stagePattern);
  const stepRe = new RegExp(spec.stepPattern);
  const stages: Stage[] = [];
  let current: Stage | undefined;
  for (const line of text.split('\n')) {
    const stage = stageRe.exec(line);
    if (stage) {
      current = { name: stage[1], steps: [] };
      stages.push(current);
      continue;
    }
    const step = stepRe.exec(line);
    if (step && current) current.steps.push({ no: step[1].padStart(2, '0'), text: step[2] });
  }
  return stages;
}

/**
 * 产出候选记录。框架负责拼接 key、计算指纹、生成 id，判定规则不自行拼接。
 *
 * 来源按字段记录：步骤正文印在材料上，标题由正文截取得到，因此两者的等级不同。
 */
export function extract(input: { kind: string; text: string; sourceId: string; layer: Layer; origin: string; spec: ExtractSpec }): CandidateFile {
  const { kind, text, sourceId, layer, origin, spec } = input;
  const stages = splitStages(text, spec);
  const records: Candidate[] =
    layer === 'stage'
      ? stages.map((s) => ({
          segments: [spec.process, s.name],
          title: s.name,
          data: { steps: s.steps.length },
          sources: [{ sourceId, heading: s.name }],
          provenance: { title: 'printed' as const },
          origin,
        }))
      : stages.flatMap((s) =>
          s.steps.map((t) => ({
            segments: [spec.process, s.name, t.no],
            title: t.text.slice(0, spec.titleLength),
            data: { text: t.text },
            sources: [{ sourceId, heading: s.name }],
            provenance: { 'data.text': 'printed' as const, title: 'derived' as const },
            origin,
          })),
        );
  return { kind, extractorVersion: spec.extractorVersion, records };
}
