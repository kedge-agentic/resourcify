/**
 * The model-facing tools: the read path, plus the proposal surface.
 *
 * An agent never writes directly. It submits a proposal whose every item comes from a closed set of
 * change modes; each item is re-checked against current state before it is applied, and only the
 * mechanical modes (a new item, a revision of one, a fact whose conditions hold) apply without a
 * person. Everything that needs judgement waits in the proposal.
 *
 * **`by: 'agent'` is hardcoded here and is not an argument.** Auto-acceptance depends on the
 * producer, so letting a caller claim to be human would hand it the one switch that bypasses
 * adjudication.
 *
 * Every call reopens the registry through the same read path the CLI, REST and MCP use, so the
 * companion information cannot go missing here.
 *
 * Core tools are always registered. A plugin's tools are registered only when the registry's
 * manifest (`resourcify.json`, `plugins`) declares that plugin; see `PLUGIN_TOOLS`. The plugin's
 * share of describe, inbox and audit is merged under the same condition.
 */
import type { Context } from '@deepseek-ai/cordis';
import { defineTool, type InferValue, type JsonValueSchemaSpec } from '@deepseek-ai/dsh-tools';
import {
  audit,
  describeRegistry,
  isIsoDate,
  unfiled,
  type Context as RegistryContext,
  type Registry,
} from '@kedge-agentic/resourcify';
import { describeFacts, factAudit, factUses, isNomination, nominationInScope, openFacts, type Nominated } from '@kedge-agentic/resourcify-facts';
import { describeFindability, findabilityAudit, openFindability } from '@kedge-agentic/resourcify-findability';
import { getProposal, listProposals, propose, type DraftItem } from '@kedge-agentic/resourcify-proposals';
import type { PluginName } from './plugins.js';

/** dsh 的 JSON 值类型，通过其导出的推断类型取得，不直接依赖 dsh-util-values。 */
type JsonValue = InferValue<JsonValueSchemaSpec>;

/** Every tool this bundle can register. Which of them are registered depends on the declared plugins. */
export const TOOL_NAMES = [
  'resourcify_find',
  'resourcify_get',
  'resourcify_view',
  'resourcify_history',
  'resourcify_resolve',
  'resourcify_current_value',
  'resourcify_nominate',
  'resourcify_describe',
  'resourcify_list',
  'resourcify_inbox',
  'resourcify_proposals',
  'resourcify_propose',
  'resourcify_audit',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/** Tools that belong to a plugin. Every other name in `TOOL_NAMES` is a core tool, always registered. */
export const PLUGIN_TOOLS: Record<PluginName, readonly ToolName[]> = {
  findability: ['resourcify_find'],
  facts: ['resourcify_current_value', 'resourcify_nominate'],
  proposals: ['resourcify_proposals', 'resourcify_propose'],
};

/** The tool names registered for a set of declared plugins, in `TOOL_NAMES` order. */
export function toolNames(plugins: ReadonlySet<PluginName>): ToolName[] {
  const off = new Set(Object.entries(PLUGIN_TOOLS).flatMap(([p, names]) => (plugins.has(p as PluginName) ? [] : names)));
  return TOOL_NAMES.filter((n) => !off.has(n));
}

const json = (v: unknown): JsonValue => v as JsonValue;
const OUTPUT = {
  schema: { type: 'json' } as const,
  render: (_args: unknown, value: JsonValue) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
};
const NOT_FOUND_NOTE = 'Coverage is never complete: a missing fact does not mean the fact did not change.';

function checkAsOf(asOf: string | undefined): string | undefined {
  if (asOf !== undefined && !isIsoDate(asOf)) throw new Error(`asOf must be a valid YYYY-MM-DD date, got ${JSON.stringify(asOf)}`);
  return asOf;
}

export function registerTools(ctx: Context, open: () => Promise<Registry>, openCtx: () => Promise<RegistryContext>, scope: { kinds?: string[] } = {}, plugins: ReadonlySet<PluginName> = new Set()): void {
  // 事实库在插件中。范围判断仍由 openRegistry 完成，事实视图只用它的结果。
  const withFacts = async () => {
    const [c, reg] = await Promise.all([openCtx(), open()]);
    return { ctx: c, reg, facts: openFacts(c, reg) };
  };
  // 插件没有声明时，它的工具不注册，它在自述、未归档清单与审计中的那一部分也不出现。
  const on = new Set<string>(toolNames(plugins));
  const tools = { register: (d: Parameters<Context['tools']['register']>[0]) => (on.has(d.name) ? ctx.tools.register(d) : undefined) };
  const uses = async (c: RegistryContext, reg: Registry) => (plugins.has('facts') ? await factUses(c, reg) : {});
  const extras = async (c: RegistryContext, reg: Registry, what: 'describe' | 'audit') => ({
    ...(plugins.has('facts') ? { facts: what === 'describe' ? await describeFacts(c, reg) : await factAudit(c, reg) } : {}),
    ...(plugins.has('findability') ? { findability: what === 'describe' ? await describeFindability(c, reg) : await findabilityAudit(c, reg) } : {}),
  });
  tools.register(defineTool({
    name: 'resourcify_find',
    description:
      'Find candidate resource ids from the task in the user\'s own words. Tries scenario entrypoints, aliases and topic axes before the index. '
      + 'An `empty` result is final: `not-covered` means this registry does not cover the question, `not-found` means it should but nothing matched. Never answer from model knowledge instead.',
    parameters: { purpose: { type: 'string', required: true, description: 'The task as the user phrased it.' } },
    output: OUTPUT,
    async execute(args) {
      const { ctx: c, reg } = await withFacts();
      return json(await openFindability(c, reg).find(args.purpose, { log: true }));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_get',
    description:
      'Read one resource by id together with its companion: status, validity, supersededBy (already the end of the chain), correctedBy, conflictsWith, advisory. containers lists the enclosing resources, nearest first: get one of them to move up, describe/list to move down. '
      + 'Act on the companion before the text. `out-of-scope` means the id exists but not in this mount scope; `not-found` means it does not exist.',
    parameters: { id: { type: 'string', required: true, description: 'A resource id such as sop_01M1...' } },
    output: OUTPUT,
    async execute(args) {
      return json((await open()).get(args.id));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_history',
    description:
      'Without version: every version of one resource, oldest first (version id, time, scope added/content/metadata). With version: the full record of that version, as it was when cited. '
      + 'Versions are immutable; a cited version can always be read back. `version-not-found` means the id is not a version of this resource.',
    parameters: {
      id: { type: 'string', required: true, description: 'A resource id.' },
      version: { type: 'string', description: 'A version id such as ver_01M1...' },
    },
    output: OUTPUT,
    async execute(args) {
      const reg = await open();
      return json(args.version ? await reg.version(args.id, args.version) : await reg.history(args.id));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_resolve',
    description:
      'Check the references cited in a document in one call. Each ref is ref://<kind>/<id>?v=<version id> or a bare id (an older ref may carry a fingerprint in v). '
      + 'Every result has one state: current, superseded (follow supersededBy; if successors or cycle is given instead, report it and do not choose one), retired (no replacement), not-found, or out-of-scope. '
      + '`pendingSuccessor` (only with asOf) on a current entry names a successor that is not yet effective on that date; `pendingRetirement` (only with asOf) gives the date a withdrawal with no successor takes effect. `conflict` means the entry contradicts another one: report both sides, do not choose one. '
      + '`version` is the current version id. `changed` means the current record differs from the cited version: `content` (the text differs) or `metadata` (title, sources or provenance differ, the text does not); without `changed` the record matches the cited version even if `version` is a newer id; read the cited version back with resourcify_history. '
      + '`versionNotFound` means the cited version is not in this resource\'s history: report it, do not treat the ref as unchanged. '
      + '`inherited.via` means the entry was not replaced one-to-one: its container was replaced as a whole. `advisory` reports a change outside the material, such as a person it names: the entry is still current, but tell the author.',
    parameters: {
      refs: { type: 'array', required: true, description: 'ref://<kind>/<id>?v=<version id> or bare ids.', items: { type: 'string' } },
      asOf: { type: 'string', description: 'YYYY-MM-DD, effective date only. Omit it to read without regard to dates.' },
    },
    output: OUTPUT,
    async execute(args) {
      if (!args.refs.length || !args.refs.every((r) => typeof r === 'string')) throw new Error('refs must be a non-empty array of strings.');
      return json((await open()).resolve(args.refs as string[], checkAsOf(args.asOf)));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_view',
    description:
      'The current view of a container (a stage, a section, a document) at a date: its direct children with supersession applied, '
      + 'not-yet-effective and retired-without-successor children removed and listed under `removed`. Use this instead of assembling children yourself.',
    parameters: {
      containerId: { type: 'string', required: true, description: 'The container resource id.' },
      asOf: { type: 'string', description: 'YYYY-MM-DD, effective date only; it does not reconstruct historical text. Omit it to read without regard to dates.' },
    },
    output: OUTPUT,
    async execute(args) {
      return json((await open()).view(args.containerId, checkAsOf(args.asOf)));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_current_value',
    description:
      'The current value of a fact (subject + attribute) at a date from the local fact store, with validity and evidence. Only facts whose evidence is in this mount scope are visible. '
      + 'Does not call external providers. A `not-found` result leaves the dependent conclusion unresolved.',
    parameters: {
      subject: { type: 'string', required: true, description: 'The fact subject, e.g. a role or an entity id.' },
      attribute: { type: 'string', required: true, description: 'The attribute, e.g. role-holder.' },
      asOf: { type: 'string', description: 'YYYY-MM-DD, effective date only. Omit it to read without regard to dates.' },
    },
    output: OUTPUT,
    async execute(args) {
      const f = await (await withFacts()).facts.currentValue(args.subject, args.attribute, checkAsOf(args.asOf));
      return json(f ? { value: f.value, from: f.from, to: f.to, evidence: f.evidence, provenance: f.provenance } : { result: 'not-found', subject: args.subject, attribute: args.attribute, note: NOT_FOUND_NOTE });
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_nominate',
    description:
      'Propose facts, entity links, or advisories for human review. Each item needs `n` (type fact | entity-link | advisory), a written `basis`, and an `evidence` resource id in this mount scope. '
      + 'Nominations enter a queue; they are not decisions and do not change any resource.',
    parameters: {
      nominations: {
        type: 'array',
        required: true,
        description: 'Items shaped like { n, basis, evidence, provenance? }. provenance defaults to model:per-item.',
        items: { type: 'json' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const items = args.nominations.map((item) => (item && typeof item === 'object' ? { provenance: 'model:per-item', ...(item as object) } : item));
      if (!items.length || !items.every(isNomination)) throw new Error('Every nomination needs a valid type, fields, dates, a written basis, an evidence id, and a provenance from the closed list.');
      const { reg, facts } = await withFacts();
      const valid = items as Omit<Nominated, 'at'>[];
      if (!valid.every((item) => nominationInScope(item, reg.evidenceIds))) throw new Error('Nomination evidence or advisory target is not in this mount scope.');
      return json({ ...(await facts.nominate(valid)), note: 'Queued for review. Not a decision.' });
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_describe',
    description:
      'What this registry contains: storage and fingerprint version, every kind with its key segments, fingerprint rule and entry count, relation counts, the content queue depth and unfiled material; the fact store (facts plugin) and the entry layer with the coverage declaration (findability plugin) only when the registry declares them. '
      + 'Ask this first when the registry is unfamiliar, rather than guessing from search results. Respects the mount scope: kinds outside it do not appear. '
      + 'Pass id to describe one resource instead (for example a textbook): each field it offers, with description, unit kind, granularity, format, locator scheme and unit count. '
      + 'A field whose unit kind is outside the mount scope is marked out-of-scope instead of counted; a kind without declared fields returns not-described.',
    parameters: { id: { type: 'string', description: 'A resource id; omit for the registry description' } },
    output: OUTPUT,
    async execute(args) {
      if (args.id) return json((await open()).describe(args.id));
      const [c, reg] = await Promise.all([openCtx(), open()]);
      return json({ ...(await describeRegistry(c, scope, await uses(c, reg))), ...(await extras(c, reg, 'describe')) });
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_list',
    description:
      'Units of one field of a resource, sorted by key: id, key and title only, no body. Read field names from resourcify_describe with id first; fetch a unit with resourcify_get. '
      + 'total equals the count in the description. An unknown field returns no-such-field with the declared field names; a field whose unit kind is outside the mount scope returns out-of-scope.',
    parameters: {
      id: { type: 'string', required: true, description: 'The resource id.' },
      field: { type: 'string', required: true, description: 'A field name from resourcify_describe.' },
      offset: { type: 'integer', description: 'Defaults to 0.' },
      limit: { type: 'integer', description: 'Defaults to 50, at most 500.' },
    },
    output: OUTPUT,
    async execute(args) {
      return json((await open()).list(args.id, args.field, { offset: args.offset, limit: args.limit }));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_inbox',
    description:
      'Material registered as an original that has produced no derived entries yet. It means "zero derived output" and is not a completeness check: partial extraction and wrong-but-complete extraction do not show up here.',
    parameters: {},
    output: OUTPUT,
    async execute() {
      const [c, reg] = await Promise.all([openCtx(), open()]);
      const list = await unfiled(c, scope, await uses(c, reg));
      return json({ count: list.length, items: list.map((u) => ({ id: u.entry.id, key: u.entry.key, waiting: u.waiting })) });
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_audit',
    description:
      'What has piled up that needs a decision: unfiled material clustered by shape, positions where the key segments cannot tell editions apart, and kinds that exercise none of the framework\'s mechanisms; recurring misses and coverage gaps (findability plugin) and facts past their validity but still marked current (facts plugin) only when the registry declares them. '
      + 'A cluster seen only once is held rather than reported: one sample cannot establish stable segments. Read-only.',
    parameters: {},
    output: OUTPUT,
    async execute() {
      const [c, reg] = await Promise.all([openCtx(), open()]);
      return json({ ...(await audit(c, scope, await uses(c, reg))), ...(await extras(c, reg, 'audit')) });
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_proposals',
    description: 'Open proposals: changes that could not be decided mechanically and are waiting for a person. Pass an id to read one in full.',
    parameters: { id: { type: 'string', description: 'A proposal id such as prop_01M2... Omit to list all open proposals.' } },
    output: OUTPUT,
    async execute(args) {
      const c = await openCtx();
      if (args.id) {
        const one = await getProposal(c, args.id, scope);
        if (!one) throw new Error(`Proposal ${args.id} is not open. Closed proposals are archived under _decisions/.`);
        return json(one);
      }
      return json(await listProposals(c, scope));
    },
  }));

  tools.register(defineTool({
    name: 'resourcify_propose',
    description:
      'Submit a change proposal. Every item needs a `mode` from the closed set (add, revise, supersede, correct, retire, conflict, advise, assert-fact, link-entity, alias, axis, entrypoint, declare-kind, migrate-kind, out-of-coverage) and a `payload`. '
      + 'Record `base` (the fingerprint or current value the item was written against) so a stale item is refused instead of overwriting someone else\'s edit. '
      + 'Mechanical items apply at once; supersede, correct, retire, conflict, advise, entity links and entry-layer items always wait for a person, whatever provenance they claim. Stop and report anything that fits no mode rather than forcing it into the nearest one.',
    parameters: {
      items: {
        type: 'array',
        required: true,
        description: 'Items shaped like { mode, payload, why?, dependsOn?, base? }. dependsOn holds 1-based indexes within this proposal.',
        items: { type: 'json' },
      },
      prompt: { type: 'string', description: 'The request in the user\'s own words, kept for review.' },
    },
    output: OUTPUT,
    async execute(args) {
      const ok = (i: JsonValue): boolean => !!i && typeof i === 'object' && !Array.isArray(i) && typeof (i as Record<string, unknown>).mode === 'string';
      if (!args.items.length || !args.items.every(ok)) throw new Error('Every item needs a `mode` from the closed set and a `payload` object.');
      const items = args.items as unknown as DraftItem[];
      // `by` is fixed to 'agent': auto-acceptance depends on the producer, so it is never an argument.
      const r = await propose(await openCtx(), { by: 'agent', scope, ...(args.prompt ? { prompt: args.prompt } : {}), items });
      return json({
        id: r.proposal.id,
        applied: r.applied,
        open: r.open,
        outcomes: r.outcomes,
        note: r.open ? 'Items needing judgement are waiting in this proposal. A person decides them.' : 'All items resolved.',
      });
    },
  }));
}
