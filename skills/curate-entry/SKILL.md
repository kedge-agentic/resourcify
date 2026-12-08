---
name: curate-entry
description: Maintain aliases, search dimensions, and scenario entry points from observed retrieval failures. Use for recurring not-found results or findability regressions. Report content-organization defects separately; do not modify resource identities or bodies.
---

# Maintain retrieval entry points

Improve access to existing resources using observed retrieval evidence. The entry layer is rebuildable and references existing IDs; it does not create new reference targets.

The `entry` and `findability` commands come from the findability plugin. The registry must declare it:

```bash
resourcify init --path <registry> --plugin @kedge-agentic/resourcify-findability
```

## Inputs

```bash
resourcify findability misses --since <date> --format json
```

Each record should contain the original task, attempted search path, and result. Include user-reported retrieval failures when their task context is available. Exclude identity data that is not needed to reproduce the search.

If no records exist, report the missing input. Retain isolated reports for further observation rather than generating speculative aliases.

## Procedure

### 1. Group records by task

Group by the intended outcome, not shared words. Requests about a delayed refund belong together; requests for refund eligibility concern a different task.

Record frequency, relevant roles without personal identifiers, and observed terminology.

### 2. Reproduce and classify the failure

Execute `explore` for a representative task before choosing a remedy.

| Cause | Evidence | Remedy |
|---|---|---|
| Vocabulary mismatch | A correct target exists under different terminology | Nominate an alias |
| Search-dimension mismatch | Correct targets span several key branches | Nominate a dimension or scenario entry point |
| Outside coverage | Verified coverage excludes the required material | Correct the coverage declaration with its owner |
| Content-organization defect | Missing dates, inconsistent versions, or duplicated procedures prevent reliable retrieval | Prepare a report for the content owner |

Identify a correct existing target before classifying a failure as a vocabulary or search-dimension problem. If the cause remains uncertain, retain it for investigation rather than asserting that coverage is absent.

### 3. Submit nominations

```bash
resourcify entry nominate --type alias --from '<task-term>' --to '<source-term>' --evidence <miss-record-id> --provenance model:per-item
resourcify entry nominate --type axis --name '<dimension-name>' --values '<value-map>' --evidence <miss-record-id> --provenance printed
resourcify entry nominate --type entrypoint --scenario '<scenario>' --ids <id1,id2> --evidence <miss-record-id> --provenance human
```

Set provenance according to the actual origin; the examples illustrate different origins. Every nomination requires evidence linked to an observed retrieval failure.

The value map is a JSON object mapping each dimension value to existing resource IDs, for example `{"finance":["<resource-id>"]}`.

Prefer dimensions based on explicit source attributes, such as issuing organization, document number, type, or effective date. Treat inferred classifications as annotations requiring review.

Use the entry nomination queue for these candidates. List pending entries with `resourcify entry`. Apply the evidence-first presentation principles from `reconcile`; resource relationship decisions and entry adoption use different commands.

### 4. Review, rebuild, and evaluate

After the owner approves an individual nomination:

```bash
resourcify entry adopt --index <nomination-index>
resourcify entry build
resourcify findability eval --set <scenario-set> --baseline <previous-evaluation>
```

Compare first-step narrowing, retrieval steps, and empty-result classification. A baseline regression produces exit code 2. Restore the prior entry-layer configuration when the batch degrades results, then rebuild and reevaluate. If results remain unchanged, stop adding aliases and reassess the cause.

## Output and decisions

Return the accepted entry-layer changes, evaluation comparison, pending nominations, and content defects. For each defect, identify affected material, observed task, impact, and suggested correction.

The owner approves aliases and dimensions and confirms content-organization findings. Keep registry IDs, keys, and resource bodies unchanged. Coverage and organizational defects require explicit handling; aliases must not conceal them.
