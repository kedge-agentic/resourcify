/**
 * 版本核对的 `changed`：现行记录与引用的那一版相比有何不同。
 * 版本 id 换过不等于记录与引用时不同：正文 A→B→A 之后，持有第一个 A 版本的引用没有需要处理的变化。
 */
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/domain/entry.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { openRegistry } from '../src/app/query.js';
import { needsAttention } from '../src/domain/ref.js';

const KINDS = { 'reg-step': { prefix: 'rst', position: { segments: ['流程', '阶段', '步'] } } };
const A: Entry = { id: 'rst_1', key: 'a/b/1', kind: 'reg-step', title: '第一步', fingerprint: 'fa', data: { text: 'A' } };
const B: Entry = { ...A, fingerprint: 'fb', data: { text: 'B' } };

async function cite(steps: Entry[]) {
  const store = new MemoryStore(KINDS);
  const doc = store.entries('reg-step');
  const versions: string[] = [];
  for (const s of steps) versions.push(...(await doc.write([s])).versions.map((v) => v.version));
  const reg = await openRegistry(await createContext(store));
  const [r] = reg.resolve([`ref://reg-step/rst_1?v=${versions[0]}`]);
  return { r, versions };
}

describe('版本核对：changed 比较的是记录，不是版本 id', () => {
  it('A→B→A：记录与引用时相同，不带 changed，版本 id 仍是现行的', async () => {
    const { r, versions } = await cite([A, B, A]);
    expect(versions).toHaveLength(3);
    expect(r).toMatchObject({ state: 'current', version: versions[2] });
    expect(r.changed).toBeUndefined();
    expect(needsAttention(r)).toBe(false);
  });

  it('A→A′ 只改标题：metadata', async () => {
    const { r, versions } = await cite([A, { ...A, title: '第一步（改）' }]);
    expect(r).toMatchObject({ state: 'current', changed: 'metadata', version: versions[1] });
    expect(needsAttention(r)).toBe(true);
  });

  it('A→B：content', async () => {
    const { r, versions } = await cite([A, B]);
    expect(r).toMatchObject({ state: 'current', changed: 'content', version: versions[1] });
    expect(needsAttention(r)).toBe(true);
  });

  it('A→A′→A：标题改回之后同样不带 changed', async () => {
    const { r } = await cite([A, { ...A, title: '临时标题' }, A]);
    expect(r.changed).toBeUndefined();
  });
});
