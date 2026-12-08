---
name: model-scenarios
description: Define resource types, reference granularity, coverage, and external-system requirements before converting existing material into a resource library. Use when the intended scenarios or resource boundaries are not yet defined; use add-kind when a resource type is already specified.
---

# Model scenarios

Produce a scenario model that explains which resources and external capabilities are needed to complete the intended tasks.

## Inputs and scope

Use the requested business outcomes, intended users, available material, and existing system capabilities. Establish at least one concrete scenario before inspecting material structure. This workflow produces planning documents; it does not implement extractors or change registry data.

Within this project, a resource must have an identifiable source, be read-only to consumers, and require external reference by stable ID. User-authored product objects are outside this resource model. Facts described by documents belong to supporting systems; their source documents may still qualify as resources.

## Procedure

1. Record each scenario as a user, objective, required object, and representation. Separate requests for source text, current or historical facts, and relationship analysis. Decompose mixed requests into the conclusions they require.
2. Group candidate resources by the object being referenced, rather than by the consuming role. Exclude candidates with no identified scenario.
3. Inspect representative material and select the representations required by each scenario: text, editable generation source, rendered image, or fingerprint. Prefer generation source when reproducible rendering satisfies the requirement.
4. Specify reference and reconciliation granularity separately. Use the coarsest reference unit that satisfies the scenario and the smallest natural reconciliation unit. Units used only for reconciliation may have IDs without appearing in the public index.
5. Give independently referenced units their own IDs. Assign container IDs where cross-level replacement or container views require them; a key prefix is not a reference target.
6. Record coverage, expected resource IDs, new types, temporal metadata requirements, and estimated volume. Backfill expected IDs after construction and maintain the evaluation set when scenarios change.
7. Record differences between task vocabulary and source terminology for `curate-entry`. Do not create aliases during scenario modeling.

## External requirements

Keep an explicit `external` section in the instance's scenario model, including when no external dependency is required. For scenarios with external dependencies, read [External-system collaboration](../../docs/reference/external-systems.md) and define:

- Solution capabilities: provider, integration status, authoritative owner, entity mapping, evidence references, available operations, permissions, and failure states.
- Scenario obligations: ingestion and update triggers, retrieval triggers, inputs, required results, completion criteria, and fallback behavior.
- Lifecycle handling: new documents, revised or retired resources, and changes originating in the external system.

Declare resource coverage separately from readiness to complete the combined service. A successful resource lookup does not establish that an external dependency is available or verified.

These declarations are instructions for the instance. They are not additional supported fields in `coverage.json` (owned by the findability plugin `@kedge-agentic/resourcify-findability`), and the CLI does not automatically orchestrate external services. Reuse existing providers when their capabilities satisfy multiple scenarios.

## Outputs

### Candidate resources

| Candidate kind | Layer | Reference unit | Reconciliation unit | Representations | Estimated volume | Scenario |
|---|---|---|---|---|---|---|

### Coverage and retrieval evaluation

| Scenario | Resource coverage and reason | Expected resource IDs |
|---|---|---|

Coverage must be explicit. Expected IDs may be marked pending until construction is complete.

### External obligations

| Scenario | Capability, provider, integration status | Ingestion and update effects | Retrieval trigger, inputs, evidence | Completion and fallback |
|---|---|---|---|---|

For a source-text-only scenario, record `external: none` in the planning document. For a current approval assignment, specify a confirmed position ID, target date, assignment lookup, validity interval, and supporting evidence. If the provider is unavailable, report that the current assignment remains unverified.

Include acceptance cases for resource-only retrieval, external verification, mention-only documents, missing effective dates, provider failures, and resource or external-state changes.

## Decisions requiring the owner

Present concrete options for reference granularity and excluded scenarios. Reuse decisions already approved for the instance. Report any remaining scope or granularity decision before proceeding to `add-kind`.
