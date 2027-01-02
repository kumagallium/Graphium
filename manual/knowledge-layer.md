# Knowledge layer

Notes are your working memory: dated, contextual, full of detail. The Knowledge layer is what Graphium distills out of them — a personal wiki of short, editable pages that each state one reusable point and cite the notes they came from. This page explains the kinds of knowledge, how to add notes to it, and how to browse, maintain, and trust what the AI builds.

::: info Needs AI
The Knowledge layer runs only with an AI backend, which ships inside the [desktop app](/desktop-app), with at least one model registered. See [AI setup](/ai-setup). In the browser preview the **Knowledge** section shows an upgrade notice instead.
:::

## Knowledge Schema <Badge type="tip" text="Added in v0.81.1 (2026-09-18)" />

**Knowledge Schema** is one built-in, editable document in the **Skill** list. It defines the generation conventions for Topics, Answers, and Claims: source citations, incremental revision, and upkeep. It is separate from the writing Voice and does not change Graphium's code-enforced citation checks, structured output validation, or safety rules.

Graphium creates exactly one Schema in the Skill storage area. On first creation only, the saved default follows the current UI language: Japanese UI gets the Japanese Schema body, English UI gets the English body, and Korean UI gets the English body (there is no bundled Korean Schema; the AI still writes Korean pages). After that, changing the UI language does not automatically translate, overwrite, or switch the Schema body. To change it deliberately, open the Knowledge Schema and choose **Switch to Japanese** or **Switch to English** in its banner. Graphium asks for confirmation before replacing the body with that language's bundled default; the previous body remains recoverable from History.

It is not a note or a knowledge page, so it is not included in search, Knowledge counts, or the graph. Edits affect later generation only; they never regenerate existing knowledge automatically. Like other built-in skills, it cannot be deleted. A new app default updates an untouched Schema automatically in the Schema's saved language; an edited Schema shows an update badge and remains unchanged until you choose **Reset to default**, which also uses that saved language. Editing, default synchronization, Reset, and explicit language switches leave distinct entries in the document History.

## Notes vs. knowledge

A lab note answers "what happened on Tuesday". A knowledge page answers "what do I now know". Graphium keeps both, linked in one direction: every knowledge page ends with a **References** section whose **Source:** entries link back to the notes it was distilled from, so you can always drop back into the original context.

Because knowledge is *derived*, regeneration is normal. When your notes change, the pages built from them can be rebuilt — knowledge follows your notes, not the other way around.

## The kinds

Graphium's knowledge follows an hourglass: context-rich notes narrow into short general statements, which then connect back outward across your work — **notes → claims → insights**. The reasoning model behind this is documented in [Inference types in Graphium](https://github.com/kumagallium/Graphium/blob/main/docs/inference-types.md). Topics and Q&A sit alongside this hourglass rather than inside it — they read your source material (or, for Q&A, a chat exchange) directly and are never fed into insight discovery.

| Kind | What it is |
|---|---|
| **Topics** <Badge type="tip" text="Added in v0.75.0 (2026-09-16)" /> | A page built directly from the source material it groups by concept (notes, PDFs, Word docs, URLs, chat sessions), with one-hop provenance (topic → source) |
| **Q&A** <Badge type="tip" text="Added in v0.79.0 (2026-09-18)" /> | A page keeping one good [AI chat](/ai-chat-and-ask) answer, titled by the question you asked, citing the notes/materials it drew on |
| **Claims** | One proposition taken from a note or document |
| **Insights** | A relationship pattern from your claims, written to hold in other fields |

Each kind carries a semantic type badge. Claims have a role (**Finding**, **Decision**, **Anomaly**, **Question**, **Setup**, **Interpretation**, **Issue**); insights have a pattern type (**Causal**, **Mechanistic**, **Conditional**, and so on).

Topics are Graphium's default knowledge layer — they're always on and are built directly from your source material. **Claims and insights are a Graphium-specific extension** on top of the topics — claims take every proposition a note or document carries, one proposition per claim, and an insight generalizes a pattern shared by several claims; you turn the extension on with **Use claims** in **Settings → AI**, inside the collapsed **Prototype features** group. It's off by default; if you used claims in an earlier version, turn it on again there. Turning claims off also turns insights off (insights are built from claims), and stops claim extraction on ingest — the topic stage still runs from the same source text. Claim and insight pages you already made aren't deleted; they are hidden from lists and graphs while the extension is off and come back when you turn it on. Chat still searches the hidden pages.

![A topic page opened from the Topics list in the sample notes. Each sentence ends with a link to the note it came from.](/screenshots/topic-page.png)

<Badge type="tip" text="Added in v0.89.14 (2026-10-20)" /> There is also a fourth kind, **Summaries**: one page per *document* you ingest — a PDF or a URL — saying what that document says, in the document's own order (overview, method and conditions, results and claims, limitations). Where a Topic gathers everything your sources say about one concept, a Summary is the place to look up "what was in that paper?". It is written from that document alone, every sentence cites it, and it goes through the same source check as a Topic; ingesting the same document again rewrites its existing Summary rather than adding a second one. Summaries are off by default because each one is an extra AI call — turn on **Write a summary page per source** in [Settings](/settings) → Knowledge. Notes and Word files never get a Summary (they are primary sources written by you or your colleagues, and read much like a note). Summaries appear as a **Summaries** row at the end of the sidebar's Knowledge list; summaries made by the earlier per-note generator (stopped in v0.75.0) stay listed there too, readable and deletable but not regenerated.

<Badge type="tip" text="Changed in v0.78.0 (2026-09-17)" /> Topics used to be built from your **claims** (grouping already-extracted claims by concept). They're now built from the **source material itself**: when you ingest a note, PDF, Word doc, URL, or chat, the AI separately reads that source's text and decides which existing topic(s) it should update and which new one(s) it should create — claims are extracted for other purposes but are no longer topic material. An older topic you made before this change keeps working, and moves to the new form the next time a new source is routed to it (the completion toast reports how many topics were migrated). Graphium replays the sources behind its existing member claims one at a time to rebuild the body, so the wording can change; a source that's no longer readable (trashed, never indexed) is skipped, and that count is reported too.

For **new topics**, the AI is told to name them after the thing itself (a material, a method, a phenomenon and so on) when a source is ingested. Existing pages are not changed; to bring existing "X の Y" pages together, use [Group pages by thing](#group-pages-by-thing). The measurement behind this is in [Naming topics after the thing itself](/evaluations/topic-granularity).

<Badge type="tip" text="Added in v0.80.0 (2026-09-18)" /> A long document doesn't get read in one shot and doesn't get cut off partway through, either: Graphium reads it in overlapping windows from start to finish, first skimming just the opening to get its bearings before working through the rest window by window, so a 100-page paper's later sections still make it into your topics. You'll see this as the progress toast counting up through both the document and the window (e.g. source 2/6 · window 5/32) on a long source — a PDF, but also a long note, Word doc, URL, or chat import — instead of jumping straight from one document to the next; a topic still only gets rewritten once per window that actually concerns it, not once per window regardless of relevance. A topic that already existed is saved once, after the whole document has been read; a topic the document creates along the way is saved right away so a later window can add to it, and gets one more save at the end if that happens. The one exception: a topic that predates the source-reading format and gets migrated to it mid-document is saved right away at the moment it migrates, not held until the whole document is done.

![The ingest toast reading a long handbook, its Topics stage counting Source 2/6 · window 5/32, with the Stop button in the header](/screenshots/ingest-window-progress.png)

Reading every window costs AI calls roughly in proportion to the source's length, so a book-length PDF takes noticeably longer (and costs more) than a note — the window count in the toast is your warning, and **Stop** takes effect at the next window boundary, keeping whatever has been written so far. <Badge type="tip" text="Added in v0.89.4 (2026-10-19)" /> Within one window, the topics it touches are revised up to four at a time, so a window that concerns many topics no longer waits for them one by one (a local model that handles one request at a time sees no difference). A long source can also produce more topics than a short one; that is granularity rather than a filter, and any near-duplicates it leaves behind are surfaced by **Organize topics** and the **Check** tab instead of being merged without you.

**A model on your own server reads differently.** This covers models running on this computer or your local network (LM Studio, Ollama and so on), and llama.cpp servers. Graphium extracts the facts of each window once, then the AI decides their order and headings. Pages are not rewritten again and again, so a model that writes slowly gets through more easily. There is nothing to set.

- It applies only when a source is read for the first time. Re-reading a source that topics already cite, or reading with skills selected, works the same way as with a cloud model.
- A window whose answer could not be read goes back to the way cloud models work.
- The large gain in speed is confirmed for models whose name contains `gemma-4-31B` or `gemma-4-12B`. A name spelled another way, such as `gemma4:12b`, is not covered yet. With other models that think first, the time may not change much.
- The central topic tends to grow long, and similar sentences can remain. A citation can also point at the wrong sentence, so check what matters with [source check](/ai-grounding#source-check-does-the-source-actually-say-it).

How this was measured: [Topics with a model on your own server](/evaluations/knowledge#own-server).

## Adding a note to knowledge

The main entry point is **Add to Knowledge** in the note's `⋯` menu at the top right (the side peek has it in its `⋯` menu too). Choose it and the AI reads the note, extracts claims from it, and — separately — routes the note's own text into one or more topics. Once the note is in, the header shows an **In Knowledge** chip — click it to open the page.

Whenever a topic is created or revised this way and unchecked statements remain, the toast adds a dedicated line — press **Open source check** there to open the **Upkeep** screen, where **Tidy up for me** or **Check against sources yourself** can check them (this line doesn't appear if you've turned on automatic source-checking in Settings, since a check already runs on its own then).

Progress appears in a toast at the corner of the screen — **Generating Knowledge (1/3)** — which you can collapse with **Minimize** and reopen with **Show details**. Each row shows the step it is on, such as **Extracting claims**, **Waiting for topics** or **Topics: window 2/5**. <Badge type="tip" text="Added in v0.89.4 (2026-10-19)" /> Each row and each pipeline stage also shows how long it has taken (e.g. **1m 23s**), ticking while it runs and frozen once it finishes, so a slow batch tells you where the time went. While it runs, the toast header also has a **Stop** button (■): it interrupts the in-flight AI call, keeps whatever already finished, and marks the rest **Stopped** — useful when a slow model turns out to be slower than you expected. When it finishes you'll see **Done: 2 generated**, and the chip flips to **In Knowledge**; clicking it now jumps to the generated entry. Running it again on an updated note regenerates the existing entries rather than duplicating them. When you make knowledge from many materials at once, the header also shows a rough time left (e.g. **· About 12 min left**) once three have finished; making knowledge from notes does not show it. In the desktop app on macOS, making knowledge keeps going while the Graphium window is behind other apps or on another desktop, the same as importing. Minimizing the window slows it down, so leave it open. The Mac is kept from sleeping only while it runs (the screen can still dim; closing the lid or sleeping it by hand still stops it). Windows is not covered yet. If the app is closed or crashes, the next time you open it you will see how many are left and a **Continue** button. Pressing **Continue** picks up where it stopped (it does not start by itself). If a model on your own server was partway through a long source, the windows it already read are skipped and it goes on with the rest. With a cloud model, the source it was on is read again from its first window. Closing the notice does not clear what is left; it appears again the next time you open the app.

Other routes into knowledge:

| From | How |
|---|---|
| Note list | Select multiple notes, then **Add to Knowledge** in the bar that appears (under **More** when two or more of them have steps). A **Knowledge** column shows which notes are already in. Notes already in knowledge and unchanged since are dropped automatically here (not when adding a single note from its header) |
| [Materials](/materials-and-citations) | Select URLs / PDFs / Word files in the gallery, then **Add to Knowledge**; memos can be ingested directly too. Materials already in knowledge are dropped here the same way (a single material's own button still re-ingests it, after any batch already running), and the rest are read one at a time, so each one sees the claims the previous ones added and extends them instead of creating near-copies |
| [AI chat](/ai-chat-and-ask) | **Make Knowledge** on an answer (see below) |

::: tip
Ingestion is always something you trigger — Graphium never turns notes into knowledge behind your back. By default only Topics are made, and a skill reaches Topics only if you checked **Knowledge** under **Where to use**. Such skills let you add your own standing instructions (terminology, style) to every run. See [Skills](/ai-chat-and-ask#skills-saved-prompt-templates).

Two built-in skills define the default writing voice (Japanese / English). When an app update ships an improved default, skills you never edited pick it up automatically. If you have edited one, an **Update available** badge appears in the skill list instead, and **Reset to default** replaces your version with the new content. <Badge type="tip" text="Added in v0.30.0 (2026-08-09)" />

Prompts take trial and error, so skills support the same manual version snapshots as notes: while editing a skill, press `⌘⇧S` or click **Save version** in the **History** tab to pin the current prompt, and use **Restore this version** on any saved version to switch the skill back to it. The prompt you had before restoring is kept as a version too, and the restore itself is recorded in the edit history. <Badge type="tip" text="Added in v0.30.0 (2026-08-09)" />
:::

## Browsing knowledge {#browsing-knowledge}

The sidebar's **Knowledge** tab lists **Topics**, **Q&A**, **Claims**, and **Insights** with counts (plus **Previous Summaries** if any legacy summaries remain). Click a kind to open its list view.

The **Topics** list reads like the index of a book: <Badge type="tip" text="Added in v0.234.16 (2026-12-27)" />

- Each entry shows the title, a one-sentence definition, and the names of the notes and materials it came from. A topic without a definition section shows the first sentence of its body. With three or more sources, two names are shown, followed by "and N more".
- Entries are grouped by [type](#topic-types), such as **Concept** or **Method / instrument**, with a count on each heading.
- Search looks at both titles and definitions.
- Pick the order from **Sorted by …** at the top. Picking the same one again reverses it. Sorting applies within each type heading. The type and reaction filters sit next to it.

![The Topics list: under each type heading, entries with a title, a one-sentence definition and the names of the source notes](/screenshots/topic-index.png)

The other kinds are shown as a table:

- Columns: **Title**, **Type**, **Sources** (how many source notes — for insights, how many claims it was drawn from), **Created from this** (how many Knowledge pages were made from this page — for a claim, the insights and topics built on it), **Outgoing** (how many pages this page links to in its body) / **Referenced by** (how many pages link to it in their body) — neither counts a source/derived relation, and the Notes list counts its Outgoing / Incoming the same way; Derived, Outgoing and Incoming are left out for a kind where no page has a value — **Model**, **Created**, and **Modified**. The Claims and Insights lists add **World** (latest [world-grounding](/ai-grounding) verdict) while world grounding is turned on, and the Claims list adds **Source check** (latest [source check](/ai-grounding#source-check-does-the-source-actually-say-it) result), which is never left out; the Topics list shows it next to the title. When the window is narrow, **Model**, then **Created**, then **World** (where the list has it), then **Outgoing**, then **Incoming**, then **Sources** are left out so the title stays readable, and past that the title column is narrowed a little so **Modified** is not cut off (the sort basis shows above the list while its column is hidden)

In every list you can use:

- Search, type and reaction filters, sorting, and multi-select by dragging over the rows or shift-clicking a range
- Bulk actions on selected rows: **Check world**, **Regenerate**, **Clear result**, and the trash button at the right end (moves them to the trash). For Topics (select 2 or more) **Merge** also appears, which asks which topic to keep and moves the other(s) into it

Claims also show an evidence status: **?candidate** (used in only 1 note) or **✓verified** (used in 2+ notes). A claim that gets corroborated by a second independent note is promoted automatically, and its page shows a **Corroborated** badge.

![Knowledge list view showing claims with Type, Created from this, Source check, Modified and Reactions columns](/screenshots/knowledge-list.png)

## Reactions <Badge type="tip" text="Added in v0.175.0 (2026-11-30)" /> {#reactions}

Each row in a knowledge list has a **Reactions** column with two buttons. Press one to add your own reaction to that page:

- **Makes sense** (thumbs-up) — it clicked for me
- **Spark** (light bulb) — this excites me

The two are separate, so you can press one, the other, or both. Press a button again to remove it. When you come back later, the filter on the **Reactions** column header narrows the list to the pages that carry any of the kinds you pick, so you can look again at only what caught your attention.

![Knowledge list with a Reactions column: some rows have Makes sense, some Spark, and one has both](/screenshots/knowledge-reactions.png)

You can also press them in the heading of an open knowledge page, to the right of the title. Memos work the same way: see [Reactions on memos](/mobile#memo-reactions).

<Badge type="tip" text="Added in v0.177.0 (2026-12-01)" /> Reactions also show up in the graphs. A page with **Makes sense** gets a green glow, and one with **Spark** gets an orange glow. A page with both gets the orange glow with a green ring around it. Turn on **Reactions only** (in the **Display** menu of the whole graph, or the face icon in the nearby graph's legend bar) to dim everything that has no reaction. In the nearby graph, expand it (**Expand**) and tap a knowledge page, a memo or a note: a small card appears next to it, where you can press the reactions and then **Open** it.

Reactions are yours alone. They are not written into the note or the knowledge page, and they stay when the AI regenerates a page. Graphium also keeps when and where (the list or the open page) you pressed each one. No AI is involved, and reactions do not affect search ranking at the moment.

## Knowledge pages are editable notes

A knowledge page opens like any other note, and you can edit it like one. What makes it special is the banner at the top, and the **Derived from** panel below the body:

- **Regenerate** (banner) — rebuild the page from its current sources with your configured model. What came from sources that cannot be read again (such as a chat in the app) leaves the page, and you are told how many
- **Check world** (banner) — locate the statement against external knowledge (see [World grounding](/ai-grounding))
- **Check sources** (banner) — check the page against its sources (see [World grounding](/ai-grounding#source-check-does-the-source-actually-say-it))
- **Strength of evidence** (banner) — how firmly the statement is grounded, from speculation to established
- **Derived from** (panel under **References**) — the page's provenance: source **Notes**, **Source claims** (for insights), and **Related insights**

The body ends with a **References** section linking back to sources.

Each sentence's source is shown as a number such as **[1]**. The numbers follow the order of **References**, and each References line starts with the same number. Hover over a number to see the source's title; click it to open the source. The page still stores each citation as an `@` link with the title, so exports and copies show titles. A citation to a source that is not in References stays an `@` link with the title. Claims made with an earlier version can hold citations as plain text; when the text matches a title in References, it shows as a number the next time you open the page. If the AI reworded the title, it stays as text. When the passage the AI copied for a citation isn't in the source, the number has a `*` (such as **[1\*]**), and one note under References explains it.

### Which sources a sentence rests on {#sources-behind-sentences}

<Badge type="tip" text="Added in v0.133.0 (2026-11-14)" /> On a Topic, a Q&A page or a Summary, **References** lists every source the page was built from. The ones the current text cites come first; a source that no sentence cites any more (for example, you re-imported it and it no longer says what the page quoted) stays in the list — it was read — but moves to the end with the note *read, but not cited in the current text*. When a new source disagrees with a sentence from another source, the old sentence is not dropped: both stay with their own sources, and the disagreement is listed under *Disagreements & open questions*. If the AI drops another source's sentences anyway, Graphium notices from the citations and asks it once more to keep them.

<Badge type="tip" text="Added in v0.133.0 (2026-11-14)" /> When a Topic or a Q&A page is revised from a source, the AI also copies, inside each citation, the passage of that source the sentence restates, word for word. Before the page is saved, Graphium checks each passage against the whole text of the source — no AI is involved in that check, so it gives the same result every time. You don't see the passages in the text, but press the `@source` after a sentence and a PDF opens at that passage, highlighted. The source check also shows it as the quote when its AI gives none (and the sentence isn't judged *Not in source*).

<Badge type="tip" text="Added in v0.135.0 (2026-11-14)" /> A passage that can't be found in the source is not quietly dropped. Usually the AI changed a word as it copied, or you edited the note after the page was written and it no longer says that. On a page shown with numbers, the citation gets a `*` (such as **[1\*]**) and one note under References explains it; elsewhere the sentence shows *(the passage the AI copied isn't in the source)* after its `@source`. The source check details show the passage the AI wrote, so you can see what changed. Such a passage is never used to open the PDF or as a quote. If a later read finds it in the source again, the note goes away.

<Badge type="tip" text="Added in v0.135.0 (2026-11-14)" /> Under *Disagreements & open questions*, each source is followed by its date: a note's [source date](/notes-and-editor#source-date) (its creation date when it has none), or a paper's year when Graphium knows it. Two figures side by side then show which came later — though that alone doesn't say which one is right.

<Badge type="tip" text="Added in v0.137.3 (2026-11-16)" /> A page isn't rewritten the moment you edit one of its notes; that happens when the note is read again. In between, Graphium still checks when you open the page. For each note that changed after the page was written, it looks for the passages the page copied from it. If one is gone, a line at the top of the page says so; open it to see the note, the sentence and the passage, and press **Rewrite pages from this note** to bring the change in (this uses the AI). Edits that leave the copied passages in place, like a fixed typo or a new paragraph, don't trigger it.

<Badge type="tip" text="Added in v0.137.4 (2026-11-17)" /> A passage can also stay while the sentence right before or after it changes what it means, for example when "but the hygrometer hadn't been calibrated" is added after a figure. For that, a topic keeps the sentence before and after each passage when it is written, and a separate, softer line says when the sentence now next to the passage is different, showing the sentence as it was and as it is now. Fixing a typo of up to two characters doesn't count, but a changed number always does. Text added to the end of a note, after a passage that used to end it, counts only when the added sentence shares a number or a term with the passage ("Re-measured: the yield came to 58%" after "The yield was 65%"), since that is usually a correction of it. The line then shows the added sentence. An unrelated new entry doesn't count, and neither does a date, a time or a single digit that happens to match. Changes further away in the note aren't caught, and pages written before v0.137.4 start keeping these sentences the next time their note is read. The check uses no AI and only looks at notes: PDFs and Word files don't change once added, and web pages aren't fetched again. How well models copy passages, and what it costs, is in [Keeping the source passage behind each topic sentence](/evaluations/sentence-passages). Keep in mind that **Regenerate** rewrites the body from the sources — so make lasting corrections in the source notes where you can, and treat hand-edits to knowledge pages as provisional.

![A knowledge page with the banner showing Check world, Check sources and Regenerate, and the Derived from panel under References](/screenshots/knowledge-page-banner.png)

<Badge type="tip" text="Added in v0.89.14 (2026-10-20)" /> On a Topic, a Q&A page or a Summary, the banner also lists **Pages citing the same sources**: the other Topics, Q&A pages and Summaries that cite at least one of the same documents, most shared first (up to eight, then a "+N more" count). This is worked out from the citations alone — no AI call, nothing to tune — so it is always there and always consistent with the References section; press a chip to open that page. Pages that cite no sources (topics from before the source-reading format, legacy per-note summaries) are not linked this way.

### Links between topics <Badge type="tip" text="Added in v0.129.2 (2026-11-10)" />

When a Topic's body mentions another Topic's title, the page links to that Topic. The link shows in the list's **Outgoing** / **Referenced by** columns and as a reference line in the global graph. Titles shorter than 3 characters are not linked, and neither are pages that share the same short name and differ only in the parentheses (for example two pages called "BP (...)"), since there is no telling which one is meant. It is decided by matching text only — no AI call. Existing pages can be linked again with **Tidy up for me**.

## Topic types <Badge type="tip" text="Added in v0.89.15 (2026-10-20)" />

Every Topic carries a **type**: **Concept** (a phenomenon, principle, property), **Material** (a substance, compound, sample family), **Method / instrument** (a technique, apparatus, software), **Person / organization**, or **Place**. It is a tag, not a different kind of page — a Topic about "VASP" and a Topic about "lattice thermal conductivity" are written the same way; the type just says what the page is about, so you can filter. The AI assigns it when it routes a document into a new Topic, and fills it in for an untyped Topic it happens to update; Topics made before types existed show as **Untyped** until you run **Assign topic types** in the Upkeep view under [Fill in what is missing](#fill-in-what-is-missing) (title and one-line definition only, 50 topics per AI call, count shown first) or pick a type yourself from the small selector on the page banner. Where it shows up: the headings of the Topics list and its **Type** filter (including an *Untyped* entry), and the **Topics: …** toggles in the global graph's **Display** menu. Nothing else reads it — not routing, not revision, not source check.

## Merging topics <Badge type="tip" text="Added in v0.75.0 (2026-09-16)" />

Topics can drift apart over wording, particles, or an overly narrow per-case title even when they're the same concept. There are three ways to merge them yourself. To have the AI judge the whole corpus at once, use **Tidy up for me** in the Upkeep tab: its first step reads the title of every existing Topic and merges the ones it judges to be the same concept.

- **Topics list** — select 2 or more Topics and press **Merge**; pick which one to keep.
- **A topic's own banner** — shows a **Similar topics** chip when a candidate is found nearby (same normalized title, or embedding similarity when an embedding model is set); press **Merge** to absorb it into the page you're viewing.
- **Upkeep tab** — a **Redundant** issue for two Topics gets a one-click **Merge** button alongside the usual Regenerate/Archive/Open actions. <Badge type="tip" text="Added in v0.94.2 (2026-10-21)" /> To merge many at once, select the issues and press **Merge N as recommended**: each selected pair is merged one at a time exactly as its own **Merge** button would (the count only includes issues that carry a keep/absorb recommendation), a pair that involves a page already absorbed earlier in the same run is skipped, and each merge can still be undone on its own from the **Upkeep history** tab.

None of these three calls a model — you've already made the decision by picking the topics. The first step of **Tidy up for me** and the AI-analysis check in the Upkeep tab use your **Base model** (Settings → AI) to judge whether topics are the same concept. What happens to the absorbed topic's text when it's kept: if both pages are already in the newer source-reading format, their bodies are combined in one AI call that keeps every existing citation as-is (if that call fails, nothing is merged or moved to the Trash: both topics stay as they were and a notice says the merge didn't go through); if one of them still predates that format, Graphium instead rebuilds the kept page from scratch from every source both pages ever cited (see **Rebuilding a topic from its sources** below); if that rebuild fails and the group mixes both formats, an absorbed topic already in the newer format is left untouched (its text hasn't reached the kept page either) while an older-format one is still absorbed as usual, since its knowledge was already carried over.

## Rebuilding a topic from its sources <Badge type="tip" text="Added in v0.78.0 (2026-09-17)" />

Beyond the ordinary one-source-at-a-time revision that happens on ingest, a Topic can also be rebuilt from scratch — reading every source it cites again, one at a time. This can mean several AI calls for one page, so Graphium never does it on its own: you always start it, and you always see a minimum AI-call count before it runs — a source long enough to be read in windows (see above) takes more than one call, so the real count can run higher than the number shown.

- **A topic page's own Regenerate button** — rebuilds that one page; the confirmation dialog names the minimum call count first.
- **Upkeep → Check → "N topics in the older format"** — appears only while you still have topics made before the source-reading format existed. One button rebuilds all of them at once, after a single confirmation, and reports how many were rebuilt, how many sources it had to skip (unreadable — trashed or never indexed), and how many failed.
- **Upkeep → Check → a "Missing source" issue's "Rebuild from sources" button** — rebuilds just that one topic from the sources it can still reach.

If *every* source a topic cites goes missing (moved to Trash, or never indexed), Graphium archives the page on its own — no AI call, fully reversible from the Archive. If only *some* of its sources are missing, the page is left alone and shown as a **Missing source** issue in Upkeep instead, so you can decide whether to rebuild it from what's left.

## Log and Upkeep

Two buttons in the sidebar's **Knowledge** tab open upkeep views:

- **Log** — an activity log of every knowledge operation (ingest, merge, cross-update, regenerate, delete, archive, restore a version, undo), grouped by day, each entry linking to the affected page. The Log is read-only; you [undo](#undo-maintenance) operations from the **Upkeep** view.
- **Upkeep** — <Badge type="tip" text="Improved in v0.118.0 (2026-11-05)" /> the **Knowledge upkeep** view, split into two tabs, **Upkeep** and **Upkeep history**. The **Upkeep** tab opens with **Tidy up for me** (see below), then a folded **item(s) worth a look** list and **Worth investigating**; under **Check and choose yourself** is what used to be called the Health Check: choose **Quick (local only)**, which finds orphaned and duplicate-topic entries, topics with a partially missing source (**Missing source**, local-only, topics in the source-reading format only) — plus any Insight pairs already flagged as **Contradiction** during discovery (see below) — without any LLM call, or **Full (AI analysis)**, which additionally has the AI look for **Gap**, **Stale**, **Redundant**, and any other Contradictions it can spot across the whole corpus, plus a list of [questions worth investigating](#worth-investigating) beyond fixing anything. There's no threshold behind these — Stale means the AI found a specific newer page or note that supersedes it (not "hasn't changed in a while"), and Redundant means two pages assert the same specific claim. A Contradiction issue offers **Open** on both affected pages so you can compare them yourself — Graphium never decides which one is right. If the AI analysis itself fails (for example, too many pages to fit the model's context), a notice above the issue list says AI analysis failed and the results below are Quick (mechanical) only — the raw error text is available in a details toggle, so you can tell at a glance whether you're looking at Quick-only or a completed Full check. Checking against sources by hand (**Check against sources yourself**, another folded section of the same tab) is covered separately in [World grounding](/ai-grounding#source-check-does-the-source-actually-say-it). The **Upkeep history** tab lists the operations you started yourself (merges, regenerate, archive and so on, including ones you asked an outside AI to do), newest first, and you can [undo](#undo-maintenance) them from there — fix, see the result, and undo, all in one view.

![The Upkeep tab of Knowledge upkeep, under the Upkeep / Upkeep history tabs: Tidy up for me at the top, and below it Check and choose yourself opened after a Quick (local only) check, showing '3 issue(s) found' with an Orphan, a Redundant and a Missing source issue row.](/screenshots/upkeep-check.png)

A Redundant issue between two Insights also gets a one-click **Merge** button, just like the one for Topics: their source Claims, related Insights, and Contradiction links are combined, the absorbed Insight is archived (reversible, never deleted), and the kept page's body is rewritten through the same re-lift Regenerate uses. Insights are never merged automatically during ingest — the Merge button is the only way, so a model's judgment never quietly shrinks your Insight collection.

### Worth investigating <Badge type="tip" text="Added in v0.81.3 (2026-09-24)" />

Alongside issues to fix (Contradiction, Stale, Orphan, Redundant, Gap, Missing source), a Full check also proposes **questions worth going and finding out** — things the corpus doesn't yet answer. These show up below the issue list as **Worth investigating (N)**, collapsed by default (the section doesn't appear at all when there are none). Each row names why it's worth investigating (what it would change on which page) and links to the pages involved; a question that needs outside material also gets a hint of what to look for.

Questions are a different kind of thing from issues — they're not counted in the issue total or the "needs review" count. There's no cap on how many can appear; instead, the bar is qualitative — a question only makes the list if answering it would actually revise an existing page's claim or require a new page, so general background questions and things already written on a page don't qualify. No extra AI call is spent on this — it rides along in the Full check's existing call (one per part when a large knowledge base is split) and comes back together with the issues. **Quick checks never show this section.**

A Full check's **Gap** is checked against the titles of the existing topics before it is shown. The measurement is in [Checking a "gap" against existing topics before showing it](/evaluations/lint-gap-coverage).

Pressing **Ask in chat** on a row opens a new conversation on the [chat without a note open](/ai-chat-and-ask#chat-without-a-note-open) screen with the question already sent — internal scope for questions your notes/knowledge might already answer, external scope for ones that need outside material. Once you have an answer, **Keep as knowledge** turns that conversation into a Q&A page, which then feeds the next check. A Full check also reads the last week of the activity Log (ingests, Q&A pages created, and so on) and prioritizes questions tied to that recent work.

**Tidy up for me.** <Badge type="tip" text="Added in v0.117.0 (2026-11-04)" /> <Badge type="tip" text="Improved in v0.118.0 (2026-11-05)" /> Press **Tidy up for me** at the top of the Upkeep tab and the AI goes through a Full (AI analysis) check, fixes what it found, checks the Topics, Answers, Summaries and Claims against their sources, and fixes what that check found, one after another. You aren't asked about each item — pressing the button is the go-ahead. What it does: merging Topics with similar titles (it shows the AI the list of Topic titles once, and merges the ones it judges to be the same Topic — each merge is its own entry in the history and can be undone), merging a Redundant pair the way it recommends (Topic with Topic, Insight with Insight), rebuilding legacy-format Topics and Topics with a missing source from their sources, writing the newer page's view into a Stale page with its source (a *reconcile*; it doesn't rebuild the page from its sources), and archiving an Orphan (an Insight with no source or reference, a Topic or Answer with no source) — archiving can be undone. For a Contradiction it doesn't pick a side: it writes each page's view into the other page with its sources (a *reconcile*), and a pair written this way isn't flagged or counted as unresolved at the next check. When the source check finds a sentence that one source backs and another contradicts, it rewrites the page so both sides appear with their sources — under *Disagreements & open questions* for Topics, Answers and Summaries, inside the body for Insights and Claims — and checks it again. A Claim no source backs is archived. A Topic or Answer with sentences no source backs has just those sentences fixed, in one AI call, without rebuilding the page from its sources: a sentence a source contradicts is rewritten to what that source says, a sentence found in no source is removed — then the page is checked again. A Summary no source backs is rebuilt from its source (one call). Gaps and questions aren't something to fix, so they appear under **Worth investigating** instead. Afterwards you only see how many items were tidied up; **What was done** lists them, and the whole pass is recorded as one **Tidy up for me** entry in the Upkeep history tab, where you can [undo](#undo-maintenance) any of them. Things it leaves alone are folded under **item(s) worth a look** — anything you marked **Confirm**, duplicates with no merge recommendation, and pages that still don't match their sources after a rebuild or a reconcile; it's fine to leave them. While the check runs on a Knowledge too large for one call, the panel shows which part it is on (for example 2 / 4) and the time elapsed, so you can tell it is still moving. You can stop it at any stage with **Stop**, and nothing after the point where it stopped is done; the stop button on the toast does the same. If you stop in the middle of a rebuild, the partly rebuilt body is not saved. The AI is called for the check, the source check and each fix, and only when you press the button.

The checks that run on their own (after ingest, and on startup if it's been over 24h) are **Quick (local only)** by default — no LLM call. Turning on [Settings](/settings) → AI's **Use AI analysis in automatic checks** makes those same automatic checks run **Full (AI analysis)** too (off by default, and it stays off until you turn it on, even if you were already using Graphium before this setting existed). Turning it on doesn't change who fixes, merges, or links anything it finds — that's still always you. You can also press **Run Check → Full** yourself from the Upkeep screen at any time, regardless of this setting. Whether or not it's on, within the automatic Quick check Graphium **automatically archives pages that are mechanically empty** — a Topic left with no member Claims (its members were all deleted or merged elsewhere), or a Claim whose source notes are all gone (trashed or missing). Q&A pages are never archived this way. No AI is involved and nothing is silently thrown away: it's the same reversible **Archive** action available from the individual Regenerate/Archive/Open buttons — the page stays fully restorable, and each run reports how many pages it archived, both as a toast and in the Log. Anything else the automatic check finds — whether Quick or Full — orphaned pages, duplicate-topic suspects, gaps, stale items, redundancy — is only ever surfaced for you to review in the Upkeep screen (with a count in the sidebar, except for gaps); nothing is auto-merged, auto-linked, or auto-archived (to have the AI fix them, press **Tidy up for me**). Instead, the Upkeep tab lets you check off any number of issues and archive them together with one button, so you stay the one deciding what counts as outdated or duplicate. <Badge type="tip" text="Added in v0.94.2 (2026-10-21)" /> Drag down the rows, or shift-click, to select a range.

When an automatic check finds pages that disagree, the toast tells you how many in one line. It isn't an error. Press **View in Upkeep** to open the Upkeep screen with the disagreement already expanded. Pairs where **Tidy up for me** has written both views are not reported again.

Other issues don't get a toast, so the **Upkeep** button in the sidebar shows a small count when an automatic check finds something new. Opening it from the count shows what that check found (after restarting the app, run the check again to see it). Opening Upkeep clears the count.

The count covers only items you haven't seen yet. Once you've seen an item, it is no longer counted, even if you leave it as it is. The same goes for whatever remains after **Tidy up for me** or a check you ran yourself. The count comes back only when a check finds an item that wasn't there before. Gaps are not something to fix (they go to **Worth investigating**), so they are never counted.

### Group pages by thing <Badge type="tip" text="Added in v0.129.3 (2026-11-10)" />

At the bottom of the Upkeep tab, after **Check against sources yourself**, a folded section **Group pages by thing (N)** appears when pages about the same thing have been split up by property — for example "Rye sourdough starter fermentation time" and "Rye sourdough starter acidity" as separate topics. It is not shown when there is nothing to group.

- **What shows up.** Only titles in the Japanese form "X の Y" are looked at (X is at least 3 characters; English titles like "X of Y" are not). A group needs two or more pages with the same X, or one such page plus a page titled just X. Spaces, hyphens and a trailing parenthetical are ignored when matching X. The grouping is mechanical — no AI is used to find the groups.
- **Nothing changes until you press a button.** **Group** on a row, or select rows and press **Group N selected**, asks you to confirm with the number of groups and pages first. The pages are merged into one, and each page becomes a section of it. No AI is used: the text is joined as it is (the headings inside each page move down one level, and source marks are unchanged).
- **Which page stays.** The page titled just X if there is one; otherwise the page with the most sources, renamed to X (the row says so with a small **Title changes** tag). When a page is renamed this way its topic type is cleared, and a later pass sets it again.
- **Order of sections.** The kept page's text comes first; each absorbed page then becomes a "## Y" section (Y is what follows "X の" in its title), in title order.
- **It can be undone.** Each merge is recorded in the **Upkeep history** tab as **Group by thing**, and you can undo it from there.

The reason it joins text instead of using AI is in [Merging pages by thing: join, don't summarize](/evaluations/merging-pages-by-thing).

Only pages made from sources (the newer topic format) are grouped. **Tidy up for me** does not touch these groups, and they do not count toward the number shown on **Upkeep** in the sidebar.

### Run one at a time, and keep going after you leave {#fill-in-what-is-missing}

When **Tidy up for me** is available, the **Upkeep** tab goes in this order: **Tidy up for me** → the items it left unresolved → the small heading **Run one at a time** → **Fill in what is missing ({count})** → **Check and choose yourself** → checking against sources by hand → **Group pages by thing** → **Rebuild everything** (folded, at the very bottom). The heading **Run one at a time** is a reminder that **Tidy up for me** does not run what is below it: it does not fill in what is missing and does not rebuild.

**Fill in what is missing ({count})** appears only while there is something to do. Each row asks you to confirm the number of AI calls before it runs:

- **Build Topics from Sources** — sources that have Claims but no Topics yet, and long sources that a model on your own server had only partly read. The same Topic step as in ingestion runs for each source; Claims are not made again. Sources with nothing to make a Topic of are remembered and skipped.
- **Link Claims to Topics** — Claims with no Topic whose source has Topics. For each source, the AI picks 0–3 Topics that a Claim is mainly about. Claims that already have Topics are left alone, and page bodies are not changed.
- **Assign topic types** — Topics with no [type](#topic-types). The titles and one-line definitions go to the AI, 50 per call, and a type is written back without touching the page body.
- **Discover Insights from Claims** — scans your Claims cluster by cluster (see [Discovering insights from claims](#discovering-insights-from-claims)).

These bulk jobs keep going when you leave the Upkeep screen. While one runs, the import toast at the bottom right shows its progress on one line, and when it ends the line turns into the result. **Stop** on the toast stops it too. One source can produce a dozen Topics and take several minutes, so for **Build Topics from Sources** the line also shows which source it is on and how many of that source's Topics are written (for example, *writing Topics for source 4, "…" (5/12)*). **Build Topics from Sources** and **Link Claims to Topics** remember how far they got, so the next run continues from what is not done yet.

## Upkeep operations can be undone <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> {#undo-maintenance}

When you start an upkeep operation yourself, Graphium keeps a copy of each page it is about to rewrite, so the whole operation can be taken back in one step. This covers:

- merging Topics (**Merge topics**) or Insights (**Merge insights**), one operation per page that is kept
- **Organize topics** (past runs only; it no longer starts new ones — **Tidy up for me** does the same job)
- **Tidy up for me** (each fix inside it is its own operation)
- **Regenerate** and **Rebuild from sources**, one operation per page
- **Archive** from Upkeep, one page or many at once
- **Restore this version** on a knowledge page
- undoing itself

**Where to undo it.** There are three places (the **Log** is where you read what happened; you can't undo from it):

- **Right after the operation.** The notice that appears has an **Undo** button. It disappears after a few seconds. The notice that reports an undo has its own **Undo** button too.
- **The Upkeep view's Upkeep history tab.** The **Upkeep history** tab of the **Upkeep** view lists recent operations, newest first, each with **Undo**. Use **Load more** for older ones.
- **The page's history panel.** On a knowledge page, the **Upkeep operations** section lists the operations that involved that page.

![The Upkeep history tab of Knowledge upkeep listing, newest first: a merge of topics, a regeneration and a claims creation (both tagged MCP (claude-desktop)), a row recording that an operation was undone, and an archive marked Undone. The merge, regeneration, claims creation and undo rows each have an Undo button.](/screenshots/upkeep-operations.png)

Operations started from an outside AI (Claude Desktop and the like, through [MCP](/mcp-server)) appear in the same **Upkeep history** list, with the route shown as **MCP (client name)**, and you can undo them here. Undos done through MCP appear there too. They do not appear in the **Log**, which is a record kept inside Graphium.

Before anything changes, you are asked to confirm. If you edited the affected pages after the operation, the confirmation tells you how many edits would come back with it; if source check results were added since, it says those go back too. A page that has been deleted for good is named there as one that can't be restored. After the undo, the notice says how many pages couldn't be restored.

- **Undo can be undone.** Undoing is recorded as an operation of its own, and undoing that returns things to how they were after the original operation.
- **Newer operations come first.** If a newer operation that hasn't been undone involves the same page, the older one can't be undone yet. The message says **Undo this first** and names that operation.
- **Copies are kept for one year.** The one year is how long Graphium keeps the copies used for undoing. After that the copy is removed, the operation disappears from the list, and it can no longer be undone.
- **A page that has been deleted for good can't be brought back.** The rest of the operation is still undone.

Merges, regenerate, archive, version restores and undos are also written to the **Log** (read-only), so you can see later what happened. A past Organize topics run appears in the Log as the merges it made.

**What can't be undone this way:**

- revisions made by ingesting a source (the page's history shows them)
- the automatic archive of mechanically empty pages (restore it from the Archive)
- the results of source check and world grounding
- Insight discovery, including adding support to an existing Insight
- sending a single page to the Trash from a list or banner (restore it from the Trash screen)

Nothing here runs by itself: every one of these operations starts at your instruction (from Graphium's screen or from an outside AI), and undoing one is your choice too.

## Discovering insights from claims

An insight takes the relationship inside a claim, classifies it into a fixed set of shapes (steadily increasing or decreasing, a sweet spot in the middle, a threshold, a trade-off, composition deciding the outcome, an enabling condition, a reinforcing or balancing loop), replaces field-specific terms with general ones, and states it as a principle that still holds in other fields. One claim is enough; claims that share a shape are folded into one insight. An example from another field is attached only when a separate check — the same model, asked again without seeing how the insight was written — confirms the shape really matches rather than just looking similar. Discovery happens incrementally during ingestion, and you can run it across your whole corpus from the **Upkeep** view → **Fill in what is missing ({count})** → **Discover Insights** (see [Fill in what is missing](#fill-in-what-is-missing)). Existing insights are sent to the model as a shortlist first (embedding similarity), then the AI judges each shortlisted pair: a genuine duplicate reinforces the existing insight instead of creating a new one, but a pair that actually disagrees (opposite direction, conflicting condition) is kept as two separate insights and flagged as a Contradiction in the Upkeep tab — Graphium never silently merges conflicting findings into one page. Separately, when a claim from another source states the same rule as an existing insight, Graphium does not add a new insight; the claim is added to that insight's sources instead. The AI points out which insights a claim supports, and a separate check confirms it before anything is added. If the check cannot confirm it, nothing is added, and the insight's text is never rewritten. The measurements behind this are in [Do claims from other sources reach the insights that already exist?](/evaluations/insight-reinforcement).

**Every scan reports how much it looked at** <Badge type="tip" text="Added in v0.45.0 (2026-08-25)" />. Claims are scanned cluster by cluster, and the result reports the coverage it measured — **checked n/m** after an ingest, **Claims checked: n/m** in the corpus-wide run — meaning how many of your claims were in view at least once. So "no new insights" is never ambiguous: you can see whether the scan looked at everything and found nothing new, or simply hasn't reached the rest of your corpus yet. The corpus-wide run continues until every claim has been in view, and tells you up front how many LLM calls that takes; ingest-time scanning is capped by **Scans per ingest** in [Settings](/settings) → AI, so you decide what each ingest costs. If Insights are rare, the [FAQ](/faq) walks through how to tell whether it's your material or your model.

## Bulk regeneration and re-embedding

Two corpus-wide jobs sit outside the Upkeep checks:

| Tool | Where | When to use it |
|---|---|---|
| **Bulk regenerate Knowledge** | **Upkeep** view → the folded **Rebuild everything** at the bottom | After changing models — rebuild pages by kind (**Target kinds**), with an optional **Model override (optional)**, progress display, cancel, and **Retry failed only**. When **Tidy up for me** is not available, the row that rebuilds old-format Topics from their sources also appears inside it (otherwise **Tidy up for me** rebuilds them) |
| **Re-embed {count} Knowledge page(s)** | [Settings](/settings) → **AI**, beside the **Embedding model** | When AI-chat citation search stops finding your knowledge, or the notice says the index was not built with the selected model — rebuilds the embeddings for every page |

Both show a confirmation with the count first; regeneration issues LLM calls and consumes tokens. **Bulk regenerate Knowledge** also keeps going when you leave the Upkeep screen, with its progress on the import toast.

## Saving chat findings as knowledge <Badge type="tip" text="Added in v0.16.8 (2026-07-02)" />

When an [AI chat](/ai-chat-and-ask) answer contains something worth keeping, press **Make Knowledge** under the answer. Instead of saving the whole reply, Graphium proposes discrete candidates in a picker titled **Knowledge candidates (select to save)** — each with a **Claims** or **Insights** badge, a title, and a preview. Check the ones you want (or **Select all**) and press **Save selected (2)**. Only what you pick enters your knowledge.

## Keeping a whole Q&A <Badge type="tip" text="Added in v0.79.0 (2026-09-18)" />

**Make Knowledge** breaks an answer apart into claims/insights. If instead the whole answer reads well as-is — a self-contained explanation you'd want to find again by the question you asked — press **Keep as knowledge** under the same message. Before saving, Graphium calls the AI once more to rewrite the exchange into a standalone article: it hands over the conversation so far, so a reply that only makes sense in context ("for the first one, how far should I push it? keep it short") comes back with the missing context filled in and the title rewritten to something that reads on its own, not the phrasing of your request. Any citation the answer already showed carries over, re-anchored to the rewritten sentences. A citation whose title matches more than one note, page or material, with nothing to say which, is not recorded as a source; it stays in the text as written. A confirmation with an **Open** link appears once it's saved.

If the rewrite fails — the AI isn't configured, or the call errors — saving still goes through: Graphium falls back to the answer's text as-is, titled with the question you asked, same as before. It also falls back if the rewrite drops every citation the original answer had — losing sources isn't worth reading better. It's not available in shared-note or material chat, but works from both the note editor's chat panel and the [sidebar chat without a note open](/ai-chat-and-ask#chat-without-a-note-open).

Once saved, a Q&A page is upkept the same way a Topic is: it's included in Upkeep's **Check** (empty page, missing source, and out-of-date checks), covered by source check, and can be rebuilt from its sources with **Regenerate** if a source changes. A new note only revises an existing Q&A page when it actually updates or contradicts the answer — otherwise the note becomes its own Topic instead of drifting the Q&A page off-topic. Because you chose to keep it, a Q&A page is never archived automatically, even when it has no sources.

## Knowledge in the global graph

Open **Global Graph** from the sidebar to see your whole workspace as three layers: **Sources** at the bottom, **Notes** in the middle, and **Claim · Insight** on top. Knowledge sits at the crystallized tip — you can watch clusters of notes funnel into a few claims and insights, and spot notes that haven't been distilled yet. A claim is joined to its topics, and an insight to the claims it was lifted from, by **derived** lines; topics about similar things gather into islands (by how close their embeddings are — turn off **Group islands by content** in the **Display** menu to group topics that share claims or sources instead). **Q&A** pages appear as well, drawn like topics, near the notes and sources they cite.

Tick **Pull by meaning** and claims with similar embeddings drift together within their island (preview). Only claims that have an embedding move, and nothing crosses an island. The numbers read "claims that took part · pairs linked".

Drag a node and it stays where you put it, even when the graph is rebuilt; the other nodes arrange themselves around it. **Reset arrangement** in the top-right corner of the graph releases the pinned nodes.

## Provenance of knowledge <Badge type="tip" text="Added in v0.17.3 (2026-07-13)" />

Knowledge is held to the same provenance standard as everything else in Graphium:

- Every page's **Derived from** panel and **References** section cite its sources; insights additionally record which claims they were lifted from.
- Growth events — ingest, merge, reinforcement, regeneration — are recorded as first-class activities in the page's history, so the [history panel](/labels-and-provenance) shows *which* sources fed each revision.
- Deleted pages go to the trash, and merged ones are archived rather than destroyed, so existing citations keep resolving.

You can also cite knowledge back into your notes: type `/` in the editor and pick **Claims** or **Insights** under the **Existing knowledge** group to insert references to existing pages (multi-select supported).
