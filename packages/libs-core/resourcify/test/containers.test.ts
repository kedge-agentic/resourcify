/**
 * 向上移动：get 的结果附带各级容器，由近及远。
 *
 * 容器只来自 fields 声明：key 前缀上恰好有一条条目，但它的 kind 没有声明以本 kind 为单元的字段，
 * 它就不是容器。挂载范围外的容器不列出。
 */
import { describe, expect, it } from 'vitest';
import type { KindSpec } from '../src/domain/kind.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';
import type { Entry } from '../src/domain/entry.js';

const seg = (n: number) => ({ segments: ['套系', '册', '单元', '章', '节', '序号'].slice(0, n) });
const f = (unit: string) => ({ description: unit, unit, forms: [{ format: 'application/json' }] });
const KINDS: Record<string, KindSpec> = {
  textbook: { prefix: 'edt', position: seg(2), fields: { units: f('textbook-unit') } },
  'textbook-unit': { prefix: 'tbu', position: seg(3), fields: { chapters: f('textbook-chapter') } },
  'textbook-chapter': { prefix: 'tbc', position: seg(4), fields: { sections: f('textbook-section') } },
  'textbook-section': { prefix: 'tbs', position: seg(5), fields: { statements: f('textbook-statement') } },
  'textbook-statement': { prefix: 'tst', position: seg(6) },
  // 没有任何 kind 以它为单元：key 前缀上的条目都不是它的容器。
  note: { prefix: 'nte', position: seg(3) },
};

const e = (id: string, kind: string, key: string): Entry => ({ id, key, kind, title: key.split('/').pop()!, fingerprint: `fp-${id}` });
const ENTRIES: Entry[] = [
  e('edt_1', 'textbook', '生物/七上'),
  e('tbu_1', 'textbook-unit', '生物/七上/U01'),
  e('tbc_1', 'textbook-chapter', '生物/七上/U01/C02'),
  e('tbs_1', 'textbook-section', '生物/七上/U01/C02/S03'),
  e('tst_1', 'textbook-statement', '生物/七上/U01/C02/S03/05'),
  e('nte_1', 'note', '生物/七上/U01'),
];

async function registry(kinds?: string[]) {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store);
  for (const k of Object.keys(KINDS)) await store.entries(k).write(ENTRIES.filter((x) => x.kind === k));
  return openRegistry(ctx, kinds ? { kinds } : {});
}

describe('get 附带各级容器', () => {
  it('由近及远列出节、章、单元、书', async () => {
    const r = (await registry()).get('tst_1');
    if ('result' in r) throw new Error('应当取到');
    expect(r.containers.map((c) => c.id)).toEqual(['tbs_1', 'tbc_1', 'tbu_1', 'edt_1']);
    expect(r.containers[0]).toEqual({ kind: 'textbook-section', id: 'tbs_1', key: '生物/七上/U01/C02/S03', title: 'S03' });
  });

  it('按位置取得时同样附带容器', async () => {
    const r = (await registry()).getByKey('textbook-chapter', '生物/七上/U01/C02');
    if ('result' in r) throw new Error('应当取到');
    expect(r.containers.map((c) => c.id)).toEqual(['tbu_1', 'edt_1']);
  });

  it('前缀上的条目没有以本 kind 为单元的字段时不是容器', async () => {
    const r = (await registry()).get('nte_1');
    if ('result' in r) throw new Error('应当取到');
    expect(r.containers).toEqual([]);
  });

  it('同一位置上的另一种资源不算容器', async () => {
    const r = (await registry()).get('tbc_1');
    if ('result' in r) throw new Error('应当取到');
    expect(r.containers.map((c) => c.id)).not.toContain('nte_1');
  });

  it('挂载范围外的容器不列出', async () => {
    const r = (await registry(['textbook-statement', 'textbook-chapter'])).get('tst_1');
    if ('result' in r) throw new Error('应当取到');
    expect(r.containers.map((c) => c.id)).toEqual(['tbc_1']);
  });
});
