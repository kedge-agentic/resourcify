---
name: record-change
description: Turn something a person just told you into a reviewable change. Capture the words as immutable evidence, extract the fact, find the records it affects, and submit one proposal. Use import-doc when a document arrives instead, and explore for retrieval only.
---

# Record a change someone reported

A person says a fact changed: someone left a role, a threshold moved, a contact is no longer valid. Turn it into evidence, a fact, and a proposal a person can review. Nothing here rewrites resource text.

Step 3 uses the fact plugin and steps 4–5 use the proposals plugin. The registry must declare both:

```bash
resourcify init --path <registry> --plugin @kedge-agentic/resourcify-facts --plugin @kedge-agentic/resourcify-proposals
```

## What this skill does not do

Do not edit the body of any existing resource. When a fact changes, the resources that mention it stay exactly as they are: the material still said what it said on the day it was published. The change attaches as an advisory alongside them, so their content and versions do not change and reconciliation is unaffected.

Do not guess a missing date, a missing successor, or a missing subject. An incomplete fact is not a small problem: it silently becomes the answer a later question gets.

## Procedure

### 1. Capture the words as evidence

A remark cannot become a fact on its own. A fact needs evidence, and evidence needs an identity.

```bash
resourcify add --segment <group> --segment <slug> --text '<what the person said, verbatim>'
```

This registers the words as an immutable original and derives an entry from it. Keep the wording verbatim, including hedges such as "I think" or "from memory": those are what a reviewer needs in order to judge the claim.

Writing the same position again is a revision of the entry, and the earlier capture is superseded rather than replaced. The original wording stays retrievable, which is why a fact's evidence points at the original and never at the derived entry.

### 2. Extract the structured fact

From the captured text, determine: subject, attribute, value, effective date, and which kind may establish this attribute. Run `resourcify kg kinds` (facts plugin) to see which kinds declare `asserts` and which are swept for mentions; the core `describe` does not show them.

Ask the person for anything missing. Report exactly which field is unknown rather than proposing a placeholder. If the effective date is unknown, say so; the date a remark was made is not the date a fact changed.

### 3. Find the records the change affects

```bash
resourcify kg sweep --subject <subject> --attribute <attribute>
```

The search is limited by each kind's `mentions` declaration. Search former values as well as the subject: the body of a procedure often carries a person's name without the role name. A literal name match supports a candidate, not a confirmed identity.

### 4. Submit one proposal

Submit a single proposal carrying every change at once, through the `propose` tool of whichever facade is connected. Each item needs a `mode` from the closed set and a `payload`:

| What changed | Mode | Applies without a person |
|---|---|---|
| The captured words become a resource | `add` | Yes, when the position is free and validation passes |
| A new current value | `assert-fact` | Yes, when evidence is registered, the interval is clean, and the statement establishes rather than quotes |
| A record mentions the old value | `advise` | No. An agent's advisory always waits for review |
| A name resolved to an entity | `link-entity` | No. Entity resolution is confirmed only by a person |

An `advise` payload carries `id`, `text`, `evidence`, `from` (the date the fact changed) and `fact` (the fact id). Without `from`, the advisory is returned for every query date, including dates when the record was still correct.

Record `base` on every item: the fingerprint the item was written against, or the current value it assumed. Without it, a proposal written against one version of a record silently overwrites an edit somebody made in between, and every other check still passes.

Set `dependsOn` where an item needs an earlier one, such as a fact that cites the capture from step 1.

State in `why` what a reviewer needs in order to decide: which sentence in the captured text supports this item, and what remains unverified.

### 5. Hand the rest to a person

```bash
resourcify proposals
resourcify proposals <proposal-id>
```

Items needing judgement stay in the proposal. Report the proposal id, what applied on its own, and what is waiting. Do not ask for approval of the mechanical items; they are already applied and listed in the result.

## Completion and output

Report the captured evidence id, the fact and its interval, the number of affected records, the proposal id, and every field that remained unknown. Name the unverified parts explicitly: a report that lists only what succeeded reads as if nothing is outstanding.
