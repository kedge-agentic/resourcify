/**
 * 事实库在 `kinds.json` 中拥有的两项声明：`asserts` 与 `mentions`。
 *
 * 核心把它们当作插件拥有的声明原样保存，不解释、不校验。含义与校验都在这里：
 * - `asserts`：§10.3.2，设立性。只有声明了它的 kind 能够登记事实。
 * - `mentions`：§12.10，哪些资源参与事实变更的反查。该范围由人工设定：设定过窄会漏报，设定过宽会扫描全库。
 *
 * 形状不对时报错，不当作未声明：把一份写错的 `asserts` 当作「没有设立权」，登记会被拒绝而原因看不出来；
 * 把写错的 `mentions` 当作空，反查会漏报而没有任何检查会报告。
 */
import type { Kinds, KindSpec } from '@kedge-agentic/resourcify';

export const FACT_DECLARATIONS = ['asserts', 'mentions'] as const;
export type FactDeclaration = (typeof FACT_DECLARATIONS)[number];

/** 一种 kind 的某项声明。未声明为空数组；形状不对时报错。 */
export function declared(spec: KindSpec | undefined, field: FactDeclaration, kind = '?'): string[] {
  const v = spec?.[field];
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.trim())) {
    throw new Error(`kinds.json 中 '${kind}' 的 ${field} 必须是非空字符串的数组，实际为 ${JSON.stringify(v)}。`);
  }
  return [...v];
}

/** 该 kind 设立哪几类外部事实。未声明即没有设立权。 */
export function assertsOf(kinds: Kinds, kind: string): string[] {
  return declared(kinds.spec(kind), 'asserts', kind);
}

/** 哪几种 kind 参与某一类事实的提及反查。 */
export function mentionKindsFor(kinds: Kinds, attribute: string): string[] {
  return kinds.names().filter((k) => declared(kinds.spec(k), 'mentions', k).includes(attribute));
}

export interface DeclarationReport {
  kind: string;
  asserts: string[];
  mentions: string[];
}

/** 每种 kind 的两项声明，以及形状不对的各处。供 `kg kinds` 呈现。 */
export function declarations(specs: Readonly<Record<string, KindSpec>>): { kinds: DeclarationReport[]; problems: string[] } {
  const problems: string[] = [];
  const read = (kind: string, field: FactDeclaration): string[] => {
    try {
      return declared(specs[kind], field, kind);
    } catch (e) {
      problems.push((e as Error).message);
      return [];
    }
  };
  const kinds = Object.keys(specs).map((kind) => ({ kind, asserts: read(kind, 'asserts'), mentions: read(kind, 'mentions') }));
  return { kinds, problems };
}
