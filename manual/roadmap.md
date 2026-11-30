---
pageClass: roadmap-page
outline: 2
---

# Feature roadmap

Graphium has shipped small releases since March 2026. This page is the retrospective view: the milestones that changed what you can do, in order, with links into the manual. It is deliberately selective — for every pull request in every release, see the [release history](/release-history).

::: tip Reading the versions
Feature pages carry a badge like <Badge type="tip" text="Added in v0.18.0 (2026-07-15)" /> next to the section that describes them. If your app is older than a badge, [update it](/desktop-app#updating) to get the feature.
:::

<!-- Adding a milestone: put the row under its chapter and month. Rows in the month's first table are that month's highlights; the rest go inside the `::: details` block, whose count must match. A new month gets its own `### Month YYYY {#m-YYYY-MM}` heading. The pace chart (with its chapter bands) and the at-a-glance chips are built from this file. A chip takes its name from the link the row starts with (else the leading bold text, else the first clause); only when that is long or unclear, end the row with an HTML comment reading "chip: Short name" (see the v0.3.0 row). -->

<RoadmapPace />

## At a glance {#at-a-glance}

What arrived when, month by month. Tinted chips are that month's highlights. Pick a chip to jump to its row in the descriptions below.

<RoadmapQuick />

## Foundations: editor and provenance {#chapter-1}

A block editor that remembers where things came from, and a place to keep it without an account.

![Foundations: editor and provenance](/screenshots/editor-with-graph_en.png)

### March 2026 {#m-2026-03}

| Version | Date | Milestone |
|---|---|---|
| **v0.1.0** | 2026-03-26 | First release: a block editor on BlockNote, provenance labels, derived notes, and a network graph of how notes relate. |

### April 2026 {#m-2026-04}

| Version | Date | Milestone |
|---|---|---|
| **v0.2.0** | 2026-04-08 | **PROV-JSON-LD export** — provenance leaves Graphium in a W3C standard format. Plus the PDF block and an audit trail of note edits. |
| **v0.3.0** | 2026-04-12 | Two turning points: notes work **without an account** (local IndexedDB storage), and the **desktop app** arrives (Tauri shell, bundled AI backend, auto-updater). AI chat gains history. <!--chip: No account needed, desktop app--> |
| **v0.3.10** | 2026-04-25 | Pick your own [storage folder](/storage-and-sync#changing-the-storage-folder) — point it at a synced folder and sync comes for free. |
| **v0.5.0** | 2026-04-30 | [Inline labels](/labels-and-provenance#inline-labels) become first-class: highlight a span and mark it Input / Tool / Parameter / Output from the toolbar. macOS builds are signed and notarized. |

### May 2026 {#m-2026-05}

| Version | Date | Milestone |
|---|---|---|
| **v0.6.0** | 2026-05-05 | [Team-shared storage](/storage-and-sync#sharing-notes-with-your-team) — publish a note to a shared folder and fork what others shared. |

## From sources to knowledge {#chapter-2}

Notes start growing into knowledge, and sources sit beside the note you write from them.

![From sources to knowledge](/screenshots/knowledge-page-banner.png)

### May 2026 {#m-2026-05-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.7.0** | 2026-05-21 | The [Knowledge layer](/knowledge-layer) gets its full scaffolding: notes distil into claims, and claims generalize into insights, each citing its sources. <!--chip: Knowledge layer--> |
| **v0.8.0** | 2026-05-21 | [World grounding](/ai-grounding) — position a claim against outside knowledge instead of trusting it blindly. **Windows** desktop builds start here. |
| **v0.9.2** | 2026-05-26 | [Reader view and side peek](/materials-and-citations#reading-materials-side-peek-and-reader-view) for PDFs and web pages — read a source beside your note and quote from it. |

::: details 2 more in May

| Version | Date | Milestone |
|---|---|---|
| **v0.12.0** | 2026-05-28 | The [Usage tab](/ai-setup#the-usage-tab): tokens and estimated cost per feature, so AI spending is never a surprise. |
| **v0.12.3** | 2026-05-29 | [Cite your own knowledge](/materials-and-citations#citing-knowledge-in-a-note) from the slash menu — `/claims` and `/insights` with multi-select. |

:::

### June 2026 {#m-2026-06}

| Version | Date | Milestone |
|---|---|---|
| **v0.13.6** | 2026-06-04 | [MCP servers](/ai-setup#mcp-servers) connect directly, so the AI can call external tools — web search, your own APIs. |
| **v0.14.0** | 2026-06-05 | [Translate a PDF or web page into a note](/materials-and-citations#turning-materials-into-notes-and-knowledge-ai), page by page, with figures placed back where they belong. <!--chip: Translate a PDF or web page--> |

## Steerable AI, traceable answers {#chapter-3}

Choose which AI to use and what it answers from, and see which source an answer leaned on.

![Steerable AI, traceable answers](/screenshots/chat-answer.png)

### June 2026 {#m-2026-06-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.16.5** | 2026-06-29 | The [global graph](/labels-and-provenance#graph-views-beyond-one-note): every note, source, and knowledge entry in one layered view. |
| **v0.16.6** | 2026-06-30 | [Web search in chat](/ai-chat-and-ask#web-search-in-chat) — answers can reach past your own notes, and say which is which. |

::: details 2 more in June

| Version | Date | Milestone |
|---|---|---|
| **v0.15.2** | 2026-06-08 | [Find in note](/notes-and-editor#finding-text-in-a-note) (`⌘F`). |
| **v0.16.0** | 2026-06-19 | Use a Claude subscription — AI with **no API key**, through the `claude` CLI you already signed into. *(Removed in a later release: Anthropic's terms do not permit third-party apps to use subscription auth — see [Setting up AI](/ai-setup).)* <!--chip: Claude subscription (later removed)--> |

:::

### July 2026 {#m-2026-07}

| Version | Date | Milestone |
|---|---|---|
| **v0.16.8** | 2026-07-02 | Two related steps: a [three-way grounding scope](/ai-chat-and-ask#choosing-what-grounds-the-answer) (external / internal / this note), and [turning a chat into knowledge](/knowledge-layer#saving-chat-findings-as-knowledge) through a candidate picker. <!--chip: Three scopes--> |
| **v0.17.1** | 2026-07-06 | [Chats stay with the note and keep running](/ai-chat-and-ask#chats-stay-with-the-note-and-keep-running) — switch away mid-answer and it still lands in the right place. <!--chip: Chats stay with the note--> |
| **v0.17.3** | 2026-07-13 | [Knowledge growth becomes provenance](/knowledge-layer#provenance-of-knowledge): every generation step is recorded as a PROV activity. <!--chip: Knowledge growth as provenance--> |

::: details 1 more in July

| Version | Date | Milestone |
|---|---|---|
| **v0.16.10** | 2026-07-03 | [Edit, regenerate, and fork](/ai-chat-and-ask#editing-regenerating-and-forking) any message in a chat. `@mentions` follow renamed notes. |

:::

## Records with structure {#chapter-4}

Records get a real frame: steps, tables and charts, calculations, and capture from your phone.

![Records with structure](/screenshots/step-block.png)

### July 2026 {#m-2026-07-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.18.0** | 2026-07-15 | [Version snapshots](/notes-and-editor#version-snapshots) — pin a state, reopen it read-only, or fork a new note from it. The **Turn into** menu lands the same day. |
| **v0.23.0** | 2026-07-28 | [Step blocks](/labels-and-provenance#step-blocks) — a real container for one action, with prev/next links that give the graph its order. |
| **v0.23.1** | 2026-07-29 | [Capture on your phone, receive on your desktop](/mobile#sending-captures-to-your-desktop) through your own cloud storage. <!--chip: Capture on your phone--> |

::: details 5 more in July

| Version | Date | Milestone |
|---|---|---|
| **v0.19.2** | 2026-07-23 | [Block-anchored memos](/materials-and-citations#block-anchored-memos): a memo can point at one block, not just the note. |
| **v0.21.0** | 2026-07-26 | [Read text from images](/materials-and-citations#reading-text-from-images-ocr) on your own device — photographed labels and screenshots become searchable. |
| **v0.24.0** | 2026-07-30 | [Write formulas without knowing LaTeX](/notes-and-editor#math) — a visual editor with a symbol palette. [Mobile capture](/mobile) graduates from experiment to a standard feature, and [image OCR](/materials-and-citations#reading-text-from-images-ocr) runs on upload and in bulk. <!--chip: Visual formula editor--> |
| **v0.25.0** | 2026-07-30 | This manual goes live at `/Graphium/manual/`, in English and Japanese. <!--chip: This manual--> |
| **v0.26.0** | 2026-07-30 | [Voice memos](/mobile) record inside Graphium on your phone — tap to record, play it back, then capture — instead of bouncing through the OS recorder. |

:::

### August 2026 {#m-2026-08}

| Version | Date | Milestone |
|---|---|---|
| **v0.33.0** | 2026-08-13 | [Run AI on a GitHub Copilot plan](/ai-setup#adding-a-model) — no API key, through the `copilot` CLI you already signed into. This is also the release that removes the Claude subscription provider. |
| **v0.34.0** | 2026-08-13 | [Date/time columns and charts](/notes-and-editor#the-time-series-table-and-charts): rows stamp their own date and time, and a chart block draws any table in the note in a publication-ready style — several tables in one chart, two Y axes when units differ. Date/time columns and note-per-row become toggles on the one table type, and [reading-color presets](/settings) join the fonts. |
| **v0.35.0** | 2026-08-13 | [Calculations run in the note](/notes-and-editor#calculations) — write `target = 5 g` and the weighing works itself out where the record lives, units carried through. `⌘K` now opens from any screen, and [finds images by the words inside them](/ai-chat-and-ask#finding-images). Any block can be [duplicated](/notes-and-editor#duplicating-a-block) with `⌘D`. |
| **v0.39.0** | 2026-08-17 | [Search reaches into note bodies and asset text](/ai-chat-and-ask#finding-notes) — `⌘K` and the notes list match the words inside a note, and [assets](/ai-chat-and-ask#finding-images) by their text (a PDF's pages, a URL's excerpt, an image's OCR), through a full-text index kept on this device: no AI model needed, it works offline, and you can [look inside the index](/settings) — its passages and its vocabulary — from Settings → Storage. In the AI chat, [Internal grounding](/ai-chat-and-ask#choosing-what-grounds-the-answer) reads knowledge pages first, then a few short passages from your own notes and assets that share words with the question, labeled as raw material. <!--chip: Full-text search of notes and assets--> |

::: details 10 more in August

| Version | Date | Milestone |
|---|---|---|
| **v0.27.0** | 2026-08-03 | [Columns](/notes-and-editor#columns) — place blocks side by side. Insert from the slash menu, create by dropping a block on another's edge, resize by dragging the gap; narrow layouts stack on their own. |
| **v0.30.0** | 2026-08-09 | [Build procedures from the graph](/labels-and-provenance#editing-from-the-graph) — the flow view becomes a node editor. Add and rename steps, fill each step's inputs, tools, outputs, and parameters in a side panel, and every edit lands in the note's own tables. |
| **v0.31.0** | 2026-08-12 | [Cite shared entries in your notes](/storage-and-sync#cite-a-shared-entry-in-your-notes) — a **Cite shared entry** slash command inserts a citation card for a note, reference, or data file in the team's shared folder. Cards keep a lightweight snapshot so they render even offline, follow in-place updates, and flag major revisions instead of changing under you. |
| **v0.32.0** | 2026-08-13 | [A readable line width](/notes-and-editor#readable-line-width) by default — on wide screens the note body becomes a centered column, with a per-note **Full width** toggle for wide tables and charts. |
| **v0.36.0** | 2026-08-14 | [Turn measurement data into tables](/notes-and-editor#importing-measurement-data) — the `.csv` / `.txt` / `.dat` files instruments write, preamble and all. Which rows were read and how they were split stays with the table, and so do the measurement conditions from the preamble. Charts gained [per-series styles](/notes-and-editor#the-time-series-table-and-charts) (line types, markers) and [offset rows](/notes-and-editor#the-time-series-table-and-charts) for comparing spectra in one frame. |
| **v0.37.0** | 2026-08-14 | [The same file stops arriving twice](/materials-and-citations#bringing-the-same-file-in-twice) — dropping a file already in your library reuses that material instead of leaving a second copy behind. The check reads the contents, so a renamed copy is recognised and two different photos named `IMG_0001.jpg` stay apart. <!--chip: No duplicate files--> |
| **v0.38.0** | 2026-08-17 | [Charts draw series straight from data assets](/notes-and-editor#the-time-series-table-and-charts) — a series' source can be a `.csv` / `.txt` / `.dat` in your asset library, not only a table in the note, so a past measurement or a reference pattern is overlaid on a figure in another note without pasting its table there. <!--chip: Charts from data assets--> |
| **v0.40.0** | 2026-08-20 | [Inherit from past steps](/labels-and-provenance#inheriting-from-past-steps) — the icon on a step lists the step names you have written before. Picking one offers the parameters, materials and tools that step recorded, and adds them **empty**, for this run's numbers. Where something was written is preserved: a condition that sat on a material comes back on the material. The sidebar also gained a [process list](/labels-and-provenance#graph-views-beyond-one-note), showing the flow each note describes side by side. |
| **v0.41.0** | 2026-08-21 | [Copy a process into a new note](/labels-and-provenance#process-list) — pick a past process from the list and start the next run from a full copy, with where it came from recorded in both notes' lineage. |
| **v0.42.0** | 2026-08-24 | [Reference another note's output as this step's input](/labels-and-provenance) — the Prev-step chip reaches across notes: pick a note, a step, then the exact output. The receiving step's input table gains a row whose name is a blue link back to the source, attributes are copied as a snapshot you can edit freely, and the source's current values stay visible read-only. Renames follow; a deleted source shows as a broken link instead of a wrong guess. <!--chip: Reference another note's output--> |

:::

## Filing and sharing {#chapter-5}

Folders to file things in, a team to share with, and one door for what you already have.

![Filing and sharing](/screenshots/shared-library.png)

### August 2026 {#m-2026-08-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.44.0** | 2026-08-25 | [Knowledge travels to the team too](/storage-and-sync#share-knowledge-pages-too) — summaries, claims and insights share and fork like notes, arriving in your knowledge rather than your notes. What does not arrive is the author's own lineage: those ids point into their library, so the fork starts with them cleared and records where it came from instead. Notes and knowledge can now be [shared in bulk](/storage-and-sync#share-several-at-once) from the lists, one at a time, ending with what was shared, updated, or failed. And a shared entry can be cited by [copying its link](/storage-and-sync#copy-a-citation-link-from-the-library) in the library and pasting it where you want the card, instead of searching for it from inside the note. <!--chip: Share knowledge pages--> |
| **v0.46.0** | 2026-08-28 | [Your notes can answer from an AI assistant](/mcp-server) — Graphium runs as an MCP server, so Claude Desktop, Claude Code, Cursor, or any other MCP client can search your vault, read a procedure step by step with the materials and conditions of each one, find every note that used a given instrument, trace what a note was derived from, and write a conclusion back as a new note. It reads your files directly, so Graphium does not need to be running. Everything it returns carries the note and block it came from. What it will not do is invent provenance: a note it creates records that a write happened — who asked, through which client, which model — and nothing more. <!--chip: Graphium as an MCP server--> |
| **v0.49.0** | 2026-08-31 | [Folders for your notes](/notes-and-editor#folders) — the sidebar lists folders you can open, with everything you haven't filed collecting under **Unfiled**. Coming from a computer where notes lived in folders, this is the familiar way in: click a folder and the list shows what is inside it. Underneath they are the same free-form labels as before, so a note can sit in more than one folder at once, and deleting a folder never deletes the notes inside — they simply become unfiled. Folders nest one level deep, which is enough to group without turning filing into its own project. <!--chip: Folders--> |

::: details 4 more in August

| Version | Date | Milestone |
|---|---|---|
| **v0.43.0** | 2026-08-25 | [Graphs remember how you arrange them](/labels-and-provenance#arranging-graphs-by-hand) — drag nodes and the arrangement is kept, per graph, across sessions and devices. Shift-drag the background to select a group and move a subgraph as one, marked by a rectangle that stays with the selection. Once you have arranged a graph by hand, automatic layout steps aside — new nodes join near your arrangement instead of reshuffling it — and a reset button hands the graph back. The same gestures and the same look in every graph view. <!--chip: Arrange graphs by hand--> |
| **v0.45.0** | 2026-08-25 | [You can see why the AI found what it found](/faq) — Insight scanning now reports the coverage it measured ("covered n/m"), so "no new insights" tells you whether everything was looked at or the scan simply hasn't reached the rest yet. How much each ingest may spend is your setting rather than a hidden cap, the corpus-wide run states up front how many calls full coverage takes, and **Test insight model** measures your chosen model against bundled test claims so you can tell your material apart from your model. A new [FAQ](/faq) lists every remaining number and why it exists. Embedding failures, which used to degrade search silently, now say so. <!--chip: Insight scan coverage--> |
| **v0.47.0** | 2026-08-28 | [Headings fold away what sits under them](/notes-and-editor#collapsing-headings) — hover a heading and a small arrow appears to its left; click it and everything down to the next heading of the same or higher level folds out of sight. The arrow keeps out of the way until you reach for it, and stays visible while a section is folded, so nothing is hidden without a sign that it is. Folding is a view setting rather than part of the note: nothing is written to the file, so exports, Markdown, and the provenance graph always carry the full text, and the folded state is remembered on that device alone. <!--chip: Collapsible headings--> |
| **v0.48.0** | 2026-08-31 | [Tables hold up to real data](/notes-and-editor#tables) — a table with more rows than fit on screen opens in an expanded view, and sorting a column lets you look from another angle without rewriting what you recorded. Cells can now carry the data file behind a number and images inline, so a measurement, its raw file, and the picture of the sample sit in one row instead of scattered around the note. Reference links work from the flow panel's property tables and node cards too, and the editor's built-in menus now follow the language you set. <!--chip: Expand and sort tables--> |

:::

### September 2026 {#m-2026-09}

| Version | Date | Milestone |
|---|---|---|
| **v0.57.0** | 2026-09-06 | [Reply with a comment](/storage-and-sync#reply-with-a-comment) — comment on a shared entry, or on one paragraph of it, and reply in a thread; the author sees the thread beside their own note. Re-sharing keeps a history, rows show what changed since you last looked, and each entry lists who cited or forked it. |
| **v0.63.0** | 2026-09-08 | [Bring in what you already have](/materials-and-citations#bring-in-what-you-already-have) — one intake sheet for files and folders you already have: Markdown becomes notes, PDF, Word, images and delimited data become materials, and folders come along as they were. Reachable from the sidebar, an empty note's first chip, the empty-state receptacle in lists and galleries, or a drop anywhere in the window. [Folders rename in place](/notes-and-editor#rename-a-folder-in-place) too — a pencil or a double-click on the name — carrying every note, memo, and material filed under them. |
| **v0.67.0** | 2026-09-08 | [Propose changes to a shared note, and take them in](/storage-and-sync#propose-changes) — fork someone's shared note, edit it, and share it back as a proposal. The author reads a three-way diff (what you changed, what they changed, what both touched), ticks what to keep, and takes it into their own note; adopting saves a version first and becomes a new shared version on the next update. <!--chip: Propose changes to a shared note--> |

::: details 17 more in September

| Version | Date | Milestone |
|---|---|---|
| **v0.50.0** | 2026-09-01 | [Calculations can read your tables](/notes-and-editor#calculations) — a calc block can pull a column straight out of a table in the same note (`sum(table["Weighing"]["Mass"])`), so a total follows the rows you actually recorded instead of numbers you copied across by hand. Names are picked from a list rather than typed, and a table and the calculations that read it each show that the other exists. <!--chip: Calculations read tables--> |
| **v0.51.0** | 2026-09-01 | [Folders you can navigate, not just filter](/notes-and-editor#folders) — a breadcrumb shows which folder you are in and takes you back up, **New in folder** starts a note already inside the one you are looking at, and right-clicking a folder renames or deletes it. A folder and its subfolders move together, and deleting one still never deletes the notes inside — they become **Unfiled**. <!--chip: Navigate folders--> |
| **v0.52.0** | 2026-09-03 | [Filing, by hand or by dropping](/notes-and-editor#folders) — drag a note onto a folder to move it there, hold Cmd to put it in both. Materials take folders now as well, and pick up the folders of the notes they are used in, so a photo files itself when you place it. The sidebar is grouped by where things live rather than what they are: what is on hand, what comes from outside, and what you keep to reuse. The [shared library](/storage-and-sync) reads as a table you can search and sort, and AI chat can ground on what your team shared without forking it first. <!--chip: Drag into folders--> |
| **v0.53.0** | 2026-09-03 | [Shared notes keep their folder](/storage-and-sync#browse-and-fork) — a note shared with the team carries the folder it was filed in, so the shared library can be filtered and searched by folder, and `⌘K` finds notes by folder name too. Forking leaves that folder behind: it was the author's filing, not yours. |
| **v0.54.0** | 2026-09-04 | [The shared library mirrors your own sidebar](/storage-and-sync#browse-and-fork) — Labels and Processes tabs collect what is inside the notes your team shared, images and files embedded in shared notes appear under Assets, and a page can be [shared as a template](/storage-and-sync#share-a-page-as-a-template) and dropped into any note from `/template`. Materials can be shared several at a time. <!--chip: Shared library tabs, shared templates--> |
| **v0.55.0** | 2026-09-04 | [See where a capture lands before you send it](/mobile#sending-captures-to-your-desktop) — **Send into** now sits at the very top of the phone screen. Pick a folder there and the photos and notes you send arrive already filed, with nothing to sort out on the desktop afterwards. The list holds the folders you have used before on that phone. <!--chip: Capture destination--> |
| **v0.56.0** | 2026-09-06 | [Memos take folders too](/mobile#the-memo-gallery) — memos file into the same folders as notes and materials. A picker to the left of **New memo** starts on the folder of whatever you are looking at. Renaming or deleting a folder now carries notes, memos and materials along, subfolders included. |
| **v0.58.0** | 2026-09-07 | [Open a shared entry in full view](/storage-and-sync#browse-and-fork) — double-click a shared note, or press **Open in full view**, to read it full-page at the same width as your own notes. A right-hand rail switches between Comments, History, Process, and Backlinks, so comments no longer squeeze the text. |
| **v0.59.0** | 2026-09-07 | [Ask AI about a shared note](/ai-chat-and-ask#asking-about-a-shared-note) — open a shared entry in full view and ask about it from the **Ask AI** rail, grounded in the shared text; click a paragraph to ask about that paragraph. The conversation stays on your device. Materials can now be multi-selected in the gallery view too, so bulk sharing is one click away there as well. |
| **v0.60.0** | 2026-09-08 | [Stages inside a step](/labels-and-provenance#editing-from-the-graph) — a parameter table can now hold more than one row, and each row is a stage of the step in row order. Press **Add stage** in the flow panel to record the next set of conditions without splitting one operation into several steps; the card shows **3 stages** and lists them by stage. Split into steps when something is taken out between them, stay with stages when only the conditions change. |
| **v0.61.0** | 2026-09-08 | [Shared copies leave out AI chats and edit history](/storage-and-sync#publish-and-unpublish) — sharing now hands over the record, not the working process behind it; a Settings switch (or the bulk share checkbox) puts them back. Memos can be multi-selected in the gallery view too, and the materials bulk bar wraps beside the side peek. <!--chip: Shares leave out chats and history--> |
| **v0.61.1** | 2026-09-08 | [Shift-click to select a range](/notes-and-editor#the-notes-list) in every list — notes, knowledge, materials, and memos — alongside the existing drag. Also fixes the step flow that stayed piled up at the top-left until you pressed Tidy up. |
| **v0.62.0** | 2026-09-08 | [Data tables](/notes-and-editor#data-tables) — a measurement file with thousands of rows stays a Data asset and shows in the note through a reference, so it scrolls lightly. Imports default to it, large pastes go the same way, and a note table is refused above 1,000 rows. A Calculation block can send a formula's result to a data table as a computed column. |
| **v0.64.0** | 2026-09-08 | [Tables move between the note and the library](/notes-and-editor#moving-between-the-two-forms) — a note table becomes a data table from the ⠿ menu, or from a badge once it is long enough to slow the note down, and a data table comes back into the note while it stays under 1,000 rows, keeping its name and its link to the asset. A computed column can also be written out, with every other column, as a new asset that records where it came from. <!--chip: Tables to data tables and back--> |
| **v0.65.0** | 2026-09-08 | Bring in what you already have: PowerPoint and Excel become materials (slide text, images, sheets as tables), re-imported files no longer duplicate notes, and text in imported images is read in the background. <!--chip: PowerPoint and Excel import--> |
| **v0.66.0** | 2026-09-08 | Extract slides and sheets from Office files that are already in your library. <!--chip: Slides and sheets from Office files--> |
| **v0.68.0** | 2026-09-08 | [Find text inside a PDF](/materials-and-citations#finding-text-in-a-pdf) (`⌘F`) — search the PDF you are reading, with every match highlighted across pages and `Enter` walking through them. |

:::

## Knowledge you can check {#chapter-6}

Knowledge you can hold up against its sources, and plans that run across notes.

![Knowledge you can check](/screenshots/source-check-list.png)

### September 2026 {#m-2026-09-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.74.0** | 2026-09-15 | [Processes that span notes](/labels-and-provenance#step-blocks) — a note in the **Plan** folder becomes a plan, the notes made from its table's rows are its **operations**, and the Steps panel shows how they hand work to each other. Draw **planned** lines at planning time and see which hand-offs went as planned. The Global Graph gains a **Timeline** mode around any note. |
| **v0.77.0** | 2026-09-17 | [Source check](/ai-grounding) — see whether claims and topic points are actually written in the sources they cite. Each gets a result such as found in source, differs from source, or not in source, kept with the quote from the original. The health check is now **Knowledge upkeep**, with source check in the Upkeep tab and a list of what needs your review. An AI verdict never hides a claim from your lists; archiving stays your call. You can also have sources checked automatically as knowledge comes in (off by default). |
| **v0.78.0** | 2026-09-17 | [Topics are built from your sources](/knowledge-layer#the-kinds), the way Karpathy's LLM Wiki works: when you add a note, PDF, Word doc, URL or chat to knowledge, the AI reads it, picks the topics it adds to, and revises each one, citing the source directly. Merging keeps every citation, and older topics can be [rebuilt from their sources](/knowledge-layer#rebuilding-a-topic-from-its-sources) with the AI call count shown first. [Claims and insights](/settings#ai) become an optional extension, off on a fresh install. Background checks no longer call the AI or merge anything on their own, and claims are no longer capped at three per note. <!--chip: Topics built from sources--> |
| **v0.81.0** | 2026-09-18 | [A chat that isn't about a note](/ai-chat-and-ask#chat-without-a-note-open) — the **Chat** entry in the sidebar holds conversations that belong to no particular note. They answer by cross-searching your notes and Knowledge, the same way the note chat does, so what you have written still shapes the answer. **Ask the AI** in ⌘K now works with no note open and starts one of these conversations (with the open note attached as a citation when there is one). The list is a table like the note list: a row opens in a peek, and goes full screen from there. Conversations have **edit and resend**, **regenerate**, and **branch from here**, and a good answer becomes a [Q&A page](/knowledge-layer#keeping-a-whole-qa) with **Keep as knowledge** — written up from the conversation so it reads on its own. The Answers kind is now called Q&A. |

::: details 14 more in September

| Version | Date | Milestone |
|---|---|---|
| **v0.70.0** | 2026-09-11 | [Typeset chart axis and legend labels](/notes-and-editor#the-time-series-table-and-charts) — axis labels and series display labels take LaTeX markup, so `\it{C}_p` mixes italics with a subscript and `\theta` gives a Greek letter, and a figure keeps the typesetting it would have in a paper. <!--chip: Typeset chart labels--> |
| **v0.71.0** | 2026-09-11 | [Split a chart into panels](/notes-and-editor#the-time-series-table-and-charts) — one chart block can hold a grid of plots, each series assigned to a panel and each panel keeping its own axes. Join a direction and those panels sit flush and share that axis, which is the figure spectra are compared in and the one four different quantities against one variable need. |
| **v0.72.0** | 2026-09-11 | [Line up measurements taken at different points](/notes-and-editor#fitting-a-curve) — `polyfit` and `polyval` in a calculation block fit one measured quantity as a polynomial and read it back at another instrument’s points, which is how a *ZT* gets computed when thermal conductivity and the electrical properties were measured on different rigs at different temperatures. Units are carried through the fit, and going outside the fitted range is flagged rather than hidden. <!--chip: Curve fitting (polyfit)--> |
| **v0.73.0** | 2026-09-15 | [Legend scope and a panel’s own corner](/notes-and-editor#the-time-series-table-and-charts) — the legend of a split figure is either one for the figure (series with the same name become one entry in one color across panels) or one per panel (each panel’s own series inside it), and a panel the data runs through can keep its legend in another corner. Figure-wide axis settings say so inline, and the chosen panel is now shared across tabs. <!--chip: Legend scope per panel--> |
| **v0.75.0** | 2026-09-16 | Claims now gather on [Topic](/knowledge-layer#the-kinds) pages by concept, with provenance running topic → claim → note. Per-note Summaries are no longer generated — Topics carry that role, and existing Summaries stay readable. Near-duplicate topics can be [merged](/knowledge-layer#merging-topics) from the list, a topic page, or the health check. [Insights and world grounding](/settings#ai) start off on a fresh install, and Insights get their own model. <!--chip: Topics--> |
| **v0.76.0** | 2026-09-16 | [Add all to knowledge](/materials-and-citations#bring-in-what-you-already-have) right from the intake report — everything you just brought in goes into the knowledge pipeline in one go, with a toast per item as it goes. [What grounds an answer](/ai-chat-and-ask#choosing-what-grounds-the-answer) now tells topics, claims, insights, and note text apart, so a citation says which kind backed it. The [MCP server](/mcp-server) exposes the knowledge layer directly: `list_topics` for the index, `get_topic` for a topic with its claims and their source notes in one call, and `search_notes`, `get_note`, and `trace_lineage` all reach into it too. |
| **v0.79.0** | 2026-09-18 | [Q&A pages](/knowledge-layer#keeping-a-whole-qa) — keep a good AI chat answer as a single knowledge page titled by the question you asked. Once saved, the AI maintains it like a topic: it is linted, source-checked, and can be rebuilt from its sources. The [MCP server](/mcp-server)'s `save_answer` creates the same page from the chat client you already use. Knowledge pages you have edited by hand now [keep a version automatically](/notes-and-editor#history-and-versions) right before the AI rewrites them, and a [setting](/settings#ai) can switch the automatic checks to full (AI) analysis (off by default). |
| **v0.80.0** | 2026-09-18 | [Long sources are read in windows](/knowledge-layer#notes-vs-knowledge) — a PDF used to be read only up to its first 80,000 characters, so a 100-page paper lost its later pages to every feature that read it. Topics now read the whole document in overlapping windows, each window routed and revised on its own, with the window count in the progress toast and **Stop** landing on a window boundary. [Source check](/ai-grounding#source-check-does-the-source-actually-say-it) also shows where a quote sits in the source — **Page 12** for a PDF, **Paragraph 3** for a Word file — worked out from the same text the check read, never from the model. |
| **v0.81.1** | 2026-09-18 | [Knowledge Schema](/knowledge-layer#knowledge-schema) — one editable built-in document sets the conventions for Topics, Q&A, and Claims: citations, incremental revision, and upkeep. Its first saved default follows the UI language (English or Japanese); later language changes leave it intact until you explicitly switch it, with the previous body preserved in History. The saved Schema is supplied separately whenever Graphium generates or assists with Knowledge. |
| **v0.81.3** | 2026-09-24 | [The full check suggests what to investigate next](/knowledge-layer#worth-investigating) — beyond flagging contradictions and gaps, it lists questions whose answer would change a page, kept separate from the issues. **Ask in chat** starts a conversation, and the answer becomes a Q&A page the next check reads. The full check also reads the last week of the log to favour questions about recent work. A failed AI analysis now says so (it used to look like "no problems found"), and the page list sent to the model is lighter so checks and chat keep working on large vaults. <!--chip: What to investigate next--> |
| **v0.82.0** | 2026-09-25 | [Operations grouped by table](/labels-and-provenance#step-blocks) — a plan with several tables of this kind now draws one band per table in its Operations flow, so each table reads as a layer of the plan. |
| **v0.83.0** | 2026-09-25 | [A Global Graph with structure](/labels-and-provenance#the-provenance-graph-panel) — single-link claims and sources fold into their note, notes are sized by how far their connections reach, and connected notes settle into islands (pick notes or claims as the focus). The Timeline mode is redrawn with the same cards and zoom as the other graphs. |
| **v0.84.0** | 2026-09-30 | [Zoom and small screens](/desktop-app#desktop-shortcuts) — the desktop app zooms the whole window with `⌘−` / `⌘+` / `⌘0` (`Ctrl` on Windows); the level is remembered and can also be picked in Settings, and on a small screen Graphium suggests trying 90%. Images stay within about 60% of the window height and open in the side peek from the toolbar or full screen on a double-click, the right panel can be dragged to the width you like, and menus and pickers no longer get cut off at the edge of the note. |
| **v0.85.0** | 2026-09-30 | [Writing on A4 width](/notes-and-editor#a4-width) — choose **Write on A4 width** in a note's **⋯** menu to write on an A4 sheet whose text column is the same 180 mm as the printed page, so the body text wraps in about the same places as on paper. On a screen too narrow for the sheet the note keeps its usual layout, and a small icon tells you how to see the sheet. |

:::

### October 2026 {#m-2026-10}

| Version | Date | Milestone |
|---|---|---|
| **v0.87.0** | 2026-10-07 | [Upkeep you can undo, and upkeep from an outside AI](/knowledge-layer#undo-maintenance) — merges, regenerations and archives of knowledge pages are recorded, and the new **Upkeep history** tab of the Upkeep view undoes any of them in one step for a year. Through [MCP](/mcp-server#maintaining-knowledge-pages-from-your-assistant), Claude Desktop or Claude Code can now do the same upkeep (rewrite, merge, archive, undo) — every operation shows up in that tab with an `MCP` mark, and writes are refused while Graphium is open. The assistant can also read a PDF page by page, draw a procedure as a diagram, export PROV, search your materials and run the quick checks. <!--chip: Undo upkeep, upkeep over MCP--> |
| **v0.88.0** | 2026-10-09 | [Your own templates](/notes-and-editor#templates) — choose **Save as template** in a note's **⋯** menu to keep the page as your own template, stored in your current storage (no shared folder needed). It appears as **Mine** in the `/template` picker, inserts into the current note like the built-in and team templates, and can be renamed or deleted from its row. |

::: details 2 more in October

| Version | Date | Milestone |
|---|---|---|
| **v0.85.1** | 2026-10-01 | [A4 page breaks and A4 by default](/notes-and-editor#a4-width) — the A4 sheet has even 20 mm margins (170 mm text, printed the same way), and where printing would start a new page is marked on the desk beside the sheet, so you can see where a figure will land without printing. **Start new notes on A4 width** in Settings opens the notes you start yourself on A4, and two buttons switch your existing notes to A4 or back without changing their modified dates. <!--chip: A4 page breaks--> |
| **v0.86.0** | 2026-10-02 | [Box selection](/notes-and-editor#selecting-multiple-blocks) — drag from the blank margin beside the text to draw a box and select every block it touches, including ranges that start or end on an image; drag ⠿ to move them all at once. Selected images and other blocks without text now show a green outline, so you can see they are in the selection. |

:::

## Reaching outward {#chapter-7}

Graphium reaches outward: voice notes, your own assistants, the web, and other languages.

![Reaching outward](/screenshots/web-clip-pair.png)

### October 2026 {#m-2026-10-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.91.0** | 2026-10-20 | [Voice notes](/voice-notes) — choose **Voice note** in the **+ Note ▾** menu (or type `/audio`) to record a meeting on your computer and turn it into a transcript, with **Others** and **Me** kept apart. No bot joins the call and the audio never leaves your computer. **Summarize** writes decisions, to-dos and open questions, each linked back to what was said. The new **+ Note ▾** menu also holds **Blank note** and **From a template…**. |
| **v0.99.0** | 2026-10-27 | [Embeddings made on your own computer](/settings#ai) — searching by meaning works with any AI provider (Anthropic, Copilot included): bge-m3 by default, downloaded once, nothing leaves the machine <!--chip: On-device embeddings--> |
| **v0.105.0** | 2026-10-30 | [One table, with column attributes](/notes-and-editor#the-index-table) — a table is now just a table; the ⋮⋮ above a column adds a date/time column or links rows to notes, so [one table can hold the experiment name in the first column and a date/time in another](/notes-and-editor#notes-and-dates) <!--chip: Column attributes--> |

::: details 22 more in October

| Version | Date | Milestone |
|---|---|---|
| **v0.92.0** | 2026-10-20 | [Voice notes](/voice-notes#transcript-block) read better and stay out of your note until you choose: a finished block has **Transcript**, **Clean copy** and **Summary** tabs, **Clean up** has your AI model fix misheard words (listing each one it changed) using what you wrote in the note as hints, and **Add to note** puts the summary, the clean copy or the original transcript into the note. Transcription no longer invents lines over silence, keeps short replies in the meeting's language, and trails the meeting by about 20 seconds instead of a minute. In [Settings](/settings) → **AI**, experimental features are folded together at the bottom and MCP has its own **Connect external tools (MCP)** group. <!--chip: Voice note clean-up and summary--> |
| **v0.92.2** | 2026-10-21 | [Connect GitHub Copilot with one button](/ai-setup#connect-github-copilot-with-one-button) — with no model registered, **Settings → AI** offers two equal ways to connect AI. **Use your GitHub account** fetches the Copilot component if needed, signs you in through the browser and registers the model; no terminal or API key. Before connecting it says what is sent to GitHub and that personal Copilot plans may use it to train AI models, with a link to turn that off. Slow models (local ones, or ones that think at length) no longer fail after five minutes. <!--chip: One-button GitHub Copilot--> |
| **v0.93.0** | 2026-10-21 | [Letting the AI search again](/ai-chat-and-ask#letting-the-ai-search-again) (experimental, off by default) — in **Internal** and **External** chats the AI can search your notes and Knowledge again in its own words and read a whole page when a passage leaves out the conditions, instead of relying on a single search made before it starts. |
| **v0.94.0** | 2026-10-21 | [Hiding names and contact details](/voice-notes#hiding) in a voice note — the clean copy and summary replace people, organizations, contact details and ID numbers with placeholders, and only those can be added to the note. Clean-up and summaries can use their own AI model, and a local model that runs out of room now says so |
| **v0.94.5** | 2026-10-22 | [Named islands in the Global Graph](/labels-and-provenance#graph-views-beyond-one-note) — topic islands are grouped by what the topics are about (embedding similarity) instead of only by shared sources, and each island is named after the topic at its center. Click a name for its topics and most cited sources; sources not yet gathered into a topic get one heading below the islands. |
| **v0.94.6** | 2026-10-22 | [Naming lines in a plan's Operations graph](/labels-and-provenance#the-provenance-graph-panel) — give a line your own name (Reaction, Product, …); Planned / As planned / Unplanned move to line color and a legend. Operation nodes can now be [arranged by hand](/labels-and-provenance#arranging-graphs-by-hand) even when the plan has several tables, with each table's band following its operations. <!--chip: Named lines in a plan graph--> |
| **v0.94.7** | 2026-10-22 | [Lineage as a stack from the origin](/labels-and-provenance#graph-views-beyond-one-note) — the Lineage tab starts from the note's origin and reads downward, with derived notes grouped under the heading they came from. Click a card to open it in place, see its steps and how they differ from the note it came from, and open it in the side peek. |
| **v0.94.8** | 2026-10-22 | [Choosing from services with a free tier](/ai-setup#free-tier-services) — while no model is registered, AI settings lists free-to-use services with the same facts (how far it goes, training, sign-up) in name order. Connect opens the form with the address filled in. How to compare them is in [AI usage and free tiers](/ai-usage-limits) <!--chip: Free-tier services--> |
| **v0.94.9** | 2026-10-22 | [Your to-dos and task tools](/mcp-server#your-to-dos-and-task-tools) — an assistant can ask `list_todos` for the unchecked checklist items across your notes, with the note and block each lives in and any link in its text. Graphium records what is written and does not track tasks: no due date, owner or priority, and nothing ticks an item off from outside. The [FAQ](/faq) says where the line between records and task management runs. |
| **v0.95.7** | 2026-10-26 | [Chat without a note open](/ai-chat-and-ask#chat-without-a-note-open) is now a two-column chat screen — a chat list grouped by date on the left, the conversation on the right, and a new chat with the input in the middle until the first message. The **Grounding** chip is there too, with **Internal** and **External**; the scope stays with each conversation. <!--chip: Two-column chat screen--> |
| **v0.95.8** | 2026-10-26 | [Choosing where to connect](/ai-setup#choose-where-to-connect) — adding AI starts with "Where do you want to connect?" instead of Provider and API Base URL. Cloud services, with or without a free tier, are in one list in name order that you can narrow to those with a free tier. Pasting a key checks the connection and picks an everyday model |
| **v0.96.0** | 2026-10-26 | [Taking notes during a voice note](/voice-notes#notes) in a page beside the recording, which clean-up and summaries read as hints, and **Write out** in two steps — what (transcript, clean copy, summary), then where: this note, a separate minutes page linked both ways, or a Markdown / text file |
| **v0.97.0** | 2026-10-26 | [Having your assistant make claims](/mcp-server#having-your-assistant-make-claims) from a note, memo, PDF, Word file or web page with its own model, through the same instructions and checks Graphium uses; Graphium decides the source, and each run can be undone in one step |
| **v0.98.0** | 2026-10-27 | [Having your assistant make insights](/mcp-server#having-your-assistant-make-insights) across your claims with its own model, with the app's four review checks as a second round and coverage that counts only what was answered |
| **v0.100.0** | 2026-10-28 | [Editing your own templates](/notes-and-editor#templates) — **Edit contents** in the template list opens a template in the same editor as a note, with no note created; changes save automatically and **Revert changes** goes back to what it had when opened |
| **v0.101.0** | 2026-10-28 | [Reading one cell](/notes-and-editor#reading-one-cell) — `cell("table", "row", "column")` finds the row by the name in the table's first column, so a calculation can work between single values (hydration from the water and flour weights) and keeps pointing at them when rows move |
| **v0.102.0** | 2026-10-29 | [Side by side from ⌘K](/ai-chat-and-ask#finding-notes) — while you write, a note or asset chosen in the Composer opens in the side peek next to it, without a link and without touching provenance; `⇧Enter` goes there instead |
| **v0.104.0** | 2026-10-29 | [Exporting a plan](/labels-and-provenance#plan-prov-export) — a plan note exports itself and its operation notes as one PROV-JSON-LD file: rows become P-Plan steps, planned lines keep their names, and the actual hand-offs between notes carry the same names. Memos, captions, the text inside steps and the note body now travel with every provenance export, so an AI reading the file sees what you wrote, not only the labelled structure |
| **v0.106.0** | 2026-10-30 | [Protecting columns](/notes-and-editor#protecting-columns) — guard a column you hand over in a template against accidental edits. Cells a calculation writes are protected automatically, while the reference cell it reads stays editable |
| **v0.107.0** | 2026-10-30 | [Excel and PowerPoint in the side peek](/materials-and-citations#reading-materials-side-peek-and-reader-view) — sheets open as sortable tables and slides as their text, with the first-slide picture as the thumbnail; on the desktop, [**Open in app**](/materials-and-citations#open-in-app) opens a document in Word, Excel or PowerPoint as a read-only copy, so the content notes cite stays as it was |
| **v0.108.0** | 2026-10-30 | [Bringing edits back from Word, Excel or PowerPoint](/materials-and-citations#bringing-edits-back) — edit the copy, save, come back, and choose: a material nothing cites is replaced, a cited one is kept and the edits are added as a new version that records which one it revises <!--chip: Bring edits back from Office--> |
| **v0.109.0** | 2026-10-30 | [Memos reach more places](/materials-and-citations#memo-markers-on-materials) — a memo on an image, video or PDF now shows as a marker on the picture in the note, and `⌘⇧M` writes one on whatever you are looking at (a block, a selected sentence, a material). A memo you insert stays [linked as a quote](/mobile#quoted-memos) and joins the provenance as its source, [connections carry memos](/labels-and-provenance#memos-on-connections), and the Neighbors graph draws them in line icons with a 1 / 2 hop switch |

:::

### November 2026 {#m-2026-11}

| Version | Date | Milestone |
|---|---|---|
| **v0.112.0** | 2026-11-04 | [Web clip](/web-clip) — a Chrome extension sends the text you select on a page to Graphium. It becomes a memo with the page as its source and a quote in that page's note in the "Web clips" folder. Connect the extension once by allowing it in Graphium |
| **v0.115.0** | 2026-11-04 | [Register Graphium with Claude or Codex from Settings](/mcp-server#register-from-the-app) — the desktop app now carries the MCP server, so Claude Desktop, Claude Code and Codex (OpenAI) can search and save to your notes after one press of **Register**, with no Node.js or build. It updates along with the app <!--chip: Register with Claude or Codex--> |
| **v0.117.0** | 2026-11-04 | [Tidy up your knowledge for you](/knowledge-layer#log-and-upkeep) — one press of **Tidy up for me** has the AI check your knowledge and carry out the fixes itself (merging duplicates, rebuilding outdated pages), showing only how many it did; any of them can be undone. What needs you, like contradictions, is left folded away |

::: details 8 more in November

| Version | Date | Milestone |
|---|---|---|
| **v0.110.0** | 2026-11-02 | [Talk about one folder only](/ai-chat-and-ask#chat-without-a-note-open) — the chat without a note gets a **Folder to search** chip: the AI then sees only that folder's notes and the knowledge made from them. Through MCP, an assistant can [save a conversation into a folder and search within it](/mcp-server#create-note-folder), so the records of your AI chats stay readable and fixable in one place |
| **v0.111.0** | 2026-11-03 | [Images in a chat message](/ai-chat-and-ask#adding-images-to-a-message) — paste, drop or attach up to four photos or screenshots in a note's chat or the chat without a note, and ask about them. A model that cannot see images gets the text read from them on your device instead. A [sample notebook](/getting-started) of twelve bread-baking notes and the knowledge an AI built from them opens in the browser with no AI connection |
| **v0.113.0** | 2026-11-04 | [Connect external tools by picking one and pasting a key](/ai-setup#pick-a-tool-and-paste-a-key) — no MCP JSON to write. A checked list (Tavily web search for now, with the key checked before saving) and a search of the official MCP Registry that shows who publishes each server <!--chip: Connect tools by pasting a key--> |
| **v0.114.0** | 2026-11-04 | [The chat asks before a tool changes something](/ai-setup#asking-before-a-tool-changes-something) — before the AI posts, sends or deletes through a connected tool, it shows what it will send and waits for **Run it**. Read-only tools run without asking; any server can be set to stop asking <!--chip: Confirm before a tool writes--> |
| **v0.116.0** | 2026-11-04 | [The AI follows what you recorded](/ai-chat-and-ask#letting-the-ai-search-again) (experimental) — when you let the AI search again, it can also find the notes that used a material or tool, read their steps and trace where a result came from, and it shows each lookup while it works and under the answer. A new page, [How search works](/how-search-works), explains every way Graphium searches, with sources |
| **v0.118.0** | 2026-11-05 | [One Tidy up for me, and it writes both sides](/knowledge-layer#log-and-upkeep) — the Upkeep screen is down to two tabs, **Upkeep** and **Upkeep history**, and one press now runs the source check too. Where sources disagree, or two pages contradict each other, the AI writes both sides with their sources instead of leaving the pair to you; orphan pages are archived. Only what it could not finish stays folded away, and every step can be undone <!--chip: Tidy-up writes both sides--> |
| **v0.119.0** | 2026-11-05 | [Graphium in Korean](/settings#display-language) — choose **한국어** under Settings → Display & Language and the whole UI switches to Korean. The translation was contributed by a Korean user who keeps it current; AI-written pages stayed in English until v0.120.0 |
| **v0.120.0** | 2026-11-05 | [The AI writes Korean too](/settings#display-language) — with the Korean UI, knowledge pages, summaries, meeting notes and chat replies come back in Korean; Japanese and English prompts are untouched. When new material is merged into an existing page, the skills now follow that page's language instead of the UI language |

:::

## As a lab notebook {#chapter-8}

From papers to a plan, to the record, to a saved point sealed as evidence: tools that follow the course of research.

![As a lab notebook](/screenshots/plan-note-from-chat.png)

### November 2026 {#m-2026-11-cont}

| Version | Date | Milestone |
|---|---|---|
| **v0.122.0** | 2026-11-06 | [From papers to the next experiment's plan](/ai-chat-and-ask#making-an-experiment-plan) — bring in several paper PDFs and extract their steps, and the same operation, material or instrument gets the same name across papers ([name alignment](/materials-and-citations#aligning-extracted-names)). Ask the chat what to try next and press **Make an experiment plan** under the answer: a plan note with a table of varied conditions, and one run note per row <!--chip: From papers to an experiment plan--> |
| **v0.127.0** | 2026-11-09 | [Seal a saved point as evidence](/notes-and-editor#seal-as-evidence) — a saved point in a note's history can be sealed: its content and media are hashed into a seal file, and two outside timestamp proofs are attached (FreeTSA with RFC 3161, and OpenTimestamps anchored in Bitcoin). No account or API key is needed, and only a hash leaves your computer. **Export evidence** writes a zip that anyone can check with `openssl` and `ots` without Graphium. |

::: details 40 more in November

| Version | Date | Milestone |
|---|---|---|
| **v0.121.0** | 2026-11-06 | [Quote from a PDF next to your note, and go back to the sentence](/materials-and-citations#quote-in-note) — with a material open in the side peek beside a note, select text and press **Quote in note**: it becomes a quote memo and lands at the cursor. The memo remembers the sentence itself, apart from its text, and **Open source** on the quote opens the PDF next to the note with that sentence marked <!--chip: Quote from a PDF and jump back--> |
| **v0.122.0** | 2026-11-06 | [A shared folder for each audience](/storage-and-sync#several-shared-folders) — register a folder the whole organization can read next to one only a team can open, and choose where each thing goes when you share it: a template to everyone, a finding to the team. Who can read a folder stays with its permissions. Graphium warns when a note cites something from a different folder, can move a share to another folder, and lists every folder in one row each under the new **Sharing** tab of Settings |
| **v0.123.2** | 2026-11-06 | [Where this plan comes from](/ai-chat-and-ask#where-the-plan-comes-from) — an experiment plan note ends with what each condition, material, instrument and step rests on. Items whose value differs from the cited notes or the chat answer, and items written nowhere, are set apart as things to check before you run the experiment |
| **v0.124.0** | 2026-11-06 | [All your templates in one list](/notes-and-editor#the-template-list) — **Templates** in the left nav lists built-in, your own and shared templates together, with the note each came from and the notes made from it. Share a template to several shared folders at once, or export it to a single file with its images and PDFs inside to send to someone who can't reach your shared folders |
| **v0.125.0** | 2026-11-08 | [Choose AI models by how demanding the work is](/ai-setup#model-assignment) — Settings → AI now has three tiers: the default model for light work (chat, lint, source checks), a standard model for adding to Knowledge and translation, and a precise model for procedures, plans, insights and clean-up. Each tier falls back to the one below, so you can start with one small model and raise only the tiers that need it. A model guide under each tier shows which size of model fits, from a measurement of every AI feature on five models <!--chip: Models by task difficulty--> |
| **v0.125.6** | 2026-11-09 | [Use only the tiers your AI can handle](/ai-setup#turning-a-tier-on-or-off) — the standard and advanced work tiers can each be turned off. A tier that is off hides its features (adding to Knowledge and translation, or procedures, plans, insights and clean-up), and what you already made stays. The tiers are now named Light, Standard and Advanced work <!--chip: Turn tiers on or off--> |
| **v0.126.0** | 2026-11-09 | [A Search button and tabs in the left nav](/notes-and-editor#the-notes-list) — the top of the left nav now has a **Search** button (it opens the same screen as `⌘K`) with **+ Note** and **Bring in files**, and below them the list is split into **Notes / Knowledge / Materials / Chat** tabs. However many folders you have, Knowledge and Materials are one click away while you write. Folders show the first eight and fold the rest, and the shared folder opens on the matching kind from any tab <!--chip: Search button and tabs--> |
| **v0.128.0** | 2026-11-09 | [Seeing what the AI read and used](/ai-chat-and-ask#seeing-what-the-ai-read-and-used) — on a wide window the global graph sits beside the chat. For each answer, the pages the AI read and the pages it cited are colored apart, and the lines between the pages it touched stay green. The scope you chose shows in the graph too, and a page read outside the folder you asked in gets a red dashed ring <!--chip: What the AI read and used--> |
| **v0.129.0** | 2026-11-10 | [Seeing a note inside the conversation](/mcp-server#note-preview-in-the-conversation) — in clients that support MCP Apps (such as Claude Desktop), a note can be shown inside the conversation as a read-only view instead of text, with step cards and PROV labels drawn as in the app. A note an outside AI has just saved appears in the same view, so you can check what was written without switching to Graphium |
| **v0.130.0** | 2026-11-13 | [Open a note in a separate window](/notes-and-editor#open-in-a-separate-window) — **Open in a separate window** in the side peek header moves that note to its own window. With two screens you can put it on the other one and write there, or read it while writing in the main window. The note stays editable in the separate window, and the steps panel opens there too <!--chip: Open in a separate window--> |
| **v0.133.0** | 2026-11-14 | [Each topic sentence keeps the passage it came from](/knowledge-layer#sources-behind-sentences) — when the AI rewrites a Topic or a Q&A page from a source, it copies, inside each citation, the passage of the source the sentence restates. Graphium checks it against the source text before saving and drops any it can't find, with no AI involved. Press the `@source` after a sentence and a PDF opens at that passage, marked. A new source no longer silently removes another source's sentences, and References marks a source the text no longer cites <!--chip: The passage behind each sentence--> |
| **v0.134.0** | 2026-11-14 | [Your assistant runs the AI steps and draws the graphs](/mcp-server#topics-from-your-assistant) — over MCP, Claude and other assistants can now [turn a paper into a procedure note](/mcp-server#procedure-notes-from-your-assistant) and make or revise topics from a source with their own model, under the app's own instructions and checks. They can also [draw the step flow, the lineage and the knowledge graph](/mcp-server#graphs-in-the-conversation) inside the conversation, and the knowledge graph marks the pages the assistant reads and the links it follows as you talk <!--chip: AI steps and graphs over MCP--> |
| **v0.136.0** | 2026-11-15 | [Use your notes from the ChatGPT desktop app](/mcp-server#register-from-the-app) — **Use your notes from other AI assistants** in Settings now has a ChatGPT row. One press of **Register**, and Work-mode conversations in the ChatGPT app can search your notes and save new ones. It also registers on computers without the Codex command <!--chip: Use from ChatGPT--> |
| **v0.137.0** | 2026-11-15 | [Photos and audio from your phone are read on arrival](/mobile#sending-captures-to-your-desktop) — after an inbox import, photos are read for text and audio is transcribed in the desktop app, with nothing to press. The transcription model is downloaded when it is first needed. Audio that is not a meeting recording, such as a voice memo, can [be transcribed too](/voice-notes#other-audio). Over MCP, the assistant can now [offer to save](/mcp-server#assistant-offers-to-save) when a conversation reaches a conclusion <!--chip: Phone captures read on arrival--> |
| **v0.137.3** | 2026-11-16 | [A page tells you when a note changed under it](/knowledge-layer#sources-behind-sentences) — when you open a Topic or a Q&A page, Graphium checks the notes edited since the page last read them. If a passage the page copied is gone, a line at the top lists the note, the sentence and the passage, with **Re-read this note**. From v0.137.4 it also tells you when the sentence right before or after a passage has changed. No AI is involved <!--chip: Notice when a note changed--> |
| **v0.139.0** | 2026-11-17 | [Readable copies of shared notes](/storage-and-sync#readable-copies) — a shared folder can also hold each shared note as a Markdown file with its provenance, so people and tools without Graphium can read it. The copies leave out AI chats, edit history and memos. The provenance export now also lists [the other notes a note points at](/storage-and-sync#exports) <!--chip: Readable copies in the shared folder--> |
| **v0.140.0** | 2026-11-17 | [Export a note to Word](/storage-and-sync#export-to-word) — **Word (.docx)** in the note menu saves the note as a Word file with its headings, lists, tables, stored images and charts. Images at an external URL are not fetched; only their link goes in <!--chip: Export to Word--> |
| **v0.142.0** | 2026-11-18 | [Images are read by an on-device model](/materials-and-citations#reading-text-from-images-ocr) — the desktop app now reads the text in images with PP-OCRv6 small, fetched in the background the first time and kept on your device. Tesseract still reads until it arrives and in the browser version |
| **v0.143.0** | 2026-11-18 | [Narrow Home to one folder](/notes-and-editor#the-notes-list) — the **Folder** button on Home narrows the list, the calendar and the search to one folder. In the desktop app, a note that holds a recording is also [found by words spoken in that recording](/how-search-works), and the recording itself is marked **From a recording** |
| **v0.144.0** | 2026-11-18 | [Bring in only part of a large file](/notes-and-editor#bringing-in-part-of-a-file) — the **Filter** section of the import screen keeps the columns you choose and the rows that match your conditions. The note gets a small copy, and a data table says under its name how many rows were kept and by which conditions |
| **v0.145.0** | 2026-11-18 | [Handwriting photos are easier to find on a Mac](/materials-and-citations#reading-text-from-images-ocr) — the desktop app on macOS also keeps the operating system's own reading of an image, only for search, so words in a photo of handwriting are found more often; what is shown, copied and exported does not change. The on-device model that reads images can be turned off in [Settings](/settings) → **AI** |
| **v0.146.0** | 2026-11-18 | [Link a file without copying it](/materials-and-citations#linked-files) — on the desktop app, register a folder as a **linked folder** (an organization's synced folder, a lab NAS) and link a file inside it as a material. Graphium keeps only where the file is: nothing is copied and the content is not read. When the size or the modified time of the original changes, the material says so |
| **v0.147.0** | 2026-11-18 | [Bring in AI conversations](/materials-and-citations#bring-in-ai-conversations) — on the desktop app, the **Bring in** sheet gets an **AI conversations** tab. Pick the working folders of your Claude Code conversations and each conversation becomes one material: your own messages in full, an excerpt of the AI's reply before each of them, and no tool calls or tool output. Bringing in calls no AI, and the same conversation never lands twice |
| **v0.148.0** | 2026-11-19 | [Name a linked file as the source data](/materials-and-citations#source-data) — a small table or figure you brought in can record which linked raw file it came from, so the asset graph and the provenance export lead back to that file. Graphium does not read the raw file; the relationship is a record you set by hand. Several files in a linked folder can now be linked at once (up to 500) |
| **v0.149.0** | 2026-11-19 | [Find a brought-in AI conversation by what was said, and make knowledge from it](/materials-and-citations#bring-in-ai-conversations) — a conversation is named after its title in Claude Code and dated by when it happened. `⌘K`, the conversation list and the MCP server find it by the words in it. After bringing conversations in, the ones where you wrote the most are offered for knowledge, with an estimate of the AI use; nothing is sent to an AI until you press the button |
| **v0.151.0** | 2026-11-19 | [Let others update a shared note, one after another](/storage-and-sync#accept-updates) — the author of a note in a shared folder can accept updates from others. They edit their own copy and send it back; if someone updated the note first, nothing is overwritten and they are told. The last five versions are kept and can be restored |
| **v0.153.0** | 2026-11-20 | [Show a linked file or import it as a table](/materials-and-citations#linked-read) — a linked PDF or image can be shown in place, and a linked CSV can be imported into a note as a table from **/data**, without copying the original. Graphium reads the file only when you press the button. When the original changes later, the table says so and can be imported again |
| **v0.154.0** | 2026-11-22 | [A note is a plan by its own setting, not by its folder](/notes-and-editor#folders) — choose **Treat as a plan** in a note's **⋯** menu, or start from the Plan Template. A plan stays a plan wherever you file it, and the **Plan** folder is now an ordinary folder you can rename or delete. **Make an experiment plan** in AI chat moves to a small icon beside the answer, so **Make Knowledge** stands out <!--chip: Plans by their own setting--> |
| **v0.155.0** | 2026-11-22 | [A source date apart from the creation date](/notes-and-editor#source-date) — a note made today from a 2012 paper can say "2012" without pretending it was made then. Write only what you know (a year, a month or a day). The notes list gets a **Source date** column and sort that puts your own notes and the sources you brought in on one timeline, and an assistant connected through MCP can date notes it saves or ones you already have <!--chip: Source date on notes--> |
| **v0.156.0** | 2026-11-23 | [Speak instead of typing](/ai-chat-and-ask#speaking-instead-of-typing) in the ⌘K box and both chat inputs (desktop app). The speech is turned into text on your computer and only put into the box — nothing is sent until you send it. The formulas and acronyms in your note titles are handed to the model so they come out spelled the way you write them <!--chip: Voice input--> |
| **v0.158.0** | 2026-11-24 | [Ask how to use Graphium](/ai-chat-and-ask#asking-how-to-use-graphium) in chat — "Ask how to" in the left nav opens a chat that answers whether Graphium can do something and walks you through the steps, from the manual bundled in the app. It does not read your notes, and says so when the manual does not describe something <!--chip: Ask how to--> |
| **v0.160.0** | 2026-11-24 | [See the shared records for each row of a plan](/storage-and-sync#records-by-plan-row) — share a plan, and the notes people create from its rows and then share are listed by row, with who shared them and when (desktop app). Rows without a record say so. Only the match between a record and a row is kept; there are no due dates, owners or progress states <!--chip: Records by plan row--> |
| **v0.163.0** | 2026-11-24 | [Bring in files you attach in a chat](/mcp-server#files-you-attach-in-a-chat) — ask ChatGPT (or Codex) to add a photo, PDF or spreadsheet you attached to your materials, and it waits in Graphium until you look at it and press **Bring in** (desktop app). It can also be added to the end of the note the assistant made. Nothing is added without your approval, and only files in the attachment folder, Desktop, Documents, Downloads or Pictures can be offered <!--chip: Chat attachments--> |
| **v0.164.0** | 2026-11-24 | [See what other people shared, on Home](/storage-and-sync#shared-records-on-home) — switch the who switch on Home to **Shared authors**, and the notes other people put in the shared folders are listed by day, in the order they were shared (desktop app). Records for a plan row show the plan's title, the row's name and the checklist count at the time they were shared. Type a name in the search box to find one person's records <!--chip: Shared records on Home--> |
| **v0.167.0** | 2026-11-25 | [Rename a material](/materials-and-citations#renaming-materials) — give a URL material a name in your own words, and the cards in your notes show it too. You can also rename from the material peek opened inside a note, and rename chats from the chat list; a chat name you give is never replaced by the AI's title <!--chip: Rename URLs and chats--> |
| **v0.168.0** | 2026-11-25 | [A shorter model assignment](/ai-setup#model-assignment) — with only one model registered, the assignment is one line, **All three tiers use "(model name)"**, with the switches for standard and advanced work and a caution about heavy work. With two or more models, each tier's description is just its uses, the fit notes are under **Details**, and one link at the end leads to what we measured <!--chip: One-line model assignment--> |
| **v0.169.0** | 2026-11-25 | [See the notes you went back to, on Home](/notes-and-editor#the-notes-list) — a note you change on a later day also appears on that day as an **Updated** row, with the day it was created under it. The note itself stays on the day you made it, so past days keep what happened on them. Only your own notes get one; AI pages, which the knowledge pipeline adds to often, do not. Renaming a note no longer marks the notes that mention it as updated <!--chip: Updated rows on Home--> |
| **v0.171.0** | 2026-11-25 | [Put phone captures into the note you have open](/mobile#inbox-beside-the-note) — with an inbox folder connected, a **Mobile** icon at the right edge of the note lists what has arrived from your phone and has not been imported yet. Drag an item into the note and it lands where you drop it; double-click and it goes at the cursor. Importing happens at the same time, and several selected items go in in the order you captured them. New captures show up by themselves, without pressing Refresh <!--chip: Phone captures beside the note--> |
| **v0.173.0** | 2026-11-26 | [Ask the chat to edit a note or skill](/ai-chat-and-ask#asking-the-chat-to-edit) — ask something like "fix this condition", and the AI puts a card under its reply with each change as old and new, block by block. Nothing changes until you press **Apply**, and the history records it as an AI edit. If the text changed after the suggestion, it is not applied, so what you wrote later is never overwritten <!--chip: Suggested edits from chat--> |
| **v0.175.0** | 2026-11-30 | [Reactions on memos and knowledge pages](/knowledge-layer#reactions) — mark what you read with **Makes sense** (it clicked for me) or **Spark** (this could lead somewhere), or both. Press them in the knowledge list, in the heading of an open knowledge page, or on a memo, then filter the list to what caught your attention. Reactions are yours alone and stay when the AI regenerates a page <!--chip: Reactions--> |

:::

## Requests welcome

Graphium grows with the people who use it. If something you need is missing — or something already here gets in your way — please tell me: [@kumagallium on X](https://x.com/kumagallium), or open an [issue](https://github.com/kumagallium/Graphium/issues) on GitHub.
