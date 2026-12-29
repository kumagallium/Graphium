# How your data is shaped

Graphium is built around the shape in which it keeps your records. This page walks through that shape. Use it to check how your own records are kept, or to explain the idea behind Graphium to someone else.

For every type and field, see [DATA_MODEL.md](https://github.com/kumagallium/Graphium/blob/main/docs/DATA_MODEL.md), written for developers. This page covers the main points, using the names you see on screen.

## Four principles

| Principle | In practice |
|---|---|
| **Plain files on your own machine** | In the desktop app, each note is one JSON file. Materials stay in their original format, PDF or image as they came. You can read, compare and search them without Graphium |
| **Provenance lives next to the content** | Material and tool labels sit on the note text itself. The labels in the text are the source of truth for the provenance graph, which is built from them each time you open it. There is no separate record of edits made to the graph itself |
| **What AI makes lives in its own layer** | Knowledge pages such as Topics and Claims are separate files from your notes. They never rewrite the notes they came from, and they record which sources they were made from, so you can trace them back |
| **Kept apart: what can be rebuilt, and what cannot** | The search indexes and similar files are copies rebuilt from your notes. What can be rebuilt and what must be protected are kept apart |

## The big picture

<figure>
<svg viewBox="0 0 720 360" role="img" aria-label="The overall shape of Graphium's data. At the bottom are the primary records you write: notes, materials and memos. Each time you open a note, its provenance graph is built from the labels in the text. AI reads the primary records and makes the Knowledge layer: Topics, Summaries, Answers, Claims and Insights. Each sentence of a Knowledge page points back to its source records. On the right are copies that can be rebuilt: the note list index, the full-text index and embeddings." style="width:100%;height:auto;font-family:inherit">
  <defs><marker id="ds-arrow-1" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" style="fill:var(--vp-c-text-3)"/></marker></defs>
  <g style="font-size:13px">
    <rect x="20" y="20" width="470" height="80" rx="8" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-divider)"/>
    <text x="255" y="46" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Knowledge layer (made by AI, can be rebuilt)</text>
    <text x="255" y="70" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Topics · Summaries · Q&amp;A · Claims · Insights</text>
    <text x="255" y="88" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">Claims carry a decision, rule or observation structure</text>
    <rect x="150" y="140" width="310" height="70" rx="8" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-divider);stroke-dasharray:5 4"/>
    <text x="305" y="168" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Provenance graph (W3C PROV-DM)</text>
    <text x="305" y="190" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Built from the labels each time you open it</text>
    <rect x="20" y="250" width="470" height="90" rx="8" style="fill:var(--vp-c-bg);stroke:var(--vp-c-brand-1);stroke-width:2"/>
    <text x="255" y="278" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Primary records (yours, cannot be rebuilt)</text>
    <text x="255" y="302" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Notes (steps and labeled text) · materials · memos</text>
    <text x="255" y="322" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">Edit history and saved versions belong here too</text>
    <rect x="530" y="20" width="170" height="320" rx="8" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider);stroke-dasharray:5 4"/>
    <text x="615" y="46" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Rebuildable copies</text>
    <text x="615" y="80" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Note list index</text>
    <text x="615" y="104" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Full-text index</text>
    <text x="615" y="128" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Embeddings</text>
    <text x="615" y="152" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Cross-note process cache</text>
    <text x="615" y="300" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">Rebuilt from your</text>
    <text x="615" y="316" text-anchor="middle" style="fill:var(--vp-c-text-3);font-size:11px">notes if lost</text>
  </g>
  <g style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1.2" marker-end="url(#ds-arrow-1)">
    <path d="M305 250 L305 212"/>
    <path d="M80 250 L80 102"/>
    <path d="M490 295 L528 295"/>
  </g>
  <g style="stroke:var(--vp-c-brand-1);fill:none;stroke-width:1.2;stroke-dasharray:3 3" marker-end="url(#ds-arrow-1)">
    <path d="M470 102 C 500 160, 500 200, 470 248"/>
  </g>
  <g style="font-size:11px">
    <text x="313" y="236" style="fill:var(--vp-c-text-3)">built from labels</text>
    <text x="88" y="180" style="fill:var(--vp-c-text-3)">AI reads</text>
    <text x="484" y="150" style="fill:var(--vp-c-brand-1)">sources</text>
  </g>
</svg>
</figure>

The sections below go from the bottom up.

## Notes

Each note is one JSON file. In the desktop app it sits in the `notes` folder inside your `Graphium` folder (see [Where your data lives](/storage-and-sync#where-your-data-lives)). In the browser version, each note is one row in the browser's own database.

One file holds the following.

| What | Meaning |
|---|---|
| Title, created and modified times | The basics of the note |
| Body | The sequence of editor blocks, tables and image placements included |
| Labels | Step, Material, Tool, Condition and Output labels, with the part of the text each one sits on |
| Connections | Links to other notes, the note it was derived from, the materials and Knowledge pages it uses |
| Who wrote it | Whether a person wrote it or it is a page AI made |
| Edit history | See [Edit history](#edit-history) below |
| Shape version | The version of the file's shape. Notes in an older shape are moved to the current shape when they are read |

If a page was saved by a newer version of Graphium than the one you are using (for example, on another device you have already updated), the page opens read-only with a note above it. This version does not save, rebuild or share it, so what the newer version added is not removed. Update Graphium and open it again to edit.

Materials (PDFs, images, recordings and so on) are not embedded in the note. They stay in their original format in the `media` folder, and the note points to them by ID. That is why the contents of the `media` folder open fine outside Graphium.

## Labels and the provenance graph {#labels-and-graph}

The heart of Graphium is the labels you put on the note text. How to add them is covered in [Labels & provenance](/labels-and-provenance). Here we look at what shape they leave behind.

<figure>
<svg viewBox="0 0 720 230" role="img" aria-label="An example step, Knead. The material bread flour, the tool a bowl and the condition water at 30 °C are used by the knead activity. The output dough is generated by Knead and used by the next step, Proof." style="width:100%;height:auto;font-family:inherit">
  <defs><marker id="ds-arrow-2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" style="fill:var(--vp-c-text-3)"/></marker></defs>
  <g style="font-size:13px">
    <rect x="20" y="20" width="150" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="95" y="45" text-anchor="middle" style="fill:var(--vp-c-text-1)">Bread flour</text>
    <rect x="20" y="90" width="150" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="95" y="115" text-anchor="middle" style="fill:var(--vp-c-text-1)">Bowl</text>
    <text x="95" y="175" text-anchor="middle" style="fill:var(--vp-c-text-2);font-size:12px">Water 30 °C (condition)</text>
    <rect x="260" y="70" width="140" height="60" rx="6" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-brand-1)"/>
    <text x="330" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Knead</text>
    <rect x="460" y="80" width="110" height="40" rx="20" style="fill:var(--vp-c-bg);stroke:var(--vp-c-divider)"/>
    <text x="515" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1)">Dough</text>
    <rect x="610" y="70" width="90" height="60" rx="6" style="fill:var(--vp-c-bg-soft);stroke:var(--vp-c-brand-1)"/>
    <text x="655" y="105" text-anchor="middle" style="fill:var(--vp-c-text-1);font-weight:600">Proof</text>
  </g>
  <g style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1.2" marker-end="url(#ds-arrow-2)">
    <path d="M260 90 L172 42"/>
    <path d="M260 104 L172 110"/>
    <path d="M460 100 L402 100"/>
    <path d="M610 100 L572 100"/>
  </g>
  <path d="M210 165 L280 132" style="stroke:var(--vp-c-text-3);fill:none;stroke-width:1;stroke-dasharray:3 3"/>
  <g style="font-size:11px;fill:var(--vp-c-text-3)">
    <text x="200" y="58">used</text>
    <text x="200" y="124">used</text>
    <text x="431" y="62" text-anchor="middle">wasGeneratedBy</text>
    <text x="575" y="92">used</text>
    <text x="20" y="215">Ovals are Entities (things); boxes are Activities (steps). Arrows point the way PROV-DM writes them.</text>
  </g>
</svg>
</figure>

| What you write in a note | Its shape in the provenance graph (W3C PROV-DM) |
|---|---|
| A step block | An Activity. The step's title becomes its name |
| **Material** | An Entity the step used (`used`) |
| **Tool** | An Entity the step used (`used`), kept distinct from materials |
| **Condition** | An attribute of the step (temperature, duration and so on) |
| **Output** | An Entity the step generated (`wasGeneratedBy`) |
| Picking an earlier step's output | The next step uses the same Entity. This is what links steps in order |

Two points matter here.

- **The text is the source of truth for the graph.** What the note saves is the text, plus which label sits on which part of it. The graph is rebuilt from that each time you open it, so when you edit the text, the graph follows. To trace steps across notes, Graphium keeps a copy of the graphs in a separate file, but that copy can be rebuilt.
- **The graph is built from the labels you added.** AI does not guess at content and add nodes. The one exception is a link node: when an earlier step's output has no label, a "Result of …" node is placed to connect the steps.

Materials or tools with the same name that appear in different steps of one note are merged into one thing. So that no information is lost, these are kept apart:

- Ones whose values disagree (1 g against 2 g, say)
- Rows in the same table that you wrote as two separate rows

## Edit history {#edit-history}

Apart from the provenance graph, Graphium keeps **the note's own history**. The provenance graph describes what happened in the world the note talks about. The history describes when, by whom and how the note itself was changed. The two are never mixed.

- On every save that changes something, Graphium keeps the text of the changed blocks before and after, and who made the change (a person or AI). The before and after text is kept up to 2,000 characters per block.
- The history has no cap. Quietly dropping old versions would go against the promise to keep provenance.
- A version you keep with **Save version** is stored separately, as a copy of the whole note.
- A version you saved by hand can also be **sealed as evidence**. It then carries an external timestamp receipt and SHA-256 hashes of the materials (materials over 50 MB are left out) (see [Seal as evidence](/notes-and-editor#seal-as-evidence)).

## The Knowledge layer {#knowledge-layer}

Pages that AI makes by reading your records live in the Knowledge layer (see [Knowledge layer](/knowledge-layer)). Each one is a JSON file of the same shape as a note, with Knowledge information added. They sit in the `wiki` folder and open and edit in the same editor.

| Name on screen | Name in the file | What the page is |
|---|---|---|
| Topic | `topic` | What all your sources say about one concept |
| Summary | `summary` | A summary of one imported PDF or URL (off by default) |
| Q&A | `answer` | One AI chat answer, kept as a page |
| Claim | `claim` | One proposition drawn from your records or sources |
| Insight | `atom` | A pattern of relationship shared by several Claims |

The names in the file are the early names. They are part of the file format, so they have not been changed, to keep existing data intact.

A Knowledge page carries:

- **Sources**: which notes and sources it was made from. On Topics, Summaries and Q&A pages, each sentence has a marker pointing to the source it rests on, and can carry a passage of the original text. Claims and Insights record their sources for the page as a whole.
- **What you edited**: blocks a person has edited are left alone when sources are imported again.
- **Check records**: the Source check verdict (does the cited source really say this?) with the passage behind it, and the World grounding verdict (how does it stand against knowledge outside your records?). Both sit beside the page and never change the text.

## The structure of a Claim {#claim-frames}

Besides its text, a Claim carries a **structure** in a form that can be compared. There are three forms.

| Form | Fields | Example (bread making) |
|---|---|---|
| **Decision** | Trigger, action, rationale, outcome | Action "extended the proof by 30 minutes", rationale "because the room was cold" |
| **Rule** | Conditions → consequences | Condition "room below 20 °C" → consequence "proofing takes longer" |
| **Observation** | Conditions → results (what happened in one run) | Condition "water at 30 °C" → result "dough at 27 °C after kneading" |

The conditions and consequences of a rule, and the conditions and results of an observation, are held as **item, comparison, value and unit** (for example item "room temperature", comparison "below", value "20", unit "°C"). Numbers and units are split by fixed rules, not by AI. The action and rationale of a decision are passages of the original text as they are.

Each of these entries, and the action and rationale of a decision, carries the passage of the original text it rests on. Graphium checks, character by character, that the passage really is in the source, and drops what it cannot find (when only the rationale is missing, it shows "No rationale recorded"). AI writes the structure, so this guard keeps made-up content out. A direction of change, such as increases or decreases, cannot be checked character by character, so it is a person who checks it. The thresholds are in the table in the [FAQ](/faq).

When AI has inferred a connection the original text does not state directly, such as what triggered a decision, the structure is marked **Awaiting confirmation**. Pressing **Confirm** removes the mark.

The structure lives only on the Claim. Your note stays as the free text you wrote. The aim of this design is that you do not have to think about forms while recording, yet your records become comparable later.

## Materials and linked files

- **Materials**: kept in their original format in the `media` folder. The original name and type sit in a small JSON file next to each one. Source details (authors, year, DOI and so on) and the URL of a Web clip are kept in the material's record.
- **Linked files** (desktop app only): large data can be pointed to where it lives, without copying it into the Graphium folder. Graphium keeps only the path inside the registered folder and a record of the size and modified time. It tells whether a file changed from the size and modified time, and does not read the contents (see [Link a file without copying it](/materials-and-citations#linked-files)).

## What cannot be rebuilt, and what can {#primary-and-derived}

What to protect in a backup or a move is as follows.

| Kind | What | If it is lost |
|---|---|---|
| **Cannot be rebuilt** | Notes, materials, memos, edit history, saved versions and seal records | Gone. These are what backups protect |
| **Can be rebuilt, but not identically** | Knowledge layer pages | They can be made again from your records. AI writes them, though, so the wording will not match the old pages. Your own edits and confirmations do not come back, so they are worth including in backups |
| **Can be rebuilt** | The full-text index, embeddings, cross-note process cache and the provenance graph | Rebuilt from your notes automatically |
| **Mostly rebuildable** | The note list index | Rebuilt from your notes. The Trash and archive marks live only in this index, though, so if it is lost, those notes return to the list |
| **Cannot be rebuilt, but harmless** | Node positions you arranged by hand in a graph | Only the arrangement returns to the default |

Trash and archive do not move or delete files. They only set a mark in the note list index (for materials, in the material index). A file is truly gone only when you delete it from the Trash.

The registration of folders for linked files lives outside the data folder, on each device. On another device, register the same folder and the links connect again.

## Standards and exports

| What | In what form |
|---|---|
| A note's provenance | [PROV-JSON-LD](/labels-and-provenance#exporting-prov-json-ld) (W3C PROV). The edit history goes in as a separate bundle (`prov:Bundle`) |
| Plan notes | P-Plan (steps, variables, order) on top of PROV |
| Source details of materials | Dublin Core (creator, date, publisher, identifier) |
| Source check verdicts | Five verdicts mapped to the three FEVER classes used in fact-checking research (supports, refutes, not enough info) |
| Taking everything out | Markdown, material files and provenance can be exported together (see [Choose what goes in](/storage-and-sync#bulk-prov-export)) |

When an export includes a person's email address, it goes in hashed, never as is.

## More detail

- [DATA_MODEL.md](https://github.com/kumagallium/Graphium/blob/main/docs/DATA_MODEL.md): every type and field, and how the shape has changed over versions
- [ARCHITECTURE.md](https://github.com/kumagallium/Graphium/blob/main/docs/ARCHITECTURE.md): how the provenance graph is built, and how Knowledge is made
- [CONCEPT.md](https://github.com/kumagallium/Graphium/blob/main/docs/CONCEPT.md): why it is shaped this way
