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
import type { Entry } from '../domain/entry.js';
import { openRegistry, type Scope } from './query.js';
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
  facts: { enabled: boolean; total: number; active: number; entities: number; asserters: string[]; mentioners: string[] };
  layer: { aliases: number; axes: number; entrypoints: number; adopted: number };
  coverage: { scenarios: number; covered: number; notCovered: number };
  queues: { pending: number; contentNominations: number; factNominations: number };
  misses: number;
  /** 已登记为原件但尚未产生派生条目的材料。只代表「零派生产物」，不是完整性检查。 */
  unfiled: { count: number; ids: string[] };
}

/** 原件没有 `sources`，派生条目一定有（验收的 V05 要求）。据此区分，不依赖 kind 的命名。 */
const isOriginal = (e: Entry): boolean => !e.sources?.length;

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
        entries: reg.entries.filter((e) => e.kind === kind).length,
        indexFiles: files?.length ?? 0,
      };
    }),
  );

  const inScope = relations.filter((r) => mounted.includes(kinds.kindOf(r.from) ?? ''));
  const count = (type: string) => inScope.filter((r) => r.type === type).length;
  const pending = (await Promise.all(mounted.map(async (k) => ((await store.pending(k).read())?.items.length ?? 0)))).reduce((a, b) => a + b, 0);
  // 被引用有两种形态：产出了派生条目，或者充当了事实与警示的证据。任免通知一类的材料
  // 只做后者，它不产生任何条目，但它已经完成了自己的用途，不属于未归档。
  const marks = await store.marks.read();
  const referenced = new Set([
    ...reg.entries.flatMap((e) => (e.sources ?? []).map((s) => s.sourceId)),
    ...facts.map((f) => f.evidence),
    ...(marks.advisory ?? []).map((adv) => adv.evidence).filter((v): v is string => !!v),
  ]);
  // 已注销的原件不算未归档：它或者被新一次捕获取代，或者由人明确废止，两种都已有结论。
  const status = marks.status ?? {};
  const unfiled = reg.entries.filter((e) => isOriginal(e) && !referenced.has(e.id) && status[e.id] !== 'retired');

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
      entities: (await store.kg.read()).entities.length,
      asserters: mounted.filter((k) => (reg.mounted[k].asserts ?? []).length),
      mentioners: mounted.filter((k) => (reg.mounted[k].mentions ?? []).length),
    },
    layer: { aliases: layer.aliases.length, axes: layer.axes.length, entrypoints: layer.entrypoints.length, adopted: adopted.length },
    coverage: {
      scenarios: coverage.scenarios.length,
      covered: coverage.scenarios.filter((s) => s.covered).length,
      notCovered: coverage.scenarios.filter((s) => !s.covered).length,
    },
    queues: { pending, contentNominations: contentNominations.length, factNominations: factQueue.length },
    misses: misses.length,
    unfiled: { count: unfiled.length, ids: unfiled.map((e) => e.id) },
  };
}
