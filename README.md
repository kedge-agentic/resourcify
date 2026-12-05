# resourcify

English | [中文](README.zh.md)

resourcify turns existing material, such as procedures, SOPs, textbooks and manuals, into resources that AI agents can cite reliably. When the material is revised, references already issued stay valid and lead to the current content.

Developer preview · not yet published to npm, install from source · Apache-2.0 · Node.js 20.19 or later · the core package has no runtime dependencies

## The problem

A support agent answers from a refund procedure and cites "Intake, step 1" in a ticket. Three months later the procedure is revised: the Intake stage becomes Screening, and the steps are reorganised.

| Situation | Usual result | What resourcify does |
|---|---|---|
| A typo is fixed in the material | IDs derived from a content hash all change; every reference breaks | The ID stays; only the content fingerprint changes |
| The new edition reorganises the process | Re-chunking overwrites the old data; old references now point at different content, with no error | Entries that cannot be paired stop the write until a person confirms "the new Screening stage supersedes the old Intake stage" |
| The agent reads an old reference | The old step comes back as if current; the agent follows a withdrawn procedure | The same response says "superseded, use … instead" |
| The question is outside the material | An empty result; the agent answers from its own knowledge | `not-covered`, distinct from "covered but not found" (`not-found`) |

In each case the wrong answer looks exactly like a right one, and no check raises an alarm. resourcify makes each case an explicit state.

## See it in three minutes

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build
npm install -g ./packages/libs-core/resourcify    # provides the resourcify command

resourcify demo --lang en                          # a demo registry: two editions of a refund procedure
```

Find content from the customer's own words:

```console
$ resourcify entry find 'customer says the money never came back'
via alias · 3 条
stg_01M928FZN70XKTXY00SVQ00QHE	cross-border-refund/Screening	Screening
sop_01M928FZND5X1CJ7AVGY3ZE12D	cross-border-refund/Screening/01	Check that the order number, the receiving …
…
```

Check an old reference. The old Intake stage has been superseded, so `entry find` no longer returns its steps; take their IDs from the change log:

```console
$ resourcify changes | grep 'added.*Intake/01'
…	added	sop-step	sop_01M928FZN4EG13831812JXCAKH	cross-border-refund/Intake/01
$ resourcify resolve 'ref://sop-step/sop_01M928FZN4EG13831812JXCAKH'
[{ "state": "superseded", "title": "Check the order number against the …",
   "supersededBy": "stg_01M928FZN70XKTXY00SVQ00QHE", … }]
```

Ask about something the material does not cover:

```console
$ resourcify entry find 'finance needs the month-end reconciliation rule'
{ "result": "not-covered", … }
```

IDs differ on every run; take them from the output of `entry find` or `changes`. `resourcify describe` lists what the registry holds. Command-line messages are currently in Chinese only.

## Connect an agent

```bash
resourcify connect claude-code      # prints a claude mcp add command; changes no file
resourcify connect claude-desktop   # prints the snippet for claude_desktop_config.json
resourcify serve --kinds sop-stage,sop-step --token <token>   # REST service
```

All three read through the same path and return the same results:

| Facade | For |
|---|---|
| MCP (`resourcify-mcp`) | Claude Code, Claude Desktop and other MCP clients. Tools: `find`, `view`, `resolve`, `current-value` and others |
| REST (`resourcify serve`) | Host application backends |
| DeepSeek Harness bundle | Agents running in dsh |

`--kinds` sets which resource kinds an instance can see. Put restricted content in its own kind and serve it from its own instance: an ID whose prefix belongs to a kind that is not mounted returns `out-of-scope`, not `not-found`, and the record is not read.

## Citing resources in documents

```text
[Check the order number](ref://sop-step/sop_01M928FZND5X1CJ7AVGY3ZE12D?v=1pqfcrs)
```

- The `id` is the identity; nothing else is.
- `v` is the fingerprint at citation time and may be omitted. When given, `resolve` reports whether the content has changed since.
- The name is a snapshot; display the `title` that `resolve` returns.

When a document is saved or shown, check all its references in one call with `resolve` (CLI, `POST /resolve`, or the MCP tool `resolve`). Each reference gets one state:

| State | Meaning |
|---|---|
| `current` | Current. `pendingSuccessor` names a successor that is recorded but not yet effective |
| `superseded` | Replaced; `supersededBy` gives the current entry |
| `retired` | Withdrawn or expired, with no replacement |
| `not-found` | No such ID in this registry |
| `out-of-scope` | The ID belongs to a kind this instance does not mount |

A result may also carry `changed` (the content changed after it was cited) and `conflict` (it contradicts another entry; tell the reader). All fields: [protocol](docs/reference/protocol.md#引用).

Whether to update a reference in the document is the author's or the agent's decision. resourcify never rewrites documents.

## Concepts

| Term | Meaning |
|---|---|
| Resource | Content that others cite by ID: a step, a lesson, a curriculum standard. It comes from a source document and is read-only for consumers |
| Kind | A class of resources, such as `sop-step`. A kind declares the segments of its position and which fields count as content |
| `id` | The identity, such as `sop_01M927…`. Minted once, never reused, carries no business meaning |
| `key` | The position in the material, such as `cross-border-refund/Screening/01`. Re-extraction pairs new and old entries by it |
| Fingerprint | A digest of the content. It answers "has the content changed", not "is this the same entry" |
| Reconcile | Pairs a new extraction with the registry by `key`: unchanged, revised, new, or unmatched. Unmatched entries stop the process for a human decision |
| Companion | The current state returned with every entry: superseded or not, validity period, conflicts, advisories |
| Current view | The children of a container (a stage, a chapter) that apply on a given date, assembled by the service so the agent never mixes old and new steps |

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
- `view --as-of` filters validity over the stored content; it is not a historical snapshot.

Full list: [known limitations](docs/contributing/limitations.md).

## Repository layout

| Package | Role |
|---|---|
| [`packages/libs-core/resourcify`](packages/libs-core/resourcify) | Core: identity, reconciliation, companions, storage, CLI, REST |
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
