# resourcify

English | [中文](README.zh.md)

resourcify turns existing material, such as procedures, SOPs, textbooks and manuals, into resources that AI agents can navigate and cite reliably. Each resource describes what it offers: which fields, how many units in each, in which forms, and where every unit sits in the original. An agent reads the description, takes only the units it needs, and moves up to the containing section or across to its neighbours. When the material is revised, references already issued stay valid and lead to the current content.

Retrieval of text chunks is one projection of this model: a resource with a single field. A `search` + `fetch` shell is included for clients that accept only those two tools.

## Design principles

resourcify is a version registry for content units. It does two things: it **describes resources** and it **maintains their versions**.

1. **Every cited version can be retrieved.** Each unit has a permanent ID. Every change to its record, including a change of title or source, records a new immutable version with an opaque version ID (`ver_…`). History is append-only. A reference names both, `ref://<kind>/<id>?v=<version id>`, and the version it names can always be read back.
2. **Staleness follows from versions.** Because the cited version is known, checking a reference is a comparison: still the current version, content changed, only metadata changed, superseded by what, or retired. This check is called the version check. A skill can cache resources by ID and version and run the check with `resolve` or against the version column of the index before use.
3. **Once consumed, no longer its concern.** resourcify does not track where a resource is used and does not push updates. Whether a reference keeps up, and when, is the business system's decision.

The arrangement is the one package registries use. The object ID plays the part of a package name, the version ID that of a published version that never changes, the references in a document that of a lockfile, and supersession or retirement that of a deprecation notice. The upgrade policy belongs to the consumer, as it does with packages.

| Role | Responsible for |
|---|---|
| resourcify | Describing resources; issuing permanent IDs and version IDs; keeping history, supersession and retirement; answering "is the cited version still current, and if not, what is?" |
| Content owner | Importing new editions, deciding entries that cannot be paired, migrating kind declarations |
| Consuming skill / agent | Taking resources, caching them by ID and version, running the version check before use |
| Business system | Deciding whether references keep up, and everything outside the resource: facts, permissions, entry points for search |

Whether a feature belongs in the core comes down to one question: **does it describe resources or maintain versions, including the version check?** If not, it is a plugin package mounted under the `resourcify` command, and the core does not depend on it. The fact store, the entry layer, proposals and the REST service are such plugins; a registry declares the ones it uses. Reasoning: [rationale](docs/rationale.md#范围描述与版本).

Developer preview · not yet published to npm, install from source · Apache-2.0 · Node.js 20.19 or later · the core package has no runtime dependencies

## The problem

A support agent answers from a refund procedure and cites "Intake, step 1" in a ticket. Three months later the procedure is revised: the Intake stage becomes Screening, and the steps are reorganised.

| Situation | Usual result | What resourcify does |
|---|---|---|
| A typo is fixed in the material | IDs derived from a content hash all change; every reference breaks | The ID stays; a new version is recorded and the old one can still be read |
| The new edition reorganises the process | Re-chunking overwrites the old data; old references now point at different content, with no error | Entries that cannot be paired stop the write until a person confirms "the new Screening stage supersedes the old Intake stage" |
| The agent reads an old reference | The old step comes back as if current; the agent follows a withdrawn procedure | The same response says "superseded, use … instead" |
| The question is outside the material | An empty result; the agent answers from its own knowledge | With the entry-layer plugin, `not-covered`, distinct from "covered but not found" (`not-found`) |

In each case the wrong answer looks exactly like a right one, and no check raises an alarm. resourcify makes each case an explicit state.

## See it in three minutes

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
npm install -g ./packages/libs-core/resourcify    # provides the resourcify command

resourcify demo --lang en                          # a demo registry: two editions of a refund procedure
```

Ask a resource what it offers, then list one field. Neither call returns any body text:

```console
$ resourcify describe stg_01M9A3MDQ3QBSARYEZK9CQ24E7
Screening
  sop-stage  stg_01M9A3MDQ3QBSARYEZK9CQ24E7  cross-border-refund/Screening

steps	The operating steps of this stage
  单元 sop-step   2 个单元   形式 text/plain @ data.text
$ resourcify list stg_01M9A3MDQ3QBSARYEZK9CQ24E7 steps
steps（sop-step）  第 1–2 个，共 2 个
sop_01M9A3MDQSCTHKTJG475QN5RKF	cross-border-refund/Screening/01	Check that the order number, the receivi
sop_01M9A3MDQS8H3QDVY45TEN5X3J	cross-border-refund/Screening/02	Confirm the request falls inside the ret
```

`resourcify get <id>` returns one unit with its containers, nearest first, so an agent can move back up to the stage.

Now check two references written against the first edition. `changes` lists every version recorded; take the IDs and version IDs from it:

```console
$ resourcify resolve 'ref://sop-step/sop_01M9A3MDPQJ2YJZ13CNC5MJ422?v=ver_01M9A3MDPVE3SYMSXSS81J85XN' \
                     'ref://sop-step/sop_01M9A3MDPQAC6V0APFYPHAMFZK?v=ver_01M9A3MDPVV3KMFJV41ZEFFW04'
[{ "state": "current", "title": "Amounts of 800 or less are approved by t",
   "version": "ver_01M9A3MDR1JTFNDNYBSQA5H3AN", "changed": "content", … },
 { "state": "superseded", "title": "Check the order number against the recei",
   "supersededBy": "stg_01M9A3MDQ3QBSARYEZK9CQ24E7",
   "inherited": { "via": "stg_01M9A3MDPGWAPA472F00XHC15H" }, … }]
```

The command exits with 2 because both references need attention. The approval step is still current, but its content changed after it was cited. The intake step was not matched one to one: its stage, Intake, was superseded as a whole by Screening, and `inherited` says so.

The version the first reference cited is still there:

```console
$ resourcify get sop_01M9A3MDPQJ2YJZ13CNC5MJ422 --version ver_01M9A3MDPVE3SYMSXSS81J85XN
{ "version": "ver_01M9A3MDPVE3SYMSXSS81J85XN", "scope": "added",
  "entry": { "title": "Amounts of 500 or less are approved by t",
             "data": { "text": "Amounts of 500 or less are approved by the duty supervisor." }, … } }
```

`resourcify history <id>` lists every version of one resource. IDs differ on every run; take them from the output of `changes`. `resourcify describe` lists what the registry holds. Command-line messages are currently in Chinese only.

Finding content from a user's own wording, such as `entry find 'customer says the money never came back'`, is provided by the entry-layer plugin: `resourcify demo --reset --lang en --plugin @kedge-agentic/resourcify-findability`.

## Connect an agent

```bash
resourcify connect claude-code      # prints a claude mcp add command; changes no file
resourcify connect claude-desktop   # prints the snippet for claude_desktop_config.json
resourcify serve --kinds sop-stage,sop-step --token <token>   # REST service
```

`resourcify serve` is provided by the REST plugin `@kedge-agentic/resourcify-gateway`; declare it with `resourcify init --plugin`. All three read through the same path and return the same results:

| Facade | For |
|---|---|
| MCP (`resourcify-mcp`) | Claude Code, Claude Desktop and other MCP clients. Core tools: `describe`, `list`, `history`, `view`, `resolve` and others; `find`, `current-value`, `proposals` and `propose` appear only when the registry manifest declares the entry-layer, fact and proposal plugins; units are read through the resource template `resource://{kind}/{id}` (there is no separate `get` tool). `--shell search-fetch` exposes only `search` and `fetch` |
| REST (`resourcify serve`) | Host application backends |
| DeepSeek Harness bundle | Agents running in dsh |

`--kinds` sets which resource kinds an instance can see. Put restricted content in its own kind and serve it from its own instance: an ID whose prefix belongs to a kind that is not mounted returns `out-of-scope`, not `not-found`, and the record is not read.

## Citing resources in documents

```text
[Check the order number](ref://sop-step/sop_01M9A3MDQSCTHKTJG475QN5RKF?v=ver_01M9A3MDR1B8PG5R2M8SDQ047N)
```

- The `id` is the identity; nothing else is.
- `v` is the version ID at citation time and may be omitted. When given, `resolve` reports whether the record has changed since, and the cited version can be read back. An older `v` that does not start with `ver_` is read as a content fingerprint.
- The name is a snapshot; display the `title` that `resolve` returns.

When a document is saved or shown, check all its references in one call with `resolve` (CLI, `POST /resolve`, or the MCP tool `resolve`). Each reference gets one state:

| State | Meaning |
|---|---|
| `current` | Current |
| `superseded` | Replaced; `supersededBy` gives the current entry |
| `retired` | Withdrawn, with no replacement |
| `not-found` | No such ID in this registry |
| `out-of-scope` | The ID belongs to a kind this instance does not mount |

A result may also carry `version` (the current version ID), `changed` (how the current record differs from the cited version: `content` if the text differs, `metadata` if only the title, sources or provenance do; absent when a change was reverted), `versionNotFound` (the cited version is not in this resource's history), `inherited` (the replacement came from a container superseded as a whole, not a one-to-one match), `advisory` (a fact the entry mentions has changed, for example the person it names has left the role) and `conflict` (it contradicts another entry; tell the reader). The CLI exits with 2 when any reference needs attention: not current, changed, cited version not found, carrying an advisory, cited under the wrong kind, or in a conflict.

Reading does not depend on the date. A registered supersession applies at once, and validity periods are reported as description only. `--as-of <date>` asks about the effective date explicitly: a successor not yet effective on that date is reported as `pendingSuccessor`, and an entry not yet effective as `notYetEffective`. It does not reconstruct old text; version IDs do that. All fields: [protocol](docs/reference/protocol.md#引用).

Whether to update a reference in the document is the author's or the agent's decision. resourcify never rewrites documents.

## Concepts

| Term | Meaning |
|---|---|
| Resource | Content that others cite by ID: a step, a lesson, a curriculum standard. It comes from a source document and is read-only for consumers |
| Kind | A class of resources, such as `sop-step`. A kind declares the segments of its position and the fields it offers |
| Field | A part of a resource that can be listed and fetched, such as the steps of a stage or the figures of a textbook. It names its unit kind, its forms and how units are located in the original |
| Form | One representation of a unit, such as an image file or a model-written caption of it. Forms derived from the original are marked `derived` |
| Container | A resource whose field holds another kind: a stage contains steps, a chapter contains sections. Replacing a container passes to its units unless a unit was withdrawn explicitly |
| `id` | The identity, such as `sop_01M927…`. Minted once, never reused, carries no business meaning |
| `key` | The position in the material, such as `cross-border-refund/Screening/01`. Re-extraction pairs new and old entries by it |
| Version | One immutable state of a resource's record, named by an opaque version ID (`ver_…`). Any change to the record records a new version; history is append-only |
| Fingerprint | A digest of the content. It answers "has the content changed", not "is this the same entry" or "which version" |
| Reconcile | Pairs a new extraction with the registry by `key`: unchanged, revised, new, or unmatched. Unmatched entries stop the process for a human decision |
| Companion | The current state returned with every entry: superseded or not, validity period (taken from the source when the unit has none of its own), conflicts, advisories |
| Fact | A value outside the material that changes over time, such as who holds a role. Kept by the fact plugin with its validity and evidence, never written back into the material |
| Current view | The children of a container (a stage, a chapter) that apply now, or on a date given explicitly, assembled by the service so the agent never mixes old and new steps |

Full definitions: [concepts](docs/reference/concepts.md). Design reasons: [rationale](docs/rationale.md). Most documentation is in Chinese.

## Using your own material

```bash
resourcify init                 # an empty registry, set as current
resourcify describe             # tells you what is missing
```

The rules that find boundaries in your material (where one step or one lesson ends) are yours, written in an extractor for your instance. resourcify owns identity, reconciliation, publishing and reading. The flow:

1. Register the source: `resourcify source add …`
2. Stage the extracted records: `resourcify ingest --kind <kind> --from candidates.json …`
3. Reconcile: `resourcify reconcile --kind <kind>`. Exit code 2 means unmatched entries need a decision first.
4. Validate, publish, index: `validate`, `commit`, `index build`.

Step-by-step guides: [build an instance](docs/guide/build-an-instance.md) and [quickstart](docs/guide/quickstart.md). The nine `SKILL.md` files under `skills/` let an agent run these steps and stop only where a person must decide.

## Current limits

- Not yet published to npm. Run from a source checkout, `resourcify connect` prints the path of the local build.
- Command-line messages are in Chinese only.
- Writes take a file lock for a single writer. There is no atomic transaction across entries, indexes and closures; build offline and publish after validation.
- The mount scope limits which resources are visible; it is not tenant isolation. User authorisation belongs to the deployment.
- `--as-of` filters by effective date over the current records; it is not a historical snapshot. Earlier states are read by version ID.

Full list: [known limitations](docs/contributing/limitations.md).

## Repository layout

| Package | Role |
|---|---|
| [`packages/libs-core/resourcify`](packages/libs-core/resourcify) | Core: identity, versions, reconciliation, companions, storage, CLI |
| [`packages/side/resourcify-facts`](packages/side/resourcify-facts) | Plugin: fact store and advisories (`kg`, `nominate`) |
| [`packages/side/resourcify-findability`](packages/side/resourcify-findability) | Plugin: entry layer and findability evaluation (`entry`, `findability`) |
| [`packages/side/resourcify-proposals`](packages/side/resourcify-proposals) | Plugin: change proposals (`proposals`) |
| [`packages/side/resourcify-gateway`](packages/side/resourcify-gateway) | Plugin: REST service (`serve`) |
| [`packages/mcp/resourcify-mcp`](packages/mcp/resourcify-mcp) | Standard MCP server |
| [`packages/dsh/dsh-resourcify`](packages/dsh/dsh-resourcify) | DeepSeek Harness bundle |
| [`skills`](skills) | Nine `SKILL.md` files |

Development checks:

```bash
npm run build && npm run typecheck && npm test
node scripts/review-check.mjs && node scripts/check-links.mjs
```

Code layout and commit rules: [CONTRIBUTING.md](CONTRIBUTING.md). Changes by version: [CHANGELOG.md](CHANGELOG.md). Documentation index: [docs/README.md](docs/README.md).

## Licence

[Apache-2.0](LICENSE)
