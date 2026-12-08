---
name: add-kind
description: Define a resource kind after its scenarios and reference granularity are approved. Specify keys, fingerprints, provenance, relationships, and validation fixtures. Use model-scenarios when resource boundaries remain undecided, and ingest for full data processing.
---

# Define a resource kind

Create one type declaration and its validation fixtures per invocation.

## Preconditions

Use the approved candidate from `model-scenarios`. Confirm the reference unit and intended consumers before defining the type. Published key and fingerprint rules are compatibility contracts; changes require an explicit migration.

## Type declaration

1. Define ordered key segments using structural location: collection, edition, document category, chapter, section, or local sequence number. Exclude titles, body text, summaries, and semantic labels. A correction to body text must not change the key.
2. Prefer printed identifiers. Where no identifier exists, limit sequence numbers to the smallest relevant container so that extraction changes do not renumber an entire document.
3. Specify a fixed segment count and the meaning of optional segments. Preserve empty segments as empty strings; `A//03` and `A/03` must remain distinguishable.
4. Select a separator absent from all observed segment values. Check candidate separators and key collisions using the instance's candidate sample.
5. Specify fingerprint fields and normalization rules, including whitespace, character width, and punctuation. Include content changes consumers need to detect. Exclude companion metadata such as `validity`, `status`, forward references, and advisory records.
6. Declare field-level provenance using the supported values: `printed`, `ocr`, `derived`, `model:per-item`, `model:page-transcription`, and `human`. Record the applicable checks: bidirectional for printed/OCR content, dependency checks for derived values, and the available one-way checks for model output.
7. Omit `conflictPolicy`, or set it to `none`. The framework never selects a side of a conflict; a person resolves it. A declaration with `latest-effective` is rejected as a whole.
8. Declare permitted relationships, including whether replacement may target a container at another level. For source types, specify the origin of `docNumber` and `validity`.
9. Declare `asserts` only for types authorized to establish the relevant facts. Types that merely mention facts do not acquire assertion authority. `asserts` and `mentions` belong to the facts plugin: the core stores them unchanged and does not check them; check them with `resourcify kg kinds`.
10. When entries of this kind are resources that consumers obtain in parts (for example, a textbook with figures and statements), declare `fields`. Each field names a `unit` kind, a `description` for consumers, `forms`, and optionally `granularity` labels and a `locator` from the closed set `page-rect`, `page-quote`, `char-range`, `time-range`, `table-cell`. Units belong to a resource by key prefix, so each unit kind needs more key segments than the resource kind, and the resource kind cannot have an optional last segment. Declare only fields whose unit kind exists; do not describe how consumers use the field. When a field declares `locator`, unit records carry the location in `sources[].locator`, next to the `sourceId` it refers to, and validation check V08 enforces the scheme's shape. Locate text on a page with `page-quote`: the page number plus the quote, which is the text of the first non-derived text form with a `content` path, so the field must have one; strip markup such as `text/markdown` emphasis before searching the page; add `prefix` or `suffix` only when the same text occurs twice on that page. Use `page-rect` for non-text content such as figures, and for text on scanned pages without a reliable text layer: write `rect` for one rectangle or `rects` for several separate parts; a unit spanning pages takes one `sources[]` item per page. One unit kind takes one locator scheme and one list of forms. List each representation of the unit in `forms` as `{ format, content, derived }`: `format` is the media type, naming markup precisely (`text/markdown`, not `text/plain`); `content` is the dotted path in the unit record that holds the content or its in-site reference, such as `data.text` or `data.ref`, required for every form when there is more than one; set `derived: true` for forms produced by a program or model from the source, such as figure descriptions, OCR text, transcripts, and translations. Agents use derived forms to choose and find, never as quotations. When a generation source exists (LaTeX for a formula, cells for a table, diagram source), declare it as a form and compute the fingerprint from it, not from a rendering; never include derived forms in fingerprint fields (V10 warns). For files, store a reference the host can resolve, such as a path relative to the volume directory, never a deployment's http URL: the registry outlives any one deployment. The framework never reads or serves the bytes. Validation check V09 requires a value at each declared path (an error for source forms, a warning for derived ones), and V10 warns when `derived` disagrees with the unit's `provenance`. Register every unit as its own entry, including page images; units that are not registered cannot be counted or listed. A unit has one key: when it belongs to two structures (a figure belongs to a section and is printed on a page), key it by the structure consumers cite and browse, and put the page and rectangle in the locator; keyed by page, the section cannot list its figures and `get` cannot return the section among its containers. A kind that declares a field for unit kind B is B's container: superseding it as a whole passes to its units, `view` lists them, and `get` on a unit returns its containers, nearest first. Segment names never establish containment.

Keep extraction heuristics in the instance extractor, not in the type declaration.

## Validation

Command examples use placeholders; substitute instance values before execution.

```bash
resourcify keystat --kind <kind> --sample <candidate.json> --candidate-sep '/' --candidate-sep '|' --candidate-sep ':'
resourcify validate --kind <kind> --fixtures fixtures/<kind>/
```

Require zero separator occurrences within segment values and zero unexplained key collisions. Investigate duplicate records or missing structural distinctions when keys collide. Correct the structural definition; do not append content hashes to conceal collisions.

Provide candidate records under `fixtures/<kind>/pass/` and `fixtures/<kind>/fail/`. Cover segment grammar, empty segments, embedded separators, missing fingerprint fields, and unsupported provenance. The failure directory must contain negative cases. See the repository's `fixtures/sop-step/` for the existing fixture format.

## Owner decisions and output

Confirm segment sources and optional-segment semantics with the responsible owner unless already approved.

Return the type declaration, positive and negative fixtures, validation results, and unresolved decisions. State how editions are represented: within the key, or as distinct sources connected by relationships. Full extraction and publication belong to `ingest`.
