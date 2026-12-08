# @kedge-agentic/dsh-resourcify

English | [中文](README.zh.md)

The [resourcify](../../../README.md) bundle for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`). It gives an agent eight core tools over a resourcify registry, plus up to five tools from the plugins the registry declares, a system-prompt section that forbids answering from model knowledge when the material is not there, and the nine resourcify skills.

## Install

```sh
dsh plugin --profile web add @kedge-agentic/dsh-resourcify
```

From a checkout of this repository (the core must be built first):

```sh
npm run build                                   # repository root
dsh plugin --profile web add link:$PWD/packages/dsh/dsh-resourcify
```

Then set the registry root, either as `RESOURCIFY_REGISTRY` in the environment or by overriding the row in the profile's `cordis.patch.yml`:

```yaml
- id: resourcify
  name: '@kedge-agentic/dsh-resourcify'
  config:
    registry: /srv/registry
    kinds: [sop-stage, sop-step]     # mount scope; omit to mount every declared kind
```

Plugin tools are registered only for the plugins declared in the registry manifest (`resourcify.json`, `plugins`):

```sh
resourcify init --path /srv/registry --plugin @kedge-agentic/resourcify-findability --plugin @kedge-agentic/resourcify-facts --plugin @kedge-agentic/resourcify-proposals
```

The manifest is read once when the bundle is applied; reload the plugin after changing `plugins`. A malformed `plugins` value makes `apply` throw.

Verify with `dsh web --dump-config | grep resourcify`, then ask the agent something the registry covers.

## What the agent gets

| Tool | Does | Never |
|---|---|---|
| `resourcify_find` | candidate ids from the task wording; `not-covered` and `not-found` are final answers (entry-layer plugin) | falls back to model knowledge |
| `resourcify_get` | one entry plus its companion (supersession, validity, conflicts, advisories) in one response | returns a bare entry |
| `resourcify_view` | the current view of a container, assembled by the server; independent of the date unless `asOf` is given, which filters by effective date only | lets the agent interleave old and new steps |
| `resourcify_resolve` | checks every cited reference at once; `changed` is `content` or `metadata` when the cited version is no longer current (version check) | treats an unknown version as unchanged |
| `resourcify_history` | lists every version of an object, or returns the full record of one version id | rewrites or drops a past version |
| `resourcify_current_value` | a fact's current value with evidence (fact-store plugin), only if the evidence is in scope | calls an external provider |
| `resourcify_nominate` | queues facts, entity links, or advisories for human review (fact-store plugin) | writes a decision |

The core tools, always registered, are `resourcify_get`, `resourcify_view`, `resourcify_resolve`, `resourcify_history`, `resourcify_describe`, `resourcify_list`, `resourcify_inbox` and `resourcify_audit`. Each plugin adds its own tools only when declared: `@kedge-agentic/resourcify-findability` adds `resourcify_find`; `@kedge-agentic/resourcify-facts` adds `resourcify_current_value` and `resourcify_nominate`; `@kedge-agentic/resourcify-proposals` adds `resourcify_proposals` and `resourcify_propose`. With all three declared there are thirteen tools. A plugin that is not declared also contributes nothing to `resourcify_describe`, `resourcify_inbox` and `resourcify_audit`.

The system-prompt section states the same rules to the model and names only the registered tools. It is emitted only in scopes where the tools are visible.

Ingestion is not a tool. The bundled skills (`model-scenarios`, `add-kind`, `ingest`, `reconcile`, `import-doc`, `explore`, `curate-entry`) run the `resourcify` CLI through the host's shell, and the two human gates (`reconcile --apply`, `nominate --apply`) require a named decision file; the model has no shortcut around them.

## Boundaries

- One registry per composition: the tool names are fixed. Serve another audience from another profile or agent preset; that is the mount scope (I7) in dsh terms.
- Local registries only in this version. A remote registry is reachable through `resourcify serve` (REST) or a remote `Store` backend; both are outside this bundle.
- dsh is a developer preview. Peer versions are pinned to `0.1.5-rc.2`; bump them deliberately.
- Node 22.19+ and pnpm, as dsh requires. This package is not part of the repository's npm workspace on purpose: `pnpm install` here, `npm run test:dsh` from the root.

## Develop

```sh
cd packages/dsh/dsh-resourcify
pnpm install
pnpm test          # tool behaviour over a temporary registry, through dsh's real defineTool
pnpm build
```

Before publishing, replace the `link:` dependencies with version ranges of the published `@kedge-agentic/resourcify`, `@kedge-agentic/resourcify-facts`, `@kedge-agentic/resourcify-findability`, `@kedge-agentic/resourcify-proposals` and `@kedge-agentic/resourcify-skills`.
