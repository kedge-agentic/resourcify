/**
 * 注册表自述：现在里面有什么。
 *
 * 与定期审计分工不同：`describe` 回答「现在有什么」，审计回答「积压了哪些需要决定的事」。
 * 两者都只读。
 *
 * 自述必须走同一条读取路径，因此挂载范围在这里同样生效：一个只挂载了两种资源的消费方
 * 不应当通过自述看到范围之外的结构。
 */
import { buildClosure } from '../domain/companion.js';
import { fingerprintVersionOf, type Manifest } from '../domain/manifest.js';
import { openRegistry, type Scope } from './query.js';
import { unfiled as unfiledOf } from './inbox.js';
import type { Context } from './context.js';

export interface KindReport {
  kind: string;
  prefix: string;
  segments: string[];
  lastOptional: boolean;
  /** 指纹口径：参与计算的字段，或者框架不计算时的说明。 */
  fingerprint: { fields: string[] } | { external: string } | null;
  conflictPolicy: 'latest-effective' | 'none';
  asserts: string[];
  mentions: string[];
  /** 声明了哪些字段。非空时，这种 kind 的每条条目都是一个被描述的资源，用 `describe <id>` 查看。 */
  fields: string[];
  entries: number;
  indexFiles: number;
}

export interface Description {
  root: string;
  manifest?: Manifest;
  fingerprintVersion: number;
  kinds: KindReport[];
  entries: number;
  relations: { supersededBy: number; correctedBy: number; conflictsWith: number; total: number; closureConsistent: boolean };
  /** 哪些 kind 设立事实、哪些参与反查，是最容易看不见而出错代价最高的一处配置。 */
  /** `entities` 在挂载范围小于全库时为 `null`：实体不带 kind，给出数字就泄露了范围外的规模。 */
  facts: { enabled: boolean; total: number; active: number; entities: number | null; asserters: string[]; mentioners: string[] };
  layer: { aliases: number; axes: number; entrypoints: number; adopted: number };
  coverage: { scenarios: number; covered: number; notCovered: number };
  queues: { pending: number; contentNominations: number; factNominations: number };
  misses: number;
  /** 已登记为原件但尚未产生派生条目的材料。只代表「零派生产物」，不是完整性检查。 */
  unfiled: { count: number; ids: string[] };
}

export async function describe(ctx: Context, scope: Scope = {}): Promise<Description> {
  const { store, kinds } = ctx;
  const reg = await openRegistry(ctx, scope);
  const [manifest, relations, closure, coverage, layer, adopted, contentNominations, misses, facts, factQueue] = await Promise.all([
    store.manifest.read(),
    store.relations.read(),
    store.closure.read(),
    store.coverage.read(),
    store.layer.read(),
    store.adopted.read(),
    store.nominations.read(),
    store.misses.read(),
    reg.facts(),
    reg.nominations(),
  ]);

  const mounted = Object.keys(reg.mounted);
  const kindReports = await Promise.all(
    mounted.map(async (kind): Promise<KindReport> => {
      const spec = reg.mounted[kind];
      const files = await reg.indexFiles(kind);
      return {
        kind,
        prefix: spec.prefix,
        segments: spec.position ? [...spec.position.segments] : [],
        lastOptional: !!spec.position?.lastOptional,
        fingerprint: spec.fingerprint ? (spec.fingerprint.fields ? { fields: [...spec.fingerprint.fields] } : { external: spec.fingerprint.external as string }) : null,
        conflictPolicy: spec.conflictPolicy ?? 'none',
        asserts: spec.asserts ? [...spec.asserts] : [],
        mentions: spec.mentions ? [...spec.mentions] : [],
        fields: Object.keys(spec.fields ?? {}),
        entries: reg.entries.filter((e) => e.kind === kind).length,
        indexFiles: files?.length ?? 0,
      };
    }),
  );

  // 两端都要在范围内。只看 from 时，一条指向范围外条目的关系仍会被计入，
  // 调用方据此就能察觉那一侧的存在。
  const inScope = relations.filter((r) => mounted.includes(kinds.kindOf(r.from) ?? '') && mounted.includes(kinds.kindOf(r.to) ?? ''));
  const visible = (id: unknown): boolean => typeof id === 'string' && mounted.includes(kinds.kindOf(id) ?? '');
  const count = (type: string) => inScope.filter((r) => r.type === type).length;
  const pending = (await Promise.all(mounted.map(async (k) => ((await store.pending(k).read())?.items.length ?? 0)))).reduce((a, b) => a + b, 0);
  // 与 inbox 共用同一个查询：自述与清单对不上会让使用者无从判断该信哪一个。
  const waiting = await unfiledOf(ctx, scope);

  return {
    root: store.root,
    ...(manifest ? { manifest } : {}),
    fingerprintVersion: fingerprintVersionOf(manifest),
    kinds: kindReports,
    entries: reg.entries.length,
    relations: {
      supersededBy: count('supersededBy'),
      correctedBy: count('correctedBy'),
      conflictsWith: count('conflictsWith'),
      total: inScope.length,
      // 闭包是派生物，与关系不一致意味着有一次写入没有重算。这是检查得出来的，不必依赖记忆。
      closureConsistent: JSON.stringify(closure) === JSON.stringify(buildClosure(relations)),
    },
    facts: {
      enabled: facts.length > 0,
      total: facts.length,
      active: facts.filter((f) => f.status === 'active').length,
      // 实体不带 kind，无法按范围过滤；只在范围覆盖全库时才报告，否则不给出一个会泄露规模的数字。
      entities: mounted.length === Object.keys(kinds.toJSON()).length ? (await store.kg.read()).entities.length : null,
      asserters: mounted.filter((k) => (reg.mounted[k].asserts ?? []).length),
      mentioners: mounted.filter((k) => (reg.mounted[k].mentions ?? []).length),
    },
    // 入口层与候选都指向 id，因此按 id 所属的资源种类过滤。指向范围外条目的别名与场景入口
    // 本身就是那一侧存在的证据，不能计入。
    layer: {
      aliases: layer.aliases.length,
      axes: layer.axes.filter((a) => Object.values(a.values).flat().some(visible)).length,
      entrypoints: layer.entrypoints.filter((e) => e.ids.some(visible)).length,
      adopted: adopted.filter((n) => (n.type === 'alias' ? true : n.type === 'entrypoint' ? n.ids.some(visible) : Object.values(n.values).flat().some(visible))).length,
    },
    coverage: {
      scenarios: coverage.scenarios.length,
      covered: coverage.scenarios.filter((s) => s.covered).length,
      notCovered: coverage.scenarios.filter((s) => !s.covered).length,
    },
    queues: { pending, contentNominations: contentNominations.filter((n) => (n.type === 'alias' ? true : n.type === 'entrypoint' ? n.ids.some(visible) : Object.values(n.values).flat().some(visible))).length, factNominations: factQueue.length },
    misses: misses.length,
    unfiled: { count: waiting.length, ids: waiting.map((u) => u.entry.id) },
  };
}
