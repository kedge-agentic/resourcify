---
name: reconcile
description: Present unmatched resources and relationship or fact nominations for owner review, then apply approved decisions. Use when reconciliation reports pending decisions or a nomination queue requires review. Use ingest to run extraction and publication.
---

# Reconcile pending decisions

Prepare evidence for the responsible owner and apply the resulting decisions without changing the meaning of existing references.

## Inputs and classification

```bash
resourcify reconcile --pending --kind <kind>
```

Review unmatched records before nominations. An unmatched record existed in the previous batch but cannot be located in the new structure, or (`moved`) its position still exists but its old content now appears at another position, which suggests renumbering. `seenAt` lists those positions; it is a hint, not an identity match.

Assign unmatched resource decisions to the content owner. Route fact and entity nominations to the appropriate fact owner, and advisory publication to the content owner. For external providers, use the instance's declared authority and review process.

Present nominations supported by explicit or computable evidence before model-generated nominations. Label provenance and uncertainty; similarity or a matching name alone does not establish a relationship.

## Decision presentation

For each item, provide:

1. Previous resource: ID, key, relevant content, source, document identifier, effective dates, and known reference counts, including external references.
2. New resources in the same scope: candidate IDs, content differences, fingerprints, and source versions.
3. Evidence: explicit replacement text, computable structural comparison, or labeled model inference.
4. Applicable actions without a preselected default.

Report unavailable reference counts as unknown and obtain the owner's assessment of the resulting uncertainty. Never infer zero references.

| Action | Use when |
|---|---|
| Replace with an entry | Evidence establishes a successor; for `moved`, the entry now at the `seenAt` position |
| Replace with a container | Reorganization prevents reliable item-level matching |
| Retire without successor | Evidence establishes withdrawal without replacement |
| Retain as active | The owner rejects the nomination with a recorded reason |
| Retain the position match (`keep` on `moved`) | The owner confirms the entry was revised in place, not moved |
| Defer | Evidence or a decision is incomplete |

A correction is not a decision action: correct the entry and commit it again, which records a new version of the same ID (`correctedBy` is rejected). Include container-level actions when relevant.

The framework never selects a side of a conflict. Present both sides to the owner. After owner review, record the decision as a `supersededBy` relation or retire one side; the conflict then no longer exists. Every decision that changes an entry's fate carries the owner's reason: `supersededBy` needs `basis`, and `retire`, `inherit` and `keep` need `reason`. A decision file missing one is rejected whole. When the owner cannot state a reason, use `skip`. Queue reduction is not a reason to dismiss a candidate.

## Apply approved resource decisions

```bash
resourcify reconcile --apply <decision-file>
```

Record the reviewer, timestamp, evidence, and action for each item.

- Replacement retires the old entry and adds the appropriate outgoing relationship.
- Withdrawal without replacement (`retire`) retires the entry without a successor. It does not inherit a container's replacement; reading it returns `retired`.
- When a container is replaced as a whole and its children cannot be matched one by one, decide the children with `inherit`: they are retired and answer through the container. Apply the container decision first; `inherit` is rejected when no container above the entry has been replaced.
- Retired entries retain their last key, fingerprint, and source references.
- IDs are never reused.
- To retire a single committed entry outside a reconcile batch (for example one side of a resolved conflict), run `resourcify retire <id> --basis '<reason>' [--superseded-by <id>]`. The reason is required; the command fails without `--basis`.
- Unmatched records are not automatically classified as additions.
- Batch inheritance is permitted only after the owner approves the container decision and confirms the complete affected-child list.

Return control to `ingest` for reconciliation and validation of the current staging batch before publication.

## Fact and advisory nominations

Fact changes update the selected fact authority, not resource body content. Preserve historical facts, intervals, and evidence. Publish an advisory only after the responsible owner confirms its applicability to the resource.

For local nominations, use the existing nomination queue and apply operation. The fact store is a plugin; the registry must declare it (`resourcify init --path <registry> --plugin @kedge-agentic/resourcify-facts`):

```bash
resourcify nominate --list
resourcify nominate --apply <decision-file>
```

For externally maintained facts, use the provider's approved workflow rather than duplicating writes locally. Retain low-confidence entity matches as candidates. Resource content and versions remain unchanged when an external fact changes.

## Output

Return the decision record, applied resource relationships, fact or advisory outcomes, deferred items, and responsible owners. Mark unresolved items explicitly and state the next required review or ingestion step.
