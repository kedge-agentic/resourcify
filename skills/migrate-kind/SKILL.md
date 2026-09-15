---
name: migrate-kind
description: Change a resource kind that is already declared and already has entries. Plan the migration, report what breaks for consumers, and apply it only after an owner approves. Use add-kind to declare a new kind instead, and reconcile for pending decisions on content.
---

# Migrate a declared kind

A published key grammar and fingerprint rule are compatibility contracts. Changing one is not an edit; it is a migration with a blast radius, and the radius has to be stated before anything moves.

## The invariant

**Ids never change.** A migration changes where an entry sits and how its content is digested. It does not change what the entry is. Every consumer holding an id keeps a working reference through any migration in this skill.

The prefix is the one field that cannot be migrated at all. Ids are minted once and never reused, so a new prefix means every id is replaced and every reference already handed out breaks. The command refuses it; do not look for a way around it.

## Tiers

| Change | Tier | What it costs |
|---|---|---|
| Add or remove `asserts` or `mentions` | Safe | Nothing is touched. Existing facts and advisories stay |
| Change `conflictPolicy` | Safe | Only companion computation changes. Conflicts previously settled by policy reappear for a person |
| Rename key segments | Safe | Segment names are labels for error messages. Keys are built from values, so no key changes |
| Change the number of key segments | Rekey | Every key is recomputed. **The new segment value cannot be inferred and must be supplied per entry** |
| Change the fingerprint rule | Refingerprint | Every fingerprint is recomputed. Consumers holding fingerprints see the whole library as revised |
| Change the prefix | Forbidden | Refused |

## Procedure

### 1. Establish that migration is the right answer

Run `resourcify describe` and read the current declaration. Confirm the kind already has entries; a kind with none needs no migration, only a corrected declaration.

Ask what is actually wrong. Two cases look alike and are not:

- The segments cannot tell two editions apart. `resourcify audit --schema` reports positions where material was refused because the bytes differed at an occupied key. That is a real segment shortage.
- One document was filed at the wrong position. That is a content decision, not a declaration problem; do not migrate a whole kind to fix one entry.

### 2. Write the new declaration and read the plan

Put the complete new declaration in a file, then:

```bash
resourcify migrate --kind <kind> --to <new-declaration.json>
```

The plan changes nothing. It reports each field that differs, the tier, how many entries are affected, which keys change, whether every fingerprint moves, and which open proposals it would invalidate. Read all of it before continuing.

### 3. Supply new segment values when the segment count changes

The framework cannot invent the value of a segment that did not exist. Provide a file mapping each entry id to its full new segment list:

```json
{ "sop_01M2...": ["refunds", "first-review", "01"] }
```

```bash
resourcify migrate --kind <kind> --to <new-declaration.json> --keys <mapping.json>
```

Take the new value from something printed on the material, exactly as `add-kind` requires. Two entries mapped to the same position is a collision and the plan refuses it rather than letting one silently overwrite the other.

### 4. Get an owner's approval, then apply

Report to the owner: the tier, the entry count, a sample of the key changes, and whether consumers will see the library as revised. Apply only after approval:

```bash
resourcify migrate --kind <kind> --to <new-declaration.json> [--keys <mapping.json>] --apply
```

The plan is written to `_decisions/` so the basis can be reviewed later.

### 5. Deal with the consequences

**Open proposals for this kind are superseded.** Anything written against the old declaration no longer holds, so the whole batch is invalidated rather than re-evaluated item by item. Regenerate what is still needed.

**After a refingerprint, tell the consumers.** Every party holding a fingerprint will now compute a mismatch and read the library as wholly revised. That is exactly what a fingerprint is for, which is also why a silent change is unacceptable.

Then verify:

```bash
resourcify validate --kind <kind>
```

## Completion and output

Report the tier, what changed, how many entries were rewritten, how many proposals were superseded, where the plan was recorded, and which consumers need to be told. State plainly if anything was left unmigrated and why.
