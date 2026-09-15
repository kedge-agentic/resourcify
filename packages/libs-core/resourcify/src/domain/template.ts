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

/** `source add` 直接写入字节 sha256，不经过声明的字段，因此指纹口径声明为 external。 */
const SOURCE: KindSpec = {
  prefix: 'src',
  position: { segments: ['group', 'slug'] },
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
