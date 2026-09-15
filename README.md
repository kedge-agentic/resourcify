# resourcify

English | [中文](README.zh.md)

**Turn an industry's existing content into resources an AI agent can cite reliably.**

Regulations, SOPs, textbooks, manuals: content that has a source, is read-only, and gets referenced again and again. resourcify gives each piece a stable identity, a traceable origin, a known currency state, and an honest empty answer when the material is not there.

Built by [Kedge Agentic](https://github.com/kedge-agentic) (即见) · developer preview · Apache-2.0 · Node.js 20.19+ · zero runtime dependencies in the core.

## Why

An agent answering "a customer's refund never arrived, amount 900, what do I do?" can go wrong in five places, and in all five the wrong answer looks exactly like the right one: nothing throws, nothing warns.

| The silent failure | What resourcify returns instead |
|---|---|
| The user's words are not the document's words, search comes back empty, the agent answers from memory | Aliases and scenario entrypoints that lead to existing ids |
| A superseded step is returned as if it were current | The successor id travels with the entry, already resolved to the end of the chain |
| Steps from two versions get interleaved in an order no document supports | The current sequence, assembled by the server |
| A name or a limit quoted from the text has changed since | The text untouched, plus an advisory with the current value and its evidence |
| The question is outside the corpus and the agent fills the gap itself | `not-covered`, kept distinct from `not-found` |

[One question, all five traps](docs/answer-path.md) walks through it end to end.

## What you get

- **Identity that survives updates.** `id` is minted once and never reused; `key` is the position and the matching key; `fingerprint` says whether content changed. Re-extraction keeps ids for revised entries and stops for a human when structure changed.
- **Currency in the same response.** Every read returns supersession, validity, conflicts and advisories with the entry. No second query, no pointer chasing.
- **Human gates where automation is unsafe.** Unmatched entries, conflicts and fact changes go to a queue with a named decision; analyzers and agents can only nominate.

## Quick start

```bash
npm install && npm run build && npm test
npm run example
```

The example builds a registry from two versions of a refund SOP and an appointment notice, walks through reconciliation and human adjudication, serves it over REST and MCP, and answers the question above.

## Read next

| If you want to… | Read |
|---|---|
| understand the design | [Concepts and boundaries](docs/overview.md) → [The protocol](docs/protocol.md) |
| build an instance | [Integration and deployment](docs/integration.md) → [The workflow and the seven skills](docs/workflow.md) |
| let agents find things | [Findability](docs/findability.md) |
| handle facts that change | [Facts and supporting systems](docs/facts.md) → [External systems contract](docs/external-systems.md) |
| contribute | [Code structure and verification](docs/architecture.md) → [Status and known limits](docs/status.md) |

The documentation is written in Chinese; the skills in `skills/` are in English.

## Packages

| Package | Role |
|---|---|
| [`@kedge-agentic/resourcify`](packages/libs-core/resourcify) | Core: domain rules, storage port, use cases, CLI, REST |
| [`@kedge-agentic/resourcify-mcp`](packages/mcp/resourcify-mcp) | Standard MCP server |
| [`@kedge-agentic/resourcify-skills`](skills) | The seven `SKILL.md` bundles, for any host that reads them |
| [`@kedge-agentic/dsh-resourcify`](packages/dsh/dsh-resourcify) | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle: tools, prompt, skills |

Host-framework bindings (NestJS and others) live with their consumers and depend only on the core's public API.

## License

[Apache-2.0](LICENSE)
