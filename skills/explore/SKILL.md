---
name: explore
description: Retrieve resources for a defined task, cite stable IDs, and handle version status. Perform external verification when a scenario requires current facts, historical values, or relationship analysis. Use for retrieval and evidence-based answers, not ingestion or reconciliation.
---

# Retrieve and verify resources

Find the evidence needed for the task and state the conclusions supported by it.

## Define the task

Identify the requested conclusion, resource scope, and target date. Distinguish source-text questions from requests for current facts, historical facts, or related impacts.

Inspect the instance's `external` declaration. When external verification is required, read the retrieval rules in [External-system collaboration](../../docs/reference/external-systems.md). Determine the provider, required evidence, completion criteria, and fallback behavior. Report missing integrations instead of inventing interfaces.

## Retrieve candidate resources

The index is organized by key prefixes. TSV files contain column headers, followed by ID and key as the first two columns; body content is retrieved separately.

1. List available resource kinds.
2. Select a key prefix appropriate to the task.
3. Search within the selected index file.
4. Extract candidate IDs.

```bash
ls <index-root>/
ls <index-root>/<kind>/
grep -i '<term>' <index-file.tsv> | cut -f1
```

If document paths cannot narrow the task, use the entry layer's alternate search dimensions:

```bash
resourcify entry axes
resourcify entry find '<user-query>'
```

Use the same entry lookup when task vocabulary differs from source terminology. A failed term search does not prove that the library lacks relevant content.

Stop the current narrowing operation when a relevant ID is available, the current level is sufficient, or two consecutive narrowing attempts do not reduce the result set. Then retrieve evidence, change the search dimension, or report the retrieval limitation as appropriate. These conditions do not end required status handling or external verification.

## Read content and status

```bash
resourcify get <resource-id>
```

Process both `entry` and `companion`. `containers` lists the resources that enclose the entry, nearest first; to move up (from a statement to its section, then its chapter), `get` one of those ids instead of searching again.

To learn which parts a resource offers before retrieving them, read its description:

```bash
resourcify describe <resource-id>
```

Each field gives its unit kind, its forms (format, where the content is, and whether it is derived), locator scheme, and unit count. Choose the form the task needs before fetching. A derived form (a model-written figure description, OCR text, a transcript) helps you choose; do not quote it as source text. A field marked `out-of-scope` exists but its units are not mounted; report that instead of treating the field as empty. `not-described` means the kind declares no fields; read the entry itself.

To enumerate the units of one field, page through them, then read each needed unit with `resourcify get`:

```bash
resourcify list <resource-id> <field> --offset 0 --limit 50
```

`no-such-field` lists the declared field names; use one of them instead of guessing.

| Returned state | Required handling |
|---|---|
| `supersededBy` | Read the returned terminal target when needed; do not reconstruct the forward chain |
| `correctedBy` | Retain the original entry and apply the correction to the affected part |
| `conflictsWith` without `resolvedBy` | Present both records and state that the conflict is unresolved |
| `resolvedBy: policy` | Identify the policy-based selection and the alternative |
| Expired `validity.to` without a successor | State that no current replacement is available |
| Advisory | Explain the relevant external change while preserving the source's original statement |

The returned target ID does not imply that its body has been retrieved. Read replacement content and correction evidence as required.

For a complete effective sequence, request the container:

```bash
resourcify view <container-id> --as-of <date>
```

Use the returned order, replacement handling, corrections, conflicts, and removal records. Do not interleave children from different versions manually. A date-filtered view does not by itself prove that an earlier revision's original body is retained; verify source versions for historical-text requests.

When a document already cites resources, check all its references in one call before relying on them:

```bash
resourcify resolve 'ref://<kind>/<id>?v=<fingerprint>' …
```

Handle each result by its `state`. `superseded`: read the `supersededBy` target; when `successors` is given instead, report it and do not choose one. `retired`: state that no replacement exists. `changed`: the content differs from the cited fingerprint; read it again. `kindMismatch`: report the wrong kind in the reference. `inherited.via`: say that the cited entry was not replaced one-to-one; its container was replaced as a whole. `advisory`: the entry is current, but something outside the material changed (for example a person it names); report it to the author. Whether to replace a reference in the document is the author's decision.

## Verify external conclusions when required

Skip external queries for source-text-only tasks unless the scenario explicitly requires them. Otherwise:

1. Obtain the confirmed entity ID, attribute or relationship, target date, and permitted scope from the instance mapping.
2. Call the declared and authorized provider. The local `current-value` tool does not automatically forward queries to external services.
3. Check result status, validity interval, verification time, and evidence references. Confirm that evidence versions still support the conclusion.
4. Restrict relationship traversal to the scenario's paths and limits. Stop when the required conclusion and evidence are available.
5. Report ambiguity, conflicting results, denied access, missing integration, and unavailable services using the scenario's fallback.

An absent advisory does not remove a scenario's verification requirement. External failures must not be reclassified as resource `not-found` or `not-covered`. Keep retrieval read-only; proposed corrections belong to the import or nomination workflow.

## Handle missing results

| Result | Meaning | Action |
|---|---|---|
| `not-covered` | The coverage declaration excludes the task | State the coverage limit |
| `not-found` | Retrieval did not locate the required resource | Try a relevant alternate dimension, then report the unresolved search |

Without a coverage declaration, use `not-found`, not an inferred `not-covered`. Do not substitute model knowledge for missing resource evidence or unverified external facts.

Record the original task, search path, and result for `curate-entry`, excluding user identity data.

## Output

Provide the supported answer with stable resource IDs and readable labels. Distinguish source statements, externally verified conclusions, and unresolved questions. Include relevant dates, source versions, external evidence, replacements, unresolved conflicts, and expired material without a successor. Use IDs as reference anchors; keys, paths, and titles are descriptive only. When the answer is written into a document, cite each resource as `[title](ref://<kind>/<id>?v=<fingerprint>)` with the fingerprint returned by `get`.
