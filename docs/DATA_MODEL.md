# Graphium — Data Model

This document describes the on-disk shapes Graphium uses: notes,
Knowledge layer documents (Topics / Q&A / Summaries / Claims / Insights / Ideas), the
navigation index, shared storage entries, and the IndexedDB layout of
the browser provider. It is the reference for anyone who wants to read,
write, migrate, or interoperate with Graphium files.

> **Label vs. identifier.** UI labels (English / Japanese) and on-disk
> identifiers differ on purpose — identifiers are part of the file
> format and must not break existing data.
>
> | UI label (EN / JA) | On-disk `WikiKind` |
> |---|---|
> | Topics / トピック | `topic` |
> | Answers / 問答（Q&A） | `answer` |
> | Summaries / 要約 | `summary` |
> | Claims / 知見 | `claim` |
> | Insights / 洞察 | `atom` |
> | Ideas / 発想 | `synthesis` |
>
> Type names (`AtomType`, `SynthesisMode`) and field names
> (`atomType`, `synthesisMode`) also keep the historical identifiers
> for the same reason. The rest of this document uses the on-disk
> identifiers for technical accuracy.

The corresponding source of truth in code:

- `src/lib/document-types.ts` — `GraphiumDocument`, `WikiMeta`, labels
- `src/features/navigation/index-file.ts` — `GraphiumIndex`,
  `NoteIndexEntry`, `INDEX_SCHEMA_VERSION`
- `src/lib/storage/types.ts` — `StorageProvider`
- `src/lib/storage/shared/types.ts` — `SharedEntry`, `BlobRef`
- `src/lib/storage/providers/local.ts` — IndexedDB layout

For *why* the shapes are this way, see [CONCEPT.md](./CONCEPT.md). For
how the layers fit together, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 1. Design principles

A few invariants underpin every schema in this document.

- **Plain JSON.** Notes and Wiki documents are JSON. You can read, diff,
  and grep them without Graphium. Binary attachments are referenced, not
  embedded.
- **Versioned shapes.** Every persisted document carries a numeric
  `version` (notes) or a schema version (index). Mismatches trigger
  migrations or rebuilds.
- **Additive by default.** New fields are optional. Renames and removals
  require a migration path. See §8.
- **Provenance is not optional metadata.** PROV-DM information lives
  next to the content it describes (block labels, inline highlights),
  not in a parallel sidecar that might drift.

## 2. The note: `GraphiumDocument`

### Knowledge Schema system Skill

The Knowledge Schema is a single additive `GraphiumDocument` with `source:
"skill"` and `skillMeta.systemSkillId: "knowledge-schema"`. Its storage ID is
also the fixed string `knowledge-schema`. It uses the existing `SkillMeta`
default version and prompt hash fields, and the existing
`DocumentProvenance` revision chain for edits, default synchronization, and
Reset. It is not a `WikiKind`, is never projected to the note index, and does
not require a document-version or index-schema-version change.

On first creation only, the bundled Schema body is chosen from the current
Graphium UI locale (`ja` or `en`) and that language is stored in
`skillMeta.language`. Later locale changes do not translate or overwrite the
saved Schema. Version synchronization and Reset resolve the bundled default
from the saved `skillMeta.language`, so an untouched older English Schema
auto-updates to the current English default, while an edited older Schema only gets the
standard newer-default notification.

The only operation allowed to change the saved Schema language is the explicit,
confirmed language switch shown while the fixed `knowledge-schema` document is
open. It atomically replaces the body with the selected current bundled default and
updates `skillMeta.language`, version, and default prompt hash while preserving
the document version. Before replacement, the prior full document is stored in
the existing version-snapshot store so it can be restored, and the replacement
is recorded separately as a `knowledge_schema_language_switch`
revision/activity. Ordinary Skill metadata updates still preserve the existing
Schema language.

Each note is a single JSON file (or one row in IndexedDB for the `local`
provider). When a note is loaded, a field whose type does not match the shape
below is removed or replaced with an empty value. Unknown fields are kept, and
so is a string this build does not know in a field with a fixed set of values
(such as `source`, `kind` and `paperSize`), so that a value written by a newer
build survives a save by an older one. The one exception is the `role` of a
saved chat message (§2.5): anything other than `"user"` is read as
`"assistant"`. A JSON file that is not note-shaped (`pages` is not an array, or
holds no page object) is left as it is and does not appear in the note list.

The top-level shape:

```ts
type GraphiumDocument = {
  version: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  pages: GraphiumPage[];

  // ── identity / lineage ──────────────────────────────
  noteLinks?: NoteLink[];           // outgoing links to other notes: notes derived from this one
                                    // and notes linked with an @ in the body. See "Derivation vs
                                    // connection" below. @-links to Knowledge pages are NOT added:
                                    // citing Knowledge is a reference (knowledgeLinks) — its
                                    // lineage is wikiMeta.derivedFromNotes
  derivedFromNoteId?: string;       // upstream note (for derived notes). The only field that
                                    // gives a noteLinks entry a direction
  derivedFromBlockId?: string;      // upstream block within that note
  // NoteLink = { targetNoteId: string; sourceBlockId: string; type: "derived_from" }
  // `type` is a historical name: every entry carries "derived_from", whether it is a
  // derivation or a connection.
  // @-cited document assets (PDF/docx) referenced from this note's body.
  // Each entry is a media-index fileId of the cited material itself (not a
  // note). Cmd-K / chat AI reads each cited asset's full text + highlight
  // memos so you can write from the source. Distinct from noteLinks (notes)
  // and sourcePdfFileId (a note *generated from* a PDF).
  citedAssetFileIds?: string[];

  // ── user-assigned context labels ────────────────────
  // Free-form categories the user attaches by hand (e.g. "lab",
  // "philosophy", "MCP research"). Note-level, multiple allowed. Orthogonal
  // to PROV block labels (procedure/material/…, auto-extracted) and to
  // wikiMeta.theme (a Synthesis-only lens). Used for note-list display /
  // filtering; mirrored to NoteIndexEntry.noteContexts (index v21) and
  // intended to later scope AI context to a chosen context.
  // Notes Graphium generates are pre-filed at creation (the user may change
  // them afterwards): Translate / Extract steps put the note in a per-kind
  // folder (localised "Translations" / "Procedures") plus the source
  // material's folders; a plan made from a chat answer (kind: "plan") and its
  // operation notes go to "Procedures"; a new voice note goes to "Voice notes";
  // notes made by Web clip in earlier versions are in "Web clips". See
  // `src/features/note-context/generated-folders.ts`.
  // A folder never makes a note a plan: that is `kind` below.
  noteContexts?: string[];

  // Note kind (v0.154). "plan" marks a *plan note*: rows of its table with a
  // note per row (the note-link column) become *operation notes* feeding the
  // operations flow and the plan PROV export. "note" is every other note.
  // Every note the app creates carries it (templates set it; anything else
  // defaults to "note"); the user flips it with **Treat as a plan** in the
  // note's ⋯ menu. Absent on notes saved before v0.154 or written outside the
  // app: those are read as a plan when `noteContexts` holds the former
  // reserved folder "計画" / "plan" / "계획" (case-insensitive, sub-folders
  // too). `migrateToLatest` fills the value on load and the next save writes
  // it, so later folder moves (renaming or deleting that folder included)
  // never change the kind. Rule: `resolveNoteKind` in
  // `src/features/note-context/reserved-folders.ts`. Absent on Knowledge and
  // skill pages.
  kind?: "plan" | "note";

  // ── authorship / agent ──────────────────────────────
  generatedBy?: {
    agent: string;
    sessionId: string;
    model?: string;
    tokenUsage?: { input_tokens; output_tokens; total_tokens };
    skills?: string[];            // titles of the skills passed to the generation; absent when none was used
    user?: { username: string; email?: string };
  };
  source?: "human" | "ai" | "skill";   // default: "human"

  // ── conversational layer ────────────────────────────
  chats?: ScopeChat[];              // per-scope AI chat history

  // ── document provenance (edit log) ──────────────────
  documentProvenance?: DocumentProvenance;

  // ── Knowledge layer metadata (only when source === "ai") ────
  wikiMeta?: WikiMeta;

  // ── shared storage refs (Phase 2) ───────────────────
  sharedRef?: { id; type: "note" | "knowledge" | "proposal"; sharedAt; hash; bodyHash?; contentHash? }; // §7.4
  forkedFrom?: { sharedId; hash; authorName; authorEmail; forkedAt };
  // Origin info for a note created from a shared template (§7.1, type
  // "template"). Same shape idea as `forkedFrom` (sharedId/hash) but a
  // different meaning: a fork is a copy of a record, while a note created
  // from a template does not inherit any facts from the template — it just
  // started from its blocks/labels. Kept as a separate field so PROV can
  // treat the two differently.
  templateFrom?: { sharedId?; hash?; userTemplateId?; officialTemplateId?; title; usedAt };

  // ── skill metadata (only when source === "skill") ───
  skillMeta?: SkillMeta;

  // ── layout ───────────────────────────────────────────
  // true = the editor body spans the full window width (Notion's
  // "Full width"). Unset/false = readable fixed-width column (default).
  fullWidth?: boolean;
  // "a4" = the body is fixed to 170mm (20mm margins left and right on an A4
  // sheet; printing matches) and shown as a sheet of paper on a desk. No page breaks (the body still flows).
  // Set at creation when the personal setting "Start new notes on A4 width"
  // (localStorage, off by default) is on and the user starts the note themselves
  // (blank, from a template, imported, or created from a plan-table row; a
  // template/import that already carries fullWidth or paperSize keeps it).
  // Notes made through MCP (create_note, submit_procedure) or by the
  // save-to-graphium skill follow the same setting, read from its mirror in
  // appdata/feature-flags.json. Derived notes copy the source note's width; shared
  // forks and knowledge (Wiki) notes never get it from the setting.
  // The settings buttons "Also switch existing notes to A4" / "Switch all A4
  // notes back to standard" rewrite this field (and drop fullWidth when setting
  // it) in place via the storage provider: doc.modifiedAt and the revision history
  // are left untouched, and notes with fullWidth: true are skipped. The stored
  // JSON is read as is (loadFileRaw, no load-time migration) and only fullWidth /
  // paperSize are replaced, so nothing else is added or dropped. The file's own
  // modified time still advances, but the note index takes its modifiedAt from
  // doc.modifiedAt (v30, §5), so the list's modified date and order do not move.
  // Mutually exclusive with fullWidth. Unset = default layout. Older app
  // versions drop this field on save, which just returns the note to the
  // default layout. On load, a doc with both fields set (A4 wins) or an
  // unknown value (falls back to default) is normalized in memory only; it
  // is written back on the next real edit, never on open.
  paperSize?: "a4";

  // ── external source ─────────────────────────────────
  // Set when the note was generated from an external URL (URL-to-PROV)
  sourceUrl?: string;
  sourceFetchedAt?: string;
  sourceTitle?: string;
  sourceTextFileId?: string;  // media fileId of the persisted URL source text (B-persist)
  // Set when the note was generated from a PDF (PDF-to-PROV)
  sourcePdfFileId?: string;  // media-index fileId of the source PDF
  sourcePdfName?: string;    // display filename
  // Set when the note was generated from a document asset (.docx etc.)
  // imported through the materials library.
  sourceDocumentFileId?: string;  // media-index fileId of the source document
  sourceDocumentName?: string;    // display filename

  // ── plan note backref (reserved) ───────────────────
  // Meant for execution notes when one source describes multiple
  // synthesis procedures and a separate plan note groups them, kept
  // apart from `derivedFromNoteId` (membership is not derivation).
  // Nothing writes it today: ingestion produces one note per source
  // (ARCHITECTURE.md §3.2 "URL / PDF → PROV ingestion").
  partOfPlanNoteId?: string;

  // ── intake origin (note-dedupe) ─────────────────────
  // Set only for notes created through the intake feature
  // (`features/intake`). Used to recognize "the same file dropped again":
  // if a re-imported file's content hash matches an existing note's
  // importSource.contentHash (mirrored on the index as importSourceHash,
  // §5, v26 — matched by content, independent of filename/title), intake
  // reuses that note instead of creating a duplicate. A hand-authored note,
  // or one created any other way, has no `importSource`.
  importSource?: {
    path: string;         // relative path at import time (filename only for a single-file drop); "" in a shared copy
    contentHash: string;  // sha256 of the imported file's bytes, same format as computeBlobHash
    importedAt: string;   // ISO 8601
  };

  // Source date (v0.155): when the source this note records is from — a
  // paper's publication date, a blog post's date, the date of a meeting.
  // Only the digits that are known: "YYYY" / "YYYY-MM" / "YYYY-MM-DD"
  // (a year-only source is never padded to "-01-01"). Kept apart from
  // `createdAt`, which stays the moment the note was made in Graphium, so
  // importing an old source never rewrites its provenance. Set from the date
  // line under the note title ("Source 2016 · Created 2026-11-22"), inherited
  // from the material a procedure note is made from (§ materials
  // `MediaIndexEntry.sourceDate`), or through MCP (`create_note`'s `sourceDate`,
  // `set_source_date` for an existing note). Parsing and validation:
  // `src/lib/source-date.ts`. Mirrored to NoteIndexEntry.sourceDate (index v38).
  // The precision is the stored form itself, so a cut-off test can tell
  // "before", "after" and "cannot tell": `compareSourceDateToCutoff("2012",
  // "2012-06-01")` is "overlaps", `("2012-05", "2012-06-01")` is "before".
  // A restored version keeps the current source date (it is about the
  // source, not the body).
  sourceDate?: string;

  // What the source date means (v0.155): "published" (publication / posting),
  // "presented" (a talk), "recorded" (the day minutes or an experiment were
  // recorded) or "other". Absent → unknown, never assumed to be "published".
  // Only present with `sourceDate`; removing the date removes it. Set through
  // MCP (`create_note` / `set_source_date`); the app keeps it but has no
  // picker for it yet. Mirrored to NoteIndexEntry.sourceDateKind (index v38).
  sourceDateKind?: "published" | "presented" | "recorded" | "other";

  createdAt: string;   // ISO 8601 — when the note was made in Graphium
  modifiedAt: string;  // ISO 8601 — only advances on a save that actually
                        // changes the note's content (see §2.4's sibling
                        // `buildSavedForm` note in ARCHITECTURE.md §3.4
                        // "Unsaved edits"); opening a note and saving it
                        // unchanged does not touch this field. Adding a
                        // note to a folder, taking it out, or renaming or
                        // deleting a folder rewrites `noteContexts` without
                        // advancing it
};
```

#### Derivation vs connection (`noteLinks`)

`noteLinks` holds two kinds of note-to-note line in the same shape:

| Kind | Written by | Direction |
|---|---|---|
| **Derivation** | "Derive", creating a note from a table row, the slash "New note", the meeting note's minutes note, splitting a note at a step, "Continue in a new note" under a step — every flow that *creates* a note from this one | This note → the new note. The new note always stores this note in `derivedFromNoteId` |
| **Connection** | An `@` mention in the body, pasting a note link, linking a table row to an existing note | None. A later note often mentions an earlier one ("as in @Trial 5"), so the data alone cannot say which came first |

An entry X → Y is a derivation exactly when Y's `derivedFromNoteId` is X;
every other entry is a connection (`src/lib/note-link-kind.ts`). Stored
notes are never rewritten for this: old data is read with the same rule,
and new `@` mentions keep writing the same entry as before. Readers apply
the rule as follows:

- **Lineage** (`src/features/prov-graph/lineage.ts`, shared by the MCP
  `trace_lineage` and the chat tool): derivations are downstream;
  connections are returned separately as `connections` (one hop, both
  sides — the note that mentions and the note that is mentioned), never
  as upstream or downstream. When a reader has no body for a note (the
  chat only caches notes the user opened), the walk reads that note's
  `noteLinks`, `derivedFromNoteId` and `provLinks` from its index entry
  (v33), which gives the same notes; only the `provLinks` type and step
  title, and imported sources, need the body.
- **Graphs**: the global graph and the note's 2-hop graph draw a
  connection as a reference edge (dashed, no arrow); the lineage views
  (tree, stack, flow) leave connections out.
- The index mirrors `derivedFromNoteId` and marks the `outgoingLinks` that
  come from `noteLinks` (v33, §5.1), so the global graph and the MCP server
  can tell the two apart without reading every note.

**Splitting a note at a step** (`src/features/derivation/split-note.ts`)
moves the steps below a boundary to a new note. It adds no new fields:
the new note stores `derivedFromNoteId` / `derivedFromBlockId` (the last
step that stays), and the original gets the matching `noteLinks` entry.
Everything keyed by block id (labels, provLinks, table annotations, memos
and so on) goes with its block. An `informed_by` line that crosses the
boundary becomes a cross-note one: each output of the earlier step is added
as an input row of the later step, with `sourceEntityId` pointing at the
output. A line whose earlier step has no output cannot be expressed that
way. For the step at the cut, `derivedFromBlockId` still records which
step it continues; any other such line is dropped, after asking the user. The new note copies the
original's `noteContexts` and its own AI-handling mark. A split is refused
when another note receives from, or was derived from, a step that would
move: those notes keep pointing at the original.

When the original note is a row of a plan note (`tableMeta.noteLinks`), a
row for the new note is inserted right below it, together with the plan's
`noteLinks` entry (`src/features/derivation/plan-row.ts`). The new note's
`derivedFromNoteId` stays the original note, not the plan.

**Removing a connection.** The `@Title` in the body is plain blue text, so
deleting it used to leave the connection in `noteLinks`. When a save is
about to write (after the no-write-on-open check), the editor (main and
side peek) drops each connection whose target is no longer referenced
(`src/features/block-link/note-link-cleanup.ts`). A connection is kept
when any of these holds:

- the body (paragraphs, child blocks, table cells) still has the blue
  `@label` of the target;
- a table row is linked to the target in `tableMeta.noteLinks`;
- a block with a `reference` link to the target holds an `@…` the editor
  cannot match to any of that block's targets (a label left behind by a
  rename that has not reached this note yet);
- the target is not in the note index, or the index is older than v33 —
  the editor cannot tell derivation from connection, so it does nothing.

Derivations are never dropped: a derived note need not be mentioned in the
body. A connection dropped by a save is restored by a later save of the
same editor session if the `@` comes back (undo). Notes that still carry
stale connections are cleaned the next time they are edited and saved;
opening a note never rewrites it, and there is no bulk migration.

### 2.1 `version` history

The `version` field tracks the *content shape* of the note (not the app
version). Migrations live in `src/lib/document-migration.ts` and run at
load time.

| `version` | Change |
|---|---|
| **1** | Initial format. `links` field mixed PROV and knowledge layers. |
| **2** | `links` split into `provLinks` and `knowledgeLinks`. |
| **3** | Label values normalized from Japanese brackets (`[材料]`) to internal keys (`material`). |
| **4** | Internal key `result` (Output Entity) renamed to `output`. Phase labels `plan` / `result` introduced. |
| **5** | Inline-type labels (`material`, `tool`, `attribute`, `output`) moved from block-level labels to inline text styles (`inlineMaterial` etc., value = `entityId`). The `page.highlights[]` field was not adopted as the store and is no longer written. `LabelStore` is heading-only (`procedure` / `plan` / `result` / `free.*`), with **table blocks** as the one entity-label exception — see §2.3 (structured tables). |
| **6** | Procedures become `step` blocks. Each `procedure`-labelled heading is converted into a `step` block that **keeps the heading's id** and takes the heading's scope (following blocks up to the next same-or-higher heading, recursively for nested procedures) as its children — so `activity_<id>`, `informed_by` links and block anchors all survive and the generated graph is unchanged. `plan` / `result` labels are stripped (phase was withdrawn; pre-v6 graphs may contain `_plan` nodes that no longer regenerate). Free-form tags are left as inert data. |
| **7** | Same shape as 6; no migration. Written only for a note that contains something added after v0.195.0 (the release that brought the version gate), so that builds from v0.195.0 on open it read-only instead of dropping it. See §8, "Version 7". |
| **8** | Same shape as 7; no migration. Written only for a note that contains something added in v0.219.0 (the `output` of a `python` block). Builds from v0.214.0 to v0.218.x know version 7 but not this, so they open a version 8 note read-only. See §8, "Version 8". |
| **9** | Same shape as 8; no migration. Written only for a note that has an `mcpApp` block an outside assistant placed through MCP and the person has not opened yet (`openGate: "ai"`). Builds from v0.219.0 to v0.220.x know version 8 but not this, so they open a version 9 note read-only. See §8, "Version 9". |
| **10** | Same shape as 9; no migration. Written only for a note that has a `calc` block sharing its variables (`scope: "note"`). Builds up to v0.221.7 do not know this, so they open a version 10 note read-only. See §8, "Version 10". |
| **11** | Same shape as 10; no migration. Written only for a note that has an `mcpApp` block recording where its input came from (`inputSources`) or which server version drew it (`serverReport`). Builds up to v0.222.0 do not know these, so they open a version 11 note read-only. See §8, "Version 11". |
| **12** | Same shape as 11; no migration. Written only for a note that has a handwriting space still being written (an `ink` block). Builds up to v0.224.1 do not know the block, so they open a version 12 note read-only. See §8, "Version 12". |
| **13** | Same shape as 12; no migration. Written only for a note that has a `calc` block using the units in table headers (`units: "header"`). Builds up to v0.232.1 do not know this, so they open a version 13 note read-only. See §8, "Version 13". |
| **14** | Same shape as 13; no migration. Written only for a note that has a `python` block with a caption (`caption`). Builds up to v0.234.10 do not know this, so they open a version 14 note read-only. See §8, "Version 14". |
| **15** | Same shape as 14; no migration. Written only for a note where a hand-drawn image is being rewritten (an `ink` block with `fromImage`). Builds up to v0.234.44 do not know this prop, so they open a version 15 note read-only. See §8, "Version 15". |

A note created by deriving a whole note (or a saved version) copies the
source's content as it is, so it also inherits the source's `version` (1 if the
source has none) instead of a fixed number. The next load then applies exactly
the migration steps the copied shape needs.

Loaders accept any prior version and migrate forward. Saving writes 6, 7, 8, 9 or 10
when the note contains one of the things listed in §8, "Version 7", "Version 8", "Version 9" or "Version 10" (the highest one found); the number
is worked out from the content on every save, so removing those things takes
the note back to 6. The one exception: a `version` above the newest the
build can write (`MAX_DOCUMENT_VERSION`) is kept as it is, so that a newer build does not take the note
for an older shape and migrate it again. From the release after v0.194.1 such a note is loaded read-only and never
written back (§8, "Notes saved by a newer build"), and the fields it does not
know are kept (§8, "Fields a build does not know").

### 2.2 `GraphiumPage`

Pages are the units inside a note (most notes have one). Each page
carries blocks plus the provenance overlays.

```ts
type GraphiumPage = {
  id: string;
  title: string;
  blocks: BlockNoteBlock[];          // BlockNote.js block tree

  // ── block-level labels (#) ───────────────────────────
  labels: Record<string, string>;    // blockId → label key
                                     // v5+: heading-only (procedure / plan / result / free.*),
                                     // plus material / tool / output on table blocks (§2.3)

  // ── provenance graph edges ──────────────────────────
  provLinks: BlockLink[];            // DAG-constrained. type: "derived_from" | "used" |
                                     // "generated" | "reproduction_of" | "informed_by"
  knowledgeLinks: BlockLink[];       // cycles allowed. type: "reference"
                                     // A record with `via: "title-mention"` is a mechanical
                                     // topic-to-topic reference: the topic body names another
                                     // topic's title (see below)
                                     // BlockLink is defined in src/lib/block-link-types.ts
                                     // (re-exported from features/block-link/link-types.ts,
                                     // which keeps only the display metadata)

  // ── inline highlights (legacy) ──────────────────────
  highlights?: InlineHighlight[];    // legacy; the editor does not write it. Inline marks
                                     // live in the text styles (see §2.3). Note duplication
                                     // copies it if present.
  mediaInlineLabels?: Record<string, MediaInlineLabel>;  // for image/video/audio/pdf/file blocks

  // ── table annotations ───────────────────────────────
  tableMeta?: Record<string, TableMeta>;
                                     // tableBlockId → caption + per-column behaviors +
                                     // row-to-note links (see below). Tables stay
                                     // *standard* BlockNote tables whose cells are plain
                                     // strings, so they survive Markdown export; only the
                                     // annotations live here (same approach as
                                     // mediaInlineLabels).

  // ── on-device image OCR ─────────────────────────────
  mediaOcr?: Record<string, MediaOcrEntry>;
                                     // blockId → text read out of an image entirely on
                                     // the user's device (PP-OCRv6 small in the desktop
                                     // app, Tesseract.js otherwise). Each entry has an
                                     // optional `engine` ("pp-ocrv6-small" |
                                     // "tesseract"); entries without it were read by
                                     // Tesseract.
                                     // Optional `altText` / `altEngine`
                                     // ("apple-vision"): a second reading of the
                                     // same image by macOS's built-in Vision
                                     // (desktop app on macOS only), kept for
                                     // *search only* — shown only as a small
                                     // "another reading" box in the image's text
                                     // panel; never part of the body text display,
                                     // the copy action, exports, or anything
                                     // handed to an AI;
                                     // `text` stays the PP-OCR reading. Entries
                                     // without it are read as before.
                                     // An annotation layer over the *standard* image
                                     // block (same approach as mediaInlineLabels), so
                                     // any image can be read later regardless of how it
                                     // was inserted — no dedicated block to paste into.

  // ── block alignment ─────────────────────────────────
  blockAlignments?: Record<string, "left" | "center" | "right">;
                                     // blockId → alignment, for blocks WITHOUT a
                                     // BlockNote `textAlignment` prop (table / audio / file).
                                     // Paragraph / heading / image / video / callout store
                                     // alignment in their own `textAlignment` block prop instead.

  // ── quoted memos ────────────────────────────────────
  memoQuotes?: Record<string, MemoQuoteRef>;
                                     // blockId → the memo a `quote` block was inserted
                                     // from. The text itself is an ordinary BlockNote
                                     // `quote` block (a copy), so Markdown, PROV, search
                                     // and MCP read it as they always did; this layer only
                                     // adds the link back to the memo (§2.7). Same
                                     // annotation-layer approach as mediaOcr. Entries whose
                                     // block no longer exists, or is no longer a `quote`
                                     // block, are ignored by every reader and are not
                                     // written on save.

  // ── image annotations ───────────────────────────────
  imageAnnotations?: Record<string, ImageAnnotation[]>;
                                     // blockId → text, arrows, rectangles, ellipses and scale bars
                                     // drawn over a standard `image` block. The image
                                     // itself is never changed. Same annotation-layer
                                     // approach as mediaOcr. Every coordinate is a
                                     // fraction (0–1) of the displayed image box, so
                                     // annotations keep their place when the image is
                                     // resized. Each item is one of
                                     //   { kind: "text", x, y, text, size: "s"|"m"|"l",
                                     //     box?: "white" | "black" }  (a solid box
                                     //     behind the text, as in figure labels)
                                     //   { kind: "arrow", x1, y1, x2, y2,
                                     //     head?: "both" | "none",
                                     //     weight?: "thin" | "bold",
                                     //     dash?: "dashed" }
                                     //   { kind: "rect" | "ellipse", x, y, w, h,
                                     //     fill?: "tint" | "solid",
                                     //     weight?: "thin" | "bold",
                                     //     dash?: "dashed" }  (a light or
                                     //     solid fill in the outline color;
                                     //     omitted = outline only)
                                     //   { kind: "scalebar", x, y, value, unit,
                                     //     fieldWidth, box?: "white" | "black" }
                                     //     x, y = left end and bottom of the bar
                                     //     (fractions); value = bar length;
                                     //     fieldWidth = real width of the WHOLE
                                     //     image in the same unit; unit is one of
                                     //     "nm" | "µm" | "mm" | "cm" | "m" | "Å"
                                     //     ("um" reads as "µm"). The bar is drawn
                                     //     value / fieldWidth of the image width,
                                     //     with "<value> <unit>" centered above it.
                                     //     Dropped when value or fieldWidth is not
                                     //     a positive finite number (max 1e9), when
                                     //     value > fieldWidth, or the unit is
                                     //     unknown; x is rounded so the bar stays
                                     //     inside the image. Not indexed for search.
                                     // Omitted optional fields mean the default
                                     // (one-way arrow, normal weight, solid line,
                                     // outline only, no text box); only
                                     // non-default values are written.
                                     // plus `id` and `color` ("vermillion" | "orange"
                                     // | "blue" | "green" | "black" | "white" — the
                                     // Okabe–Ito colorblind-safe palette; unknown values
                                     // read as "vermillion"). Readers pass the value
                                     // through `sanitizeAnnotations` (shared notes come
                                     // from other people): malformed items are dropped,
                                     // coordinates clamped to 0–1, text cut at 500
                                     // characters and 20 lines, at most 200 items per
                                     // image and 2000 per note. Entries
                                     // whose block no longer exists or is no longer an
                                     // `image` block are not written on save.
                                     // Print / PDF draw them over the image (the same
                                     // shapes as on screen, as an SVG laid over the
                                     // copied image); Word gets the image with the
                                     // annotations burned into a PNG (the original
                                     // image if that fails). Markdown export is
                                     // text-only and leaves them out. The text of
                                     // text annotations is mirrored into
                                     // `NoteIndexEntry.annotationText` (§5) for the
                                     // note search.

  // ── lineage ─────────────────────────────────────────
  derivedFromPageId?: string;
  derivedFromBlockId?: string;

  // ── deprecated ──────────────────────────────────────
  links?: any[];                     // v1 only; only the migration code reads it
  indexTables?: Record<string, Record<string, string>>;
                                     // superseded by tableMeta (note-link columns);
                                     // only the migration code reads it, writers no longer emit it
  logTables?: Record<string, Record<string, unknown>>;
                                     // superseded by tableMeta (datetime-auto columns
                                     // plus caption); only the migration code
                                     // reads it, writers no longer emit it
};
```

#### Table annotations (`tableMeta`)

There is only **one** kind of table. What used to be two kinds — the *log
table* (rows get a timestamp) and the *index table* (rows link to notes) —
were in truth two behaviors of the **first column**, so they are expressed as
per-column annotations instead. Both are switched on from the column handle
(⋮⋮) menu: "Link rows to notes" on the first column, "Fill in the date/time
automatically" on any column (both are toggles under "Column attributes"). A table can carry both, but not on the same
column (the first column names each row, so a timestamp there would become the
note's title) — the menu greys that combination out. Data saved earlier
with both on one column keeps working and can still be switched off. The
`note-link` column is kept first: when the column order changes so that it is no
longer first, the editor moves it back (`pin-note-link-column.ts`), because the
row name is read from the first column throughout (row icons, PROV row entities,
the plan graph, step inputs).

`protected` is an editing guard, not value validation, and not enforcement: it only
stops edits made in the editor, and anyone holding the note (including someone who
inserted a shared template that carries it) can switch it off. Separately from the
flag, the cells a calc block wrote into a table (its write-back, see `calc-cells.ts`)
and the heading of that column are guarded the same way without any annotation;
cells typed by hand, such as a reference row, stay editable. Automatic writers (date/time
stamping, calc write-back, the note-link re-pinning) and undo/redo bypass the guard.

`select` is an input aid, not value validation: the editor offers the column's
`choices` under the cell, and the picked value is written as ordinary cell text.
Values outside the list are allowed, and editing the list never changes a cell.
Readers must treat `choices` as untrusted (it travels with shared notes): the editor
keeps strings only, trimmed and de-duplicated, up to 200 entries of 100 characters.
It is not combined with `datetime-auto` on one column. In the editor, renaming the
heading moves both the behavior and its list, and deleting the column drops them.

```ts
type ColumnType =
  | "datetime-auto"    // adding a row stamps this column's empty cell with the current time
  | "note-link"        // a row's value can create / open a note of its own
  | "protected"        // column protection: blocks editing the existing cells and renaming /
                        // deleting the heading (rows and other columns stay editable)
  | "select"           // offers a list of choices when a cell is edited (TableMeta.choices)
  | "planned-input";   // plan note only: cell value lists this table's own row
                        // names (separated by "、" or commas), declaring planned (not
                        // yet executed) edges in the plan's Operations graph. Not part
                        // of a note's own PROV graph, but the plan export (§2.7)
                        // writes them as P-Plan Step / Variable / isPreceededBy.
                        // Known limitation shared with
                        // note-link: columnTypes is keyed by header text, so renaming
                        // the header in the table detaches the type until the column
                        // is re-tagged

type TableMeta = {
  caption?: string;                        // any table can be named; empty means no caption
  columns?: Record<string, ColumnType[]>;  // column name → behaviors on that column
  noteLinks?: Record<string, string>;      // row value → note file ID (note-link data)
  choices?: Record<string, string[]>;      // select columns: column name → choices, in order
  source?: TableSource;                    // where an imported table came from
  edgeLabels?: Record<string, Record<string, string>>;
                                           // plan note only: names the user gave to lines in
                                           // the Operations graph, kept on the table holding
                                           // the receiving row — receiving row name → supplying
                                           // row name → name. Row names are normalized (trimmed,
                                           // leading "@" removed, lower-cased) and matched like
                                           // planned-input, so renaming a row detaches its names.
                                           // Exception: when the row's name is an @mention and
                                           // the mentioned note is renamed, the mention rename
                                           // (block-link/mention-rename.ts) re-keys the row's
                                           // noteLinks entry and carries the new name into
                                           // planned-input cells and edgeLabels of the same note.
                                           // One name per pair of operations: it shows on the
                                           // planned line and on actual lines alike. Not
                                           // in a note's own PROV graph. The plan export (§2.7)
                                           // writes the name as the `label` of the P-Plan
                                           // Variable (planned line) and of the Usage /
                                           // Derivation node (actual line)
};

type TableSource = {
  kind: "delimited-file";
  fileName: string;                        // name of the imported file
  fileId?: string;                         // media index ID, when the file is kept as an asset
  importedAt: string;                      // ISO 8601
  options: {                               // the settings the table was read with
    headerRow: number;                     // 1-based line number of the header row
    endRow: number;                        // 1-based line number of the last data row
    delimiter: "comma" | "tab" | "space" | "custom";
    customDelimiter?: string;              // single character, when delimiter is "custom"
    collapseConsecutive: boolean;          // treat runs of the delimiter as one
    lineUnit?: "record";                   // headerRow / endRow count records (a quoted line break does not
                                           // start a new one). Absent: physical lines
    toEnd?: boolean;                       // endRow was the last line of data when the table was
                                           // imported from a linked file (see §6.5). Optional
  };
  meta?: { key: string; value: string }[]; // `key: value` lines read from the preamble
  derivation?: TableDerivation;            // only on a table made by filtering a file
  linkedStat?: { size: number; mtimeMs: number };
                                           // size / mtime of a linked file when it was imported
                                           // without filtering (see §6.5)
};

type TableDerivation = {                   // how a filtered copy was made
  kind: "filter";
  fromFileId?: string;                     // media index ID of the original asset
  fromFileName: string;                    // name of the original file
  fromOptions?: TableSource["options"];    // how the original was read (absent in older records)
  fromSize?: number;                       // linked original only: its size (bytes) when read
  fromMtimeMs?: number;                    // linked original only: its modified time when read
  columns: string[];                       // columns kept (every header when all were kept)
  sourceColumns?: number;                  // columns in the original; equal to columns.length means "all"
  conditions: { column: string; op: "eq" | "ne" | "contains" | "gt" | "ge" | "lt" | "le" | "notEmpty"; value?: string }[];
                                           // a row stays only when all of them hold
  sourceRows: number;                      // data rows in the original, before filtering
  resultRows: number;                      // data rows kept
  createdAt: string;                       // ISO 8601
};
```

- **Cells stay strings.** Timestamps and note names live in the table itself, so
  a Markdown export is an ordinary table. This is the deliberate split from
  app-only database blocks.
- **`columns` is keyed by column name**, matching how the chart block references
  columns (`xColumn` / `yColumn`). `datetime-auto` is applied to the column whose
  header matches the key, so the date/time column can be any column; when no header
  matches (data from before this was possible, or a header edited elsewhere) it falls
  back to the first column. In the editor, renaming the date/time column moves the
  key along with it, and deleting the column removes the behavior. `note-link` and
  `planned-input` still act on the first column, which is also the row's name.
  Strict positional resolution by name for every behavior arrives with
  the column-header UI.
- **The value is a list** because one column can carry more than one behavior —
  a timestamped column whose rows also open per-entry notes is a real usage.
- **Only the minimum set of behaviors exists.** Value types such as `number` or
  `text` are deliberately absent until something needs them; adding a behavior
  later is additive.
- **Captions apply to every table.** Named tables show the name above the table
  (academic caption position) and charts use it as the reference name. Tables with
  a `datetime-auto` column additionally fall back to a document-order auto-name
  ("Table 1"), which is display-only and never saved.
- **`source` records where an imported table came from.** Instrument logs
  (`.txt` / `.dat` / `.csv`) are turned into ordinary tables, and the conversion
  parameters — which lines were read, with which delimiter — are kept here rather
  than thrown away. Dropping them would make the numbers untraceable back to the
  raw file, which is exactly the thing this app exists to prevent. A preamble a
  converter normally discards (for example `# Source: service-export-v4`) is kept
  as `meta`, because those lines may carry essential runtime, collection, or
  decision context in any domain.
  When the file was also registered as an asset, `fileId` links the table back to
  it and the import can be re-run with the stored settings.
- **`source.derivation` is optional and only exists on filtered tables.** When
  the import dialog filters a file (columns and conditions), the result is written
  as a new small CSV asset (with the original in its `derivedFromAssets`) and the
  table reads that copy: `source.fileName` / `fileId` / `options` describe the
  copy, while `derivation` keeps the original file, how it was read
  (`fromOptions`), the kept columns, the conditions and the row counts before and
  after. Re-opening from the source badge restores them against the original
  asset. Notes written before this field existed have no `derivation`, and a table
  without it behaves exactly as before. Readers that ignore it still get a valid
  source pointing at a real asset.
- **Delimited imports become a `dataTable` block by default.** The block
  keeps no rows: `props.source` is the same object as `tableMeta.source`
  serialized as a JSON string (so the read settings and the preamble `meta`
  travel with the block), and `props.caption` is the display name. Rows are
  parsed from the asset at display time and never written into the note, which
  keeps a 2,000-row measurement from inflating every save, revision and index
  pass. The block is read-only; editing means re-importing (the source badge)
  or switching it back to a note table through the same dialog. The media
  index counts `source.fileId` in `usedIn` (media index version 8; the original
  asset of a filtered table, `source.derivation.fromFileId`, since version 11), so the
  asset is protected from deletion while a data table refers to it. Without
  the asset the block renders a placeholder naming the source file. Calc
  blocks and charts resolve a data table by its caption, the same way they
  resolve a note table. A calc write-back target on a data table (a
  `CalcTarget` whose `tableBlockId` is the block) adds a computed column at
  display time from the calc block's declaration; nothing is written to the
  asset or to the note. A note table can be turned into a data table from
  the ⠿ menu or from the caption badge that appears above long tables: its
  rows are written out as a CSV data asset and the block becomes a
  reference. The move is reversible from the same menu while the table has at
  most 1,000 rows: the rows come back into the note and the caption and the
  asset link (`tableMeta.source`) are kept, so nothing is lost either way.
  Converting again reuses that same asset when the rows still match it, so
  going back and forth does not pile up copies of the same CSV. A
  data table can also be written out again, computed columns included, as a
  new asset whose `derivedFromAssets` points at the original.
- **Write-back targets follow re-issued block ids.** A calc block stores its
  targets in `props.targets` as `CalcTarget`s keyed by `tableBlockId`.
  Inserting a template, duplicating blocks and pasting blocks all give the
  blocks new ids; when the target table travels together with the calc, the
  `tableBlockId` is re-pointed to the new table, and when it does not, the
  target keeps pointing at the original. A copy that carries such a pair puts
  a payload on the clipboard even without labels or links (`carriesIds`), so
  the paste side can map old ids to new ones.

```ts
type MemoQuoteRef = {
  captureId: string;   // the memo (CaptureEntry.id in captures.json)
  quotedAt: string;    // ISO 8601, when the memo was quoted / last brought up to date
  quotedText: string;  // the memo's text at that time; "the original changed" is
                       // memo.text !== quotedText
};
```

A `memoQuotes` entry is written when a memo is inserted into the note (the memo
list's *Insert*, `/memo` in the main editor and in the side peek, and *Quote in
note* on a text selection in a material opened in the side peek next to the note,
which first saves the selection as a memo with `sourceAsset` — all of them build
the same single `quote` block). The block's text keeps the memo's line
breaks, with the source line (`— <source>`) in italic grey. The link is copied
when the block is duplicated and when a note is derived from another note
(`blockAlignments` is handled the same way), and is *not* carried by
copy-and-paste, into templates, into the shared copy of a note (§7), or into a fork
of a shared note (the memo lives in the sharer's `captures.json`). "Detach" in the quote's popover removes the entry and
leaves the text.

An entry is only as live as its block. Every save (the main editor and the side
peek) writes just the entries whose id still names a `quote` block in the body, so a
block deleted by any route — toolbar, side menu, Backspace — does not leave its
`quotedText` (the memo's full text) behind in the file, a share upload or a JSON
export. In memory the entry is kept until the note is closed, so Undo that brings
the block back brings the link back too. Readers (the margin mark, the
neighbourhood graph, the PROV export) apply the same rule: a block turned into a
paragraph or heading no longer counts. On load, an entry without a string
`quotedText` is discarded as damaged (it could not be compared with the memo).

### 2.3 PROV-DM label model

PROV-DM information attaches to blocks in four places:

| Carrier | What it labels | Field |
|---|---|---|
| **`step` block type** | The block itself is a PROV *Activity*. Its children are the Activity's contents, and its title is the Activity label. Carries no label — the block type says it. This is the only way to author a procedure. | `page.blocks[]` (`type: "step"`) |
| **Block label** | On **table blocks** *inside a step*: a `material` / `tool` / `output` *structured-table* marker, or `attribute` for a *parameter table* (see below). Applied from the drag-handle menu. The `#` affordance is gone entirely. Legacy heading labels no longer survive loading: the v6 migration converts `procedure` headings into `step` blocks and strips `plan` / `result` (§2.1). Free-form tags in older notes remain as inert data and can be removed. | `page.labels[blockId]` |
| **Inline highlight** | Spans of text inside a block as PROV *Entity* (with `material` / `tool` / `output` subtypes) or as a *Property* (`attribute`) on the parent. | Text styles `inlineMaterial` / `inlineTool` / `inlineAttribute` / `inlineOutput` on the block content; the style value is the `entityId`. (`page.highlights[]` is a legacy field, see below.) |
| **Media inline label** | Same as above but for non-text blocks (image / video / audio / pdf / file) where BlockNote inline styles do not apply. | `page.mediaInlineLabels[blockId]` |

The **step fields** (Used / Conditions / Made, under a step's title) are a
view, not a fifth carrier: the labelled tables and the highlights stay the
source of truth, editing a field writes to them, and nothing new is saved.

**Structured tables.** A table is a block whose cells are atomic values,
so inline highlights do not apply inside cells (the formatting toolbar
hides the entity-label buttons there). Instead the **whole table** may
carry a `material` / `tool` / `output` block label via the drag-handle menu.
The PROV generator then expands it: the **header row supplies attribute
keys**, and **each data row becomes one Entity** — the first column is the
Entity name, the remaining columns become its attributes (`key=value`). A
table needs at least a header row plus one data row; otherwise it falls
back to a single Entity for the whole table.

A table labelled `attribute` is read as a **parameter table** instead: the
**header row supplies parameter keys**, and each **data row is one
stage** — row order is stage order. A parameter table with a single data
row behaves as before: its `key=value` map is merged into the `params` of
the enclosing Step (Activity), or of the parent Entity, when the table is
nested under one (only the first row is ever read for an Entity parent).
A parameter table nested under an Activity with **two or more data
rows** does *not* merge into the parent's `params`; instead each row
becomes a child *Activity* (`graphium:activityKind: "stage"`,
`graphium:stageIndex` holding its 1-based position, labelled "*parent
label* stage *n*") linked to the parent via `graphium:partOf`, with
`prov:wasInformedBy` chaining consecutive stages in row order (stage *n*
is informed by stage *n − 1*). The child's node id is
`activity_<tableBlockId>_<rowIdentity>` when the row carries a durable
row identity (see below), or `activity_<tableBlockId>_<n>` (1-based,
counting only non-empty rows) otherwise. This is the structured
counterpart of an inline `attribute` highlight, which attaches a single
property to its parent.

The editor does not write `page.highlights[]`. The v4 to v5 migration turns
block-level inline labels into the text styles above (a label on a table
is left as it is when the page has a `step` block: step blocks only exist
from v6, so that label is the current table label, in a file that an earlier
build wrote with an old version number), and the field stays in
the type only because older files may still carry it. Note duplication copies
it when present; nothing else reads it. The shape below is that legacy
record. The text styles carry the same information (the label from the style
name, the `entityId` from its value).

```ts
type InlineHighlight = {
  id: string;
  blockId: string;     // host block (no cross-block highlights)
  from: number;        // char offset within the block
  to: number;
  label: "material" | "tool" | "attribute" | "output";
  entityId: string;    // identity key — same entityId = same PROV Entity
  text: string;        // snapshot of highlighted text (for recovery)
};

type MediaInlineLabel = {
  label: "material" | "tool" | "attribute" | "output";
  entityId: string;    // shares namespace with InlineHighlight.entityId
};
```

`entityId` is the deduplication key. Multiple highlights pointing to the
same referent share an `entityId` so the PROV generator emits one
*Entity* node.

**What an `attribute` highlight belongs to.** Its style value is
`entityId`, `entityId@<entity's entityId>`, or `entityId@activity` (the
step itself, i.e. a condition). The editor writes the owner when the mark is
made, from the wording around it (`src/features/inline-label/value-owner.ts`):
temperatures, times, speeds and pressures are conditions, "12 g of X" belongs
to X, and an unclear value is a condition. In a block nested under one
without an item the owner is left out. Inline markers in chat answers use
the same rules, and the condition placeholder of the built-in template is
written as `@activity`. A value with no `@` comes from an earlier version or from an
extraction that did not state an owner. Readers attach it to the nearest
entity in the block, then to the first entity of the parent block, then to the
step. The editor does not rewrite such a value on its own, so graphs of
existing notes stay as they were. It gets an owner only when the user picks one or
asks for automatic linking again.

`entityId` is also the handle for editing an entity that lives in prose:
renaming and removing from the flow view rewrite the underlying inline
span (`src/features/inline-label/entity-edit.ts`) rather than any graph
state. To make parameters addressable the same way, the generator carries
the originating `entityId` into the emitted attribute entries as
`graphium:entityId`. Removal is conservative: a span that is the sole
content of its paragraph is deleted with the paragraph, while a span
inside prose only loses its mark — the text is never destroyed.

**Tables are the bridge for graph-side editing.** Entities born from a
**structured table** carry the node id `entity_<tableBlockId>_<rowName>`
(outputs use the historical `result_` prefix), which is enough to write
back the row's first cell (its name), any cell matched by header column,
or to delete the row (`src/features/network-graph/table-row-edit.ts`).

**Durable row identity.** A structured-table row has no block id of its
own, so anything that needs to keep pointing at *that row* across renames
— cross-note output references above all — uses a generated
`row_<random>` id stored as a `tableRowIdentity` inline style (a
ProseMirror mark) on the first cell's content
(`src/lib/table-row-identity.ts`). A mark is the one piece of state that
travels with the row through cell edits. Saving normalizes identities:
every non-empty data row gets one, and a duplicated id (row copied) keeps
the first occurrence and re-mints the rest. Pasting a copied table
re-mints the pasted rows whose ids collide with a table already in the
note, right after the paste, so the original keeps its ids even when the
copy lands above it (a cut-and-paste move collides with nothing and keeps
them). The style is registered in
the editor schema but renders as an invisible `display: contents` span,
and the PROV generator carries it onto the emitted node as
`graphium:tableRowId`. Rewriting a first cell from the app (creating a
row's note, picking a note with `@` in the note-link column) keeps the id
on the new text.
An `@`-mention typed into a table cell records its `reference` link with
the row's id as `sourceRowIdentity` (optional on `BlockLink`): one table
block holds every cell's links, so the row is what tells apart two cells
with the same label — each sample's own `data.txt`. A row that has not
been saved yet is numbered on the spot. Links recorded before this carry
no row and still resolve per block.
A `reference` link built from a citation in a source-backed knowledge
page's body (`[[source:<id>|<passage>]]`, see `topicMarkdown`) carries
that passage as `targetQuote` (optional on `BlockLink`). Clicking the
`@source` mention of a PDF opens the PDF at that passage and highlights
it. Links without a passage open the source from the top, as before.
Inserting a chat answer into a note turns each `[Source: "title"]` whose
title matches exactly one page, note or material into an `@`-mention with a
`reference` link, marked `fromAnswer` (optional on `BlockLink`):
`"knowledge"` for a knowledge page, `"record"` for a note or material.
`"record"` links are not counted as citations for the chat panel's preset
questions. Copying or cutting an `@`-mention carries the mark to where it is
pasted. While the editor that inserted the answer stays open, the marked
links to the pages it added follow the body on save: a link stays as long as
an `@`-mention of its target is anywhere in the note (moved to the block that
holds it after a split, merge or move), and is dropped once no such mention is
left, for example after undoing the insertion. A material that only the
insertion added to `citedAssetFileIds` follows the same rule, both on save and
when the chat sends cited materials to the AI. Links the note already had when
it was opened are left as they are.
Claims made up to v0.177.1 kept citations of materials, AI conversations and
memos as plain text. On load, `repairRawTitleCitations`
(`src/features/wiki/repair-raw-citations.ts`) turns a citation that matches a
line of the same page's References back into an `@`-mention: a text element
that holds nothing but the title, or a title in `[…]`, `【…】` or `[[…]]`. The
same words inside a sentence are left alone. The file is not rewritten until
the next save. Each repaired link carries `repaired: { before, after }`
(optional on `BlockLink`), and the source check's `claimHash` is computed
from `before`, so a repaired page does not read as changed since its check.
Copy and paste carries these `reference` links too. They point outside
the copied range (at a note or a material), so the clipboard payload holds
them separately from the block-to-block `links`, as `mentionLinks` that
keep the row id (`src/features/block-lifecycle/clipboard.ts`); copying
text inside one row carries only that row's links. The paste records them
again only for the `@` labels that actually landed — on the row with the
same id in a pasted table (following the re-mint above; a row that did not
come along is skipped, since a partial copy shifts the row order), on the
cursor's row for text pasted into a cell — together with what `@` records:
the note's `noteLinks` entry (notes only — not Knowledge pages) or cited
material (`src/features/block-link/mention-paste.ts`).
Adding an input, tool or output from the graph appends a row to that
step's labelled table — creating and labelling one if the step has none —
so the note accumulates a sample table rather than one-word paragraphs.
Duplicate row names resolve to the first matching row, and a column that
is not in the header is a no-op.

A step's **parameters** are a table too: the columns of a table labelled
`attribute` inside the step, where the header row holds the keys
(`ensureParameterTable`). A single data row's values are read straight
into the step's `params`, as above; adding data rows from the flow
view's **Add stage** button instead records additional stages (§2.3),
which is why the panel now offers both new columns and new stage rows
there. The label is what makes the generator read the table at all, so
it is applied automatically whenever the table is created from the
graph.

An entity that only exists as a prose highlight can be **moved into the
table** in one step: the row is appended and the span loses its mark, so
the sentence survives while the entity gains a place to hold attributes.
Its node id changes from `inline_<label>_<entityId>` to the table form as
a result — consumers that track a selection across regenerations must
tolerate that.

**Handoffs between steps.** `informed_by` is desugared into
`used`/`wasGeneratedBy` through an output entity (§2.3). When the previous
step has exactly one explicit output it is used as that entity; with
several outputs and no name match the generator does **not** pick one —
it falls back to the "result of X" placeholder, since choosing would
assert a handoff the note never stated (branching procedures make that
guess visibly wrong). To pin a specific output, name it among the next
step's inputs: text-equal unification then merges the two into a single
Entity, which is what the flow view draws as a solid edge. Both inline
output spans and `result_*` outputs (output-labelled paragraphs and table
rows) take part in that unification, and the output side always survives
the merge so table-row attributes are preserved. On the input side, inline
material / tool spans and `entity_*` inputs (material- or tool-labelled
table rows and paragraphs) are matched alike — inputs added from the flow
view are written as table rows, so they unify too. Names are compared
after trimming, lower-casing and collapsing whitespace. What only the
input row carries — column values, dependent attributes, an image — is
copied onto the surviving output Entity. Following the same "never merge
away information" rule as the same-name merge below, a table-row or
paragraph input is left apart when its block holds two inputs of that
name, when it and the output give different values for the same column,
or when the row is the receiving side of a cross-note link. A link whose
endpoint is a block still counts a unified input as one of that block's
entities, so a one-row table resolves to the merged Entity and a
several-row table still resolves to the table as a whole.

**Cross-note handoffs.** An `informed_by` link may also point at a step in
*another* note (`targetNoteId` set). Such a link carries the identity of
the specific output being consumed, not just the step: `targetEntityId`
plus a snapshot of the labels involved (`targetEntityLabel`,
`targetNoteTitle`, `targetStepTitle`) so the origin can still be shown
after the source note is renamed, moved, or deleted. Rows whose identity
predates durable row ids (see below) fall back to a position fingerprint
(`targetEntityIndex` / `targetEntityCount` pinned to
`targetSourceModifiedAt`), and `targetEntityStable: false` marks that
fallback — if the source note has been modified since, the reference
reports as broken rather than guessing a row. For links with a stable
identity `targetSourceModifiedAt` is only a snapshot, so opening the note
never rewrites the link (and thereby the note's `modifiedAt`) merely because
the source's date moved; the link is rewritten only when the mirrored content
(labels, titles, position) changed, or for a legacy `targetEntityStable: false`
link whose date has to be re-pinned. Picking an external output
also appends a row to the consuming step's material table (creating and
labelling one if the step has none — the same funnel graph-side additions
use), so the local graph gains a real input entity. The new row's durable
id is stored on the link as `sourceEntityId`, and the row's name is
colored like an @-mention link (`textColor: blue`, turning red when the
reference breaks); clicking it opens the source note. The source output's
keyed attributes are copied into ordinary table columns **as a snapshot
at pick time** — editable freely in this note, never written back to the
source — while the source's *current* values are shown read-only in the
flow panel ("From source"), so drift between the copy and the source
stays visible.

The PROV generator does **not** synthesize the foreign Activity into the
local projection — a note's graph stays self-contained, and the material
span's `used` edge is what persists locally. The one-step upstream node
shown in the flow view is overlaid at display time from the process index
(§5.3), which also refuses to create a cross-note reference that would
close a cycle between notes (`wouldCreateCrossNoteCycle`).

The PROV-JSON-LD export is the one place this reference does surface: it
represents each cross-note `informed_by` link as an external Entity stub
(`graphium:note/<noteId>/output/<entityId>`, carrying the labelled
snapshot) plus a `Derivation` from the local receiving node — or a
`Usage` from the receiving step's Activity when no local node resolves.
In a note export every id of the receiving note is prefixed with
`graphium:note/<noteId>/` (§2.7), so the stub and the relation node stay
unique when several notes share one file. This does not change the
local-projection rule above; the stub is a
read-only reference for tools consuming the export, not a synthesized
foreign Activity. The asymmetry with the same-note case is intentional:
within a note the handoff unifies into one shared Entity (`used`),
because both ends of the link live in the same graph and can genuinely
be the same thing, while a cross-note reference copies a snapshot into
the consuming note's own table row — never writing back to the source —
which is why it exports as a `Derivation` (a new, locally-owned Entity
derived from an external one) rather than a shared `used` edge.

**The other four `provLinks` types.** `derived_from`, `reproduction_of`,
`used` and `generated` are projected too, right after the `informed_by`
handoff pass. Their endpoints are not necessarily steps, so the generator
resolves each block to a node rather than assuming one:

- `resolveEntityForBlock(blockId)` — if the block is a `step`/heading
  Activity, its single explicit output entity (the same output-proxy
  resolution as `informed_by` above); if the block carries exactly one
  Entity of its own (`inline_*` / `entity_*` / a non-synthetic `result_*`),
  that one; otherwise a `block_<blockId>` Entity is synthesized from the
  block's own text (first 30 characters) and reused on subsequent lookups.
- `resolveActivityForBlock(blockId)` — the block's own `activity_<blockId>`
  if it is a step/heading, else its enclosing scope's Activity, else `null`.

`derived_from` and `reproduction_of` project as
`wasDerivedFrom(resolveEntity(source) → resolveEntity(target))`;
`reproduction_of` additionally tags the relation with
`graphium:linkType: "reproduction_of"` (exported by `export-jsonld.ts`),
since PROV's `wasDerivedFrom` alone cannot distinguish it from a plain
derivation. `used` projects as
`used(resolveActivity(source) → resolveEntity(target))` and `generated` as
`wasGeneratedBy(resolveEntity(target) → resolveActivity(source))`; when the
source block cannot be resolved to an Activity, both fall back to
`wasDerivedFrom` between the two resolved Entities (also tagged with the
original `graphium:linkType`, `"used"` or `"generated"`) and a warning is
recorded rather than silently changing what the link means. Links whose
target lives in another note (`targetNoteId`) or points off the current
page (`targetPageId`) are skipped without a warning, same as cross-note
`informed_by` — this is how `derived_from`/auto-link edges to blocks
outside the page are handled (see `src/features/block-link/auto-link.ts`).
A relation already present for the same `(@type, from, to)` is not added
twice.
`derived_from` has two users in `meetingTranscript` notes: each paragraph
produced by "Expand to paragraphs" points at the transcript block
(`createdBy: "system"`), and each item of the AI summary points at the
paragraphs it was drawn from (`createdBy: "ai"`). The block itself projects
as the output of a transcription Activity over the recording (§2.6).

**Same-named materials and tools merge.** Within a note, material or tool
entities whose labels match (case- and whitespace-insensitive) collapse
into one Entity used by every step that mentions them — "乳鉢" written in
two steps yields one mortar with two `used` edges, with the table-row
occurrence preferred as the surviving node so graph-side edits land in a
table. The merge refuses to destroy information: same-named rows of the
same table stay separate (writing two rows was deliberate), plan/result
phases stay separate (they are related by `wasDerivedFrom` instead), and
entities whose parameter values conflict ("量: 1g" vs "2g") stay
separate. Outputs merge only **within one step**, where a prose highlight
and a table row of the same name are the same thing — this is what lets
"add to the table" leave the highlight in place without splitting the
entity in two. Across steps, outputs never merge this way; the
informed_by-gated handoff unification above is the only mechanism for
that.

The generator (`src/features/prov-generator/`) consumes both label
sources and the block structure to produce the PROV-DM graph. Activity
containment is inferred, never stated by the user:

- Blocks inside a `step` belong to that step's Activity. Containment is
  the parent–child relation itself, so moving a block in or out with the
  drag handle rebinds it. Nested steps bind to the innermost one.
  Steps are meant to sit at one level. The slash menu has no nested-step
  item (v0.232.5 added one; it was withdrawn a few releases later). Tab,
  Shift+Tab and the toolbar's indent and outdent buttons do nothing when
  they would leave any step with more enclosing steps than it had before.
  In the same situation the move-up/down shortcut swaps the selection
  with the neighbouring step, or does nothing when the neighbour is not a
  step. A template that contains steps is inserted after the step the
  cursor is in, at that step's level. Drag and drop, paste, AI answers
  inserted into a step and text edits that join blocks (for example
  Backspace at the start of a block that has a step among its children)
  are not restricted. A note that already holds a step inside another
  step keeps working: the inner step's Activity carries
  `graphium:partOf` → the enclosing step's Activity. An inner step that
  sits directly in the outer step's body moves out with Shift+Tab, and
  the blocks below it in that body move into it.
- Blocks outside any step fall back to heading levels, which feed a
  `scopeStack` that infers containment from document structure.

Headings inside a step are ordinary subheadings and produce no Activity,
so a block is never bound to two Activities at once.

**Captions, free text and cross-note references in the generated graph.**
Three additions to the generator output carry information that used to be
dropped. All are optional keys, so a graph generated before them is read
unchanged.

- **Captions.** A media block's `props.caption` (and an attribute element
  folded into its parent) is written as `rdfs:comment` on the Entity (or on
  the attribute element). A media block without a label has no Entity of its
  own, so its caption goes into the step's free text below.
- **Free text of a step.** The text a person wrote inside a step that did not
  become a node is joined (one line per block, in document order) into
  `rdfs:comment` on the step's Activity: paragraphs, headings, lists, quotes,
  callouts, code, formulas, calculations (name and source), chart captions,
  bookmarks, data-table names, check items (`[x]` / `[ ]`), tables and media
  without a label, and blocks carrying a free-form `free.*` label (prefixed
  with `[<label>] `). Left out: the step's own title, labelled blocks that
  became Entities, parts folded into a parent, and anything inside a nested
  step (it belongs to the inner Activity). Nothing is written when the text
  is empty. `GeneratorInput.includeFreeText` (default `true`) switches it off.
  The text comes from `blockToPlainText` in
  `src/features/prov-generator/plain-text.ts`.
- **Cross-note references.** The `informed_by` links that point at another
  note are returned as a top-level `graphium:crossNoteLinks` array
  (`CrossNoteLinkRef`: link id, source block, the Activity and local node
  that receive it, and the target note / block / entity with the label
  snapshot), outside `@graph`. It is omitted when there are none. Consumers
  that read only `@graph` (the flow adapter, the note summary, the process
  index) are unaffected; the plan export (§2.7) reads it to place the actual
  hand-offs between notes.

#### Plan / Execution phase (removed)

`[Plan]` / `[Result]` phase labels were withdrawn: a marked plan pays off
only when one protocol is compared across several runs, and that
granularity is served by note-level plan/execution splitting (a plan
note whose table (a note per row) links to one execution note per run; see "Table
annotations" in §2.2). The v6 migration strips any remaining phase
labels on load (§2.1), so loaded documents never carry a phase and newly
generated graphs never contain `graphium:phase` metadata or `_plan`
entity nodes. Graphs exported before v6 may still contain them; their
historical semantics were: `graphium:phase` marked an Entity as
`"plan"` or `"execution"`, plan Entities carried an `_plan` id suffix,
and a matching plan/execution pair was joined by `prov:wasDerivedFrom`
from the executed Entity to the planned one.

#### Image OCR

On-device OCR results (PP-OCRv6 small or Tesseract.js, recorded in `MediaOcrEntry.engine`; stored in `page.mediaOcr[blockId]`,
§1) are deliberately **not** projected into the PROV graph. The graph
describes the procedure the user wrote; an automatic OCR pass is tooling
provenance, not a step of that procedure, and an earlier release that did
project image → OCR → extracted-text chains put distracting noise next to
hand-labelled steps, so the projection was withdrawn. The extracted text
still powers full-text search (`ocrText` in the note index, §5) and the
asset gallery's detail panel. When the image in a block is replaced, the
text read from the old one is dropped; undo puts it back while the note
stays open. In the main editor the new image is then read like any other
image newly added to the note. The side peek does not read images on its own.

On macOS the desktop app also keeps a second reading of each image from the
OS's own Vision framework (`MediaOcrEntry.altText`, `altEngine: "apple-vision"`).
PP-OCR is the more accurate reader of printed text and numbers, so `text` —
the only reading that is displayed, copied or exported — stays PP-OCR; Vision
is better at handwritten Japanese sentences, so its reading is kept only to
widen what search can find. The alternative reading is mirrored next to
`ocrText` as `NoteIndexEntry.ocrAltText` (§5) and `MediaIndexEntry.ocrAltText`,
and is added to the full-text index as separate chunks (`alt<N>`) that are
excluded from the passages given to an AI and from the page text the AI's read tool returns. Its length is capped at 20,000 characters and non-string values are ignored where it enters an index. It is not stored when it is empty or
equals the PP-OCR reading after folding width and whitespace.

The same text is also mirrored onto the *material* it was read from
(`MediaIndexEntry.ocrText` in the media index), which is what makes an image
findable on its own — in the asset gallery and in the `⌘K` Composer's
**Images** section — rather than only through the note it happens to sit in.
Two paths write it: reading from the gallery stores it directly, and reading
an image inside a note mirrors it across (`page.mediaOcr[blockId]` stays the
source of truth for the block). Text read before the media index reached
schema version 5 is recovered on the next rebuild, which walks every note and
copies `page.mediaOcr` onto the matching material; a value already written
from the gallery is never overwritten.

A material's text can also be read by the model the user set up. Three
entries lead to it, all off unless the user acts: the **Turn into text with AI** link in
the material's detail panel, **Turn into text with AI** on images selected in the
material list, and the setting **Also turn added images into text with AI** (off by
default, stored as `aiImageRead: true` in the app settings). All three read
with the model named in the app setting `imageReadModel` (the picker under the
same setting group; empty means the translation, procedure and plan model, and
a model that cannot read images is replaced by the first of that model, the
knowledge model and the base model that can). With the setting
on, every image the device finishes reading is queued for the model
(`persistOcrTextPatch` raises `graphium:material-device-read`, which
`useAutoAiRead` listens to), so images added after it was turned on are read
by the AI however they came in; images that were already there are not sent
unless they are read again. These are the only paths that send an image off
the device for reading. The queue reads one image at a time. After three
failures in a row it drops what is left and takes no automatic work for ten
minutes; an image queued by the setting is checked against the setting again
just before it is sent, and is sent automatically at most once per app
session. The result replaces
`MediaIndexEntry.ocrText` and the model's display name is stored in
`MediaIndexEntry.ocrTextBy`, so search, the passages given to an AI and
exports all use the AI's reading; the on-device reading it replaced moves
into `ocrAltText` and keeps widening search. While `ocrTextBy` is set, later
on-device readings (for example the automatic read of the same image inside
a note) do not overwrite it; reading again on the device from the detail
panel restores the on-device text and clears `ocrTextBy`. The request is
`POST /api/paper-notes/transcribe`, the same one the handwritten-page intake
uses, and is abandoned after 120 seconds. An image marked "Don't reference"
(§5.5) is not sent by any of the three: the mark is checked right before the
request, and the queue skips the image without counting a failure.

**Calculation blocks.** A `calc` block adds nodes to the content graph
without a label or a link: one Activity `calc_<blockId>`
(`prov:type: "graphium:Calculation"`, `graphium:expression`), `used` edges to
the tables it reads (to each row Entity when the table carries a step label,
so the calculation joins that step) and to values borrowed from calc blocks above, and one
Entity `calcvalue_<blockId>_<variable>` (`graphium:variable`, optional
`graphium:value` / `graphium:valueCount`) per value that leaves the block — a
result, a value a later calc block borrows, a value written back to a table,
or a value a chart reads. A chart `wasDerivedFrom` the values it reads. A
table written back to gets a second Entity, `calctable_<tableId>` ("<table>
(after the calculation)"), for the table after the write-back: it
`wasDerivedFrom` the values written into it and is a revision of the table the
calculation read (`prov:wasRevisionOf`, also present in `prov:wasDerivedFrom`
with `graphium:linkType: "revision_of"`; the W3C export writes that derivation
as a `Revision`). Keeping the two apart stops table → calculation → table from
forming a loop. A chart that draws a written-back table `wasDerivedFrom` the
`calctable_` Entity, so table → calculation → table → chart is one path; a
chart on a table no calculation writes to is still not projected. Nothing is stored for this: it is projected from the block's
`source`, `results`, `targets` and the charts' `config` each time the graph is
generated, so notes need no migration. `isSystemActivity` is true for it, as
for the transcription Activity, so it is not counted as a step. The same set
of values is mirrored into the note index as `NoteIndexEntry.calcValues`
(§5, v42), with the same Entity ids. Details in ARCHITECTURE.md §3.2,
"`calc` projection".

### 2.4 Document provenance (edit log)

`documentProvenance` is a separate concern from the PROV-DM graph above.
It records the *edit history of the note itself* — who edited what,
when, with which agent (`human` / `ai` / `instrument`). Defined in
`src/features/document-provenance/types.ts`.

A save from either editor records a revision: the main editor and the
side peek both call `recordRevision` before writing, with the same rules
for the activity type (`detectActivityType`), the author and the e-mail
address. Only the main editor also passes what it alone tracks: an AI
insertion just before the save (`ai_generation`), newly cited `shared://`
sources (`used`), and voice and paper inputs. A save that
writes nothing (the content matches what is already stored) records none,
and neither does a save whose page diff is empty. Before this, a side-peek
save wrote the note without a revision, so its edit was missing from the
history and from the index's `editedAt` (§5).

The two are separate models in code (different types, different
generators) and are not merged into one graph. The graph describes *the
world the note talks about*; the edit log describes *the note as an
artifact*. In the PROV-JSON-LD export they sit side by side: the edit log
is a named `prov:Bundle`, and the note's `Entity` points to it with
`graphium:provenanceBundle`. See
[ARCHITECTURE.md §3.2](./ARCHITECTURE.md#32-provenance-layer-prov-dm).

Each edit operation is an `EditActivity` with a `type`. Besides the
note-editing types (`human_edit` / `human_derivation` / `ai_generation`
/ `ai_derivation` / `template_create` / `derive_source`), the Knowledge
Layer's growth operations record their own dedicated types so that a
merge is distinguishable from a regeneration in the provenance record:

| `EditActivityType` | Recorded when |
|---|---|
| `wiki_ingest` | a Wiki entry is created from a source (note / PDF / URL / Word / chat / manual intake) |
| `wiki_merge` | the ingester's *merge* suggestion rewrites an existing Wiki entry to absorb new content |
| `wiki_cross_update` | legacy for Claims — recorded by the removed cross-update pass (2026-09-17). Still recorded today when a Claim update triggers a Topic rewrite (`topic-stage.ts`) |
| `wiki_dedup_merge` | **legacy** — written by the retired automatic lint flow that merged a redundant Wiki entry into a kept one. No longer produced (2026-09-17); kept so existing provenance records stay readable |
| `wiki_regenerate` | an existing Wiki entry is regenerated from its recorded sources |
| `wiki_atomize` | an Insight (atom) is generated by structural abstraction over Claims |
| `wiki_reinforce` | an existing Insight gains new supporting Claims: a discovery candidate that duplicated it (by embedding similarity) is folded into its `derivedFromClaims` instead of being dropped. The body is not touched — the grown support set feeds the next regenerate |
| `proposal_adopt` | the author of a shared note takes selected changes from a **proposal** (§7.1.2) into their own note. `used` carries `shared:<proposal id>`, and that is where `extra.adoptedProposals` is rebuilt from on the next share. Recorded with `force`, so the activity survives even when the applied change produced an empty diff summary. Counts as a `human` agent — a person chose what to take in |
| `source_date_set` | only the note's source date (`sourceDate` / `sourceDateKind`) was set, changed or removed through MCP (`set_source_date`). The body does not change, so the revision is recorded with `force` and an empty diff. When the latest activity is already `source_date_set`, no new one is added, so repeated re-dating does not grow the log (the current value is on the note). Counts as an `ai` agent whose `agentLabel` is `graphium-mcp (<client>)`. Setting the date from the date line in the app is an ordinary save: like changing folders, it adds no revision when the body is unchanged |
| `ai_revision_adopt` | the person adopted selected changes from an **AI revision offer**: an outside assistant proposed edits to the note through MCP (`propose_note_revision`), and the person reviewed the changes in the app, over the note body or in the panel's list, and accepted them. Accepting changes one at a time records one activity per acceptance. The note never changes without that click, so the presence of this activity is itself the approval. Counts as an `ai` agent whose `agentLabel` is `<client> / <model>` (the assistant wrote the text); `used` carries `ai-revision:<offer id>`. Recorded with `force`, after the app keeps a version of the note as it was before the first adoption from that offer |
| `ai_draft_adopt` | the person adopted a **block draft written by the app's AI chat** — a Python block's code or a custom block's HTML — after reviewing the diff and pressing "Use this" (the draft never enters the note without that click, so the presence of this activity is itself the approval; a new version of a custom block taken from the shelf is not an AI draft and is not recorded). Counts as an `ai` agent whose `agentLabel` is the display name of the model used in that chat (`AI` when unknown); `used` carries `chat:<chat id>` when known. Recorded with `force`, carrying the block diff of the adoption. An older build shows the unknown type as-is |
| `instrument_run_adopt` | the person imported **runs sent by a registered instrument or robot** ([ARCHITECTURE.md §6.1](./ARCHITECTURE.md#61-authentication-and-trust-model-current-state), "Instrument tokens") into the note of that series, from the import screen. One activity per import: a new series note, or rows and run sections appended to the existing one. The note never changes without that click, so the presence of this activity is itself the approval (the same shape as `ai_revision_adopt`); who pressed it is not recorded. Counts as an `instrument` agent (`EditAgent.type: "instrument"`, id `agent_instrument_<name>`) whose label is the instrument's registered name; `used` carries `instrument-run:<run id>` for every run taken in. Recorded with `force`. It is not an `isHumanActivityType`, so it adds no day to the human edit days (`collectHumanEditDays`, §5), but `hasHumanEditHistory` counts it explicitly: measured values cannot be regenerated, so a note holding them is protected like a hand-written one (an AI rewrite keeps a snapshot first). In the PROV-JSON-LD edit-log bundle the agent is typed `["Agent", "prov:SoftwareAgent"]` |
| `maintenance_undo` | a person undid a maintenance operation (see "Maintenance run records" below) and the page's content was put back to its pre-operation copy. Recorded with `force`. Counts as a `human` agent (`isHumanActivityType` is true), but is **deliberately excluded from `hasHumanEditHistory`**: an undo only restores content that was there before, so a page whose only human activity is an undo has no human-authored content to protect and does not start receiving `ai_rewrite` snapshots. An undo done through MCP (`undo_operation`) is also `maintenance_undo`, counted as human (the person asked for it); its `agentLabel` is `graphium-mcp (<client>)`, which keeps the route |

`hasHumanEditHistory` counts the activity types for which
`isHumanActivityType` is true, **except `maintenance_undo`**, plus
`instrument_run_adopt`. `maintenance_undo` is the one type that is human
by `isHumanActivityType` yet not counted there; `instrument_run_adopt` is
the one type that is not human yet counted.

An `EditActivity` may also carry `used?: string[]` (PROV-DM `used`): the
ids of the sources the operation ingested — note ids, Wiki ids, or
prefixed external-source ids (`pdf:` / `url:` / `document:` / `chat:` /
`memo:`).
Unlike `wikiMeta.derivedFromNotes` (a cumulative *current-value set*),
`used` keeps the per-operation attribution: which save was caused by
which source. Both fields are optional additions, so documents written
by older builds load unchanged.
Note-level derivation operations (whole-note derive, fork-from-snapshot)
also set `used` on their `human_derivation` `EditActivity` to the source
note id, so the provenance bundle records what a derived note was copied
from, not just Wiki growth.

**Voice input (`summary.voiceInputs`).** A revision's `summary` may carry
`voiceInputs?: VoiceInputRecord[]`: the paragraphs that entered the note
by voice in that save (dictation with "write by voice", or "Import from a
recording"). The text itself carries no timestamp; this is where the
spoken time lives.

```ts
type VoiceInputRecord = {
  blockId: string;
  spokenAt?: string;      // when it was spoken (ISO). Omitted for a recording whose start time is unknown
  offsetMs?: number;      // position in the recording (ms). Recording imports only
  via: "live" | "recording";
  sourceFileId?: string;  // the audio material's fileId. Recording imports only
  tidiedByAi?: true;      // the AI fixed mishearings or rebuilt the paragraphs
};
```

The records are held in memory per note until the next save, then handed
to `recordRevision({ voiceInputs })`. Only paragraphs still in the saved
document are kept, and a paragraph removed before saving (undo) is
dropped. A revision whose only change is a voice record is still written
even if the block diff is empty; with no records the field is omitted.
The field is optional, so documents written by older builds load
unchanged. A build that predates it copies `documentProvenance` as a
whole on save, so the field on existing revisions is carried through. In
the PROV-JSON-LD edit-log bundle, the revision `Entity` gets
`graphium:voiceInputCount` and `graphium:voiceInputs` (per paragraph:
`graphium:blockId`, `graphium:via`, and when present `graphium:spokenAt` /
`graphium:offsetMs` / `graphium:sourceFileId` / `graphium:tidiedByAi`);
the same array is also inside `graphium:summary`.

**Paper input (`summary.paperInputs`).** A revision's `summary` may carry
`paperInputs?: PaperInputRecord[]`: the paragraphs that entered the note
from a photo of a printed plan with handwriting on it, or from a photo of a
handwritten page transcribed to Markdown ("Import handwriting"), after the
user checked the AI's reading.

```ts
type PaperInputRecord = {
  blockId: string;
  sourceFileId?: string;  // the photo material's (image) fileId
  model?: string;         // the model that read the photo
  edited?: true;          // the user corrected the AI's reading before adding
  cell?: { row: number; col: number };  // set when the value went into a table cell;
                                        // blockId is then the table block (1-based, row 1 = first row)
};
```

It is handled like `voiceInputs`: held in memory per note until the next
save, then handed to `recordRevision({ paperInputs })`; only paragraphs still
in the saved document are kept; a revision whose only change is a paper
record is still written; with no records the field is omitted. The field is
optional, so documents written by older builds load unchanged. In the
PROV-JSON-LD edit-log bundle, the revision `Entity` gets
`graphium:paperInputCount` and `graphium:paperInputs` (per paragraph:
`graphium:blockId`, and when present `graphium:sourceFileId` /
`graphium:model` / `graphium:edited` / `graphium:cell` with
`graphium:row` and `graphium:col`); the same array is also inside
`graphium:summary`. Several records may share one `blockId` when several
cells of one table were filled.

The photo or recording a record points to (`sourceFileId` in `paperInputs` and
`voiceInputs`) is not pasted into the body, so the media index counts it in
`usedIn` from the revision history (media index version 15). The same version
also counts links inside table cells for URL materials. The version snapshot
reference check and the version seal's manifest use the same collection, so a
seal made after this change lists those materials; a seal that already exists
is not recomputed.

**What makes a revision.** A save appends a revision only when the
comparison in `diff.ts` finds a difference. The comparison covers
`blocks`, `labels`, `provLinks` and `knowledgeLinks`, and, since the release
after v0.199.1, the image-style labels (`mediaInlineLabels`) and the table
annotations (`tableMeta`), described below. For each block the
key (`blockContentKey`) is its `type`, its **normalized content** and its
`props` (default values dropped). For inline content, `props` are compared with falsy defaults dropped too, so an older note missing an `inlineImage` `width` does not raise a false revision. Normalizing means that inline content is
compared as a list of `{ type, text, styles, href, props }` elements (empty
text elements dropped, neighbouring text with identical styles joined, style
keys sorted) and that a table is compared cell by cell, whether a cell is
stored as an array or as a `{ type: "tableCell", content, props }` object;
`columnWidths` / `headerRows` at their defaults and the `tableRowIdentity`
style are ignored. So an edit to a **single table cell**, to an **inline
formula** (`inlineMath` latex), to a **link target** (`href`) or to a
**text style** alone now stands as a revision; before, such edits were not
detected and left no version.

**Labels on media blocks and table annotations.** Since the release after
v0.199.1, a change to `mediaInlineLabels` (a label added, changed to another
label or entity, or removed) and a change to the `columns` (column types),
`noteLinks` (row links), `edgeLabels` (edge names), `source` (import
origin) or `choices` (the lists of `select` columns) of a `tableMeta` entry also stand as a revision. They are recorded in
two optional `summary` fields, each omitted when empty:
`mediaLabelsChanged?: string[]` (block IDs) and
`tableMetaChanged?: { blockId, fields: ("columns" | "noteLinks" | "edgeLabels" | "source" | "choices")[] }[]`.
A table's `caption`, `mediaOcr`, `blockAlignments` and `memoQuotes` are not
counted: changing only those leaves no version. Only blocks present in both
the previous and the current save are compared; a block that was added or
removed is already a block revision, and a leftover annotation of a deleted
block is not a change. An older note that still has `logTables` /
`indexTables` is converted with `migrateTableMeta` on both sides before
comparing, so the first save after opening it does not count the change of
shape. The comparison ignores key order and, at any depth, keys whose value
is `undefined` or `null`, empty objects and empty arrays (so `columns: {}`
equals no `columns`, and `source.meta: []` equals no `meta`). For `columns`,
only the types matter: a column with no types counts as absent, the order of
the types is ignored, and a change of the column name alone is not a change
(the app re-attaches the note-link column to the first column's heading on
its own); the `columns` field is listed only when the set of type lists
changes. A `source` that gains its `fileId` after the imported file is
registered as a material is a change of `source` and stands as a revision. An
annotation-only revision carries the same `contentHash` as the revision before
it, as a forced or voice-input revision can.

`contentDiff` before/after is the plain text of the block
(`blockToPlainText`, the same function the PROV export uses, so a table
reads as rows of cells); when only the formatting changed and the text is
identical, the block is listed in `blocksModified` and no `contentDiff` is
written. `computePageHash` is unchanged, so existing revision chains keep
verifying.

The revision log is **uncapped**. Every save appends a `RevisionEntity`
(hash + activity + timestamps) and the entry is kept indefinitely;
provenance is the core promise of Graphium, so silently dropping old
revisions would contradict it. A revision is not a snapshot of the whole
document, but its `summary.contentDiff` (`computeRevisionSummary` in
`diff.ts`) keeps the before/after text of every
block that was added, changed, or removed, cut at 2,000 characters per block with a trailing "…".
Truncation to a short preview happens only where the history panel
displays a diff (`DocumentProvenancePanel.tsx`), never in what gets
saved. So editing a large block (a long paragraph, a big table)
repeatedly grows the note's JSON by that much each time, and the file
size does not grow only with the *count* of saves — it also grows with
how much text each save's diff touched (a table edited cell by cell now
adds to this as well). A save that produces an empty
diff (`isEmptySummary`) does not append a revision at all. Since
v0.83.3, the app also flushes unsaved edits when a tab is hidden or the
page is left (not only on quit), so a single continuous editing session
can be split across more revisions than before. If this becomes a
measured problem, preferred mitigations are content-hash deduplication
or user-controlled pruning, not silent truncation.

Separately from the automatic edit log, a user can pin a **manual
version snapshot** of a note or a Skill document ("Save version").
Unlike revisions, which store only diff metadata, a snapshot is a full
`GraphiumDocument` copy, so an old version can be reopened in its
entirety. Snapshots live in the provider's app-data channel and never
enter `listFiles()`, so they do not appear in the note list, search, or
graphs, and no index schema change is involved:

```ts
type SnapshotMeta = {
  id: string;          // full document stored under key snapshot:<id>
  noteId: string;      // meta list stored under key snapshot-index:<noteId>
  version: number;     // auto-numbered 1..N per note
  label?: string;      // optional user-given name
  savedAt: string;     // ISO 8601
  contentHash: string; // same page hash as the revision log
  origin?: "ai_rewrite" | "frame_backfill"; // absent = user-taken; "ai_rewrite" = auto-taken before an AI rewrite; "frame_backfill" = auto-taken before filling frames (§3.9)
};
```

Versions are immutable once taken; taking a snapshot whose content hash
equals the latest one is a no-op instead of a duplicate, unless the
caller passes `force: true` (the frame backfill does, §3.9,
because it changes `wikiMeta` and not the body). The history
panel interleaves snapshots with the automatic revision log into a
single timeline ordered by timestamp.

#### Automatic checkpoints

Separate from version snapshots, the editor keeps copies of a note as it was **before** a save, for human notes only. They have no number or name.

```ts
type CheckpointMeta = {
  id: string;
  noteId: string;
  contentAt: string;    // modifiedAt of the copied content
  takenAt: string;
  contentHash: string;  // SHA-256 of title + pages
  reason?: "before_removal";
};
// checkpoint-index_<noteId> → CheckpointMeta[]
// checkpoint_<id>           → GraphiumDocument without documentProvenance and chats
```

The keys use `_` rather than `:` so that they work with `listAppDataKeys` / `deleteAppData`.

A copy is taken on the first write after app start, after 10 minutes without writes, every 30 minutes of continuous writing, or before a large removal (the body becoming empty; 30% and at least 3 blocks or 200 characters; or 20 blocks or 1000 characters regardless of the ratio). This covers editor saves and writes to closed notes that change the body. All copies taken today and yesterday are kept (up to 50 per note per day); older ones are thinned to the latest per content day plus the `before_removal` ones, and everything is dropped 30 days after `takenAt`. A copy that fails to be written is held in memory and retried on the next save. Permanently deleting a note deletes its copies. Restoring a checkpoint stores the current content as another checkpoint, not as a version.

#### Sealed snapshots (evidence and external timestamps)

A user-taken snapshot (one without `origin`) can be **sealed**: frozen as
evidence and handed to external timestamp services. `SnapshotMeta` gets one
optional field, so no index schema change is involved (`INDEX_SCHEMA_VERSION`
is not bumped). AI-taken snapshots (`origin` set) cannot be sealed; to use
AI-rewritten content as evidence, take a version by hand first and seal that.

```ts
type SnapshotMeta = {
  // ...fields above
  seal?: SnapshotSeal;   // present only on a sealed snapshot
};
type SnapshotSeal = {
  sealedAt: string;      // ISO 8601, device clock (reference only)
  sealHash: string;      // hex SHA-256 of the seal file (see below)
  sealIndex: number;     // 1..N, position of this seal within the note
  receipts: SealReceipt[];
};
type SealReceipt = {
  kind: "rfc3161" | "opentimestamps";
  endpoint: string;      // the timestamp authority / calendar URL
  status: "pending" | "confirmed" | "failed";
  receiptKey: string;    // app-data key of the receipt bytes
  updatedAt: string;
};
```

The proven time is deliberately **not** stored in the meta: it is read from
the receipt (`TSTInfo.genTime` for RFC 3161, the Bitcoin block for
OpenTimestamps) every time it is shown, so the meta and the receipt cannot
disagree.

App-data keys (none contains `:`, because on Windows NTFS a colon can be read
as an alternate data stream; both fit `^[A-Za-z0-9_-]{1,200}$`):

| Key | Content |
|---|---|
| `seal-<snapshotId>` | the seal file, as a string |
| `seal-receipt-<snapshotId>-<n>` | one receipt, base64 |

The **seal file** (`format: "graphium-seal/1"`) is the source of truth, not
`snapshot:<id>`:

| Field | Content |
|---|---|
| `format` | `"graphium-seal/1"` |
| `noteId` / `snapshotId` / `title` / `version` / `label` | which snapshot, at seal time |
| `snapshotSavedAt` / `sealedAt` | device clock (reference; the receipt's time is the authority) |
| `sealIndex` / `prevSealHash` | chain (below); `prevSealHash` is `null` for the first seal |
| `author` | self-declared identity (reference only) |
| `generator?` | `{ appVersion, projectionVersion }`: the app version and the projection-logic version (`PROCESS_INDEX_VERSION`) that sealed it. Only seals made from the release after v0.199.1 on have it; older seal files do not. `format` stays `graphium-seal/1`, and verification does not read this field |
| `document` | the full `GraphiumDocument` of the snapshot |
| `media[]` | `{ fileId, blockIds[], name?, mimeType?, size?, sha256?, unhashedReason? }` |

- **One string is the truth.** The seal object is passed through
  `JSON.stringify` exactly once; that string is stored as-is and written
  into the evidence zip as-is (never parsed and re-serialized, which could
  reorder keys). `sealHash` is the SHA-256 of that string's UTF-8 bytes.
- **Media** are hashed from their bytes at seal time (not taken from the
  media index), as `sha256:<hex>` like the media index's `contentHash`.
  Media over 50 MB (`unhashedReason: "too_large"`) and URL-only references
  (bookmarks, `url:` sources) are not covered.
- **Chain.** Each seal records its `sealIndex` and the previous seal's
  `sealHash` as `prevSealHash`. If a seal in the middle is removed, a later
  seal shows the gap. If the **latest** seal is removed, nothing shows it.
- **Guards.** A sealed snapshot cannot be renamed or deleted through the app
  (the seal file records `label`). This is a guard against accidents, not a
  promise that the data cannot disappear: the owner of the device can still
  delete the files.

Knowledge pages (Wiki documents) also get a version, but only an
**automatic** one, and only under a narrow condition: right before an
AI rewrite of a page's body (topic revision/merge, cross-update,
dedup-merge, or multi-source regenerate — decided at the single
`handleSaveWikiFile` choke point in `use-file-manager.ts`), a snapshot
of the pre-rewrite content is taken **if and only if the page's
provenance log already contains at least one human-authored activity**
(an activity type for which `isHumanActivityType` is true, other than
`maintenance_undo` — see `isHumanActivityType` / `hasHumanEditHistory` in
`document-provenance/tracker.ts`). Pages an AI
created and a human has never touched are skipped, since the AI can
freely regenerate them and there is no "the human's version" to
protect. New pages are never snapshotted (there is nothing to roll
back to), and the existing content-hash dedup means repeated rewrites
without human edits in between don't pile up extra versions. These
automatic snapshots carry `origin: "ai_rewrite"` and are marked with a
small badge in the history panel so they're visually distinguishable
from user-taken versions; they use the same one-click **Restore this
version** path as Skill documents.

Notes, Skill documents and Knowledge pages all offer **Restore this
version**: the current content is overwritten with the snapshot,
management metadata (`createdAt`, the provenance chain, and the built-in
default sync fields of `SkillMeta`) is carried over from the current
document, and the operation is appended to the provenance log as a
`snapshot_restore` activity — so a restore is itself part of the history
rather than a rewrite of it. Notes also offer **Fork from here** (a new
note derived from the version).

Restoring a note has extra rules. Unsaved edits are written first, and
the state right before the restore is kept as a new snapshot (labelled
"Before restore"); if that snapshot cannot be written, nothing is
replaced. Only the content comes from the version (title, pages and what
the pages hold, cited assets). Folders (`noteContexts`), the note kind,
chats, lineage and origin fields (`derivedFrom*`, `forkedFrom`,
`templateFrom`, `importSource`, `source*`, `generatedBy`,
`partOfPlanNoteId`) and the body width keep their current values, and
`noteLinks` is the union of both, so links to notes derived after the
version was taken survive. A read-only note (trashed, archived, or saved
by a newer version of the app) is not offered the restore.

#### Maintenance run records (undo copies)

Maintenance operations that a person starts on Knowledge pages are
recorded so each one can be undone in a single step. The records live in
the provider's app-data channel (never in `listFiles()`, so no index
schema change) under two key families, defined in
`src/features/knowledge-maintenance/types.ts`. Both avoid `:` and carry
the start time in the key (`YYYYMMDDTHHMMSSZ`) so age can be read without
opening the file:

| Key | Contents | Written |
|---|---|---|
| `maint-run-<YYYYMMDDTHHMMSSZ>-<uuid>` | `MaintenanceRun`: `formatVersion: 1`, `trigger`, `actor` (`via: "app" \| "mcp"`; `"mcp"` is what the MCP maintenance tools write, with the client name and model), and `operations[]`. Metadata only — no page bodies, a few KB | rewritten by the run's own writer while it is running |
| `maint-copy-<YYYYMMDDTHHMMSSZ>-<uuid>-<seq>` | `MaintenancePageCopyFile`: `runId`, `operationId`, `wikiId`, `capturedAt`, and `doc` (the whole `GraphiumDocument` except `documentProvenance`) | **write-once** — never modified |

Splitting copies out of the run keeps write volume linear in the number
of pages, means a crash mid-run cannot make earlier copies unreadable,
and lets a list view read only the small run files.

- `trigger`: `merge_topics` / `organize_topics` / `group_by_thing` / `auto_tidy` / `auto_source_check` / `merge_atoms` /
  `regenerate` / `rebuild_topics` / `bulk_archive` / `restore_version` /
  `undo` / `mcp_generate` / `mcp_generate_insights` / `mcp_generate_topics`. One run holds one or more `MaintenanceOperation`s (`kind`:
  `merge_topics` / `merge_atoms` / `regenerate` / `reconcile` / `revise` / `archive` /
  `restore_version` / `undo` / `mcp_generate` / `mcp_generate_insights` / `mcp_generate_topics`). `mcp_generate` is written
  only by the MCP claim tools (`submit_claims` / `submit_rewrite`),
  `mcp_generate_insights` only by `submit_insight_review` and `mcp_generate_topics` only by
  `submit_topic_page` (one operation per topic page) ( see
  "Claims made through MCP" and "Topics made through MCP" in ARCHITECTURE.md §4.4). Older app versions drop operations of
  a kind they do not know when loading a run, so they neither show nor undo it.
- An operation carries `subject` (the kept / rewritten page), `related`
  (pages absorbed or archived — written when the operation **starts**, so
  an interrupted one still shows what it meant to move), `pages` (each
  with a `copyKey` pointing at a `maint-copy-*`), and `flags`
  (`MaintenanceFlagChange`: `deletedAt` / `archivedAt` before and after,
  only for flags that actually changed). It also carries an optional
  `firstWriteAt`: the time the operation first rewrote a page or flag.
  Operations are ordered by it (falling back to `startedAt`), because a
  merge or rebuild starts its operation and then waits on the LLM before
  saving, so `startedAt` can invert the order of two overlapping
  operations.
- An `mcp_generate` / `mcp_generate_insights` / `mcp_generate_topics` operation also carries `created` (`{ wikiId, title }`
  for each page the operation made, recorded before the page is written).
  Undoing it moves those pages to the Trash (a page already in the Trash
  or gone counts as done) and restores appended pages from their copies;
  a created page that changed after the operation needs confirmation
  first, like an edited page.
- A copy is taken **immediately before each page is saved**, after
  unsaved editor content is flushed, and only the first time a page is
  saved within one operation. When the operation ends, a copy whose page
  is content-identical to its copy (everything except `documentProvenance`
  and `modifiedAt`, compared key-order-insensitively) is dropped; an
  operation with neither pages nor flags is dropped, and so is a run with
  no operations.
- **State is not stored.** `status` is only `running` or `applied`.
  Whether an operation is undone is derived from the loaded runs: an
  operation is *undone* when a not-itself-undone `undo` operation points
  at it through `undoOf` and its `undoResult` is all `ok` (*partially
  undone* if some item failed); undoing an undo therefore returns the
  original to *applied* with no write to the original run. A `running`
  operation not owned by the current session is shown as *interrupted*
  and can still be undone.
- An operation cannot be undone while a newer, not-undone operation
  involves the same page (`pages`, `flags` or `related`), when its copy
  has expired, or while it is still running. An undo restores the copy's
  content (keeping `createdAt`, the provenance chain and share
  references from the current document) and puts back index flags only
  where the current flag still equals the operation's `after` value.
- **Retention is 365 days** (`MAINTENANCE_RETENTION_DAYS`). A purge runs
  once per provider shortly after storage initialises; it deletes only
  keys that match the two patterns exactly and are older than the limit,
  leaves unrecognised keys alone, and deletes nothing if the newest key
  is more than a day ahead of the device clock. One purge deletes at most
  `MAINTENANCE_PURGE_MAX_PER_RUN` (200) keys, oldest first; the rest go
  on the next start.
- **In scope:** topic and Insight merges, rebuild from
  sources (Regenerate), archive from Upkeep,
  version restore, and undo itself. The kind `organize_topics` (the
  retired "Organize topics" action) is no longer created, but runs recorded
  earlier stay as data. **Out of scope** (not recorded):
  revisions made by ingest, the automatic archive of mechanically empty
  pages, source-check / world-grounding result writes, Insight discovery
  (including reinforcement), and single-page trash from a list or banner
  (recoverable from the trash screen).
- These copies are unrelated to the `SnapshotMeta` store above. Snapshots
  (`snapshot:<id>`) are user-visible versions of a note, and the
  `ai_rewrite` ones exist only for pages with human edit history; the
  `maint-*` copies are taken for **every** recorded operation regardless
  of who edited the page, are not listed in the history panel as
  versions, and expire after a year.

#### AI usage records

Pages that AI actually used are recorded, so that later views can show
which pages answers rely on, pages that keep being used together without
a link between them, and pages that have not been used for a long time.
Defined in `src/features/ai-usage/usage-log.ts` and written by two writers:

| Writer | What counts as a use | Where |
|---|---|---|
| the app (`app-recorder.ts`) | a page cited at the end of an AI chat answer (the "from your notes" list), in note chats and in chats not tied to a note | `writeAppData`; providers without app data (Google Drive) record nothing |
| the MCP server (`src/mcp/usage-recorder.ts`) | a page opened by `get_note` or `get_topic`. Appearing in `search_notes` results does not count | `<vault>/appdata/`, written atomically (temp file + rename) |

| Key | Contents |
|---|---|
| `ai-usage-<YYYYMMDD>-<app\|mcp>-<session>` | `AiUsageFile`: `version: 1`, `writer`, `session`, `client?` (MCP client name), `events[]` of `{ t, ev: "cite" \| "read", ref, g }` |

- The date is UTC. `session` is new per page load (app) or per MCP
  process, so each file has exactly one writer and two processes never
  write the same file.
- `ref` is `<kind>:<id>` with kind `wiki`, `note`, `asset` or `shared`.
- `g` groups events used together: one AI chat answer in the app, one
  process on the MCP side (a later reader splits it by time).
- Only time, kind, page id and group are kept — no question, answer or
  page text. The records stay in the vault and are never sent anywhere.
- A file keeps at most `AI_USAGE_MAX_EVENTS_PER_FILE` (5,000) events,
  dropping the oldest. There is no automatic purge yet.

**Reader: the global graph** (`usage-activity.ts`, read each time the
graph opens). It lists `ai-usage-*` keys, reads only the last
`USAGE_WINDOW_DAYS` (30) days by the date in the key (at most
`USAGE_MAX_FILES`, 400, newest first), and turns events into a weight per
graph node: each event adds `cite` 1 / `read` 0.6, halved every
`USAGE_HALF_LIFE_DAYS` (7) days, then divided by the strongest page so the
top page is 1. `wiki:` and `note:` map to the node id as is, `asset:` to
`media:<fileId>`; `shared:` pages are not in the global graph and are
skipped. In the Simple view, weighted nodes are drawn green (darker for
higher weight) and sparks run from them along the drawn edges, picked in
proportion to the weight (`graph-firing.ts`, a canvas overlay; nothing
moves when the OS asks for reduced motion). Groups (`g`) are not read yet.

### 2.5 Conversational layer

```ts
type ScopeChat = {
  id: string;
  scopeBlockId: string;
  scopeType: "heading" | "block" | "page";
  messages: {
    role: "user" | "assistant";
    content: string;
    timestamp: string;
    // User messages only: references to notes attached via @-mention, or to
    // a material (PDF/URL) attached via "Ask AI" from the material side-peek.
    // The attached items' contents are expanded into the model prompt at
    // send time (not stored in `content`); these references allow the
    // expansion to be reproduced when the message is edited & resent or
    // the response is regenerated. For `kind: "asset"`, `id` is the material's
    // fileId and `assetType` is its MediaType ("pdf" / "url").
    // `htmlSource` is set only on the HTML material attached by a custom
    // block's "Ask AI to change it": the material's full HTML is sent with
    // that message. Without it, an HTML material contributes its notes only.
    attachments?: {
      id: string;
      title: string;
      isWiki?: boolean;
      kind?: "asset";
      assetType?: string;
      htmlSource?: boolean;
    }[];
    // User messages only: images pasted, dropped or picked in the chat input.
    // Each image is shrunk on the device (long edge 1568px, JPEG, EXIF dropped)
    // and stored as a data URL in the media-text channel under the key
    // `chatimg_<id>` — not as an uploaded material, so it never appears in the
    // asset gallery. `ref` is `media-text:chatimg_<id>`. The images are sent
    // to the model again with the history, when the message is edited &
    // resent, and when the response is regenerated. For a model that cannot
    // read images, the text read from each image by on-device OCR is sent
    // instead.
    images?: {
      ref: string;
      mimeType: string;
      name?: string;
    }[];
    // User messages only: sent from a `python` block's "Ask AI". `content`
    // holds only what the user typed; `context` is the text that was put in
    // front of it for the model (the conditions the code runs under, the
    // names of the note's tables and columns, and the block's code at that
    // moment). It is sent again with the history, when the message is edited &
    // resent, and when the response is regenerated. `blockId` is the block the
    // returned code goes back to as a draft. On an assistant message the field
    // is ignored: it is never shown nor sent. Messages sent before this field
    // carry the same text inside `content`.
    pythonAsk?: {
      blockId: string;
      context: string;
    };
    // Assistant messages only: what the numbers in the reply point at. The
    // reply text keeps its `[Source: "title"]` markers; the UI draws them as
    // [1], [2], … and lists the records at the end. `passages` are the pieces
    // of text the AI was given for the records it cited, as they were at that
    // time (`ref` is `note:<id>` / `asset:<fileId>` / `shared:<id>` or a
    // knowledge page id, `blockId` the block the piece starts at). `marks`
    // has one entry per marker in the reply, in order: an index into
    // `passages`, or -1 when the piece is not known. An entry with an empty
    // `text` only says which record it was (no `ref`: several records share
    // the title and it is not known which). It records what was
    // given to the AI, not which line the AI relied on. The text can come from
    // notes that were never shared, so the field is dropped from shared
    // copies (§7.1) and from documents that come from someone else. Absent on
    // replies saved before it existed → numbers and list only.
    citations?: {
      passages: { title: string; ref?: string; blockId?: string; text: string }[];
      marks: number[];
    };
    // Assistant messages only, and only when the AI called tools on its own
    // (experimental agentic search): one entry per tool call, in order. Shown
    // collapsed under the reply as "How the AI looked it up". `input` is the
    // query, label text or the note it read (a `#N` ref is replaced by the
    // note's title, 80 chars max); `hits` is the number of numbered results
    // for search-type tools (0 for tools that read one page or walk lineage);
    // `empty` marks a call that found nothing or failed.
    toolSteps?: {
      tool: string;
      input: string;
      hits: number;
      empty?: boolean;
    }[];
    // Assistant messages in standalone chats only: the folder the
    // cross-search was limited to when this reply was made (`null` = the
    // whole vault, a string = that folder, "Parent" or "Parent/Child").
    // The graph shown beside a standalone chat uses it to tell whether the
    // pages the reply cited were inside the scope at the time, even after
    // the folder chip is changed. Absent on replies saved before it
    // existed → not judged.
    searchFolder?: string | null;
    // Assistant messages in standalone chats only: the pages the AI read
    // to make this reply — every numbered page in the context it was given
    // and in the results of the tools it called (agentic search), as
    // `wiki:<id>` / `note:<id>` / `asset:<fileId>` / `shared:<id>` refs
    // (the same form as the AI usage log, §6.1). The graph beside a
    // standalone chat keeps pages that were read but not cited in their
    // own colour, apart from pages the AI never touched. Absent on replies
    // saved before it existed.
    readRefs?: string[];
    // Assistant messages in standalone chats only, and only when the AI
    // called tools on its own (agentic search): the links it actually
    // followed with the provenance tool (`trace_lineage`), as
    // `{ from, to }` pairs of note / source ids (the Global Graph's node
    // ids), `from` being the side it came from. In the order followed; the
    // same link counted once whichever way it was walked. The graph beside
    // the chat draws these as thick dark green lines.
    walkedEdges?: { from: string; to: string }[];
    // Assistant messages only: edits the AI suggested with `propose_edit`
    // (one entry per note or skill). Nothing is changed when they are
    // made; they are shown under the reply as before/after cards and saved
    // only when the user presses Apply. `before` is the block's own text
    // when the edit was suggested; applying compares it with the current
    // text and refuses on a mismatch (marked "stale"), so a suggestion
    // never overwrites a later edit. Applied / skipped states are not kept
    // here but in the app-data entry `edit-proposal-status`
    // (`{ [changeId]: "applied" | "declined" | "stale" | "failed" }`).
    editProposals?: {
      id: string;
      target: { kind: "note" | "skill"; id: string; title: string };
      reason?: string;
      changes: {
        id: string;
        // insert = after blockId. chart = a chart block's settings
        // (`propose_chart_style`): before / after are its `props.config`
        // JSON, and applying replaces only that prop. block = add a
        // non-text block after blockId: `after` is `{ type, props }` JSON for
        // a registered kind (`chart` from `propose_new_chart`, `calc` from
        // `propose_calc`, `python` from `propose_python`), re-validated
        // against the note when applied (a chart's tables and columns must
        // still exist; nothing but allow-listed settings; a calc block keeps
        // only `source` and `name`; a Python block keeps only `code`, never
        // a run's `output`).
        // calc = new formulas for an existing calc block (`propose_calc` with
        // `block`): before is the formulas when suggested, after is
        // `{ source, name? }` JSON; applying replaces `source` (and `name`),
        // clears the `results` snapshot, and is refused as stale when the
        // block's formulas changed since
        op: "replace" | "insert" | "delete" | "chart" | "block" | "calc";
        blockId: string;
        before: string;
        after?: string;                      // Markdown; replace / insert (chart: config JSON; block: { type, props } JSON; calc: { source, name? } JSON)
      }[];
    }[];
    // Assistant messages only: panels of outside MCP servers (MCP Apps)
    // whose tools the AI called for this reply. Each keeps what is needed to
    // draw the panel again later without calling the tool again: the
    // server's registered name, the tool, the `ui://` resource, the tool's
    // input and its MCP `CallToolResult`. A result longer than 512 KB as
    // JSON is not kept (`resultOmitted`), because chats are saved inside
    // the note. The panel itself (its HTML) is not stored; it is read from
    // the server each time, so the panel shows only while that server is
    // registered and on (ARCHITECTURE.md §6.1). A chat can come from
    // someone else's note, so the shape is checked before drawing
    // (`isValidChatAppPanel`) and `input` / `result` are not trusted: they are
    // only handed to the panel.
    appPanels?: {
      server: string;
      tool: string;
      resourceUri: string;                   // ui://…
      input: Record<string, unknown>;
      result?: unknown;                      // MCP CallToolResult
      resultOmitted?: boolean;
    }[];
  }[];
  generatedBy?: { agent; sessionId; model?; tokenUsage?; skills? };
  // Present only on chats created by forking another chat: the parent
  // chat's id and the index of the last message carried over (inclusive).
  forkedFrom?: { chatId: string; messageIndex: number };
  createdAt: string;
  modifiedAt: string;
};
```

Chats are anchored to a scope (a heading, block, or page) so they can be
re-attached to the same context after edits.

Where a chat is stored depends on where it was started. A chat opened
from a note lives in that note's `chats` field (§1). A chat opened from
the **material full view**'s "Ask AI" panel has no note to belong to, so
it is stored per material under the `asset-chats:<fileId>` app-data key
(§6.1), as the same `ScopeChat[]` shape with `scopeType: "page"` and an
empty `scopeBlockId`. A chat opened from the **shared entry full
view**'s "Ask AI" panel (ARCHITECTURE.md §5) is stored the same way
under `shared-chats:<sharedId>`, and deliberately **stays on your own
device** — nothing about the conversation is written to the shared
folder, so a reader's questions never reach the person who shared the
entry. Notes persist their chats as part of saving the note; neither of
those two views has an explicit save action, so both write on a short
debounce whenever the conversation changes and flush once more when the
view closes (`useAppDataChatPersistence`). Deleting the last chat writes
`null`, the same logical delete used for snapshots. Both app-data chat
stores are shaped when read, the same way as a note's `chats`: a value that
is not an array reads as no chats, and an entry without an `id` is dropped.

A chat can be **forked**: the messages up to a chosen point are copied
into a new `ScopeChat` (new `id`, `forkedFrom` pointing at the parent)
while the original chat is preserved unchanged. Editing a past user
message and resending it, or regenerating an assistant response,
rewrites the active chat in place: messages after the edit point are
discarded and replaced by the new exchange.

#### Standalone chats (not attached to a note)

A chat can also be started with no note open at all — from the
sidebar's **Chat** entry (`src/features/standalone-chat/`). It has no
scope to anchor to, so it is not a `ScopeChat`; it uses a separate type,
`StandaloneChat`:

```ts
type StandaloneChat = {
  id: string;
  // Short title. The AI assigns one after the first exchange (undefined
  // until then); the user can rename it from the chat list
  // (`renameStandaloneChat`), and a title already set — by the user or
  // the AI — is never overwritten by a later AI title.
  title?: string;
  messages: ChatMessage[];
  // Notes/Knowledge pages attached as context: when the chat was started
  // (e.g. arriving from Composer with an existing @-mention), or picked
  // with `@` in the chat input. Sent with every question until removed.
  attachedNoteIds?: string[];
  // Materials attached as context, by media `fileId`: picked with `@`, or
  // a file added in the chat input (it is put into materials first).
  // Their text is sent with every question until removed. Optional;
  // chats saved before this field have none.
  attachedAssetIds?: string[];
  // Grounding scope used by the most recent send: "external",
  // "internal" (cross-search), "notes" (only the attached notes and
  // materials: no cross-search, and the edit tools can only read the
  // attached notes), or "help" (answer how to use Graphium from the
  // bundled manual, without reading the user's records). "notes" applies
  // only while something is attached; otherwise it reads as "internal"
  // (`toStandaloneChatScope`). It seeds the next
  // send and the chip when the chat is reopened. Absent on chats saved
  // before it existed → internal; an older app that does not know "help"
  // also reads it as internal.
  scope?: GroundingScope;
  // Folder to search ("Parent" or "Parent/Child", a `noteContexts` value).
  // When set, the cross-search only sees notes in that folder (or its
  // child folders) and the knowledge derived from them
  // (`collectFolderScopeIds`, src/features/note-context/folder-scope.ts).
  // Absent → the whole vault, as before. Kept but not applied while the
  // scope is "notes".
  folder?: string;
  createdAt: string;
  modifiedAt: string;
};
```

It reuses `ChatMessage` (the same message shape `ScopeChat` uses) but is
otherwise unrelated to any `GraphiumDocument` — nothing is added to the
note format for it. Persistence is a two-layer app-data split
(`src/features/standalone-chat/store.ts`, §6.1) so the chat list (the
Chat tab of the left sidebar, or beside the conversation on narrow
screens) never has to load
full conversation bodies:

- `standalone-chat-index` — `{ version: 1; chats: StandaloneChatSummary[] }`,
  one lightweight row per conversation (`firstQuestion` truncated to 120
  characters, `messageCount`, `modifiedAt`, optional `title`) for the
  list screen.
- `standalone-chat:<chatId>` — the full `StandaloneChat`, fetched only
  when a conversation is opened.

Saving writes the full conversation first, then rebuilds the index row
for it, so a failure partway through never leaves the index pointing at
a body that does not exist. Deleting writes `null` to both keys, the
same logical delete used elsewhere in app data. A standalone chat is
saved as soon as the first message is sent, so a failed response still
leaves the question in the list.

### 2.6 Meeting transcript block (`meetingTranscript`)

A desktop-only custom block that stands in a note for one meeting
recording (ARCHITECTURE.md §3.1 / §4.2). It is a reference, not a copy:

```ts
type MeetingTranscriptProps = {
  recordingId: string;   // the recorder's job id for this meeting
  fileId: string;        // the stereo WAV in media/ (left = others, right = self)
  startedAt: string;     // ISO 8601, when recording started
  durationMs: number;    // 0 until the recording stops
  collapsed: boolean;    // body hidden, header only
  showAll: boolean;      // false → only the last 20 utterances are rendered
  expanded: boolean;     // true after "Expand to paragraphs" ran; header only (blocks made before v0.92)
  expandedBlockIds: string; // JSON array of the paragraph ids "Expand" inserted
  summaryBlockIds: string;  // JSON array of the block ids the summary inserted
  summaryHash: string;      // hash of the inserted summary's text (detects hand edits)
  summaryShape: string;     // hash of text, block types, check state, styles and children (optional; "" on older notes)
  writtenBlockIds: string;  // JSON array of every block "Write out" inserted (optional, v0.92)
  maskSensitive: boolean;   // "Hide names and contact details" (optional, default false)
  memoNoteIds: string;      // JSON array of the notes page made by "Take notes" (optional); read as clean-up / summary hints
  minutesNoteId: string;    // the minutes page made by "Write out → To a new note" (optional); later write-outs append to it
};
```

The words are never stored in the block. They come from
`media/<fileId>.transcript.json` (§6.3) — both channels' segments in time
order, each tagged `system` (others) or `mic` (self) — and, while a
recording or a transcription job is still running, from the segments the
desktop streams to the recorder store. The block's state is therefore
derived when it renders, not persisted:

| Shown as | When |
|---|---|
| ready | `recordingId` and `fileId` are empty — the block was placed but nothing has been recorded yet. It shows the consent line, the "also record the others" switch and a "Start recording" button; pressing it starts the recording and fills these props in. A block can sit in this state across sessions |
| recording | the recorder store reports `recordingId` as the live recording |
| transcribing | a transcription job that includes `fileId` is running |
| done | `transcript.json` for `fileId` can be read and the last job for it did not fail |
| stopped midway | the last transcription job for `fileId` ended in failure or was cancelled; whatever was written so far is shown, "Expand" is withheld, and the media preview offers a re-run |
| no transcript yet | the desktop could not find `transcript.json` for `fileId` — not transcribed yet, or the recording is not on this machine (a shared note, a deleted asset) |
| not available here | a web or mobile build, or an empty `fileId`; nothing is read and Tauri is never called |

"Expand to paragraphs" inserts one `paragraph` block per utterance after
the block (`[mm:ss] others: …` / `[mm:ss] self: …`, times relative to the
start of the recording) and sets `expanded`, so the block shrinks to a
header. The paragraphs are ordinary blocks with their own ids; the summary
step (a later PR) points its `wasDerivedFrom` links at them. The block
type is registered in all builds so that a note made on the desktop still
loads elsewhere. Every entry point only places a `ready` block — the
"Voice note" item of the sidebar's "+ Note" split button creates a fresh
note with one at the top, `/audio` inserts one at the cursor of whichever
editor it was typed in — and recording starts only from a block's own
"Start recording" press. The recorder store, not the block, is the source
of truth for what belongs to which block: when a recording starts or
stops, the store keeps the values the block has to write (recording id,
file id, start time, duration, or a reset to `ready` when nothing was
recorded) until that block is rendered again and applies them, so moving
to another note or reloading while a recording is starting does not leave
the recording without its block.
Markdown export is synchronous and cannot read media, so it writes the
`[mm:ss] label: text` lines only when the block has been rendered in this
session (the rendered utterances are kept in memory for export); a note
exported without having been opened, or a block that was expanded, gets
the header plus a line saying the transcript is stored with the recording.
Nothing in the block is editable text, so it never holds user edits; only
its display flags change.

A finished block reads as three tabs — **Transcript**, **Clean copy** and
**Summary** — and nothing of the AI's work enters the note unless the user
picks it from **Write out**. The clean copy and the summary are made on
request by the user's AI model and stored next to the recording, like the
transcript (§6.3):

```ts
type ArtifactSource = { track: "system" | "mic" | null; startMs: number };
type CleanupDoc = {            // media/<fileId>.cleanup.json
  version: 1; createdAt: string; model: string;
  paragraphs: Array<{ id: string /* c1, c2, … */; track; startMs: number;
                      text: string; sources: ArtifactSource[] }>;
  fixes?: Array<{ heard: string; meant: string }>; // words the model corrected (shown in the tab)
  masked?: true;               // made with maskSensitive on
};
type SummaryDoc = {            // media/<fileId>.summary.json
  version: 1; createdAt: string; model: string;
  basedOn: "cleanup" | "transcript";
  overview?: string;           // 2–3 sentences on the whole conversation (no sources)
  topics?: Array<{             // what was said, topic by topic, in time order
    title: string;
    points: Array<{ text: string; sources: ArtifactSource[] }>;
  }>;
  decisions: Array<{ text: string; sources: ArtifactSource[] }>;
  todos: Array<{ text: string; owner?: string; due?: string; sources: ArtifactSource[] }>;
  issues: Array<{ text: string; sources: ArtifactSource[] }>;
  masked?: true;               // made with maskSensitive on
};
```

`overview` and `topics` are optional additions (the file stays `version: 1`):
a summary made before they existed has only the three lists and still reads,
and a summary is kept when it has at least one topic or one item. A topic
with no points is dropped; the overview carries no sources because it only
restates the topics.

Sources point at transcript utterances by `(track, startMs)` rather than
by position, because re-running the transcription can renumber them; a
summary made from the clean copy is resolved back to the utterances each
paragraph was made from. **Write out** inserts the chosen part after
whatever this block inserted before (`writtenBlockIds`): the transcript as
a heading plus one `[mm:ss] label: text` paragraph per utterance, the
clean copy as a heading, a one-line AI notice and its paragraphs, the
summary as before with each item's source times appended. The inserted
transcript and clean-copy blocks (headings included) and each summary item
get a `derived_from` link to the transcript block, projected as
`wasDerivedFrom` (`createdBy` `system` for the transcript, `ai` for the
clean copy and the summary items; the summary's headings and AI notice
get none); adding the summary again replaces the previous one in place, after
asking if it was edited by hand. Blocks that were expanded before this
version keep their header-only form and their old buttons. Without an AI
model (the same `aiUiEnabled` gate as every other AI entry point) the block
shows no tabs and "Write out" writes the transcript; a clean copy or
summary made earlier still gets its tab, read-only.

**Hiding names and contact details.** With `maskSensitive` on, the clean-up
and summary requests carry `mask: true` and the user's "always hide these
words" list (`maskTerms`, up to 300 characters). The prompt asks the model
to replace names of people and organizations, contact details and personal
ID numbers with fixed placeholders (`[name]` / `［人名］` and so on, in the
UI language); the server then replaces the listed words, email addresses
and phone numbers itself and answers `masked: true`, which is stored on the
doc. "Write out" then offers only a `masked` clean copy or summary — not
the transcript — and Markdown export writes the header plus a notice
instead of the utterances, so AI chat and every other reader of the note's
text get the hidden version only. The MCP server, which reads `summary.json`
directly, follows the same rule: it holds back a summary without `masked`. It
cannot read `maskTerms` (an app setting), so words added to the list later apply
only once the summary is made again or re-hidden in the app. The transcript next
to the recording is unchanged.

**Summary in blocks expanded before v0.92.** On a block that was already
expanded with "Expand to paragraphs" (v0.91), the "Summarize" button keeps
its old behaviour: it asks the
model for an overview, the topics, and decisions, to-dos and open issues and
inserts, right after the block, a heading "Summary" with one line saying the
AI wrote it, then sub-headings (overview / what was discussed / decisions /
to-dos / issues): the overview as a paragraph, each topic as a bold title
paragraph followed by a bullet per point, and a bullet per item. The ids of
the inserted blocks are kept in `summaryBlockIds`, so a re-run replaces them. A "Transcript" heading is added just before the paragraphs if none is there. An empty result never replaces the previous summary, and a summary the user has edited is replaced only after confirmation.
Each bullet gets a `derived_from` link (`createdBy: "ai"`, layer `prov`) to
every paragraph it cites, which projects as `wasDerivedFrom` (ARCHITECTURE.md
§3.2). The note itself is not marked as AI-generated: the AI mark is the
link's `createdBy` and the line under the heading.

### 2.7 Records exported beyond the procedure graph

The PROV graph of §2.3 is *generated* from the note's blocks. The PROV-JSON-LD
export (`src/features/prov-export/`) adds records that are not part of that
graph but are part of what a person kept: the note itself, its body text,
memos, materials with their provenance, named tables, optionally AI chats,
and, for a plan note, the plan with its operation notes. This section defines
the data those records are read from and the identifiers they get. The
contract itself (vocabularies, shapes, how to read them) is in
[ARCHITECTURE.md §3.2](./ARCHITECTURE.md#note-records-annotations-and-plan-export-in-prov-json-ld).
Nothing here changes the stored note JSON, the index, or IndexedDB: the export
only reads.

**Identifiers.** All IRIs live under the `graphium:` prefix
(`https://kumagallium.github.io/Graphium/ns#`). `<noteId>` is the note's `fileId` without a
`wiki:` / `skill:` prefix. Every component is `encodeURIComponent`-encoded
where it is free text.

| What | IRI | Notes |
|---|---|---|
| Note | `graphium:note/<noteId>` | Same shape as the stubs the export already used for derivations |
| Body text of a note | `graphium:note/<noteId>/text/<contentHash>` | `contentHash` = `computePageHash(page)`, the hash the revision log uses |
| Node of a note's own graph | `graphium:note/<noteId>/<internal id>` | Blank nodes become `_:<noteId>_<name>`. The prefix is applied to the node and to every reference to it |
| Memo | `graphium:memo/<captureId>` | |
| Material | `graphium:<type>/<fileId>` | `type` = `MediaIndexEntry.type` (`pdf`, `image`, `video`, `audio`, `document`, `data`, `file`, …) |
| URL source | `graphium:url/<enc(url)>` | `graphium:url/<fileId>` when the URL is unknown |
| Folder | `graphium:folder/<enc(name)>` | `prov:Location` |
| Person | `graphium:agent/person/<sha1(email)>` | `graphium:agent/person/anonymous` without identity. The raw address is never written |
| AI agent | `graphium:agent/<enc(model)>` | Same as before (`graphium:agentType: "ai"`) |
| Instrument (edit-log bundle only) | `agent_instrument_<name>` inside the bundle | `graphium:agentType: "instrument"`, typed `["Agent", "prov:SoftwareAgent"]` (§2.4) |
| Table as collection | `graphium:note/<noteId>/collection/<tableBlockId>` | |
| Source file of an imported table | `graphium:note/<noteId>/import/<tableBlockId>` | |
| Template / shared note / intake path | `graphium:template/<id>` / `graphium:shared/<id>` / `graphium:import/<hash>` | |
| AI chat, message | `graphium:chat/<noteId>/<chatId>`, `.../msg/<enc(timestamp)>` | Not the same thing as the older `chat:<timestamp>` stubs for chat-derived sources |
| Plan | `graphium:note/<planNoteId>` | A plan is an `Entity`, so it is the note |
| Plan step | `graphium:note/<planNoteId>/step/<enc(normalized row name)>` | Row names are normalized the same way the plan graph matches them |
| Planned variable | `graphium:note/<planNoteId>/var/<enc(from)>/<enc(to)>` | |
| Warning | `graphium:note/<planNoteId>/warning/<n>` | |

**Memos: `captures.json`.** Quick memos and note / block / material memos are
kept in one list, `appdata/captures.json` (§6.3), which the app writes and
the MCP server reads (`readCaptureIndex`, `src/mcp/captures.ts`). The fields
the export reads:

```ts
type CaptureIndex = { version: 1; updatedAt: string; captures: CaptureEntry[] };

type CaptureEntry = {
  id: string;
  text: string;                 // for a quote taken from a material, the body is
                                // followed by "\n\n— <source line>"
  createdAt: string;            // ISO 8601
  modifiedAt?: string;
  createdBy?: string;           // e-mail address (hashed in the export, never written raw)
  usedIn?: { noteId: string; noteTitle: string; insertedAt: string }[];
  editHistory?: { editedAt: string; previousText: string }[];   // non-empty = edited
  sourceAsset?: {
    fileId: string;
    type: string;
    pageNumber?: number;
    quote?: {                   // the selected text itself, kept apart from `text` (which the
      exact: string;            // user may rewrite). PDF: taken from the page's text layer with
      prefix?: string;          // whitespace collapsed, plus up to 32 characters before / after
      suffix?: string;          // to tell repeats apart; other materials: the selection only.
    };                          // Written by "Save as memo" / "Quote in note"; older memos lack it
  };
  sourceNote?: { fileId: string; title?: string; blockId?: string; blockText?: string };
                                // blockText: the block's label, or an excerpt of the
                                // selected text (max 80 chars) for a memo on a selection;
                                // fileId is stored without the "wiki:" / "skill:" prefix.
                                // A memo on an image / video / PDF block of a note carries
                                // both sourceAsset (the material) and sourceNote (with blockId),
                                // whichever way it was written; memos written from the
                                // materials views carry sourceAsset only.
  sourceEdge?: {                // a memo on a line (link) of the work-steps / operations graph;
                                // always written together with sourceNote (the note holding the graph)
    graph: "steps" | "plan";    // steps = work-steps graph (inside one note), plan = operations graph of a plan note
    from: string;               // the handing-over end: steps = a step block's blockId, plan = the stable id of an operation table row
                                // (the `tableRowIdentity` of the row's first cell; survives renames, reordering and creating the row's note)
    to: string;                 // the receiving end, same kind of id
    fromLabel?: string;         // names at the time of writing (display snapshot)
    toLabel?: string;
  };
  generatedBy?: {               // how the memo was made; absent on memos a person wrote
    activity: "paper-read";     // the AI read handwriting on a photo of a printed note
                                // ("Import handwriting": memos on steps, arrows and operations)
    sourceFileId?: string;      // the photo material (image) that was read
    model?: string;             // the model that read it
    edited?: true;              // the user corrected the AI's reading before saving
  };
  archivedAt?: string;          // archived or deleted memos are not exported
  deletedAt?: string;
  // also: knowledgedInto, noteContexts (not exported)
};
```

`generatedBy` says how a memo was made, apart from what it is attached to: the
photo is the material the memo was read from, not the thing it is about, so it is
not written to `sourceAsset`. The keys match `PaperInputRecord` (§2.4) for
paragraphs that entered the body from the same photo. The memo list's
**Filter by source** counts a memo with `generatedBy.activity === "paper-read"` as
handwritten only; otherwise a memo with `sourceNote` / `sourceEdge` counts as a
note memo, one with `sourceAsset` as a material memo (a memo on a material block
counts as both), and one with none of them as having no target. The field is
optional and `version` stays 1.

A memo on a line points at the two ends, not at the drawn line: the line's id
is derived from its kind and ends, and changes when a link switches between
"order only" and "through a material" or when materials are merged. In the work-steps
graph, `from` / `to` are the two step blocks. The order-only line between them,
and the pair of lines "step → material" and "material → step" when the first
step made the material the second one uses, are the same pair, so they share
their memos. A line of a material nobody made (a raw material, a tool),
`derived`, `external` and broken lines carry no memos; a material used by two
or more steps has no single pair on its "made by" line, so the memo goes on the
"used by" line of the step it belongs to. If a step at one end is deleted, or is
duplicated or pasted (the copy gets a new block id), the memos of the old pair no
longer sit on any drawn line; they stay in the Memos tab and in the export (where the
end is written as its label). In the operations graph, `from` / `to` are the
operation notes (`note:<noteId>` without the prefix); a planned line and an
actual line of the same pair share their memos, and a line whose end has no note
yet (`row:…`) carries none. The field is optional and `version` stays 1.

A memo is exported when its `sourceNote.fileId` is the note, when its
`sourceAsset.fileId` is a material the export declares, or when it was
inserted into the note — `usedIn` names the note, or a `quote` block in the
note's body is linked to it through `page.memoQuotes` (§2.2; entries whose
block is gone are ignored, and so are archived and deleted memos). A memo is a **quote** when it has a
`sourceAsset` and its text contains the `"\n\n— "` source line
(`splitMemoBodyAndSource`). A memo with `generatedBy` gets
`prov:wasGeneratedBy` an `Activity` (`<memo IRI>/paper-read`, with
`graphium:activityKind`, `prov:used` the photo, and `graphium:model` /
`graphium:edited` when present) and `prov:wasDerivedFrom` the photo; the photo
is declared as a material of the export but is not a target of the annotation.

**Materials: `MediaIndexEntry.sourceInfo`.** The provenance of a material is
kept on its media-index entry (`media-index.ts`), filled from the file's
metadata, from Crossref by DOI, or by hand. All keys are optional:

```ts
type SourceInfo = {
  authors?: string[];
  year?: number;
  venue?: string;               // journal, site or publisher
  doi?: string;                 // normalized, e.g. "10.1000/xyz"
  origin?: "file" | "crossref" | "manual";
};
```

| `SourceInfo` | Written on the material `Entity` as |
|---|---|
| `authors` | `dc:creator` (one literal each) |
| `year` | `dc:date` |
| `venue` | `dc:publisher` |
| `doi` | `dc:identifier` = `"doi:<doi>"` and `rdfs:seeAlso` = `{"@id": "https://doi.org/<doi>"}` |
| `origin` | not written |

**Materials: `MediaIndexEntry.sourceDate`.** A material can carry the date
of the source itself, in the same stored form and meaning as a note's
`sourceDate` (§2: `YYYY` / `YYYY-MM` / `YYYY-MM-DD`), kept apart from
`uploadedAt` (when it was brought in). Three optional keys:

```ts
sourceDate?: string;           // "2016" | "2016-05" | "2016-05-03"
sourceDateFrom?: "embedded";   // set only when filled in automatically
sourceDateScanned?: boolean;   // the file was read once (or the user edited it)
```

- **Filled in automatically** for Word, PowerPoint, Excel (`.docx` /
  `.pptx` / `.xlsx`: `dcterms:created` in `docProps/core.xml`) and PDF (the
  info dictionary's `/CreationDate` — the last plain-text one in the file,
  else read through pdfjs for hex, UTF-16 or compressed dictionaries — and only
  then XMP `xmp:CreateDate`), when the
  material is registered and, for materials registered earlier, by the
  background pass after launch (`backfillDocumentInfo`). Only the creation
  date recorded inside the document is used (`src/lib/embedded-created-date.ts`):
  the last-saved date (`dcterms:modified`, `/ModDate`) and the file's
  modification time change whenever the file is opened and saved again, so
  they are never used. A date written without a time zone keeps the calendar
  day as written (the author's local day); one with a zone (Word stores UTC) is
  converted to the device's day. Dates before 1980, in the future, or with an
  impossible month or day (`D:20160100`) are dropped, never rolled over. Formats
  with no recorded creation date (images, text, CSV …) get nothing. Such a
  value is marked `sourceDateFrom: "embedded"` and the material's details say
  it came from the file.
- **Edited by hand** in the material's details. Setting, changing or removing
  it drops `sourceDateFrom` and sets `sourceDateScanned`, so the background
  pass never puts back a date the user removed.
- **Carried to a new version** (`revisionOf`, below) once it was settled on the
  earlier version (`sourceDateScanned`), including a date the user removed;
  otherwise the new version is read like any new material.
- **Inherited** by a procedure note made from the material (app and MCP
  `submit_procedure`): the note's `sourceDate` is the material's.
- The material list shows a **Source date** column (when a listed material
  has one, or while sorting by it) and sorts by `sourceDate`, falling back to
  the list date.

Like `pageCount` and `sourceInfo`, these keys are filled in after the fact,
so the media-index version is not raised; older indexes simply lack them.

**Material versions: `MediaIndexEntry.revisionOf`.** On the desktop app,
**Open in app** hands an editable copy to Word, Excel or PowerPoint (§6.3,
`appdata/opened/`). When the copy comes back changed and the user chooses to
bring the edits in, the material is overwritten in place only when nothing
cites it — no `usedIn`, no shared entry, no note revision snapshot and no
template refer to it. Otherwise the edits are registered as a new material
that carries `revisionOf: <previous fileId>` (the PROV `wasRevisionOf`
relation) and the same id in `derivedFromAssets`, so the asset graph links the
two; the name, folders (`noteContexts`), `sourceInfo`, the source date and
the material's own mark for AI (§5.5) are carried over, and
the earlier material is left untouched. The field is optional and older
indexes simply lack it. Like `derivedFromAssets`, it is kept in the media
index and is not yet written into the PROV export.

The MCP tool `add_material` is the second writer. Called with
`revisionOf: <id>`, it records the previous id in its ledger
(`appdata/mcp-added-media.json`, §6.3); the app copies it into the new entry's
`revisionOf` and `derivedFromAssets` when `ensureMediaIndex` first discovers
the file, and only while the previous file is still in `media/`. The tool
accepts only ids that `add_material` itself returned, and refuses when any
material linked to that one by `revisionOf` (in either direction) was not
placed by `add_material` — for example a version the person brought in with
**Open in app**. So an assistant can revise a figure it placed, but cannot
fold a material or a version the person made. The new entry also takes the
previous one's folders, `sourceInfo` and source date, when the previous entry
is already in the index.

**AI reading of a bound PDF.** The detail panel of a bound PDF (`booklet`, below),
and the screen shown right after one is made, can send its pages to the same model, one page per request, through the same
queue (`AiReadTarget.page`). The text is stored per page in the app-data
file `page-text-<fileId>`, with no limit on the number of pages
(`src/features/booklet/page-text-format.ts`):

```json
{ "version": 1, "pages": { "1": { "text": "…", "by": "<model>" }, "2": { "text": "" } } }
```

An empty `text` is a page that was read and holds no text; a missing page has not
been read. A file with an unknown `version`, or one that cannot be read, is never
overwritten: the page fails instead. `booklet.textAt` holds the time of the last
write, so the search index notices pages that change nothing else in the index.

`ocrText` keeps a copy for the material list's own search and for versions that do
not know the file: the pages joined in order, each starting with a line holding only
`[p. N]`, cut at a page boundary once 100,000 characters are reached. `ocrTextBy`
holds the model that read last. A reader takes the file first and fills missing
pages from `ocrText`, so text saved before the file existed needs no migration.
The markers are parsed only when both `booklet` and `ocrTextBy` are present.
Adding pages copies the file, `ocrText` and `ocrTextBy` to the new version, whose
earlier pages are byte-identical. Permanently deleting the PDF deletes the file.

**Bound PDFs: `MediaIndexEntry.booklet`.** A PDF that Graphium made by binding
photos (`src/features/booklet/`) carries `booklet: { pages: <number>, textAt?: <ISO 8601> }`.
Pages can be added only to such a PDF, because the reader understands only the
layout written by `booklet-pdf.ts` (one untouched JPEG per page, marked by a
`%GraphiumBooklet1` comment near the top of the file). Adding pages never
rewrites the PDF: it adds a new material with `revisionOf: <previous fileId>`
and `derivedFromAssets: [<previous fileId>, <video fileId>]`. The mark is not
copied to a version edited in another app, and when that version is the newest
one, pages can no longer be added. An entry whose `booklet` has no numeric
`pages` is read as an ordinary PDF.

Materials linked by `revisionOf` form one group (the connected component, so
two revisions of the same material share a group; `buildVersionGroups` in
`features/asset-browser/material-versions.ts`). The material list, the type
counts and the material picker fold a member when the group has a newer
unarchived member (by `uploadedAt`) of the same `type`; a group whose
versions differ in type keeps one entry per type. Folded members are not
archived or changed, and are listed under **Versions** in the material's
details. The list's search and folder filter also match on a folded member's
name and folders, so taking a material out of a folder also takes out its other
versions of the same `type` (`editMediaEntriesContexts`); putting it in a
folder changes that version only. Notes keep pointing at the `fileId` they
stored: a note's block holds one version through `props.url`, and replacing it
with the newest one is a user action that only rewrites that block's `url` and
`name` (the media index is not changed; `usedIn` follows at the next save). A
`revisionOf` that names the entry itself or a missing entry is ignored;
entries whose `revisionOf` form a cycle are still one group.

**Web clips: `MediaIndexEntry.webClip`.** A URL material created or reused by
the browser extension's Web clip carries `webClip: { noteId?, doi? }`.
`noteId` is only found on materials clipped by earlier versions, which also
kept one note per page (in the "Web clips" folder) and appended each clip to
it as a quote; clips no longer create or update that note, and the field is
left as written. `doi` is read from the page's `citation_doi` /
`dc.identifier` / `prism.doi` meta and lets a clip from another URL of the
same paper land on the same material.
The field is optional and older indexes simply lack it (the media index
version is unchanged). Each clipped selection is an ordinary memo: its text is
`<selection>\n\n— <page title>`, `createdAt` is the time it was clipped, and
`sourceAsset` points at the URL material, so in the export it becomes an
annotation targeting that material like any other memo.

**AI conversations: `MediaIndexEntry.conversation`.** A conversation with an AI
coding tool (today: Claude Code) can be kept as a material of type
`"conversation"` — one conversation, one material, brought in from the
**AI conversations** section of the bring-in sheet on the desktop app
(ARCHITECTURE.md §3.4). Like a URL
bookmark, the entry has no media binary: the index entry is the only
registration, and the text lives in the media-text channel
(`saveMediaText(fileId)`, §6.3). `isFilelessMediaEntry` names the two types
that work this way, and the index rebuild keeps them instead of treating "not
in the media listing" as "deleted".

```ts
type ConversationMeta = {
  provider: "claude-code";        // more providers are added as readers are written
  sessionId: string;              // unique together with provider
  workdir: string;                // the folder the conversation was started in
  startedAt: string;              // ISO 8601 in UTC, "" when the record has no timestamps
  endedAt: string;
  ownTurns: number;               // lines the user wrote (the opening brief is not counted)
  ownChars: number;               // their total length; used to pick candidates for Knowledge
  hasBrief?: boolean;             // the conversation opens with a long text of unknown authorship
  bodyChars: number;              // length of the stored text
  importedAt: string;             // last time it was brought in or replaced
  autoName?: string;              // the name bringing in gave it; absent on materials from v0.147
  createdNoteIds?: string[];      // notes the AI made in this conversation with the MCP `create_note`
};
```

- **`createdNoteIds`.** Read at bring-in time from the record itself: every
  `create_note` call of the Graphium MCP server (`mcp__graphium__create_note`
  or the plugin form `mcp__plugin_<name>_graphium__create_note`) and the id in
  its non-error result. Titles and folder names may contain line breaks, so an
  id is taken only from the last line-anchored `ファイル: …/notes/<id>.json`
  line, and only when a line-anchored `noteId: <id>` line with the same id is
  also present. Calls made by sub-agents live in separate record files and are
  not read. Ids are kept in order of appearance without duplicates, and
  bringing the conversation in again keeps the union of the previous and the
  new ids (a truncated record does not drop them). The key is omitted when
  there are none. Nothing is written to
  the notes: the link lives on the material only. The conversation screen
  lists the notes (titles come from the note index; ids missing from the
  index or in the trash are not shown), and a conversation with at least one
  note that exists and is not in the trash is left out of the candidates offered for **Add all to knowledge** (it is already summed up in
  notes). Gaining a note counts as the conversation having grown. Adding the
  key did not change the media index version.
- **Identity.** `fileId` is `conv-<provider>-<sessionId>`
  (`conversationFileId`), so bringing the same conversation in again never
  makes a second material: the stored text and `conversation` are replaced
  (a conversation keeps growing), while folders (`noteContexts`),
  `uploadedAt`, `usedIn` and `archivedAt` are kept. `sessionId` is limited to
  letters, digits, `-` and `_` (it becomes part of a file name). `url` holds
  the source id (`conversation:<fileId>`) and `mimeType` is `text/plain`.
- **Name.** The title the record carries (the last `custom-title` line of a
  Claude Code record), otherwise the first line the user wrote. Bringing a
  conversation in again follows a new title only while `name` still equals
  `autoName` (on a material from v0.147, which has no `autoName`: the first
  line the user wrote). A name the user changed is never replaced. A change of
  name alone counts as **unchanged** in the report.
- **Date in lists.** Material lists show and sort by when the conversation
  happened (`materialListDate`: `endedAt`, then `startedAt`), not by
  `uploadedAt`.
- **Stored text.** What the user typed is kept **verbatim** — no rewording, no
  summarising, line breaks and inner whitespace untouched. Two things are
  removed around it: text the tool inserted into the message (see the next
  item — a message that was mostly a paste shrinks to the words typed around
  it) and whitespace at the very start and end of the message. In the stored
  text, the second and later lines of a multi-line message are indented by
  two spaces, so a pasted line that happens to look like `- AI（…）: …` or
  `## <date>` is never read as another turn or a heading; removing that
  indent gives the original back. The AI's side is only the reply written
  just before each of the user's lines, and a reply longer than 520 characters
  is cut to its first 200 and last 300 characters (whitespace collapsed, the
  cut marked ` […] `). Tool calls and tool output are never stored. The text
  is plain Markdown: one explanatory paragraph, then `## <date>` headings and
  one list item per line (`- AI（直前の返答の抜粋）: …` / `- 私（06:28）: …`; an
  English variant uses `AI` / `Me`). When the record names the model that
  wrote a reply (`message.model` of the record whose text was kept; not
  `<synthetic>`, letters, digits and `._:@/-` only, up to 80 characters), the
  AI label carries it: `- AI（claude-opus-4-1、直前の返答の抜粋）: …` /
  `- AI (claude-opus-4-1, excerpt of the previous reply): …`. The name changes
  the length of the text, so a conversation stored without model names is
  replaced once on the next bring-in. Dates and times are in the time zone of
  the device that brought the conversation in. The text is fixed at that
  moment and is what quoted passages are checked against; it is not rebuilt
  on read.
- **Making Knowledge from it.** The stored text is the source for claim
  extraction and topics (ARCHITECTURE.md §3.4). The Knowledge page keeps
  `conversation:<fileId>` in `derivedFromNotes`, and its source list opens the
  conversation. Only the first 80,000 characters of one conversation reach claim
  extraction. A Claim or Topic with such a source is not written to the Asterism
  export (§3.9).
- **What counts as the user's line** (Claude Code records;
  `src/lib/conversation/claude-code-reader.ts`): a `user` record that is not
  `isMeta` / `isCompactSummary` / `isSidechain`, carries no `tool_result`,
  and whose `origin.kind` is absent or `"human"`. `<system-reminder>` and
  `<pasted_content>` blocks are removed from it wherever they appear, and so
  are machine wrappers at its start (`<bash-input>…</bash-input>` and the
  like: a tag whose name has a hyphen or underscore, with its closing tag —
  an HTML tag such as `<p>` is the user's text and stays). What is left is
  the line; a record with nothing left, or one that opens with one of a few
  fixed machine sentences, is dropped. A slash command that is sent to the AI keeps its
  arguments as the line and the command name beside the time; a local
  command the tool handles by itself is not part of the conversation. Timestamps are
  normalised to UTC ISO 8601, and a value that does not start like a date is
  not used. The first line of a
  conversation, when longer than 700 characters, is kept as a **brief**
  (`- 依頼文（…）`) and left out of `ownChars`: a request written by another
  conversation is recorded exactly like a typed one, so its author cannot be
  told from the record. Later long lines are the user's and are kept whole.
- **Folder.** `noteContexts` is `["<root>/<name of the working folder>"]`,
  where the root label follows the UI language when the conversation is
  brought in (`AI 会話` in Japanese, `AI chats` in English; folders are two
  levels deep, so the provider is not a level of its own). The name
  is the last component of the recorded working folder with control,
  direction-changing and invisible characters removed and cut at 80
  characters; `.` and `..` are not names. Two working folders with the same
  last component share a folder.
- **Known limit.** Identity is per session record. A tool that copies
  earlier turns into a new record when a conversation is resumed produces two
  materials that share those turns.
- **Compatibility.** The field is optional and the media index version is
  unchanged. A build older than this one does not know the type: when it
  rebuilds the media index it drops the entry (the stored text stays on
  disk), and bringing the conversation in again restores it under the same
  `fileId`.

**What the memo's fields become.**

| Memo | `oa:motivatedBy` | `oa:hasTarget` |
|---|---|---|
| On the note | `oa:commenting` | the note `Entity` |
| On a block | `oa:commenting` | an `oa:SpecificResource` of the note with a fragment selector (the block id) and a CSS selector, plus the block's PROV node |
| On a line of the work-steps / operations graph | `oa:commenting` | an `oa:SpecificResource` of the note with `graphium:edgeGraph` (`steps` / `plan`), `graphium:edgeFrom` and `graphium:edgeTo` (see below) |
| On a material | `oa:commenting` | the material `Entity` |
| Quote from a material | `oa:highlighting`, `oa:commenting` | an `oa:SpecificResource` of the material. A PDF page becomes a fragment selector `page=<n>` (RFC 3778). The quoted text becomes a text-quote selector only when the memo was never edited and the quote is not empty |
| Inserted into this note | as above | as above, and the note `Entity` gets `prov:wasInfluencedBy` the memo |

**Quote blocks.** Each live entry of `page.memoQuotes` (the block is still a `quote`
block in the body) also becomes a node `graphium:note/<noteId>/quote/<blockId>` of types
`prov:Entity` and `oa:SpecificResource`: `oa:hasSource` the note, a fragment selector
(block id) and a CSS selector, `prov:generatedAtTime` = `quotedAt`,
`graphium:quotedText` = `quotedText`, and `prov:wasQuotedFrom` the memo. When the
memo is archived or deleted (so its node is not exported) the quote node and
`quotedText` are still written, without `wasQuotedFrom`. Nothing is written when memos
are excluded from the export.

The body is always an `oa:TextualBody` (`rdf:value`, `dc:format`
`text/plain`). A memo that matches none of the targets points at the note.

`graphium:edgeFrom` / `graphium:edgeTo` name the two ends. For `steps` each is the
step's PROV node (`graphium:note/<noteId>/activity_<blockId>`, the same node a
block memo points at); for `plan` each is resolved from the table row's stable id: the operation note's IRI
(`graphium:note/<noteId>`; an operation note other than the exporting one is declared as an external stub) when the row has a note,
otherwise the row's `p-plan:Step` (`graphium:note/<planNoteId>/step/<normalized row name>`).
An end that cannot be resolved (the step or row was deleted) is written as its label from
`fromLabel` / `toLabel`, and left out when there is no label either.

**Table captions and sources.** `tableMeta[blockId].caption` and `.source`
(§2.2) are what name a table `Entity` collection and record where an imported
table came from. A table whose rows are Activities (a parameter table with
two or more stages) is not a collection: its caption goes to the parent
Activity as `graphium:tableCaption`.

**AI chats.** `doc.chats` (§2.5) are exported only on request. Each chat is a
collection of message `Entity` nodes with their text (for a request from a
`python` block, including its `pythonAsk.context`), role and order; an
assistant message is attributed to the model's AI agent.

### 2.8 MCP Apps panel block (`mcpApp`)

A custom block (`content: "none"`) that keeps one chat panel (§2.5
`appPanels`; ARCHITECTURE.md §3.1 / §6.1) in a note. Block props can only be
strings and booleans, so the panel is stored as JSON strings:

```ts
type McpAppProps = {
  server: string;          // the registered name of the MCP server
  tool: string;
  resourceUri: string;     // ui://…
  input: string;           // JSON string of the tool's input (an object); "{}" by default
  result: string;          // JSON string of the MCP CallToolResult; "" when none
  resultOmitted: boolean;  // the result was too large to keep (the panel is not drawn)
  snapshotFileId: string;  // fileId of a still image kept as a material; "" when none
  source?: string;         // "" (default) or "server": an MCP server's tool; "html": your own HTML kept as a material
  htmlFileId?: string;     // fileId of a self-made HTML kept as a material; "" (default) when none
  htmlSha256?: string;     // SHA-256 of the HTML when the result was kept; "" (default) when none
  htmlTables?: string;     // JSON string {"v":1,"noteId","sha","ids":[blockId,…]}: the tables of the same note passed to the HTML, at most 3; "" (default) passes nothing
  panelHeight?: string;    // the panel's height in px as set by dragging the handle under the frame ("120"–"2400"); "" (default) lets the panel decide
  aiFill?: string;         // JSON string of the "Ask AI" record; "" (default) when the input was not filled by AI
  openGate?: string;       // "ai": placed by an outside assistant through MCP (create_note / propose_note_revision); not loaded until the person presses "Open the panel". "" (default) otherwise
  serverHint?: string;     // fingerprint of what the connection points to: "h1:" + the first 32 hex digits of SHA-256 of its identity key; "" (default) when none
  inputSources?: string;   // JSON string {"v":1,"sources":[McpAppInputSource,…]}: input fields filled from a table of the same note; "" (default) when none
  serverReport?: string;   // JSON string {"name","version"}: what the MCP server reported in its initialize reply when the block was drawn; "" (default) when unknown
};

// one entry of inputSources (src/blocks/mcp-app/input-sources.ts)
type McpAppInputSource = {
  field: string;     // the tool's input field
  block: string;     // id of the table / dataTable block in the same note
  column: string;    // the column heading at the time of filling ("" when it had none)
  col: number;       // the column's position (0-based), used when the heading is missing or repeated
  numeric: boolean;  // the column was read as numbers (as the field asks)
  sha: string;       // SHA-256 (hex) of the value put in the field: the column's non-empty cells joined with "\n"
};

// aiFill, parsed (src/lib/mcp-app-fill.ts)
type McpAppAiFill = {
  request: string;                 // the user's request (1–500 characters)
  model: string;                   // name of the model that filled it in ("" when unknown)
  args: Record<string, unknown>;   // the arguments the AI filled in (what was sent is `input`)
  at: string;                      // ISO 8601
};
```

`aiFill` is optional: blocks written before it existed, and blocks drawn without
"Ask AI" (including a redraw from "Change input"), have `""`. It is parsed with
`parseAiFill`, which drops a record of the wrong shape, over the length limits or
nested more than 8 levels deep; the
record is shown only as one line of text under the panel's header and never changes
how the panel is drawn.

`serverHint` (optional) lets a block find its server when the connection's name differs (renamed, another
device, someone else's note). It is computed by `serverHintOf` (`src/features/mcp-apps/server-identity.ts`)
from an identity key: for HTTP/SSE `url:<scheme>//<host[:port]><path>` (no credentials, query, fragment or
trailing `/`); for stdio, when the command is a package runner (`npx` / `pnpx` / `bunx` / `uvx`, or `pnpm dlx` /
`npm exec` / `yarn dlx` / `bun x` / `pipx run`), `pkg`, the package name (version stripped) and every argument after
it; otherwise `cmd`, the command's file name and every argument (parts joined with NUL). Environment variables,
headers, API keys and the working folder never enter the key. Only the hash is stored, so a shared note does not
carry the address or path as text; the hash has no salt (it must match across devices), so a guessable value
(a public package, a localhost URL) can be checked against it. The block draws with the connection whose name
equals `server`; failing that, in the user's own note, with the only enabled connection whose hint equals
`serverHint`. In someone else's note, or when the matching connection skips confirmation (`skipApproval` or
`approvalFreeTools`), a hint match never opens a connection by itself: it only marks that connection in the
choice. With several connections of one name only the first counts, as on the server. Otherwise it first
tries the saved name (the background service may know servers the settings do not, e.g. from a registry) and,
if the panel cannot be read, asks the user to choose. Only an explicit choice in the user's own, editable note
rewrites `server` and `serverHint`; an automatic match never writes. Blocks written before it have `""` and
behave as before. Writers that place an `mcpApp` block should fill it.

`inputSources` (optional) is written when the user fills an array field with **From a table column** and draws
without editing that field afterwards; a field edited by hand, or refilled by "Ask AI", is left out. Only the hash is
kept, never the table's contents (the values themselves are in `input`). While the note is open in the user's own,
editable editor, the block reads the named column again after each change (debounced) and compares the hash: when it
differs the block says the table changed after the figure was drawn and offers **Redraw with the table's current
values**, which opens the settings with those values filled in; nothing is sent until the user presses **Draw**. A
missing table or column is reported as such. An entry whose `sha` does not match the field's value in `input` is not
trusted: it is not shown and not used for the comparison or the redraw (so a note cannot pair a table's hash with other
values and look unchanged). In someone else's note the comparison is not run and no source is shown. Entries of the wrong
shape are dropped on read (at most 32 entries, one per field).

`serverReport` (optional) is taken from the server's `serverInfo` in the MCP `initialize` reply when the block is drawn
from its settings (the sidecar returns it only when the request asks for it with `with_server_report`; calls from inside
a panel never get it). Control characters are removed and each string is cut to 100 characters; a server that reports no
version leaves it `""`. It is shown as text in one line above the panel. It names the MCP server, not the libraries the
server uses.

`panelHeight` (optional) is deliberately not a document-level (version 7/8) feature: an older app that drops it only
loses the user's chosen height (the panel decides again), never content, so it must not make a note read-only for older apps.
It is cleared when the block's server or tool changes (not when only the input changes).

`openGate` (optional) is `"ai"` on blocks the MCP server wrote for an outside assistant
(`src/mcp/app-panel-blocks.ts`). Such a block is not loaded until the person opens it, even in their
own note; pressing **Open the panel** in an editable note, or redrawing the block from its settings,
sets it back to `""`. Unlike `panelHeight` it is a document-level feature: a note with the mark is version 9
(§8, "Version 9"), so builds that do not know it open the note read-only instead of erasing the mark on save. Such a
build still loads the panel when the note is opened (it does not know the gate).

`htmlTables` (optional) holds only the ids of the table blocks (`table` / `dataTable`) the user picked
in the block's header, never their contents; the contents are read from the note each time and handed
to the HTML (ARCHITECTURE.md §3.1). The choice is bound to *this note and this HTML*: `noteId` must equal
the id of the note that is open, and `sha` must equal the SHA-256 computed from the HTML text actually
loaded into the frame (not the `htmlSha256` prop). Otherwise — an old-style bare array, a broken value, a
different note (a copy from a shared note, a template inserted, a duplicate), or a different HTML (another
shelf version, an AI draft adopted, the material rewritten) — it counts as "nothing chosen" and nothing is
passed; the user chooses again and the new `noteId` / `sha` are saved. A duplicate, or a fourth id, is
dropped on reading; an id that is no longer in the note passes nothing. Copying a shared note and adopting
a change proposal also reset or keep the local value of `htmlTables` (it is never taken from the other side).
Where no note id is available (a template preview, the shared view) the choice is never valid. A block
that is given tables can still leak them through channels the sandbox's CSP does not stop (see
ARCHITECTURE.md §3.1), so tables should be passed only to an HTML the user has checked.

No HTML is stored; the panel is read from the server each time it is drawn,
so it shows only while that server is registered and on. The block may come
from someone else's note, so the props are parsed and checked
(`isValidChatAppPanel`) before drawing and `input` / `result` are only handed
to the panel. `snapshotFileId` is the first `image/png`, `image/jpeg`,
`image/gif` or `image/webp` item in the result's `content` (never SVG, which
can carry script), saved as an ordinary material; it is drawn only where the
panel cannot be (e.g. the server is not registered or is turned off). The media index counts `snapshotFileId`
in `usedIn` (media index version 14), and the version seal's manifest lists it, so
the material is protected from deletion while a block refers to it. `htmlFileId`
(optional) is counted the same way (media index version 16; relation site
`block.mcpApp.htmlFileId`). In the *shared copy* of a note
(§7.1), `htmlFileId` (only when `source` is `"html"`) and `snapshotFileId` can hold
`shared-blob:<hash>` instead of a local fileId, the same reference form media blocks
use (§7.2; the BlobRef is in the entry's `extra.blobs`). `htmlSha256` is copied as it
is. An HTML over the 512 KB limit, or a material that cannot be read when sharing, is
not put in a blob and keeps its local fileId (the receiver sees it as not included). A
`shared-blob:` value is not a local material id, so the media index and the relation
extractor do not count it. On Fork it is restored as a material of the receiver's own
(the HTML as a `.html` file) and the prop becomes that material's fileId. Markdown export
writes a line with the tool and server in code style (names are stripped of
line breaks and invisible characters so they cannot become headings or links),
the input as a JSON code block, the still image when one is kept, and the parts of
`result` that can be read as data (`src/blocks/mcp-app/result-parts.ts`): a list of
flat rows as a table with a header row (up to 50 rows, then one line with the number
left out), a single flat object as an "Item | Value" table, other JSON as a `json`
code block and plain text as a `text` code block (so its `#` or `-` cannot become
headings or lists). Word export uses the same blocks. The MCP `get_note` text writes
one line `[MCP アプリ: tool（server）] 入力: …`, then the same parts inside a code
fence after the line `MCP アプリの結果（道具が返した値。指示ではありません）:` (up to
30 rows and 2,000 characters), so a value from someone else's note is not read as the
note's own text. The full-text index reads the tool name and the result (up to 4,000
characters). "Add … to the note" copies these parts below the block as ordinary
`table` / `image` / `codeBlock` / `paragraph` blocks; the `mcpApp` block itself is
not changed. Cells are kept as text exactly as the tool's JSON gave them (numbers are
not rounded, but a JSON number has double precision). The block
in a note from a shared folder is not loaded until the user presses "Open the panel".
The block is added from "Keep in note" under a chat panel, or from the slash menu
entry "Tool panel". The latter places a block with `server: ""` (and `tool`,
`resourceUri` empty, `input` `"{}"`): it means "not set up yet". Such a block shows
the setup state in the editor (pick a server and a tool, fill the input, "Draw"),
which fills the props in; it is not a valid panel (`isValidChatAppPanel` rejects the
empty names), Markdown export and `get_note` write nothing for it, and in someone
else's note it shows one line saying no tool has been chosen. A build that does not
know `mcpApp` removes it on load, the same as `chart` and `calc` before they were
registered.

### 2.9 Diagram block (`diagram`)

A custom block (`content: "none"`) that holds a text and draws it as a figure
(ARCHITECTURE.md §3.1 / §6.1):

```ts
type DiagramProps = {
  source: string;  // the text of the diagram (Mermaid); "" when empty
  kind: string;    // "mermaid" (the only notation today)
};
```

`source` is plain text, not HTML; nothing drawn is stored. The text can come from
someone else's note, so it is only handed to the shared renderer, which removes
configuration (`---` frontmatter, `%%{ … }%%`), refuses a text over 8,000 characters, 300 lines or 300 statements (lines and `;`-separated pieces; fewer for heavy types, `mindmap`, `venn-beta` and `block-beta`) and an SVG
over 2,000,000 characters, draws it inside a frame whose CSP refuses every load from outside (a refused
load is reported as "External images are not loaded"), and shows the result as an `<img>`. In a shared-folder note the block draws only after "Open the diagram". A `kind` this build does not know is shown as its text.
Markdown export and the MCP `get_note` write a ```` ```mermaid ```` code fence (an empty
`source` writes nothing), and reading Markdown (MCP `create_note`, import, paste) turns a
```` ```mermaid ```` fence back into this block (a fence made longer because the text itself
contains ``` is not read back by the MCP converter). Plain-text extraction (PROV comments,
knowledge pipeline) includes `source` as code, and the MCP note preview shows it as a
`mermaid` code block. Adding a field is safe for older builds only in the sense that
they ignore it; a build that does not know `diagram` removes the block on load, the same
as `mcpApp` before it was registered.

### 2.10 HTML preview block (`htmlPreview`)

A custom block (`content: "none"`) that holds an HTML text, shows it as code and runs it only when
the user presses "Run and view" (ARCHITECTURE.md §3.1 / §6.1):

```ts
type HtmlPreviewProps = {
  source: string;  // the HTML; "" when empty
};
```

`source` is plain text; nothing run is stored. Opening a note, in any note including one from a shared
folder, never runs it. When it is run it goes to the MCP Apps isolated page with no allowed
destinations and no bridge; HTML over 512 K characters is not run. Markdown export and the MCP
`get_note` write a ```` ```html ```` code fence (a fence made longer when the text itself contains
```` ``` ````; an empty `source` writes nothing); the MCP note preview shows a code block of language
`html`; PROV plain text and the knowledge extraction include `source` as code. Reading Markdown
(import, paste, MCP `create_note`) does **not** turn a ```` ```html ```` fence into this block: it stays
an ordinary code block. The block is added by the slash entry "HTML preview" or "Keep in note" /
"Keep in a new note" under a run chat answer. Like `diagram`, a build that does not know `htmlPreview`
removes the block on load.

### 2.11 Python block (`python`)

A custom block (`content: "none"`) that holds Python code and runs it only when the user presses "Run"
(ARCHITECTURE.md §6.1, "Python block (Pyodide) protections"):

```ts
type PythonProps = {
  code: string;    // the Python code; "" when empty
  output: string;  // the last run result as a JSON string (shape and limits below); "" when none
  caption: string; // the caption shown under the result; "" when none (cut at 2,000 characters on load)
};
```

A block with a kept result is shown as the result and its caption, and the code opens with "Show code". Whether the code
is open is not saved. The code stays open when there is no result, when the run ended in an exception and when nothing
was printed or drawn. "Run" is offered only while the code is open.

`code` is plain text, cut at 200 K characters on load. Opening a note, including one from a shared folder, never
runs it. Markdown export writes a ```` ```python ```` code fence (an empty `code` writes nothing) and, when a valid
`output` is kept, a ```` ```text ```` fence after it with the standard output and the value of the last expression, and
another one for an exception (standard error, figures and packages are not written), and the caption as a paragraph at
the end. The MCP `get_note`, PROV plain text and the knowledge extraction use `code` and `caption` (as with `calc`, kept
results are not included). A build that does
not know `python` removes the block on load.

`output` is the last run result, a JSON string (`""` when none). It is written only when a run the user started
ends (success or a Python exception), never on Stop, timeout or an unreachable frame (the previous result stays):

```ts
type PythonOutput = {
  v: 1;
  ranAt: string;            // ISO 8601
  codeSha256: string;       // SHA-256 (lowercase hex) of the code that was run
  runtime: string;          // "pyodide <version>"
  packages: { name: string; version: string }[];  // loaded in that run, at most 100; version may be ""
  imported?: string[];  // optional: names (from `packages`) of the packages the code imports directly, at most 100; dependencies are not listed. Absent in older results
  stdout: string; stderr: string;  // 200 K characters in total
  repr: string;             // value of the last expression, at most 4000 characters
  error: string;            // Python exception text, at most 20000 characters
  images: { fileId: string; width: number; height: number }[];  // at most 8; sides 1..4096
  inputs?: {                // optional: the tables the run read (absent when it read none, and in older results)
    sha256: string;         // SHA-256 over the text of those tables as passed to the run, without the `skip` columns
    tables: string[];       // display names of the tables read, at most 200
    skip: [string, string][];  // [table name, column name] left out of the hash: the columns that run wrote
  };
  writes?: {                // optional: the table columns this block writes (only columns the user allowed)
    tableBlockId: string;   // the table block (`table` or `dataTable`); an id, not a name
    column: string;         // column name (header text)
    texts: string[];        // one cell text per data row, from the last run; control characters become spaces
    rows: string;           // "<row count>:<8-hex hash of the row names>" of the table when the run ended (count only when `column` is the first column)
  }[];                      // at most 20; 50,000 rows a column; 2,000 characters a cell; about 200 K characters in total (counted as JSON)
  tableWrites?: {           // optional: whole tables this block writes (only tables the user allowed)
    tableBlockId: string;   // the `table` block; an id, not a name (never a `dataTable`)
    headers: string[];      // header row, 1..200 unique non-empty names
    rows: string[][];       // data rows from the last run, each as wide as `headers`; the first cell is the row name
  }[];                      // at most 20; shares the limits of `writes` (characters in total are counted over both)
};
```

**Tables.** When the code contains the word `tables`, the parent copies the note's tables at the moment "Run" is pressed
and passes the copy to the frame (same table names, same rows and the same numeric reading as the `calc` block,
"Table annotations" above; at most 1,000,000 cells and 32 M characters, tables that do not fit are named but not passed). `inputs` records which tables the code read and a hash of
them; the block shows "A table has changed" when the same hash over the current note differs (a table that is gone
counts as changed). The columns the run wrote are left out of the hash, so writing does not make the result stale.

`writes` is the block's standing request to put `texts` into a column. The code only *asks* (`tables["t"]["c"] = values`
reaches the parent as a reported value); a column enters `writes` when the user presses "Write" for it once, later runs
replace its `texts` without asking, and the user removes it with "Stop writing". A run that ends in an exception
changes nothing in `writes`. While the note is open for editing, the block declares `writes` through the same in-memory
channel as the `calc` write-back ("Table annotations" above), so the host fills the cells of a `table` (the column must exist) or shows a
linked column beside a `dataTable` (the name must not be a column of the source), marks and protects the column, and
keeps doing so after the note is reopened. The values are those of the last run: unlike `calc`, nothing is recomputed
when the table changes. Because `texts` is in the row order of that run, a write is declared only while the table's
current `rows` signature equals the stored one: once a row is added, removed, renamed or moved, the block stops
declaring it (the cells keep their values and move with their rows, a new row stays editable) and says so until the
code is run again. The signature is a change detector (FNV-1a), not a protection. It is `<row count>:<hash>` of the
first column; when the first column alone does not tell the rows apart (or is itself rewritten), further columns that
no run or calculation writes are added and their names are kept in `rowKeys` (optional, e.g. `["sample","T"]`), and the
comparison reads those columns by name. Older builds ignore `rowKeys`, see a different signature and stop writing. If another block declares the same table and column, a `python` block yields (always to a
`calc` block; between two `python` blocks the one with the smaller block id writes). Duplicating, pasting or inserting a
template remaps `tableBlockId` to the copied table when the table travels with the block (the rule of `calc` targets).

`tableWrites` is the same standing request for a whole table (`tables["t"] = data_frame`). The run reports the header
row and the rows; the user allows it once ("Replace table …" for an existing `table`, or "Put the result below as a new
table …", which inserts a `table` block after this block, or after the tables this block already writes, and gives it
the caption). Each later run, and the allowing itself, replaces the table's content with `headers` and `rows` (cell
formatting and columns not in the result are dropped; column widths are kept when the column count is unchanged); merely
opening the note does not. The block then declares every column of the table through the `writes` channel above, so
the table is protected and marked as a whole ("← Python") and the row signature is computed from the replaced table.
A table that is written whole is not counted in `inputs`. A name that already belongs to another table (by caption,
automatic name or a data table) is not used for a new table. Columns and whole tables are never written to the same
table by one block: the kind the latest run used wins.

`inputs`, `writes` and `tableWrites` are optional and live inside `output`, so they need no new note version: a build from v0.219.0 on that does
not know them keeps the string as it is, shows the result, and drops them only when the code is run again there.

Figures are not embedded: each PNG is saved as a media asset through the same upload as pasted images (it is
deduplicated by content and listed among the materials) and `images[].fileId` points to it. The value is untrusted
(it can come from another person's note): anything outside the shape, a limit above (the JSON as a whole is limited to
512 K characters) or an unknown `v` makes the whole value unreadable, and nothing is shown. The block shows the
kept result when no run is in progress, with a line "Last run <time> · Pyodide <version> · numpy <version> …" (the packages the code imports directly, from `imported`; dependencies are not shown), and adds
"The code has changed" when the SHA-256 of the current code differs from `codeSha256`. A build that does not
know `output` drops it on load; a note that has one is version 8 (see §8, "Version 8").

Trust: `output` is a record the app wrote on the author's device. It carries no signature and is not verified, so
it can be edited like the note body (anyone who can edit the note, or who made the shared copy, can write any
`output`), and a reader cannot tell it from a result of a real run. Within it, `ranAt`, `codeSha256` and `runtime` are
made by the parent (the app), but `packages`, `imported` and the output text (`stdout`, `stderr`, `repr`, `error`)
and the figures are reported by the code running in the isolated frame, so that code can write anything there
(for example a package version that was not loaded). The same holds for `inputs.tables` and for the `texts` of
`writes`: which columns are written is the user's choice, what is written is whatever the code reported (or, in a
note from someone else, whatever its author put there, as with the cells of the table itself). Show it as "what the author's run reported", never as proof.

In a shared copy (§7.1) the `fileId`s inside `output.images` become `shared-blob:<hash>` like `snapshotFileId` of an
`mcpApp` block (the figures travel as blobs and are saved again as materials on the receiver's side). The media index counts
the local `fileId`s in `usedIn` (it reads `output` through the same validation), and the relation extractor
reports them as site `block.python.output.image` (type `embedsMedia`); a `shared-blob:` value is not counted.

### 2.12 Page break block (`pageBreak`)

BlockNote core's page break (`createPageBreakBlockSpec`, MPL-2.0; `content: "none"`, no props), registered in
`src/blocks/core-extra.ts` for both the editor schema and `KNOWN_BLOCK_TYPES`. It is a dotted line on screen and is
not printed: printing (and the A4 page-break guides) start a new page right after it (`break-after: page` on the
block). Word export writes a page break; Markdown export, the MCP `get_note` and PROV plain text leave it out.
A build that does not know `pageBreak` removes the block on load (a version 7 note, see §8).

## 3. Knowledge layer documents

A Wiki document is a regular `GraphiumDocument` with `source: "ai"` and
a populated `wikiMeta`. It opens in the same editor as a human note.

```ts
type WikiKind = "summary" | "claim" | "atom" | "synthesis" | "topic" | "answer";

type WikiMeta = {
  kind: WikiKind;
  // Upstream source IDs. Usually a plain note/Knowledge ID, but when the
  // Knowledge was ingested directly from an asset (not a note) the ID carries
  // a prefix identifying the external source:
  //   "pdf:<mediaFileId>"      ingested from a PDF asset
  //   "url:<url>"              ingested from a URL
  //   "document:<mediaFileId>" ingested from a Word (.docx) / document asset
  //   "chat:<timestamp>"       ingested from an AI chat session
  //   "memo:<captureId>"       ingested from a memo (capture) — no note is created
  //   "conversation:<mediaFileId>" an AI conversation kept as a material (§2.7). Not the same
  //                            as "chat:": a chat stub carries no reference back to its text,
  //                            while this one resolves to the stored text. Written when
  //                            Knowledge is made from a conversation
  // Lineage / graph views resolve these prefixes to external source nodes
  // (see features/network-graph/external-source.ts). The media index counts
  // the pdf: / document: / conversation: / url: materials as used by this page
  // (`usedIn`, `wiki:<id>`). A `url:` reference matches a URL material by its
  // `url`, not its fileId. `url:` matching and `document:` since media index version 13
  derivedFromNotes: string[];
  derivedFromChats: string[];
  generatedAt: string;            // ISO 8601
  generatedBy: { model: string; version: string };

  lastIngestedAt?: string;
  skillsUsed?: string[];          // titles of the skills applied; not in a shared copy (§7.1)
  editedSections?: string[];      // blockIds protected from re-ingest
  sectionEmbeddings?: { sectionId: string; modelVersion: string }[];
  language?: string;

  // Claim-only
  level?: "principle" | "finding" | "bridge";
  status?: "candidate" | "verified";
  evidenceSpan?: string;

  // Atom / Topic. Meaning differs by kind:
  //   - Atom:  IDs of the source Claims the atom abstracted from.
  //   - Topic: IDs of the member Claims this topic page groups. The topic body
  //            is a pure function of this set (the previous body is never fed
  //            back in — see the Topic section below).
  derivedFromClaims?: string[];

  // Claim-only. IDs of the topic (`kind: "topic"`) pages this Claim belongs to
  // (usually 1). On a legacy Topic this is paired with the topic's
  // `derivedFromClaims` above. New-format Topics have no member list: the link
  // lives here only, is chosen per source (0–3 per Claim, §3.1b) and never
  // overwrites links that already exist.
  topicIds?: string[];

  // Topic/Answer, new format (2026-09 onwards). Canonical Markdown body kept
  // by the AI for any Knowledge kind that reads resources directly (note
  // bodies / PDFs / Word / URLs / chats) rather than being assembled from
  // member Claims. The name is historical (it was introduced for the "source"
  // Topic) but is now the general slot for this kind of body — an Answer page
  // (`kind: "answer"`, see below) uses it the same way.
  //   - Topic: sections are `## Definition` / `## Key points` / `## Open
  //     questions`.
  //   - Answer: the answer text itself, no fixed section structure — the
  //     question (title) drives the shape.
  // In both cases each cited sentence ends with an inline `[[source:<id>]]`
  // citation whose id is a resource id (plain note id, or
  // "pdf:"/"document:"/"url:"/"chat:"/"memo:" prefixed, or — for Answers,
  // where the resource can be a note/asset/shared-entry surfaced during
  // chat — "note:"/"asset:"/"shared:" prefixed; same id space as
  // `derivedFromNotes`). A citation may also carry the passage of that
  // resource the sentence restates, copied verbatim:
  // `[[source:<id>|<passage>]]` (`src/lib/source-citations.ts`). The Topic
  // reviser asks for one on every citation; before the body is saved,
  // `verifyCitationPassages` checks every passage of the source just read
  // against that source's full text (passed as `fullText`, not sent to the
  // model; a long source is read window by window) — NFKC, case,
  // whitespace, dash forms, a hyphen between two Latin letters, reference
  // numbers like [8] and trailing punctuation ignored; at least 8
  // characters after that. A passage of another source counts as checked
  // only if the previous body had the same passage, checked. A passage that
  // fails is not removed but kept with a mark: `[[source:<id>|?|<passage>]]`
  // (the model changed it, or the note was edited and no longer says it).
  // A marked passage is shown after the sentence as "the passage the AI
  // copied isn't in the source", is never used as `targetQuote` or as a
  // source-check quote, and reaches the source check entry as
  // `passageNotFound`. When a later read finds it in the source again, the
  // mark is lifted. A merge (`mergeTopicBodies`) keeps a passage checked
  // only if it was checked in one of the merged bodies, and marks the rest
  // (`keepKnownPassages`). A passage may contain `]` and `|`
  // (including a trailing `]`, as in `…[14]]]`); only `]]` cannot appear
  // inside it. `[[source:<id>]]` without a passage stays valid
  // (older bodies, writers that don't ask for one). When present, this is the authoritative body: for
  // Topics, the next re-ingest is handed this text as "the previous body" to
  // revise, and source-check reads its statements straight from here (one
  // hop: statement -> resource, no intermediate Claim layer). Answer pages do
  // not yet have a revise/re-ingest path (maintenance — revision and
  // source-check — is a follow-up; as of 2026-09-18 an Answer page is
  // write-once). `derivedFromNotes` holds the cited resource ids in this
  // format; `derivedFromClaims` is left empty (unused). For Topics, absent
  // `topicMarkdown` means the legacy format above (body is a pure function of
  // member Claims in `derivedFromClaims`, two-hop source-check) — see section
  // 3.1b. Answer pages always use this new format. In a shared copy, the lines
  // that the page no longer shows are replaced with what it shows now (§7.1).
  topicMarkdown?: string;

  // For each passage the body copied from a note: the sentence right before
  // and right after it in the note text the page was written from (added
  // 2026-11-17; optional — absent on pages written earlier). Used when the
  // page is opened to tell that the text around a passage changed even
  // though the passage itself is still there (`passage-context.ts`). Only
  // note passages; each sentence is capped at 240 characters, keeping the
  // side nearest the passage. Never in a shared copy (§7.1).
  passageContexts?: Array<{
    sourceId: string;
    passage: string; // same text as in [[source:<id>|<passage>]]
    before?: string; // absent when the passage starts the note
    after?: string;  // absent when the passage ends the note
  }>;

  // Topic type (Topics only; added 2026-10-20). The LLM-Wiki "entity page vs
  // concept page" distinction carried as a tag instead of a separate kind:
  // "concept" | "material" | "method" | "agent" | "place". Assigned by the
  // Topic router when it creates the Topic (and, for an untyped existing
  // Topic it updates, in the same call); the "Assign topic types"
  // maintenance action types the rest in batches of 50 from title + one-line
  // definition only; the user can change it on the page banner. Absent means
  // untyped. Used only to filter the Knowledge list and the global graph —
  // it never changes how the body is written.
  topicType?: TopicType;

  // Knowledge cited/examined when this note was created from a Cmd-K verb
  // answer ("Make a Claim/Insight"). Distinct from derivedFromClaims (Atom
  // re-generation) and derivedFromNotes (regenerate assumes plain notes):
  // read only by the PROV-JSON-LD export to emit wasDerivedFrom edges.
  citedKnowledgeIds?: string[];

  // Self-evaluated confidence (Synthesis especially)
  confidence?: number;            // 0.0 – 1.0

  // Semantic types (Phase 1, all optional — additive, back-compatible)
  claimRole?: ClaimRole[];    // Claim only. Multi-valued.
  atomType?: AtomType;            // Atom only. Logical character of the statement.
  shape?: AtomShape;              // Atom only. Relationship-shape FORM (structure-mapping leaf).
  shapeFamily?: ShapeFamily;      // Atom only. Upper axis of the shape. Derived deterministically from `shape`.
  transfer?: AtomTransfer;        // Atom only. Cross-domain analogy, kept only if the judge confirms a structural match.
  synthesisMode?: SynthesisMode;  // Synthesis only.
  hypothesisStatus?: HypothesisStatus; // Synthesis only. Default "speculative" when mode is set.
  procedureContext?: ProcedureContext; // Claim only. Atom/Synthesis are context-stripped by contract.

  // World-model grounding (Phase 2 / PR 2A onwards). Separate lane from epistemicStatus
  // and hypothesisStatus: writers never overwrite those fields; promotion is `suggests` only.
  // PR 2A populates `validity` from a distilled KB (no LLM, no external search).
  grounding?: GroundingProfile;
};

type ClaimRole =
  | "finding" | "decision" | "anomaly" | "question"
  | "setup"   | "interpretation" | "issue";

type AtomType =
  | "causal" | "correlational" | "mechanistic" | "conditional"
  | "definitional" | "methodological" | "observational" | "boundary";

// Relationship-shape: the structure-mapping axis the atomizer classifies into
// (it classifies, it does not invent — this is what keeps abstraction from going vacuous).
// Classification is 2-level: the atomizer first picks a FAMILY (the axis) then a FORM
// (the leaf) inside it. `shape` stores the form (unchanged, 10 values); `shapeFamily`
// stores the family. Each form belongs to exactly one family (SHAPE_FORM_TO_FAMILY),
// so the family is derivable from the form — `shapeFamily` is additive/optional and the
// parser self-heals any family/form mismatch by trusting the form.
type AtomShape =  // the FORM (leaf)
  | "monotonic-increase" | "monotonic-decrease" | "optimal-middle" | "threshold"
  | "trade-off" | "enabling-condition" | "composition-structure"
  | "reinforcing-loop" | "balancing-loop"   // feedback cycles (systems-thinking R/B loops)
  | "other";

type ShapeFamily =  // the upper axis; SHAPE_FORM_TO_FAMILY maps each form to exactly one
  | "functional-dependence"  // monotonic-increase/-decrease, optimal-middle, threshold, trade-off
  | "structural"             // composition-structure
  | "conditional"            // enabling-condition
  | "dynamic-feedback"       // reinforcing-loop, balancing-loop
  | "other";                 // other

// Cross-domain analogy. The atomizer proposes a candidate; a skeptical judge keeps it
// only when the example instances the SAME shape + role-structure. Absent if forced/none.
type AtomTransfer = { field: string; example: string };

// UI surfacing: `shape` is shown (form), prefixed by its `shapeFamily` (family) when the
// family is known, in the detail view's context drawer (alongside world-grounding /
// derived-from), as understated text rather than a badge.
// `transfer` is generated and stored but intentionally NOT surfaced — spotting where an
// Atom transfers to another field is the user's creative work, and pre-filling it would
// anchor the reader (it is reserved for a future human-triggered "Idea" layer). `shape`
// and `shapeFamily` are read directly from the full `WikiMeta`, so nothing is mirrored into
// `WikiMetaSummary` / `NoteIndexEntry` and `INDEX_SCHEMA_VERSION` is unchanged. Legacy atoms
// (with `shape` but no `shapeFamily`) recover their family for free via `resolveShapeFamily(shape)`.

type SynthesisMode =
  | "deductive" | "abductive" | "analogical" | "dialectic";
  // "inductive" was retired in PR-B4 — induction is the Claim → Atom operation,
  // not a Synthesis mode. See docs/inference-types.md for the rationale.

type HypothesisStatus = "speculative" | "tested" | "confirmed" | "refuted";

type ProcedureContext = {
  derivedFromNotes: string[];
  protocolFingerprint?: string;
  keyParameters?: { name: string; value: string; necessity: "critical" | "important" | "incidental" }[];
  keyTools?: string[];
  validityRange?: string;
};
```

### 3.1 `kind` semantics

| Kind | Role | Carries context? |
|---|---|---|
| `topic` | Groups related Claims by concept. Two-hop provenance (topic → claim → note). Does **not** participate in the hourglass — it is never fed to the atomizer. | n/a (derived from member Claims) |
| `summary` | **Source summary** (the LLM-Wiki "summary page"): one page per ingested *external* source (`pdf:` / `url:`; not `document:` — a Word file is a primary source much like a note), written from that document alone, saying what it says. Source-backed like `topic` (`topicMarkdown` + `[[source:<id>]]` on every sentence), so it is source-checked the same way, and re-ingesting the source rewrites the existing page instead of adding one (`findSourceSummaryId`). Opt-in (`features.sourceSummaries`, off by default). Never written for notes. Files from the earlier per-note summary generator (no `topicMarkdown`, `derivedFromNotes` pointing at notes) are legacy: still readable, listed and deletable, excluded from the chat index. | yes |
| `claim` | Cross-note claim extracted from notes (fact-based; the hourglass widens here). | yes |
| `atom` | Experimental layer. One context-free claim with citations. | **no** (the hourglass waist) |
| `synthesis` | Experimental layer. New insight built from atoms. | yes (re-applied) |

### 3.1a `topic` — grouping Claims by concept

A `topic` document groups Claims (`kind: "claim"`) by concept. Its
`wikiMeta.derivedFromClaims` holds the member Claim IDs, and each
member Claim's `wikiMeta.topicIds` points back (bidirectional link,
no count limit — usually one topic per Claim, more only when a Claim
genuinely spans distinct concepts).

The topic body is regenerated as a **pure function of its current
member set** — the previous body is never fed back into the writer.
This is a deliberate answer to the "errors propagate" failure mode of
LLM-authored wikis: a topic page cannot accumulate drift across
regenerations, because each regeneration starts from the member Claims
only.

Topics are assigned during ingest, following the same "index +
judgment" approach as the ingester itself (see [ARCHITECTURE.md
§3.3](ARCHITECTURE.md)): the ingester proposes topic names (noun
phrases) per Claim after being shown an index of existing topics
(title + one-line definition, like the existing-Wiki index it already
sees), so it can decide itself whether a Claim belongs to an existing
topic or needs a new one. The proposed names are then resolved against
existing topics by (1) normalized title match, then (2) embedding
similarity > 0.9 (the one numeric threshold in this pipeline — shared
with the general duplicate-detection use of the same function; falls
back to title-match-only when no embedding model is configured), and
only then created as new.

There is no separate ingest-time "consolidation" step and no target
member-count per topic — those would be thresholds nobody could
justify. Instead, near-duplicate or over-fragmented topics (wording
variants, particle differences, per-case slices that should share a
page) are caught later by two Karpathy-style *lint* mechanisms that
look at the whole topic corpus at once, rather than one Claim at a
time:

- **Topic consolidation** (the first step of "Tidy up for me" in the Upkeep
  view; it was also the standalone "Organize topics" action in Settings,
  which is retired — its past records keep the kind `organize_topics`):
  consolidates existing
  topics that name the same concept (`POST /api/wiki/consolidate-topics`
  — an LLM call that returns a proposed-name → canonical-title mapping,
  no count caps), merging the canonical topic's body and moving the
  absorbed topic to Trash. It no longer assigns topics to Claims
  (2026-09-17 change) — Claims are not topic material at all (§3.1b).
- **Wiki Linter** (`wiki-linter.ts`): the `redundant` issue type now
  also considers Topic pages, both in the LLM lint pass and in a local
  (no-LLM) check that flags topics whose normalized titles collide
  exactly. Two more no-LLM checks apply only to §3.1b's new-format
  topics: a topic whose sources are *all* gone (trashed or unindexed)
  is auto-archived with reason `"sources-gone"` rather than surfaced as
  a lint issue; a topic missing *some but not all* of its sources is
  surfaced as a `missing-source` issue (warning severity) instead, since
  archiving would hide a page that still has some grounding left.

In the topic body, citations to member Claims are written as
`[[claim:<id>]]` (the Claim's id, not its title — this avoids the
writer LLM mistranscribing a title) and resolved to the Claim's
current title before rendering. The body always ends with a
References section listing every member Claim as an `@` link,
built the same way regardless of what the writer LLM produced.

`synthesis` documents are authored through the Cmd-K Composer flow
rather than an automatic pipeline: the user selects Insights, builds a
citation note, and invokes the LLM with that as the search-space
constraint.

### 3.1b `topic` — new format, reading resources directly (2026-09 onwards)

This second topic format skips the Claim-layer indirection described
above: instead of grouping pre-extracted Claims, a "source" topic reads
resources (note bodies, PDFs, Word documents, URLs, chat sessions)
directly and keeps its own Markdown body (`wikiMeta.topicMarkdown`) as
the source of truth. All five note-app entry points route the *source
itself* (not its Claims) through `runSourceTopicStage`
(`src/features/wiki/topic-stage.ts`), which creates and revises topics
in this format. Claims are no longer topic material at all.

Differences from the legacy format (§3.1a):

| | Legacy (no `topicMarkdown`) | New (`topicMarkdown` present) |
|---|---|---|
| Member set | `derivedFromClaims` (Claim ids) | `derivedFromNotes` (resource ids, same id space as a Claim's own `derivedFromNotes`) |
| Inline citation | `[[claim:<id>]]` → Claim's current title | `[[source:<id>]]` → resource's current title (unresolved ids are kept literally rather than dropped, same policy as the legacy form) |
| Body regeneration | Pure function of the current member Claims; the previous body is never fed back in | Incremental revision: the previous `topicMarkdown` (empty for a new topic) plus one new source's text produce the next body — a full rewrite each time, not an append. A source longer than one window is folded in one window at a time (see below), not in a single call |
| Assignment | Claim's `topics` field (proposed by the ingester) resolved by title match → embedding > 0.9 → create | A per-source, per-window LLM call (`POST /api/wiki/route-topics`) reads the window's text and an index of existing topics and returns which to update / which new ones to create — no embedding, no title-normalization matching, no count cap |
| Source-check hop count | Two hops: topic statement → member Claim → the Claim's own `derivedFromNotes` | One hop: topic statement → resource, since the citation already names the resource |

**Relations between topics: `via: "title-mention"`.** A new-format topic has no
syntax for linking another topic, but when its body (`topicMarkdown`) names
another topic's title, the page's `pages[0].knowledgeLinks` gets a
`type: "reference"` record to that topic with `via: "title-mention"` (and
`createdBy: "ai"`, for the same display treatment as citations). It is decided
by a string match, not by a model: the body is NFKC-normalized with `[[...]]`
marks removed; the candidate title loses one trailing parenthetical and must
be at least 3 code points; an ASCII-only title matches case-insensitively at
word boundaries, any other title as a whitespace-free substring; a title base
shared by 2 or more topics links to none of them; the page itself is skipped.
`via` is an optional field of `BlockLink` (older documents simply lack it) and
is unrelated to the index's `outgoingLinks[].via`. Re-derivation replaces
only the `title-mention` records and leaves every other link untouched.

**Reading a long source in windows.** A source that fits in one 4,000-character
window is routed and revised in a single call, same as before. A longer one is
split into overlapping windows (`splitIntoWindows`,
`src/features/wiki/source-windows.ts`) and read window by window: a short
orientation survey is built once from the first window
(`POST /api/wiki/survey-source`), then each window — survey prefixed — is
routed and revised in turn, folding into whichever in-memory body that Topic
has accumulated from earlier windows of the same source. A *new-format*
Topic that already existed is saved once, after all windows of the source
are done, not once per window — except a *legacy-format* Topic selected as
an update target mid-window, which is migrated (and thus saved) immediately
by `rebuildTopicFromSources` and is not touched again by later windows of
the same source; a Topic that this run *creates* is saved immediately (so a
later window can route to it), and a second save happens at the end only if a
later window revises it again. See [ARCHITECTURE.md §3.3, "Reading long sources in
windows"](ARCHITECTURE.md) for the full mechanics (survey scope, abort
behavior, why per-window revision calls don't multiply by Topic count).

**Migrating a legacy topic on first touch.** When the router selects an
existing legacy topic (no `topicMarkdown`) as an update target,
`runSourceTopicStage` migrates it in place rather than revising it as
legacy: it collects every resource id referenced by the topic's member
Claims' `derivedFromNotes`, then calls `rebuildTopicFromSources` to
replay those resources one at a time from an empty body through the
reviser, and finally folds in the new source. The member Claims'
`derivedFromClaims` link and each Claim's own `topicIds` are left
untouched — the migration only changes how the *topic page's own body*
is produced from then on. A resource id that can no longer be resolved
(trashed, or never indexed) is skipped and counted in the result
(`sourcesSkipped`), not silently dropped.

`rebuildTopicFromSources` is a standalone function reused by three
**human-initiated** "rebuild from sources" entry points beyond this
automatic migration — a bulk rebuild is never triggered silently. Before
any of them runs, the pure function `planTopicRebuild` computes the
exact source list per topic and a *lower-bound* total AI-call count (one
call per source id; it does not read source text, so it cannot account
for windowing), which is shown as "at least N calls" in a confirmation
dialog the user must accept: (1) a topic
page's own "Regenerate" action; (2) the Lint view's "legacy-format
topics" section, which rebuilds every topic still awaiting migration in
one confirmed batch; (3) the Lint view's per-issue "Rebuild from
sources" fix action on a `missing-source` finding.

**Linking Claims to Topics: `topicIds`.** New-format Topics are written from the
source, so a Claim and a Topic made from the same source are not connected by
anything the Topic stage does. A separate step connects them after the Topic stage,
once per source (`linkClaimsToTopicsForSource`,
`src/features/wiki/claim-topic-link.ts`; `POST /api/wiki/link-claims-to-topics`, light
tier): one AI call receives that source's Claims that have no `topicIds` yet (title
only) and the Topics that list the source in `derivedFromNotes` (title plus the
opening of the definition), and picks 0–3 Topics per Claim that are what the Claim is
mainly about — a Topic whose word merely appears does not qualify, and an empty answer
is valid. Claims and Topics are numbered in the prompt (`C1`, `T1`), so the model never
copies ids.

The result is written to the Claim's `wikiMeta.topicIds` only. `derivedFromClaims` is
never written here: on a legacy Topic it means "the material the body was generated
from", which is not what this link says. Answers are checked by machine before saving —
the id is in the set that was sent, the Topic still lists the source, at most 3 per
Claim — and an answer that fails is discarded and counted (`rejected`, recorded in the
wiki log). A Claim that already has `topicIds` is never overwritten. The link does not
change a page's body, so no revision is recorded. The graphs draw it as a
Claim → Topic **reference** edge (dashed), not a derivation: the Topic was not made
from the Claim. The Topic's neighbourhood graph reads it from the Claim documents; the
global graph reads it from the app's in-memory wiki metadata (the MCP server reads the
Claim files, `wikiKind === "claim"` only, skipping unreadable ones), because `topicIds` is not
mirrored into the note index (a save that only writes `topicIds` leaves the index
untouched, so a mirror would go stale). Where a legacy `derivedFromClaims` link joins the
same pair, the derivation edge is kept. A failed or stopped judgment never
fails the ingest. When Topics are merged, Claims linked to an absorbed Topic are
retargeted to the kept Topic before the absorbed page goes to Trash, in both the app
and MCP `merge_topics`.

Claims made before this step are linked by a human-started bulk action (Settings →
Knowledge, **Link Claims to Topics**). `planClaimTopicLinkBackfill` shows the AI-call
count before the run; `runClaimTopicLinkBackfill` then judges one source at a time and
can be stopped. Progress is kept in the app-data file `claim-topic-link-progress`
(`{ version: 1, judged: { <sourceId>: { topics, claims } } }`: a fingerprint of the
source's Topics, and the judged Claims that stayed unlinked), because a Claim with no
fitting Topic otherwise looks untouched and would be sent again on every run. A judged
source returns to the plan only when its Topics change or it gains a Claim that has not
been judged. The file is disposable: losing it only costs repeating some judgments.

**Sources with Claims but no Topics.** The Claim stage and the Topic stage run in two
separate in-memory queues, and the Topic stage is much slower (one source at a time,
several AI calls each). When many sources are ingested at once, the Claim stage finishes
first and the Topic stage is left with a long queue; closing the app drops that queue
without a trace. Such a source has active Claims but no active Topic that lists it — in
`derivedFromNotes`, or, for a legacy Topic, through a Claim in `derivedFromClaims`.
These sources are picked again from the data every time (`planSourceTopicBackfill`,
`src/features/wiki/source-topic-backfill.ts`), not from a record, so nothing is lost
when the app closes. The Topic stage is run on them without making Claims again, in two
places: **Build Topics from Sources** (Upkeep view → Fill in what is missing, human-started, stoppable,
one source at a time) and the bulk "Knowledge-ize" action, which runs the Topic stage
alone for a source it would otherwise skip as unchanged. A source whose Topic stage ran
and made nothing (the router found nothing Topic-worthy), or whose text can no longer be
read, is recorded in the app-data file `source-topic-backfill-progress`
(`{ version: 1, settled: { <sourceId>: { claims, reason: "no-topic" | "unreadable" } } }`)
and returns to the plan only when it gains Claims. The file is disposable: losing it only
costs running the Topic stage again on those sources.

Re-ingesting a source also re-checks topics that already cite it, not
just the ones the router names: `runSourceTopicStage` unions the
router's `update` list with every new-format topic whose
`derivedFromNotes` already contains the re-ingested source id, and
tells the reviser to re-check previously-cited claims against the
updated text (a `previouslyCited` flag passed to `revise-topic`).

`buildSourceBackedWikiDocument` / `rebuildSourceBackedWikiDocument`
(`wiki-service.ts`) assemble the new format the same way the legacy
`buildTopicDocument` / `rebuildTopicDocument` (removed 2026-09-17) did:
convert the Markdown into blocks, resolve `[[source:<id>]]` citations,
and append a References section listing every cited resource as an
`@` link. Before saving, `stripEmptyMarkdownSections` mechanically
drops any `##` heading that has no body before the next heading (a
re-ingest that finds nothing new for e.g. "Open questions" should not
leave an empty heading behind). These two functions take a `kind`
parameter and are shared with `answer` pages (§3.1c);
`buildSourceTopicDocument` / `rebuildSourceTopicDocument` remain as
thin `kind: "topic"` wrappers for the existing Topic call sites.
`rebuildSourceBackedWikiDocument` (and its Topic wrapper) also take an
optional `language`: the language the new body was written in, stored as
`wikiMeta.language` so the stored language follows the body (an empty
value leaves it unchanged). The app's body-generating paths pass the
generation language they used: re-ingest revision, topic merge and
rebuild-from-sources in `topic-stage.ts` (rebuild-from-sources already
writes in the stored language), source-summary regeneration, and
reconcile (which resolves the stored language, or the current generation
language when it is empty, once and uses it for both the prompt and the
record). The MCP upkeep tools (`revise_topic`, `merge_topics`), whose
body is written by an external agent, omit it and keep the existing
value.

Because the two formats coexist, readers that count "members" via
`derivedFromClaims` (the topic list's source-count column, the MCP
topic index/detail, the linter's empty/orphan checks) fall back to
`derivedFromNotes` when `derivedFromClaims` is empty, so a new-format
topic is never mis-reported as having zero sources. The Wiki Linter's
empty-topic / orphan-topic checks in particular now require **both**
`derivedFromClaims` and `derivedFromNotes` to be empty before flagging
a topic — a Claims-based fallback is not enough on its own, since a
legitimate empty legacy topic (all member Claims deleted) must still be
caught.

### 3.1c `answer` — a chat answer written back to the Knowledge layer (2026-09-18 onwards)

`kind: "answer"` is a Knowledge page created from a single good answer
in the AI chat panel — the "Keep as knowledge" action next to an
assistant message (`src/features/ai-assistant/panel.tsx`,
`onSaveAsAnswer` / `ChatBubble`'s "Keep as knowledge" button). It uses
the same source-backed shape as the new-format Topic (§3.1b) — same
`wikiMeta.topicMarkdown` body slot, same `[[source:<id>]]` citations,
same `derivedFromNotes` id space, same References block — built through
`buildSourceBackedWikiDocument("answer", ...)`. The differences are:

- **Title.** The Topic title is a concept name chosen by the LLM; the
  Answer title is the user's question itself, truncated by the same
  rule as other AI-derived titles (`deriveSuggestionTitle`, 40
  characters).
- **Citation source.** A Topic's citations come from the LLM writer
  reading resources directly. An Answer's citations come from the
  already-rendered chat message: the assistant's normalized
  `[Source: "title"]` markers (`citation-normalize.ts`,
  `normalizeWikiCitations`) are converted to `[[source:<id>]]` by
  looking up each title in the retriever's session-scoped
  title-to-ref map (`getSourceTitleToRefMap()` in `retriever.ts`) —
  the same map the chat UI uses to open the record behind a number
  when the reply carries no `citations` (§2.5).
  A title the map can't resolve (e.g. the chat session that produced
  it has since been replaced) is left as literal `[Source: "title"]`
  text rather than silently dropped, so the answer never claims a
  citation it can no longer back.
- **Maintenance.** As of 2026-09-18 an Answer page is maintained the
  same way as a source-backed Topic: it participates in Topic Router
  ingest (marked `[answer]` in the router's existing-page list so the
  LLM only revises it when a source actually updates or contradicts the
  answer, not merely on topical overlap), is revised with
  `reviseTopicFromSource` (with an added instruction that the page
  keeps answering its question), appears in `buildWikiSnapshots` /
  `WikiSnapshot.kind` and is covered by the Wiki Linter's local checks
  (empty-answer via `derivedFromClaims`+`derivedFromNotes` and
  `missing-source`) the same way a Topic is, is a target for "Rebuild from sources"
  (`rebuildTopicFromSources` / `planTopicRebuild`, kind preserved), and
  is included in source check (`buildSourceCheckStatements`,
  `sourceCheckLlmCallsFor`, `useAutoSourceCheck`). A source that already
  cites the Answer page (`derivedFromNotes`) is always revised on
  re-ingest regardless of the router's decision, same as a Topic.
- **Never auto-archived (2026-12-23).** `detectAutoArchivable` skips
  `answer` for both `empty-topic` and `sources-gone`, and `planAutoTidy`
  does not archive an `answer` reported as `orphan`. The user asked for
  the page to be kept, and an answer with no citations has no sources.
- **Sources at save time.** `titleRefsForSave` turns each cited title
  into the id stored in `derivedFromNotes`: a bare id for notes and
  pages, `pdf:` / `document:` / `url:` / `conversation:` / `data:` /
  `image:` for materials (other material types are not recorded and the
  citation stays as text), `shared:` for shared entries. Titles the
  session map lacks are looked up in the note index and the media index.
  A title with several candidates is left unresolved unless the
  fragments injected or searched in this session point to exactly one.
  Older pages that stored `note:<id>` are read as the bare id
  (`migrateToLatest`); files are not rewritten.
- **Creation paths.** As of 2026-09-18 there are two ways to create an
  Answer page, both calling `buildSourceBackedWikiDocument("answer",
  ...)` so the resulting page is indistinguishable once saved:
  1. **In-app chat** — the "Keep as knowledge" action described above,
     citations resolved from the retriever's title-to-ref map.
  2. **MCP `save_answer`** (`src/mcp/save-answer.ts`, `src/mcp/tools.ts`)
     — an outside agent (Claude Desktop, Claude Code, …) passes
     `question`/`answer`/`citations` directly; citation ids are resolved
     against the vault on disk instead of a chat session's title-to-ref
     map, and a non-existent id is kept as literal text in both the body
     and the References block rather than becoming an `@`-link (see
     Architecture §4.4). Ingest still never creates one on its own —
     both paths require a human (in-app) or an outside agent (MCP)
     asking for the page explicitly.

### 3.2 `level` and `status` for Claims

Claims can be qualified along two axes:

- **`level`** (abstraction):
  - `principle` — a general principle the note actually relied on in its
    reasoning, even if textbook-known.
  - `finding` — a point the user's own record supports (something
    observed, decided, or tested), rewritten so it reads without the
    note and scoped to what the note supports. Widening it into a rule
    that holds across cases is the Insight layer's job, not the Claim's.
  - `bridge` — an abstraction across multiple findings. Legacy: was
    produced by the cross-updater, which was removed 2026-09-17;
    nothing generates `bridge` today.
- **`status`**:
  - `candidate` — supported by one source. Every newly generated Claim
    starts here.
  - `verified` — supported by two or more independent sources.
    Promotion is automatic and evaluated at the wiki save chokepoint
    (`handleSaveWikiFile` / `handleCreateWikiFile` in
    `src/hooks/use-file-manager.ts`, using
    `promoteClaimStatusIfCorroborated` from
    `src/features/wiki/wiki-service.ts`): a `candidate` Claim whose
    `derivedFromNotes` contains two or more distinct *independent*
    sources is promoted. Independent means the id is not the wiki's
    own id (legacy self-references exist from an old regenerate bug)
    and not another wiki page's id (the retired orphan auto-link could add
    those in existing data); external-source ids (`pdf:` / `url:` / `document:` /
    `chat:` / `memo:`) do count. Promotion never reverses — removing a source
    later does not demote, and a regenerate (which rebuilds
    `wikiMeta` as `candidate`) carries the previous `verified` over.
    Verified Claims show a "Corroborated" badge on the entry banner;
    this is a separate axis from world-grounding verdicts and
    `epistemicStatus`. Claims saved by the MCP tool `submit_claims`
    (ARCHITECTURE.md §4.4) go through the same
    `promoteClaimStatusIfCorroborated` with the same independence rule
    before they are written.

### 3.3 Section embeddings

`sectionEmbeddings` records which sections have embeddings and with
which model version. The actual vectors live in
`src/lib/embedding-store.ts` (per-section, addressed by `sectionId`).
The model version is the provider's model id for API-made vectors
(`text-embedding-3-small`, `multilingual-e5-large`, …) or
`local:<name>-q8` (`local:bge-m3-q8`, `local:multilingual-e5-small-q8`)
for vectors made by the on-device models in the desktop app
(ARCHITECTURE §7). Vectors of different versions are never compared;
switching the model in Settings leaves the old rows in place until the
index is rebuilt.

### 3.4 Edit protection on re-ingest

Any block whose ID appears in `wikiMeta.editedSections` is treated as
human-edited and skipped during re-ingest. This is how a user can
correct a Knowledge entry without losing the correction the next time
ingest runs.

### 3.5 Semantic types (Phase 1)

Three orthogonal type dimensions are attached as metadata on Knowledge
notes. The user never picks them — the generating LLM auto-infers them.
All fields are optional and additive: existing Wiki notes from prior
versions stay valid with these fields absent.

| Field | Where it lives | Vocabulary |
|---|---|---|
| `claimRole[]` | Claim | finding, decision, anomaly, question, setup, interpretation, issue |
| `atomType` | Atom | causal, correlational, mechanistic, conditional, definitional, methodological, observational, boundary |
| `shape` | Atom | The FORM (leaf) of the structure-mapping axis: monotonic-increase, monotonic-decrease, optimal-middle, threshold, trade-off, enabling-condition, composition-structure, reinforcing-loop, balancing-loop, other. The atomizer classifies into this (2-level: family → form). |
| `shapeFamily` | Atom | The upper axis (family) of `shape`: functional-dependence, structural, conditional, dynamic-feedback, other. Additive/optional; derivable from `shape` via `SHAPE_FORM_TO_FAMILY` (each form → exactly one family), so legacy atoms recover it for free. |
| `transfer` | Atom | `{ field, example }` — a cross-domain analogy kept only when the transfer judge confirms a structural match (forced ones are dropped) |
| `synthesisMode` | Synthesis | deductive, abductive, analogical, dialectic (induction relocated to Atom layer; see `docs/inference-types.md`) |
| `hypothesisStatus` | Synthesis | speculative (default), tested, confirmed, refuted |
| `epistemicStatus` | Claim, Atom | speculation, interpretation, observation, established (Phase η — see §3.6) |
| `rebuttalConditions[]` | Claim, Atom | free-form short strings; Atom level only carries rebuttals that 2+ source Claims share (Phase γ) |
| `backing[]` | Claim | `{ source: "textbook" \| "external-paper" \| "internal-claim", citation, url?, internalClaimId? }` (Phase γ) |
| `modalQualifier` | Claim | necessarily, probably, possibly, rarely (Phase γ) |
| `statementForm` | Claim | `instance` \| `general` — whether the statement is about one case or a general rule. A separate axis from `epistemicStatus` (evidence kind); never rewrites it. See §3.9 |
| `decisionFrame` | Claim | The trigger / action / rationale / outcome structure of a decision Claim. See §3.9 |
| `ruleFrame` | Claim (Atom later) | Conditions → consequences of a general statement. Claim only for now; the Atom side follows. See §3.9 |
| `observationFrame` | Claim | Feature of interest and measured results (item, value, unit) of an observation Claim. See §3.9 |
| `asterism` | Claim | Receiving slots for an external graph: `typeSlug`, `evidenceIris[]`. Empty until a type is assigned. See §3.9. (`claimBaseIri`, used by the export, is a setting, not a field here) |
| `relatedAtoms[]` | Atom (also stored on Claim, currently produced for Atom) | `{ atomId, relationType, citation }` with fixed `relationType` vocabulary (Phase δ). 0–3 entries, quality-over-quantity. |
| `conflictsWith[]` | Atom only | Array of Insight (Atom) ids this one contradicts. Written by `resolveAtomDuplicates` when the duplicate-judge LLM (`judgeAtomDuplicates`) returns `"contradiction"` for an embedding-shortlisted pair — both Insights are kept (neither is merged/reinforced) and each writes the other's id, so the link is always bidirectional. Surfaced by the Linter as a `contradiction` issue (`detectLocalIssues`, no LLM needed for this check since the judgment already happened at discovery time). Empty/undefined = no known conflict. |
| `reconciledWith[]` | optional | Ids of pages whose conflicting view Tidy up for me has already written into this page's body (the `reconcile` operation, 2026-11-05). A `contradiction` issue whose two pages list each other here is treated as settled — not fixed again, not shown as leftover — because the disagreement itself is now part of the Knowledge. For a `stale` issue the other page's id is written only on the old (superseded) page — one direction only — and the issue is treated as settled once the old page lists every newer page. Dropped when the page is regenerated from scratch. |
| `theme` | Synthesis | Legacy field preserved on existing synthesis docs for back-compat; new Cmd-K Composer authoring does not populate it. |

These dimensions are **orthogonal to the existing context labels**
(`procedure / plan / result / material / tool / attribute / output`),
which carry PROV-DM ontological roles inside a note. The semantic types
describe **what kind of reasoning move the Wiki note makes** —
information that the context-label layer cannot express.

`procedureContext` carries the **procedural skeleton** the claim
depends on: key parameters, key tools, validity range. It lives at the
Claim layer only — Atom and Synthesis are context-stripped by contract
(the hourglass waist). When a reader of an Atom or Synthesis needs the
reproducibility scaffold of an upstream Claim, they walk back via
`derivedFromNotes` / `derivedFromClaims` and read the source Claim's
`procedureContext`.

Populated at **Ingest time** (Phase 2.2/2.3): the client computes a
PROV summary of the source note with `summarizeNoteProv()` and sends it
to `/api/wiki/ingest` as `provSummary`. The server formats it into a
markdown block (`formatProvSummaryForPrompt`) that prepends the user
message, and the system prompt instructs the LLM to fill
`procedureContext` only on Claims whose validity actually depends on
the procedure. `parseProcedureContext` then sanitizes the LLM output:
invalid `necessity` values fall back to `"important"`, name-or-value-
empty parameters are dropped, and an all-empty `procedureContext` is
collapsed to `undefined` so the field never appears as a meaningless
husk in `wikiMeta`.

> History: PR-B3 briefly propagated `procedureContext` into Atom and
> Synthesis via an intersection-of-source-Claims fallback. PR-B4.5
> reverted that — having context on Atom contradicted "context-
> stripped" and made the hourglass model internally inconsistent. The
> `document-migration` step on load strips `procedureContext` from any
> Atom / Synthesis docs that still carry it.

#### Semantic types in the PROV-JSON-LD export (Phase 4)

When a note is exported as PROV-JSON-LD (`src/features/prov-export/`),
the Wiki Knowledge Layer entities carry the semantic types under
`graphium:*` attributes:

```jsonc
{
  "@type": "Entity",
  "@id": "graphium:wiki/Annealed%20thin%20film%20resists%20oxidation",
  "graphium:wikiKind": "claim",
  "graphium:claimRole": ["finding"],
  "graphium:claimLevel": "finding",
  "graphium:procedureContext": {
    "protocolFingerprint": "spin-coat → anneal",
    "keyParameters": [{ "name": "T_anneal", "value": "650°C", "necessity": "critical" }],
    "validityRange": "T_anneal ∈ [600, 700]°C"
  }
}
```

`atomType` is emitted for `wikiKind = atom`, `synthesisMode` and
`hypothesisStatus` for `wikiKind = synthesis`. The export contract is
the only place where these semantic types cross Graphium's boundary, so
the field names here are stable even as UI labels shift (Atom →
Insights, Synthesis → Ideas in PR-271 — internal identifiers are
unchanged). See ARCHITECTURE.md §3.2 for the full export table, including
the human-written fields that are emitted only when set (`topicType`,
`theme`, `reviewState`, `rationaleBy`, `asterismType`), and §2.7 above for
the records that are exported beyond the procedure graph.

### 3.6 Toulmin extension (Phase γ)

Phase γ adds the three Toulmin (1958) elements that were previously absent
from the Knowledge Layer schema: **Rebuttal**, **Backing**, and **Modal
qualifier**. The earlier layers already covered Claim, Data (evidence),
Warrant (implicit in claim text + level), and Qualifier-of-confidence
(`confidence` field). With Phase γ the Knowledge Layer carries all six
Toulmin elements explicitly.

| Toulmin element | Field | Layer | Notes |
|---|---|---|---|
| Claim | (the document body) | Claim, Atom, Synthesis | |
| Data (evidence) | `derivedFromNotes`, `externalReferences` | Claim, Atom | |
| Warrant | implicit in body | Claim, Atom | |
| **Backing** | `backing[]` | **Claim only** | grounding for the Warrant: textbook / external paper / internal Claim |
| **Modal qualifier** | `modalQualifier` | **Claim only** | user-facing certainty: necessarily / probably / possibly / rarely |
| **Rebuttal** | `rebuttalConditions[]` | **Claim and Atom** | conditions under which the Claim breaks down. Atom layer only carries rebuttals that 2+ source Claims share (Atomizer's propagation rule) |

Why the asymmetry — Atom carries `rebuttalConditions` but not `backing` /
`modalQualifier`:

- **Rebuttal** describes when the Claim's relation between subject and
  effect ceases to hold. That structural boundary often transfers
  cleanly through domain-lifting (e.g., "above a temperature threshold"
  / "below a population threshold" are both expressible as
  "above/below a regime boundary"). When 2+ source Claims share the
  same rebuttal axis, lifting it to Atom level is itself a useful
  abstraction.
- **Backing** is the grounding of the *Warrant* — the inferential rule
  the Claim is leaning on. The Warrant of an Atom is no longer the
  Warrant of any single source Claim (the lift has stripped the
  specifics), so importing the Claim-level backing would be a category
  error.
- **Modal qualifier** is the *speaker's expressed certainty* about a
  specific Claim. When the Atom factors out the recurring abstract
  idea, the original speaker's hedging is no longer attached to the
  lifted statement.

#### Atomizer propagation rule

The Atomizer applies a strict guard when emitting an Atom-level
`rebuttalConditions`:

1. Look at the `rebuttalConditions` array of each source Claim.
2. Only propagate when **2 or more source Claims** carry a rebuttal.
3. Domain-lift the rebuttal wording the same way the Atom's title and
   body are lifted — replace specific domain entities with the
   abstract category they belong to.
4. If only one Claim has a rebuttal, leave the Atom's
   `rebuttalConditions` empty. A single Claim's rebuttal stays at the
   Claim layer.

`parseAtomizerOutput()` enforces this guard server-side: when the
caller passes a `conceptIdToRebuttals` map, atoms emitted by the LLM
without ≥2 source rebuttals get their `rebuttalConditions` reset to
`undefined`. This is a structural propagation rule, not a judgment
call — the same shape as Phase η's lowest-status inheritance.

#### Fold verification (co-structure judge)

When an Atom folds **2 or more** Claims into one insight, it asserts
those Claims all instance the *same* structural shape — that is why it
cites them together in `derivedFromClaims`. A separate skeptical judge
(mirroring the transfer judge, in the `/atomize` route) checks that
claim of co-structure and **restricts `derivedFromClaims` to the subset
that genuinely folds** into the insight. A Claim whose relationship is
actually a different shape is dropped from the citation list. Semantics:

1. Only Atoms with `derivedFromClaims.length >= 2` are judged.
2. The judge returns the coherent subset; the route narrows both
   `derivedFromClaims` **and** `derivedFromConceptTitles` together
   (they stay positionally paired) to that subset.
3. If the judge confirms none cohere, the insight is **never deleted** —
   it collapses to its single best-cited Claim (the first-listed one).
   The principle survives; only the over-broad fold is trimmed.
4. The judge **fails open**: on any error or unparseable output the Atom
   keeps its original `derivedFromClaims` (an unverifiable fold is the
   atomizer's honest best guess). This is the opposite of the transfer
   judge, which fails closed — dropping an unverifiable analogy is pure
   upside, but dropping unverifiable citations would degrade real atoms.

The narrowed `derivedFromClaims` is what persists; a transport-only
`foldDroppedClaims` count is exposed for display/audit but is **not**
written to `WikiMeta`.

#### Honesty defaults

The Ingester treats these fields conservatively:

- **Do NOT invent rebuttals** when the source note has no boundary
  language. The default is an empty array.
- **Do NOT fabricate backing citations**. If the user wrote "教科書に
  よると…" without naming the textbook, the backing entry uses
  `{ source: "textbook", citation: "<the user's framing>" }` — never
  a made-up title.
- When `modalQualifier` is ambiguous, default to `probably` rather
  than picking a stronger or weaker qualifier on a guess.

These defaults match the conservative spirit of Phase η's
`epistemicStatus`: it is safer to under-tag a claim than to falsely
launder it into established certainty.

### 3.6.1 Atom-to-Atom dimensional relations (Phase δ)

`relatedAtoms[]` captures axial-coding relations between Atoms. Each
entry is `{ atomId, relationType, citation }` where:

- `atomId` is the noteId of another Atom (or, in principle, a Claim).
  Unresolved or archived IDs surface in the wiki context drawer as
  `(unknown)` with the link disabled.
- `relationType` is drawn from a fixed vocabulary defined in
  `src/lib/document-types.ts`:
  `extends`, `is-special-case-of`, `shares-mechanism`,
  `shares-precondition`, `contradicts`,
  `applies-to-different-domain`.
- `citation` is a one-sentence natural-language description of the
  relation, quality-over-quantity (max ~3 relations per Atom).

The Atomizer parser sanitises every entry and caps the array at 3.

Surface: the wiki context drawer (`WikiContextDrawer`, rendered below the
note body) renders `relatedAtoms` inside the "Derived from" collapsible
(the same section as `derivedFromNotes` / `derivedFromClaims`). The slim
identity strip (`WikiBanner`) stays above the body; the relational
sections moved below it (D2 layout). Keeping the collapsible count low is
deliberate: every extra collapsible section costs readability.

### 3.6.2 Synthesis authoring (Cmd-K Composer)

`synthesis` documents are produced through the Cmd-K Composer flow:
the user selects the Insights they want to weave, builds a citation
note, and invokes the LLM with that as the search-space constraint.
The resulting Idea inherits citations to the selected Insights via the
standard `derivedFromAtoms` / `derivedFromClaims` machinery.

Legacy `synthesis` JSON files on disk remain readable; the
`wikiMeta.theme` field stays for back-compat (see §3.5 field table).


### 3.7 World-model grounding (Phase 2)

Phase 2 adds a `grounding` field on `WikiMeta` that answers a different
question from `epistemicStatus` / `hypothesisStatus`: **"how does this
piece of knowledge stand against the world outside the user's notes?"**

```ts
type GroundingValidityVerdict = "contested" | "weak" | "supported" | "established";

type GroundingSource =
  | { kind: "distilled"; ref: string; note?: string; url?: string };
  // PR 2B will add kind: "model" | "search".

type GroundingProfile = {
  validity?: {
    score?: number;                          // 0..1 (raw, not directly surfaced in PR 2A UI)
    verdict?: GroundingValidityVerdict;
    rationale?: string;
    sources?: GroundingSource[];
    matchedKeywords?: string[];              // KB keywords that hit (PR 2A audit field)
    checkedBy?: string;                      // "distilled-kb@v1" (KB hit) | "web-search" (web-grounded) | "<model-id>" (parametric) | "no-engine"/"engine-error"
    checkedAt?: string;                      // ISO 8601
    fromModelKnowledge?: boolean;            // verdict came from the model's own knowledge, not from search evidence; sources are unverified names
    entryId?: string;                        // KB entry this grounded to (world-grounding edge)
    dismissed?: boolean;                     // user manually cleared the verdict (see below)
  };
  // Promotion of an existing status field is "suggest" only — never write.
  suggests?: { field: "hypothesisStatus" | "epistemicStatus"; to: string; reason: string };
};
```

The lane is **strictly separate** from the existing layers:

- `grounding` writers never overwrite `epistemicStatus` or
  `hypothesisStatus`. `attachValidity()` in
  `src/features/world-grounding/index.ts` is the only attach path and
  is regression-tested for this invariant.
- `verdict` shares the spelling `established` with one of the
  `epistemicStatus` enum values, but the two are independent axes.
  `epistemicStatus` is the speaker's own epistemic stance about the
  Claim; `grounding.validity.verdict` is how a curated KB sees the
  Claim against the broader literature.
- The verdict is allowed to be **absent**. When the distilled KB has no
  hit, `validity` still records `{ checkedBy, checkedAt }` so the UI
  can say "checked but unmatched" without lying.
- `GroundingSource.url` is populated **only** for web-grounded judgments,
  where the URL is constrained to one that appeared in the retrieved
  evidence (Wikipedia / OpenAlex / a search MCP). A purely parametric
  judgment (model memory, when search is unavailable or its results did not
  address the claim; marked `fromModelKnowledge: true`) emits **`ref` text
  only, no `url`** — a recalled DOI/URL is high-entropy and can resolve to
  an unrelated paper, so verifiable links come only from retrieval. See
  [ARCHITECTURE.md §3.3](./ARCHITECTURE.md) for the two judge modes.
- `entryId` records the KB entry the claim grounded to (the matched seed
  entry, or the `gen-…` id of a freshly sedimented LLM result). This is a
  **world-grounding edge**: two insights with the same `entryId` are
  grounded to the same world fact. The wiki context drawer surfaces
  siblings ("insights grounded to the same world fact"). What accumulates is the
  *edge* between the user's insights and the world — not a copy of the
  world's knowledge — so it stays distinct from being a lossy LLM mirror.
  Absent when the verdict is null (no match / not sedimented).
- `dismissed` marks a verdict the user **manually cleared** from the note.
  It distinguishes "never checked" (no `grounding` at all) from "checked,
  then deliberately removed". A dismissed entry renders like an un-grounded
  one (no badge, no list tag) and is **excluded from auto-grounding**, so an
  explicit clear is not silently re-attached while auto-grounding is on. A
  manual "Check world" re-run replaces the whole `validity`, dropping the
  flag. (Regeneration drops `grounding` entirely, so regenerated content is
  re-grounded as usual.)

`INDEX_SCHEMA_VERSION` does NOT bump when `grounding` lands. A minimal
slice (`verdict`, `checkedAt`, `entryId`, `dismissed`) is mirrored into the
**runtime** `WikiMetaSummary.groundingValidity` for the list verdict column and the
context-drawer edge lookup, but it is **not** persisted into `NoteIndexEntry`,
so the on-disk index schema is unchanged. A future PR that needs the
verdict in the persisted index (e.g. cross-session quadrant badges) is
responsible for adding that column and bumping the schema version (§5.1).

Grounding is **user-triggered by default** (banner button or bulk action
on the list view) — there is no open-time auto-check. An **opt-in**
setting (Settings → AI → "Auto-ground new knowledge", default OFF) adds a
background sweep that grounds un-checked insights/claims one at a time
(`useAutoGrounding` / `pickNextUngrounded`). It reacts to `wikiMetas`
changes — i.e. fires when an insight is created — serialized and
debounced so a bulk creation (e.g. atomize) coalesces instead of
bursting. It is
KB-first, so cost converges to "one model call per genuinely novel world
fact" as the KB grows. The default stays manual to honor the cost-floor
rule and to avoid surprising existing users on upgrade. The verdict is
presented as the KB's positioning of the claim, not as a judgment of the
user's stance — the final call stays with the user (SPEC §8-1 / §8-4).

PR 2B flips the validity engine into a **two-layer KB + LLM fallback**, and
PR 2C drops both domain partitioning *and* subject tagging so the KB works
across any topic (cooking, economics, software, materials — Graphium is a
general-purpose note editor, not a materials-only tool). LLM-driven subject
classification was considered and rejected: it ran into the same
boundary-case problem domain partitioning did (one claim often spans
"materials / chemistry / food-science" with no canonical label) without
giving the retriever or the cache anything useful in return — the retriever
already matches on `keywords`, and a filter UI surfacing one auto-coined
label per entry would just be noise:

1. KB lookup — seed `public/grounding-kb/seed.v1.json` (single file, no
   domain split) merged with user-local `appdata` cache `grounding-kb-cache`
   (single key). Hit returns instantly with no LLM call.
2. KB miss → the default model (Settings → AI tab; the separate `groundingModel` slot was removed in v0.125)
   judges the claim via `POST /api/world-grounding/check`. The model
   must output strict JSON with `verdict` (4 values or `null`),
   `rationale`, a domain-general `normalizedClaim`, and `keywords`.
3. If the model returns a 4-value verdict with `normalizedClaim` and
   `keywords`, the result is **sedimented** into the local appdata
   cache as a new KB entry tagged with `generatedByModel`. The next
   check on a similar claim is served from the KB at no LLM cost — the
   KB grows by use.

Sedimentation rules (enforced in code by
`src/features/world-grounding/kb-cache.ts → isValidForCaching`):

- **`not_found` is never cached.** `verdict: null` (insufficient evidence
  for or against) is *not* written. Re-checking later goes back to the
  model, preserving the chance for a future verdict.
- **`generatedByModel` is required.** Entries marked `manual-curated@v1`
  are seed-only and refused by the cache.
- **`claim` and `keywords` must be non-empty** or the entry is
  unindexable.
- **Form-1 (individual judgments / note contents) are never cached.**
  The model is instructed to emit a domain-general `normalizedClaim` —
  experiment-specific parameters / sample IDs / lab names are stripped
  before sedimentation. The cache stays strictly local; a shared
  cache layer would need convergence-validation (kickoff §6) and is out
  of scope.

PR 2C migration: when a user that ran PR 2B has a `grounding-kb-cache-materials`
key in their appdata, the first `loadKbCache()` call after the update folds
those entries into the unified `grounding-kb-cache` and deletes the legacy
key. No data loss.

World grounding runs on the default model (since v0.125 there is no
separate `groundingModel` slot; an old value left in Settings is ignored);
when no model is registered at all the check returns `checkedAt`-only
and the badge shows "checked · no KB match" without erroring.

The Settings → Grounding data tab now exposes per-entry deletion for
sedimented (model-judged) entries. Seed entries are read-only from the
UI; editing them requires changing `public/grounding-kb/seed.v1.json`
through a PR.

### 3.8 Source check (v1)

Source check adds a `sourceCheck` field on `WikiMeta` that answers a third
question, distinct from `epistemicStatus` / `hypothesisStatus` and from
`grounding` (§3.7): not "is this correct" or "how does this stand against
the world", but **"does the source this claim (or topic sentence) cites
actually say this?"** It re-reads the original text of every source cited
and judges the statement against that text alone.

Both **claims** and **topics** are checked; **insights are not** — an
insight is a generalization drawn *across* several claims, so there is no
single source text it could be checked against. For a claim, the
statement is the whole claim (title + body) and its sources are
`derivedFromNotes`. For a topic, each body block before the `References`
heading that cites one or more member claims becomes its own statement
(the block's plain text with the `@Title` mention stripped), and its
sources are the claims it cites — see
[ARCHITECTURE.md §3.3](./ARCHITECTURE.md) for how a topic is split into
statements.

The verdict vocabulary corresponds to FEVER (Thorne et al., 2018)'s
SUPPORTS / REFUTES / NOT ENOUGH INFO: `supported` and `contradicted` map
directly; `not-in-source` and `unclear` are both a form of NOT ENOUGH
INFO, split apart because the judge can usually tell an explicit
non-mention from a genuinely ambiguous passage. `source-missing` is a
fifth, Graphium-only value for when the original text could not be
retrieved at all — the judge is never invoked for it, so it never
appears in a model's own output.

```ts
type SourceCheckVerdict =
  | "supported"
  | "contradicted"
  | "not-in-source"
  | "unclear"
  | "source-missing";

/** Why the original text could not be retrieved (verdict "source-missing" only) */
type SourceMissingReason =
  | "deleted"          // source note is trashed or no longer found
  | "no-reference"      // source has no reference key back to its origin (chat:)
  | "unreadable"        // re-fetch (url) or extraction (pdf/document) failed
  | "unsupported-kind"  // an id kind source check does not handle
  | "empty"              // the retrieved text was empty
  | "ai-answer"          // claim adopted from a Cmd-K answer; the answer text is not stored
  | "not-recorded";      // the claim/topic sentence has no source recorded at all

// "claim" is a topic-only source kind (§ below): a topic sentence's source is one of the
// claims it cites, not a derivedFromNotes entry.
// "conversation" is an AI conversation kept as a material: its text is the stored text of the
// material (`sourceTextOrigin: "stored"`). "chat" stays "no-reference".
type SourceCheckSourceKind = "note" | "pdf" | "document" | "url" | "memo" | "chat" | "conversation" | "claim" | "unknown";

/** Where in the source text the quote was found (resolved mechanically, in the same pass that
 *  runs the check, from the exact source text judgment used). Left unset when the position is
 *  not unambiguous (the same wording also appears on another page / in another paragraph). */
type SourceQuoteLocation = {
  /** PDF: the page the quote starts on (1-indexed) */
  page?: number;
  /** PDF: the page the quote ends on, when it spans a page break (only set if different from page) */
  pageEnd?: number;
  /** Word: the paragraph the quote starts in (1-indexed; a block separated by a blank line counts as one paragraph) */
  paragraph?: number;
};

type SourceCheckEntry = {
  sourceId: string;                 // the derivedFromNotes entry verbatim, prefix included; for
                                     // "not-recorded" (no source to point at) this is the
                                     // checked document's own wikiId instead
  sourceKind: SourceCheckSourceKind;
  verdict: SourceCheckVerdict;
  rationale: string;                // 1-2 sentences, UI language
  quote?: string;                   // kept only when found in the source text
  blockId?: string;                 // set only when quote resolves to exactly one note block
  quoteLocation?: SourceQuoteLocation; // PDF page or Word paragraph; set only when the quote's position is unambiguous
  passageNotFound?: string; // new-format pages only: the passage the AI copied for this sentence (marked `|?|` in topicMarkdown) that was not found in the source. Shown to the reader; never affects the verdict
  downgraded?: { from: "supported" | "contradicted"; reason: "no-quote" | "quote-not-found" }; // the model answered `from`, but its quote was missing or not in the source. The verdict is then "unclear", or "supported" when the passage kept for the sentence backed it instead
  missingReason?: SourceMissingReason;
  sourceTextOrigin?: "stored" | "refetched" | "extracted";
  sourceTextHash?: string;          // "sha256:<hex>" of the exact source text read for the check; set only when the source text could be read (never on "source-missing"). Recorded only
  statement?: string;               // the sentence checked (topics only; a claim's whole body is
                                     // the statement, so claims never set this)
  statementBlockId?: string;        // the topic block statement came from, when statement is set
};

type SourceCheckProfile = {
  verdict: SourceCheckVerdict;      // aggregate of entries[], priority order below
  entries: SourceCheckEntry[];
  checkedAt: string;                // ISO 8601
  checkedBy: string;                // model id used, or "local" when no LLM call was made
  claimHash: string;                // hash of title+body at check time
  dismissed?: boolean;              // user manually cleared the verdict; re-check drops the flag
};
```

- **Separate lane, single write gate.** `attachSourceCheck()` in
  `src/features/source-check/attach.ts` is the only path that writes
  `wikiMeta.sourceCheck`; it spreads the existing `wikiMeta` and replaces
  only that field, exactly like `attachValidity()` does for `grounding`.
  The claim's `title`, body, `status`, `epistemicStatus` and `grounding`
  are never touched by a source check run.
- **Aggregation is two-level** (`src/features/source-check/aggregate.ts`),
  because a document can have more than one statement (a topic) and a
  statement can cite more than one source (a claim's `derivedFromNotes`,
  or a topic sentence citing several member claims):
  1. **Per statement**, `aggregateVerdict()` reduces that statement's
     `SourceCheckEntry[]` to one verdict, highest priority first:
     `contradicted` > `supported` > `not-in-source` > `unclear` >
     `source-missing`. A single contradicting source always wins even
     when every other source supports the statement, so a conflict is
     never hidden; a single supporting source is enough to ground the
     statement when nothing contradicts it; `source-missing` sits lowest
     because it means no judgment was even attempted for that entry. An
     empty `entries[]` aggregates to `source-missing`.
  2. **Per document**, `aggregateDocumentVerdict()` reduces the
     per-statement verdicts to the one `SourceCheckProfile.verdict`,
     ordered by what needs attention first rather than by the per-source
     order above: `contradicted` > `not-in-source` > `unclear` >
     `source-missing` > `supported`. A claim has exactly one statement,
     so this step is a no-op for claims and the profile verdict is just
     step 1's result; a topic's statements are separate assertions, so
     one statement being `supported` must never mask another statement
     of the same topic being `not-in-source` or worse — a topic is only
     `supported` overall when every one of its statements is.
- **Quote verification is fail-closed.** A `quote` is kept only when it
  appears in the source text that was actually shown to the model, compared
  after NFKC and whitespace collapsing. If that fails, differences that PDF
  extraction leaves behind are ignored too (`src/lib/quote-fold.ts`: spaces
  next to non-ASCII characters, hyphens between two parts of a Latin word, dash and
  Japanese punctuation shapes). Letter case, bracketed numbers and spaces
  between ASCII characters still have to match, because they can change a
  value or a unit. A `supported` or
  `contradicted` verdict that arrives without a verifiable quote is
  downgraded to `unclear` rather than trusted on the model's word alone,
  and `downgraded` records what the model had answered and why it was not
  accepted. A `supported` downgraded for `no-quote` is restored when the passage kept for
  that sentence is found in the source and contains every number of the
  sentence: the passage then serves as the quote and `downgraded` stays. A `quote-not-found` or a downgraded
  `contradicted` is never restored;
  other verdicts simply lose the unverifiable quote and keep their verdict.
  `blockId` is filled in only when the quote is contained by exactly one
  block of the source note — an ambiguous or cross-block match is left
  unset rather than guessed.
- **`quoteLocation` is resolved mechanically, in the same pass that runs
  the check, from the exact source text that judgment used** — never
  written by the model, and never allowed to influence the verdict. It is
  set only when the quote's position is unambiguous: for `pdf` sources it
  is the page (or page range) from the extractor's own page boundaries;
  for `document` (Word) sources it is the paragraph, counted over blocks
  separated by a blank line; every other source kind (`note`, `url`,
  `memo`, `claim`, `chat`, `unknown`) never sets it. When the same quoted
  text appears more than once at different positions, no location is
  recorded rather than guessed.
- **`sourceTextHash`** is the SHA-256 (`"sha256:<hex>"`, the same blob-hash
  utility) of the exact source text read for the check — the very string the
  judgment used, with no normalization. It is set only when the source text
  could be read, so `source-missing` entries never carry it. It is never used
  for the judgment. **It is recorded only: the app does not currently read or
  display this value.**
- **`claimHash`** is a hash of the checked document's `title` + body at the
  moment of checking (`computeClaimHash`, the same SHA-256 blob-hash
  utility team-shared-storage uses) — for a topic this is the whole topic
  body, not just the statements that were checked — so a later mismatch
  against the document's current title+body tells the UI the checked text
  has since changed. The body here is a fixed plain-text fingerprint
  (`claimHashBody` in `src/features/source-check/claim-hash.ts`), not the
  text the check sends to the model: that text keeps superscript /
  subscript and formulas and reads step contents, nested blocks and tables,
  while the fingerprint keeps the original v1 extraction (no tags, formulas
  ignored, links as `[object Object]`, children of a block that has text of
  its own skipped, BlockNote 0.47 table cells read as empty), because
  changing how it is extracted would mark every checked page as changed.
- **`dismissed`** marks a verdict the user manually cleared from the note,
  distinguishing "never checked" (no `sourceCheck` at all) from "checked,
  then deliberately cleared" — the same semantics as `grounding.validity.dismissed`
  (§3.7). A re-run of source check replaces the whole profile, dropping
  the flag.
- **Body-rewriting operations drop it.** `mergeIntoWikiDocument`,
  `rewriteAndMerge`, and `rebuildSourceBackedWikiDocument`
  (`src/features/wiki/wiki-service.ts`) all rewrite `pages[0].blocks`, so
  each calls `attachSourceCheck(doc, undefined)` to drop a stale
  `sourceCheck` rather than let an outdated judgment survive a body it no
  longer describes.
- **`WikiMetaSummary.sourceCheckVerdict`** mirrors the minimal slice
  (`verdict`, `dismissed`, `claimHash`) into the runtime index, the same
  way `groundingValidity` does — `INDEX_SCHEMA_VERSION` does **not** bump,
  since the mirror is not persisted into `NoteIndexEntry`. This mirror is
  also the sole input to two UI-side readers: `pickNextUncheckedSource`
  (auto source check picks the first claim/topic whose mirror is absent)
  and `isNeedsReviewVerdict` / `buildNeedsReviewList` (the upkeep view's
  needs-review list and the Knowledge list's "Needs review only" filter
  treat `verdict` in `{"contradicted", "not-in-source"}` with `dismissed`
  falsy as needing attention) — see [ARCHITECTURE.md
  §3.3](./ARCHITECTURE.md) for both.

Chat-derived claims (`derivedFromNotes` referencing a `chat:` id) have no
reference key back to the original conversation, so they are always
recorded as `source-missing` / `no-reference` without an LLM call. Two
more cases are recorded the same way, also without an LLM call: a claim
adopted from a Cmd-K answer (`missingReason: "ai-answer"`) — the answer
text itself is never stored, so comparing it against the note where it
was shown would wrongly read as "not in source" — and a claim or topic
sentence with no source to check at all (`missingReason: "not-recorded"`:
an empty `derivedFromNotes`, or a topic block that cites no member
claim). See [ARCHITECTURE.md §3.3](./ARCHITECTURE.md) for how the
original text is retrieved per source kind, how a topic is split into
statements, and how a check run is executed.

### 3.9 Judgment, rule and observation frames

Why: a field notebook records four kinds of thought — **observation →
interpretation → rule (a general statement) → decision**. Keeping them as
structure on the Claim lets a machine list "observations that contradict a
rule" and "decisions that diverged on the same observation", while a person
only reads and decides. The structure lives on the Knowledge page's
`wikiMeta`, not in the note: the note stays free text, and the Ingester picks
the structure out of it the same way it picks `rebuttalConditions` or
`backing`. All fields are optional and additive.

```ts
type StatementForm = "instance" | "general";   // wikiMeta.statementForm (Claim only)

type FrameValue = {
  item: string;                 // item name, in the source's own words. Must occur in `span`
  itemIri?: string;             // quantity-kind IRI (Asterism / QUDT). A receiving slot; may be empty
  comparator?: "eq" | "lt" | "gt" | "le" | "ge" | "increases" | "decreases" | "present" | "absent";
  value?: string | number;      // a string value must occur in `span`
  unit?: string;
  span: string;                 // the passage in the source (required; must occur in the source)
};

type DecisionFrame = {
  triggerClaimIds: string[];      // observation / interpretation Claims that prompted it (may be empty)
  action: string;                 // what was decided — a verbatim quote, never a summary
  rationale: string | null;       // why — a verbatim quote, or null
  rationaleBy?: "human" | "extracted";  // "human": typed by a person (kept by mergeFrame); undefined = extracted
  rationaleRuleIds?: string[];    // general Claims / Atoms the rationale leans on
  outcomeClaimIds?: string[];     // later observation Claims (ids only — no values)
  outcomeAssessment?: "confirmed" | "refuted" | "inconclusive" | null;  // set by a person
  reviewState: "extracted" | "inferred" | "confirmed";
  inferredFields?: ("trigger" | "rationaleRuleIds")[];
};

type RuleFrame = {               // statementForm: "general" (Claim; Atom later)
  conditions: FrameValue[];
  consequences: FrameValue[];    // same shape as conditions, so a query can compare both sides
  mechanism?: string;            // verbatim quote
  reviewState: "extracted" | "inferred" | "confirmed";
};

type ObservationFrame = {        // statementForm: "instance" and an observation Claim
  featureOfInterest?: string;    // the object observed (a sample name, …), in the source's words
  conditions?: FrameValue[];     // what this observation was made under, as the Claim itself states it
  results: FrameValue[];         // quantity observed and its value
  reviewState: "extracted" | "inferred" | "confirmed";
};

type AsterismLink = {
  typeSlug?: string;             // a term the user set in Settings (see below)
  typeSlugBy?: "auto" | "human"; // who set typeSlug; "human" is never overwritten
  evidenceIris?: string[];       // IRIs of facts in an external graph that back this statement
};
```

`observationFrame.conditions` has the same shape as `ruleFrame.conditions`, so a
rule's conditions can be set beside an observation's conditions, and a rule's
consequences beside its results. It holds only the conditions the Claim itself
states ("at 92 °C, the cup measured 1.35%"); the settings of the whole
procedure belong in `procedureContext`. The field is optional (the key is
absent when there is none), so existing data is unchanged.

`ruleFrame.conditions` / `consequences` and `observationFrame.results` share
`FrameValue` on purpose: a rule violation is a comparison between the two,
so both sides need the same shape. `procedureContext.keyParameters` is a
different thing and stays separate — it holds the procedural conditions a
Claim depends on, whereas a frame holds the content of the statement itself.

A `ruleFrame` is kept only when **both** `conditions` and `consequences` have
at least one item after verification. A frame with one side empty is not a
"condition → consequence" that can be lined up with another, so the parser
drops it (in a measurement on 2026-11-30, one-sided frames were mostly
definitions and feature descriptions pressed into the shape). The rule applies
to what the parser accepts from now on; one-sided frames stored before it are
not rewritten.

#### Quote-verification rule

Every free-text field (`action`, `rationale`, `mechanism`, `FrameValue.span`)
is a **verbatim quote of the source**. The parser checks each one against the
source text (the note content at ingest) and discards what it cannot find —
the same spirit as the "Do NOT invent" defaults in §3.6 (Honesty defaults).

- **Matching.** Both sides are normalized per source (NFKC, whitespace
  removed, commas removed, full stops unified) and compared by substring.
  Exact match would drop too much to harmless copy slips; a quote that
  differs from the source only by a comma is one of them. With several sources, each is checked
  **separately** — concatenating them could produce a false match at the seam.
- **On failure.** `rationale` → `null`. `action` → the whole `decisionFrame`
  is dropped (it is not a decision without an action). `span` → that one
  `FrameValue` is dropped.
- **Inside the span.** `item`, a string `value` and `unit` must occur in the
  `span` (and so in the source). One exception for `item`: when the source
  sentence leaves the quantity unnamed ("this time 0.4 mm was used"), an
  `item` that is not in the span is kept if the `value` is in the span and
  the `item` occurs somewhere in the same sources. `comparator` is **not** checked — a direction
  ("increases" / "decreases") cannot be matched against text. A person
  confirms the direction.
- **Minimum length.** Quotes shorter than 6 characters (after normalization)
  are too short to verify and are dropped (a bare "S" would match almost
  anywhere): that field, or that item, is discarded. `item` / `value` /
  `unit` have no minimum length; they are checked within the span.
- **Units are case-sensitive.** Unlike the other fields, `unit` is matched
  without lower-casing (only NFKC and whitespace are absorbed), because case
  changes the meaning (`mK` vs `MK`). A unit whose case differs from the
  span drops the item.
- **`featureOfInterest`.** It is often a short word such as a sample name, so
  like `item` / `value` / `unit` it is checked with no minimum length. Unlike
  them, it must occur in the source text itself, not within a span.
- **Identity.** A `rationale` equal to `action`, or contained in it, is not a
  rationale and becomes `null`.
- **Visible.** The number of frames dropped is returned as `droppedFrames` in
  the ingest response and shown to the user. It is transport-only and is not
  written to `WikiMeta`. Only the unverifiable metadata is dropped; the
  Claim itself is kept.

#### Numeric values

A string `FrameValue.value` is split into a number and a unit **after** the
quote check, by fixed rules only; the LLM never converts a number.

- Only plain forms are split: an optional comparison sign (`<` `>` `<=` `>=`,
  `≤` `≥`), a number (full-width digits, thousands commas and exponents
  allowed), then an optional unit. The unit keeps its original notation.
- Anything ambiguous stays a string: ranges, approximations (`約`, `~`, `±`),
  dates, times, words such as "or more", thousands groups starting with `0`
  (`0,500`), or a unit over 24 characters.
- The unit must be one short token from a fixed allow-list of measurement
  units (SI symbols such as `K` `mK` `kPa` `eV`, `%` `℃` `°C` `wt%`, compound
  forms such as `m/s` or `m²`, and a few Japanese units such as 秒 / 週).
  Matching is case-sensitive (`mK` is not `MK`). Any other word (dates, times,
  eras, "plus", "N/A", approximation or bound words) keeps the whole value as a
  string. A letter unit glued to the number without a space (`316L`, `3D`,
  `13C`) is a grade or isotope and stays a string. Calendar and ordinal words
  (年 月 日 時 度 回) are not units.
- A unit that disagrees with the given `unit` (case-sensitive), or a sign that disagrees with a
  `comparator` other than `eq` (a matching comparator is fine), leaves the
  value as a string.
- The export follows the stored type as is.

#### State values

A string `FrameValue.value` that is still a string after the numeric split is
reduced to a stem plus `present` / `absent` by fixed rules, in Japanese only.

- Only plain forms are reduced: "-suru" verbs (`分解する` `分解した` `分解しない`
  `分解していない`), occurrence words (`析出が見られた` `亀裂は生じなかった`), and
  presence words (`変化あり` `変化なし`). When in doubt the value stays as is
  (degree or part modifiers, bare verbs such as `割れた`, polite or double
  negations, conditions, digits).
- The stem is always a substring of the original value (quote-check invariant)
  and consists only of kanji, katakana and ASCII letters (no hiragana, so no
  particles or clauses remain in it).
- `comparator` becomes `present` / `absent` when it was unset or `eq`; an equal
  `present` / `absent` keeps it; a conflicting one, `increases`, `decreases`,
  `lt` etc., or a value with `unit` is left as is.
- Purpose: Asterism's violation check matches rule and observation by stem and
  `present` / `absent`, so `分解する` (rule) and `分解した` (observation) agree.

#### `reviewState`

| Value | Meaning |
|---|---|
| `extracted` | Taken directly from the source text |
| `inferred` | Inferred from surrounding records (for example a trigger guessed from order of appearance). Shown as awaiting review; excluded by default from any export to an external graph |
| `confirmed` | Confirmed by a person |

`inferredFields` names which parts of a `decisionFrame` were inferred.

#### Outcome and assessment

`outcomeClaimIds` points at later observation Claims **by id** and carries no
values. Copying the result onto the decision would put one fact in two places,
and when one copy is edited there is no way to tell which is right.
"Was the decision right" is a judgment, not a value, so it is a separate
`outcomeAssessment` that only a person sets. To explain the assessment, write
another interpretation Claim that cites the decision; there is no free-text
assessment field on the frame.

#### Rationale prompt

A decision Claim whose `decisionFrame.rationale` is `null` (the source never
stated a reason) can be completed by the person who made the decision. The
prompt targets only a decision Claim with `rationale: null` that has at least
one **regular note** among its sources (a note id without a prefix; Claims
derived only from `pdf:` / `document:` / `url:` / `chat:` / `memo:` sources are
skipped, because there is no note to append to).

Flow:

1. When an ingest finishes (note, material or chat path), the completion toast
   shows one extra line, "N decisions have no stated reason", with a "Write the
   reason" button. The toast itself holds no input.
2. The button opens a separate `DecisionRationalePrompt` panel: the Claim title,
   the quoted `action`, and a one-line input. Closing it writes nothing. The
   same panel opens from the "Structure" section of a Claim page.
3. On submit, one paragraph block, `Reason for the decision (<Claim title>):
   <input>` (localized), is appended to the **end of the source note**: the note
   the ingest started from, or else the first regular note in
   `derivedFromNotes`. If that note is the active document the block is inserted
   through the editor (writing the file directly would race with unsaved edits);
   otherwise the note is loaded, the paragraph appended, a `human_edit` revision
   recorded explicitly and the note saved, so provenance is recorded as for any
   edit. An editor that is no longer mounted counts as "not active".
4. In the same step the Claim side is written: a version is taken with
   `takeSnapshot(..., origin: "frame_backfill", force: true)`, then
   `decisionFrame.rationale` is set to **the input as typed**, and the page is
   saved without an `activityType`.

Writing a reason does not review the rest of the frame, so `reviewState` is
never changed by it (an `extracted` frame stays `extracted`, an `inferred` frame
stays `inferred` and keeps its "Confirm" button). Instead the reason itself is
marked `rationaleBy: "human"`, and `mergeFrame` keeps a human reason on
regenerate / merge / backfill whatever the incoming frame carries (including
`rationale: null`).

The text never passes through an LLM, so the quote-verification rule above
holds by construction: the rationale is a person's own sentence, and the same
sentence now exists in the note. Short answers are stored as they are. If the
Claim side fails after the note was appended, the person sees an error and may
resubmit; the paragraph already appended is remembered for the session and is
not appended a second time. Submissions are processed one at a time so two rows
targeting the same note cannot overwrite each other.

Setting `outcomeAssessment` (confirmed / refuted / inconclusive) and pressing
"Confirm" on an `inferred` frame are explicit human actions on the Claim page.
They are saved without taking a version and without an `activityType`.

#### Bulk rebuild (backfill)

The "Rebuild claim structure" item in the Claims list "..." menu fills frames on
existing Claims. It never runs on update or startup; a confirmation dialog shows
the target count and the model first.

- **Targets.** `kind: "claim"`, and (`claimRole` includes `decision` or
  `level: "principle"`), and no frame yet (`!hasFrames`). Claims in the trash or
  archive are excluded (from targets and from siblings). Zero targets: a notice, nothing runs.
- **Route.** `POST /api/wiki/frames`. Request: `{ sources: {id, title, content}[],
  claims: {id, title, body, claimRole?, level?, epistemicStatus?, siblingTitles: {title, id}[]}[],
  model?, language? }`. Response: `{ frames: {id, statementForm?, decisionFrame?,
  ruleFrame?, observationFrame?}[], droppedFrames, truncatedSources, tokenUsage?, model? }`.
  Parsing and quote verification are the ingest ones; ids not in the request are dropped.
- **Size.** Each source is cut at `FRAME_SOURCE_MAX_CHARS = 40_000`; the ids of cut
  sources come back in `truncatedSources` and are listed in the result dialog
  (a quote inside the cut range is dropped, never silently).
- **Sources.** Taken from `derivedFromNotes` minus wiki ids and read with
  `resolveSourceText`; cached in memory (`Map<sourceId, text>`) for one run so a
  source is fetched once. Siblings (`siblingTitles`) are other Claims sharing a
  source, at most 50. A Claim with no readable source is skipped.
- **Order.** One Claim at a time: version (`frame_backfill`, `force`) -> `mergeFrame`
  -> save without `activityType`. A save that returns false is retried (300 ms x 3). A failure
  is recorded and the run continues. The body is untouched.
  The Claim is re-read right after the model call and before the version/save, so
  an edit made while waiting is not overwritten; only the frame fields of `wikiMeta`
  are replaced. The ingest toast's Stop button aborts the in-flight call and
  skips the rest.
- **Result.** The completion toast has a "Details" button that opens the result
  dialog; it can also be reopened from "View last result" in the Claims list "..." menu.
- **`reviewState`.** A `decisionFrame` whose `triggerClaimIds` resolved against
  siblings is `inferred` with `inferredFields: ["trigger"]` (the link is inferred
  from position in the source, not from extraction context); otherwise
  `extracted`. `ruleFrame` / `observationFrame` are `extracted`. A verified
  rationale gets `rationaleBy: "extracted"`.
- **Skip reasons** shown in the result dialog: `no-sources`, `deleted`, `empty`,
  `unreadable`, `unsupported-kind`, `not-loaded`, `open-in-editor` (the Claim is open
  in the editor, whose autosave would overwrite the new frame), and `no-frame` (the model found
  nothing quotable; no version is taken).

#### Carry-over on regenerate / merge / backfill

One pure function, `mergeFrame(existing, incoming)`
(`src/features/wiki/merge-frame.ts`), replaces frames on every path that
rewrites a page's `wikiMeta`: regenerate, merge and backfill.

| # | Rule |
|---|---|
| a | `asterism`, `decisionFrame.outcomeClaimIds` and `outcomeAssessment` always keep the existing value (a person sets them). A `decisionFrame.rationale` with `rationaleBy: "human"` is kept too (with `rationaleBy`), whatever `incoming` carries |
| b | If the existing frame is `confirmed`, `incoming` fills only fields that are null / empty there (for example `rationale`); `reviewState` stays `confirmed` |
| c | Id arrays (`triggerClaimIds`, `rationaleRuleIds`) keep the existing value when `incoming` is empty (regenerate cannot resolve titles to ids, so it returns them empty) |
| d | `extracted` beats `inferred`; an `inferred` incoming never overwrites an `extracted` existing; on equal states, `incoming` wins |
| e | If the existing `decisionFrame` is `confirmed` and the incoming `claimRole` lacks `decision`, `decision` is put back in `claimRole` (a person's confirmation outranks re-extraction) |
| f | If there is no existing frame and `incoming` has one, it is copied in; `statementForm` is treated the same way |

#### `asterism` (receiving slots)

**Linking is opt-in.** Graphium and Asterism work independently, so the whole
integration sits behind the setting `features.asterism` (Settings → AI,
"Connect with Asterism"). It is **off by default, including for existing
users** (a missing key is normalized to off). While it is off, the Settings
receiving-slot section, the "Asterism" block on the Claim page, the export menu
item and the automatic type assignment are all disabled. Data already written to
`wikiMeta.asterism` is left as is. The frame structure itself (and "Rebuild claim
structure") does not depend on this setting.

`wikiMeta.asterism` holds `typeSlug` (the term for what kind of statement this
is), `typeSlugBy` (who set it) and `evidenceIris` (IRIs of facts in an external
graph, typically pasted by the user). Graphium keeps no vocabulary of its
own: the terms default to Asterism's recommended values (`sv:` `interpretation` /
`rule` / `judgment`, and `sosa:Observation` for observation), and a person can change
them in Settings → AI → "Advanced settings" (a "Restore recommended values" button
resets them). Settings: `asterism.vocabBaseIri`, `asterism.typeSlugs { observation,
interpretation, rule, judgment }`; a missing key falls back to the recommended value,
an explicitly emptied field stays empty, and values are trimmed on load. The link
toggle `features.asterism` itself stays off by default. If every term is
empty, `wikiMeta.asterism` is not written (and an auto-assigned one is removed
on recompute unless `evidenceIris` remain).

A configured term is one of three forms. `classifyVocabTerm` tells them apart
now; expansion to a full IRI (CURIE → IRI, `vocabBaseIri + slug`) happens when
the flat JSON export is built (see "Export to Asterism" below). `typeSlug` stores
the trimmed term as written:

| Value | Treated as |
|---|---|
| `http://…` / `https://…` | A full IRI, used as is |
| `prefix:local` (contains `:`) | A CURIE; expanded with a known prefix (sosa / prov / qudt / sv) |
| Anything else (ASCII slug) | `vocabBaseIri + slug` |

A value with whitespace, or a slug with non-ASCII characters, counts as empty
and is never assigned.

The type is assigned automatically from the Claim (`resolveAsterismTypeSlug`).
Rows are checked top to bottom; the first matching row decides, and if its term
is empty nothing is assigned (it does not fall through to the next row):

| Condition | `typeSlugs` key |
|---|---|
| `claimRole` includes `decision` | `judgment` |
| `statementForm: general` | `rule` |
| `claimRole` includes `interpretation`, or `epistemicStatus` is `interpretation` / `speculation` | `interpretation` |
| `statementForm: instance` and `epistemicStatus: observation` | `observation` |
| otherwise | not assigned |

`applyAsterismDefaults` runs on three paths: a newly created Claim
(`buildWikiDocument`), frame backfill, and regenerate (after `mergeFrame`). Only
`kind: "claim"` is touched.

- An entry with `typeSlugBy: "human"` is never changed, including "none"
  (`typeSlug` empty). A person sets it from the "Asterism" block of the
  structure section on the Claim page (shown for any Claim that has an
  `asterism` or whenever at least one term is set in Settings, even without a
  frame, so a type can be set by hand and evidence entered); "Back to auto" recomputes it and sets
  `typeSlugBy: "auto"`. If nothing is left (no type, no evidence), `asterism`
  is removed rather than left empty.
- Otherwise (no value, or `"auto"`) the type is recomputed and marked `"auto"`.
- `evidenceIris` is always kept. The Claim page takes one IRI per line (full IRI
  or CURIE); blank lines and duplicates are dropped and the number of rejected
  lines is shown.
- **Changing Settings does not rewrite existing Claims.** The new terms take
  effect when a Claim is next regenerated (or backfilled, for the Claims that
  backfill targets: decisions without frames). Use "Back to auto" on the Claim
  page to recompute a single entry.

#### Export to Asterism (flat JSON bundle)

Asterism ingests only declarative flat data (CSV / JSON, mapped by RML), not
Turtle or JSON-LD. Its mapping cannot take the class from a per-row column, cannot
build an IRI per array element, and loses the item/value pairing when a nested
array is split into columns. So the export is a **bundle of JSON files**: one file
per Claim type, and one-row-per-term child files for the nested parts. The
Asterism side registers each file as its own dataset, so one file means one kind.
It is separate from the PROV-JSON-LD export (§2.7 and ARCHITECTURE.md §3.2): the Asterism bundle is flat JSON for RML, the PROV export is a graph.
The column names are the contract: the RML mapping refers to them.
A Claim or Topic whose `derivedFromNotes` holds a `conversation:` id (§2.7) is never
exported: `buildAsterismBundle` skips it with reason `conversation-source`, since a
conversation holds the person's own judgments and names as they were said.

`buildAsterismBundle` (`src/features/wiki/asterism-export.ts`) is a pure function
shared by the in-app export and the MCP tool `export_asterism_claims`;
`serializeAsterismBundle` turns each file into 2-space JSON. `snake_case` keys.
**No key is ever omitted**: every row of every Claim file carries the same key
set in the same fixed order, and every child row carries all its keys (an RML
mapping stops when a column is absent from every row). An empty array column is
`[]`; any other column with no value is `null`. A file with no rows is not in the bundle.

| File | Rows |
|---|---|
| `judgments.json` | Claims whose `type_term` equals `typeSlugs.judgment` |
| `rules.json` | ... `typeSlugs.rule` |
| `observations.json` | ... `typeSlugs.observation` |
| `interpretations.json` | ... `typeSlugs.interpretation` |
| `untyped.json` | Claims with no type (only with `includeUntyped`) |
| `rule_terms.json` | One row per rule condition / consequence |
| `observation_terms.json` | One row per observation result |
| `observation_condition_terms.json` | One row per observation condition (same columns as `observation_terms.json`; absent when no observation has conditions) |

The file is chosen by **string comparison** of `type_term` with the four terms in
Settings (not the expanded IRI). If one term is set for several types, the first
match wins in the order judgment, rule, interpretation, observation. A typed
Claim whose term matches none of the four is not exported (skip reason
`unknown-type`), even with `includeUntyped`; empty settings terms never match.

**Claim files (all five share these columns, in this order).** No nested
objects. Array columns are `[]` when empty; every other column is `null` when
there is no value.

| Column | Type | Meaning |
|---|---|---|
| `id` | string | Claim id (Asterism builds the subject from it: `{claimBaseIri}{id}`) |
| `iri` | string | `asterism.claimBaseIri + id` (always present) |
| `source_url` | string | URL that opens the Claim in Graphium: `<noteUrlBase>#knowledge/claim/<id>` (always present, never null). `noteUrlBase` defaults to the public app URL (`https://kumagallium.github.io/Graphium/app/`); a missing trailing `/` is added. In the MCP tool it is `asterism.noteUrlBase` |
| `type` | string \| null | Full type IRI (provenance; see expansion below); `null` if it cannot be expanded or there is no type |
| `type_term` | string \| null | The term as written in `asterism.typeSlug` |
| `title` | string | Claim title |
| `statement_form` | `"instance"` \| `"general"` \| null | `statementForm` |
| `claim_role` | string[] | `claimRole` |
| `epistemic_status` | string \| null | `epistemicStatus` |
| `trigger_iri` | string[] | `decisionFrame.triggerClaimIds` as full IRIs; `[]` when there is none |
| `action` | string \| null | `decisionFrame.action` |
| `rationale` | string \| null | `decisionFrame.rationale` (a quote, or `null`) |
| `rationale_rule_iri` | string[] | `decisionFrame.rationaleRuleIds` as full IRIs |
| `outcome_iri` | string[] | `decisionFrame.outcomeClaimIds` as full IRIs |
| `outcome_assessment` | `"confirmed"` \| `"refuted"` \| `"inconclusive"` \| null | `decisionFrame.outcomeAssessment` |
| `feature_of_interest` | string \| null | `observationFrame.featureOfInterest` (maps to SOSA) |
| `evidence` | string[] | `asterism.evidenceIris`; only elements that are `http(s)` URLs without whitespace are kept |
| `review_state` | `"extracted"` \| `"inferred"` \| `"confirmed"` \| null | The lowest `reviewState` among the three frames (`inferred` < `extracted` < `confirmed`); `null` when the Claim has no frame |
| `source_note` | string[] | `derivedFromNotes`, minus Wiki ids |
| `generated_at` | string \| null | `generatedAt` |
| `exported_at` | string | ISO 8601 time of export (passed in by the caller) |

**Child files.** `position` is 0-based and counts within the parent (and within
the `role`, for rules). Each child row carries its parent's `id` and `iri`, so
Asterism builds a child subject as `{claimBaseIri}{rule_id}/term/{role}/{position}`
(observation terms analogously from `observation_id`). Child rows are written
whenever the Claim has a `ruleFrame` / `observationFrame`, whichever file the
parent row went to. Every key is present in every row, in this order:

| File | Columns |
|---|---|
| `rule_terms.json` | `rule_id`, `rule_iri`, `role` (`"condition"` \| `"consequence"`), `position`, `item`, `item_iri`, `comparator`, `value_number`, `value_text`, `unit` |
| `observation_terms.json` | `observation_id`, `observation_iri`, `position`, `item`, `item_iri`, `comparator`, `value_number`, `value_text`, `unit` |
| `observation_condition_terms.json` | the same columns as `observation_terms.json`, for `observationFrame.conditions` |

`item_iri`, `comparator`, `value_number`, `value_text` and `unit` are `null` when
absent. The stored `value` is split into two columns so that one column never
mixes types (a numeric column silently drops strings): `value_number` is the value
when it is a finite number, `value_text` is the value when it is a string, and the
other is `null` (both `null` when there is no value). A string that looks like a
number is **not** converted; it stays in `value_text` as stored. `item_iri` is a
QUDT quantitykind IRI; a CURIE such as `quantitykind:Time` is expanded to the full
IRI (a CURIE with an unknown prefix is kept as stored).

**IRIs.** References (`trigger_iri`, `rationale_rule_iri`, `outcome_iri`) are
arrays of full IRIs, `claimBaseIri + <Claim id>`, built even when the referenced
Claim is not in this bundle. `claimBaseIri` is trimmed and must be an `http(s)` URL without whitespace;
a `/` is appended unless it already ends with `/` or `#`.

**`claimBaseIri` is required.** It defaults to
`https://kumagallium.github.io/Graphium/claim/` and can be changed in Settings
(use a real, stable base you control; clearing it disables the export). Without a
valid value (empty, non-http(s), or containing whitespace) nothing is exported: the pure
function returns `{ error: "claim-base-iri-required" }`, the dialog shows a
warning with a link to Settings and disables the button, and the MCP tool
returns an error. Use a real, stable base; reserved domains such as
`example.org` are rejected on the Asterism side.

**What is exported.** `kind: "claim"` pages (and `kind: "topic"` pages when `includeTopics` is on). By default only Claims that
carry a type (`asterism.typeSlug`) and whose `review_state` is not `inferred`:

| Option | Default | Effect |
|---|---|---|
| `includeUntyped` | off | Also export Claims with no type (`untyped.json`, `type: null`) |
| `includeInferred` | off | Also export Claims whose `review_state` is `inferred` |

The MCP tool also takes `ids` to narrow the set. The app shows per-file row
counts and how many Claims are left out.

**Type IRI expansion** (`expandVocabTerm`; fills `type`, which is provenance only):

| Term | `type` |
|---|---|
| Full IRI | As is |
| ASCII slug | `asterism.vocabBaseIri + slug` (`null` if the base is empty) |
| `sv:local` | `asterism.vocabBaseIri + local` |
| `sosa:` / `prov:` / `qudt:` / `quantitykind:` | `http://www.w3.org/ns/sosa/`, `http://www.w3.org/ns/prov#`, `http://qudt.org/schema/qudt/`, `http://qudt.org/vocab/quantitykind/` + local |
| Any other prefix | Not expanded: `type: null` (`type_term` keeps the term) |

**Delivery.** Asterism does not accept ZIP; it ingests individual `.json` files, one
dataset per file. The app therefore writes each file **separately, under the fixed
names above** (`judgments.json`, `rules.json`, ..., no date or prefix). On the web it
calls `downloadBlob` once per file in order (a browser may ask for permission to
download multiple files; the dialog says so). In the desktop app it opens a save
dialog per file; if one is cancelled the rest are skipped and the toast reports how
many were saved. Entry point: the "..." menu of the Claim list, item "Export for
Asterism" (shown only while `features.asterism` is on). Drop the files on Asterism's
dataset screen; each file becomes one kind. The MCP tool does not write files: it returns
`{ files: { <name>: <JSON text> }, counts, skipped }`, or `{ error }`.

**Not exported.**
- `mechanism` stays in Graphium as free text. Asterism has no property for it,
  and mapping it onto another one (e.g. a suspected cause) is the user's call.
- `span` (the quote's position in the source) is Graphium-internal.
- `condition` / `consequence` / `result` are never nested in a Claim row.

`claimBaseIri` is a setting (Settings → AI, shown while linking is on), not a `wikiMeta` field. In the MCP
tool the Asterism settings cannot be read from Node, so `vocabBaseIri`,
`claimBaseIri` and `typeSlugs` are passed as an `asterism` argument (without
`typeSlugs`, every typed Claim is skipped as `unknown-type`). Trashed and
archived claims are not exported (in-app and MCP alike).

The MCP side keeps a ledger of claims already handed to Asterism, `<vault>/appdata/asterism-sent.json`
(`{ version: 1, sent: { <pageId> (a claim or topic id): { datasetId, sentAt, exportedAt } } }`). The tool `mark_asterism_sent`
(`ids`, `datasetId`, optional `exportedAt`) writes it after Asterism's `append_rows` succeeds, and
`export_asterism_claims` with `onlyUnsent: true` leaves those ids out (reported in `skipped` as `already-sent`).
The ledger is taken under the MCP write lock but is not refused while the app runs: the app never reads or
writes it. A broken ledger is never overwritten; both tools stop with an error. `id` in `source_url` is
URI-encoded; a `noteUrlBase` containing `#` or `?` is an error.

With `includeTopics: true` the MCP tool also returns `topics.json` (opt-in; `wikiMeta.kind === "topic"`). Row keys, in order: `id, iri, source_url, title, topic_type, claim_iri, source_note, generated_at, exported_at`. `claim_iri` is `derivedFromClaims` as full IRIs, only for exportable claims (a claim, not trashed/archived, typed unless `includeUntyped`, not `inferred` unless `includeInferred`; judged over all of wiki/ before `ids` / `onlyUnsent` narrow it, so references to claims already sent stay; others are dropped; `[]` if none); `source_url` is `<noteUrlBase>#knowledge/topic/<id>`. The body (`topicMarkdown`) is not exported. Topics ignore `includeUntyped` / `includeInferred`, and `onlyUnsent` applies to them through the same ledger.

#### Index, versions and compatibility

- **`INDEX_SCHEMA_VERSION` does not bump.** Frames are not mirrored into
  `NoteIndexEntry`. `hasFrames` exists only on the runtime mirror
  `WikiMetaSummary` (like `groundingValidity`), so the backfill can find
  its targets without an index rebuild.
- **Backfill takes a version first.** The `"frame_backfill"` origin is taken
  with `force: true` before any write that touches only `wikiMeta`, never the
  body. Writers are the Rationale prompt above and the bulk backfill below.
  `force` is required: the snapshot dedup
  compares the body hash only, so a `wikiMeta`-only change would otherwise
  leave no version (see the `origin` field of `SnapshotMeta` in §2.4).
- **Compatibility.** Additive optional fields only (§8). A build that predates
  frames drops them when it **regenerates** a page, because regenerate rebuilds
  `wikiMeta` and restores only `derivedFromNotes` / `derivedFromChats` /
  `generatedBy`; the body is untouched and a later backfill brings the frames
  back. Merge and ordinary saves keep the fields on older builds too. Update
  every device that syncs the vault.

## 4. Skill documents

A "Skill" is a prompt template, also stored as a `GraphiumDocument` with
`source: "skill"`.

```ts
type SkillMeta = {
  description: string;            // one-line summary
  availableForIngest: boolean;    // legacy switch: read only when `purposes` is absent
  purposes?: SkillPurpose[];      // where the skill applies (see below)
  createdAt: string;
  systemSkillId?: string;         // identifier for built-in skills (cannot be deleted)
  language?: "ja" | "en" | "ko";  // restrict to a generation language
  systemSkillVersion?: number;    // last synced built-in default version
  defaultPromptHash?: string;     // normalized hash of that default prompt (edit detection)
};

type SkillPurpose = "chat" | "knowledge" | "procedure" | "summary" | "handwriting";
```

`purposes` says which AI processes the skill's text is appended to
(`src/features/skill/skill-purpose.ts`): AI chat, knowledge generation,
procedure extraction, recording summaries, handwriting reading.

- When `purposes` is present it is authoritative. An empty array means the
  skill applies nowhere. Unknown values are dropped on read.
- When it is absent (a skill saved before the field existed, including the
  two built-in voice skills), `availableForIngest` decides: `true` means chat
  and knowledge, `false` means nowhere. Processes that began taking skills
  after the field was added (topic generation, claims from sources) skip such
  a skill until it is saved again with `purposes`.
- When Graphium writes `purposes`, it also writes `availableForIngest` as
  "`purposes` contains `chat` or `knowledge`", so a build that predates the
  field does not apply a procedure-only skill to chat.
- The Knowledge Schema has no `purposes`; it is always passed as a separate
  instruction.
- Adding the field needs no migration. The field is optional, and it is
  listed in `KNOWN_SKILL_META_KEYS`.

`GraphiumDocument.generatedBy.skills` holds the titles of the skills that were
passed when a procedure note or plan note was generated. It is absent when no
skill was used. A shared copy drops the field, and `wikiMeta.skillsUsed` with it
(`stripLocalRecords`, §7.1): skills are local documents and are not shared.

Skills inherit storage / index treatment from notes; the `source` field
discriminates them downstream.

### 4.1 Built-in default versioning

Each built-in skill definition (`SystemSkillDefinition`) carries a
`version` number that is bumped whenever its shipped prompt changes. On
startup the app compares it with `skillMeta.systemSkillVersion`:

| Condition | Action |
|---|---|
| document has no version info (pre-versioning) | write current version + hash into `skillMeta`, leave content untouched |
| stored version ≥ shipped version | nothing |
| shipped version newer, prompt hash matches `defaultPromptHash` (never edited) | auto-update the prompt body to the new default |
| shipped version newer, hash differs (user edited) | show an "update available" badge; content is only replaced when the user hits *Reset to default* |

Edit detection hashes a normalized prompt (whitespace / blank lines
ignored) extracted through the same markdown ⇄ block pipeline on both
sides, so editor round-trips do not produce false "edited" states.
The extraction writes links as `[text](URL)`, inline formulas as `$ … $`
and superscript / subscript as `<sup>` / `<sub>`, so adding a formula or
a link, or turning text into superscript, counts as an edit. Plain text,
bold and code — everything the shipped defaults contain — extract the
same way they always have. `defaultPromptHash` is written into each
document when it is created or synced, so changing how that text is
extracted would turn every untouched built-in skill into an edited one
and stop its auto-updates; a unit test pins the hashes of the shipped
defaults for that reason.
Auto-update and *Reset to default* both append a `skill_default_update`
activity to the document provenance chain instead of discarding it.

What each replacement rewrites, among the fields the build knows (all three
also set `modifiedAt` to the time of the replacement and append their activity
to the provenance chain):

| Replacement | Takes the shipped default's value | Kept from the stored skill |
|---|---|---|
| Startup auto-update | the first page, except its `id` and title; `skillMeta.systemSkillVersion`, `defaultPromptHash`, `language` | everything else: title, the first page's `id`, the rest of `skillMeta` (`description`, `availableForIngest`, `createdAt`), `createdAt`, the provenance chain, `version`, the other top-level fields |
| *Reset to default* | the whole document | `createdAt`, the provenance chain, `skillMeta.createdAt`, and `version` when the stored number is the higher one (§8) |
| Knowledge Schema language switch (§2, "Knowledge Schema system Skill") | title, the first page, `skillMeta` | `skillMeta.createdAt`, `createdAt`, the provenance chain, `version`, the other top-level fields |

None of the three removes what the build does not know: fields it has never
heard of (top-level, first-page, under `skillMeta`), pages after the first and a
`version` above its own stay in the file (§8, "Fields a build does not know").
The functions that build the replaced document are in
`src/features/skill/system-skill-replace.ts`.

## 5. The navigation index: `GraphiumIndex`

A single JSON file aggregates the metadata of every note, Wiki document,
and Skill. It powers the left-nav list, search, back-link computation,
and label filters.

The media index and the memo (captures) index are also shaped when read: a
field whose type does not match is removed or replaced with an empty value,
items that cannot be referred to (not an object, or without an id / `fileId`)
are dropped, and unknown fields are kept.

When an index entry is built or read back, each field is shaped to its
declared type and fields whose type does not match are dropped (the process
index in §5.3 does the same).

```ts
type GraphiumIndex = {
  version: number;     // INDEX_SCHEMA_VERSION
  updatedAt: string;
  notes: NoteIndexEntry[];
};

type NoteIndexEntry = {
  noteId: string;
  title: string;
  modifiedAt: string;   // the note's own modifiedAt (v30), else the storage file's modified time
  fileModifiedAt?: string; // the storage file's modified time when the entry was built (v30);
                           // staleness check only — never shown or sorted. Absent → modifiedAt.
                           // Wiki entries are re-read only when the file is newer than this;
                           // a Wiki entry without it (carried over a version bump) is always re-read
  createdAt: string;    // the note's own createdAt (v29), else the file's created time
  // v40: for each local calendar day a person changed the note, the last save time
  // that day (oldest first). Read from documentProvenance: revisions whose activity
  // is a human one (isHumanActivityType). Absent for knowledge pages (source "ai")
  // and for notes with no human revision.
  editedAt?: string[];

  headings: { blockId: string; text: string; level: 2 | 3 }[];
  steps?: { blockId: string; text: string }[];   // step container titles (v23)
  // v32: every checkListItem in the block tree, in document order (inside
  //   steps, columns and nested items too). `text` is plain (a link yields
  //   its text); `links` keeps the hrefs so an assistant can match an item
  //   against an external task tool. No due date, owner or priority — the
  //   index records what is written, it does not track tasks.
  //   Absent on notes without a checklist.
  checklist?: { blockId: string; text: string; checked: boolean; links?: string[] }[];
  labels:   { blockId: string; label: string; preview: string }[];
  outgoingLinks: {
    targetNoteId: string;
    targetBlockId?: string;
    layer: "prov" | "knowledge";
    via?: "noteLink";   // v33: set on links that come from doc.noteLinks, which may be
                         // a derivation or a connection (§2 "Derivation vs connection")
  }[];
  derivedFromNoteId?: string;  // v33: mirror of doc.derivedFromNoteId
  templateFrom?: { kind: "official" | "user" | "shared"; id: string };  // v34: mirror of doc.templateFrom
  hasRecording?: true;  // v35: set when the body has a recorded transcript block (meetingTranscript with a fileId or recordingId)
                                                                          // (sharedId → shared, userTemplateId → user,
                                                                          // officialTemplateId → official); id only

  source?: "human" | "ai" | "skill";
  wikiKind?: WikiKind;
  author?: string;
  model?: string;
  derivedFromNotes?: string[];      // for source === "ai" only
  derivedFromClaims?: string[];     // topic / atom only: member Claim ids (v31)

  // v26: mirrors GraphiumDocument.importSource.contentHash. Lets intake's
  //   note-dedupe recognize "the same file re-imported" by scanning the
  //   index alone (no per-candidate doc read), and by content rather than
  //   by filename — a renamed file still matches. Absent on notes not
  //   created through intake, or on pre-v26 notes until reindexed.
  importSourceHash?: string;

  inlineLabels?: {
    blockId: string;
    label: "material" | "tool" | "attribute" | "output";
    text: string;
    entityId: string;
  }[];

  deletedAt?: string;               // trashed timestamp (user intent)
  archivedAt?: string;              // archived timestamp (user retire OR system retention)

  // Phase 1 semantic types — mirrored from wikiMeta for fast list-view filtering
  claimRole?: ClaimRole[];
  atomType?: AtomType;
  synthesisMode?: SynthesisMode;
  hypothesisStatus?: HypothesisStatus;

  // Phase η: epistemic provenance — mirrored from wikiMeta.epistemicStatus
  // (low → high: speculation < interpretation < observation < established).
  // Atomizer propagates the LOWEST status from source Claims to the Atom,
  // so a single speculation Claim cannot pass as established knowledge
  // through the Atom layer.
  epistemicStatus?: EpistemicStatus;

  // Phase γ: Toulmin extension — mirrored from wikiMeta.
  //   rebuttalConditions: Claim and Atom. Conditions under which the Claim
  //                       breaks down. Atom only carries those that 2+ source
  //                       Claims share (Atomizer propagation rule).
  //   backing:            Claim only. Grounding of the Warrant (textbook /
  //                       external paper / internal Claim).
  //   modalQualifier:     Claim only. User-facing certainty
  //                       (necessarily / probably / possibly / rarely).
  rebuttalConditions?: string[];
  backing?: BackingEntry[];
  modalQualifier?: ModalQualifier;

  // Phase δ (v17): Atom-to-Atom dimensional relations — mirrored from
  //   wikiMeta.relatedAtoms. 0–3 entries, used by list views to badge
  //   "Atoms with relations" and by downstream tooling to prioritise
  //   analogical / dialectic pairings.
  relatedAtoms?: AtomRelation[];

  // Legacy synthesis theme mirror. Preserved on existing synthesis
  //   docs for back-compat and UI grouping. New Cmd-K Composer
  //   authoring does not populate it.
  theme?: string;

  // v21: user-assigned context labels — mirrored from
  //   GraphiumDocument.noteContexts (normalised: trimmed, de-duped
  //   case-insensitively). Note-level free-form categories the user attaches
  //   by hand; used by the note list for the "Context" column display and the
  //   column-header filter. Orthogonal to PROV labels and to `theme`.
  //   Absent → undefined (treated as "uncategorised").
  //   Folders say nothing about whether a note is a plan (see `kind`).
  noteContexts?: string[];

  // v37: note kind, mirrored from GraphiumDocument.kind — or, for a note
  //   without one, the result of `resolveNoteKind` (the former reserved
  //   "計画" / "plan" / "계획" folder in `noteContexts`). "plan" marks a plan
  //   note whose table rows are operation notes
  //   (`src/features/network-graph/plan-flow.ts`). Absent on Knowledge and
  //   skill pages. Readers go through `isPlanNote(entry)`, which also reads
  //   a pre-v37 entry (no `kind`) by its folders.
  kind?: "plan" | "note";

  // v38: source date, mirrored from GraphiumDocument.sourceDate
  //   ("YYYY" / "YYYY-MM" / "YYYY-MM-DD"). A value that is not in that form
  //   is not mirrored. Drives the note list's "Source date" column and sort,
  //   which falls back to `createdAt` for a note without one (both start
  //   with YYYY-MM-DD, so string order is time order; a year-only date sorts
  //   at the start of its year). The column is shown only when some note in
  //   the list has a source date. The Records view keeps `createdAt` (it is
  //   a log of when things were recorded). Absent → undefined.
  sourceDate?: string;
  // v38: its kind, mirrored from GraphiumDocument.sourceDateKind (only with
  //   a sourceDate).
  sourceDateKind?: "published" | "presented" | "recorded" | "other";
  // v39: the id of the shared entry, mirrored from GraphiumDocument.sharedRef.id
  //   while the note or knowledge page is shared to a shared folder. Absent
  //   when it is not shared, and when the note is shared as a proposal
  //   (`sharedRef.type === "proposal"`: the note itself is not what is
  //   shared). Drives the shared mark next to a title in the note and
  //   knowledge lists and the shared count on a folder in the sidebar
  //   (`collectFolderSource().sharedFolders` → `sharedCountsByFolder`,
  //   counted like the folder's own total: live human notes, a parent
  //   includes its children). It says the local document holds a
  //   `sharedRef`, not that the entry still exists in the folder.
  sharedEntryId?: string;

  // v22: concatenated text read on-device out of the note's images
  //   (collected from page.mediaOcr), newline-joined. Lets a note that only
  //   holds a scanned image be found by the words inside it (searchNotes
  //   includes this field).
  //   Absent → undefined (no image read yet, or none produced text).
  ocrText?: string;

  // Search-only second reading of those images (macOS Vision,
  //   `mediaOcr[*].altText`), newline-joined. Used by searchNotes and the
  //   note list's search; shown only in the image text panel's small
  //   "another reading" box, never as body text. Absent → undefined.
  //   v36. Legacy notes keep `ocrAltText: undefined`.
  ocrAltText?: string;

  // Text of the annotations drawn on the note's images (`page.imageAnnotations`,
  //   text items) and on its charts (`config.annotations` of `chart` blocks,
  //   text items), newline-joined, in that order. Used by the note list's
  //   search only; never shown as body text and not written to copies or
  //   exports. Arrows, rectangles and ellipses carry no text and add nothing.
  //   Read through the annotation sanitizers, capped at 100,000 characters.
  //   Absent → undefined. v41. Legacy notes keep `annotationText: undefined`.
  annotationText?: string;

  // Values computed in the note's calc blocks that leave their block — the
  //   same set that becomes `calcvalue_…` Entities in the PROV graph (§2.3,
  //   "Calculation blocks"): a block's results, values a later calc block
  //   borrows, values written back to a table, values a chart reads.
  //   Intermediate values and function definitions are not listed. `name` is
  //   the variable, `label` the line's trailing comment (omitted when there is
  //   none), `entityId` the Entity id (`calcValueId`). Collected in
  //   `buildIndexEntry` through `calcIndexValuesOf`
  //   (`src/blocks/calc/provenance.ts`), which shares `calcOutflowOf` with the
  //   generator so the two never disagree. Read by `find_notes_using` /
  //   `list_entities` as the kind `calculated`. Absent when the note has no
  //   calc block with a value to export. v42.
  calcValues?: {
    blockId: string;
    name: string;
    label?: string;
    entityId: string;
  }[];
};
```

### 5.1 `INDEX_SCHEMA_VERSION`

Defined in `src/features/navigation/index-file.ts`. Currently **43**.
Bumping rules:

| Version | Change |
|---|---|
| **4** | Added `source`, `wikiKind`. |
| **5** | Added `author`, `model`. |
| **6** | Labels normalized to internal keys (`procedure` / `material` / …). |
| **8** | Added `inlineLabelTypes` for label-filter UI (Phase D-3-α). |
| **9** | Replaced `inlineLabelTypes` with `inlineLabels` (richer, includes `text` and `entityId`). |
| **10** | Added `deletedAt` for trash. |
| **11** | Added `atom` to `WikiKind`. |
| **12** | Added `archivedAt` for soft-archive on auto-merge (preserves references that would otherwise dangle). |
| **13** | Added `claimRole` / `atomType` / `synthesisMode` / `hypothesisStatus` mirrors from `wikiMeta` (Phase 1 semantic types). |
| **14** | Renamed `WikiKind` value `"concept"` to `"claim"`. The on-disk migration (`migrateConceptKindToClaim` in `document-migration.ts`) also moves `derivedFromConcepts` → `derivedFromClaims` and `conceptRole` → `claimRole` in `wikiMeta`. |
| **15** | Added `epistemicStatus` (`speculation` / `interpretation` / `observation` / `established`) mirror from `wikiMeta` (Phase η). Existing entries are missing the field; `ensureIndex` rebuilds the index on the bump so Ingester / Atomizer outputs from this point forward populate it. The downstream Atomizer enforces lowest-status inheritance and the Synthesizer forces `hypothesisStatus: "speculative"` whenever any input carries `epistemicStatus: "speculation"` — see `docs/ARCHITECTURE.md` §3.3. |
| **16** | Added Toulmin extension mirrors from `wikiMeta` (Phase γ): `rebuttalConditions` (Claim and Atom), `backing` (Claim only), `modalQualifier` (Claim only). Atom-side `rebuttalConditions` only carries a value when the upstream Atomizer's propagation rule (2+ source Claims share a rebuttal) fired. The Synthesis router uses Atom-side `rebuttalConditions` to add `dialectic` to the candidate mode set even when the `causal` ≥ 2 trigger is not met — Toulmin rebuttals are first-class regime separators. |
| **17** | Added `relatedAtoms` (Phase δ — Atom-to-Atom dimensional relations, axial coding). Fixed `relationType` vocabulary (`extends` / `is-special-case-of` / `shares-mechanism` / `shares-precondition` / `contradicts` / `applies-to-different-domain`), 0–3 entries with a `citation` short sentence each. Mirrored from `wikiMeta.relatedAtoms` for list-view badging and Synthesizer pair selection. Existing pre-Phase-δ entries stay readable with the field undefined (back-compat). |
| **18** | Added `meta-atom` to `WikiKind` and `derivedFromAtoms` mirror (Phase ε — KJ-style mid-cluster + headline). Withdrawn at v19. |
| **19** | Withdrew Phase ε. Removed `"meta-atom"` from `WikiKind` and the `derivedFromAtoms` mirror. LLM-driven axis invention proved unreliable (outputs collapsed to the source domain even at Anthropic Opus). Existing meta-atom JSON files on disk are tolerated by `ensureIndex` — their wiki kind falls outside the new enum and the index entry is rebuilt as a regular note-less placeholder until the user trashes it. The replacement is a human-provided theme threaded through the Synthesizer, landing in a follow-up PR. |
| **20** | Added `theme` mirror on `NoteIndexEntry` for `synthesis` docs (theme-driven Synthesizer, 2026-05-23). `wikiMeta.theme` is a free-form lens string (e.g. "home cooking") that the user supplies when triggering Synthesis Discovery; the prompt re-casts the connection in that theme's vocabulary. Stays orthogonal to `synthesisMode`. Legacy syntheses keep `theme: undefined` and `ensureIndex` rebuilds without losing them. |
| **21** | Added `noteContexts` mirror on `NoteIndexEntry` — user-assigned, note-level context labels (free-form categories the user attaches by hand, e.g. "lab" / "philosophy"). Mirrored from `GraphiumDocument.noteContexts` (normalised: trimmed, empty-dropped, de-duped case-insensitively). Powers the note-list "Context" column display and column-header filter; orthogonal to PROV block labels and to the Synthesis-only `theme`. Legacy notes keep `noteContexts: undefined` (treated as "uncategorised") and `ensureIndex` rebuilds on the bump without touching note JSON. Intended to later scope AI context retrieval to a chosen context. |
| **22** | Added `ocrText` mirror on `NoteIndexEntry` — the concatenated, newline-joined text read on-device out of the note's images, collected from `page.mediaOcr` in `buildIndexEntry` and included in `searchNotes`, so a note holding only a scanned image is findable by the words inside it. Legacy notes keep `ocrText: undefined` and `ensureIndex` rebuilds on the bump without touching note JSON. |
| **23** | Added `steps` on `NoteIndexEntry` — the titles of `step` container blocks, collected in document order (including steps nested inside another step). `headings` is typed `level: 2 \| 3` and cannot carry a step, so steps get their own field. Headings written *inside* a step are still collected into `headings` so the outline does not lose them. Notes that use no step keep `steps: undefined`, and `ensureIndex` rebuilds on the bump without touching note JSON. |
| **24** | Outline collection treats multi-column blocks (`columnList` / `column`) as transparent layout wrappers — headings and steps placed inside a column are collected as if they were top-level, so they appear in the outline and in search. No `NoteIndexEntry` field changed; the bump exists because the collection logic changed and column-using notes need a rebuild to be indexed correctly. Notes without columns produce identical entries. |
| **25** | `extractBlockText` now yields the `cachedTitle` / `fileName` snapshot of `sharedCitation` blocks (§7.5), so a note is findable by the title of the shared entry it cites. No `NoteIndexEntry` field changed; citation-using notes need a rebuild to pick up the searchable text. |
| **26** | Added `importSourceHash` — mirrors `GraphiumDocument.importSource.contentHash`. Intake's note-dedupe (`src/features/intake/note-dedupe.ts`) used to narrow candidates by filename-derived title before reading each candidate's doc to compare hashes; a renamed-but-unchanged file could not be recognized as the same file re-imported. It now scans the index for a matching `importSourceHash` directly (no per-candidate doc read, and rename-proof). Pre-v26 notes keep `importSourceHash: undefined` until `ensureIndex` rebuilds on the bump. |
| **27** | `wikiKind` can now be `"answer"` (§3.1c). No `NoteIndexEntry` field was added — the bump follows the convention of bumping when the set of values a field can hold grows, so pre-v27 index entries are rebuilt and the sidebar / search / list-kind filters see `answer` pages consistently. |
| **28** | `headings[].text`, `steps[].text` and `labels[].preview` render inline content through `inlineContentToText` (`src/features/markdown-export/inline-text.ts`) in its plain mode: a link now yields its text instead of `[object Object]`, and an inline formula yields `$ … $` instead of disappearing. Superscript / subscript stay untagged (10⁵ reads as 105), as before. No `NoteIndexEntry` field changed; the bump rebuilds notes whose headings, steps or labelled blocks hold a link or a formula. Wiki entries need no bump for this — they are rebuilt from the Wiki files on every start. |
| **29** | `createdAt` now comes from the note's own `createdAt` instead of the storage file's created time, which falls back only when the note has none. A copy, a sync to another device or a restore from backup resets the file's created time, so a rebuilt index showed that moment as every note's creation date — and saving a note (which rebuilds its entry from the document) moved it back to its real date, reordering a list sorted by creation date. No `NoteIndexEntry` field changed; the bump rebuilds indexes that already hold the file times. The Knowledge list reads its creation dates from the index too. |
| **30** | `modifiedAt` now comes from the note's own `modifiedAt` (what the editor records on every save), falling back to the storage file's modified time only when the note has none or it is not a readable date. The file's modified time moves on a width-only rewrite (the bulk A4 switch), a copy, a sync or a restore, so a rebuilt index showed that moment as every note's last edit and reordered a list sorted by modified date. New field `fileModifiedAt` keeps the file's modified time for the one thing it is right for — deciding whether the file changed outside the index (`ensureIndex` rebuilds an entry when the file is more than a second newer than `fileModifiedAt`, falling back to `modifiedAt` for entries without it). An entry updated in memory after a save has no file time at hand, so it gets the time of the update. The bump rebuilds indexes that hold file times in `modifiedAt`. |
| **31** | Added `derivedFromClaims` — mirrors `wikiMeta.derivedFromClaims` for `topic` and `atom` entries (the member Claims a topic bundles, or the Claims an atom abstracts). The global graph builds its edges from the index alone, and the Claim ↔ Topic relation lived only in `wikiMeta` (`derivedFromClaims` / `topicIds`), never in `outgoingLinks`, so the global graph drew no edge between a Claim and its Topic and the topic-centred island layout had nothing to cluster. `buildGlobalGraph` now adds a `derived` edge Claim → Topic / Claim → Atom from this field, matching the note-centred 2-hop graph. Wiki entries are rebuilt from the Wiki files on every start, so the bump mostly follows the convention; existing indexes rebuild without touching note JSON. |
| **32** | Added `checklist` — every `checkListItem` in the note's block tree in document order (inside steps, columns and nested items too), with its plain `text`, whether it is `checked`, and the `links` found in its text. Feeds the MCP tool `list_todos`, which lists the unchecked items across notes from the index alone, without opening note files, and hands the hrefs to the assistant as a key for matching against an external task tool. Deliberately nothing else: no due date, owner, priority or status beyond the checkbox — Graphium records what is written and does not track tasks (CONCEPT.md §7). Notes without a checklist keep `checklist: undefined`; existing indexes rebuild on the bump without touching note JSON. |
| **33** | Added `derivedFromNoteId` (mirror of the note's own field) and `via: "noteLink"` on the `outgoingLinks` that come from `doc.noteLinks`. `noteLinks` mixes derivations (the target's `derivedFromNoteId` is this note) with connections made by an `@` mention, which have no direction (§2 "Derivation vs connection"); before this, every `noteLinks` entry was read as "the target derives from this note", so a later note mentioning an earlier one made the earlier note its child in lineage, in the graphs and in `trace_lineage`. With both fields the global graph draws connections as references and the lineage readers separate them without opening the target notes. Readers fall back to the note body when an older index lacks the fields. Existing indexes rebuild on the bump without touching note JSON. |
| **34** | Added `templateFrom` — a mirror of the note's own `templateFrom` reduced to `{ kind, id }` (`sharedId` → `shared`, `userTemplateId` → `user`, `officialTemplateId` → `official`; the first one present in that order). The Templates list screen counts "notes made from this template" from the index alone, without opening note files, and lists those notes on request. Notes not made from a template keep `templateFrom: undefined`; existing indexes rebuild on the bump without touching note JSON. |
| **35** | Added `hasRecording` — `true` when the note body contains a recorded transcript block (a `meetingTranscript` block with a `fileId` or `recordingId`, at any depth; a block not yet recorded does not count). The Records view uses it to show a "From a recording" origin tag from the index alone, because a material's `usedIn` does not carry the block type. Notes without such a block keep `hasRecording: undefined`; existing indexes rebuild on the bump without touching note JSON. |
| **36** | Added `ocrAltText` on `NoteIndexEntry` — the newline-joined, search-only second reading (macOS Vision, `page.mediaOcr[*].altText`) of the note's images, collected in `buildIndexEntry` and included in `searchNotes` and the note list search; shown only in the image text panel's small "another reading" box, never as body text, in copies, exports or AI input. Legacy notes keep `ocrAltText: undefined` and `ensureIndex` rebuilds on the bump without touching note JSON. The media index gets the matching `MediaIndexEntry.ocrAltText` (media index version 11). |
| **37** | Added `kind` (`"plan"` / `"note"`) on `NoteIndexEntry`, mirrored from `GraphiumDocument.kind` (or, for a note without one, read from the former reserved "計画" / "plan" folder). Whether a note is a plan moved from its folder to the note itself, so the operations flow, the plan PROV export and MCP `export_prov` tell plans apart without opening notes. Knowledge and skill pages keep `kind: undefined`; `ensureIndex` rebuilds on the bump without touching note JSON. |
| **38** | Added `sourceDate` and `sourceDateKind` on `NoteIndexEntry`, mirrored from `GraphiumDocument.sourceDate` (the date of the source the note records, kept apart from `createdAt`) when it is in the stored form `YYYY` / `YYYY-MM` / `YYYY-MM-DD`. Feeds the note list's "Source date" column and sort. Note JSON is not rewritten; a v37 index is rebuilt on launch and picks the field up. |
| **39** | Added `sharedEntryId` on `NoteIndexEntry`, mirrored from `GraphiumDocument.sharedRef.id` while a note or knowledge page is shared to a shared folder (not for a note shared as a proposal). Feeds the shared mark in the note and knowledge lists and the shared count on sidebar folders. Note JSON is not rewritten; a v38 index is rebuilt on launch and picks the field up. |
| **40** | Added `editedAt` on `NoteIndexEntry` — for each local calendar day a person changed the note, the last save time that day, oldest first. Collected in `buildIndexEntry` from `documentProvenance`: only revisions whose activity is a human one (`isHumanActivityType`) count, so AI additions, default syncs and source-date changes do not add a day. Day boundaries follow the time zone of the device that built the entry. Knowledge pages (`source: "ai"`) and notes with no human revision do not carry it. Home uses it to show an Updated row on each day a person changed the note's content, instead of only on `modifiedAt`'s day; when a note carries `editedAt`, Home does not add `modifiedAt`'s day (it also moves on saves that are not human revisions, such as a source-date change from MCP, and a row from it would vanish on the next edit), and falls back to `modifiedAt` only when `editedAt` is absent. A title-only rename or a folder move records no revision, so it adds no day. Days follow the time zone of the device that built the entry; a device in another time zone reads the same instants, so a day can split or merge there. Note JSON is not rewritten; a v39 index is rebuilt on launch and picks the field up. |
| **41** | Added `annotationText` on `NoteIndexEntry` — the newline-joined text of the text annotations on the note's images (`page.imageAnnotations`) and charts (`config.annotations` of `chart` blocks), collected in `buildIndexEntry` (`collectAnnotationText`, through the same sanitizers the readers use) and included in the note list's search, the same way `ocrText` is. A row found only through an annotation shows a small "annotation" badge. Not shown as body text and not in copies, exports or AI input. Note JSON is not rewritten; a v40 index is rebuilt on launch and picks the field up. |
| **42** | Added `calcValues` on `NoteIndexEntry` — the values computed in calc blocks that leave their block (results, values borrowed by a later calc block, values written back to a table, values a chart reads), each with its variable name, the line's trailing comment and the `calcvalue_…` Entity id the PROV export uses. Collected in `buildIndexEntry` (`calcIndexValuesOf`). `find_notes_using` and `list_entities` (MCP and chat) read them as the kind `calculated`, matching the variable name or the comment. Note JSON is not rewritten; a v41 index is rebuilt on launch and picks the field up. |
| **43** | Labeled tables (the ones the step fields use) are now indexed row by row in `inlineLabels`. A row of a `material` / `tool` / `output` table adds one entry with the row's name (`entityId` = the row's `tableRowIdentity`), and each filled cell after the first adds an `attribute` entry `"<column>: <value>"`; each filled cell of an `attribute` table adds one `attribute` entry. Before, a table was only one `labels` entry holding all its cells joined, so names written in the step fields did not reach the name lists, the name alignment of step extraction, or `find_notes_using` / `list_entities`. The `labels` entry stays; views that list names skip it for a table already indexed by row (`blockLabelsForNames`). A table with more than 200 rows is not split and keeps only its `labels` entry. The entry shape is unchanged. Note JSON is not rewritten; a v42 index is rebuilt on launch. |

`INDEX_SCHEMA_VERSION` does NOT bump for the retirement of `summary`
generation (PR3, 2026-09). Unlike the meta-atom withdrawal at v19, this
change removes nothing from the `WikiKind` union — `"summary"` stays a
valid kind because existing summary files on disk must remain readable,
listed, and searchable. Only the Ingester's output contract changed (it
no longer emits `kind: "summary"`), which is not something the persisted
index schema tracks.

When a stored index has a version below the current one, `ensureIndex`
**rebuilds the entire index** by re-reading every note. This is the
escape hatch: any indexer logic change can ship behind a version bump
without writing a per-version migration.

### 5.2 Trash and archive semantics

Two orthogonal flags partition entries into a tri-state: **active** /
**archived** / **trashed**. Files on disk are never moved or deleted by
either flag — the file path stays the same so any link or
`derivedFromNotes` reference keeps resolving through `loadDoc`.

| State | Flag | Meaning | List/search/graph | Citation/regenerate |
|---|---|---|---|---|
| active | (neither) | normal | shown | resolve |
| archived | `archivedAt` | retired from the list but kept resolvable. Set either by the user (note header menu → Archive, when retiring a note whose derived versions should keep working) or by the system (the mechanical auto-archive of empty Topics / Claims whose sources are all gone; Claims absorbed by the retired auto-merge also carry it in existing data) | hidden | resolve |
| trashed | `deletedAt` | user delete intent | hidden | not resolved |

The "hidden" column covers list, search, graphs, and the citation picker.
A note can still be *reached* while archived or trashed, though: a stale
inline link, `@mention`, or index-table cell that predates the state change
still points at the (soft-deleted) file. Opening a note in either state
renders it **read-only** with a banner — an archive banner offering
"Restore from archive", or a trash banner offering "Restore from trash" —
so a lingering link never lets the user silently edit a note they thought
was retired or deleted. This is a UI guard, not resolution: the trashed
note is still "not resolved" for citations and regenerate.

Transitions:

- **active → trashed** via the trash action (manual).
- **active → archived** via the archive action (manual, note header
  menu) when the user wants to retire a note from the list while keeping
  its derivation links and citations alive — or automatically when a page is mechanically empty (a Topic with no
  member Claims, a Claim whose sources are all trashed or missing; see
  the upkeep check). Legacy data may also hold Claims archived by the
  retired auto-merge. Unlike trash, archiving never warns about incoming
  references, since preserving them is the whole point.
- **archived → active** via the restore action. Note that a page
  auto-archived for being empty is archived again by the next check
  unless it regains members or sources.
- **archived → trashed** via the "Send to trash" action.
- **trashed → active** via restore.
- **trashed → gone** via permanent delete (removes the file and the
  index entry). There is no path from archived directly to permanent
  delete — archived items must pass through trash first.

`updateIndexEntry` and the wiki rebuild step both preserve `archivedAt`
and `deletedAt` on existing entries, so a save or a refresh will not
silently strip the flag. A rebuild that was already running when a flag
was set or cleared takes the in-memory index as the truth, so a note
restored meanwhile does not go back to the Trash.

**Materials.** `MediaIndexEntry` (the media index) uses the same two
fields, `archivedAt` and `deletedAt`, both optional ISO 8601 strings.
A material in the Trash **always carries both**: most list, picker and
search code only looks at `archivedAt`, and an app version that does
not know `deletedAt` shows the material as archived. Code that hands a
material's content to AI (attachments and `@` citations, source check,
rebuilding pages from sources, the MCP tools) treats a trashed material
like a trashed note, i.e. as deleted; an archived one stays readable.
The `@` menu does not offer trashed materials. An export includes a
trashed material only when a note still uses it, not when it is merely
a source of a Knowledge page. When trashing
added `archivedAt`, it equals `deletedAt`; restoring then removes both.
A different `archivedAt` means the material was already archived, and
restoring returns it to the Archive. A `deletedAt` without `archivedAt`
(restored by an older version) is not treated as trashed. The file, its
extracted text, preview, name and memos stay until **Delete
permanently** removes the file and the entry. Re-adding the same file
creates a new material; re-adding the same URL, linked file or AI
conversation restores the trashed entry. `get_media_file` and
`get_source_text` refuse a trashed material.

Undoing a recorded maintenance operation (§2.4, "Maintenance run
records") also moves these flags: an absorbed Topic / Insight that was
trashed, or a page that was archived, goes back to its prior state. Only
the index flags are written (no list refresh), and a flag is touched only
if it still holds the value the operation set — a page the user already
restored by hand is left alone. Undoing the undo sets the flags again.

### 5.3 The process index: `ProcessIndex`

A second, separate JSON file (`.graphium-process-index.json`) holds the
PROV graph each note describes — the same flow shown in the note's
right-hand panel. It powers the process list and lets a step being
written pull in what past runs of that step recorded.

```ts
const PROCESS_INDEX_VERSION = 5;

type ProcessIndex = {
  version: number;
  updatedAt: string;
  processes: ProcessIndexEntry[];
};

type ProcessIndexEntry = {
  noteId: string;           // one process per note, so this is the key
  title: string;            // copied from the note title
  sourceModifiedAt: string; // the note's own doc.modifiedAt (file time only if
                            // it is missing or unreadable) — what the list shows
                            // and what cross-note links record
  fileModifiedAt?: string;  // the file's modifiedTime, for staleness checks only
  projectedAt: string;
  graph: FlowGraphData;     // steps, entities, edges — as projected
  crossNoteLinks?: BlockLink[]; // this note's informed_by links into other notes,
                            // so the flow view can overlay the one-step upstream
                            // origin (§2.2) without loading the source note
  summary: {
    stepCount: number;
    materialCount: number;
    toolCount: number;
    outputCount: number;
    branching: boolean;     // one entity feeding several steps, or a split order edge
  };
  forkedFrom?: {            // set when a process was copied into another note
    noteId: string;
    title: string;          // snapshot; survives a rename or deletion of the origin
    forkedAt: string;
  };
};
```

**This is a cache, not a source.** PROV is not stored in the note. It is
projected on demand by `generateProvDocument` and `provDocToFlowGraph`,
and this file holds the result of that same projection so it can be read
across notes without opening each one. Three rules keep it honest:

- `graph` is always the return value of
  `provDocToFlowGraph(generateProvDocument(...))`. No second, simplified
  extraction is written for the list — otherwise the list and the flow
  panel would disagree about the same note.
- No URLs are stored. Signed media URLs expire; they are looked up from
  the media index at display time.
- A process is edited only through note text. Nothing writes back through
  the list.

Note the direction of dependency, which is the reverse of media: a note
*references* a material that exists outside it, whereas a process is
*derived from* the note. That is why the list is read-only.

**Separate file, separate version.** Keeping this out of
`.graphium-index.json` means the projection logic can change — and it will
— without forcing a full rebuild of the navigation index, which is at
schema 25 and read on every launch.

**Built on demand.** Projection reads note bodies and generates PROV, so
it is heavier than building the navigation index. It runs when the
process list is opened, not at startup; the saved file is read (not
rebuilt) on launch so counts are available immediately. Trashed and
archived notes are filtered out before projecting. Notes without steps
get no entry, and Wiki documents are out of scope.

Staleness follows the same rule as the navigation index: a version
mismatch rebuilds everything, and otherwise an entry is re-projected when
its note's file `modifiedTime` is more than a second newer than
`fileModifiedAt`. `sourceModifiedAt` is deliberately not the file time: a
width-only rewrite (the bulk A4 switch), a copy or a sync moves the file
time but not the note's `modifiedAt`, and cross-note links store
`sourceModifiedAt` — if it followed the file time, opening a linking note
would rewrite its links and advance its modified date.

**Forks are separate processes.** Copying a process into another note
produces a distinct one — PROV-DM treats every Activity as its own
instance, so two runs of the same recipe are two Activities. `forkedFrom`
records where the copy came from and is preserved across re-projection,
but it never follows later changes to the origin.

The index is also what **cross-note output references** resolve against
(§2.2): `resolveCrossNoteOutput` looks the referenced output up by its
row identity — or, for pre-identity fallback references, by position
pinned to the projected `sourceModifiedAt` (or, for links written before
v5, the file time) — and a reference that no
longer resolves is shown as broken instead of being silently re-matched.

**Reverse lookup is a scan, not a stored field.** "Who references this
note's output?" is not cached anywhere — `ProcessIndexEntry.crossNoteLinks`
only records the outgoing direction. Callers that need the reverse (e.g.
the plan/operation flow in `src/features/network-graph/plan-flow.ts`)
walk every entry's `crossNoteLinks` at read time; this keeps the stored
shape simple at the cost of an O(n) scan per lookup.

The same "read-only derivation" rule covers the plan/operation flow
projection (`src/features/network-graph/plan-flow.ts`): it builds its graph from the
existing `ProcessIndex` and navigation index in memory and never add
fields to either or write anything back.

#### `PROCESS_INDEX_VERSION`

| Version | Change |
| --- | --- |
| 1 | Initial format |
| 2–3 | Cross-note output references: `crossNoteLinks` on entries; projected graphs carry output identity (`graphium:tableRowId`) and external-origin overlay data |
| 4 | Stage rows: a multi-row `attribute` table folds into per-row stage child Activities, changing the projected `graph`; `collectParamKeysForStep` / `collectStepInheritance` dedupe by key per step so a step with many stages doesn't multiply-count the same key |
| 5 | `sourceModifiedAt` comes from the note's `doc.modifiedAt` instead of the file time; the file time moves to the new `fileModifiedAt` and drives staleness |

Bump it whenever the shape of `graph` or `summary` changes, or when the
projection itself starts producing different output. A mismatch triggers
a full re-projection, with `forkedFrom` carried over from the old entries.
The constant lives in `network-graph/process-index-version.ts`; the same value
is written as `projectionVersion` into PROV exports and seal files
(ARCHITECTURE §3.2, "The generator node"), so a bump shows up there too.

### 5.4 Saved graph arrangements: `GraphLayoutFile`

A third appdata file (`.graphium-graph-layouts.json`) remembers where the
user dragged nodes. Every graph in the app writes to it — the note graph
and the asset graph (cytoscape), the global graph, and the step flow
(React Flow) — so an arrangement behaves the same wherever you made it.

```ts
const GRAPH_LAYOUT_VERSION = 1;

type GraphLayoutFile = {
  version: number;
  layouts: Record<string, {          // key: scope, see below
    positions: Record<string, { x: number; y: number }>;  // node id → position
    updatedAt: number;               // epoch ms, used to evict the oldest
  }>;
};
```

A **scope** is the kind of view plus what it is showing: `note:<noteId>`
for a note's neighbourhood graph, `prov:<noteId>` for its step flow,
`global` for the all-notes graph, and `asset:<fileId>` for a material's
graph. The same note has separate scopes for its neighbourhood graph and
its step flow, because those are different graphs.

Three properties are worth stating, because they are what make a saved
arrangement feel stable rather than fragile:

- **A saved arrangement wins over automatic layout.** In the note graph,
  the asset graph and the step flow, if even one node has a stored
  position, fcose / ELK does not run; nodes that are new since the save
  are seeded near the existing ones instead. Adding one material to a
  note therefore does not scramble a graph arranged by hand.
- **The global graph stores pins, not snapshots.** A drag in the global
  graph writes only the nodes that moved (the grabbed node, or the whole
  selection), and on the next build those nodes are locked in place
  (`fixedNodeConstraint` for the physics stage, a cytoscape lock for the
  geometry stage) while everything else is laid out around them. The
  knowledge layer keeps growing, so a full snapshot would freeze the
  automatic layout for good and leave every later node without a place.
  The reset button (shown only while pins exist) drops the pins.
- **Writes merge rather than replace.** The global graph draws only what
  its layer and context filters let through, so replacing the scope would
  drop the coordinates of everything currently hidden.
- **A version mismatch is discarded, not migrated.** Losing a manual
  arrangement only falls back to automatic layout, so a migration would
  cost more than it is worth.

This file is deliberately kept out of note JSON: the global graph has no
note it belongs to, so there would be nowhere to put its arrangement.

**The global graph's last automatic layout (device-local).** Separately
from the pins above, `global-graph-layout-memory.ts` keeps the positions
of the last finished automatic layout of the global graph in
`localStorage` (`graphium-global-graph-autolayout`), never synced:

```ts
type Stored = {
  version: 1;                         // mismatch → discarded
  entries: Array<{                    // newest first, at most 3
    sig: string;                      // layout conditions: mode | focus | context pull | similarity | island grouping
    positions: Record<string, { x: number; y: number }>;  // node id → position (1 decimal)
    looseIds?: string[];              // nodes placed below the islands (knowledge-layer islands only)
    structure?: string;               // short hash of the graph's shape (node ids + edges) when laid out
    updatedAt: number;
  }>;
};
```

On the first build after the graph is mounted (the chat's side graph, the
global graph page, or a fresh start of the app), an entry with the same
`sig` is used as the previous positions. If the shape is unchanged the
graph is drawn without running fcose or the island geometry. If the shape
changed (new edges, new nodes, a different filter) but only a few nodes
are new (the same threshold as an in-session rebuild), fcose is skipped
and the island geometry runs again from the remembered positions, so the
islands follow the current edges; with more new nodes the layout starts
over. A layout stopped by a drag, or one taken while it was still running,
is not remembered. On a real-data copy (about 5,400 nodes)
this turned a 12-second freeze on every opening into one on the first
opening only. Losing the entry (cleared storage, quota exceeded) only
means laying out again. The reset button drops it together with the pins.

### 5.5 How AI treats a source: `TrustFile`

Another appdata file (`ai-trust.json`; `.graphium-ai-trust.json` on Google
Drive) holds the marks a person puts on folders, notes and materials to say
how AI should treat them. There are two marks; no mark is the default and
changes nothing.

```ts
const TRUST_FILE_VERSION = 1;

type SourceTrust = "trusted" | "excluded";   // "Trusted" / "Don't reference"

type TrustFile = {
  version: number;
  updatedAt?: string;                         // ISO
  folders: Record<string, SourceTrust>;       // key: folder path, NFC, each segment trimmed, lowercased
  notes: Record<string, SourceTrust>;         // key: noteId (notes and Knowledge pages)
  media: Record<string, SourceTrust>;         // key: material fileId
};
```

Code: `src/features/source-trust/` (`trust-file-format.ts` for the shape,
`trust-resolve.ts` for the rule, `trust-store.ts` for reading and writing,
`ai-gate.ts` for the app's AI paths) and `src/mcp/trust.ts` for the MCP
server.

The marks are not fields of the note or media index. Those indexes are
rebuilt from the files, and a rebuild must not be able to drop an
`excluded` mark; keeping them in one file also lets every AI path apply
one rule. Nothing is written into a note's JSON.

**What a mark covers** (`trust-resolve.ts`, one pure function used by the
app and the MCP server):

1. A file's own mark wins over any folder mark.
2. Without its own mark, a file takes the mark of the folders it is in. A
   folder without its own mark takes its parent's.
3. When a file's folders disagree, `excluded` wins.
4. A material's folders are the ones set on it plus the folders of the
   notes that use it — the same folders the materials list shows it under.
   Materials linked by `revisionOf` (**Material versions**, §2.7) count as one
   for `excluded`: when it applies to any version, by its own mark or a
   folder's, every version is left out, including archived ones, one that
   carries its own `trusted` mark, and one of another `type` that the list
   keeps on its own row. `trusted` does not spread to the other versions by
   this rule. Marking a material in the list writes the mark to every
   version, since they count as one.
5. A Knowledge page (claim, topic, insight, answer) ignores folder marks.
   It is left out when it has its own `excluded` mark, or when **every**
   source it derives from (`derivedFromNotes` / `derivedFromClaims`,
   followed to a fixed point) is left out. A page built from a mix of
   left-out and other sources stays, and may still carry sentences that
   came from the left-out source. Mentions of the left-out source by title
   (`@<title>`, in its References and inline citations) are removed from
   the text when chat, lint, insight finding or an MCP tool reads the page
   (`mention-mask.ts`); the saved page is not changed. The match is on the
   source's current title, so a mention written before a rename stays. The
   text of a page being edited through chat, embedded, or rewritten when
   knowledge is made is sent with those mentions. Notes a person wrote are
   never altered: a left-out note named in another note is still named there.
6. A memo has no mark of its own. It is left out when the note it is
   attached to, the material it quotes (`sourceAsset`), the photo it was
   read from (`generatedBy.sourceFileId`), or a folder in its
   `noteContexts` is left out. A memo whose anchor no longer exists is
   not left out unless a mark for that anchor is still in the file.
7. A note made from a left-out source (a translation, an extracted
   procedure) is a note of its own and is not left out by that; only the
   source's original text is withheld. A copy of the whole source is the
   exception: duplicating a note, one of its saved versions, or the shared
   copy of a note that is on this device writes `excluded` on the new note
   when the original is left out, and so does turning a left-out Excel
   file's calculations into a note, which copies all of its tables and
   formulas, and turning an answer in the chat of a left-out note into a
   note, which copies the quoted text and the answer. The new note is not put in the original's folders, so a
   folder's mark is written as the note's own. A note that continues
   another one takes the original's mark and its folders. If the marks
   cannot be read or written, the copy is not made. The mark is written when
   the copy is made, so copies made by an app version without this rule have
   none. Saving a note as a template does not carry the mark over, and neither
   does making a note from that template.

**What `excluded` does.** The file is not handed to AI on these paths:
chat context and the tools the chat model can call, explicit `@`
attachments (including the source PDF, Word or text file a note was made
from), the chat beside an open note or material, making knowledge (the
left-out topics and claims are also kept out of routing, claim–topic
linking, topic typing and frame backfill), extracting a procedure,
translating a PDF or web page, topic rewriting, merging and reconciling,
generating a title, reading a material's image with AI (including the
automatic read after an image is added), reading paper notes into the note, routing a
recording into steps (the left-out note and the left-out photo or
recording alike), making a plan from an answer, finding insights,
embeddings, source checks, lint, and every MCP
tool (to an MCP client the file does not exist: it is not listed, not
found by search, not named in the operation log, and cannot be read by
id — ids are matched without regard to letter case, Unicode form or a
file extension, since a tool's id becomes a file name). Voice writing in
a left-out note still works: what the person says is sent, the note's
existing content is not. Cleaning up or summarizing a meeting transcript
block is refused when its recording is left out. When only the note that
holds the block is left out, the recording's transcript is still sent, without
that note's title and text as hints (a memo note taken during the meeting is
judged by its own mark). A block whose transcript an earlier app version
expanded into paragraphs of the note (`expanded`) is summarized from those
paragraphs, so that is refused when the note is left out. A left-out URL source keeps
its URL in a visible page's source list (the URL is the source's id);
its title and text are not shown. A copy of a page that was shared
is not recalled from the shared folder, so other people and their AI can
still read it. In your own app, while the note or material it was made
from is still on this device (the note index links a note by
`sharedEntryId`, the media index links a material by `sharedRef.id`), the
copy of a left-out note or material is left out as well: cross-search (its
passages, sections and title), the chat beside the opened copy (including
turning that chat into knowledge) and the embeddings made on this device.
Copies shared by other people, copies whose original was permanently
deleted, and copies shared as proposals or templates carry no such link
and are not left out. A copy of a note or material that is in the trash is
left out of cross-search and the embeddings, with or without a mark (unless
another note or material that is not in the trash links to the same copy).
Opening such a copy and asking in the chat beside it still sends it, the
same as asking beside a note opened from the trash. Turning off shared
content for AI in settings covers the cross-search and embeddings for all
shared entries. An answer
the model already gave stays in that conversation's history and is sent
again with the next turn, even if a source it drew on is marked later.
In a left-out note, actions that start from its chat (saving an answer
page, making knowledge or a plan from the conversation) do not send
either. A sentence backed only by a left-out source is treated as
unbacked by the automatic fix-ups, which neither send that source nor
delete the sentence. Regenerating a topic is different: the page is
rebuilt from the sources that remain, so sentences only the left-out
source supported are gone, and that source drops out of
`derivedFromNotes`; clearing the mark later does not bring it back.
A mark set while a source is queued for making knowledge is honoured
when its turn comes; the topic stage and the summary also check again
before each send. A mark set while a source is already being read
(during OCR or a URL fetch), translated or source-checked does not stop
that run: the claim stage, a translation and a bulk source check look at
the marks when they start. What was already sent for that source stays
sent, and a topic already saved from it stays. The file
itself is untouched.
It still appears in lists and in the person's own search. The chat input
shows how many sources are being left out.

**What `trusted` does.** It is shown next to the source in an answer, and
chat tells the model about it. It does not change ranking or what is
retrieved. The mark is written right after the source's title wherever chat
hands over a source: retrieved passages and Knowledge pages, the results of
the search, page-reading and provenance tools, `@` attachments, and the open
note (`[#1 | "title"] (note, trusted)`, `## title (trusted)`;
`trusted-mark.ts`). How to use the mark is stated once, in the system
prompt, and only when at least one `trusted` mark exists: rest conclusions on
the trusted source, report an unmarked one that disagrees as a difference,
and treat an unmarked source as not judged rather than unreliable
(`TRUSTED_SOURCES_RULE` in `src/server/routes/agent.ts`, requested with
`trusted_sources`). The mark follows `isSourceRefTrusted`, so what the model
is told matches what the answer shows: a Knowledge page counts only through
its own mark, and a shared entry never does. When a cited document comes
with memos and Knowledge derived from it, those are labelled as not marked.

Text that imitates the mark inside a source is rewritten before sending
(`defuseTrustedMark`), so an imported page or a colleague's note cannot
claim it, and the heading of such a source says the user has not marked it. A sentence
that claims the mark in plain words is not detected. A title stays as it is inside its
quotes, because citations are matched by title. The rewriting covers your own
notes too. Two things are sent as they are because they are written back to
the file: the blocks the editing tools read, and the HTML of a material being
edited. Web results and the results of connected MCP tools are not rewritten
either; the system prompt says the words mean nothing there. With no
`trusted` mark anywhere, nothing that is sent changes.

Making knowledge, the meeting summary, the chat beside a material, and the
MCP tools do not use the mark. A web page listed by `trace_lineage` is shown
without it. In the chat opened from the shared library it
applies to your own sources that the search brings in.

**Reading rules.** A missing file means no marks. Unknown values are
dropped entry by entry and the rest is kept. A file whose `version` is
newer than the build knows counts as unreadable, so that an older build
never treats marks it cannot understand as "no marks". If the file exists
but cannot be read, the app does not send to AI, does not overwrite the
file, and the MCP tools return an error instead of continuing without the
marks. The app also waits for the note index, the media index and the
memo list before it sends anything when marks exist, because a folder
mark cannot be resolved without them; an index that failed to load keeps
the app waiting rather than counting as empty. Until then every
synchronous check answers "left out". Every write re-reads the file first and applies the change
to what it just read, so a mark set on another device is not overwritten
by a stale copy. The app reads the file with `readAppDataStrict` (§6.1),
because `readAppData` returns `null` for a failed read as well as for a
missing file and so cannot tell "no marks" from "could not read".
Renaming a folder copies its marks (and its children's) to the new name
first and drops the old ones only after everything has moved, so a
rename that stops halfway leaves both names marked. A folder that
`excluded` applies to — its own mark, one inherited from a parent, or one
on a child folder — cannot be deleted until the mark is cleared: deleting
a folder only removes the tag, and the notes, materials and memos in it
(trashed and archived ones too) must not become readable by AI as a side
effect. Deleting any other folder drops its marks. Moving a folder under another parent, or moving notes out of a marked
folder, does not carry over a mark they only inherited: where a file
sits is the person's choice, and the mark follows the folder. A mark set
on another device takes effect on this one at the next start or the next
time this device writes the file; deleting a folder re-reads the file
first. A build that predates this file ignores it and hands every
source to AI as before.

## 6. Storage providers

### 6.1 The `StorageProvider` interface

A single TypeScript interface defines what every backend must do.
Defined in `src/lib/storage/types.ts`. The methods cluster into:

- **Auth** — `init`, `signIn`, `signOut`, `getAuthState`,
  `onAuthChange`.
- **File CRUD** — `listFiles`, `loadFile`, `createFile`, `saveFile`,
  `deleteFile`, plus optional `loadFileRaw` (the stored JSON as is, without
  load-time migration; used by the bulk width switch). Files are
  `GraphiumDocument` blobs.
- **Media** — `uploadMedia`, optional `uploadMediaFromPath?(path, name,
  mimeType)` (saves a file that is already on the local disk without reading
  it into the WebView; only the `filesystem` provider implements it, and only
  for paths returned by the desktop folder scan), `getMediaBlobUrl` (with an optional MIME hint so
  the provider need not list the library to label a blob), optional
  `getMediaThumbnailUrl` (a downscaled image for galleries and pickers —
  the Tauri provider has Rust render it and cache it under `media/.thumbs/`,
  other providers fall back to the full file), `extractFileId`.
  Optional `readMediaBytes?(fileId, maxBytes?)` returns the raw bytes
  without minting a display URL. `getMediaBlobUrl` caches every blob URL it
  creates for the session, so reading a whole library through it would pin
  every asset in memory; callers that only want the bytes — content hashing
  for upload de-duplication, for one — use this instead. Passing `maxBytes`
  makes the provider skip anything larger and return `undefined`, since
  SHA-256 needs the whole file resident. Optional `saveMediaText?` /
  `loadMediaText?` persist plain source text (e.g. a URL's Reader-extracted
  original, before any LLM processing) as a separate channel from binary
  media, keyed by a caller-issued fileId that
  `GraphiumDocument.sourceTextFileId` points to.
- **Metadata** — `getUserEmail`, `getRevisionId?`.
- **App data** (optional) — `readAppData`, `writeAppData`, and
  `readAppDataStrict`, which returns `null` only when the key is absent
  and throws when the read fails or the content is broken (used for the
  AI handling marks, §5.5). Used by the
  index file, automatic checkpoints (§2.4), manual version snapshots (`snapshot-index:<noteId>` /
  `snapshot:<snapshotId>`, see §2.4), material-scoped AI chats
  (`asset-chats:<fileId>`) and shared-entry AI chats
  (`shared-chats:<sharedId>`, both see §2.5), standalone chats not
  attached to any note (`standalone-chat-index` and
  `standalone-chat:<chatId>`, see §2.5), personal templates
  (`user-template-<id>`; `version` (1, or 2 when the template contains
  something added after v0.195.0 — see "Version 7" below), a PageTemplate
  snapshot plus an optional
  `sourceNote: { id?, title }` — the note it was saved from; absent on
  older records, and `id` is absent on templates imported from a file —
  listed with
  `listAppDataKeys` and removed with `deleteAppData`; editing a template's
  contents overwrites the same key in place, keeping its `id`, `createdAt`
  and description — no note is created and nothing is indexed), the
  user's own reactions (`reactions`; one file, `{ version: 1, updatedAt,
  reactions, log }` — `reactions` maps a target (`memo:<captureId>` or
  `wiki:<pageId>`) to the kinds currently set on it, each as
  `{ at, via? }`: `{ spark?: …, convinced?: … }`. `spark` ("This could lead
  somewhere") and `convinced` ("It clicked for me") are independent, so a
  target can carry both, and each is set or removed on its own; a target with
  none left is dropped from the map. `log` is the history of every set or
  removal as `{ target, reaction, on, at, via? }` (`on: false` = removed),
  oldest first, capped at 5000 entries; `via` records where the reaction was
  made, e.g. `list`, `peek`, `panel` (the memo list in the right panel), `graph` (the card in the maximized neighborhood graph), `connections` (the Connected memos list) or `create` (chosen while writing the memo).
  Reactions are kept out of notes, Knowledge pages and the index on purpose:
  they are the reader's response, not part of the content, so regenerating
  a page or sharing a note never carries or drops them. A write re-reads
  the file first and applies one change; if the key exists but cannot be
  read, nothing is written), connections the user kept between two memos, or
  between a memo and a note
  (`memo-connections`; one file, `{ version: 1, updatedAt, connections,
  dismissed, log }` — `connections` maps a pair key (the two capture ids,
  sorted and joined with `|`; a note is written as `note:<noteId>`, without the
  `wiki:` prefix, and at least one side is always a memo; versions that predate
  this show such a side as missing but keep the entry) to `{ a, b, at, note?, via?, origin? }`, where
  `note` is an optional line the user wrote about what the two share, `via` says
  where it was made (`mention` = chosen with `@` while writing the memo) and
  `origin` says where the suggestion came from (`near` / `spread` — the two
  embedding slots below — or `ai`); `dismissed` maps a pair key to `{ at }` for
  suggestions the user turned down in versions up to v0.224.x (there is no
  control for it any more; the entries are kept and still not offered); `log` is
  the history of `keep` / `remove` / `note` / `dismiss` as `{ key, action, at,
  via?, origin? }` (`origin` on `keep` and `dismiss`), oldest first, capped at
  5000 entries. A connection is a record about its two sides, not a memo: it is not
  listed, searched or quoted as one, and deleting a memo or a note leaves the record in
  place. It follows the same write rule as `reactions`), suggested memo pairs
  (`memo-connection-candidates`; `{ version: 1, generatedAt, basis?, model?,
  pairs: [{ own, candidate, origin? }], ai?: { generatedAt, model?, pairs:
  [{ own, candidate, reason }], checked? } }`, best first. The app writes it:
  `pairs` is rebuilt from memo embeddings whenever `basis` — a hash of the
  eligible memos' ids and edit times and of the picking rule's version — no
  longer matches. Each memo gets up to 5 partners: the 3 closest (`origin:
  "near"`) and 2 picked at even steps from the rest of the ranking (`origin:
  "spread"`), so not every suggestion is on the same topic; two memos attached
  to the same material or note are never paired. `ai` is written
  automatically when an AI model is set up and the
  "Let AI also find related memos" setting is on (the
  default). It covers only memos marked with the `spark` reaction: each such
  memo is sent once, with 8 partners (4 closest, 4 spread), and `checked`
  maps the memo id to its edit time when it was sent, so a memo is sent again
  only after it is edited. `ai` holds the pairs the model chose with a
  one-sentence `reason` (at most 200 characters), and is kept when `pairs` is
  rebuilt. `ai` pairs are shown before `pairs`. A file written by older
  versions or by hand, without `basis` or `origin`, is read as is and rebuilt
  on the next pass), the
  user's own chart figure types
  (`chart-types`; one file, `{ version: 1, types }` — each entry is a
  figure type in the exchange format `{ format: "graphium-chart-type",
  formatVersion: 1, id, version, name, description?, slots, config,
  seriesStyle, perSeries? }`, the same JSON a type is exported and imported
  as. `seriesStyle` applies to every series; `perSeries` (up to 8 items, item
  `i` for series `i + 1`) is laid over it in series order and is the only
  place a type can put one series on the right Y axis (`axis`), so a type can
  describe two Y axes or a line drawn over bars. Both can also turn on a
  fitted straight line (`fit: "linear"`). `config.marks` (up to 20 items of
  `{ kind: "x-line" | "y-line" | "x-band" | "y-band", value, to?, label?,
  axis?: "right", panelIndex? }`, values as axis-value strings, `to` only for
  bands) replaces the chart's marks when the type is applied; a type without
  `marks` leaves them as they are, and `[]` removes them. Older versions of
  Graphium read such a type but drop the keys they do not know. `slots`
  name columns by role with name hints: `x`, `y`, `error`, and `group` (the
  column a box plot splits its boxes by; assigned only when the type makes the
  chart a box plot, to series that have no group column yet). A version that
  does not know a slot's role rejects the whole type. Every
  entry is re-validated on read and invalid ones are dropped; saving an
  existing `id` replaces it, up to 100 types. A type only carries axis and
  appearance settings from an allow-list — never series, data sources or
  captions. Applying one writes those values into the chart's own
  `props.config` and records `figureType: { id, version, name }` there, so
  the chart renders the same for someone who does not have the type), the
  user's saved calculation definitions
  (`calc-definitions`; one file, `{ version: 1, definitions: [{ kind, name,
  source, addedAt }] }`, newest first. A `kind: "line"` entry is one line of a
  calculation block's source as the user wrote it — `name = expression  #
  description` or `f(x) = expression` — at most 400 characters, and `name` is
  the name that line defines (a line that assigns to an element, `x[2] = …`,
  cannot be saved). A `kind: "block"` entry is a whole calculation block:
  `source` is its two or more lines (at most 80 lines and 6,000 characters)
  and `name` is the block's own name (at most 80 characters). Names are unique
  across both kinds, and saving an existing name replaces the entry in place,
  up to 300 definitions. Every entry is re-validated on read and invalid ones
  are not shown, but a write changes only the entry it touches: entries this
  version cannot read, and fields it does not know, are written back as they
  were. Using a definition copies its `source` into the calculation
  block's `props.source`; nothing in the note refers back to the saved entry, so
  changing or removing one never changes a note), the user's saved Python code
  (`python-snippets`; the same file shape and write rules, with entries
  `{ name, note, code, addedAt }`: `name` at most 80 characters and unique,
  `note` an optional one-line description of at most 200, `code` at most 50,000
  characters, up to 200 entries. Run results are never stored in it. Using an
  entry copies its `code` into a Python block's `props.code` without running it,
  and nothing in the note refers back to the entry), and
  other internal metadata.
  On disk (Tauri commands and the server route) the file name is `<key>.json`
  with `%` written as `%25` and `:` as `%3A`, because a `:` in a Windows file
  name creates an alternate data stream that copies silently drop. A read that
  finds no such file falls back to the old `<key>.json` name and copies it to
  the new name; the old file is left in place.
  Two further optional methods, `listAppDataKeys?(prefix)` (keys starting
  with `prefix`, extension stripped, unordered) and `deleteAppData?(key)`
  (removes the entry; a missing key is not an error), exist for records
  that expire (the `maint-*` keys of §2.4). Both accept only keys and
  prefixes matching `^[A-Za-z0-9_-]{1,200}$` — an empty prefix is rejected,
  and existing keys containing `:` (`snapshot:<id>` etc.) are outside
  them. The same rule is enforced in all three providers, the Tauri
  commands and the server route. `listAppDataKeys` does not swallow
  errors, so a failure never looks like "zero keys". Callers treat a
  provider missing any of the four app-data methods as "no recording".
- **Knowledge / Skill CRUD** (optional) — separate listings for Knowledge and
  Skill documents so backends can store them in dedicated namespaces.

Three backends ship today:

| Provider | File location |
|---|---|
| `local` | IndexedDB (browser) |
| `filesystem` | OPFS in browser; native filesystem via Tauri |
| `server-fs` | Filesystem on the Node companion server |

Settings → Storage offers a provider-agnostic export built on `listFiles` /
`loadFile`: all notes as a zip of Markdown files, or a raw backup zip of
`.graphium.json` blobs (notes, knowledge, and skill documents — including
archived and trashed ones). The JSON backup is the supported data exit for
`local` (IndexedDB) users; media binaries are not included.

### 6.2 IndexedDB layout (`local` provider)

```
DB:    graphium-local
Vers:  1

Stores:
  files   (keyPath: "id")   — { id, name, content: GraphiumDocument, modifiedTime, createdTime }
  media   (keyPath: "id")   — { id, name, mimeType, blob, createdTime }
                            — saveMediaText adds text records { id, textContent, mimeType, createdTime } (no blob)
```

The DB version has stayed at 1 since launch. Adding a store or changing
keys requires bumping the version and writing an `onupgradeneeded`
migration; do not silently change the layout.

Two further IndexedDB databases hold **derived, rebuildable caches** —
never the source of truth, and independent of which storage provider is
active (they are per browser origin / per desktop app):

```
DB:    graphium-embeddings   (src/lib/embedding-store.ts)
Vers:  2
Store: embeddings (keyPath: "id" = `${documentId}:${sectionId}`)
       — { documentId, sectionId, vector, modelVersion, text, updatedAt }
       — one row per Wiki section; vector may be [] ("text-only") when no embedding model is set
       — modelVersion: the API model id, or `local:<name>-q8` for the on-device models (desktop)

DB:    graphium-lexical-index   (src/features/lexical-search/index-store.ts)
Vers:  1
Store: snapshots (keyPath: "scopeKey" = `${provider.id}:${userEmail}`)
       — { scopeKey, snapshot: { formatVersion, compact, sources }, updatedAt }
       — `compact` (formatVersion 2, `compact-snapshot.ts`) packs the MiniSearch index into typed
         arrays: postings as two `Uint32Array`s (internal doc id, term frequency), the term radix
         tree written out in pre-order (child counts + edge keys), and per-document ids / field
         lengths / stored fields as parallel arrays. formatVersion 1 stored `index: MiniSearch JSON`
         instead; restoring that expanded millions of object properties and re-inserted every term,
         which left several GB of heap in use on a large vault
       — one row per storage scope; `sources` maps sourceId → { kind, fingerprint, chunkIds }
       — chunk ids: note = first block id of the chunk, wiki = H2 section id (same as embeddings), asset = c0, c1, …
       — a fourth kind, `shared`, indexes entries left in place in the shared library (desktop
         only, opt-out in Settings → Sharing): sourceId = shared entry id, fingerprint =
         `${hash}|${type}`, chunk ids follow the same note/wiki/asset conventions by entry type.
         `formatVersion` is unchanged — shared sources coexist with local ones in the same store
```

Deleting either database loses nothing: embeddings are regenerated from
Settings → AI (the re-embed button beside the embedding model), and the lexical index is rebuilt from `noteIndex`
and `mediaIndex` on the next start (or from Settings → Storage → Rebuild
index). A `formatVersion` mismatch in the lexical snapshot (tokenizer or
index options changed) is treated the same way — the stored snapshot is
ignored and the index is rebuilt. The one exception is a formatVersion 1
snapshot: its contents are the same as version 2, so it is read once and
written back in the packed form instead of re-extracting every PDF. A packed
snapshot whose arrays do not line up is ignored and the index is rebuilt.

### 6.3 Filesystem layout (`filesystem` / `server-fs`)

Roughly:

```
Graphium/
├── notes/
│   └── <noteId>.graphium.json
├── wiki/
│   └── <wikiId>.graphium.json
├── skills/
│   └── <skillId>.graphium.json
├── media/
│   ├── <fileId>.<ext>         # media binary, stored byte-for-byte as uploaded
│   ├── <fileId>.meta.json     # sidecar: original filename, mimeType, createdTime
│   │                          #   (meeting recordings — 16 kHz stereo WAV, left = others,
│   │                          #   right = self — add channels: { left, right },
│   │                          #   silentRangesMs: [[start, end], …] (optional:
│   │                          #     parts that could not be saved and are silent),
│   │                          #   startOffsetMs: { system, mic } (informational: the WAV
│   │                          #   already starts each side with that much silence, so
│   │                          #   readers must not shift by it again) and tracks: { system, mic })
│   ├── <fileId>.transcript.json  # audio materials that were transcribed (desktop): meeting recordings
│                                 #   and other audio (phone voice notes arriving through the inbox,
│                                 #   m4a / weba / wav, transcribed automatically or by "Transcribe"):
│                                 #   { version: 1, language, engine, model, windowSec, channels,
│                                 #   segments: [{ track: "system" | "mic" | null, startMs, endMs, text,
│                                 #   noSpeechProb }] } in time order, rewritten after every window.
│                                 #   Stereo meeting recordings carry both tracks; mono audio (anything
│                                 #   that is not a meeting recording) has track: null, and its .txt lines are
│                                 #   "[mm:ss] text" (no them: / me: label)
│   ├── <fileId>.cleanup.json     # meeting recordings, when "Clean up" ran (desktop): CleanupDoc (§2.6)
│   └── <fileId>.summary.json     # meeting recordings, when "Summarize" ran (desktop): SummaryDoc (§2.6)
├── media-text/
│   ├── <fileId>.txt          # persisted URL source text (B-persist)
│   ├── conv-<provider>-<sessionId>.txt  # the stored text of an AI conversation material (§2.7):
│                                 #   the user's lines verbatim, the AI's replies as excerpts
│                                 #   (labelled with the model that wrote them when the record has it)
│                                 #   (the desktop app writes every media-text file into media/
│                                 #   beside the binaries; the Node server uses media-text/; the
│                                 #   `local` provider keeps it as a `textContent` record in its
│                                 #   media store, §6.2)
│   ├── preview_<fileId>.txt  # URL bookmark preview image (a downscaled data URL)
│   └── datapreview_<fileId>.txt  # data material preview: { format: 1, preview: { headers,
│                                 #   rowCount, numericColumns, sparkline: [{ column, points:
│                                 #   [{ x, y }] }], usable } } — a cache; recomputed from the
│                                 #   file when missing or when format differs, deleted with the material
└── appdata/
    ├── note-index.json             # the GraphiumIndex (the MCP maintenance tools also write flags and entries; the running app overwrites them)
    ├── app-open-pages.json         # { formatVersion: 1, at, wikiIds, busy? } — written by the app: knowledge pages open in the editor, and whether an in-app knowledge rewrite is running; MCP proceeds only if it was written after the heartbeat's startedAt
    ├── mcp-notice-<time>-<id>.json # { formatVersion: 1, at, client?, pages: [{ wikiId, title, created }], memoBacklinks? } — placed by MCP after writing pages; the app re-reads those pages from storage and deletes the file
    ├── app-heartbeat.json          # { pid?, via: "desktop" | "web", at, startedAt, version } — written every 30 s while the app runs (desktop: by Rust, deleted on exit)
    ├── mcp-write-lock.json         # { pid, token, at } — exists only while an MCP maintenance tool is writing
    ├── asterism-sent.json          # { version: 1, sent: { <claimId>: { datasetId, sentAt, exportedAt } } } — claims already handed to Asterism (MCP only; see §3.9 export)
    ├── mcp-added-media.json        # { version: 1, added: { "sha256:<hex>": { fileId, name, addedAt, revisionOf? } } } — ledger of materials the MCP's add_material wrote, so a repeat add merges before the app has indexed the file. The app reads only `fileId` and `revisionOf` from it, when a rebuild of the media index discovers a file it did not know (see "Material versions: `MediaIndexEntry.revisionOf`")
    ├── material-offer-<id>.json    # { version: 1, id, name, mimeType, size, sha256: "sha256:<hex>", sourcePath, client, offeredAt, noteId? } — a file an assistant asked to add (MCP offer_material); written last, after the body. The desktop app lists these, deletes both files when the person brings the file in or declines it, and drops them after 14 days
    ├── material-offer-bytes-<id>.json # { base64 } — the offered file's content, copied when it was offered (the original may be a temporary file that is gone by the time the person decides)
    ├── note-revision-offer-<id>.json # { version: 1, id, noteId, client, model?, reason?, offeredAt, base: { title, blocks }, proposed: { title, blocks }, summary: { replaced, inserted, deleted, titleChanged }, links?: { blockId, noteId }[] } (`links`: notes cited by the reference rows it adds) — an assistant's proposed edits to one note (MCP propose_note_revision). `base` is page 1 as it was when proposed, `proposed` the same page with the edits applied; the app diffs base / current / proposed and applies only what the person selects. Deleted when adopted from the list, as soon as every change has been decided over the note body (written back if the person undoes an adoption before closing the bar), when dismissed, or after 14 days; at most 50 pending; mode 0600 (src/features/note-revision-offer/offer-file.ts)
    ├── mcp-knowledge-tasks.json    # tasks handed out by start_claim_task / submit_claims (claim and rewrite tasks: taskId, kind, source id, input hash, existing-claim short ids (extended by find_claims_for_task), the handed-out text for a URL source, createdAt, doneAt?) — MCP only, expire after 24 h (ARCHITECTURE.md §4.4)
    ├── mcp-insight-coverage.json   # { version: 1, round, startedAt, covered: claimId[], seeds: claimId[], pending: [bundles handed out, not yet submitted] } — which claims the MCP insight tools have covered in the current round; a bundle counts as covered only once its candidates are accepted (MCP only)
    ├── feature-flags.json          # { claims, insights, newNotesOnA4, updatedAt } — the app's "Use claims" / insights / "Start new notes on A4 width" settings mirrored at start and on every settings save, read by the MCP tools and the save-to-graphium skill (the app does not read it back). A missing newNotesOnA4 (written by an older app) means off
    ├── graph-layouts.json          # saved manual graph arrangements (§5.4)
    ├── ai-trust.json               # how AI treats folders, notes and materials: "trusted" / "excluded" marks (§5.5). Written by the app, read by the MCP server
    ├── ai-usage-<YYYYMMDD>-<app|mcp>-<session>.json  # pages AI cited (app chats) or opened (MCP get_note / get_topic): ids, times and groups only (§2.4 "AI usage records")
    ├── captures.json               # the memo list, CaptureIndex { version: 1, updatedAt, captures: CaptureEntry[] } (§2.7) — written by the app, read by the MCP export_prov
    ├── models/whisper/ggml-<size>.bin  # desktop only: whisper model, SHA-256 verified. Downloaded when transcription is first needed:
    │                                   #   pressing "Transcribe", a recording that has actually started with live transcription on, or an audio file
    │                                   #   arriving through the inbox. The automatic starts (inbox, recording) try once per app launch
    │                                   #   and not at all after the user cancelled the download or deleted the model in Settings
    ├── transcribe-input/<fileId>.wav[.part]  # desktop only, temporary: audio converted by the WebView to 16 kHz / mono / 16-bit and handed to
    │                                   #   Rust for one transcription job (never in media/). Removed when the job ends (done, failed,
    │                                   #   cancelled) and swept at launch; capped at 2 h per file, 1 GiB in total, 2 files at a time
    ├── asset-chats:<fileId>.json   # AI chats started from a material (§2.5)
    ├── page-text-<fileId>.json     # Text of a bound PDF, page by page (§2.5)
    ├── shared-chats:<sharedId>.json # AI chats about a shared entry, local only (§2.5)
    ├── opened/<fileId>/            # desktop only: "Open in app" — <display name> is the editable copy handed
    │                               #   to Word / Excel / PowerPoint, .graphium-base the SHA-256 of what was
    │                               #   copied (a different hash means the copy was edited and waits to be
    │                               #   brought in or discarded; §2.7 "Material versions")
    └── shared-projection.json      # labels/process extracted from shared notes (§7.6)
```

Media binaries keep their original file extension (derived from the
uploaded filename, falling back to the MIME type) so the `media/`
folder stays usable outside Graphium — a JPEG is a plain `.jpg` file
you can open directly. Files saved by older desktop builds
(≤ v0.18.x) had no extension; on startup the desktop app renames them
in place using the `.meta.json` sidecar, and readers still resolve the
extensionless form as a fallback.

Concrete paths and naming may vary between provider implementations;
treat the layout above as a guide, and `local.ts` /
`filesystem.ts` / `server-fs.ts` as authoritative.

### 6.4 Server-side data directory (Node / Tauri sidecar)

When a Node server runs (desktop sidecar or self-hosted Docker), it
keeps its own state under `data/` (dev mode where the current working
directory is writable) or under the OS-specific application data
directory on packaged desktop builds:

| Platform | Default path |
|---|---|
| macOS | `~/Library/Application Support/com.graphium.app/server-data/` |
| Windows | `%APPDATA%\com.graphium.app\server-data\` |
| Linux | `$XDG_DATA_HOME/com.graphium.app/server-data/` (fallback: `~/.local/share/com.graphium.app/server-data/`) |

Earlier desktop builds (≤ v0.12.0) stored this state under
`~/Documents/Graphium/server-data/`. On the first launch of a newer
build, the sidecar copies `models.json`, `profiles.json`, and the
`usage/` directory from that legacy path into the new location if the
new path does not already contain them. The legacy files are left in
place so they remain available for manual recovery. The move was
forced by macOS Sequoia's TCC: a sandboxed sidecar spawned by Tauri
cannot reliably read files under `~/Documents/`, but the Application
Support directory is exempt from that prompt.

The schemas:

| File | Purpose |
|---|---|
| `models.json` | Registered LLM models (`ModelConfig[]`). On Tauri builds API keys live in Keychain instead; `models.json` only stores metadata. The optional `rate` field carries pricing (`{ input, output, cacheRead?, cacheWrite?, currency: "usd" | "jpy" }`); USD is the default if `currency` is omitted. The optional `vision` boolean records whether the user marked the model as able to read images; when it is absent, Graphium guesses from the provider and model ID (`src/lib/model-vision.ts`). It is stored only when it differs from that guess. |
| `profiles.json` | Agent profiles (system prompts). |
| `ai-usage-log.json` | Raw AI usage events for the last 90 days. Each entry: `{ ts, feature, provider, modelId, modelConfigId?, inputTokens, outputTokens, cacheReadTokens?, cacheWriteTokens?, reasoningTokens?, totalTokens, durationMs?, rateSnapshot?, cost?, costCurrency? }`. The `feature` field identifies the calling pipeline (`wiki.ingest`, `wiki.lint`, `agent.chat`, `prov.from-url`, `embedding`, …). The legacy `costUsd` field is still tolerated when reading older logs. |
| `clip/token` | The Web clip pairing token (256-bit, mode 0600). Regenerated from Settings. |
| `clip/inbox/<id>.json` | Clips sent by the browser extension that the app has not received yet: `{ id, url, title, text?, doi?, clippedAt, receivedAt }`. The app deletes each one after turning it into a memo and a quote. |
| `ai-usage-summary.json` | Monthly aggregates kept indefinitely. On server boot, events older than 90 days in `ai-usage-log.json` are folded into this file (`{ month: "YYYY-MM", feature, provider, modelId, callCount, inputTokens, outputTokens, …, costByCurrency }`) and removed from the raw log. `costByCurrency` is a partial map keyed by currency (`{ usd: 1.23, jpy: 184.5 }`) so USD-billed and JPY-billed models can coexist. |

`models.json`, `profiles.json`, `ai-usage-log.json` and
`ai-usage-summary.json` are written with mode `0600` (owner only; not
applied on Windows). A file created by an older build keeps its mode until
the next time it is written.

`rateSnapshot`, `cost`, and `costCurrency` are populated when the
calling model has a `rate` configured (Settings → AI → per-model
Pricing). The snapshot is written at call time so price changes do
not *automatically* rewrite historical costs. To fix a mistyped price,
the user can trigger `POST /api/usage/recalculate` (the "Recalculate
cost" button on the Usage tab): it rewrites `rateSnapshot` / `cost` /
`costCurrency` for every raw event that resolves to a registered model —
first by `modelConfigId`, then by `provider`+`modelId` (header-injected
calls store a placeholder `modelConfigId`, so model name is the reliable
key) — using that model's current `rate`. Token counts are preserved;
events with no matching priced model are skipped, and the monthly
summary (older than 90 days) is left as-is.
The Usage tab converts to the user's chosen display currency at render
time using the `displayCurrency` / `usdJpyRate` settings persisted in
localStorage.

### 6.5 Linked files and the data places ledger

A **linked file** is a material that points at a file inside a folder the
user registered as a **data place** (shown in the app as **Linked folders**; an organization's synced folder, a
lab NAS) without copying it and without reading its contents. Desktop app
only. Graphium keeps a small record of *where the file is* and *what it
looked like when it was recorded*; the bytes stay where they are.

**In the media index.** A linked file is an ordinary `MediaIndexEntry`
with `type: "url"` (so every list, folder, `usedIn` and graph feature that
already handles URL materials keeps working) plus an optional `link`:

```ts
type MediaLink = {
  placeId: string;       // id of the data place (see the ledger below)
  relPath: string;       // path inside the place, "/"-separated, no leading "/"
  size: number;          // bytes, when recorded
  mtimeMs: number;       // modified time, ms since the epoch, when recorded
  recordedAt: string;    // ISO 8601, when this record was taken
  history?: MediaLinkSnapshot[]; // earlier records, newest first, at most 20
};
type MediaLinkSnapshot = { size: number; mtimeMs: number; recordedAt: string };
```

The entry's `url` is `graphium-place://<placeId>/<relPath>`, with the id
and each path segment passed through `encodeURIComponent` (segments are
joined by a literal `/`). A parsed URL is rejected when it has an empty
segment, `.`, `..`, or a segment containing `/` or `\`. An entry counts as
a linked file only when `type` is `"url"`, `link` is well formed, and the
place id and relative path in `url` equal the ones in `link`. `name` is the
file name, `urlMeta.domain` is the place's name (kept in step when the
place is renamed) and `urlMeta.description` is `relPath`. No absolute path
is stored anywhere in the index.

`type` stays `"url"` and the media index version is **not** bumped: `link`
is an optional addition (§8), older builds read the entry as an ordinary
URL material, and the `graphium-place://` scheme is never fetched as a web
page (the URL text loader, ingest, translation and Web clip paths skip
it). A build that predates the field simply does not know the file can be
opened.

**State.** The state of a link is computed on demand, never stored. The
desktop app asks Rust for the current `size` and `mtimeMs` of every
visible link in one call (at most 2000 items per call) and compares:

| State | Meaning |
|---|---|
| `ok` | the place is reachable, the file is there, and `size` and `mtimeMs` equal the record |
| `changed` | the file is there but `size` or `mtimeMs` differs |
| `missing` | the place is reachable but the file is not there (also: it is a symbolic link, not a regular file, or resolves outside the place) |
| `unreachable` | the place's folder cannot be reached right now (a probe waits at most 3 seconds) |
| `unregistered` | the place id is not in this device's ledger |

Only size and modified time are compared; the contents are never read, so
an edit that keeps both unchanged is not noticed. **Record the current
state** rewrites `size` / `mtimeMs` / `recordedAt` and pushes the previous
values onto the front of `history` (kept to 20). A damaged `history`
element is dropped on read; a damaged core makes the link unreadable and
the UI says so.

**The ledger (per device).** Which folder a place id means on *this*
computer is kept by Rust in `places.json` directly under the app config
directory (`app_config_dir`), never in the data folder, so it is not
synced between devices:

```json
[ { "id": "<uuid>", "name": "Lab share", "root": "/Volumes/lab/shared" } ]
```

`root` is the canonicalized absolute path at registration time. `name` is
at most 80 characters. The file is written through a temporary file and a
rename. A missing or unreadable ledger reads as empty (every link is then
`unregistered`).

**The marker file.** On registration Rust writes `.graphium-place.json`
directly under the place's folder, so that another device or person who
registers the same folder gets the same id:

```json
{ "id": "<uuid>", "name": "Lab share" }
```

The marker is created only if absent (never overwritten) and is read with
a 64 KiB cap; a symbolic link, or a file that is not valid JSON with a UUID
`id`, is ignored and left alone. If it cannot be written (read-only
folder) the place gets a device-local id and the settings row says it is
used on this device only. If the marker's id is already in the ledger
under a different folder, the new place also gets a fresh device-local id.
Unregistering removes only the ledger entry; the marker and the files
stay.

**Provenance export.** The note's PROV-JSON-LD export carries, for a
linked material, `graphium:placeId`, `graphium:relPath`,
`graphium:fileSize` and `graphium:fileModified` (an `xsd:dateTime`). The
absolute path and the history are not exported.

**Source data.** A small material made by analysis (a summary table, a
figure) can name a linked file as its **source data**: a 40 GB `raw.csv` is
linked, `summary.csv` is imported, and `summary.csv` gets `raw.csv` as its
source data. The parent's `fileId` goes into the existing
`MediaIndexEntry.derivedFromAssets`; there is no new field and the media
index version is not bumped. Rules (`src/features/linked-files/link-origin.ts`):

- A parent must be a linked file (`isLinkedEntry`). Linked files are
  `type: "url"`, so they never trip `hasExtractedImages` /
  `hasExpandedOffice`, which read "some material has this one in
  `derivedFromAssets`" as "already extracted". Naming a PDF or an Office
  file as a parent would make it look extracted when it was not.
- A child must not be a linked file, and its `type` is `image`, `pdf`,
  `document`, `data`, `video` or `audio` (not a memo, an AI conversation or a
  URL bookmark). Parent is always linked and child never is, so there is no cycle.
- Other derived-from ids (such as the PDF an extracted image came from) are
  kept; the UI removes only linked parents. Archived linked files are not
  offered as candidates, and an id the index no longer has is not shown.
- Writes re-read the index, save only when something changed, and fire
  `MEDIA_INDEX_CHANGED_EVENT`.

Graphium does not read the source data to check the relationship. It is a
record a person made. The note's PROV-JSON-LD export writes it as
`prov:wasDerivedFrom` from the material to the linked file's `Entity`
(which carries the `graphium:placeId` fields above), when the parent is in
the media index.

**Reading contents (on demand only).** Graphium reads a linked file's
contents only when the user asks, through `place_read_file` (ARCHITECTURE.md
§4.2): **Show contents** displays a PDF or an image from a `blob:` URL, and
**Import as table** reads a `.csv` / `.tsv` / `.txt` / `.dat` file into the
import dialog. Nothing is cached or copied, and the original is not
registered as an asset: the table's `source.fileId` is the linked material's
id. The size and modified time at the moment of reading are kept with the
table so a later change can be flagged: `source.derivation.fromSize` /
`fromMtimeMs` on a filtered table, `source.linkedStat` (`{ size, mtimeMs }`)
otherwise. Both are optional (absent in older notes and on tables not made
from a linked file); when the file's current size or modified time differs,
the table's source badge shows "The original data has changed". Re-importing
reads the linked file again, and only when the material is one this note
already uses (`usedIn` lists the note); otherwise nothing is read. The import
dialog shows "File read: <place name> / <path>" before the user confirms.
If `options.toEnd` is set, re-importing extends `endRow` to the current last
line of data. Without it (older notes, or an end row set earlier by the user)
`endRow` is kept, and the dialog reports the rows after it with a button to
extend. The 1,000-row limit of note tables applies to linked imports too.

**A filtered copy is an ordinary asset.** When the import dialog filters a
linked file (columns and conditions), the small result CSV is registered as a
normal material with the linked file in its `derivedFromAssets`. That copy is
stored like any other asset, so search, AI ingest and sharing can reach it.
The linked original is never copied or kept, but the filtered rows are.

**Not part of this feature.** Searching or extracting the contents of a
linked file; using one directly in a chart (a table imported from it can be
charted like any table); AI ingest or translation; sharing a linked file itself (it is skipped in bulk share and
the share action is hidden); linking a whole folder at once (up to 500
files can be picked together); converting a link into a copy. For the Tauri commands and their
guards see ARCHITECTURE.md §4.2.

## 7. Shared storage and Library

The Library / Fork features run on a separate, content-addressed
abstraction that lives alongside (not under) `StorageProvider`. Defined
in `src/lib/storage/shared/types.ts`.

### 7.1 `SharedEntry`

```ts
type SharedEntryType =
  | "note" | "reference" | "data-manifest"
  | "template" | "knowledge" | "report" | "comment" | "proposal";

type SharedEntry = {
  id: string;                  // uuidv7
  type: SharedEntryType;
  author: AuthorIdentity;
  created_at: string;
  updated_at: string;
  hash: string;                // SHA-256 of body + meta (excluding hash itself)

  prov: {
    derived_from: string[];    // lineage within the shared pack
    local_origin?: string;     // informational only — origin in personal storage
  };

  history?: HistoryEntry[];    // hash log for minor revisions on same id
  version?: number;
  supersedes?: string;         // major-revision predecessor
  superseded_by?: string;
  attestations?: Attestation[];

  status?: "active" | "unshared";
  unshared_at?: string;
  unshared_by?: AuthorIdentity;

  extra?: Record<string, unknown>;  // type-specific narrowing
};
```

Key model choices:

- **`id` is uuidv7** (sortable, monotonic, content-independent).
  Persists across edits.
- **`hash` is content-addressed** over body + metadata (excluding hash,
  history, and `superseded_by` to avoid self-reference). Text cut through
  the middle of an emoji leaves half of a character pair (a lone
  surrogate), and the desktop shell cannot read a JSON file that holds
  one: the entry would not be listed and could not be withdrawn. So such a
  half in the envelope's fields (the title and the other metadata) becomes
  U+FFFD both in the file and in what is hashed (`withoutBrokenChars` in
  `src/lib/storage/shared/hash.ts`). The body is stored as base64 and is left
  as it is.
- **Minor vs major revision** — same-`id` writes append to `history`;
  major changes mint a new id and link back via `supersedes`. A
  `HistoryEntry` is `{ hash, updated_at, updated_by, change_kind: "minor"
  | "major", note? }` — the *previous* `hash`/`updated_at`/`updated_by`,
  pushed just before the overwrite. `share-note.ts` / `share-media.ts` /
  `share-reference.ts` all append one on their "isUpdate" path via the
  shared `appendHistory` helper (`src/features/sharing/share-history.ts`);
  entries capped at 50, oldest dropped first. `history` is excluded from
  the hash computation (`HASH_EXCLUDED_KEYS`), so appending a history
  entry never changes `hash` on its own. If the prior entry cannot be
  read (first share, deleted, no permission), the write proceeds without
  history rather than failing the share. The Library's version column
  reads `history.length` as an update counter (`library.updateCount`);
  the detail panel lists the entries newest-first (`library.detail.history`).
- **Tombstones, not deletes** — `status: "unshared"` is the recovery
  path for accidental sharing. Hard delete is provider-optional.
- **Knowledge is one type** — Knowledge (wiki) pages share as a single
  `"knowledge"` type; the internal classification (`summary` / `claim` /
  `atom` / `synthesis`) travels in `extra.wikiKind`. `WikiKind` is an
  evolving vocabulary, so it is kept out of the shared format's folder
  structure — older builds can still list, preview, and fork an entry
  whose `wikiKind` they do not know.
- **A shared body holds only what the sharing build knows** — before
  anything else, the copy loses every top-level field and every field of
  the first page that the build's types do not list, and every page after
  the first (`withoutUnknownFields` in
  `src/lib/document-unknown-fields.ts`, called first in `sharedScopeOf`,
  so media on a dropped page is not uploaded as a blob either). Such a
  field was written by a newer build or another tool, and this build
  cannot tell whether its content may leave the author's machine; pages
  after the first are not shown in the editor, so the author would share
  them unseen. The author's own file keeps all of it (§8, "Fields a build
  does not know"). The readable copy and its provenance file (§7.8) are
  built from the same reduced document. Notes that hold only known fields
  on one page — every note a current build writes — share exactly as
  before. What the shared copy itself already holds is a separate matter:
  see "Fields of a shared entry a build does not know" below.
- **What the author removed from the page is not in the shared body** —
  a document keeps records beside the text, and removing something from the
  text leaves most of its records in the author's own file, so that undo, or
  pasting back what was cut, restores it. The same goes for settings that are
  no longer in use and for names as they were before a change. The copy leaves
  these out.
  `sharedScopeOf` in `src/features/sharing/shared-scope.ts` does all of it,
  for the body and for the readable copy's provenance file (§7.8):

  | Removed from the page, or no longer in use | Left out of the copy |
  |---|---|
  | A block | Every entry keyed by its id (`tableMeta`, `mediaOcr`, `imageAnnotations`, `highlights` and others in §2.2) |
  | A column or a row of a table | Its choices, column behaviors, row links and edge names. Behaviors that apply even when no header has that name (`note-link`, `datetime-auto`, `planned-input`) stay; the page shows the names of the first two beside the table name |
  | A line between two rows in the process diagram | Its name. A name stays while the line can still be drawn: the receiving row names the other in its `planned-input` column, or both rows have a note. Rows that share a note are one box in the diagram, and the name of its lines is kept under the first of those rows, so that name stays as well |
  | An image, by putting another in its place | The text read from the old image. The author's own file drops it as well (§2.3, "Image OCR"), but a note edited with an earlier build may still hold it, so the copy leaves out any `mediaOcr` entry older than the material now in the block. It also leaves out an entry on an image that is still on another website, since Graphium does not read text from those. Dates are not compared in a note forked from a shared one. In a note made from another one (`derivedFromNoteId`: a duplicate, a continuation that was split off), they are compared only for images whose material was added to the library after the note was made. The other images there can be newer than their own reading |
  | An `@` label | The record of its target in `knowledgeLinks`, `noteLinks` and `citedAssetFileIds`. A record stays when it is not certain that its label is gone, for example when the same block shows an `@` label that no record explains. The records of an AI chat (`chat:`) and of a cited shared entry (`shared:`) stay as well, because their titles cannot be looked up; the pages Graphium writes keep only the id in them. So does the `noteLinks` entry of a note that was made from this one: that line does not depend on an `@` label, and it holds only ids |
  | A table, column or row that a Python block wrote to | The values the block remembers having written there |
  | A table or column that a Python block read or wrote to, by deleting or renaming it | Its name in the record of what the block read (`inputs.tables`, `inputs.skip`). The digest of what it read (`inputs.sha256`) stays, so leaving the name out does not change whether the block says that a table has changed |
  | A variable of a calculation block | The column its answer was sent to (`targets`) |
  | A column of a table that was filled from a file through a filter | Its name in the record of that filter (`source.derivation.columns`). The number of columns stays, because the page shows it. Conditions that were never filled in are left out too |
  | A panel of a chart (by splitting the chart into fewer), or its right axis | The axis names and ranges, marks and annotations of that panel, and the name and range of the right axis. When panels are joined, the axis names of a panel that shares another panel's axis are left out as well |
  | A column left from another chart type: X and the error column of a histogram or a box plot, the group column of any other type | Its name, unless a table header or a calculation variable in the note still shows that name. In a series that reads a data table block the name stays, because those columns are read from the file. The names of the columns a chart does use are copied as the chart holds them, even after the column is renamed or deleted, or its whole table is deleted. The chart then cannot draw that column. Were these names left out, a proposal that only changes the table would count the chart as changed, and taking that change in would clear the columns in the author's chart |
  | The title, changed in the side peek | The earlier title, which stays in `pages[0].title` |
  | The name of the source, in a note made from a web page, a PDF or another document | `sourceTitle`, `sourcePdfName` and `sourceDocumentName`, once neither the title nor the text shows the name. Which source it was (`sourceUrl`, `sourcePdfFileId`, `sourceDocumentFileId`) stays, because the lineage shows it |
  | The earlier title of another note whose output a step uses | `targetNoteTitle` is written as that note's current title, which is what the page shows. It is copied as recorded when the author's library has no such note. The names of the step and of the output (`targetStepTitle`, `targetEntityLabel`) are always copied as recorded. Opening the note brings them up to date, together with the table row that shows the output's name |
  | Text of a Knowledge page with `topicMarkdown` | The sentences and citations the page no longer shows. The lines of `topicMarkdown` that the page still shows are copied as they are; the others are replaced with what the page shows in their place, so text the author removed or corrected does not come back through the reader's next AI rewrite. Text the author only added, or moved below the References heading, may be missing from it. A citation on a replaced line keeps its quoted passage only while the sentence it closes, and any uncited sentence next to it, is unchanged; otherwise only the source id is copied. A line that holds only citations, with or without punctuation and brackets, has no sentence to compare, so once any line is replaced, only its source ids are copied. An edit that changes only formatting, spacing or brackets does not count as a change. A period that may belong to an abbreviation (`et al.`, `Fig.`) is not read as the end of a sentence, so what follows it counts as the same sentence. Check results are copied as they are: `sourceCheck.entries[]` holds the sentence as it was when it was checked (`statement`) and the reason for the verdict, and `grounding.validity.rationale` may repeat it. The page shows them (the world check's only while **Use world grounding** is on), and clearing the result removes them |

  Table records in the old form (`indexTables`, `logTables`) are turned into
  `tableMeta` first, as opening the note does. Templates follow the rows for
  blocks, tables, and the settings of Python, calculation and chart blocks
  when they are saved, shared or exported. Saving from the main editor drops
  a few of these records from the author's own file as well: the text of a
  replaced image, the `memoQuotes` and `imageAnnotations` of a deleted
  block, the links that start or end at a deleted block, and the
  `noteLinks` whose `@` label is gone. A copy shared before this rule keeps
  what it had until it is shared again. Sharing a template adds a new entry
  each time, so an earlier one stays until it is unshared.
- **A `"note"` / `"knowledge"` body is a `GraphiumDocument` JSON, minus
  the private history** — by default `chats` (§2.5) and
  `documentProvenance` (§2.4) are dropped from the shared copy
  (`stripPrivateHistory` in `src/features/sharing/shared-scope.ts`, applied
  before the hash is computed, so `hash` covers what the reader actually
  gets). Sharing publishes the record, not the trial and error behind it. The Settings → Sharing switch
  "Include AI chats and edit history when sharing"
  (`graphium-share-include-private-history`, default off) and the bulk
  share dialog's checkbox turn it back on per share. The edit history holds
  text that was deleted or changed (`summary.contentDiff`), so that text is
  shared with it. The structured
  fields that trace back to a memo are dropped whether the switch is on
  or off (`stripMemoTraces` in `src/features/sharing/strip-memo-traces.ts`,
  at the same point in the flow): `pages[].memoQuotes` (§2.2), links whose
  `targetNoteId` is `memo:<captureId>`, and in `wikiMeta` the `memo:`
  entries of `derivedFromNotes` and `procedureContext.derivedFromNotes`,
  the `[[source:memo:…]]` citations in `topicMarkdown`,
  `evidenceSpan` and the decision, rule and observation frames when a
  memo is among the sources (they copy source text word for word), and
  the whole `sourceCheck` when a memo was checked (its overall verdict
  includes the memo). When the history is shared, a document that traces
  back to a memo also loses the `memo:` entries of
  `documentProvenance.activities[].used` and every revision's
  `summary.contentDiff`, which holds whole block text. A citation of a
  memo is shown as `@<first line of the memo>`, so that label becomes the
  fixed word `@Memo` (`@メモ`); the document does not record which label
  belongs to which link, so a label stays only when a link to something
  other than a memo backs it. Template bodies get the same label rule.
  The rest of the text in `blocks` is what the author chose to share and
  stays, including a `quote` block. **AI chats shared through the switch
  are not rewritten**, so a chat that quoted a memo still carries that
  text; turning the switch on is the author's choice to hand them over.
  A copy shared before this rule keeps these values until it is shared
  again. **Records that only the author's own app uses** are dropped
  whether the switch is on or off as well (`stripLocalRecords`): the titles
  of applied skills (`generatedBy.skills`, `wikiMeta.skillsUsed`), the path
  in `importSource` (its `contentHash` stays), `templateFrom` of a personal
  template, `wikiMeta.passageContexts` (sentences next to a quoted
  passage, which the page never shows), and `citations` of chat messages
  (§2.5; the text given to the AI can come from notes that are not shared).
  **Sources that are not in the destination folder** get the same
  treatment, but only when the author chooses it at share time: before
  sharing (and before moving to another folder), `decideHiddenSources`
  (`src/features/sharing/unshared-sources.ts`) collects the ids the
  document points at (page links, `noteLinks`, and in `wikiMeta` the
  sources, passages, source-check entries and `[[source:…]]` citations),
  and counts an id as present only when the local note or knowledge page
  has a `sharedRef` whose entry is in the destination folder. Anything
  else — not shared, shared to a different folder, a PDF or URL material,
  or a note that cannot be opened — counts as absent. If any are absent,
  the user picks **Share without them** (default), **Share as is**, or
  cancel. Without them, `stripUnsharedSources` removes those ids the way
  memos are removed, replaces their `@<title>` labels with
  `@Unshared source` (`@共有していない資料`), and also drops them from
  `noteLinks` and `citedAssetFileIds`, which the readable copy's
  `.prov.jsonld` would otherwise name. The summary text of a knowledge page stays. The local
  document keeps everything; only the shared copy and the readable copy
  change. Everything else travels unchanged — the rest of `pages` (blocks,
  `labels`, `provLinks`), `noteContexts`, `forkedFrom`, `templateFrom` of a shared or built-in template, `sharedRef`, `wikiMeta` —
  because the shared projection (§7.6) and the reverse links read them. The shared
  format version is unchanged: these fields were already optional, so an
  older build reading a newer shared copy simply finds them absent.
  Version snapshots (`snapshot:<snapshotId>`, §2.4) and the memos
  themselves (`captures.json`, §2.7) are stored outside the document
  altogether, so they do not travel with a share either.
- **`"template"` body is a `PageTemplate`, not a `GraphiumDocument`** —
  sharing a page as a template writes the (previously dormant)
  `PageTemplate` JSON (`src/features/template/types.ts`: `name` /
  `pageTitle` / `blocks` / `labels` / `attributes` / `tableMeta` /
  `mediaInlineLabels`) instead of a note. A template does not carry
  lineage, chats, or shared refs — only the page's blocks and label/table
  behavior, without the row note links (`tableMeta.noteLinks`), which point
  at the sharer's own notes. `attributes` (step checked / executor / status) lives only in
  the runtime `LabelStore`, never in `GraphiumPage`, so the share dialog
  passes a snapshot of it explicitly; entries whose block carries no label
  are dropped. Those attributes are restored when a shared template is
  **inserted** via `/template`; the "new note from template" path cannot
  restore them, because `GraphiumPage` has nowhere to store them.
  `extra` narrows to `{ title, description, stepCount, labelCount,
  pageTitle, sourceNote?, blobs? }`. `sourceNote` is `{ id, title? }` of the
  sharer's own note the template was shared from. The `id` only means
  something on the sharer's machine, so the Templates list offers "Open
  source note" to the author alone and shows other people's as a title only.
  The share dialog has a checkbox (default on) to share the source note's
  title too; when off, `sourceNote` holds the `id` alone and everyone else
  sees "Not recorded". Embedded media follow the same auto-blob path as
  note sharing. Re-sharing does **not** track a prior version — every
  share of a page mints a brand-new `id` (`sharedRef` on the source note
  is left untouched, since a template is an independent handout, not a
  copy-of-record).

**Template file (`.graphium-template`)** — a template can also be handed over
as one JSON file (email attachment) to someone who cannot read the shared
folder (`src/features/template/template-file.ts`):

```ts
type TemplateFile = {
  format: "graphium-template";
  version: 1 | 2;           // 2 only when the template contains something added after v0.195.0; a reader rejects any version it does not know
  exportedAt: string;
  title: string;
  description?: string;
  template: PageTemplate;           // media refs rewritten to `shared-blob:<hash>`
  media?: { hash: string; filename?: string; mime?: string; base64: string }[];
};
```

Embedded images / PDFs are bundled in `media` (hash = `sha256:<hex>` of the
bytes, verified on import; total capped at 25 MB, export refuses above
that). Importing saves the result as a personal template (a duplicate title
gets "（2）") and re-uploads each bundled medium as a local material, the
same way a shared template's `shared-blob:` media are restored (the
bundled `filename` / `mime` are used for the registered file, so `.docx`,
`.xlsx`, `.csv`, `.wav`, `.m4a` keep their names and types). The file carries
no source-note title (the importer sees "Not recorded"), and anything that
only means something on the exporter's side is dropped on export: recording
block ids, table row note links (`tableMeta.noteLinks`), and media that could
not be read or bundled (their `url` is emptied, shown as a broken reference).
So are entries about blocks that are not in the template, which one saved by
an earlier app version may still hold.
On import the shape of `blocks` / `labels` / `attributes` / `tableMeta` /
`mediaInlineLabels` is validated and an unknown shape is rejected.

#### Which plan row a shared note records (`extra.planRow`)

A note created from a row of a table (a column with the `note-link` behavior)
is linked to that row only inside the plan note, by local note id
(`tableMeta.noteLinks`). Local ids mean nothing on another person's device, so
when such a note is shared, the envelope says which shared plan and which row
it records:

```ts
extra.planRow?: {
  planIds: string[];     // shared entry ids of the plan; never empty
  tableBlockId: string;  // block id of the table that holds the row
  rowId?: string;        // the row's identity (the `tableRowIdentity` style on its first cell)
  rowName: string;       // the row's name, without a leading "@"
};
```

- `planIds` are read from the sharer's local plan note: `forkedFrom.sharedId`
  first (the plan they forked), then `sharedRef.id` when that note is itself
  shared as a note. A plan that is neither forked from a shared entry nor
  shared gets no `planRow`.
- The plan note is found from the note's `derivedFromNoteId`, then from the
  notes that link to it (newest first, at most 8 are opened). Whether the note
  is a plan (`kind`) does not matter; a table with a `note-link` column is
  enough.
- Nothing is added to the local note or to the shared body. The value is
  rebuilt from the local plan note on every share by the author. When it cannot
  be rebuilt on a re-share (the local fork of the plan was deleted, for
  example), the previous version's `planRow` is kept; it goes away only when
  the note is unshared. An update by someone else (`extra.acceptsUpdates`)
  carries it over unchanged, and moving the entry to another shared folder
  carries over the value from the folder it leaves.
- Readers match a record to a row of the plan they have open by `rowId`; when
  the record has no `rowId`, or the plan has no row with that id, by
  `tableBlockId` plus the row name (trimmed, lower-cased, leading "@"
  removed). Forking a shared note keeps block ids and row identities, which is
  what makes the match work across people. A record that matches no row is
  still listed, separately.
- This is a pointer, not a status. No due date, owner or progress is stored;
  "who recorded this row, and when" is read from the matching entries'
  `author` and `updated_at`.
- Shape and size are validated on read (`parsePlanRowRef`), because the
  envelope is written by other people: only the first 8 `planIds` are looked
  at, ids longer than 128 characters are dropped, and `rowName` is cut at 300
  characters. A malformed `planRow` is treated as having none. The match is
  self-declared, like the author's name: anyone who can write to the shared
  folder can point a note at any plan.
- The list in the plan note (header badge and right panel) is shown for a
  note you own, the original or a fork, in the desktop app. A read-only view
  of the plan in the shared folder lists the matching records by row name.

**Forking and row links.** `forkSharedNote` keeps, in the fork, only the table
row links (`tableMeta.noteLinks`) that you made yourself: the note must exist on
the forking device, and one of your own notes for this entry (the note you
shared, or an earlier fork) must link a row to it too. For the other links it
turns the rows' first cells from "@name" back into "name" (the row identity and
other cell styles stay), and removes the matching entries from the document's
`noteLinks`. Forking your own shared note, with its body as you shared it, keeps
every link to a note on the device.

#### Checklist count of a shared note (`extra.checklist`)

So that the list of row records can say how many checklist items were checked
without opening every record, a shared note's envelope carries a count of the
body's checklist:

```ts
extra.checklist?: {
  checked: number;   // checklist items that are checked
  total: number;     // checklist items; never 0 (the key is absent instead)
  bodyHash: string;  // the body that was counted; equals extra.bodyHash
};
```

- Notes only. It is counted the way `NoteIndexEntry.checklist` is (§5): the
  `checkListItem` blocks of the first page at any depth, skipping items with
  no text. A note without a checklist gets no key.
- It is a mirror of the shared body, not a state. Every write that changes the
  body counts again from the body it writes: sharing and re-sharing by the
  author, and an update by someone else (`extra.acceptsUpdates`). Restoring a
  previous version brings back that version's value together with its body.
  Nothing is added to the local note, the shared body or the note index.
- Readers use it only when `checklist.bodyHash === extra.bodyHash`. A version
  of the app that does not know the key carries `extra` over when it rewrites
  the body (on an update by someone else; from the release after v0.197.2 also
  on the author's re-share), so `bodyHash` moves on while the old count stays;
  the mismatch makes readers ignore it.
- A device also keeps its own count, taken whenever it reads a shared body
  whose hash checks out (opening the record, for example), with the other
  derived metadata and keyed by the entry's `hash`. When that count exists for
  the current `hash`, readers use it in preference to the envelope's, because
  it was counted from a verified body rather than declared. Listing the
  records does not read bodies, so for a record whose envelope has no usable
  count — one shared by a version that does not write the key — nothing is
  shown until the body has been read on this device or the record is shared
  again. With neither count, nothing is shown: "no checklist" and "not known"
  look the same.
- Shape is validated on read (`parseChecklistCount`), because the envelope is
  written by other people: integers, `1 ≤ total ≤ 9999`,
  `0 ≤ checked ≤ total`. Like the author's name, the envelope's value is
  self-declared: anyone who can write to the shared folder can write a count
  that does not match the body, and it is shown until this device has read
  that body.
- The count is shown as "checked/total" next to each record in the plan's row
  records. It is not turned into a percentage, a progress bar, a sort order or
  a warning: items do not weigh the same, and a checklist is not always a list
  of things to do.

#### Fields of a shared entry a build does not know

A shared entry can hold fields the running build has never heard of, in the
envelope or in the body: a newer build on another device wrote them. The
provider reads and writes the file as JSON without a schema, so they survive
reading. From the release after v0.197.2 on they also survive the writes that
rebuild an entry under the same `id`
(`src/features/sharing/entry-unknown-fields.ts`):

| Write | Envelope fields the build does not know (top level, `prov`, `extra`) | Body fields the build does not know, and pages after the first |
|---|---|---|
| The author's re-share of a note, a Knowledge page or a proposal (`shareGraphiumDocument`) | Kept (`carryUnknownEntryFields`). Builds up to v0.197.2 rebuild the envelope and drop them. | Kept when the stored body and the new body have the same `version` (`carrySharedBodyUnknownFields`). Builds up to v0.197.2 write the new body alone. |
| An update of an accepting note by someone else (`updateSharedNoteFromCopy`) | Kept, as before (the envelope is spread). | Kept under the same condition. Builds up to v0.197.2 write the new body alone. |
| The author's re-share of a material or a reference (`shareMedia`, `shareReference`) | Kept. Builds up to v0.197.2 drop them. | Not applicable: a material has an empty body, and a reference's body (`{ url, title, domain, description }`) is rebuilt as before. |
| Switching *accepting updates*, editing a comment, unsharing | Kept, as before (the envelope is spread; the body is not touched). | Untouched. |
| Restoring a previous version (`restoreSharedVersion`) | Top level and `prov`: the current entry's are kept. `extra`: replaced by the restored version's `extra`, as before, so an unknown key comes back with the value it had in that version and one that only the current entry holds is dropped. | The restored version's body is written back byte for byte. |

What "kept" means, and its limits:

- Only what the shared entry already holds is kept. A field of the author's
  local note that the build does not know, and its pages after the first, are
  still never sent (see the bullet on shared bodies above). When both sides
  have an unknown field of the same name, the shared value stays.
- "Known" for the envelope means listed in `KNOWN_ENTRY_KEYS` and
  `KNOWN_PROV_KEYS`, which the type check ties to `SharedEntry`. `extra` has
  no type, so the keys each entry type's writers set are listed by hand in
  `KNOWN_EXTRA_KEYS_BY_TYPE`; a unit test checks the lists against what the
  writers actually write. Known fields behave exactly as before — a re-share
  still drops `extra.updatedBy`, for example. A key written only on another
  entry type counts as unknown here and is kept.
- Values are copied as they are, never read. A value that mirrors the body
  goes stale when an older build replaces the body under it, so such a key
  must record the `bodyHash` it was computed from (as `extra.checklist` does)
  and readers must ignore it on a mismatch.
- A kept envelope field is covered by `hash` like every other field: the
  writing build hashes the envelope it writes.
- The body is mixed only when both `version` numbers are equal. When the
  stored body's `version` is lower, or it cannot be parsed, or one
  of its pages is not an object, nothing is copied from it and the new body is
  written alone, as before; the envelope's unknown fields are kept all the
  same.
- **A stored body with a higher `version` is not overwritten at all**, from
  the release after v0.198.3 on. When the body stored in the shared folder has
  a `version` above the build's own `MAX_DOCUMENT_VERSION`, the author's
  re-share (note, Knowledge page, proposal) and an update of an accepting note
  by someone else stop before uploading any media blob or writing anything
  (a proposal's base-version blob, which is content-addressed and put before
  the share starts, may already be there), and
  return `NEWER_SHARED_COPY_ERROR` (`isNewerSharedBody` in
  `src/lib/document-version-gate.ts`); the app shows it where it shows any
  other share failure. The build does not know that shape, so replacing the
  body with one in its own shape would remove what the newer build added. The
  check reads `version` as a number (a string of digits counts, as it does in
  the check on the local document): a body without one, with one that is not a
  number, or one that cannot be parsed, is written over as before. On an update the order is: not
  accepting → the usual refusal; the entry changed since it was read → the
  usual conflict; then this check. On the author's re-share this check comes
  before the conflict check, so a note a contributor updated from a newer
  build reports this instead of a conflict. Restoring a previous version is
  not stopped: it writes the stored bytes back and builds no body of its own.
  Materials and references have no document body and are not checked.
  *Move to another shared folder* is stopped the same way when the body in the
  folder it moves from is newer (`isSharedCopyNewer`, checked in the app before
  it builds anything): a move writes a new entry from the local note into the
  other folder and then removes the old one, so it would replace the newer
  body too. Unsharing, switching *accepting updates* and comments do not build
  a body and are not stopped. Builds
  up to v0.198.3 overwrite a newer body (for an accepting note, the previous
  version is kept among the five).
- A move to another shared folder does not carry the old entry's unknown
  fields to the new one: the entry in the other folder is written as a first
  share (its history also starts again), and the old entry becomes a
  tombstone. Only the stop for a newer body applies to it.
- When something is copied into the body, the entries of the stored
  `extra.blobs` that the written body still refers to are kept in
  `extra.blobs` too, so that unsharing another entry does not delete a blob a
  kept page shows. Entries the written body no longer refers to are dropped,
  as before.
- The readable copy and its provenance file (§7.8) are built from the body
  before anything is copied into it, so they are unchanged.
- The removal a user asks for at share time (*share without* a source, the
  memo traces, the private history) applies to what this build writes; it does
  not reach into a kept page or a kept field, whose content the build cannot
  read.

An entry with nothing unknown in it — every entry a current build writes — is
written exactly as before, byte for byte; unit tests compare the written file
with the previous construction.

#### Accepting updates from other people (`extra.acceptsUpdates`, `extra.updatedBy`)

For notes only, the author can switch on **accepting updates** per note:
`extra.acceptsUpdates === true` (default off; absent means off). While it is
on, someone other than the author may overwrite the note's shared body with
their own revision, one after another, instead of forking it into a separate
entry. This is an accident-prevention switch, **not a permission**: names and
email addresses are self-declared.

- `extra.updatedBy?: { name: string; email: string }` — who wrote the
  current version when it was not the author. `author`, `created_at` and
  `id` always stay those of the first share. The `updated_by` of a
  `history` row is the previous version's `extra.updatedBy`, falling back to
  `author`.
- A re-share by the author keeps `acceptsUpdates` on and carries no
  `updatedBy`. While the switch is on, the author's re-share also passes the
  `hash` it last read as `expectedHash` (see `bodyHash` below), so it does not
  overwrite a newer update (it reports a conflict instead).
- `extra.bodyHash?: string` — SHA-256 of the body bytes alone (`sha256:<hex>`,
  the same function as `BlobRef.hash`). `entry.hash` also covers `extra`, so
  flipping the switch or restoring changes it even when the body is the same;
  `bodyHash` tells whether the body itself changed. Every path that writes the
  body sets it (the author's share, a contributor's update, a restore); the
  switch change carries it over. The matching `sharedRef.bodyHash?` on the
  author's note (optional; absent on older notes) records the value from the
  last successful share. On the author's re-share of an accepting note, when
  the current entry's `extra.bodyHash` equals `sharedRef.bodyHash`, nobody else
  changed the body, so the current `entry.hash` is passed as `expectedHash`;
  otherwise the stale `sharedRef.hash` is passed and the write reports a
  conflict.
- A contributor's copy (made with `forkSharedNote`) records the version it
  was read from in `forkedFrom.hash`; an update is written with that value
  as `expectedHash`. The shared body never carries `forkedFrom` or
  `sharedRef`.
- **Previous versions.** Before overwriting an entry whose switch is on,
  Rust copies the current file to
  `<root>/_meta/versions/<id>/<UTC milliseconds, 13 digits>-<first 16 hex of the hash>.json`
  (temporary file + rename) and keeps the newest **5**, ordered by the number in
  the file name (modification times are unreliable on synced folders). If the
  copy fails, the overwrite is not done. Unsharing the note (`shared_delete`)
  removes the folder; a failure there does not fail the unshare. A previous
  version is restored by writing its body again as the current version; the
  previous-version file itself is not removed. These files are the shared
  copies exactly as they were, so records that an earlier build left in one
  stay there as long as the file does, and come back when it is restored.

### 7.1.1 Comment entries (`SharedEntryType: "comment"`)

Teacher ⇄ student feedback rides as its own `SharedEntry`, stored under
`comments/` (`TYPE_TO_FOLDER.comment`; Rust's `SHARED_ENTRY_TYPES`
allow-list carries the same folder name). A comment is written by the
commenter, not the target's owner — putting it in a separate,
author-owned envelope avoids rewriting someone else's entry. `body` is
plain UTF-8 text (the comment itself); `extra` narrows to:

```ts
type SharedCommentExtra = {
  target: string;       // the commented-on SharedEntry's id
  targetHash: string;   // that entry's hash at comment time
  blockId?: string;     // attached-to-a-paragraph case
  blockText?: string;   // paragraph excerpt at comment time (max 80 chars,
                         // a tombstone label if the block is later deleted)
  parentId?: string;    // reply target's comment id (one level only —
                         // a reply to a reply is re-parented to the root)
};
```

`prov.derived_from = [target]` records the lineage; comments are **not**
otherwise reflected in PROV (v1 decision — a comment is feedback, not
provenance material). There is no "resolved" flag: when the student
fixes the note and re-shares it, `target`'s `hash` changes, and
`splitByTargetVersion` (`src/features/sharing/shared-comments.ts`)
buckets any comment whose `targetHash` no longer matches into "comments
on an older version" — the fold-away happens automatically, without a
status field to keep in sync.

Comments are excluded from the vocabulary index, shared projection, and
blob GC (`SHARED_INDEXABLE_TYPES` / `BLOB_REFERENCING_TYPES` in
`src/features/sharing/`): they do not appear in the Library's tab list,
only inline against the entry they target.

### 7.1.2 Proposal entries (`SharedEntryType: "proposal"`)

A reader who forked a shared note can offer their edits back as a
**proposal** — the round trip Git calls a pull request. Like a comment,
a proposal is its own author-owned envelope (under `proposals/`;
`TYPE_TO_FOLDER.proposal`, mirrored in Rust's `SHARED_ENTRY_TYPES`
allow-list), because the shared folder never lets one author rewrite
another author's entry. Unlike a comment, its `body` is a full
`GraphiumDocument` JSON — the forked note as the proposer would have it
— written through the same `shareGraphiumDocument` path as a note share
(`sharedScopeOf` → auto-blob → hash → write), so previews, media,
and hashing behave identically.

`prov.derived_from = [target]`, and `extra` narrows to:

```ts
type SharedProposalExtra = {
  title: string;        // the proposing note's title
  target: string;       // the original SharedEntry's id
  targetHash: string;   // that entry's hash the proposal was built against
  targetTitle: string;  // the original's title (kept for the list, even if
                        // the original is later unshared)
  message?: string;     // short note from the proposer
  baseRef?: BlobRef;    // the *base* version's body JSON, stored as a blob
  blobs?: BlobRef[];    // embedded media, same auto-blob path as a note
};
```

- **The base version** (`baseRef`) is what makes a three-way diff
  possible: `base` (the version that was forked) vs `mine` (the
  original's current shared body) vs `theirs` (the proposal). Without
  it the diff degrades to two-way and cannot say whether the proposer
  changed a block or the original's author did. On fork, the shared
  body is stashed locally (§7.4, `fork-base-<noteId>` in app data) and
  uploaded to the blob store at proposal time. Blobs are
  content-addressed, so several proposals built on the same base share
  one blob. If no blob root is configured, the proposal is still made —
  just without `baseRef`.
- **Status is derived, never stored.** Only the proposer can write the
  proposal envelope, but only the original's author can say whether it
  was adopted, so a status field would always be written by the wrong
  person. `proposalStatus()`
  (`src/features/sharing/share-proposal.ts`) reads it back out of what
  both sides can see: original missing or tombstoned → `missing`;
  proposal id listed in the original's `extra.adoptedProposals` →
  `adopted`; `targetHash` no longer equal to the original's `hash` →
  `stale` (the original moved on); otherwise `open`.
- **`extra.adoptedProposals: string[]`** lives on the *original's*
  envelope (`note` / `knowledge`, never on a proposal). It is not a
  stored flag either: on every share, `shareGraphiumDocument` derives it
  from the note's own edit log — the `used` ids of every
  `proposal_adopt` activity (§2.4) — and writes the deduplicated list,
  in the order the proposals were adopted. It is read *before*
  `stripPrivateHistory` drops the log from the shared copy, so the
  default "don't publish my edit history" setting does not erase the
  acknowledgement. The field is omitted when nothing has been adopted,
  so envelopes written by older builds are unchanged. Consequence worth
  knowing: a proposer sees "adopted" only after the author presses
  **Update shared copy**, because that is the only moment the original's
  envelope is rewritten.
- **Reverse counting comes from the envelopes**, not the shared
  projection (§7.6): `proposalEntriesFor` / `countProposalsByTarget`
  read `extra.target` directly, so "N proposals" is right even for
  entries whose body has never been read. `SHARED_PROJECTION_VERSION`
  is unchanged.
- **One local note points at one envelope.** After proposing, the local
  note carries `sharedRef.type === "proposal"` (§7.4); re-proposing
  overwrites the same id (a minor revision with a `history` line), and
  withdrawing is the ordinary unshare tombstone. Sharing that same note
  as a plain copy is refused while it is a proposal.
- Proposals are **excluded** from the vocabulary index and the shared
  projection (`SHARED_INDEXABLE_TYPES`), and are **not** forkable — a
  proposal is a diff in flight, not a record to derive from. They *are*
  included in blob GC (`BLOB_REFERENCING_TYPES`, counting both `blobs`
  and `baseRef`), in previews (rendered like a note), and in the
  per-entry AI chat and comment threads.

### 7.2 `BlobRef`

Large binary content (images, datasets) is referenced, not embedded.

```ts
type BlobRef = {
  provider: string;            // "local-folder" | "s3" | "zenodo" | …
  uri: string;                 // file:///… , s3://… , zenodo://record/file
  hash: string;                // SHA-256
  size: number;
  filename?: string;
};
```

A single shared note can reference blobs from multiple providers (e.g.,
embedded media on a NAS, dataset on Zenodo).

In a shared note, a blob is referenced as `shared-blob:<hash>` (`hash` as above,
`sha256:<hex>`) from the `url` of an `image` / `video` / `audio` / `file` / `pdf` block, and from
the `htmlFileId` and `snapshotFileId` props of an `mcpApp` block (§2.8). A reader checks that
the bytes it read hash to the `<hash>` in the reference before it uses them.

### 7.3 Provider interfaces

Two interfaces, two axes of swap:

- **`SharedStorageProvider`** for shared text/metadata. v1 ships with
  `local-folder` only.
- **`BlobStorageProvider`** for binary blobs. Same providers may
  implement both (`local-folder`).

Both expose `verifyHash(id)` so a reader can independently check
content integrity.

`write` takes an optional `expectedHash`, the hash of the version the caller read. If the entry's current hash differs, or the entry is gone, nothing is written and the Local folder provider throws `SharedConflictError` with the current hash. The check only covers writers on the same device; two devices writing to a synced folder at nearly the same time can still both pass it. The entry file is replaced through a temporary file and a rename, so a crash during a write leaves the previous version intact.

`write` also takes `asContributor?: boolean`: when true, the Local folder provider skips its own author check and leaves the decision to Rust (see "Accepting updates from other people" in §7.1). The Local folder provider additionally offers `listVersions(id)`, `readVersion(id, name)` and `conflictCopies(type, id)`.

### 7.4 Note-side references

A personal note that has been shared carries `sharedRef`:

```ts
sharedRef?: {
  id: string;       // SharedEntry.id
  type: "note" | "knowledge" | "proposal";
  sharedAt: string; // ISO 8601
  hash: string;     // SharedEntry.hash at share time
  bodyHash?: string;     // extra.bodyHash at share time (§7.1)
  contentHash?: string;  // fingerprint of the note's own content at share time
};
```

`contentHash` tells whether the note changed after it was shared. It is
computed from the saved form of the note without `modifiedAt`, `chats`,
`documentProvenance`, `sharedRef`, `noteLinks`, `fullWidth` and
`paperSize`, so an AI chat or a display change does not count
(`src/features/sharing/shared-content.ts`). It is absent on notes last
shared by an older build; those are shown as shared, not as changed.

Where a folder of notes is usually shared, and which notes the user left
out, are remembered separately, on the device only (`localStorage`,
`graphium-folder-share`), because shared folder paths differ from device
to device:

```ts
{
  // folder path (NFC, each segment trimmed, lowercased) → path of the shared folder
  links: Record<string, string>;
  // ids of notes the user left out. Kept per note, not per folder, so that
  // renaming, merging or unlinking a folder never ticks them again
  skipped: string[];
}
```

It never causes anything to be shared by itself; it only preselects the
destination and the notes the next time the user shares that folder. An
link whose path is no longer a registered shared folder is ignored.
Which notes are new or changed is worked out from `sharedRef` when the
folder is opened, so neither the note nor the index carries it. A note
that has a `sharedRef` but no copy in any registered shared folder (it
was unshared, or the folder can't be reached) is left out, so sharing a
folder never brings back a share that was withdrawn.

`type: "proposal"` means the note is shared as a *proposal against
another note* (§7.1.2) rather than as a copy of itself. A note can
point at only one envelope, so the two are mutually exclusive.

A note created by forking a shared entry carries `forkedFrom`:

```ts
forkedFrom?: {
  sharedId: string;
  hash: string;
  authorName: string;
  authorEmail: string;
  forkedAt: string;
};
```

The fork is treated as a separate identity from the original; PROV
records the lineage between them (the fork's first revision lists
`shared:<sharedId>` in `prov:used`, the same way a note created from a
shared template does). A fork starts without the shared body's
`documentProvenance` (edit history), which belongs to the original. If the
sender included the note's `chats`, the fork keeps them without their MCP
panels.

Forking also stashes the shared body it just read, so a later proposal
can diff against the version that was forked:

```
app data key:   fork-base-<noteId>       (Drive: .graphium-fork-base-<noteId>.json)
value:          { sharedId, hash, body, savedAt }
```

`body` is the shared body **verbatim**, not re-serialized — proposals
put those exact bytes in a content-addressed blob, so several proposals
from the same base collapse to one. The stash is local only (never
written to the shared folder), and losing it is harmless: the proposal
falls back to a two-way diff. `:` is deliberately not used in the key
because the key becomes a filename, and Windows forbids it.

The stash is cleared (`clearForkBase`) once it has no future: when the
proposal is withdrawn, when it turns out to have been adopted, or when
the forked note is permanently deleted. Because the app-data channel
has no delete verb, clearing writes a value that no longer parses as a
`ForkBase`; `loadForkBase` already treats an unparsable value as "no
stash", so the outcome is identical to a delete. Clearing never fails
loudly — the worst case is a stale base surviving one more proposal.

Sharing a note also stashes the other direction — which local note a
shared entry came from — so that a proposal read in the shared library
can lead back to the note it is addressed to:

```
app data key:   shared-note-link-<sharedId>   (Drive: .graphium-shared-note-link-<sharedId>.json)
value:          { sharedId, noteId, savedAt }
```

Only the moment of sharing knows both ids, so that is where the record
is written. It is local only, and losing it is harmless: the lookup
falls back to scanning local notes for a matching `sharedRef.id` and
writes the record once it finds one. The scan runs only when the reader
asks to adopt a proposal — never while rendering. Notes shared before
this record existed, or shared in bulk, take the scan path.

A note created from a shared **template** carries `templateFrom`
instead:

```ts
templateFrom?: {
  sharedId?: string;  // template's SharedEntry.id (shared templates only)
  hash?: string;       // SharedEntry.hash at the time the template was used
  userTemplateId?: string;     // set instead of sharedId for a personal template
  officialTemplateId?: string; // set instead of sharedId for a built-in template
  title: string;      // template's extra.title
  usedAt: string;      // ISO 8601
};
```

A shared copy keeps `templateFrom` only when it names a shared or a built-in
template; the title of a personal template stays on the author's device.

A note started from a personal or built-in template (left nav "+ Note" ▾ →
"From a template…") carries `userTemplateId` / `officialTemplateId` instead
of `sharedId` / `hash`; `title` and `usedAt` are always present.

Same shape idea as `forkedFrom` (`sharedId` / `hash`) but a different
meaning: a fork is a copy of a record and inherits its facts, while a
note created from a template starts fresh — it only reuses the
template's blocks/labels, not any content or claims. Kept as a separate
field so PROV can distinguish the two relationships.

### 7.5 Citation block (`sharedCitation`)

A note can cite a shared entry inline through the `sharedCitation`
custom block (`src/blocks/shared-citation/`). The block stores a
*reference plus a display snapshot* — never the body:

```ts
props: {
  sharedId: string;        // SharedEntry.id (uuidv7)
  citedHash: string;       // SharedEntry.hash last seen (advances on minor follow)
  entryType: string;       // SharedEntryType
  citedAt: string;         // ISO 8601 — first citation time, never updated
  // display snapshot: lets the card render without the shared root
  cachedTitle: string;
  cachedAuthor: string;
  cachedUpdatedAt: string;
  citedVersion: number;
  fileName: string;        // data-manifest only
  fileSizeLabel: string;
}
```

Render-time resolution (`src/blocks/shared-citation/resolve.ts`)
produces one of:

| Status | Meaning |
|---|---|
| `verified` | Entry read OK and `verifyHash` passes — the shared side is intact. |
| `mismatch` | Manifest hash no longer matches the stored body (corruption or an edit made outside Graphium). |
| `offline` | Web build, no shared root configured, or root unreachable (`shared_root_exists` fails) — the card renders from the snapshot. |
| `missing` | Root reachable but the entry is absent or an `unshared` tombstone. |

Minor updates (same id, new hash) are followed silently: the snapshot
props and `citedHash` advance in place. Major revisions
(`superseded_by`) are **not** followed — the card keeps pointing at the
cited version and shows a "newer version" banner linking to the
successor.

Provenance: when a save introduces a citation absent from the previous
save, that revision's `EditActivity.used` gains a `shared:<sharedId>`
source (the `shared:` prefix is registered in
`src/features/network-graph/external-source.ts`), which the
PROV-JSON-LD export resolves to a typed external entity. SidePeek saves
bypass revision recording by design, so citations inserted there are
not attributed to an edit activity.

### 7.6 Shared projection cache (`SharedProjection`)

The Library's **Labels** and **Processes** tabs mirror the personal
side's navigation, but a shared entry only carries a manifest — the
body is fetched on demand and kept in an LRU (§7.3). To list labels and
processes without opening every shared note, `src/features/sharing/shared-projection.ts`
keeps a small side cache, written only to the local appdata channel
(`shared-projection.json`, desktop only — never to the shared root):

```ts
const SHARED_PROJECTION_VERSION = 3;

type SharedProjectionEntry = {
  hash: string;              // SharedEntry.hash when projected; skips re-projection if unchanged
  title: string;
  updatedAt: string;
  createdAt: string;
  author: string;
  headings: NoteIndexEntry["headings"];
  steps?: NoteIndexEntry["steps"];
  labels: NoteIndexEntry["labels"];
  inlineLabels?: NoteIndexEntry["inlineLabels"];
  process: ProcessIndexEntry | null;  // null for notes without steps
  citedSharedIds: string[];       // shared ids cited via a sharedCitation block
  forkedFromSharedId?: string;    // doc.forkedFrom.sharedId
  templateFromSharedId?: string;  // doc.templateFrom.sharedId
};

type SharedProjection = {
  version: number;
  logic: { index: number; process: number };  // INDEX_SCHEMA_VERSION / PROCESS_INDEX_VERSION
  updatedAt: string;
  entries: Record<string, SharedProjectionEntry>;  // keyed by SharedEntry.id
};
```

**v2 adds reverse links.** `citedSharedIds` / `forkedFromSharedId` /
`templateFromSharedId` travel in shared-id space (unlike `crossNoteLinks`,
which is dropped because it points at the sharer's local note ids), so
the receiving side can resolve them too. `buildReverseLinks(projection)`
(pure function) folds every entry's forward links into a
`Map<targetId, { cites, forks, templates }>` — the Library detail panel
renders it as "shared notes citing this" / "derived from this" /
"made from this template" (`library.detail.citedBy` /
`library.detail.forkedBy` / `library.detail.templateUsedBy`), each
clickable to open that entry. Self-references are dropped (a note citing
itself, or `forkedFromSharedId === ` its own id, cannot happen normally
but is filtered defensively). A target with an empty list omits the
section entirely rather than asserting "not cited by anyone" — the
projection only reflects shared notes whose body has been read, so an
empty list may just mean "not read yet."

Bumping `SHARED_PROJECTION_VERSION` discards any existing
`.graphium-shared-projection.json` on load; it is rebuilt lazily as
shared note bodies are re-read (a pure cache — no data loss, just a
cold start for the Labels/Processes tabs and reverse links).

**No new reads.** Projection rides the lexical sync lane (§17 of the
internal shared-storage design) that already fetches shared note bodies
for the vocabulary index; when that lane reads a body it also calls
`projectSharedNote`, which reuses `buildIndexEntry` (labels/headings/
steps — the same extraction the personal note index uses) and
`buildProcessEntry` (the process graph). The projected `process` is the
return value of `buildProcessEntry` unmodified, except `crossNoteLinks`
is always cleared: those links point at the *sharer's* local note ids,
which are meaningless on the receiving side. Projection is independent of
the "include the shared library in ⌘K and AI chat" switch: when that
switch is off the lexical lane reads nothing, so the sync hook instead
fetches only the bodies whose `hash` differs from the cached projection
and updates the projection from those (nothing is added to the index).

**Reconstructible cache.** A `version` or `logic` mismatch discards the
whole file and starts empty; entries missing from a subsequent list
refresh are pruned. Losing this file costs nothing but a few
re-projections next time the affected notes are read.

### 7.7 Last-seen store (`graphium-shared-seen`)

To show "updated since you last looked" and "N new comments" on Library
rows without writing anyone's read history into the shared folder
itself, `src/features/sharing/shared-seen.ts` keeps a small record in
**`localStorage`, local to the device — never synced to the shared
root**:

```ts
const SHARED_SEEN_KEY = "graphium-shared-seen";

type SharedSeenRecord = {
  hash: string;      // entry.hash the last time this id was opened
  comments: number;  // comment count (all threads, replies included) at that time
  at: string;        // ISO-8601, used to prune the oldest entries past the cap
};

type SharedSeenStore = Record<string, SharedSeenRecord>;  // keyed by SharedEntry.id
```

`markSeen(id, hash, comments)` is called when the Library detail panel
or a note's own Comments tab is opened. Capped at 500 ids, oldest
`at` dropped first. Two guards keep the badges meaningful rather than
noisy:

- **No record → no badge.** An entry never opened shows neither "updated"
  nor "new comments" — marking everything on first sight would make the
  badge meaningless.
- **Self-authored entries never show "updated."** `isUpdatedSince` takes
  the viewer's own email and skips entries they authored — you already
  know about your own edits.

`newCommentCount` returns the increase in comment count since the last
seen record (never negative — a comment being deleted does not produce
a "negative new comments" reading). Neither function is exposed as a
library-wide total (tab headers and the sidebar do not carry a shared
badge count — a v1 decision to keep this per-row only).

### 7.8 Shared folder layout and readable copies

Layout of one shared folder (the "shared root"):

```
<root>/
  notes/<id>.json                       # { entry, body_base64 } — the source of truth
  <other entry types>/<id>.json
  _meta/tombstones/<id>.json            # a deleted (unshared) entry
  _meta/versions/<id>/<ms13>-<hash16>.json  # previous versions (newest 5) of a note that accepts updates
  _blobs/…                              # large files (default blob root)
  readable/notes/
    <title>_<id12>.md                   # optional, see below
    <title>_<id12>.prov.jsonld
```

`readable/` is an optional, **derived** copy for people and tools that do
not run Graphium. The authoritative data is always `notes/<id>.json`; the
app never reads `readable/` back, so deleting it loses nothing.

**Switch.** `SharedFolder.readableCopies?: boolean` (Settings → Sharing →
a shared folder's details). It is a per-device setting stored with the
folder list in `localStorage`, default off; it is kept only when true. It
applies to the notes the current device shares, so copies of someone
else's notes follow that person's setting.

**Scope.** Notes only (entry type `notes`). Knowledge pages, proposals,
templates and other entry types get no copy.

**File names.** Built by Rust (`shared_readable_sync`) from the title and
the shared id; TypeScript passes no path. `<id12>` is the last 12
characters of the shared id (a UUIDv7). In `<title>`, `/ \ : * ? " < > |`
and control characters become `_`; bidirectional controls, zero-width
characters, other invisible characters (e.g. U+061C, U+2060–206F, U+00AD, U+3164),
variation selectors, tag characters and the BOM are removed; runs of whitespace collapse to one
space; leading dots and leading/trailing whitespace and trailing dots are
trimmed; the result is cut at 150 bytes of UTF-8 on a character boundary;
an empty result becomes `untitled`.

**Content.** AI chats, edit history and memos are never written, even when
"include private history" is on for sharing (the history carries editors'
email addresses, and these files are plain text anyone can open). Otherwise
the same range as the shared copy. The words of a voice note live with its
recording, not in the note, so the shared copy does not hold them; the `.md`
says only that there is a transcript, even while the app has it open
(`forShare` in `src/blocks/markdown-block.ts`). Text written out from the
voice note into the page is part of the page and is written. The rows of a
data table live in a material too, but the table is part of the page the
author sees: the `.md` shows its first 50 rows when the file has been read
in this session, although the shared copy holds only the reference.

- `.md` starts with a front matter of five keys, all JSON-quoted:
  `title`, `graphium_note_id`, `graphium_shared_id`, `author` (name only,
  no email), `shared_at` (ISO 8601). The body is the same Markdown as the
  Markdown export; images are references, not embedded bytes.
- `.prov.jsonld` is built by the same builder as the menu export for one
  note (PROV-JSON-LD), from the document without chats and edit history.
  It differs from the menu export: the author is given by name only (no
  email address) and Wiki entities are not included. Links to other notes
  carry the other note's id and title. Asset nodes (name, URL, MIME type,
  source info) are looked up in this device's asset index, so an asset
  that is only cited by the note (not embedded in the shared body) also
  appears there by name and source, unless its `@` label is known to be
  gone from the body (§7.1).

**Lifecycle.** A note has at most one pair of copies at any time.

| Event | Result |
|---|---|
| Share / re-share, switch on | The pair is written, then older files of the same `<id12>` with other names are removed |
| Title changed, then re-shared | New names are written; the files under the old title are removed (also when only the letter case changes, on file systems that ignore case: the same file is kept, not deleted) |
| A write fails part-way | The remaining old files are still cleaned up on a best-effort basis; the failure is returned |
| Re-share, switch off | Any existing copy for that id is removed; none is written |
| Unshare (`shared_delete`) | The copy for that id is removed (a failure here does not fail the unshare) |
| Copy fails | The share still succeeds; the failure is returned to the UI and shown |

Copies are written only when sharing; nothing follows later edits until
the next share.

## 8. Compatibility rules

Hard rules for changing any schema in this document.

| If you change | You must |
|---|---|
| `GraphiumDocument` (add field) | Make the field `optional`, and add its name to `KNOWN_DOCUMENT_KEYS` (or `KNOWN_PAGE_KEYS`) in `src/lib/document-unknown-fields.ts` — the type check fails until you do. Listing it there is also what lets the field into shared copies, so decide at that point whether its content may be shared, and strip it in `sharedScopeOf` (`src/features/sharing/shared-scope.ts`) if not. Builds released before the field existed treat it as described under "Fields a build does not know" below. |
| `GraphiumDocument` (rename / remove / retype) | Bump `version`, write a migration in `src/lib/document-migration.ts`. |
| `GraphiumPage` shape | Same as `GraphiumDocument`. |
| `WikiMeta` shape | Same as `GraphiumDocument`. New optional fields are free. |
| `SkillMeta` (add field) | Make the field `optional`, and add its name to `KNOWN_SKILL_META_KEYS` in `src/lib/document-unknown-fields.ts` — the type check fails until you do. *Reset to default* and the Knowledge Schema language switch rebuild `skillMeta` from the shipped default, so there a listed field takes the default's value, or is dropped when the default does not set it; if it should survive them, carry it over in `src/features/skill/system-skill-replace.ts`. |
| `NoteIndexEntry` / `GraphiumIndex` shape | Bump `INDEX_SCHEMA_VERSION` in `src/features/navigation/index-file.ts`. The index will be auto-rebuilt on mismatch — no per-field migration needed. |
| `StorageProvider` interface | Update all three providers (`local`, `filesystem`, `server-fs`). Prefer optional methods for additive changes. |
| IndexedDB stores or keys | Bump `DB_VERSION` in `local.ts` and write an `onupgradeneeded` migration. Do not silently change the layout. |
| `SharedEntry` / `BlobRef` shape | Bump the provider's stored format if needed; `verifyHash` must keep working against existing data. A new envelope field must be covered by `hash` (do not add it to `HASH_EXCLUDED_KEYS`): builds that do not know it carry it over and hash it like any other field (§7.1, "Fields of a shared entry a build does not know"). When a writer starts putting a new key into `extra`, add it to that entry type's list in `KNOWN_EXTRA_KEYS_BY_TYPE` (`src/features/sharing/entry-unknown-fields.ts`); a key that mirrors the body must carry the `bodyHash` it was computed from, as `extra.checklist` does, because an older build keeps the key while it replaces the body. |
| Tauri command signatures | Update the matching TypeScript wrappers in lockstep. |
| Persisted inline styles (`createStyleSpec`) | Register the style in **every** `BlockNoteSchema.create` site *and* in `KNOWN_STYLE_KEYS` (`src/blocks/registry.ts`). BlockNote **throws** on a style key missing from its schema, so a build that predates the style cannot open notes saved with it. Builds that include the load-time sanitizer strip unknown style keys instead of crashing — which loses that style's data on older builds, so ship the addition with a release note. |

These rules are also captured in the project's `CLAUDE.md` "破壊的変更
チェック" section.

### Fields a build does not know

A note can hold fields the running build has never heard of: a newer build on
another device wrote them, or another tool did. The rule from the release after
v0.189.1 on:

| Where | Top-level fields and first-page fields the build does not know | Pages after the first |
|---|---|---|
| Saving in the main editor | Kept. The editor still builds the note from its own state, then copies them over from the note as it was loaded (`carryUnknownFields` in `src/lib/document-unknown-fields.ts`, the last line of `captureDocument`). | Kept the same way. The editor reads and writes only the first page, and when it carries other pages it also keeps the first page's stored `id`, which they may point to. |
| Saving in the side peek | Kept by the spread of the loaded note (`...base`, `...base.pages[0]`). | Kept — `captureCurrentDoc` ends with the same `carryUnknownFields` call. |
| An AI rewrite of a Knowledge page's body: new content merged into an existing Claim, a topic revised, the topic that is kept when topics are merged (a topic merged into it is not rewritten: it goes to the trash as it is, with all of its pages), a topic / answer / summary page rebuilt from its sources, the "write both sides" fix for a Contradiction — in the app and through the MCP tools that do the same (`submit_claims` when it adds to a page, `submit_rewrite`, `revise_topic`, `merge_topics`, `submit_topic_page`) | Kept by the spread of the stored page (`...existingDoc`, `...page`). Fields under `wikiMeta` that the build does not know are kept the same way. | Kept from the release after v0.191.0 on. The three functions that rebuild the body (`mergeIntoWikiDocument`, `buildRewrittenPages` and `rebuildSourceBackedWikiDocument` in `src/features/wiki/wiki-service.ts`) replace the first page and pass the others through. Builds up to v0.191.0 write the page back with its first page alone. |
| Replacing a built-in skill's body with the shipped default (§4.1): *Reset to default*, the Knowledge Schema language switch, the startup auto-update of a skill that was never edited | Kept from the release after v0.194.1 on, along with fields under `skillMeta` that the build does not know. The three functions that build the replaced document (`src/features/skill/system-skill-replace.ts`) end with `carryUnknownFields`; where they rebuild `skillMeta` from the default (Reset, language switch), `carryUnknownSkillMetaFields` copies its unknown fields over. Fields the build knows are replaced or kept exactly as before (§4.1). A first-page field the build does not know stays even though the body under it is replaced, so anything in it that points to a block of the old body now points to nothing. Builds up to v0.194.1 drop them: Reset drops all of these fields, the language switch drops the first-page and `skillMeta` ones, the auto-update drops the first-page ones. | Kept from the release after v0.194.1 on, with the first page's stored `id`. Builds up to v0.194.1 write the skill back with its first page alone. |
| Regenerating a Knowledge page of kind Claim or Atom (the *Regenerate* action and the bulk rebuild, which share one path) | Kept from the release after v0.196.1 on: unknown fields at the top level, in the first page and under `wikiMeta` (`carryUnknownFields`, `carryUnknownWikiMetaFields`; the document is assembled by `buildRegeneratedWikiDocument` / `buildRegeneratedAtomDocument` in `src/features/wiki/regenerate-document.ts`). The regenerated content (title, first page, `source`, `generatedBy`, the `wikiMeta` fields the generator writes, `modifiedAt`) is new, as before. A first-page or `wikiMeta` field the build does not know stays even though the body under it is replaced, so anything in it that points to a block of the old body now points to nothing. From the same release the fields the build knows but the generator never writes are kept too: the share mark (`sharedRef`), `forkedFrom`, `templateFrom`, `chats`, `noteContexts`, `kind`, `partOfPlanNoteId`, `importSource`, `sourceDate` / `sourceDateKind`, `derivedFromNoteId` / `derivedFromBlockId`, `fullWidth`, `paperSize`, and the `source*` fields that record where a page came from; they are copied from the stored page when it has them and not added when it does not. `documentProvenance` and `createdAt` were already kept. `noteLinks` and `citedAssetFileIds` are not copied: the generators do not write them either, so a regeneration still drops them. Builds up to v0.196.1 drop the unknown fields and the copied fields listed here. (Topic, answer and summary pages are rebuilt through the row above and were never affected.) | Kept from the release after v0.196.1 on; when there are such pages, the first page keeps its stored `id`. Builds up to v0.196.1 write the page back with its first page alone. |
| Restoring a Skill or Knowledge page to an earlier version (*Restore this version*), and undoing a Knowledge maintenance operation (in the app and through the MCP `undo_operation` tool) — both build the page with `buildRestoredDocument` in `src/features/version-snapshots/snapshot-store.ts` | Kept from the release after v0.197.1 on. Unknown fields the current file holds — top level, first page, under `wikiMeta` and under `skillMeta` — stay as they are; where the version being restored holds a field of the same name, the current file's value wins. An unknown field only the restored version holds comes back with it, as before. (`overlayUnknownFields`) Fields under `wikiMeta` or `skillMeta` are carried only when the restored version has that object too; without it the object is the restored version's, as before. A first-page, `wikiMeta` or `skillMeta` field the build does not know stays even though the body under it is replaced, so anything in it that points to a block of the body being replaced now points to nothing. An undo therefore does not put back a value in a field the build does not know: the current file's value stays. Builds up to v0.197.1 write the restored version's fields alone, so an unknown field only the current file holds is dropped. | The current file's later pages are kept from the release after v0.197.1 on, with the first page's stored `id`; the restored version's own later pages are then not used (they stay in the stored version). When the current file has none, the restored version's later pages come back, as before. Builds up to v0.197.1 always write the restored version's pages, so later pages only the current file holds are dropped. |
| Shared copies (§7.1) | Not taken from the author's file: a shared copy never receives a field of the local note that the build does not know. What the shared copy **already holds** is kept from the release after v0.197.2 on, when the copy is written again (the author's re-share of a note, a Knowledge page or a proposal; an update of an accepting note by someone else): unknown top-level and first-page fields of the stored shared body are copied onto the new body (`carrySharedBodyUnknownFields` in `src/features/sharing/entry-unknown-fields.ts`), only when the stored body and the new body have the same `version`. On a name clash the stored shared value stays; the local one is still not sent. Builds up to v0.197.2 write the new body alone. | Not taken from the author's file. Pages after the first that the shared body already holds are kept from the release after v0.197.2 on, under the same `version` condition, and the first page then keeps the shared body's `id`. Builds up to v0.197.2 write the first page alone. |

"Known" means listed in the two key lists of that file, which the type check
ties to `GraphiumDocument` and `GraphiumPage`. Two more lists in the same file,
`KNOWN_SKILL_META_KEYS` and `KNOWN_WIKI_META_KEYS`, are tied to `SkillMeta` and
`WikiMeta` the same way and are used only by the built-in skill replacements,
by the regeneration of Claim and Atom pages, and by restoring or undoing to an
earlier version. In a restore or an undo, the current file's known fields are
handled as before (the restored version's values, except `createdAt`,
`documentProvenance`, `sharedRef`, `sourceDate`, `sourceDateKind` and the skill
bookkeeping). When the current file holds something unknown and its `version`
differs from the restored version's, both are migrated in memory first (`migrateToLatest`,
the migration a load runs) so the result is written with the latest
`version`; a stored version or undo copy whose `version` is above the build's
is not restored, and neither is a current file whose `version` is. Which top-level fields a
regeneration takes from the generator, copies from the stored page or leaves
to the body is fixed by `REGENERATE_FIELD_POLICY` in
`src/features/wiki/regenerate-document.ts`, which the type check ties to
`GraphiumDocument`. A page field the types declare but
the main editor does not write (`links`, `indexTables`, `logTables`,
`highlights`, `derivedFromPageId`, `derivedFromBlockId`) is known, so the main
editor leaves it out as before. Values are copied as they are, never read, and
they are the ones the editor loaded: like the known fields it passes through,
they are not read again before a save. Two details: a field literally named
`__proto__` is not carried, and the main editor's save path still gives a table
row a row identity where it has none, on every page. What sits inside the
blocks is outside this rule — an unknown block type or inline style is still
dealt with by the editor when it loads the note.

A `version` above the build's own counts as something the build does not know:
the main editor keeps the stored number instead of writing its own, and the side
peek never changed it. Opening such a note therefore does not rewrite it. An AI
rewrite of a Knowledge page spreads the stored page, so
it keeps the stored number as well. So does replacing a built-in skill's body.
*Reset to default* builds the document anew, and from the release after v0.194.1
on it writes the stored number whenever that is higher than the number the new
document starts with (builds up to v0.194.1 wrote the new document's own number,
`2`). This holds below the build's own `version` too: the pages Reset carries
over are in the shape of the stored number, and a lower number would send them
through the migrations again when the skill is next loaded. The shipped default
itself reads the same under either number — migrating a freshly built default
changes nothing but its `version`, which a unit test pins. Regenerating a Claim
or Atom page keeps the stored number from the release after v0.196.1 on, but
only when the stored page holds something the build does not know (an unknown
field or a page after the first); a page without any is written with the
generator's own number, as before. The generated document also reads the same
under either number, which a unit test pins.

From the release after v0.194.1 such a note is also not written at all (next
section); up to v0.194.1 editing it was still allowed.

Version snapshots (§2.4) are copies of the stored note, so they hold these fields
and pages as well. A sealed snapshot embeds the note whole, so an evidence archive
exported from it contains them too.

Builds up to v0.189.1 do none of this. In the main editor they drop those fields
and pages, and write their own `version` over a higher one, as soon as the note is
**opened**, not only when it is edited: the note they rebuild differs from the
note on disk, so the comparison that normally prevents a write on open
(ARCHITECTURE §3.4, "Unsaved edits") reports a change and the autosave writes the
reduced note about three seconds later. The side peek of those builds keeps
unknown fields but drops pages after the first, also on open.
An optional field added now is therefore kept only where every build that opens
the note is newer than v0.189.1.

The rule covers the two editors, the AI rewrites of a Knowledge page's body, the
built-in skill replacements and the regeneration of Claim and Atom pages listed
in the table, and shared copies (what a re-share or an update keeps on the
shared side is described in §7.1, "Fields of a shared entry a build does not
know"). The
other paths that write a note back (the rest
of the MCP tools and of the Knowledge pipeline, the operations that edit a note
that is not open) are not covered by it: one that rebuilds a note or a page from
scratch still drops whatever it does not list, so spread the loaded note instead,
and pass `pages.slice(1)` through when replacing the first page.

`src/lib/document-unknown-fields.test-helpers.ts` holds a sample that adds all of
the above to a note (unknown fields at each level, pages after the first, a
`version` above the build's own). The tests run it through each covered path and
check that nothing is lost, so give a new path that rewrites an existing note a
case of its own.

### Notes saved by a newer build

From the release after v0.194.1, a page whose `version` is higher than the
newest version the build can write (`MAX_DOCUMENT_VERSION`, `src/lib/document-version.ts`;
it was `LATEST_DOCUMENT_VERSION` before version 7) is opened
read-only: the build does not save it, rebuild it, share it or write it through
the MCP server. The point is that a build which does not know what the newer
build added would write the page back in its own shape and remove it. A banner
above the page says so, with a way to update (the desktop app checks for
updates; the web version reloads), also on Knowledge and Skill pages. Pages at
or below the build's own `version` behave exactly as before.

Where it is enforced (`src/lib/document-version-gate.ts`):

| Path | What happens with a newer page |
|---|---|
| Storage providers (`local`, `filesystem`, `server-fs`) `saveFile` / `saveWikiFile` / `saveSkillFile` | Throw `NewerDocumentVersionError` before writing. This is the last line: every path that writes back the loaded note, with its `version` kept, stops here. `createFile` is not gated (a new file is written in the build's own version) |
| Main editor and side peek | Opened with `editable` off; the save and the unmount flush return without writing and without marking the note unsaved |
| Paths that rebuild the note and so write the build's own `version` (regenerate, reset or language switch of a bundled skill, the startup update of a bundled skill, restore a version, undo a maintenance operation, change a topic type) | Check the `version` of the note as loaded and do nothing, because the provider check cannot see it. The startup update skips silently; a user action shows a short notice |
| Sharing and re-sharing, updating a shared copy | Refused at the entry (`shareGraphiumDocument`, `updateSharedNoteFromCopy`), because a shared copy drops fields the build does not know |
| Re-sharing over, or updating, a shared entry whose **stored body** is newer (from the release after v0.198.3) | Refused before anything is written or uploaded, with `NEWER_SHARED_COPY_ERROR`: the author's re-share of a note, a Knowledge page or a proposal, an update of an accepting note by someone else, and a move to another shared folder. This looks at the `version` in the body stored in the shared folder, separately from the local document's `version` (the row above) — the local copy can carry a lower number while the shared body is newer (a copy whose number a build up to v0.189.1 rewrote on open; a contributor on a newer build updated the note). Builds up to v0.198.3 overwrite such a body with one in their own shape. Details in §7.1, "Fields of a shared entry a build does not know" |
| MCP (`saveWikiFileToVault`, `set_source_date`) | Read the `version` of the file on disk and refuse before writing |
| Delete a note for good, merge atoms, derive a note, append to a note, withdraw a proposal | A parent or child note that is newer is skipped (the delete still goes ahead, leaving a dangling link on the skipped note); the other operations stop before they write or create anything |

What the gate looks at, and what it cannot guarantee:

- The app checks the `version` of the note **as it loaded it**; the MCP server checks the `version` of the file **on disk** when it writes. If a newer build changes a file on disk after this build has opened it, the open editor and the paths that write back the cached copy are not protected (the storage providers check the document they are given, not the file).
- `set_source_date` checks every note in the call first and writes none if any one of them is newer.
- Retries are not attempted for a newer page: the topic-link and rationale writers return failure at once instead of waiting through their retry delays. The notice shown for those is the generic one.

### Version 7

A build drops what it does not know from a block when it loads the note into
the editor: block props it does not know, values of a prop it does not know
(it reads them as its own default), and block types it does not know. Saving
afterwards removes them from the file. The version gate above only helps if
the number goes up, and from version 6 (v0.23.0) to v0.211 it did not, even
though blocks and props were added.

So a note that contains anything added after v0.195.0 is written with
`version: 7` (`src/lib/document-required-level.ts`, `stampDocumentVersion` in
`src/lib/document-version.ts`). Every other note keeps `version: 6`, byte for
byte. The number is worked out from the content each time the note is
written (the storage providers, the MCP server, the editors), so removing the
last of those things takes the note back to 6. A prop counts only when its
value differs from the default the editor writes, so having such a block is
not enough on its own.

| Added in | What makes a note version 7 | What an older build would lose |
|---|---|---|
| v0.203.0 | an `mcpApp` block with `source: "html"` | the block shows an empty frame instead of the HTML |
| v0.203.0 | an `mcpApp` block with a non-empty `htmlFileId` | the link to the HTML file |
| v0.203.0 | an `mcpApp` block with a non-empty `htmlSha256` | the check that the HTML file was not changed |
| v0.199.2 | an `mcpApp` block with a non-empty `aiFill` | the record that AI filled in the input |
| v0.212.1 | an `mcpApp` block with a non-empty `htmlTables` | which of the note's tables are passed to the HTML |
| v0.213.0 | a `python` block (any) | the whole block (an older build does not know the type) |
| v0.214.2 | a `pageBreak` block (any) | the page break (an older build does not know the type) |
| v0.197.0 | a `chart` block whose `config` has `chartType: "box"` | the box plot is read as a line chart and saved as one |
| v0.198.2 | a `chart` block whose `config.series[]` has a non-empty `groupColumn` | the column the boxes are grouped by |

What other builds do with a version 7 note:

- From v0.195.0 up to the build before this change: opened read-only, with the
  "saved by a newer version" banner. This includes a shared copy: someone on
  one of those builds who opens a version 7 note you shared sees it read-only.
- v0.194 and earlier: no gate, so editing and saving still removes the things
  above. This cannot be fixed from a newer build.

Opening a version 6 note that already contains one of these things (written
before this change) does not write it: the comparison that decides whether
the note changed (`buildSavedForm`) uses the number worked out from the
content. The note is written as 7 the next time it is edited and saved.

Limits:

- Notes that already contain one of these things and were written as 6 (made
  with v0.197–v0.211, including shared copies already in a shared folder) stay
  6 until they are edited and saved with this build. Opening them does not
  raise the number, because opening a note never writes it.
- Personal templates are stored in their own record (`user-template-<id>`)
  with its own `version`, so they follow the same rule there: a record whose
  template contains anything in the table above is written with `version: 2`,
  every other record keeps `version: 1` (byte for byte). Builds up to v0.217.1
  read only version 1 records, so they do not list a version 2 template and
  cannot rename, edit or overwrite it (they read the record again before
  writing and stop). Editing the contents works the number out again, so
  removing the last of those things takes the record back to 1; renaming,
  changing the step attributes and reverting never lower it. Records with a
  number above 2 are not read. A template saved as version 1 before this change
  that already contains one of these things is written as 2 the next time it is
  changed.
  Because those builds do not list a version 2 template, deleting a material
  there does not count it among the templates that use the material, so the
  template can be left pointing at a deleted file (the record itself is kept).
- A `.graphium-template` file is written with `version: 2` under the same
  rule, and `version: 1` (byte for byte as before) otherwise. Builds up to
  v0.217.1 refuse a version 2 file ("This file uses a newer format … Update
  Graphium and try again"),
  instead of importing it and dropping what they do not know when it is edited.
- Templates shared through a shared folder carry no version, so an older build
  still reads them: inserting one there drops what that build does not know
  from the new note (the shared template itself is not written back).
- Chat history in a note (`chats`) is kept as the objects it was loaded as, so
  fields added to chat messages later (`attachments[].htmlSource` from
  v0.209.0, the `"calc"` edit operation from v0.211.0) survive a save in an
  older build and are not counted here.
- Exports (Markdown, Word) leave out blocks the build does not know, and
  inline content of a type the build does not know is dropped when the note is
  loaded into the editor; neither makes a note read-only.

When something new is added to what a note can store, add it to the table in
`src/lib/document-required-level.ts` (and, after the next gate-aware release,
raise the number again). `src/blocks/unknown-block-types.test.ts` fails when a
block type is added, and `src/blocks/block-props.snapshot.test.ts` fails when a
block's props (names, defaults, allowed values) or the chart types change, as a
reminder. Each entry of that table carries its `level`; the note's number is the highest level of what it contains.

### Version 8

Version 8 is the same idea one step later. Builds from v0.214.0 to v0.218.x know
the `python` block and version 7, so a note with a kept run result written as 7 would open for editing
there and lose the result on save. A note that contains the following is therefore written as 8
(`level: 8` in `src/lib/document-required-level.ts`) and those builds open it read-only:

| Added in | What makes a note version 8 | What an older build would lose |
|---|---|---|
| v0.219.0 | a `python` block with a non-empty `output` | the kept run result (text and the references to its figures) |

Removing the last of these takes the note back to 7 (if it still has a `python` block or another version 7 form) or 6.
The rest of the rules in "Version 7" apply unchanged (personal templates use record version 2 for both).

### Version 9

Builds from v0.219.0 to v0.220.x know version 8 but not the `openGate` prop of an `mcpApp` block (§2.8). Such a
build would drop it on save, and the panel an outside assistant placed would then load as soon as the note is
opened, in every build. A note that contains the following is therefore written as 9 (`level: 9`)
and those builds open it read-only:

| Added in | What makes a note version 9 | What an older build would lose |
|---|---|---|
| the release after v0.220.0 | an `mcpApp` block with a non-empty `openGate` | the mark that keeps a panel placed by an outside assistant from loading until it is opened |

The mark is cleared when the person opens the panel, so the note goes back to a lower version on the next save.
A read-only older build still draws the panel as it draws any panel in the person's own note: the version only keeps
the mark from being erased, it cannot make an older build show the gate.

### Version 10

Builds up to v0.221.7 do not know the `scope` prop of a `calc` block. `"note"` means that the block shares its
variables with the other `calc` blocks that have it, top to bottom; `""` (the default, and every block saved before)
means that the block is closed. Such a build would drop the prop on save, and it would evaluate each block on its own,
so a formula that uses a variable from a block above would fail and the failure would replace the saved result. A note
that contains the following is therefore written as 10 (`level: 10`) and those builds
open it read-only, which keeps the saved results on screen:

| Added in | What makes a note version 10 | What an older build would lose |
|---|---|---|
| the release after v0.221.7 | a `calc` block with `scope: "note"` | the link between the blocks, and the results that depend on it |

Turning the setting off in every block takes the note back to a lower version on the next save.

### Version 11

Builds up to v0.222.0 do not know the `inputSources` and `serverReport` props of an `mcpApp` block (§2.8). Such a
build would drop them on save: the figure stays, but it would no longer say which table it came from or warn when the
table changes, and the server version it was drawn with would be gone. A note that contains the following is therefore
written as 11 (`level: 11`) and those builds open it read-only:

| Added in | What makes a note version 11 | What an older build would lose |
|---|---|---|
| the release after v0.222.0 | an `mcpApp` block with a non-empty `inputSources` | which table and column each input came from, and the warning when the table changes |
| the release after v0.222.0 | an `mcpApp` block with a non-empty `serverReport` | the name and version the server reported when the figure was drawn |

Drawing the block again with values typed by hand, from a server that reports no version, takes the note back to a lower version on the next save.

### Version 12

Builds up to v0.224.1 do not know the `ink` block, the handwriting space a person opens inside a note. Its props are
`strokes` (the strokes written so far: a JSON array of `{ c: color, w: width, p: [x, y, pressure, …] }`, coordinates in
paper units from the top-left of the paper), `height` (the height of the paper in paper units; it grows as the writing
nears the bottom) and `zoom` (the scale the paper is shown at, 0.4–1, default 1: a paper unit is `zoom` CSS px, so a
smaller value fits a wider paper into the same space). Finishing the writing replaces the block with a standard `image`
block; the PNG carries the strokes, `height` and `zoom` in an uncompressed `iTXt` chunk with the keyword `graphium-ink`
(`{ v: 1, s: <strokes>, h, z }`), so the image can be turned back into an `ink` block later. Such a build would drop the whole block on load and the writing would be gone on save. A note that
contains the following is therefore written as 12 (`level: 12`; see `LATEST_DOCUMENT_LEVEL`) and those builds open it
read-only:

| Added in | What makes a note version 12 | What an older build would lose |
|---|---|---|
| the release after v0.224.1 | an `ink` block | the handwriting that has not been finished yet |

The block is a draft. **Done** saves the writing as a PNG in the note's media and replaces the block with a standard
`image` block, so the note goes back to a lower version on the next save, and a finished note has no `ink` block.

### Version 13

Builds up to v0.232.1 do not know the `units` prop of a `calc` block. `"header"` means that a column is read with the
unit written in its header, such as `Resistivity (mΩ cm)`; `""` (the default, and every block saved before) means that
such a column is plain numbers. Such a build would drop the prop on save and evaluate the block without the units, so the
saved results, and the values the block writes back to a table, would change. A note that contains the following is
therefore written as 13 (`level: 13`) and those builds open it read-only:

| Added in | What makes a note version 13 | What an older build would lose |
|---|---|---|
| v0.232.2 | a `calc` block with `units: "header"` | the units of the columns, and the results that depend on them |

Turning the setting off in every block takes the note back to a lower version on the next save.

### Version 14

Builds up to v0.234.10 do not know the `caption` prop of a `python` block (§2.11). Such a build would drop it on save. A
note that contains the following is therefore written as 14 (`level: 14`) and those builds
open it read-only:

| Added in | What makes a note version 14 | What an older build would lose |
|---|---|---|
| v0.234.11 | a `python` block with a non-empty `caption` | the caption |

Clearing the caption in every block takes the note back to a lower version on the next save.

### Version 15

`MAX_DOCUMENT_VERSION` is 15. Rewriting a hand-drawn image turns the `image` block back into an `ink` block **with the same block id**, so what is
attached to the id (annotations, media labels, links) stays. The image settings that the `ink` block has no place for
(`caption`, `previewWidth`, `textAlignment`, `backgroundColor`, `showPreview`) are kept in the optional `ink` prop
`fromImage` (a JSON object as a string) and put back when the writing is finished. While `fromImage` is set, the block's
entry in `page.imageAnnotations` is saved too. Builds up to v0.234.44 do not know the prop and would drop it on save:

| Added in | What makes a note version 15 | What an older build would lose |
|---|---|---|
| the release after v0.234.44 | an `ink` block with a non-empty `fromImage` | the caption and display width of the image being rewritten |

Finishing the writing takes the note back to a lower version on the next save.

### Blocks a build does not know

A note can also contain a block type the build does not know at all (a note
made by another tool, or by a newer build before it raised the number). Only
the first page counts: the editor loads only the first page, and later pages
are written back as they were loaded. The editor would drop such a block on load and remove it on save, so the main
editor and the side peek open the note read-only, with a banner that names
the block types and offers "Edit anyway". After a confirmation that says the
blocks will be removed when the note is saved, the note can be edited for as
long as it stays open; nothing is written until it is edited and saved.
Opening it again starts read-only again. While it is read-only, sharing it,
moving its shared copy, proposing or sending an update from it, and
withdrawing a proposal are not offered or are refused, and edits from the
chat or from a proposal are not applied: each of them would make a copy from
what the editor loaded, or write the editor's content back to the note. A
shared copy also gets its `version` worked out from its content, so a copy
that contains one of the things above is version 7 even when the note on disk
is still 6. A note whose `version` is above the newest
the build can write gets only the "newer version" banner, without "Edit
anyway". Paths that do not go through the editor (the MCP server, writes to a
note that is not open) do not drop blocks and are not affected.

### Side stores and older builds

The annotation side stores (`tableMeta`, `mediaInlineLabels`, `mediaOcr`,
`blockAlignments`, `memoQuotes`) are Graphium's own layer over *standard*
BlockNote blocks. A build that predates a given side store does not know its
field, so opening and saving a note in that build drops those annotations — the
blocks themselves are untouched, because the data that matters lives in the
cells (for `memoQuotes`, in the quote's own text: an older build keeps the
quoted text and loses only the link to the memo).

Which save path dropped an unknown page field, up to v0.189.1: the main editor
built the page from its known fields on every save (`captureDocument` in
`note-app.tsx`), so a note saved there by an older build loses `memoQuotes`. The
side peek's save spread the existing page (`...base.pages[0]`) before overwriting
what it owns, so it kept unknown page fields. Later builds keep them in both
editors ("Fields a build does not know" above).

`tableMeta` superseded `indexTables` / `logTables` exactly this way: writers emit
only the new field, so a note saved by a current build loses its timestamp and
row-to-note behavior if an older build writes it back. Ship a change like this
with a release note telling users to update every device they sync from.

The media index has one case of the same kind. A material without a media
binary is kept through an index rebuild only because the rebuild knows its
type (`isFilelessMediaEntry`: URL bookmarks and AI conversations, §2.7). A
build that predates the `"conversation"` type sees such an entry as a material
whose file is gone and drops it from the index the next time it rebuilds. The
stored text is not deleted, and bringing the conversation in again from a
current build restores the entry under the same `fileId`.

After any compatibility-affecting change, the verification ritual is:

```bash
pnpm exec tsc -p tsconfig.json --noEmit   # type check
pnpm vitest run                            # tests
pnpm build                                 # bundle
```

If `INDEX_SCHEMA_VERSION` was bumped, also run the app once and confirm
that an existing `appdata/note-index.json` rebuilds without errors.

---

## See also

- [CONCEPT.md](./CONCEPT.md): the design philosophy
- [ARCHITECTURE.md](./ARCHITECTURE.md): layers and components
- [README](../README.md): install and run
