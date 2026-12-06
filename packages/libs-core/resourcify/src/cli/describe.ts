/** 注册表自述的渲染。结构由 `app/describe.ts` 计算，这一层只负责呈现。 */
import { describe as describeRegistry, type Description } from '../app/describe.js';
import type { FieldListing, NotDescribed, ResourceDescription } from '../domain/fields.js';
import type { Unreachable } from '../app/query.js';
import { openContext, openRegistry } from '../open.js';
import { all, kindsFlag, one, type Command } from './args.js';

const fp = (f: Description['kinds'][number]['fingerprint']): string =>
  f === null ? '未声明。各实现会计算出不同的指纹' : 'fields' in f ? f.fields.join(' | ') : `框架不计算（${f.external}）`;

function render(d: Description): string {
  const L: string[] = [];
  L.push(`注册表：${d.root}`);
  L.push(`指纹算法：第 ${d.fingerprintVersion} 版${d.manifest ? '' : '（无清单，按第 1 版处理）'}`);
  L.push(`条目：${d.entries} 条 · 资源种类 ${d.kinds.length} 种`, '');

  for (const k of d.kinds) {
    L.push(`${k.kind}`);
    L.push(`  前缀 ${k.prefix}_   段位 ${k.segments.join(' / ') || '（无段位）'}${k.lastOptional ? '（末段可选）' : ''}`);
    L.push(`  指纹 ${fp(k.fingerprint)}`);
    L.push(`  条目 ${k.entries} 条   索引 ${k.indexFiles} 个文件   冲突策略 ${k.conflictPolicy}`);
    if (k.asserts.length) L.push(`  设立事实：${k.asserts.join('、')}`);
    if (k.mentions.length) L.push(`  参与反查：${k.mentions.join('、')}`);
    if (k.fields.length) L.push(`  字段：${k.fields.join('、')}（每条条目是一个资源，用 resourcify describe <id> 查看）`);
  }

  L.push('', `关系：${d.relations.total} 条（取代 ${d.relations.supersededBy} · 更正 ${d.relations.correctedBy} · 冲突 ${d.relations.conflictsWith}）`);
  if (!d.relations.closureConsistent) L.push('  闭包与关系不一致。请运行 resourcify reconcile --apply 或 commit 重算。');

  L.push(
    `事实库：${d.facts.enabled ? `${d.facts.active} 条现行 / 共 ${d.facts.total} 条 · 实体 ${d.facts.entities} 个` : '尚未启用'}`,
    `  设立方 ${d.facts.asserters.join('、') || '无'}   反查范围 ${d.facts.mentioners.join('、') || '无'}`,
  );
  L.push(`入口层：别名 ${d.layer.aliases} · 轴 ${d.layer.axes} · 场景入口 ${d.layer.entrypoints}（已采纳的候选 ${d.layer.adopted} 条）`);
  L.push(
    d.coverage.scenarios
      ? `覆盖声明：${d.coverage.scenarios} 个场景（覆盖 ${d.coverage.covered} · 不覆盖 ${d.coverage.notCovered}）`
      : '覆盖声明：空。空结果一律报 not-found，无法判定 not-covered。',
  );
  L.push(`队列：待裁定 ${d.queues.pending} · 内容候选 ${d.queues.contentNominations} · 事实候选 ${d.queues.factNominations}`);
  L.push(`未命中记录：${d.misses} 条`);
  L.push(`未归档材料：${d.unfiled.count} 份${d.unfiled.count ? `（${d.unfiled.ids.slice(0, 5).join(' ')}${d.unfiled.count > 5 ? ' …' : ''}）` : ''}`);
  if (d.unfiled.count) L.push('  该统计只代表「零派生产物」，不是完整性检查：部分抽取与错误抽取都不在其中。');
  return L.join('\n');
}

function renderResource(d: ResourceDescription): string {
  const L: string[] = [`${d.title}`, `  ${d.kind}  ${d.id}  ${d.key}`, ''];
  for (const [name, f] of Object.entries(d.fields)) {
    const n = 'count' in f ? `${f.count} 个单元` : '单元种类不在挂载范围内';
    L.push(`${name}\t${f.description}`);
    L.push(`  单元 ${f.unit}   ${n}   形式 ${f.forms.map((x) => `${x.format}${x.content ? ` @ ${x.content}` : ''}${x.derived ? '（派生）' : ''}`).join('，')}${f.granularity.length ? `   粒度 ${f.granularity.join(' / ')}` : ''}${f.locator ? `   定位 ${f.locator}` : ''}`);
  }
  return L.join('\n');
}

/** `describe <id>`：一个资源的描述。取不到或该 kind 没有声明字段时退出码 2，输出带类型的结果。 */
async function describeOne(root: string, id: string, a: Parameters<Command>[1]): Promise<number> {
  const kinds = kindsFlag(a);
  const r: ResourceDescription | NotDescribed | Unreachable = (await openRegistry(root, kinds ? { kinds } : {})).describe(id);
  const json = one(a, 'json') !== undefined || a.flags.has('json');
  if ('result' in r) {
    console.log(JSON.stringify(r, null, 2));
    if (r.result === 'not-described') console.log(`${r.kind} 没有在 kinds.json 中声明 fields，这条条目不是被描述的资源。用 resourcify get ${r.id} 取得条目本身。`);
    return 2;
  }
  console.log(json ? JSON.stringify(r, null, 2) : renderResource(r));
  return 0;
}

export const cmdDescribe: Command = async (root, a) => {
  if (a._[1]) return describeOne(root, a._[1], a);
  const kinds = kindsFlag(a);
  const d = await describeRegistry(await openContext(root), kinds ? { kinds } : {});
  console.log(one(a, 'json') !== undefined || a.flags.has('json') ? JSON.stringify(d, null, 2) : render(d));
};

const intFlag = (a: Parameters<Command>[1], name: string): number | undefined => {
  const v = one(a, name);
  return v === undefined ? undefined : Number(v);
};

/** `list <资源 id> <字段>`：字段下的单元，只含 id、key、标题。取不到时退出码 2，输出带类型的结果。 */
export const cmdList: Command = async (root, a) => {
  const [, id, field] = a._;
  if (!id || !field) throw new Error('用法：resourcify list <资源 id> <字段> [--offset n] [--limit n]。字段名见 resourcify describe <资源 id>');
  const kinds = kindsFlag(a);
  const r = (await openRegistry(root, kinds ? { kinds } : {})).list(id, field, { offset: intFlag(a, 'offset'), limit: intFlag(a, 'limit') });
  if ('result' in r) {
    console.log(JSON.stringify(r, null, 2));
    return 2;
  }
  if (a.flags.has('json')) {
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }
  const l: FieldListing = r;
  const L = [`${l.field}（${l.unit}）  第 ${l.total ? l.offset + 1 : 0}–${l.offset + l.items.length} 个，共 ${l.total} 个`];
  for (const x of l.items) L.push(`${x.id}\t${x.key}\t${x.title}`);
  if (l.offset + l.items.length < l.total) L.push(`还有更多：--offset ${l.offset + l.items.length}`);
  console.log(L.join('\n'));
  return 0;
};
