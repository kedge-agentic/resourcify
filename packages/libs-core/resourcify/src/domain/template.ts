/**
 * 起步模板。`init` 写入的初始类型声明。
 *
 * `source` 不是可选项：任何一份材料都必须能够先登记为原件，否则不匹配现有类型的材料无处安放，
 * 系统也不会记得曾经见过它。`note` 是证据捕获，不是通用笔记：一句话要成为事实的依据，
 * 必须先有身份。
 *
 * 模板写入的声明是起步用的，不是建模的结果。段位只有两段，真实场景几乎都需要经过
 * `model-scenarios` 与 `add-kind` 重新确定。
 */
import type { KindSpec } from './kind.js';

export const TEMPLATES = ['note', 'empty'] as const;
export type TemplateName = (typeof TEMPLATES)[number];

/**
 * 原件。指纹口径声明为 external，因为登记时直接写入字节 sha256，不经过声明的字段。
 *
 * 末段 `captured` 是可选的捕获时刻：手工登记一份既有文档时留空，按文档自身的位置定位；
 * 捕获一句话时填入时刻，因为同一位置上的两次表述是两次事件，需要各自留档。改写一次
 * 就产生一条新的原件，而此前的那一条不动，事实的证据因此始终指得回当时的原文。
 */
const SOURCE: KindSpec = {
  prefix: 'src',
  position: { segments: ['group', 'slug', 'captured'], lastOptional: true },
  fingerprint: { external: '原件的字节 sha256' },
};

const NOTE: KindSpec = {
  prefix: 'note',
  position: { segments: ['group', 'slug'] },
  fingerprint: { fields: ['data.text'] },
};

export function isTemplate(value: string): value is TemplateName {
  return (TEMPLATES as readonly string[]).includes(value);
}

/** `empty` 同样写入 `source`：没有它，连登记一份材料都做不到。 */
export function templateKinds(name: TemplateName): Record<string, KindSpec> {
  return name === 'empty' ? { source: SOURCE } : { source: SOURCE, note: NOTE };
}
