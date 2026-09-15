# resourcify

English | [中文](README.zh.md)

Turn existing content such as regulations, SOPs, textbooks and manuals into resources an AI agent can cite reliably: every resource has a stable id, a traceable source and a current state; ids survive re-extraction; questions the material does not cover get an explicit `not-covered` instead of an empty result.

Developer preview · Apache-2.0 · Node.js 20.19+ · zero runtime dependencies in the core.

## What it does

- Mints one id per piece of content, never reused; the position is the key, content change is the fingerprint.
- Re-extraction matches by position: revised entries keep their id, new ones get a new id, unmatched ones stop for a human decision and nothing is written until every item is decided.
- Every read returns the current state with the entry: the successor (already resolved to the end of the chain), validity, conflicts, advisories.
- Assembles a container's current view at a date: superseded children replaced, retired ones removed with a record, so the agent never interleaves old and new steps.
- Finds resources from the task's own wording through scenario entrypoints, aliases and topic axes; empty results are `not-covered` or `not-found`, never bare.
- Governs facts mentioned in the text (who holds a role, a limit) separately, with validity and evidence; when a fact changes the text and fingerprint stay untouched and affected entries carry an advisory.
- Serves the same read path over REST, standard MCP and a DeepSeek Harness bundle; mount scope isolates by kind.
- Ships seven `SKILL.md` files so an agent can run ingestion, adjudication, retrieval and entry-layer maintenance, stopping only where a human must decide.

## Architecture

```text
source material ──instance extractor──▶ candidates ──▶ resourcify registry ──▶ REST · MCP · dsh ──▶ host app / agent
(stays with the owner)                                  id · key · fingerprint                        │
                                                        reconcile · adjudicate · companion · facts ◀── nominations only ── external systems
```

The framework owns identity, updates, serving and consistency. Deciding where one resource ends and the next begins belongs to the instance's extractor; the framework only calls it.

## Install

```bash
# command line
npm install -g @kedge-agentic/resourcify
resourcify

# standard MCP server
npx @kedge-agentic/resourcify-mcp --registry /srv/registry --kinds sop-stage,sop-step

# DeepSeek Harness
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

From source:

```bash
git clone https://github.com/kedge-agentic/resourcify.git && cd resourcify
npm install && npm run build && npm test
```

## Use

Three commands to see what it does:

```bash
resourcify demo                              # build a populated sample registry
resourcify describe                          # structure, relations, facts, coverage, queues
resourcify entry find 'the customer says the refund never arrived'
```

The sample corpus is a customer-service refund SOP: two editions, one cross-level supersession, one change of role holder. A seeding program builds it by running the real pipeline every time, so it cannot drift from the implementation.

Create your own:

```bash
resourcify init                              # write the source and note starter kinds, and activate
resourcify registry list                     # known registries
resourcify registry use <name or path>       # switch the active one
```

The starter template is not the result of modeling. For real material, settle segments and fingerprint rules through `model-scenarios` and `add-kind` first.

Ingest a batch of material:

```bash
resourcify source add --kind source --locator sop.md --segment 客服规 --segment '客服规〔2026〕3号' --doc-number '客服规〔2026〕3号' --from 2026-05-01
resourcify ingest    --kind sop-step --from candidates.json --source <src_id> --extractor-version sop-md/1
resourcify reconcile --kind sop-step        # unmatched → exit code 2, adjudicate first
resourcify validate  --kind sop-step
resourcify commit    --kind sop-step
resourcify index build --kind sop-step
```

Read:

```bash
resourcify entry find 'the customer says the refund never arrived'   # candidate ids; exit 2 when not covered or not found
resourcify get  <id>                                                    # entry plus companion
resourcify view <container id> --as-of 2026-09-15                      # current view
```

Serve:

```bash
resourcify serve --registry /srv/registry --kinds sop-stage,sop-step --token <token>
```

The shipped example walks the whole path: [Quickstart](docs/guide/quickstart.md).

## Develop and verify

```bash
npm run build && npm run typecheck && npm test   # core and MCP
npm run test:dsh                                  # dsh bundle, via pnpm
node scripts/review-check.mjs                     # review regression
```

| Package | Role |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | Core: domain rules, storage port, use cases, CLI, REST |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | Standard MCP server |
| [`@kedge-agentic/resourcify-skills`](skills) | The seven `SKILL.md` bundles |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | DeepSeek Harness bundle |

Code layout and commit conventions: [CONTRIBUTING.md](CONTRIBUTING.md).

## Boundaries

- No extractor is provided. The criteria belong to the instance; the framework fixes the candidate format, validation and publishing.
- Publishing is not yet atomic across entries, index, closure and change log. Use a single writer and offline build-then-publish.
- Kind mounting controls resource scope, not tenancy. Authorization and tenant isolation belong to the deployment and the host.
- The local fact store answers only locally registered facts; it does not forward to remote providers.
- `view --as-of` filters validity over the stored content and relations; it is not a historical snapshot.

Full list: [Known limitations](docs/contributing/limitations.md).

## Documentation

[docs/README.md](docs/README.md) is the index. Tutorials live in `docs/guide/`, references in `docs/reference/`, contributor documents in `docs/contributing/`, design rationale in [`docs/rationale.md`](docs/rationale.md). The documentation is written in Chinese. Per-version changes and the compatibility policy are in [CHANGELOG.md](CHANGELOG.md).

## License

[Apache-2.0](LICENSE)
