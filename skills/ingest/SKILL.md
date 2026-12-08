---
name: ingest
description: Register sources, stage extracted records, reconcile changes, validate results, and publish resource updates. Use for new material, extractor changes, or reprocessing. Use reconcile for pending decisions and add-kind for undeclared resource types.
---

# Ingest resources

Execute the instance's resource construction workflow while preserving published identities and source evidence.

## Preconditions

All affected kinds must be declared. Obtain the source location, candidate file, extractor version, previous registry when applicable, and scenario evaluation set. Use `add-kind` for undeclared types.

Extraction rules belong to the instance. Record extractor errors and affected sources for the instance maintainer; do not add domain-specific extraction rules to this skill.

## Procedure

### 1. Register the source

```bash
resourcify source add --kind <source-kind> --locator <source-location> --segment <segment-value>
```

Repeat `--segment` for the declared structure. Supply `--doc-number`, `--from`, and `--basis printed` when supported by source evidence.

Record the original-byte fingerprint, document identifier, location, acquisition time, and available validity information. Preserve unknown values. Do not substitute publication date for an unknown effective date.

For an existing document identifier, compare original-byte fingerprints. Reuse an identical source; register a distinct source when the original bytes differ, preserving the prior record.

### 2. Stage extractor output

```bash
resourcify ingest --kind <kind> --from <candidate.json> --source <source-id> --extractor-version <version>
```

The candidate file follows `{kind, extractorVersion, records:[{segments, title, data, sources, provenance}]}`. The framework generates keys, fingerprints, IDs, and version ids. Confirm that each source reference resolves to a registered source and is consistent with the supplied source ID. When the kind is the unit of a field with a `locator` scheme, write each location as `sources[].locator` in that scheme's shape; validation reports a wrong shape as an error and a missing location as a warning.

Use a fresh, dedicated output directory for each extraction batch, or clear only validated generated artifacts owned by the extractor. Prevent stale output from being included in a new batch.

Increment `extractorVersion` after extractor changes and perform full reconciliation. If a previously populated kind becomes empty, stop and report the anomaly before publication.

### 3. Reconcile

```bash
resourcify reconcile --kind <kind> --against <previous-registry-root>
```

Omit `--against` when comparing against the current registry.

| Result | Condition | Action |
|---|---|---|
| Unchanged | Same position and fingerprint | Preserve ID; a change in title, sources, or provenance gets a new `metadata` version |
| Revised | Same position, different fingerprint | Preserve ID, update content, and record a new `content` version |
| Added | Present only in the new batch | Assign a new ID |
| Unmatched | Present only in the previous batch | Stop publication and request a decision |

When an added record takes the position of a retired entry (for example after a manual retire and a re-import), reconciliation prints a clue naming the retired or superseded id and its recorded reason, and writes it to `_reports/`. It does not block and does not reuse the old id. Report the clue to the owner; whether the new record is the same object is the owner's decision.

Exit code 2 from reconciliation indicates pending decisions. Pass unmatched records and relationship nominations to `reconcile`. Continue only after decisions for the current staging batch are applied and reconciliation succeeds.

### 4. Validate

```bash
resourcify validate --kind <kind> --report json
resourcify findability eval --set <scenario-set> --baseline <previous-evaluation>
```

`findability eval` comes from the findability plugin; run it when the registry declares it (`resourcify init --path <registry> --plugin @kedge-agentic/resourcify-findability`). Inspect the report as well as the exit code. Check expected content, unexpected output, coverage, and each `uncovered` reason. Treat unexplained omissions as defects. Compare sampled extraction boundaries with the originals; structural checks alone do not establish extraction accuracy.

Evaluate first-step narrowing, retrieval steps, and empty-result classification against the scenario set. Send retrieval regressions to `curate-entry`. Stop publication after failed validation or unresolved acceptance failures; do not weaken checks to make the batch pass. Current CLI behavior does not enforce every workflow acceptance requirement.

### 5. Publish and build the index

```bash
resourcify commit --kind <kind>
resourcify index build --kind <kind>
```

Verify that the index contains ID in the first column and key in the second, and excludes body content. Preserve companion metadata separately from content fingerprints. Each changed entry record gets a new version id; the index carries it in the `version` column.

## External handoff

Before processing new or updated material, inspect the instance's `external` declaration. When dependencies exist, read the ingestion rules in [External-system collaboration](../../docs/reference/external-systems.md).

After resource publication, pass added, revised, and retired IDs with their version ids to the configured adapter (`resourcify changes` lists each new version with its scope and previous version). Recheck entity mappings and evidence dependencies. For fact establishment or mention processing, continue with the classification step in `import-doc` without registering the same resources again.

Resource retirement alone does not terminate an external fact. Use only authorized provider operations. Record resource publication and external processing separately; a provider failure leaves external work pending and does not constitute completion of the combined service.

## Output

Report batch identity, extractor version, reconciliation counts, validation results, published resources, pending decisions, and external processing status. Include evidence references and provider receipts when available.
