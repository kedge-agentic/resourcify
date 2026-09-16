/**
 * 自述与未归档清单必须严格遵守挂载范围。
 *
 * 范围之外的数量同样是信息：一个受限的调用方不该从别名条数、关系条数或实体个数上察觉到
 * 它看不见的那一侧存在什么。
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { describe as describeRegistry } from '../src/app/describe.js';
import { unfiled } from '../src/app/inbox.js';
import type { Entry } from '../src/domain/entry.js';

const KINDS = {
  open: { prefix: 'opn', position: { segments: ['a'] }, fingerprint: { fields: ['data.text'] } },
  secret: { prefix: 'sec', position: { segments: ['a'] }, fingerprint: { fields: ['data.text'] } },
};
const e = (id: string, kind: string, key: string, sources?: Array<{ sourceId: string }>): Entry => ({ id, key, kind, title: key, fingerprint: `fp-${id}`, ...(sources ? { sources } : {}) });

async function seeded() {
  const store = new MemoryStore(KINDS);
  const ctx = await createContext(store, { now: () => new Date('2026-09-16T10:00:00Z') });
  await store.entries('open').write([e('opn_1', 'open', 'a/1')]);
  await store.entries('secret').write([e('sec_1', 'secret', 'a/1'), e('sec_2', 'secret', 'a/2')]);
  await store.relations.write([{ from: 'opn_1', type: 'supersededBy', to: 'sec_1', provenance: 'human' }]);
  await store.kg.write({ facts: [], entities: [{ id: 'ent_1', name: '范围外实体', aliases: [], provenance: 'human' }] });
  await store.layer.write({
    aliases: [],
    axes: [],
    entrypoints: [{ scenario: '指向范围外', ids: ['sec_1'], provenance: 'human' }],
  });
  await store.nominations.write([{ type: 'entrypoint', at: '2026-09-16', scenario: '也指向范围外', ids: ['sec_2'], evidence: 'm', provenance: 'human' }]);
  return ctx;
}

describe('自述遵守挂载范围', () => {
  it('指向范围外条目的关系不计入', async () => {
    const d = await describeRegistry(await seeded(), { kinds: ['open'] });
    expect(d.relations.total).toBe(0);
  });

  it('指向范围外条目的场景入口与候选不计入', async () => {
    const d = await describeRegistry(await seeded(), { kinds: ['open'] });
    expect(d.layer.entrypoints).toBe(0);
    expect(d.queues.contentNominations).toBe(0);
  });

  it('范围小于全库时不给出实体个数', async () => {
    const limited = await describeRegistry(await seeded(), { kinds: ['open'] });
    expect(limited.facts.entities).toBeNull();
    const full = await describeRegistry(await seeded());
    expect(full.facts.entities).toBe(1);
  });
});

describe('未归档清单遵守挂载范围', () => {
  it('范围外条目收到的警示不能让范围内的原件消失', async () => {
    const ctx = await seeded();
    await ctx.store.entries('open').write([e('opn_1', 'open', 'a/1')]);
    await ctx.store.marks.write({ advisory: [{ id: 'sec_1', text: '范围外的警示', provenance: 'human', evidence: 'opn_1' }] });
    const list = await unfiled(ctx, { kinds: ['open'] });
    expect(list.map((u) => u.entry.id)).toEqual(['opn_1']);
  });
});
