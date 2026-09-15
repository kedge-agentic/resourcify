# resourcify

English | [中文](README.zh.md)

**Turn an industry's existing content into resources an AI agent can cite reliably.**

Regulations, SOPs, textbooks, product manuals, process cards: content that has a source, is read-only, and gets referenced again and again. resourcify gives every piece of it a stable identity, a traceable origin, a known currency state, and an honest answer when the material is not there. The host application and its agents read through REST, MCP, or a native plugin; they never have to guess whether what they hold is still the current version.

resourcify is built by [Kedge Agentic](https://github.com/kedge-agentic) (即见). Developer preview. Apache-2.0. Node.js 20.19+ (ESM). The core has zero runtime dependencies.

## The problem it solves

An agent answering "a customer says their refund never arrived, amount 900, what do I do?" can go wrong in five places. In every one of them the wrong answer is indistinguishable from the right one in the data: nothing throws, nothing warns.

| Where it goes wrong | Without a mechanism | resourcify |
|---|---|---|
| The user's words differ from the material's words | Search returns nothing; the agent silently falls back to its own knowledge | An entry layer of aliases, topic axes, and scenario entrypoints, all pointing at existing ids |
| The version has been superseded | A retired entry is returned without error | The forward pointer travels with the entry and already points at the end of the chain |
| A sequence of steps is needed | The agent interleaves new-version steps with leftovers from the old one, in an order no document supports | The server assembles the current view: unchanged kept, superseded replaced, retired removed with a record |
| A fact mentioned in the text has changed | A stale name, limit, or phone number is returned | Facts live outside the registry with validity and evidence; affected entries carry an advisory, the text and fingerprint stay untouched |
| The question is outside the corpus | An empty result, and the agent answers from its own knowledge | A coverage declaration and two shaped empties: `not-covered` and `not-found` |

## Eight invariants

The protocol is eight invariants plus the minimum machinery that makes them checkable. Everything else in the repository is a consequence.

| | Invariant |
|---|---|
| I1 | References use `id` only: minted once, never reused, no business meaning, URI-safe |
| I2 | Position is the matching key, not the identity: `key` is human-readable, computable, unique within a kind |
| I3 | Content change is detectable and does not change identity: `fingerprint` answers "changed?", never "same thing?" |
| I4 | Reading an entry returns its current state in the same response: supersession, validity, conflicts, advisories |
| I5 | Whatever cannot be automated must speak up: conflicts, unmatched entries, undecided cases, misses |
| I6 | Provenance travels with the field: `printed`, `ocr`, `derived`, `model:per-item`, `model:page-transcription`, `human` |
| I7 | Isolation is by type, not by filtering: a mount scope is a set of kinds; out-of-scope ids are told apart from missing ones |
| I8 | Integrity is checkable both ways: from product to source, and from source segment to product or an explicit "intentionally uncovered" record |

## How it fits together

```mermaid
flowchart TD
  M["Source material<br/>stays with the content owner"]
  C["Candidate records<br/>from the instance's extractor"]
  R["resourcify registry<br/>id · key · fingerprint · companion · facts"]
  H["Host application / Agent<br/>REST · MCP · host plugin"]
  X["External systems<br/>facts · relations · business state"]
  M --> C
  C -->|"reconcile · adjudicate · commit"| R
  R -->|"entry + companion · current view · current value"| H
  H -->|"scenario-required checks"| X
  X -.->|"nominations only, never direct writes"| R
```

Inside the registry: identity (`id` · `key` · `fingerprint`), reconciliation with human adjudication, companion information (supersession, validity, conflicts, advisories), a rebuildable entry layer (aliases, axes, scenario entrypoints), and facts kept outside the entries with validity and evidence.

The framework owns identity, updates, serving, and consistency. **The criteria for where one resource ends and the next begins belong to the instance**, in its extractor. Seven skills turn the framework into a workflow that an agent executes and that stops at exactly the points where a human must decide.

## Quick start

```bash
npm install
npm run build
npm test
npm run example
```

The example builds a registry from two versions of a refund SOP and an appointment notice, walks through reconciliation and human adjudication, serves it over REST and MCP, and answers the question above with every one of the five traps closed.

## Resource lifecycle

```bash
resourcify source add --kind source --locator <original> --segment <position>
resourcify ingest    --kind <kind> --from <candidates.json> --extractor-version <v>
resourcify reconcile --kind <kind>
resourcify validate  --kind <kind>
resourcify commit    --kind <kind>
resourcify index build --kind <kind>
```

The instance's extractor produces candidate records. The framework composes the position key, computes the content fingerprint, and mints stable ids. Reconciliation has four outcomes: unchanged, revised (same id, new content), added, and unmatched. **Unmatched stops the pipeline** and produces a queue for a human; nothing is written until every item is decided. `commit` re-validates the batch and refuses to publish on any error.

Facts are governed separately (`kg assert`, `kg sweep`, `nominate`): only kinds declared as establishing a fact may write one, old facts are retired with a supersession edge rather than overwritten, and analyzers can only nominate.

## Serving

```bash
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token>
resourcify-mcp   --registry /srv/registry --kinds sop-stage,sop-step
```

`--kinds` is the mount scope (I7): one serving instance per audience, so a student edition and an answer key can never be mixed by a forgotten filter.

| REST | Purpose |
|---|---|
| `GET /kinds` | The mount scope |
| `GET /entries/<id>`, `GET /keys/<key>` | Entry plus companion, in one response |
| `GET /entries`, `GET /index/<kind>/<path>.tsv` | Summaries and the grep-able index |
| `GET /containers/<id>/view?asOf=` | The current view of a container at a date |
| `GET /find?q=` | `not-covered` (400) is not `not-found` (404) |
| `POST /fingerprints` | Batch check whether pinned references are still current |
| `GET /changes` | Change subscription for analyzers |
| `GET /kg/facts` | Local facts whose evidence is in scope |
| `GET /nominations`, `POST /nominations` | The only write an analyzer gets; 202 means queued, not decided |

The MCP server exposes `index://<kind>/<path>.tsv` for discovery, `resource://{kind}/{id}` for entry plus companion, and three tools: `find`, `view`, `current-value`. The DeepSeek Harness bundle exposes `resourcify_find`, `resourcify_get`, `resourcify_view`, `resourcify_current_value`, and `resourcify_nominate`. All facades share one read path, so companion information cannot go missing on one of them.

## Skills

Seven skills in [`skills/`](skills/) are the delivery form of the framework. Each one calls only the `resourcify` CLI and uses no harness-specific feature, so they load into any agent host that reads `SKILL.md` files.

| Skill | Stops for a human when |
|---|---|
| `model-scenarios` | granularity is undecided, or a scenario is declared out of scope for this round |
| `add-kind` | a key segment's source or a conflict policy must be chosen |
| `ingest` | reconciliation reports unmatched entries |
| `reconcile` | every unmatched entry is presented with old/new context; nothing is decided automatically |
| `import-doc` | a document establishes facts (as opposed to merely mentioning them) |
| `explore` | the answer is `not-covered` or `not-found`; falling back to model knowledge is forbidden |
| `curate-entry` | aliases and axes grown from real misses are adopted |

## Packages

| Package | Role |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | Core: domain rules, storage port with filesystem and in-memory backends, use cases, CLI, REST. No runtime dependencies |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | Standard MCP server over a registry |
| [`@kedge-agentic/resourcify-skills`](skills) | The seven skills as a package, so every host bundle ships the same `SKILL.md` files by dependency |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle: five tools, a prompt section, the skills. pnpm-managed, outside the npm workspace |

Host-framework bindings (NestJS and others) live with their consumers and depend only on the core's public API.

The core is organized in four layers with the dependency direction enforced by a test: `domain/` (pure rules), `store/` (an async persistence port; a new backend passes one contract test), `app/` (use cases), and `cli/` and `http/` adapters. Every source file stays under 500 lines, also enforced by a test.

## What it is not

- **Not RAG.** RAG optimizes hit rate; resourcify makes what is retrieved directly usable and citable. Findability lives in a rebuildable entry layer, outside the registry.
- **Not ETL.** ETL output can be recomputed wholesale. Identifiers cannot: once an id is out in the world, it must survive every re-extraction.
- **Not a knowledge graph.** Only relations printed on the material are recorded: supersession, correction, conflict. Semantic links are annotations that hang off ids.
- **Not a fact store.** What a document said on a date is permanently true. What is true today is answered by the facts side, and the two are merged at serve time.

## Status and boundaries

- Validity of a resource is an inclusive end date; a fact interval is `[from, to)`.
- `view` uses the current stored content and relations; it is not a full historical snapshot.
- Publishing is not yet atomic across entries, index, closure, and change log. Use a single writer and offline build-then-publish. Snapshot switching and recovery are pre-production work.
- Kind mounting controls resource scope. User authorization and tenant isolation belong to the deployment and the host.

## Documentation

- [Specification](resourcify.md): the eight invariants, five serving rules, layers, and the reasoning behind each boundary
- [Technical notes](技术说明.md): the complete answer path with a worked example
- [External systems contract](docs/external-systems.md): what a host must verify beyond a resource hit
- [Engineering review](docs/project-review.md) and [`docs/review-check.mjs`](docs/review-check.mjs): reproduced findings and their regression checks
- [Examples](examples/): a runnable SOP corpus and an optional private-corpus check

## Verification

```bash
npm run build
npm run typecheck
npm test
node docs/review-check.mjs
```

Tests cover the domain rules, the storage contract on both backends, the CLI gates, REST, MCP, and the shipped examples end to end. Cross-implementation conformance checks against sibling implementations run when `CCAAS_RESOURCE_CORE` or `BOOK_MCP_RESOURCE_CORE` point at them and skip otherwise.

## License

[Apache-2.0](LICENSE)
