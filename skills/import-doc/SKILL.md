---
name: import-doc
description: Import a new document and handle any fact assertions, entity mentions, or relationship candidates required by the instance's external contract. Use ingest for reprocessing existing resources and reconcile for pending owner decisions.
---

# Import a document

Register document evidence, publish its resources, and process external effects required by the scenario.

## Preconditions and external configuration

Confirm that the document's resource kinds are declared. Read the instance's `external` capability and scenario declarations before import. If external dependencies exist, read [External-system collaboration](../../docs/reference/external-systems.md) and identify the authoritative provider, confirmed entity mappings, triggers, available operations, and permissions.

A scenario without external dependencies requires only resource import. An external declaration does not grant write permission. Local `kg` commands operate on the local fact store; they are not remote adapters. The `kg` and `nominate` commands come from the fact plugin; to use them, the registry must declare it: `resourcify init --path <registry> --plugin @kedge-agentic/resourcify-facts`.

## When you are the extractor

An instance with its own extractor uses it. Without one, you produce the candidate file yourself, and these rules are not optional.

**Extract item by item. Never transcribe a whole page.** Measured mispair rates are 17 to 27 percentage points for page transcription against 0 to 1 for per-item extraction. The two are identical in the data and cannot be told apart afterwards, so recording provenance honestly is the only remaining defense.

**Record provenance as `model:per-item`.** Never `printed` or `human`. Provenance describes how a field was obtained, not how confident you are. Marking model output as printed makes every downstream consumer treat it as verified.

**Take segments from structural position printed on the material** — collection, edition, chapter, section, local sequence number — never from titles, summaries, or semantic labels. When position cannot be determined, report that and stop; do not invent one.

**Hand the candidate file to `ingest`.** Do not compose keys and do not mint ids: both belong to the framework, and an id you invent will collide with one it later generates.

Before settling segments for a new kind, run the statistics rather than deciding by impression:

```bash
resourcify keystat --kind <kind> --sample <candidate.json> --candidate-sep '/' --candidate-sep '·'
```

Require zero separator occurrences inside segment values and zero unexplained key collisions.

When the material matches no declared kind, stop. Register it as an original so it is never lost, and leave it for review:

```bash
resourcify inbox
```

Do not force material into the nearest kind. A wrong kind is not a smaller error than an unfiled document; it is the same error with the evidence removed.

## Procedure

### 1. Register and publish document evidence

Use the source registration and publication procedure in [ingest](../ingest/SKILL.md). Preserve existing registrations and complete reconciliation and validation before publication.

For source documents, supply document number and effective date when present. Use `--supersedes` only for an explicit replacement statement in the material, such as a listed document number. Record the kind's `asserts` declaration for the next step; `source add` does not print it, so read it with `resourcify kg kinds` (facts plugin).

Resource publication does not itself establish or update an external fact.

### 2. Classify the document's authority

| Document role | Example | Permitted effect |
|---|---|---|
| Establishes a fact | An appointment notice with an effective date | Submit a fact candidate or an authorized assertion |
| Mentions an existing fact | A procedure naming an approver | Submit or verify entity mappings and relationship candidates |

Use both the document evidence and the type's declared authority. A mention does not authorize a current fact update.

For example, a newly imported procedure naming a former approver may require entity mapping, verification against current assignments, and an advisory nomination. It must not replace a verified current assignment with the historical name.

### 3. Process fact assertions when applicable

For an external authority, use the provider's authorized candidate, review, and update procedure. Retain evidence resource IDs, versions, and processing receipts. Do not duplicate those writes into a second local authoritative store.

If the instance explicitly uses the local fact store, the supported command is:

```bash
resourcify kg assert --kind <asserting-kind> --subject <subject> --attribute <attribute> --value <value> --from <effective-date> --evidence <registered-resource-id> --provenance printed
```

Add `--to` only when an end date is established. Require subject, attribute, value, effective date, and registered evidence before asserting a temporal fact. Preserve candidates with unresolved identity or dates for verification; publication date is not a substitute for effective date.

Preserve superseded facts and their historical intervals. Record replacement relationships rather than deleting prior evidence.

### 4. Recheck mentions and dependent evidence

Use the provider's declared impact queries to identify affected entities, processes, and resources. Restrict traversal to the scenario's relationship types and retain evidence.

For the local fact implementation:

```bash
resourcify kg sweep --subject <subject> --attribute <attribute>
```

The kind's `mentions` declaration limits the search. Check former values as well as the subject because source text may contain a person's name without a position name. Literal name matches support nominations, not confirmed entity identity.

Apply this check to mention-only documents as well as fact-establishing documents. Revised or retired resources require evidence and mapping review; retirement alone does not terminate a real-world fact. Provider-originated changes may trigger the same impact analysis without a document update.

### 5. Submit candidates for review

```bash
resourcify nominate --from <nomination-file>
resourcify nominate --list
```

The file contains `{nominations:[{n, basis, provenance, evidence}]}`. Include the basis and evidence for every candidate. Keep uncertain entity matches in the queue rather than publishing advisories.

After the responsible owner approves the decisions:

```bash
resourcify nominate --apply <decision-file>
```

Content owners approve resource relationships and advisories. Fact owners approve fact changes through the authoritative provider's process. These responsibilities may belong to the same person but remain distinct.

## Completion and output

Report resource changes, external candidates and confirmed changes, evidence versions, provider receipts, and pending decisions with responsible owners. Distinguish unavailable integration, pending verification, and failed calls.

Resource publication and external processing are separate operations. If external work fails, report published resources and pending external work independently, applying the scenario's fallback rules. Preserve original resource content and versions when external facts change.
