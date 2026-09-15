# @kedge-agentic/resourcify-skills

The nine [resourcify](https://github.com/kedge-agentic/resourcify) skills, packaged so that every agent host ships the same `SKILL.md` files by dependency instead of by copy.

| Skill | Purpose |
|---|---|
| `model-scenarios` | decide which resources a scenario needs, at what granularity, and what this round does not cover |
| `add-kind` | declare a new resource kind: key segments, fingerprint fields, provenance, conflict policy, two-sided fixtures |
| `migrate-kind` | change a declared kind that already has entries: plan the blast radius, then apply |
| `ingest` | register sources, stage extractor output, reconcile, validate, publish |
| `reconcile` | present every unmatched entry with old/new context for a human decision |
| `import-doc` | bring one document into the registry and decide what facts it establishes |
| `record-change` | turn something a person just told you into evidence, a fact, and one reviewable proposal |
| `explore` | narrow, retrieve, read the companion, verify externally; never answer from model knowledge |
| `curate-entry` | grow aliases, axes, and scenario entrypoints from real misses |

Each skill is a directory bundle `<name>/SKILL.md` with `name` and `description` frontmatter, calls only the `resourcify` CLI, and uses no harness-specific feature. Point any host that reads `SKILL.md` files at this package's directory, or use a host bundle such as `@kedge-agentic/dsh-resourcify`.

九个 resourcify skill 的包。每个 skill 是一个 `<name>/SKILL.md` 目录，frontmatter 带 `name` 与 `description`，只调用 `resourcify` CLI，不使用任何宿主专有特性。任何读取 `SKILL.md` 的宿主都可以直接指向本包的目录，或使用宿主 bundle（如 `@kedge-agentic/dsh-resourcify`）。

Apache-2.0.
