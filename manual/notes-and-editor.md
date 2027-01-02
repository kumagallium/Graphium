# Notes & editor

This page covers everything about writing in Graphium: creating notes, finding them again, the block editor — block types, the slash menu, math, media, templates, tables with a note per row, note links — and how saving, history, and versions work. Step blocks and the provenance graph they feed have their own page: [Labels & provenance](/labels-and-provenance).

![A plain Graphium note: headings, lists, a quote, and a table](/screenshots/editor-plain.png)

## Creating a note

Click **+ Note** at the top of the sidebar ("Open a new note"). A blank note opens with the cursor in the title field ("Note title"). The note file is created on first save — start typing and autosave does the rest.

<Badge type="tip" text="Added in v0.91.0 (2026-10-20)" /> The small arrow at the right edge of the button (**Kind of new item**) opens a short menu: **Blank note** (the default — what the button itself does), **Voice note**, and **From a template…**. **Voice note** starts a note with a recording block at the top, so a meeting can be recorded and transcribed on your computer (desktop app only; see [Voice notes](/voice-notes)). **From a template…** opens the template picker and starts the new note from the one you choose — see [Templates](#templates).

![A new note: a title and plain lines — nothing else required](/screenshots/first-note.png)

::: info No ⌘⇧N shortcut
Graphium deliberately does not bind `⌘⇧N` (`Ctrl+Shift+N` on Windows/Linux) to "new note" — browsers reserve that combination for a new incognito window. The **+ Note** button is the entry point. See [Shortcuts](/shortcuts) for what is bound.
:::

### Title with AI <Badge type="tip" text="Added in v0.92.3 (2026-10-21)" /> {#title-with-ai}

The title field of a new note is empty and shows "New note" in grey; a note you leave untitled is saved under that name. Press **Enter** in the title to move to the body. If you would rather name it once it is written, open **⋯** at the top right, or **⋯** in the side peek, and choose **Title with AI**. Your AI model reads the note and replaces the current title. While it works, the item reads "Writing a title…".

- After the swap, "Title updated" appears at the bottom right. **Undo** there brings the previous title back (`⌘Z` in the title field does not).
- If you change the title yourself while the AI is still working, your title stays.
- In a [voice note](/voice-notes) with almost no text, the title comes from the **summary** of the recording. The summary goes to the model set under **AI model for voice records**, the same setting that made it. If there is no summary yet, you are asked to press **Summarize** first.
- If there is nothing to read, you see "Write something in the note first to get a title" and the title is left alone.
- The item appears only on ordinary notes, and only when an AI model is set up ([Settings](/settings) → **AI**). Knowledge and topic pages, skills, and archived or trashed notes do not have it.

#### Titling several notes at once <Badge type="tip" text="Added in v0.234.24 (2026-12-28)" /> {#title-several-notes}

Select notes in [the notes list](#the-notes-list), then choose **More** → **Title with AI…** in the bar at the top. The AI reads the notes one by one, and a suggested title appears under each current one.

![The Title with AI window: three voice notes with a suggested title under each, and a fourth without a suggestion because its recording has no summary yet](/screenshots/bulk-note-titles.png)

- Nothing changes until you press **Rename**. Edit a suggestion, or uncheck the notes you want to leave as they are.
- After renaming, **Undo** at the bottom right brings the previous titles back.
- Notes marked **Don't reference** under [How AI uses this](/ai-chat-and-ask#choosing-what-ai-may-reference) are not sent to the AI.
- A note whose title changed in the meantime keeps its new title.
- If errors continue, it stops there. You can still apply the titles you already have.

## The notes list

<Badge type="tip" text="Added in v0.126.0 (2026-11-09)" /> The left nav has the actions on top and four tabs below. At the top are **Home** and **Search** side by side (Search opens the same Composer as `⌘K`), then **+ Note** and **Bring in**; these do not scroll away. **Home** <Badge type="tip" text="Added in v0.138.0 (2026-11-17)" /> lists everything you kept — notes, AI pages, materials and memos — by day, in the order you kept it, with where each one came from and who kept it. Press a row to open it; a note or an AI page opens beside the list, so Home stays where it was, and you can switch to the full screen from there. <Badge type="tip" text="Added in v0.169.0 (2026-11-25)" /> A note you change on a later day also appears as an **Updated** row with a lighter title and the day it was created under it. <Badge type="tip" text="Added in v0.172.0 (2026-11-25)" /> It appears on each day you changed it — one row per day, however many times you saved that day. The note itself stays on the day you made it, and an Updated row stays on its day when you change the note again, so past days do not change. A day counts when you change the content; only renaming the note or moving it to another folder does not add a day. A note that has no saved history (one from a very early version) appears only on the day it was last changed. Updated rows are not counted in the number of records at the top (each day's count includes them), and **Find by words** lists the note once. AI pages are not listed again when they are updated, because the knowledge pipeline adds to them often. Notes and AI pages that other people put in a [shared folder](/storage-and-sync#shared-records-on-home) are listed only when the who switch is on **Shared authors** (**All** means everything in your own storage). The **Folder** button <Badge type="tip" text="Added in v0.143.0 (2026-11-18)" /> next to the who switch narrows the list, the calendar and the search to one folder; folders are listed with the one that moved most recently first. The panel on the right finds records by words; rows that do not match stay in place, dimmed. Under them, **Notes**, **Knowledge**, **Materials** and **Chat** switch only what the left nav lists — the screen on the right stays as it is. The **Chat** tab lists your [conversations that are not about a note](/ai-chat-and-ask#chat-without-a-note-open). The tab follows the screen you open, and Graphium remembers the one you chose. <Badge type="tip" text="Changed in v0.197.1 (2026-12-06)" /> The **Notes** tab lists, from the top: **All Notes** (press it to open the list of notes), **Memos** (the number is the count, and the **+** that appears when you hover the row is the same as `⌘⇧M`), a divider, **Steps** and **Templates**, and finally **Folders** with your folders, open at first; press its heading to close it. <Badge type="tip" text="Changed in v0.207.1 (2026-12-08)" /> Labels no longer have a section of their own here: they are tabs on the **Steps** screen, next to the flows (see [Step list](/labels-and-provenance#process-list)). Rows that open a screen come first, and headings that open and close come after them. The list that grows comes last, so the short ones are not pushed out of view. <Badge type="tip" text="Added in v0.193.0 (2026-12-05)" /> If you have set up a shared folder, a **Mine** / **Shared** switch appears above the tabs, and the app starts on **Mine** each time you reopen it. Choosing **Shared** opens the shared folder screen on the right and changes the tabs on the left to the shared ones; see [Browse and fork](/storage-and-sync#browse-and-fork).

![Home: the records of today listed newest first, each with where it came from and who kept it — an imported PDF, an AI page made into knowledge, a note from an AI conversation, a quote from a material, a web clip, a photo from the phone. Above the list are the All / Me / AI / Shared authors switch and the All folders button; on the right, a calendar of November 2026 with the days that have records shaded, and a Find by words box](/screenshots/home-records.png)

![Home with an Updated row among today's records: at 16:40, Updated, Me, Note, the title Sandwich loaf, trial 3 in a lighter weight, and Created Nov 10 under it. The rows around it are records made today, with bold titles](/screenshots/home-updated-rows.png)

![The Folder menu open on Home: All folders is checked, then Baking class, Sandwich loaf trials, Curry study and Recipe copies, each with the day of its newest record and its number of records, and Not in a folder at the end](/screenshots/home-folder-filter.png)

![The left nav shown five times: once per tab on the Mine side, and once on the Shared side. The top is the same throughout: Search with ⌘K, + Note, and Bring in with a phone icon and 3. Under it is the Mine / Shared switch, then the tabs. On Mine, Notes lists All Notes and Memos, then a thin line, Steps and Templates, then the Folders heading with its folders. Knowledge lists Topics, Q&A, Claims and Insights (both with a Prototype badge) and Summaries, then Log and Upkeep. Materials lists Images, Documents, Data, Videos, Audio, URLs, Calculation formulas, Python code, Custom blocks and AI conversations. Chat lists + New chat, then conversations grouped by Today, Yesterday, Previous 7 days and Older. On Shared, the same four tabs stay (Notes, Knowledge, Materials and Chat), and Notes lists Notes (selected) and Proposals, then a thin line, Steps and Templates with counts, then a Shared folder section with All shared folders, Whole lab and Bread team, each with its own folders indented under it. Global Graph stays at the bottom, with a row under it: Settings (gear, with a green dot when AI is connected), Trash & Archive and Ask how to (question mark), and a Feedback button (megaphone) at the right end.](/screenshots/sidebar-tabs.png)

<Badge type="tip" text="Added in v0.222.0 (2026-12-18)" /> You can change the sidebar's width by dragging its right edge (220–480px). Widen it to read long titles or deep folders. Double-click the right edge to go back to the default width. The width you choose is remembered. In a narrow window, the sidebar narrows on its own to leave room for the note and the right panel.

**All Notes** shows every note as a table with a search box ("Search...") and a live count ("12 / 40 notes"). The box matches titles, text read from images, and the note body itself <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" /> — a body-only match is marked with an **in body** badge, and hovering it shows the passage that matched. To get back to what you worked on lately, press **Search** (`⌘K`) and leave the box empty: the most recently updated notes and Knowledge are listed there as **Recent notes** and **Recent Knowledge**.

| Control | What it does |
|---|---|
| **Sort by modified** / **Sort by created** / **Sort by title** / **Sort by outgoing links** | Reorders the list. The default is by creation date. **Source date** joins the menu once a note has a [source date](#source-date). |
| **Filter by label** | Show only notes that contain a given provenance label. |
| **Filter by author** | Filter by who wrote the note — and which LLM assisted. |
| **Filter by folder** | Filter by [folder](#folders). |
| **Clear filter** | Back to everything. |

<Badge type="tip" text="Added in v0.83.6 (2026-09-29)" /> Clicking a row opens that note in the side peek and marks the row with a green bar on its left edge. Press `↓` / `↑` to switch to the next or previous note, so you can read down the list one note at a time; `Enter` opens the note full screen. With the keyboard, `Tab` into the list puts a focus frame on a row: `↑` / `↓` move between rows, `Enter` opens it, `Space` selects it, and `Esc` closes the side peek and returns to the row. When you open a note while the list search box has words in it, it scrolls to them. Switching with the keys doesn't add to the browser history, so going back returns you to where you were before you clicked. See also [Keyboard shortcuts](/shortcuts#notes-list).

<Badge type="tip" text="Added in v0.101.5 (2026-10-28)" /> The side peek has its own `⋯` menu at the right end of its header, with the items that work the same as in the full view.

- Every note and [Knowledge](/knowledge-layer) page: **Markdown (.md)** and **Word (.docx)**.
- A note that is not in Knowledge yet: **Add to Knowledge**.
- A regular note that is not archived or in the trash:
  - **Save version**, **Save as template** and **Treat as a plan**.
  - **[Title with AI](#title-with-ai)**, when an AI model is set up.
  - **Duplicate as new note**. The copy opens in the side peek.
  - **Archive** and **Move to trash**. The peek saves and closes first, then archives or trashes the note.

PDF and provenance exports, sharing and page width are in the full view only.

To copy the link, press the link icon to the left of `⋯`, as in the full view.

![The ⋯ menu in a note's side peek: Save version, Title with AI, Duplicate as new note, Save as template, Markdown (.md), Word (.docx), Treat as a plan, Add to Knowledge, Archive, and Move to trash, with the link icon to the left of ⋯](/screenshots/side-peek-menu.png)

### Open in a separate window <Badge type="tip" text="Added in v0.130.0 (2026-11-13)" /> {#open-in-a-separate-window}

With two displays, press **Open in a separate window** in the side peek's header to put that note in its own window. Leave it on the other display and write there, or keep it open to read while you write in the main window.

![A note in its own window. The header shows the note title, Saved and a ⋯ menu. The right edge has three icons: Graph, Steps and Memos. The note fills the left side; the Steps panel beside it shows the steps from Autolyse to Bake as a graph, with Tidy up, Parameters and Add step above it.](/screenshots/separate-window.png)

- You can edit the note in the separate window. It saves on its own, like the side peek.
- A note is editable in one place at a time. While the main window has the same note open (in the editor or a side peek), the separate window shows it as **View only — open in the main window**, and picks up each save from the main window while keeping your reading position. When the main window moves to another note, the separate window becomes editable again.
- **Open in the main window** moves the note to the main window. Edits you just made in the separate window are saved first.
- Clicking a link to another note inside the separate window opens that note in the same window.
- There is one separate window. Pressing **Open in a separate window** on another note replaces what it shows.
- The icons on the right edge of the separate window open a panel beside the note, the same way as the main window's right panel: **Graph**, **Steps** and **Memos**, one at a time. Press the open one again to close it. <Badge type="tip" text="Graph and Memos added in v0.132.0 (2026-11-14)" />
  - **Steps** is the same panel as in the main window's right panel. Adding, renaming, or connecting steps there writes to the note. Memos on connections are shown in the main window only.
  - **Graph** shows the notes and Knowledge pages around this note (**Neighbors**) and where it came from (**Lineage**). Click a note to open it in the same window. The **Genealogy** view, and opening materials or memos from the graph, are in the main window.
  - **Memos** lists the memos on this note. You can write a new one, rewrite one, or delete one there.
- The separate window holds one note: it has no sidebar and no chat, and the other right-panel tabs (history, comments, proposals) stay in the main window. Inserting images and other files from the slash menu, and recording audio, are done in the main window.
- The desktop app remembers the separate window's position and size. Closing the main window closes it too.
- Pressing the button saves and closes the side peek. The button appears at widths where windows can sit side by side (not at phone width).

Selecting rows lets you act in bulk: move notes to trash, archive them, add all of them to a folder, or [title them with AI](#title-several-notes) at once. To select several rows, drag down the list or click one row's checkbox and shift-click another — the range between them joins the selection. The drag can start anywhere on a row except the title text itself — grabbing the title text [carries the note to a folder](#folders) instead. Archived and trashed notes live in the **Trash & Archive** view — archiving shelves a note while links and citations to it keep resolving. <Badge type="tip" text="Added in v0.61.1 (2026-09-08)" />

Archiving a single note with the button at the right end of its row turns that row into **Archived · Undo** for about 6 seconds, then the row goes away. The archive is saved as soon as you press. With a mouse the row buttons appear when you hover; on touch devices they are always visible. The trash button next to it moves the note to the trash. On a phone-width screen there are no such buttons: check one note and archive it from the row above the list, and **Undo** appears at the bottom right for about 6 seconds.

![The notes list with link counts, labels, and folder columns](/screenshots/notes-list.png)

The **Labels** column shows one label and how many more there are, such as **+3**. Point at the number to read the other names, or press it to show every label.

When the window is narrow, the list leaves out some columns so the title keeps a readable width: **Author** first, then **Created**, **Source date**, **Folder**, **Labels**, and the book icon that counts knowledge items. When even that is not enough, the title column is narrowed a little further so the **Modified** column is never cut off. On a phone-width screen, the table gives way to two lines per note: the title, then the date you are sorting by and the folder. Choose the order from the menu at the top left; check a note and use the row that appears above the list to archive or delete it. **Created** and **Source date** order stay available in the sort menu at the top left even when those columns are hidden, and the date you are sorting by then shows in small type to the right of each title (for example **Source 2016**), so a narrow list next to an open note still shows the dates. A column you are filtering by stays visible.

### Source date <Badge type="tip" text="Added in v0.155.0 (2026-11-22)" /> {#source-date}

A note made today from a 2012 paper is still about something from 2012. The **source date** says when the source itself is from — a paper's publication date, a blog post's date, the date of a meeting — and is kept apart from the date the note was made, which never changes. That way a note you bring in later does not pretend to be older than it is, and you can still line up your notes by when things happened.

Under the note's title, next to the folder chips, one quiet line shows the dates: **Source date 2016 · Note created 2026-11-22**. A note without a source date shows only its creation date (**Created 2026-11-22**); a new blank note that has no creation date yet shows nothing. On a note made from a web page, a PDF or a document file, a faint **+ Source date** follows it.

- **Setting it.** Press **+ Source date** and type the date. On a note you started yourself, press the creation date (**Created 2026-11-22**) instead; the same box opens, and the creation date stays as it is. Write only what you know: `2012`, `2012-03` or `2012-03-15` (`2012/3/15` and `2012年3月15日` are read too). A year stays a year; it is not filled in as January 1. Below the box you see how it will be saved, for example "Will be set to 2012-03 (year and month)". Press **Set** or `Enter`.
- **Changing or removing it.** Press the date (**Source date 2012-03**) to change it, or **Remove** to take it off.

![Under the note title "Hydration level and crumb structure in sourdough": the folder chip Sources/Papers, + Folder, and the line Source date 2012-03 · Note created 2026-11-22. The date is open for editing: a box with 2012-03 typed in, the line "Will be set to 2012-03 (year and month)", and the Remove and Set buttons](/screenshots/source-date-line.png)
- **In the notes list.** Once any note has a source date, a **Source date** column appears and **Source date** joins the sort menu. Sorting by it puts notes without a source date by their creation date, so your own notes and the sources you brought in fall into one timeline. A year-only date sorts at the start of its year.

![The notes list sorted by Source date, newest first. The two loaf trials have no source date and sit at their creation dates in November 2026; below them come a blog post from 2026-11-01, a talk from 2019 and a paper from 2012-03, although all three notes were created on 2026-11-22](/screenshots/notes-list-source-date.png)
- **Notes made from a material.** A procedure note made from a material takes the material's [source date](/materials-and-citations#material-source-date).
- **Elsewhere.** Topics date each citation in their *Disagreements & open questions* section with the source date (see [Knowledge](/knowledge-layer)). **Home** stays a log of when you kept things, so it keeps using the creation date.
- **From an assistant.** An assistant connected through [MCP](/mcp-server#source-date-from-your-assistant) can pass the source date when it saves a note, and can add it to notes you already have while Graphium is closed.

## Editor basics

The editor is block-based: every paragraph, heading, or table is a block you can drag, style, and convert. Press `/` on an empty line to insert a block, or select text for the formatting toolbar. The standard building blocks are paragraphs, headings (three levels), bulleted, numbered, check and toggle lists, quotes, code blocks, and tables.

On a touch device such as an iPad, the formatting toolbar shown while the on-screen keyboard is up has buttons for headings 1–3, bulleted list and check list. Press one to turn the current line into that type, and press it again to make it plain text.

A full-width `＃` followed by a space (full-width or half-width) also makes a heading, so you do not have to switch from Japanese input; `＃＃` and `＃＃＃` make levels 2 and 3.

Click the empty space below the body to start writing at the end of the note. When the note ends with a table, a figure or another block, a paragraph is added below it.

### Readable line width <Badge type="tip" text="Added in v0.32.0 (2026-08-13)" /> {#readable-line-width}

On wide screens the note body is capped at a readable column width and centered, so long lines stay easy to follow. Narrow windows, side peeks, and mobile are unaffected — the cap only kicks in when the window is wider than the column.

When a note needs the whole window — wide tables, charts, or images — open the **⋯** menu in the top-right corner and choose **Full width**. A check mark shows the current state, and the choice is saved per note.

### Writing on A4 width <Badge type="tip" text="Added in v0.85.0 (2026-09-30)" /> {#a4-width}

When you are drafting something that will end up on paper — a report, a paper — open the **⋯** menu and choose **Write on A4 width**. The note body is fixed to 170 mm — an A4 sheet with 20 mm margins on both the left and the right — and shown as a sheet of paper on a desk, with a soft shadow. Line breaks in the body come out almost the same as in print or PDF (the screen and the printer measure text slightly differently, so a line may end a little earlier or later). A note written in A4 mode prints with the same 170 mm body, so the margins are 20 mm on both sides on screen and on paper. Other notes print with a 180 mm body (15 mm margins on A4). On paper narrower than A4 the body shrinks to fit. A newly inserted image is limited to the same height as in print (150 mm), but never taller than half the screen height; an image you have resized yourself can go up to 150 mm.

![The note's top-right ⋯ menu open, listing Save, Save version, Title with AI, Duplicate as new note, Save as template, Treat as a plan, Full width, Write on A4 width, a Share row, Add to Knowledge, Archive and Move to trash, with the Export row opened to show Print / PDF, Markdown (.md), Word (.docx) and Provenance (PROV-JSON-LD).](/screenshots/note-more-menu.png)

- <Badge type="tip" text="Added in v0.85.1 (2026-10-01)" /> To start every new blank note on A4 width, turn on **Start new notes on A4 width** in [Settings](/settings). It covers notes you start yourself: blank notes, notes from a template, imported notes, and notes made from a row of a plan table. It also covers notes an outside AI creates through MCP. A derived note follows its source note's width, and a note forked from a share follows the person who shared it.
- <Badge type="tip" text="Added in v0.85.1 (2026-10-01)" /> To switch the notes you already have, use the two buttons below that setting: **Also switch existing notes to A4** and **Switch all A4 notes back to standard**. Only the width is rewritten, so the modified date (and the order of the list) and the history recorded in the note do not change. Notes set to full width and notes in the trash are left as they are, and notes that are open switch on the spot. Opening a note in an older version of the app and saving it drops the A4 setting, which just returns that note to the standard width.
- **Full width** and **Write on A4 width** are alternatives: choosing one turns the other off. Choose the checked one again to go back to the normal layout. The choice is saved per note.
- <Badge type="tip" text="Added in v0.85.1 (2026-10-01)" /> The note still flows as one continuous page; you do not edit page by page. Instead a dashed line appears on the desk — the grey area to the left and right of the sheet — at the height where print will start a new page, with a small "Page 2", "Page 3" … beside it on the right. Nothing is drawn over the text or the sheet. On a narrow window where the desk is too thin for the label, the number moves into the sheet's right margin. Figures and charts are not split across pages, so a line can fall above one that would not fit, and a heading moves to the next page with the text that follows it (<Badge type="tip" text="Improved in v0.214.2 (2026-12-09)" /> in the macOS desktop app too). <Badge type="tip" text="Changed in v0.222.4 (2026-12-18)" /> Tables, small ones included, split between rows; a table is never moved to the next page whole. A row is not split but moves to the next page as a whole (only a row taller than a page splits inside). To split a table at a place you choose, or to start a new page before a table, insert a page break block. This is the same in the macOS desktop app. <Badge type="tip" text="Improved in v0.212.2 (2026-12-09)" /> In the macOS desktop app, a code block that fits on one page is moved to the next page whole, however large. The lines follow the same rules. <Badge type="tip" text="Improved in v0.87.6 (2026-10-08)" /> A long imported table that is folded to its first rows ("Show N more rows") prints as you see it: only the visible rows, with a short note under the table saying how many were left out, and the lines count it that way. To print every row, expand the table first. Inside a collapsed heading, where several pages can begin at the same spot, the lines are merged into one labelled with the range ("Pages 2–5"). Treat the lines as a guide: they are worked out the way the printer does it, but may be a few lines off from the real print. In print, the first page also carries the title and the note's date, which the lines already count. The date is the [source date](#source-date) when the note has one ("Source 2016"), and otherwise the day it was created ("Created 2026-12-16") — not the time you exported it. The Word export puts the same date under the title. The diagram or provenance graph that is added after the body when you print is not counted. Page numbers and headers or footers are not printed.
- <Badge type="tip" text="Added in v0.214.2 (2026-12-09)" /> To start a new page at a place you choose, insert a **Page Break** block (`/page break`). It shows as a dotted line in the note, prints nothing, and the next block starts a new page; the lines follow it. Word export breaks the page at the same place; Markdown export leaves it out. Older versions of the app (from v0.195.0) open a note that has a page break read-only; versions before that remove the page break if you edit and save the note there.
- When the note area is narrower than the sheet (for example with the right panel open on a small screen), the note goes back to the normal flowing layout and a small icon appears at the top right of the note; hover over it to see why. Zoom out or close the right panel to see the sheet again. The page is never shrunk to fit. For the same reason, a note showing the sheet does not open the right panel by itself when that would make the sheet disappear; you can still open it yourself at any time.
- Side peeks and mobile always use the normal layout.

![A note in A4 mode: the text sits on a white sheet with a soft shadow whose top edge is visible, beside a grey desk, and a dashed line across the desk with a small "Page 2" label on the right marks where print starts the second page.](/screenshots/note-a4-width.png)

![A page break on the A4 sheet: a dotted line (the page break block) under the Summary paragraphs, and just below it the line across the desk with "Page 2", showing that page 2 starts with the next heading, Appendix: bake log.](/screenshots/note-page-break.png)

### Collapsing headings <Badge type="tip" text="Added in v0.47.0 (2026-08-28)" /> {#collapsing-headings}

Every heading folds away what sits under it. Hover a heading and a small ▸ appears
to its left; click it to collapse. The arrow stays visible while a section is
collapsed, so you can tell at a glance that something is folded there — otherwise
it keeps out of the way and the heading reads as an ordinary heading.

![A section folded under "Bulk ferment" — the arrow stays visible while a section is collapsed](/screenshots/collapsing-headings.png)

A heading takes everything down to the next heading of the same or higher level.
Collapsing an `H2` hides its paragraphs and any `H3` sections beneath it, and stops
at the next `H2`. A heading with nothing under it has no arrow.

Folding is a view setting, not part of the note. Nothing is written to the note
file, so exports, Markdown, and the provenance graph always contain the full text.
The folded state is remembered on this device only. While the in-note search
(`⌘F` / `Ctrl+F`) has a term in it, folded sections are shown so that matches are
never hidden from you.

### Table of contents <Badge type="tip" text="Added in v0.232.5 (2026-12-24)" /> {#table-of-contents}

A note with three or more headings and [steps](/labels-and-provenance) in total shows
a column of thin lines at the top right of the text. Each line is a heading or a step: a longer line is a higher level (`H1` to `H3`),
and the darker line is the section you are reading.

Move the mouse onto the lines and the list of headings opens. Click a heading to
go there. If it sits inside a collapsed section, the section opens first. Move the
mouse away, or press `Esc`, and the list closes.

Steps are listed one level below the heading before them, with their number in a
small round mark. The number is the same as the step number in the note. A note
written only with steps, without headings, gets a table of contents too.

![The list of headings and steps opened from the lines at the top right of a note. The four steps sit under "Procedure" with their numbers in round marks, and step 2, "Bulk ferment", the one being read, is marked.](/screenshots/note-toc.png)

There is nothing to turn on. The lines appear by themselves when you use a mouse or
trackpad, the note has enough headings or steps and the text column is wide enough; they are
not shown on touch-only devices or in a note opened in the side panel. The list is
built from the note as it is now, and nothing is written to the note file.

### The turn-into menu <Badge type="tip" text="Added in v0.18.0 (2026-07-15)" />

Hover a text block and open the drag-handle (⠿) menu; **Turn into** converts the block in place:

**Text** · **Heading 1** · **Heading 2** · **Heading 3** · **Bulleted list** · **Numbered list** · **Check list** · **Toggle list** · **Quote** · **Code**

### The drag-handle (⠿) menu

<Badge type="tip" text="Added in v0.87.2 (2026-10-07)" /> Hover the **+** or the **⠿** to the left of a block and a tooltip says what it is: **Add a block** and **Block actions**. For your first few uses it also says how to use it — "Drag to move · Click for menu" — and after that it shows only the name. While you drag a block up or down, the green line where it would land carries a **Move here** label at its right end.

The full menu, top to bottom:

| Item | What it does |
|---|---|
| **Turn into** | Convert a text block to another type (see above). |
| **Duplicate** <Badge type="tip" text="Added in v0.35.0 (2026-08-13)" /> | Copy the block directly below it — see [Duplicating a block](#duplicating-a-block). |
| **Delete** | Remove the block. While the menu is open, the block it acts on is shaded, and pressing Backspace or Delete removes it too. |
| **Color** | Text and background color. |
| **Align** | **Align left** / **Align center** / **Align right** — works even for tables, audio, and file blocks. Not offered for steps, calculation, Python, math, or diagram blocks. |
| **Label** | Mark a table or media block as an Entity in the provenance graph — see [Labels & provenance](/labels-and-provenance). |
| **Name this table** | Give a table a name, shown above it where a caption belongs and used as its reference name in charts. Tables only. |
| **Read text from image** | On-device OCR for image blocks — see [Materials & citations](/materials-and-citations). How other OCR engines compare on handwriting: [Can a downloaded model read handwriting that the built-in OCR cannot?](/evaluations/ocr-engines). |
| **Add memo** | Attach a memo to this block; it shows up in the Memos panel. |
| **Derive new note** | Open a new note beside this one that records where it came from. On a step, this item is **Continue in a new note**. |
| **Ask AI** | Ask AI about this block (headings and steps pass their whole section). Hidden until AI is set up — see [AI setup](/ai-setup). |

![The drag-handle menu on a paragraph](/screenshots/drag-handle-menu.png)

### Memo on selected text <Badge type="tip" text="Added in v0.109.0 (2026-10-30)" />

Select some text and the formatting toolbar shows a sticky-note button, **Memo on selection**. It opens the memo dialog attached to the block where your selection starts; the chip above the text box shows the words you selected (the first 80 characters). The memo is listed in the note's **Memos** panel with the same **Linked block** chip as a memo added from the drag-handle menu — see [Block-anchored memos](/materials-and-citations#block-anchored-memos). The button appears only in the note you are editing, not in side peeks or shared notes.

### Marks on known terms <Badge type="tip" text="Added in v0.234.23 (2026-12-28)" /> {#term-marks}

A word in your note that matches the title of a Knowledge topic can get a thin dotted underline. The text color does not change. This is a prototype and is off by default. Turn on **Mark known terms in notes** in [Settings → Display & Language](/settings#display-language).

| Item | Behavior |
|---|---|
| How often | Only the first occurrence of each term in the note. |
| Hover | Rest the mouse on a mark for about half a second. A small window shows **Topic**, the title, the start of the description and **Open**. **Open** shows the topic in a side peek. |
| Click | Only places the cursor. |
| Not marked | Links, @ references and code. Knowledge pages, print and PDF. |
| Side peek | Notes opened in a side peek are marked too. |
| Touch | Tap a mark to show the small window. The cursor is placed there as well. |
| Different spellings | Full-width letters and digits, half-width katakana, and a different number of spaces still match. |

Matching is by text only. No AI is used, so unrelated spots may be marked. The marks are not saved, and your note content is not changed.

To stop marking a term, choose **Don't mark this term** in the small window. To bring the marks back, open **Details** under **Mark known terms in notes** in Settings. The terms you excluded are listed there: choose the × on a term to bring back just that one, or **Mark them all again** for all of them.

Some topics are never used: titles shorter than 3 characters, and titles shared by two or more topics. A trailing part in parentheses is ignored when matching. Archived and trashed topics are not used either.

![Marked terms in a note about bread, with the small window open on Bench rest: Topic, the title, a short description and Open](/screenshots/term-marks.png)

## Slash menu reference

Typing `/` shows the standard blocks and Graphium's own items in one list. Every item has an icon on the left; the smaller grey labels are the group headings. Graphium's items live in these groups:

![The slash menu scrolled to the Advanced group: a small grey label heads each group and every item has an icon](/screenshots/slash-menu.png)

### Basic blocks

The items used most — table, image, bullet list, numbered list and formula — sit at the top of **Basic blocks**, right after the headings.

| Item | Description |
|---|---|
| **Table** | "Table with editable cells" |
| **Image** | "Upload new or insert existing image" |
| **Bullet List** | "List with unordered items" |
| **Numbered List** | "List with ordered items" |
| **Formula** | "Show a formula on its own line (LaTeX)" |

### Advanced

| Item | Description |
|---|---|
| **Calculation** <Badge type="tip" text="Added in v0.35.0 (2026-08-13)" /> | "A few lines of live math with units, tied to tables" — see [Calculations](#calculations) |
| **Chart** | "Visualize a table in this note"; typing `/scatter` and picking it starts a scatter plot — see [Date/time columns and charts](#the-time-series-table-and-charts) |
| **Template** | "Insert an official, personal or team template" |
| **Callout** | "Insert a note box with an icon" |
| **Step** | "A step that holds text, tables and images inside" — the container behind the provenance graph; see [Labels & provenance](/labels-and-provenance#step-blocks) |
| **Columns** | "Place blocks side by side in two columns" — see [Columns](#columns) |
| **Inline formula** | "Put a formula inside a sentence (LaTeX)" |
| **Custom block** <Badge type="tip" text="Added in v0.183.0 (2026-12-02)" /> | "Place your own HTML, or a connected tool's panel, in the note" — see [Custom blocks](#tool-panels) |
| **Diagram (Mermaid)** <Badge type="tip" text="Added in v0.186.0 (2026-12-03)" /> | "Draw a flowchart or sequence diagram from text" — see [Diagrams](#diagrams) |
| **HTML preview** <Badge type="tip" text="Added in v0.188.0 (2026-12-03)" /> | "Show HTML as code and run it in an isolated frame when you press Run" — see [HTML preview](#html-preview) |
| **Python** <Badge type="tip" text="Added in v0.213.0 (2026-12-09)" /> | "Scripts, libraries and charts. Runs in an isolated frame when you press Run" — see [Python](#python) |

### Media

| Item | Description |
|---|---|
| **Video** | "Upload new or insert existing video" |
| **Audio** | "Upload new or insert existing audio" |
| **Document** | "Upload new or insert existing PDF / Word" |
| **Bookmark** | "Display URL as a card" |
| **Data** | "Insert a .csv / .txt / .dat as a table" |
| **Memo** | "Insert from saved memos" |
| **Handwriting** | "Open a space in the note to write with a pen or finger" — see [Writing by hand](#handwriting) |

### Notes

| Item | Description |
|---|---|
| **New note** | "Create a named note and link it here" |

### Existing knowledge

| Item | Description |
|---|---|
| **Claims** | "Cite existing claim notes (multi-select)" |
| **Insights** | "Cite existing insight notes (multi-select)" |

These cite notes from your [Knowledge layer](/knowledge-layer).

## Math <Badge type="tip" text="Added in v0.24.0 (2026-07-30)" />

**Formula** inserts a display equation on its own line; **Inline formula** drops one into a sentence ("Click to edit"). Both open an editor with two modes you can switch between at any time:

- **Write with symbols** — a visual math editor: type `x/y` to get a fraction, with a symbol palette for the rest.
- **Write in LaTeX** — edit the LaTeX source directly ("Enter a formula (LaTeX)").

In the symbol editor, Enter confirms the formula and moves the cursor on: to the next paragraph for a display formula, or right after the formula for an inline one, so you can keep typing. In the LaTeX editor of a display formula, Enter still starts a new line.

Your last-used mode is remembered on this device. Formulas are stored as LaTeX and rendered with KaTeX, so they survive export as plain LaTeX math delimiters. The AI reads them the same way: when a note becomes knowledge, or an agent reads it over MCP, each formula arrives as its LaTeX, and a formula the AI writes into a knowledge page shows up as a formula rather than as raw `$…$` text.

![The formula editor in visual mode, with a toggle to LaTeX](/screenshots/math-editor.png)

## Calculations <Badge type="tip" text="Added in v0.35.0 (2026-08-13)" />

A formula shows the reader what you did. **Calculation** (`/calculation`) actually does the arithmetic — the weighing, the dilution, the yield you would otherwise work out on a phone calculator and type in as a bare number.

<Badge type="tip" text="Changed in v0.226.10 (2026-12-22)" /> A block lists its formulas as typeset math: the `# name` written at the end of a line on the left, the formula in the middle, and the answer on the right. A division becomes a fraction, and names such as `kappa` or `sigma` become Greek letters. Columns and fits appear in the table and plot below.

<Badge type="tip" text="Changed in v0.229.0 (2026-12-23)" /> There is no separate editing mode. Click a formula to write on that line: only the line you are writing turns into the text you typed, and it becomes typeset math again when you leave it. The arrow keys move from line to line the same way, and **Add a formula** under the list starts a new line. A line that cannot be typeset is shown as you wrote it. In someone else's note in a shared folder, formulas are shown as written.

When a block reads only one table, the name of the table is written once above the formulas (**Reads from the table “Bakes”**) and the formulas show only the column names. The same formulas then read naturally when you reuse them with another table. A list of values written in a formula, such as `[300, 400, 500]`, is shown in one row; a long list shows its first three values and its last.

![A calculation block: names on the left, typeset formulas in the middle and answers on the right, with the hydration formula drawn as a fraction](/screenshots/calc-formulas.png)

To quote the formulas in a report, press **Copy as math** (the Σ button in the block's header) <Badge type="tip" text="Added in v0.231.0 (2026-12-23)" /> and paste into a note. Each formula line arrives as its own [math block](#math); delete the ones you do not need. They look as they do on screen, so a long list of values stays shortened. The pasted blocks are copies: they hold the formula only, not the answer, and do not change when you edit the calculation. Pasted into another app, the same formulas arrive as TeX between `$$`.

Write one expression per line. While you write a long formula, it wraps at the width of the block, with the rest of it indented a little. The answer is at the right end of each line and updates as you type. A line that only sets a number, such as `target = 5 g`, shows no answer, because it would repeat the number. For a weighing for 5 g of BaTiO₃, the answers of the lines are:

| Line | Result |
|---|---|
| `target = 5 g` | `5 g` |
| `BaCO3 = 197.34 g/mol` | `197.34 g / mol` |
| `BaTiO3 = 233.19 g/mol` | `233.19 g / mol` |
| `mol = target / BaTiO3` | `21.442 mmol` |
| `mol * BaCO3 to g` | `4.2313135 g` |

What the block understands:

- **Variables.** `target = 5 g` names a value that later lines can use. The names are yours; nothing is predefined. Names in Japanese or Korean work too.
- **Everyday notation.** `×`, `÷`, `√`, superscript powers such as `10⁻³`, full-width digits and thousands separators such as `1,000` are calculated as written. `1.5 × 10^-3` is read as one number, so `6 / 1.5 × 10^2` is 6 ÷ 150. Inside the parentheses of a function a `,` separates values, so `max(1,000)` cannot use a thousands separator. In a denominator joined with `·`, such as `J/mol·K`, everything joined is the denominator. `±` cannot be used in a calculation; write the error after `#`.
- **Units.** Values carry their units through the arithmetic, so `5 g / 233.19 g/mol` gives you an amount of substance rather than a naked number — shown with whichever prefix reads best (`21.442 mmol`, not `0.021441743 mol`). Convert explicitly with `to`: `mol * BaCO3 to g`, `1 atm to kPa`.
- **Comments.** Blank lines pass through, and a line starting with `#` or `//` is a note to yourself.
- **Colors.** On the line you are writing, table and column names such as `"Reagents"` are blue, numbers are brown, and function names are purple. The name a line defines is bold, and comments are faint. This makes the places to change easy to find when you reuse a calculation with other data. Units are not colored.
- **Click an answer to copy it.** The line says **Click to copy**, then **Copied**.
- **How results are shown.** Results are shown to about 5 significant digits. A single value is shown as `= value`. A result with many values, like a table column, shows only that it is a column and how many values it has (**column · 5 values**); the values are in the table below. A fit shows its degree and R². A value too long for the width of the block ends in **…**. Clicking always copies every value with every digit
- **Where the answer goes.** The answer sits at the right end of the line. When the formula is too long for it to fit, it goes at the right just below that line. The line you are writing and the line under the pointer are tinted
- **Writing back.** The **⇥** that sends a result to a table is on the line you are writing. A line that already writes back to a table keeps its **⇥** when you are not on it

A line that doesn't parse shows **?** with the reason (a line you are still typing waits until it is finished), and the lines around it keep evaluating.

#### The table of results <Badge type="tip" text="Added in v0.221.8 (2026-12-17)" /> {#calculation-table}

Each line gives one thing to look at: a value, a column of a table, or a plot. Which one depends on the result of the line:

| Result of the line | How it appears |
|---|---|
| A single value (`target = 5 g`) | The value, to the right of its formula |
| A column (array), whether read from a table or calculated | One column of a table with matching rows: **Input**, **Intermediate**, **Result**, from left to right |
| A `polyfit` | A small plot of the measured points and the fitted line |

- The unit is written once, in the heading. A comment at the end of a line, such as `# thermal conductivity`, becomes the heading
- Only a `polyfit` line becomes a plot. For any other plot, [choose the calculation as the source of a chart](#chart-from-calculation)
- Columns measured at different points go into separate tables, even when they have the same number of rows
- The table shows up to 200 rows. Calculating, saving and writing back to a table always cover every row
- A wide table scrolls sideways on its own. The leftmost column stays in place, so you can still tell which row is which
- PDF and print include both the formulas and the results. Formulas are typeset as on screen. A wide table is scaled down so that every column fits

#### Units in table headers <Badge type="tip" text="Added in v0.232.2 (2026-12-23)" /> {#header-units}

Write the unit once in the header of a column, as in a paper: `Resistivity (mΩ cm)`, `T / K` or `Mass [g]`. A calculation reads the numbers below it with that unit.

```
rho   = col("Transport", "Resistivity (mΩ cm)")
sigma = 1 / rho to S/cm
```

A resistivity of 1.16 mΩ cm gives 862.1 S/cm. You do not need to work out the factor of 1,000.

![A Loaves table with the units g and L in its headers, and a calculation that divides the two columns and shows the density in kg/m³](/screenshots/calc-header-units.png)

- A unit written in a cell wins over the header: `2 kg` under `Mass (g)` is 2 kg. A cell whose unit does not fit the header, such as `2 mL` under `Mass (g)`, is reported as an error
- When you write a result back to a column whose header has a unit, the values are converted to that unit and only the numbers are written
- Some headers stay plain numbers: `(℃)`, angles, `(%)`, `(a.u.)`, and anything that is not a unit, such as `Sample (A)` next to `Sample (B)` or the symbol in `Volume (V)`. For ℃, add 273.15 as before
- A ⚠ appears next to a line when the unit in its comment differs from the unit of the result, or when you multiply a column by the unit it already has

To treat every column as plain numbers, click into the block and turn off **Use the units in the table headers**, which is under the formulas while you write. It appears when the formulas read a column with a unit in its header. It is off in blocks made before this setting existed, so their results do not change, and in blocks added by an AI suggestion or an Excel import.

A note with a block that uses header units opens as read-only in versions of Graphium that do not have this setting.

#### Using the results in a chart or the source table <Badge type="tip" text="Added in v0.221.8 (2026-12-17)" /> {#chart-from-calculation}

You do not need to copy the results into another table.

- **Make a chart**: add a chart and choose the calculation by name, such as **Calculation: ZT**, as its source. Only the result columns are drawn at first. Add the others with **Add series** in the chart settings. The chart changes when you change the formulas or the source values
- **Put them next to the measurements**: write the column back to a table with **⇥** on the formula line. Use this to keep the result of each sample beside its measured values

The chart remembers columns by variable name. You can reword a heading such as `# thermal conductivity` later without breaking the chart. If you rename the variable, pick the column again in the chart settings.

![A Bakes table, a calculation that shows the inputs, the dough weight and the loss in the oven as one table, and a chart of the loss drawn from that calculation](/screenshots/calc-table.png)

#### Splitting a calculation <Badge type="tip" text="Added in v0.221.8 (2026-12-17)" /> {#sharing-variables}

You can split a long calculation into several Calculation blocks and put text and tables between them. A variable set in a block above can be used as it is in a block below. Change the value above, and the results below change at once.

- The variables a block uses from above are listed under it in **Reads**, with the name of the block that sets them (for example **Calculation Material values D, Cp**). Click one to go to that block
- When the same name is set twice above, the nearer one is used
- A variable set below cannot be used above
- A name right after a number or after `to` is read as a unit. Even if you have a variable called `S`, the `S` in `812 S/cm` is still siemens

To keep a block apart from the others, click into the block and turn off **Share variables with other calculations**, which is under the formulas while you write. It is off in blocks made before this setting existed, and in blocks added by an AI suggestion or an Excel import. To share, turn it on in both the block above and the block below.

A note that shares variables opens as read-only in versions of Graphium that do not have this setting.

#### Keeping calculations in the provenance <Badge type="tip" text="Added in v0.221.11 (2026-12-18)" /> {#calculation-provenance}

When you export a note as **Provenance (PROV-JSON-LD)**, its Calculation blocks are part of the provenance. Other tools and AI can follow which tables a calculation read, which values it took from other calculations, and which values went on to a chart or a table.

- Each Calculation block is one activity in the provenance, with its expressions attached
- Only values that leave the block appear: the block's results, values a calculation below uses, values written back to a table, and values a chart draws. Intermediate values and functions do not
- A value is named by the heading written after its expression (such as `# thermal conductivity`), and the saved result is attached
- A table that a calculation writes back to appears twice: the table it read, and the table after the write-back, recorded as a new version of it. A chart that draws that table comes after the new version, so table → calculation → table → chart can be followed in one line

The same flow is shown under each Calculation block, in two lines. **Reads** lists the tables it reads and the calculations above it takes values from. **Passes to** lists the tables it writes back to, the charts that draw its values, and the calculations below that use them. Click one to go to that block. A table whose name no longer matches shows **table not found**, so a broken link after renaming a table is easy to spot. A calculation that reads nothing and passes nothing on shows no such lines.

Calculations are not counted as steps and do not appear in the step graph or in print, so the flow of the procedure stays easy to read.

Values that appear in the provenance can also be found across notes. Through the [MCP server](/mcp-server), ask an AI "which of my notes computed ZT?" and `find_notes_using` finds them by the variable name or by the heading after the expression.

The note stores both the expressions and the values they produced. That matters for a lab record: the numbers you worked with stay readable years later, even if the maths library underneath changes.

![A calculation block while writing: the line with the caret is shown as the text that was typed, with its answer at its right end, and the other lines stay as typeset formulas](/screenshots/calc-block.png)

A result can also become a column of a data table — see [adding a computed column](#adding-a-computed-column).

For steps, loops, curve fitting, libraries or a figure, use a [Python block](#python) instead; the table at the end of that section compares the two.

### Finding a function <Badge type="tip" text="Added in v0.88.6 (2026-10-14)" /> {#finding-a-function}

Type the first two letters of a function name and the block suggests the functions that start with them, each with how to call it and what it does — `me` offers `mean(column)` and `median(column)`. Press **Tab** to insert the highlighted one; the caret lands inside the parentheses. **Enter** still starts a new line, because the same letters often begin a variable name you are typing. Choosing `col` goes straight on to suggesting your tables and their columns; move through those with **↑↓** and insert with **Tab** or **Enter**.

For the whole list, click the **?** at the block's top right (**Functions and syntax**); it is there while you write in the block. It starts with how each kind of result appears, then groups a short set of functions — reading a table column or a single cell, sums and averages, rounding and roots, curve fitting — with the bits of syntax that are easy to forget (`to` for units, how columns combine). Clicking a function inserts it where the caret is. The list is a starting point, not a limit: any function of the underlying maths library works when you write it, and `column("table", "column")` is accepted as a longer spelling of `col`.

![The Functions and syntax list opened from the ? in a calculation block](/screenshots/calc-function-list.png)

### Keeping formulas to reuse <Badge type="tip" text="Added in v0.231.0 (2026-12-23)" /> {#reusing-definitions}

A constant such as the gas constant, or a formula you always write the same way, can be saved and copied into calculations in other notes. You can save one line of a calculation, or a whole calculation block.

- **Save**: click a formula in a calculation block and open the **Saved formulas** button that appears at its top right. **Save from this calculation** lists the block's formulas; click **Save** on the one you want to keep.
- **Save a whole calculation**: when constants and the formulas that use them only make sense together, save the block as one. Give the calculation block a name, and **This whole calculation** appears at the top of **Save from this calculation**. It is listed under that name.
- **Copy**: in a calculation block in another note, open the same button and click an entry. Its formula is inserted above the line the caret is on; a whole calculation inserts all of its lines.
- **Copy by typing its name**: while writing a formula, type the first letters of a saved name and it appears in the suggestions. Press **Tab** to insert the name; the saved line is copied to the line above. Only entries saved as one line are suggested.

A line can be saved when it has the form `name = expression` or `f(x) = expression`. The `# description` at the end of the line is saved with it and shown as its name at the left of the list. A formula that reads a table (`col`, `cell`) can be saved too, but the note you copy it into needs a table with the same name.

A copied formula is not connected to the saved one. Replacing or deleting a saved formula later changes neither the formula nor the result in the notes it was copied into, so a calculation in a past record never changes afterwards. To use a corrected formula in a note, copy it again.

Saving under a name that is already saved replaces the earlier entry; when the two differ, the button reads **Replace**. To delete an entry, click the × at its right and then **Delete**.

![A calculation block with Saved formulas open: saved entries listed at the top, and this calculation's formulas with Save buttons below](/screenshots/calc-shelf.png)

#### Looking through saved formulas <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> {#saved-formulas-list}

Click **Calculation formulas** in the **Materials** tab of the left sidebar to see everything you saved, set as mathematics. The **Name** on the left is the `# description` of a single line (or its variable name if it has none), or the name of a whole calculation. Search by name, formula or description, and click a whole calculation to open the formulas inside. Delete what you no longer need with × and **Delete**. To copy one into a note, use **Saved formulas** in a calculation block.

![Calculation formulas in the Materials tab: names on the left, formulas set as mathematics on the right with their dates, and the whole calculation "Baking loss" opened to show its three formulas](/screenshots/saved-formulas.png)

There is one set of saved formulas, kept in the same place as your notes. It is not shared with other people in a shared folder.

### Reading one cell <Badge type="tip" text="Added in v0.101.0 (2026-10-28)" /> {#reading-one-cell}

`col` reads a whole column. To pick out one value — the flour weight in a recipe table, the molar mass of one reagent — write `cell("table", "row", "column")`. The row is found by the text in the table's first column, so the line says which value it means, and it keeps pointing at the same cell when you add rows or reorder them.

```
water = cell("Dough", "Water", "Weight")
flour = cell("Dough", "Flour", "Weight")
water / flour * 100
```

- **The first column names the rows.** It doesn't have to be set as a header column. If two rows share a name, the upper one is read.
- **Each cell keeps its own unit.** In a column that mixes `g` and `mL`, `cell` returns the unit written in that cell.
- **A blank cell is not read as zero.** The line shows **?** and names the empty cell (`cell is empty: Dough / Salt / Weight`); a row or column that isn't there is named the same way.
- Typing `cell(` suggests your tables, then the rows of the chosen table, then its columns.

![A Dough table of ingredients and weights, and a calculation block that reads the water and flour weights with cell() and works out the hydration](/screenshots/calc-cell.png)

`col("table", "column")[2]` also reads one value — the second data row — but the number points at a position, which changes when rows move.

### Averaging repeated measurements row by row <Badge type="tip" text="Added in v0.212.0 (2026-12-09)" /> {#averaging-repeated-measurements}

When you measure the same sample five times and keep the readings side by side (columns Reading 1 to Reading 5), `rowmean` averages each row — the same as copying Excel's `=AVERAGE(C3:G3)` down the column.

```
thickness = rowmean(col("Density", "Thickness 1"), col("Density", "Thickness 2"), col("Density", "Thickness 3"))
```

- Blank cells are skipped: a row with two readings out of five is the mean of those two
- `rowsum` gives the sum of each row
- A cell holding two numbers run together, such as `3.9383.933`, is not read as a number (reading just the first part would calculate with the wrong value)

### Lining up measurements taken at different points <Badge type="tip" text="Added in v0.72.0 (2026-09-11)" /> {#fitting-a-curve}

Two instruments rarely sample a specimen at the same points. In thermoelectrics, thermal conductivity comes from a laser flash rig and the Seebeck coefficient and electrical conductivity from another, so their temperatures do not line up — and *ZT* needs all three at the same temperature. The usual answer is to fit one quantity as a polynomial and read it back at the other's temperatures.

The block does that in three lines:

```
c  = polyfit(col("Thermal conductivity","T"), col("Thermal conductivity","kappa"), 4)
ke = polyval(c, col("Electrical","T"))
ZT = col("Electrical","S")^2 * col("Electrical","sigma") * col("Electrical","T") / ke
```

| Function | What it does |
|---|---|
| `polyfit(x, y, degree)` | Fits a polynomial by least squares. The result line reads `degree 4 fit  R²=0.9999` — the degree you chose and how well it fits. Point at the line to see the range it is good for and how many points went in (`Fitted over 300–800 (11 points)`). |
| `polyval(fit, x)` | Reads the fit back at `x`. Give it a whole column and you get a whole column, ready to write back into the other table. Calling the name of the fit like a function, `c(x)`, means the same. |
| `coeffs(fit)` | The coefficients in the original scale, highest power first — the form a paper wants. |
| `r2(fit)` | The coefficient of determination on its own. |
| `linspace(start, stop, count)` | Evenly spaced numbers, for drawing a fitted curve more finely than the measured points. |

Two things the block does on your behalf:

- **Units survive the fit.** If the temperature column of one table is in °C and the other in K, the fit converts rather than quietly disagreeing, and the unit of the fitted quantity comes back attached — which is what lets a derived *ZT* come out dimensionless.
- **Extrapolation is flagged, not hidden.** Evaluating outside the fitted range still gives you a number, with a ⚠ beside it naming where you went outside. Ranges rarely line up at the ends, so this is the common case rather than a mistake — but a fourth-order polynomial misbehaves quickly past its data, and the marker is there so you decide rather than find out later.

Arithmetic on columns works row by row: `*`, `/` and `^` combine the values that sit on the same row (`.*`, `./` and `.^` mean the same). Matrix products and inverses are not part of the block. A blank cell, or one that doesn't read as a number, keeps its row: the result is `NaN` on that row only, a value written back to a table leaves that cell empty, and totals such as `sum`, `mean` and `count` skip it the way a spreadsheet's SUM does.

![A calculation block fitting thermal conductivity: the fit line reads "degree 4 fit R²=0.9988", and the line evaluated at 900 carries a warning marker. Below are the results as tables and a small plot of the fit](/screenshots/calc-polyfit.png)

## Duplicating a block <Badge type="tip" text="Added in v0.35.0 (2026-08-13)" />

**Duplicate** in the drag-handle (⠿) menu, or `⌘D` (`Ctrl+D` on Windows/Linux) with the cursor in the block, copies a block directly below itself. It is the fastest way to repeat a filled-in table, a step, or a calculation you want to vary.

The copy is a real copy, not a link: editing one leaves the other alone. It carries over the block's content, its [labels and step attributes](/labels-and-provenance), its @ links, its alignment, and — for a table with a date/time column — the table's registration and name, since duplicating a set-up table as a template is the common reason to do this.

Two things deliberately do not come along:

- **The note-per-row setting.** Its rows belong to notes, and two tables pointing at the same notes would leave you unsure which one you edited. The copy is a plain table.
- **OCR text on an image.** The same image can be read again in place; derived data is not kept in two places.

Copying and pasting within the same Graphium on the same device keeps a block as a block, too. Between two devices, or between the browser version and the desktop app, a step becomes a heading with its contents, calculation, Python and HTML blocks become code, and labels and links are not carried over.

## Columns <Badge type="tip" text="Added in v0.27.0 (2026-08-03)" />

**Columns** places blocks side by side — observations next to their discussion, a table next to the photo it describes. Insert one from the slash menu (`/columns`) and you get two columns, each holding any blocks you like: paragraphs, headings, tables, images, even steps.

- **Create by dragging** — grab a block and drop it on the **left or right side** of another block, and the two become columns. The landing area is the outer third on each side — no need to aim for the very edge — and while you drag, a green band labeled **Place side by side** and a vertical line show where the block would go. Drop in the middle third and you get the usual up-and-down reordering. Dropping on the edge of an existing column (or in the gap between columns) adds a new column there instead. <Badge type="tip" text="Improved in v0.69.0 (2026-09-09)" />
- **What you can grab** — every block can be grabbed by its handle (⠿). Images, videos, and files can also be dragged **by the content itself**, without hunting for the handle. <Badge type="tip" text="Added in v0.69.0 (2026-09-09)" />
- **Blocks narrower than the text column** — for images, charts, and PDFs, the landing area starts **right beside the content**, so you do not have to carry the block out to the edge of the text column. <Badge type="tip" text="Improved in v0.69.0 (2026-09-09)" />
- **Resize** — drag the gap between two columns to change their widths.
- **Move blocks in and out** — drag a block by its handle (⠿) into a column, or use Backspace / Delete at a column edge to merge content across the boundary. Dragging the last block out of a column dissolves the column, and once a single column is left its content goes back to being ordinary blocks.
- **Narrow layouts stack** — when the note is too narrow to fit the columns side by side (the side peek, a phone), they stack vertically on their own. Nothing is hidden.

![Dragging the "Poke test" line onto the right edge of the paragraph above it; a green band labeled "Place side by side" and a vertical line mark where it would land](/screenshots/column-drop-guide.png)

Columns are layout only: search, the outline, AI chat, and Markdown export all read the content inside them just as if it were written top to bottom.

::: warning Update all your devices first
Opening a note that uses columns in an **older version of Graphium** silently removes the columns *and everything inside them* on the next save — older versions do not know the block type. If you use Graphium on several devices, update all of them before you start using columns.
:::

## Callout, bookmark, and PDF

- **Callout** is a note box with an icon; pick a variant: **Note**, **Info**, **Success**, **Warning**, or **Danger**.
- **Putting several lines into a quote or callout** <Badge type="tip" text="Added in v0.85.3 (2026-10-01)" /> — a quote or callout holds one block of text, with line breaks inside it. Inside one, `Enter` starts a new line rather than a new block; press `Enter` again on an empty last line to leave it and continue with a paragraph below (`Enter` in an empty quote or callout turns it back into a paragraph). When you paste several paragraphs with the cursor inside one, they all go in, one line each, instead of only the first line going in and the rest landing below it. You can also drag paragraphs in by their handle (⠿): drop them on the quote or callout itself — a green outline labeled **Move inside** marks it — and they go in as lines of their own. Where they go follows the pointer: over the upper half of a line they go in before it, over the lower half after it, and a green line between the lines shows the spot. Dropping near its top or bottom edge, or between blocks, still just moves the paragraphs before or after it. Images, tables, and other blocks that aren't text stay as they are.
- **Bookmark** shows a URL as a card ("Enter a URL"); inserting one opens a picker so you can reuse an already-registered URL.
- **PDF** embeds a PDF right in the note (insert one from the slash menu). A PDF or Word file you drop or paste onto the note goes in as a one-line file row instead: press its name to open it beside the note.

## Custom blocks <Badge type="tip" text="Added in v0.182.0 (2026-12-02)" /> {#tool-panels}

A custom block puts a panel you can work with in the note. The panel comes from one of two places: HTML you made yourself ([Using your own HTML](#your-own-html)), or a connected outside tool (an MCP server).

Some MCP servers return a tool's result as a panel you can work with — a structure you can turn, a data sheet, a plot. A custom block keeps such a panel in the note: the server, the tool, what was sent to it and what came back. When you open the note again, the panel is drawn again from what was kept; the tool is not called again.

There are two ways to get a connected tool's panel:

- **From a chat**: under a panel in the chat, press **Keep panel in note**. In a note's chat the block goes to the end of that note; in a chat with no note open, a new note is created for it. See [Panels from connected servers in chat](/ai-chat-and-ask#panels-from-connected-servers)
- **From the note, without AI** <Badge type="tip" text="Added in v0.183.0 (2026-12-02)" /> — see below

#### When the connection has a different name <Badge type="tip" text="Added in v0.220.1 (2026-12-14)" /> {#panel-connection-name}

A block remembers the server by the name of the connection in Settings, and also keeps a fingerprint of what that connection points to: the web address for a server you reach over HTTP (without any key or query), or the package name and its arguments (or the command and its arguments) for one started on your computer. Only the fingerprint is kept, not the address itself. So a panel still opens when you rename the connection, when another device names it differently, or when you open someone else's note.

- **If no connection has the saved name** and exactly one connection matches the fingerprint, the panel opens with it, and one line above the panel says which connection it used. Your note is not changed. In someone else's note in a shared folder, or when that connection is set to skip confirmation, this never happens by itself: the matching connection is only marked, and you choose
- **If the fingerprint matches several connections, or none**, the block asks **which connection to open it with**. Pick one and press **Open with this connection**. In your own note the choice is saved in the block; in someone else's note it lasts only while the note is open. Nothing is loaded from any connection until you pick
- The block always tries the saved name first, so a connection that only the background service knows about keeps working
- Whichever connection opens the panel, the panel's requests to run tools go through the same confirmation as before

### Using your own HTML <Badge type="tip" text="Added in v0.203.0 (2026-12-07)" /> {#your-own-html}

For a light calculation such as a conversion table or a set of input fields, you don't need a server: a single HTML file can be the block.

Type `/` and choose **Custom block**. Right after you place it, you choose how to make it: **Ask AI to make one**, **Your own HTML** or **A connected tool** <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" />. Without an AI model, **Ask AI to make one** is not shown. Press **Your own HTML**, and under **HTML used before** pick an HTML material (newest first; with six or more, a **Search by name** box appears), or press **Choose a file** and pick an `.html` file (up to 512 KB). The file is saved as a material, so other notes can use the same HTML.

- **The calculation happens inside the panel.** When you change a value, **Keep this result** appears in the block's header (the row with the block's name above the panel <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" />). Only when you press it are the input and result kept in the note. When you open the note again, the panel starts from the kept input
- **A kept result can be used in the note.** The round icon in the header (**Add the table to the note**) places it under the block as an ordinary table (the same as [Using the result in the note](#using-the-result))
- **You can tell when the HTML has changed.** If the material differs from the HTML used when the result was kept, a small amber label in the header says "The HTML has changed since the result was kept"
- **Check copied content before you paste it.** Anything a panel copies to the clipboard can be pasted somewhere else, so look at it before pasting it into a terminal or another app.
- **Outside connections are blocked.** The HTML runs in the same isolated frame as a tool's panel, and the usual routes out (loading files, images, forms, requests) are closed. This cannot be made complete, so none of your data is passed to it unless you pass tables (below)
- **It takes on Graphium's look.** <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" /> Text inputs, selects, buttons and headings you have not styled are shown in Graphium's colors and fonts. Tables get the look only inside `gb-result` or with `class="gb-table"`. Styles you write yourself win. The classes you can use are `gb-row` (a row of label, input and unit), `gb-result` (a box for the result), `gb-note` (a small note), `gb-table` (a table) and `gb-primary` (the main button; put it on a `button`). For colors use `var(--gb-fg)`, `var(--gb-muted)`, `var(--gb-border)`, `var(--gb-surface)` or `var(--gb-accent)`, and `var(--gb-warn)` or `var(--gb-danger)` for a warning or an error. The HTML itself is not changed: the look is added only when the block is drawn, using the theme at that moment (after you switch the color mode, reopen the block)
- **In someone else's note in a shared folder**, **Open** appears first, and the HTML does not run until you press it. You can't keep a result there

#### Passing tables to the HTML <Badge type="tip" text="Added in v0.212.1 (2026-12-09)" /> {#pass-tables}

You can hand the tables in the same note to your own HTML, for example to plot or total a table you already have.

- **How to choose**: if the HTML takes tables, the block's header has a round **Pass tables** icon (it does not appear for an HTML that does not use tables). Press it and tick up to 3 tables of this note in the small window; only the tables you tick are passed. The tables passed are shown as chips in a row under the block's name, with **x** to take one off and a dotted **+ Table** to add one (it disappears at 3). If a ticked table is gone from the note, an amber **Table not found** chip is shown. In a note you can't edit, the chips are shown without **x** and **+**. Close the small window with Esc or by clicking outside it
- **Pass tables only to an HTML you have checked.** A malicious HTML can send the contents of a table out of the block a little at a time, by routes that Graphium cannot close. If you pass no tables, there is no data of yours for it to send; passing tables is the exception to what is described above
- **The HTML only reads them.** When you change a table, the HTML receives the new contents a moment later. Nothing is written back to the note, and **Keep this result** does not save the tables themselves (`graphiumTables`). Values the HTML writes into its result are kept
- **Limits**: up to 2,000 rows, 50 columns and 1,000 characters per cell for each table. A table that is cut is marked as such for the HTML
- **While tables are passed, the screen can't open links.** The block says "While tables are passed, this screen can't open links." This only closes the link route; it does not make passing tables safe for an HTML you have not checked
- **The choice belongs to this note and this HTML.** Copying a shared note, using a template, switching to another version of the HTML, adopting an AI draft or rewriting the material all clear it: nothing is passed until you choose again. In someone else's note, no table is passed. If you take away the last table, the screen is opened again from scratch
- **Writing the HTML**: the tables arrive in `params.arguments.graphiumTables` of `ui/notifications/tool-input` as `[{ name, columns, rows }]` (every cell is a string). The notification can arrive more than once, so draw from the latest, and show something sensible when there are no tables. An AI asked to make the block knows this

#### Asking AI to make one <Badge type="tip" text="Added in v0.204.0 (2026-12-08)" /> {#ask-ai-for-a-custom-block}

If you have set up an AI model, you can ask AI to make a custom block, or to change one. Start from the block: right after you place it, press the **Ask AI to make one** tile (or, on a block you already have, the sparkle icon **Ask AI to change it** in its header <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" />). The chat beside the note opens with the start of a request in the input box (nothing is sent until you press Send). When you press Send for a change, the block's HTML and the note's text are sent to the AI.

When the AI has finished writing, the HTML comes back **into that block as a draft**. <Badge type="tip" text="Added in v0.210.3 (2026-12-08)" /> The block runs the draft in place of what it showed (the tiles, or the current version), with a small **AI draft** label and two buttons:

- **Use this**: saves the HTML as a material and makes it the block. On a block that already had an HTML, only the HTML is swapped; the input and result you kept stay, and the block tells you the HTML has changed since the result was kept
- **Discard**: throws the draft away. The block stays as it was
- Until you choose, **the note does not change**. A draft is not saved: if you reopen the note, it is gone. Anything you enter on the draft's screen is not written to the note either
- To adjust, ask again in the same chat ("make the font larger"). The new answer replaces the draft, and the block you started from stays the place it comes back to, also after you press **Use this**. Only answers in the chat you asked from come back, and, for a block that already has an HTML, only when the answer's name is the block's name; an answer with another name runs in the chat instead The chat's answer shows "Shown as a draft in the block" with **Show the block**, which scrolls to it

If you ask in the chat directly, without starting from a block <Badge type="tip" text="Added in v0.210.3 (2026-12-08)" />, the answer has nowhere to come back to. A custom block in the answer runs right there in the chat, and **Keep in note as a custom block** puts it in the note (in a chat with no note open, **Keep in a new note as a custom block**). **Insert into note** and **Derive as note** also turn a complete ```` ```html ```` in the answer into a block: a custom block when it has the name tag, an [HTML preview block](#html-preview) when it does not. This applies when the answer goes in as blocks (the whole page, under a heading or inside a step, and **Replace**); an answer added as text to a paragraph or list item stays as code. If the HTML cannot be saved as a material, it goes in as code. If the note has exactly one custom block with the same name, **Replace "name"** appears next to the keep button and swaps that block's HTML.

- In a chat the HTML in an answer is folded into a one-line card; **View code** opens it <Badge type="tip" text="Added in v0.210.3 (2026-12-08)" />
- Only HTML that has the name tag (below) can come back as a draft or be kept as a custom block. Other HTML is kept as code, as before
- Check the calculation before you use it. A formula the AI wrote is not guaranteed to be right

The block's name comes from `name` in `<script type="application/json" id="graphium-block">` inside the HTML (or else `<title>`, or else the file name). How the HTML reports its result is described in the mcpApp section of [ARCHITECTURE.md](https://github.com/kumagallium/Graphium/blob/main/docs/ARCHITECTURE.md).

#### The list of custom blocks <Badge type="tip" text="Added in v0.210.4 (2026-12-08)" /> {#custom-block-shelf}

The HTML materials you have gather by name under **Custom blocks** in the left sidebar, on the **Materials** tab (the row is there even when you have none yet; the count is the number of names; any HTML can become a block).

- **It is a list by name.** HTML files with the same name are grouped as **versions**. The table shows the name (with its description underneath), the number of versions, the number of notes that use it, and when it was updated. Sort with the column headings and narrow the list with **Search by name**
- **Press a row to open its details on the right.** The selected version of the HTML runs right there (anything you type there is not saved). Press a version in the list (its date, **Latest**, and how many notes use it) to run that one instead. Press a note title under **Used in** to open that note
- **Put in a new note**: creates a new note with one block of that version and opens it. The HTML is used as it is, so no copy is added
- **Export HTML**: saves that version's HTML as a file
- **Archive**: archives every version of that name. Nothing is deleted: they are only hidden from Custom blocks and the media list, and blocks in notes keep working. To bring them back, press **Restore** under **Archived media** in **Trash & Archive** ([Archive and trash](/storage-and-sync#archive-and-trash))
- **Import HTML**: adds an `.html` file to the list (up to 512 KB). A block manifest is not required: the name comes from the manifest, else `<title>`, else the file name. One with the same name becomes a new version. If a material with the same content already exists, no new version is made; you see "A version with the same content already exists" and that version opens

<Badge type="tip" text="Added in v0.210.4 (2026-12-08)" /> When there is a newer version of the material the block uses (same name), the block's header shows **A newer version is available**. Press it to see that version as a draft labeled **Newer version (date)**. It runs with the input saved in the block, so you can compare it with the current version on the same values. **Use this** switches the block (no new material is added) and **Discard** leaves it as it was. The note never switches on its own.

Under **HTML used before** when you place a block, the latest version of each name is one row. For names with two or more versions, press **{n} versions** to open the older ones by date and pick any of them.

### Calling a tool from a note {#calling-a-tool-from-a-note}

Type `/`, choose **Custom block**, and press the **A connected tool** tile, then pick a **Server** (one registered in Settings → **Connections** → **Connect external tools (MCP)** and turned on) and a **Tool**; only tools that have a panel are listed. The fields come from what the tool says it takes: text, choices, numbers, a check box, or a list with one value per line. Anything else is written as JSON. A text field grows as you type, so a long value such as sheet music (ABC notation) fits: Enter adds a line, and `⌘Enter` (`Ctrl+Enter` on Windows) draws. Fields that take a short value (choices, links, dates) stay one line.

To change how tall a panel is, drag the thin bar under it (or focus it and press the up and down keys). The height is kept in the note, and double-clicking the bar hands the height back to the panel.

![A custom block being set up under a table: the Molecules field filled from the Solvent column, and the values that will be sent shown as JSON](/screenshots/note-tool-panel-setup.png)

- **From a table column**: a list field can take a column of a table in the same note. The values go to the tool exactly as they are in the table, so measured values do not have to be retyped or copied by an AI
- **What leaves your device is shown before you press Draw**: "These values will be sent to {server}" with the values in full. A tool that may change something on the server says so ("This tool may change something on the server")
- **Draw** calls the tool once and draws the panel. To try other values, press the slider icon (**Change input**) in the header above the panel
- Graphium connects to a server only when you choose it (to list its tools). Values from your note are sent only when you press **Draw**

#### Asking AI to fill in the fields <Badge type="tip" text="Added in v0.199.2 (2026-12-07)" /> {#ask-ai-to-fill-in}

If an AI model is set up (Settings → **AI**), **Ask AI** appears above the fields once you have chosen a tool. Write what you want in a few words, such as "Draw caffeine", and press **Fill in the fields**. The AI fills in the fields of the tool you chose; fields it filled have an **AI** tag. Nothing is called yet: check the values under "These values will be sent to {server}", change any of them, and press **Draw** as usual.

![Ask AI in a custom block: "Draw caffeine" filled the Name Or Smiles and Label fields, tagged AI, and the values to be sent are shown as JSON above Draw](/screenshots/note-tool-panel-ask.png)

- **Only your request and that tool go to the AI**: the words you typed and the chosen tool's name, description and input shape. The note's text is not sent. They go to the **Base model** in Settings → **AI**
- **The AI does not choose the tool or call it.** You choose the server and the tool; the AI only proposes values. If its values do not fit what the tool takes (a field the tool does not have, or a value of the wrong kind), none of them are used and a line says so
- **Fields it could not fill stay empty.** A required field left empty is named, and **Draw** stays off until you fill it in
- After you draw, a line under the panel's header says which request and which model filled in the input. Drawing again without Ask AI (for example from the **Change input** icon) removes that line
- Without an AI model, Ask AI does not appear and the block works as before

#### When the table changes after you draw <Badge type="tip" text="Added in v0.222.0 (2026-12-18)" /> {#when-the-table-changes}

When you fill a field with **From a table column** and draw, the block remembers which table and column each such field came from. The values themselves are copied into the block when you draw, so editing the table later does not change the figure by itself. Instead, the block tells you.

- **A line above the panel says where the figure came from**, for example "raman_shift ← Table 1, column “Raman shift (cm-1)”; intensity ← Table 1, column “0 V”". If the server reports its version when Graphium connects, the line also names it, for example "with huitu-mcp 0.2.1"
- **If the table changes after you draw**, a line says "The table changed after this was drawn" and names the fields. Press **Redraw with the table’s current values** to open the fields with the table's current values filled in. Nothing is sent until you press **Draw**, as usual
- **If the table or the column is no longer in the note**, a line says so. The figure stays as it was drawn
- A field you edit by hand after filling it from the table is not linked. Fields filled by **Ask AI** are not linked either
- This works for a table or a data table in the same note. In a note shared with you by someone else, the comparison is not run

### Using the result in the note <Badge type="tip" text="Added in v0.201.0 (2026-12-07)" /> {#using-the-result}

A table or figure inside the panel is hard to copy or refer to, so the panel's header has a round icon, **Add the table to the note** (the wording changes with what is placed). Press it and the result is placed below the block as an ordinary table. You can edit it like any other table and point to it by name from charts and calculations; it is named after the tool.

![A weighing-calculator custom block for 10 g of salt (NaCl), and below it the table it returned (element, atomic_mass, value, unit) added to the note and named e4m_get_weigh](/screenshots/note-tool-panel-extract.png)

- **What is placed depends on the shape of what the tool returned**
  - a list of rows → a table (the first row is the header)
  - one set of values (such as a volume and its unit) → a two-column "Item | Value" table
  - an image → an image (the still image kept in the note)
  - text → paragraphs
  - nested data that is not a table → a JSON code block
  - The button says what it will place: "Add the table…", "Add the image…", "Add the text…", or "Add the result…" when there is more than one kind
- **When there is nothing to place, there is no button** (an error, a result that is only audio, a result too large to keep in the note, and so on)
- **Numbers are placed as the tool returned them.** The panel may round them for display; the table you add does not
- Large tables are placed up to 50 columns and 20,000 cells (at most 1,000 rows). The line shown after placing says how many rows and columns were left out
- Once placed, the button is off for that block. Draw again with new input and it is on again
- It does not appear in other people's notes in a shared folder

Even without adding it, the result can be read in these places:

- **Export**: Markdown and Word exports include the table (its first 50 rows) and the text
- **Search**: the note is found by the tool's name and the content of the result
- **Outside AI**: AI tools that read the note through [MCP](/mcp-server) get the table (its first 30 rows) and the text, set apart from the note's own text and marked as a value the tool returned, not an instruction

::: tip When the panel cannot be drawn
When the server is not registered or is turned off, the block shows what was sent to the tool (and a still image, if the tool returned one) instead of the panel. Notes from other people in a shared folder show **Open the panel** first; the panel loads only when you press it, and you cannot change their input.
:::

## Diagrams <Badge type="tip" text="Added in v0.186.0 (2026-12-03)" /> {#diagrams}

A Diagram block turns text written in [Mermaid](https://mermaid.js.org/) into a figure: a flowchart, a sequence diagram, a state diagram and so on. The note keeps the text, so you can change the diagram by editing a few words.

![A Diagram block in a note: a bread-making flowchart Mix → First rise → Shape → Proof → Bake, with an Edit button](/screenshots/note-diagram-block.png)

- Type `/` and choose **Diagram (Mermaid)**. The new block opens with a text box: write or paste the Mermaid text and the figure is drawn beside it. While the box is empty, **Insert an example** puts in a sample to start from. **Close** puts the text away and leaves the figure; **Edit** opens it again
- A diagram in an AI answer can be kept as this block, too. See [Diagrams and HTML in answers](/ai-chat-and-ask#diagrams-and-html-in-answers)
- Where space is narrow, such as on a phone or in the side peek, a wide figure stays large enough to read. Scroll it sideways to see the rest
- Settings written into the text (a `---` header or `%%{init}%%`) are left out, so a theme or title copied from another Mermaid editor does not carry over
- Exporting the note as Markdown writes the text as a ```` ```mermaid ```` block, and importing such a block brings it back as a Diagram block. The text also goes to AI tools that read the note through [MCP](/mcp-server)
- If the text has a mistake, a line such as "Couldn't read line 3" appears and the text stays as it is. Open **Details** to read the message from the parser
- Very large diagrams are not drawn ("This diagram is too large to draw."); the block keeps the text. The limit is about 8,000 characters or 300 lines, lower for heavy kinds such as mind maps
- In a note from someone else in a shared folder, the diagram is drawn only when you press **Open the diagram**

::: details How a diagram is drawn
The diagram is drawn in a frame kept apart from the app and shown as a still image. Nothing in the text can run as a program or load anything from outside ("External images are not loaded."). In the web version used offline, diagrams show as text.
:::

## HTML preview <Badge type="tip" text="Added in v0.188.0 (2026-12-03)" /> {#html-preview}

AI answers sometimes come with a small screen written in HTML: a unit converter, a table you can sort, a little simulation. An HTML preview block keeps such a screen in the note so you can run it again later.

![An HTML preview block after Run and view: the HTML code on top, and below it a working baker's percentage calculator that turns 500 g of flour into water, salt and yeast amounts, with the line about blocked access and a Stop button](/screenshots/note-html-preview-block.png)

- Type `/` and choose **HTML preview**, or keep one from a chat answer (see [Diagrams and HTML in answers](/ai-chat-and-ask#diagrams-and-html-in-answers)). A new block opens with a box to write or paste the HTML in (or **Insert an example**). After **Close**, the block shows the HTML as code; **Edit** opens it again
- **Nothing runs until you press Run and view.** Opening the note, including someone else's note in a shared folder, only shows the code. **Close** closes the running screen and goes back to the code (you can run it again)
- The running screen gets none of your data, and loading from outside and most network access are blocked (the line under the screen says so). A screen that tries to move itself to another page is closed ("The page moved its own frame elsewhere or stopped responding, so it was closed.")
- HTML up to 524,288 (512 × 1,024) characters can be run
- Markdown export writes an ```` ```html ```` block. Importing Markdown keeps such a block as a code block, so nothing that came in from a file runs by itself

::: tip When it does not run
- These screens also run in the **Windows desktop app** (through v0.201.x, they did not)
- The **web version** (Graphium in a browser) cannot run them either, unless you run Graphium's server yourself: "Could not reach the isolated page, so this HTML is not run here."
- A screen that loops forever can make the app stop responding. If that happens, quit and reopen the app (or reload the browser tab). This is why HTML runs only when you press the button
:::

## Python <Badge type="tip" text="Added in v0.213.0 (2026-12-09)" /> {#python}

A Python block keeps a piece of Python in the note and runs it when you press **Run**: averaging measurements, fitting a curve, drawing a figure. It is for work that needs steps or a library; a few lines of arithmetic with units are quicker in a [Calculation](#calculations) block (see [Python or Calculation](#python-or-calculation)).

![A Python block: code that averages dough heights from three bowls with numpy, the printed result, and a matplotlib line of height against proofing time](/screenshots/note-python-block.png)

### Writing and running

- Type `/` and choose **Python**. The new block opens with a box for the code (**Insert an example** puts in a sample to start from). Code up to 204,800 (200 × 1,024) characters can be run
- **The first time, press Enable Python** (it downloads about 13 MB). Until then **Run** is not available. Python is ready after that. When a Graphium update raises the version of Python it uses, it is downloaded again
- **Nothing runs until you press Run.** Opening the note, including someone else's note in a shared folder, only shows the code and, if there is one, the last result; the code does not run. The code that runs is the code at the moment you pressed the button; editing while it runs does not change that run
- **Stop** ends a run. A run that does not finish in 60 seconds, loading included, is stopped for you ("Stopped because it did not finish within 60 seconds.")
- The output shows what the code printed, the value of the last line if it is an expression, and an error message if Python raised one. A figure drawn with matplotlib appears below the text, and `plt.show()` is not needed. Up to 8 figures are shown, and a figure larger than 2 MB, wider or taller than 4,096 px, or over 16 million pixels is not shown; text output is cut at about 200 KB
- Every run starts Python afresh in a new frame, so variables do not carry over to the next run or to another block. A library is downloaded from the internet the first time a block uses it and kept in your data folder; after that it is read from there, with no download. A line in the block says what it is doing ("Loading Python…", "Loading libraries…", "Running…")

### Which libraries you can use

- Python itself and the packages that ship with Pyodide (the Python Graphium runs): for example numpy, pandas, scipy, matplotlib and scikit-learn. They load when the code imports them. A library is downloaded the first time code uses it (that first run needs an internet connection) and is kept after that
- Packages from PyPI cannot be installed (`pip` and `micropip` do not work)
- The code has no network and no files: it cannot read your folders or your other notes. It can read the tables of the note it is in (see [Reading and writing the note's tables](#python-tables))
- Python blocks run in the **desktop app** (macOS and Windows) and in a **Graphium server you run yourself**. The public web version (Graphium in a browser, with no server of your own) cannot run them: "Could not reach the isolated page, so Python is not run here."

### The result stays in the note <Badge type="tip" text="Added in v0.219.0 (2026-12-11)" /> {#python-kept-result}

When a run ends, its result is kept in the note: the text, the figures and the date. Open the note later and the last result is still there, without running anything.

#### The result comes first, the code opens when you need it <Badge type="tip" text="Added in v0.234.11 (2026-12-27)" /> {#python-result-first}

When you open a note, a Python block with a result shows only the result, like a figure in a paper. The code is one click away.

![A Python block in a note, showing only the printed line, the matplotlib figure and its caption. The line below says when it was run and has the button Show code](/screenshots/note-python-kept-result.png)

- **Show code** opens the code and the **Run** button, and **Close** goes back to the result. **Run** is there only while the code is open, so you never run someone else's code without seeing it
- After you press **Run**, the code stays open so you can fix it and try again. It is closed the next time you open the note
- The code also stays open when there is no result yet, when the run ended in an error, and when nothing was printed or drawn
- **Add caption** appears when you point at the block (on a touch screen, when you tap it). The caption goes under the result. Press it to edit it
- If the code wrote warnings, the line says "has warnings". Open the code to read them
- Printing and PDF follow the screen: the code is printed only if it is open. Markdown and Word always include the code; they do not include the figures

#### What is kept {#python-what-is-kept}

- With the code open, a line above the result says when it ran, which version of Pyodide ran it and which libraries the code imported
- **If you change the code, the result stays** and a line says "The code has changed (this result is from the previous code)". Change it back and the line goes away. Press **Run** again to replace the result
- A run that ends in a Python error is kept too, with the error. A run you **Stop**, one that times out, and one that could not start do not replace the earlier result
- **People you share the note with can read the result without Python.** Opening a shared note never runs the code; they see the kept result, and can run it themselves if their app can run Python (that result is not kept in their note)
- In a note opened read-only (one received by sharing, or one saved by a newer version), the code can be run but the result is not kept; it is only shown on the spot
- If a figure cannot be saved, the block says "Could not keep the result in the note". The result is shown, but it is not kept
- The figures are saved as materials, like pasted images, so they appear in the materials list. When a re-run replaces the result, the figures of the earlier result that nothing else uses any more are hidden from the materials list (archived, not deleted). A figure used in another note or elsewhere in this one stays where it is. If you undo (⌘Z, Ctrl+Z on Windows) back to the earlier result, its figures still show
- In an older version of the app, a note with a kept result opens read-only with the "saved by a newer version" banner (versions v0.195.0 to v0.218.x; see [Data structure](/data-structure)). Update to edit it. Versions before v0.195.0 do not have that guard, and remove the Python block if you edit and save the note there. A note with a caption on a Python block opens read-only in v0.234.10 and earlier

### Asking AI to write the code {#python-ask-ai}

If you have set up an AI model ([AI setup](/ai-setup)), an **Ask AI** button appears at the top of the block while its code is open.

1. Press **Ask AI**. The chat beside the note opens with a tag above the input box, **Change this Python block** (or **Write this Python block** when there is no code yet). <Badge type="tip" text="Added in v0.234.12 (2026-12-27)" /> In the box, write only what you want, such as "Color the lines by temperature", and send it
2. When the answer comes back, the code goes **into that block as a draft** with a small **AI draft** label. It shows the lines that differ from your current code
3. Press **Use this** to take it, or **Discard** to throw it away. Until you choose, the note does not change, and a draft is not saved
4. **Using a draft does not run it.** Press **Run** yourself when you have read it

Taking a draft is recorded in the note's history as **Adopted AI draft**, with the name of the model that wrote it (from v0.219.0).

![The chat input after pressing Ask AI: the tag "Change this Python block" is open and lists what is sent along (the number of lines of code, the names of tables and columns, and the conditions the code runs under), above an empty box that says "What should change?"](/screenshots/note-python-ask-ai.png)

- The tag holds what goes to the AI with your request: the conditions Python runs under, the block's current code, and the names of the note's tables and their columns. Press it to see them, and **Show the full text** to read the text exactly as it is sent
- This is the chat beside the note, so the note's text (including the values in its tables) is normally sent too
- The code is read when you send, so you can keep editing it after the tag appears
- Press × on the tag to go back to a plain question
- The tag comes off after you send once. To have the same block changed again, press **Ask AI** again
- After sending, the tag under your message shows what was sent that time

You can also ask in the chat directly. A ```` ```python ```` block in an answer has a button, **Add to the note as a Python block** (in a chat with no note open, **Make a note with a Python block**). It is not run either.

### Reading and writing the note's tables <Badge type="tip" text="Added in v0.221.0 (2026-12-15)" /> {#python-tables}

Python can read the tables of the note it is in, and write a result back into a column.

![A table named Dough whose "Baker's %" column was filled in by the Python block below it: the table shows the mark "Baker's % ← Python", and the block shows the code, the printed total and "Writes to Dough.Baker's %"](/screenshots/note-python-tables.png)

```python
import numpy as np

t = tables["Dough"]                # a table, by its name
mass = np.array(t["Mass"])         # a column as a list of numbers: [250.0, 175.0, 5.0]
t["Baker's %"] = mass / mass[0] * 100  # ask to write a column
```

**Reading**

- `tables["table name"]["column name"]` is a list with one value per row. The table name is the one shown above the table (a table without a name is "Table 1", "Table 2", … in the order they appear; running code that uses such a name fixes it as the table's name, so it keeps pointing at the same table)
- A column where at least one cell reads as a number becomes numbers, read the same way as in a [Calculation](#calculations) block (`250 g` is `250.0`); a cell that does not read as a number is `None`. A column with no numbers stays text
- `tables["…"].text["column"]` is the text of the cells as written, `.units["column"]` the unit when every cell of the column has the same one, and `.rows` the row names (the first column). A table is a dict of columns, so `pandas.DataFrame(tables["Dough"])` works
- The tables are **copied when you press Run**. If a table the code read changes afterwards, the kept result says "A table has changed (this result is from the earlier table)" until you run again. Python does not run again by itself
- Tables are passed only to code that contains the word `tables`. Up to 1,000,000 cells and 32 MB of text are passed in total; a table that does not fit is left out, and reading it raises an error that says so

**Writing**

- `tables["table"]["column"] = values` (a list, a numpy array or a pandas Series, one value per row) asks Graphium to write that column. **The first time, the block asks** "Write the result to column “Baker's %” of table “Dough”?" — nothing goes into the table until you press **Write**. After that, each run replaces the column without asking

  ![Under the result of a Python block, the question "Write the result to column “Baker's %” of table “Dough”?" with the buttons Write and Don't write; the column in the table above is still empty](/screenshots/note-python-tables-ask.png)
- The column must already exist in the table. In a table that shows a data file, name a new column instead: the file is not changed, and the column is shown beside it
- The table shows which column Python writes (`Baker's % ← Python`), and that column cannot be edited by hand, like a column a Calculation block writes. The small **×** on "Writes to Dough.Baker's %" under the block stops the writing; the values already in the table stay
- The values are those of **the last run**. Unlike a Calculation block, they do not follow the table: run again after the inputs change
- Give one value per row (a different number is a Python error). If rows are added, removed, renamed or reordered afterwards, the block stops writing that column ("Not writing to …: the table's rows have changed. Run again to write") so the old values are not laid over the wrong rows; the values in the table stay with their rows
- A run that ends in an error writes nothing. Numbers are written with up to 12 significant digits, `None` and NaN as an empty cell. Up to 20 columns, 50,000 rows a column, 2,000 characters a cell and about 200 KB in total can be written
- If two blocks write the same column, only one of them does (a Calculation block first); the other says "Another block writes to …"

**Writing a whole table** {#python-whole-table}

When the result is a table whose rows or columns change from run to run, such as a summary, write the whole table. You do not need to make the table first.

```python
import pandas as pd

t = pd.DataFrame(tables["Bakes"])
summary = t.groupby("Flour")["Rise"].mean().reset_index()
tables["Rise by flour"] = summary    # ask to write the whole table
```

- `tables["name"] = value` takes a pandas DataFrame, a dict of `{column: [values…]}` or a list of dicts. The first column becomes the row names (a DataFrame whose index is not 0, 1, 2… gets its index as the first column)
- If there is no table with that name, the block asks the first time "Put the result below as a new table “…”?". Press **Write** and the table appears right below the block. A name another table already has cannot be used
- If there is a table with that name, it asks "Replace table “…” with this result?". Replacing drops the table's formatting and any column that is not in the result
- Once allowed, each run makes the table match the result. Adding or removing rows does not stop it
- A table written as a whole shows a single **← Python** beside its name and cannot be edited by hand. Under the block, it is one "Writes to … (whole table)"
- Whole tables can hold up to 200,000 cells in all, and about 200 KB of text together with column writes
- Column writes to three or more columns of the same table are also shown as one "Writes to table (N columns)" under the block

### Keeping code to reuse <Badge type="tip" text="Added in v0.232.1 (2026-12-23)" /> {#python-saved-code}

Give code you use often a name, and copy it into other notes.

- **Save**: click **Saved code** at the top right of a Python block. Under **Save this code**, type a name and click **Save**. A description is optional
- **Copy**: open **Saved code** in another note and click the one you want. An empty block is filled in. If the block already has code, the copy goes into a new Python block below, so nothing you wrote is overwritten

Copying does not run the code. Press **Run** when you are ready. Only the name, the description and the code are saved; results stay in the note where you ran them.

A copy is not linked to what you saved. Replacing or deleting the saved code later does not change any note, so past records stay as they were.

Saving under a name you already used replaces the earlier code. The button changes to **Replace** when that will happen. To delete one, click × on the right, then **Delete**.

![Saved code opened in a Python block: one saved entry with its name, description and number of lines, and below it a note that this code is already saved](/screenshots/python-saved-code.png)

To look through everything you saved, click **Python code** in the **Materials** tab of the left sidebar. Search by name, description or code, and click a name to read the whole code.

![Python code in the Materials tab: the name and description on the left, and the opened code on the right with the date it was saved](/screenshots/saved-python-list.png)

You can keep up to 200, each up to 50,000 characters. They are kept in the same place as your notes and are not shared with other people in a shared folder.

### How it is kept safe {#python-safety}

The code runs in a frame that is kept apart from the rest of the app, inside Pyodide. It cannot reach your files, your other notes or the app's data, and it cannot reach anything on the network. Of the note it is in, it receives a copy of the tables when it uses them, and nothing else; it cannot send that copy anywhere. What it asks to write goes only into the columns and tables you allowed. It runs only when you press **Run**. Python and its libraries are downloaded by Graphium itself from the official Pyodide distribution, checked against known hashes, and only after you press **Enable Python** (a library, the first time code uses it). For the protections in detail, see the Python block section of [ARCHITECTURE.md](https://github.com/kumagallium/Graphium/blob/main/docs/ARCHITECTURE.md), and [Security](/security) for the overall picture.

### Python or Calculation {#python-or-calculation}

| | [Calculation](#calculations) | Python |
|---|---|---|
| Good for | A few lines of arithmetic with units — a weighing, a dilution, a yield | Steps, loops, fitting, a library, a figure |
| Updates | Live, as you type | When you press **Run** |
| Units | Carried through the arithmetic (`5 g / 233.19 g/mol`) | Not built in: a number is a number |
| Tables | Reads a table's column or cell and updates when it changes; writes a column and keeps it up to date | Reads the note's tables when you press **Run** and can write a column (the values of the last run) |
| Result | Values kept in the block | Text and figures kept in the note |

## Inserting media

**Image**, **Video**, **Audio**, and **Document** all open the same picker: choose **Upload from file** for something new, or select a material you have already imported. The **Insert as** switch controls the result — **Embed** ("Expand the content inline in the note") or **Link** ("Insert as an @link (content stays collapsed)"). Everything you upload also lands in the material library — see [Materials & citations](/materials-and-citations). To look at an image closely, double-click it — it opens in the full view, and closing it returns you to the note (or select it and use **Open beside** in the toolbar for the side peek, with the material's details and the notes that use it); see [Reading materials](/materials-and-citations#reading-materials-side-peek-and-reader-view).

![The Select Images picker opened from the slash menu over a note, with a search box, the Insert as Embed / Link switch, an Upload from file button, and two existing images (proofed-dough.png, oven-panel.png).](/screenshots/media-picker.png)

<Badge type="tip" text="Added in v0.84.0 (2026-09-30)" /> A newly inserted image is kept to about half the window height, keeping its proportions, so a single tall or square picture never pushes the text around it off screen. A tall image therefore appears narrower than the text column. Hover an image and drag the handle on its left or right edge to resize it: once you have set a size yourself, the height limit no longer applies and you can enlarge the image up to the full width of the text. When a note is printed or saved as PDF, images are limited to a fixed height that fits the page instead.

To describe an image, select it and press **Add caption** at its bottom edge, then type in place. Enter closes the field and Shift + Enter starts a new line. Click a caption to edit it.

Captions are set the way figures are in a paper: a single line is centered under the figure, and longer text is aligned to the left. Captions of charts and Python results look the same. Figures are not numbered automatically. If you type the number yourself, as in "Figure 1. The crumb after baking", only the number is set in bold.

Select an image and the toolbar shows the actions you use most. Alignment, caption, name, replace, download, and delete are under **More** (…) at the right end.

### Annotating an image <Badge type="tip" text="Added in v0.215.0 (2026-12-09)" /> {#annotating-an-image}

You can draw text, arrows, rectangles and ellipses on top of an image — to point at a particular grain in a photo or a particular peak in a figure.

1. Select the image and press **Annotate** (the pencil icon) in the toolbar.
2. Pick a tool and a color in the small toolbar above the image, then drag over the image. For text, click where it should go, type, and press Enter.
3. Click anything you have drawn to select it. Drag to move it, drag a corner handle to resize it, and press Delete to remove it.
4. Press **Done** (the check icon), or Esc twice, to finish.

![The annotation toolbar (select, text, arrow, rectangle, ellipse, six colors, fill, style, undo, delete, Done) above a photo of a bread crumb. A vermillion arrow labelled "Large air pocket" points at the biggest air pocket, a lightly filled orange ellipse circles another one, and a white rectangle marks the thick crust, with "Crust" in black on a white box below it.](/screenshots/image-annotations.png)

Lines are thin and drawn without outlines, so the result can go straight into a paper figure. The six colors — vermillion, orange, blue, bluish green, black and white — come from the Okabe–Ito palette, which stays distinguishable for readers with color vision deficiencies. Use white on dark images. The **Fill** button next to the colors cycles each time you press it:

- Rectangles and ellipses: outline only → light fill → solid fill. A light fill lets the image show through, so marking a region does not hide what is in it. A solid fill can cover text burned into the image.
- Text: no background → white box → black box, for labels such as element names on elemental maps or panel letters like "(a)". Text the same color as its box is switched to the opposite color automatically.

<Badge type="tip" text="Added in v0.218.0 (2026-12-11)" /> The **Scale bar** tool (the ruler icon) adds a bar with its length written above it, such as "500 nm". Click where the bar's left end should go, then enter the **Image width** (the real width of the whole image, with its unit) and the **Bar length**; the bar length is suggested for you, and a second bar on the same image reuses the width you already entered. Press Enter to place it, or Esc to cancel. The width is needed because the bar is drawn as a share of the image width, so it stays correct when the image is resized. Drag a scale bar to move it, double-click it to change the numbers, and use the Fill button to put a white or black box behind its text.

If the image already has an instrument scale bar, keep the Scale bar tool selected and drag from one end of that bar to the other. Type its length (for example, 5 and µm) into **Traced length**, and the image width is calculated for you. If you already know the width, just click and enter **Image width** as before.

**Style** opens a small panel. Each row is a choice of two or three steps, so sizes and weights stay consistent within one figure.

| Row | Choices | Applies to |
|---|---|---|
| Text size | S, M, L | Text |
| Line weight | Thin, normal, bold | Arrows, rectangles, ellipses |
| Arrow | One-way, two-way, line only | Arrows (two-way works for dimensions such as "→ 20 nm ←") |
| Line | Solid, dashed | Arrows, rectangles, ellipses |

Color, fill and style change the selected annotation, if any, and also apply to the next one you draw. With nothing selected, they apply only to the next one.

![The style panel open below the annotation toolbar, with four rows: Text size (S, M, L), Line weight (thin, normal, bold), Arrow (one-way, two-way, line only) and Line (solid, dashed).](/screenshots/image-annotations-style.png)

To take back a mistake, press **Undo** (the curved arrow in the toolbar) or ⌘Z (Ctrl+Z on Windows); ⌘⇧Z redoes it. Undo covers what you did while annotating.

The image itself is not changed: the annotations are saved in the note, separately from the image. Their positions are kept as fractions of the image's size, so they stay in place when you resize the image. To change them later, select the image again and press **Edit annotations**.

Annotations belong to the image block in this note. Pasting the same image into another note does not carry them over, so each note can annotate it differently. They are not shown on the material itself, in the full view you open by double-clicking the image, or in the material side peek.

<Badge type="tip" text="Added in v0.218.0 (2026-12-11)" /> When you print the note or export it to PDF or Word, the annotations are drawn over the image. In Word the image is placed with the annotations burned in. Markdown is a text-only format, so annotations are not included there.

<Badge type="tip" text="Added in v0.218.0 (2026-12-11)" /> The note list search also looks at the text of annotations, including the text annotations on charts. A row found only through an annotation shows a small "annotation" badge.

Charts take annotations too, with the same toolbar; on a chart they stay with the data and are included in exports. See [Charts](#the-time-series-table-and-charts).

### Writing by hand <Badge type="tip" text="Added in v0.225.0 (2026-12-21)" /> {#handwriting}

Open a handwriting space inside the note and write with a pen, a finger or the mouse. Press **Done** and the space becomes an image, which also goes into your materials.

![A handwriting space open in the note, below the line "Crumb is open near the crust." The toolbar on top has Pen, Eraser, three colors, two thicknesses, Undo, Redo, a shrink-the-paper button, an expand button and Done. The paper below has a drawing of a bread cross-section, an oval with small circles for air pockets, and a red arrow pointing to two wavy lines that stand in for text.](/screenshots/handwriting-space.png)

**Opening it**

- **Handwriting** in the slash menu ("Open a space in the note to write with a pen or finger"). It goes right below the line with the cursor.
- The pen button in the circle at the bottom right (**Handwriting (open a space to write in the note)**). It goes below the line with the cursor, or at the end if you have not put the cursor in the note. This button is listed on touch devices, and on a computer where you have written with a pen at least once.

**Tools in the space**

- **Pen** and **Eraser (removes the strokes you touch)**.
- **Color**: black, red, blue.
- **Thickness**: fine, bold.
- **Undo** and **Redo**.
- **Shrink the paper to write wider**: the paper shrinks so you can write wider in the same space. Pinching with two fingers shrinks it the same way. Press again (**Bring the paper back up**) to restore it.
- **Expand to the full screen**: the space fills the screen. **Back into the note** returns it.
- Drag the bottom edge to **change the height**. The next space opens at the height you chose last.

**Pen and finger**

- Once you have used a pen such as Apple Pencil on a device, the pen writes and a finger scrolls the note. A resting palm leaves no mark.
- To write with a finger on such a device (for example when you left the pen behind), turn on **Write with a finger** in the space's tools. While it is on, a finger writes and two fingers scroll the note. It turns off by itself when you write with the pen. The button does not appear on a device where a pen has never been used; a finger already writes there.
- On a device where no pen has been used yet, a finger or the mouse can write too.

**Write on it again**

Select a handwriting image and **Write on it again** appears in the toolbar. Press it to return to a space with the strokes. The stroke data is kept inside the image, and the image file stays in your materials. **Write on it again** may not appear on images made before this feature, or images re-saved by another tool. When you finish, the caption, display width and annotations of the image are still on it. If your additions make the drawing cover a larger area, annotations may shift.

**Turning it into text**

Select a finished handwriting image and open **More** (…) at the right end of the toolbar to find **Turn into text (AI reads it; you check before it goes below)**. Press it and the AI reads the image, then a screen opens for you to check the transcription. When you add it, the text goes right below the image, and the image stays, folded. The button appears when an [AI model](/ai-setup) is connected. To bring in a photo of notes written on paper, use **Import handwriting** in [Bringing handwritten notes on paper into steps](/labels-and-provenance#paper-notes).

**Tools in the circle at the bottom right**

While a note is open, the writing tools gather in a circle with a toolbox icon at the bottom right of the screen, in the same place on a computer and on an iPad. Press it to list **Handwriting**, **Add a photo**, **Import handwriting**, **Write by voice**, **Add from a recording…** and **Insert a block**. Each icon has a short name under it: **Handwriting**, **Photo**, **Read paper**, **Voice**, **From audio** and **Blocks**. **Insert a block** opens the same list as `/`. On a computer with only a mouse, **Handwriting** is not listed. Once you have written with a pen from the slash menu, it is listed from then on. On a touch device, while the keyboard is up, the circle sits at the right end of the formatting bar just above it; press it to list the tools. **Import handwriting**, **Write by voice** and **Add from a recording…** appear only when they are available. **Write a memo** also sits at the left end, behind a divider. On screens with no note open, the same circle is the [entry for adding memos and materials](/materials-and-citations#add-from-any-screen).

## Templates

**Template** opens the **Insert Template** modal with two built-in layouts:

| Template | What you get |
|---|---|
| **Plan Template** | "Comparison plan with a table where each item has its own detail note" |
| **Operation Template** | "Per-item record with PROV-labeled steps and prev-step linking" |

The modal is searchable and lists each template's **Source** (**Official** or **Mine**) and **Tags**. The two templates are designed as a pair: plan the comparison in one note, then generate an Operation note per row of its table.

![The Insert Template modal with the Plan and Operation templates](/screenshots/template-picker.png)

<Badge type="tip" text="Added in v0.88.0 (2026-10-09)" /> To keep a page as your own template, open the note's **⋯** menu and choose **Save as template**, then give it a name and an optional description. It is stored in your current storage, so no shared folder is needed. Your templates appear in the same table, after the built-in ones and before the team's, marked **Mine** in the Source column; selecting one inserts it into the current note. Hover a row to show **Rename** and **Delete** at its right edge: rename in place (Enter to confirm, Esc to cancel), and delete asks for confirmation first. On touch devices these buttons are always visible.

<Badge type="tip" text="Added in v0.100.0 (2026-10-28)" /> To change what one of your templates contains, hover its row and choose **Edit contents**. The template opens in the main area in the same editor as a note, under a bar that reads **Editing template**, so steps, labels, tables and images are edited the way you edit a note. Changes are saved automatically, and no note is created. Choose **Done** to go back to where you were (the template list, if you opened it from there), or **Revert changes** to return the template to what it contained when you opened it. Notes you already made from the template stay as they are; the change applies the next time you use it.

![A personal template open for editing, with the Editing template bar, Revert changes and Done](/screenshots/template-edit.png)

A template can also start a **new note** instead of being inserted into the one you have open. In the left nav, open the **▾** next to **+ Note** and choose **From a template…**: built-in, your own and your team's templates are listed together. Selecting one creates a new note from its contents and opens it. A note made from one of your own or your team's templates takes the template's name as its title; a note made from a built-in template (**Plan Template** or **Operation Template**) starts with the same title as a blank note, **New note**. The built-in templates have no heading for the title in the body, so write the title in the note's title field. The note keeps a record of which template it came from. Creating a note from a personal template does not carry over a step's linked attributes (such as who ran it and its status). <Badge type="tip" text="Added in v0.109.2 (2026-11-02)" /> A new note from the **Plan template** starts out as a [Plan note](#folders), so the rows of its table become operations. <Badge type="tip" text="Changed in v0.154.0 (2026-11-22)" /> It is no longer filed in a **Plan** folder.

If your team has a shared folder set up, pages your teammates have shared as templates appear as more rows in the same table, after the built-in ones, marked with a **Team** badge in the Source column — see [Storage & sync](/storage-and-sync#sharing-notes-with-your-team). <Badge type="tip" text="Added in v0.54.0 (2026-09-04)" />

### The template list <Badge type="tip" text="Added in v0.124.0 (2026-11-06)" /> {#the-template-list}

**Templates** at the top of the left nav's **Notes** tab lists every template in one table: built-in, your own and the ones in shared folders. Each row shows its type, where it lives, the note it was made from, how many notes you have made from it, and when it was last updated. Sort by a column, search by name, or narrow the list to one type. A row's **⋯** menu starts a new note from it, opens the source note or the notes made from it, and, for your own templates, edits, renames, shares or deletes it. For a template someone else shared, only the title of its source note is shown, because that note lives on their computer. A template remembers its source note from the time you save or share it, so older templates show "Not recorded".

![The template list: one table with built-in, your own and shared templates. Columns show the type, where each one lives (this computer, a shared folder named bakery-share, or Graphium), the note it came from, how many notes used it, and when it was last updated; Import from file sits at the top right.](/screenshots/template-list.png)

Click a row (or its name) to look inside the template. It opens read-only in a side peek, the way a note opens from the notes list, so you see its steps, labels and tables as a new note would get them while the list stays in view. ↑ and ↓ move the peek to the previous or next template. Above the contents:

- **Edit** (your own templates) opens the template in the editor described above. **Done** brings you back to the list.
- **Duplicate and edit** (built-in and shared templates) copies it into your own templates, with its images and PDFs, and opens the copy for editing. The original stays as it was.
- **New note from this template** starts a note from it.

The expand button at the top of the peek opens a built-in or shared template full-screen, with the same actions, or one of your own in the editor.

To hand a template to someone who cannot read your shared folder, choose **Export to file** in the row's **⋯** menu. It writes one `.graphium-template` file, with the images and PDFs inside it (up to 25 MB in total), that you can attach to an email. The other person chooses **Import from file** at the top of the list; it is saved as one of their own templates, and a name that already exists gets "（2）" added. The file does not include the title of the note the template was made from. When you share a template with your team, a checkbox in the dialog (on by default) lets you leave that title out.

### Reusing a calculation table {#reusing-a-calculation-table}

A calculation you redo every time with different inputs — weighing out reagents, a dilution series, unit conversions for a run sheet — can be kept as a template, with the table and the formula wired together.

1. Write the table with the inputs, and the formula in a [**Calculation**](#calculations) block that reads them. To work out amounts from equivalents, for example, a table named *Reagents* (**Name this table** in the ⠿ menu) with the columns *Reagent*, *Molar mass* and *Equiv.*, and:
   ```
   n0  = 2 mmol
   mol = n0 * col("Reagents", "Equiv.")
   ```
2. Send `mol` back into the table with **⇥** ([Adding a computed column](#adding-a-computed-column) works the same way for a regular table). The table gains a *mol* column that follows the inputs.
3. Optionally put the table and the calculation inside a **Step**, together with the procedure text.
4. Choose **Save as template** in the note's **⋯** menu.

When you insert the template into a note, the calculation writes into the table that was inserted with it, not into the one you saved the template from. The same holds when you duplicate the blocks, or copy and paste the table and the calculation together.

A calculation reads tables by their name (`"Reagents"` above, or an automatic *Table 1*). If the note you insert into already has a table of the same name, the calculation reads the first one. Insert into a new note, or give the tables different names.

### Writing a reference row and filling the others by calculation <Badge type="tip" text="Added in v0.102.1 (2026-10-29)" /> {#filling-rows-from-a-reference-row}

Stoichiometry tables and baker's-percentage recipes are built around one reference row. You write the amount you actually weighed in that row, and work the other rows out from it. In a spreadsheet, you would type a value in the first row and put formulas in the rows below it.

In a Calculation block, read the reference value with [`cell()`](#reading-one-cell) and send the result back into the same column.

```
n0 = cell("Recipe", "Flour", "Weight") / cell("Recipe", "Flour", "Ratio")
m  = n0 * col("Recipe", "Ratio")
```

Send `m` into the *Weight* column with **⇥**. The *Flour* row keeps the value you wrote, and the other rows fill in by calculation. When you change the reference value, the other rows follow.

- **Only the cells the formula reads with `cell()` are kept.** If the formula reads the whole column with `col()`, you still can't send results back into that column. Sent into a different column, the result fills every row.
- **If the computed value for the reference row differs from the table, that line of the Calculation block shows ⚠.** The reference row is never written, so the difference doesn't show in the table. It means the formula doesn't reproduce the reference (for example, the reference row's equivalent isn't 1 and the formula doesn't divide by it), so check the formula. Tiny floating-point differences don't trigger it.
- **Cells filled by a calculation carry a small calculator mark in a corner of the cell.** A cell without the mark holds a value someone typed. The table alone shows which row is the reference.
- This doesn't work for computed columns of a data table (an imported CSV). Write the reference value in a regular table.

## Working with tables <Badge type="tip" text="Added in v0.48.0 (2026-08-31)" /> {#tables}

Everything below applies to any table in a note, whatever it started as.

### How a table looks <Badge type="tip" text="Changed in v0.224.1 (2026-12-21)" /> {#table-look}

A table is drawn the way tables usually are in papers: a heavy line above and below, a thin line under the first row, and no other lines. The first row is bold.

On screen, a faint grid shows where each cell is, so you can still resize columns and select cells. The faint grid is not printed. A PDF and a Word export carry only the three lines.

Columns of numbers are aligned to the right so the digits line up <Badge type="tip" text="Added in v0.224.3 (2026-12-21)" />. A number may carry a unit (`500 g`) or an error (`8.2 ± 0.1 cm`). A column of dates, or one with any text in it, stays on the left. So does a column with only one number, and any table with merged cells. If you choose an alignment for a cell yourself, your choice wins.

A PDF and a Word export print the name shown above a table right above it <Badge type="tip" text="Added in v0.224.3 (2026-12-21)" />. A table you have not named is printed as "Table 1", "Table 2", just as on screen. That number counts only the tables without a name. To number tables as a paper does, give every table a name that includes its number, such as "Table 1. Dough formula".

In Word, a table that runs onto the next page repeats its heading row at the top of that page <Badge type="tip" text="Added in v0.224.4 (2026-12-21)" />.

A table wider than the note scrolls sideways. The leftmost column stays in place while you scroll, so you can still tell which row is which, as with frozen panes in a spreadsheet. To see more columns at once, make the note [full width](#readable-line-width) or [expand the table](#expanding-a-table).

### Expanding a table {#expanding-a-table}

A table with more rows than fit comfortably in the note has an **Expand** button above it. It opens the table on its own over the page, with the header row pinned while you scroll, and the row and column count in the corner ("12 rows × 5 columns"). Close it with the ✕, the background, or `Esc`.

### Sorting

Click a column header in the expanded view to sort by it: ascending, then descending, then back to the order you typed. Which one you get depends on where the table lives, and the hint under the title says which:

| Hint | What sorting does |
|---|---|
| "Click a column header to sort — the table itself is not changed" | Sorts your view only. The note keeps the order you recorded. |
| "Click a column header to sort the table itself — undo to revert" | Rewrites the row order in the note. `⌘Z` puts it back. |

To sort the table in place without opening it, use the column handle (⋮⋮) menu: **Sort ascending** and **Sort descending** sit at the bottom. Both are ordinary edits, so undo works.

A column is read as numbers when most of its filled cells are numeric; the rest sort as text. Blank cells always go last, and rows that tie keep their original order.

### Data files and images inside cells

A cell can hold more than text. Type `@` in a cell to insert a material from your library: a `.csv`, `.txt`, or `.dat` file appears as a link you can click to preview, and an image appears inline in the cell. That way a measurement, the raw file it came from, and a photo of the sample sit in one row instead of scattered around the note.

### Long imported tables

A table brought in from a measurement file shows its first rows with the rest folded away, and a **Show 240 more rows** button underneath. Once expanded, the row count in the caption ("263 rows") folds it back.

## Tables with a note per row {#the-index-table}

A table with a note per row is a table built for managing a list of samples, runs, or items, where each row can own a note. There is no separate block for it: open the handle (the ⋮⋮ above the column) of a table's **first column** and turn on **Link rows to notes** under **Column attributes**. Only the first column has this item, because the first column names each row. The linked column stays on the left: its handle cannot be dragged, and if you drop another column in front of it, the linked column returns to the first position. It is shown in bold on a light green shade, since it names each row, and a small badge next to the table name shows which column links to notes (a date/time column gets a badge too). If the first column has no heading yet, it is named **Name**. Pressing it again turns it off (it shows a check while on), which removes the row-to-note links (the notes themselves are untouched). Once it is on, each row can own a note:

- Fill the first column, then click the row's icon ("Create note for A-01") to generate a linked note for that row. An empty first column shows "Enter the note title in the first column" instead.
- <Badge type="tip" text="Added in v0.156.2 (2026-11-24)" /> The note made from a row goes into the same [folders](#folders) as the note with the table, so the notes made from a project's plan stay in the project's folder. You can change its folders afterwards.
- Typing `@` inside a row's first column links the row to an existing note instead.
- Linked rows offer **Open note** and **Open beside** — the side peek opens the row's note next to the current one, so you can update a run without leaving the plan.
- In a note opened in the side peek, you can also give a table a note per row, create a note from a row's icon, and link a row to an existing note by typing `@`. Either way, the row's note is linked to the note shown in the peek, and the peek stays on the table instead of switching to the row's note — click the row's name to open it there.

Such a table is an ordinary table with the row-to-note behavior switched on, so any existing table can become one (and stop being one) at any time.

![The column handle menu with its Column, Sort, Calculate and Column attributes sections; Link rows to notes is checked and Fill in the date/time automatically is dimmed](/screenshots/table-column-attributes.png)

In a [Plan note](#folders) <Badge type="tip" text="Added in v0.74.0 (2026-09-15)" />, the notes created from a table's rows are **Operation notes**, and they show up as a chain of operations in the right panel's Steps tab — see [Step blocks](/labels-and-provenance#step-blocks). The row order in the table is just the order you typed them in, not the chain: the connections come from each operation note's own steps choosing another operation's output as an input. A plan's table can also carry an **Input from** column: writing other rows' names into a row's cell (comma-separated) declares planned lines in that Operations graph — see [The provenance graph panel](/labels-and-provenance#the-provenance-graph-panel).

![A table with a note per row, with Batch and Condition columns](/screenshots/index-table.png)

## Columns with choices <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> {#select-columns}

A column that repeats the same few words, such as a category or a status, can offer them as a list. The wording stays the same, so sorting and totals do not split one thing into two. Open the handle of the column (the ⋮⋮ above it) and turn on **Choose from a list** under **Column attributes**. The values already written in the column become the first choices.

- Click a cell and the choices appear under it. Typing narrows them down. Click one, or move to it with ↓ and press Enter. Esc closes the list.
- You can still write a value that is not on the list. Press **Add "…" to the choices** to put it on the list.
- **Edit choices** at the bottom opens the list, where you can add, rename, move and remove choices. Pasting several lines, such as a column from Excel, adds them all at once. Editing the list does not change what is already written in the cells.
- The choices follow the column when you rename its heading, and they are kept when you save the table as a template.
- Press the same item again to turn it off. The list is removed; what is written in the cells stays.
- It cannot be combined with the automatic date/time on the same column.

![An ingredients table with the choices Flour, Dairy, Leavening and Other, and Edit choices, under an empty Category cell](/screenshots/table-select-column.png)

## Protecting columns <Badge type="tip" text="Added in v0.106.0 (2026-10-30)" /> {#protecting-columns}

To keep a column from being changed by accident, open the handle of any column (the ⋮⋮ above it) and turn on **Protect** under **Column attributes**. Any column can be protected — one with an empty heading is named first (**Column 2** and so on) — and a lock badge with the column name appears next to the table name. Pressing it again turns it off, after asking you to confirm. Protected cells carry faint diagonal lines (on screen only, not in print or PDF), so you can see which cells you cannot type into without hovering, and a protected column's heading shows a small lock.

- **What stops:** typing into the cells that already exist in that column, renaming its heading, and deleting the column. Cells are greyed out with a "not allowed" pointer, and the lock badge flashes briefly when an edit is blocked.
- **What still works:** adding, deleting, and reordering rows; adding and reordering other columns; and deleting the whole table. A new row's cell in a protected column starts empty and stays that way. Undo works too.
- **Calculated cells are protected automatically.** The cells a calculation writes into a table (the ones with the small calculator mark) cannot be edited by hand, and neither can the heading of the column they are in. A cell you typed in yourself, such as a reference row, stays editable.
- A table saved as a template keeps its protected columns, and anyone who inserts the template can turn the protection off. It guards against slips; it is not a lock that keeps other people out.

![A dough table with a protected Ratio column, faint diagonal lines on protected cells, calculator marks on the calculated Weight cells, and a lock badge by the table name; below it, the calculation that fills the Weight column](/screenshots/table-protected-columns.png)

## Date/time columns and charts <Badge type="tip" text="Added in v0.34.0 (2026-08-13)" /> {#the-time-series-table-and-charts}

A table with a date/time column is for recurring, time-stamped records — a headache diary, a growth log, a daily measurement. It is an ordinary table with one column that fills in the date and time: open the handle of any column (the ⋮⋮ above it) and turn on **Fill in the date/time automatically** under **Column attributes** (press it again to turn it off). If the column heading is empty, "Date/time" is filled in as the heading. After that, add rows the way you add rows to any table (the + strip under the table, or pasting), and the current date and time is filled into that column automatically. There is no special button.

The timestamp is ordinary cell text. You can edit it afterwards (recording last night's episode the next morning is fine), and because the whole thing is a standard table, it exports to Markdown and PDF unchanged.

Any table can be named from the drag-handle (⠿) menu — "**Name this table**" — and the name appears above it, where a caption belongs. Charts use it as the reference label. Tables with a date/time column fall back to an automatic *Table 1*, *Table 2*, … in document order when they have no name of their own; other tables simply show nothing until you name them. Clear the name to remove it.

![A named table with a date/time column and auto-filled date/time cells](/screenshots/time-series-table.png)

Turning **Fill in the date/time automatically** off in the same place stops it. A table has one such column, so choosing another column moves it there. Only the newly added rows are stamped; rows that were already there are left as they are. Renaming the date/time column's heading keeps the behavior on that column, and deleting the column switches it off.

### One table, notes and dates <Badge type="tip" text="Added in v0.105.0 (2026-10-30)" /> {#notes-and-dates}

One table can have both a note per row and a date/time column — for example, one row per experiment toward a goal such as raising a yield, with the experiment name in the first column (each row opening its own note) and the date filled in another column as you add rows. The two behaviors cannot share a column, though: the first column names each row, and a timestamp there would become the note's title. While the first column links rows to notes, "Fill in the date/time automatically" is greyed out there; while it fills in the date and time, "Link rows to notes" is greyed out. Choose another column for the date and time.

**Chart** turns any table in the note into a graph, drawn in a publication style — a framed plot area with inward ticks, axis labels, and an A-series (√2:1) aspect ratio — so the figure looks at home in academic writing. In narrow places such as the side peek, the chart puts readable ticks first: it tightens its margins, thins out the ticks, and keeps enough height for the plot, so it can come out taller than its aspect ratio. The same happens at full width when a wide ratio (4:1, 5:1) or panels split into rows would leave the plot too short to read: the chart grows taller until the tick labels, the axis name and the names of offset rows fit, while a chart that already has room keeps its ratio.

<Badge type="tip" text="Added in v0.87.6 (2026-10-08)" /> To make a chart smaller, hover it and drag the handle on its left or right edge, as you would with an image. The height follows, keeping the aspect ratio, and the caption narrows with it. The width is kept as a share of the text column, so the chart stays the same proportion on an A4 sheet and in the flowing layout, and it prints at that size. Double-click a handle to return to the full width.

![Two tables with date/time columns overlaid in one chart: pain on the left axis, pressure on the right](/screenshots/chart-dual-axis.png)

#### Editing on the chart itself <Badge type="tip" text="Added in v0.234.10 (2026-12-26)" /> {#editing-on-the-chart}

The things you change most often can be edited right on the chart, without opening Settings. Click what you want to change and a small window opens beside it. Changes show in the chart as you make them. Press **Enter** or **Esc**, or click outside the window, to close it.

| Click | What you can change |
|---|---|
| An axis label | Its text, including LaTeX markup |
| The numbers along an axis | The range (minimum and maximum) and the log scale. If the axis shows no label, you can write one here too |
| A point, line, bar or box, or a name in the legend | The display label, color, marker shape and fitted line. What appears depends on the chart type |
| The caption | Its text. If there is none yet, hover the chart (on a touch device, tap it) and click **Add caption** at the bottom right |

![A point of a scatter chart has been clicked. The Series settings window beside it offers the display label, color, marker shape and fitted line, and the fitted line is drawn in the chart](/screenshots/chart-quick-edit.png)

- **More settings** in the window opens the Settings panel on the tab for what you clicked.
- **Hide for now**, in the window opened from a legend name, takes that series out of the chart so you can compare the rest. It is not saved, and the series comes back when the chart is redrawn.
- An axis of category names, and the X axis of a histogram or box plot, has no range to set.

Insert it, pick a table, and open **Settings** in the top-right corner. The panel has three tabs:

- **Type & Series** — the chart type (**Line**, **Bar**, **Scatter**, **Histogram** — the distribution of a numeric column — or **Box plot**) and the **Data** that feeds it. Data is laid out source first <Badge type="tip" text="Added in v0.94.15 (2026-10-23)" />: each **source** — a table in the note, picked by caption (e.g. *Table 1*), the [results of a calculation](#chart-from-calculation), or a data asset — is a card showing its name and size (*4 columns · 3 rows*), and the series drawn from it sit inside that card. **+ Add series** in a card lists that source's numeric columns (columns already plotted are ticked); **+ Add data source** at the bottom adds another table or data asset and proposes a series for each numeric column — up to eight; for a wider file the card says how many more columns **+ Add series** can still add. The ⇄ button on a card moves all of its series to another source (columns with the same name are kept), and × removes the source with its series. A series is the unit that knows how it is drawn: expand one to set its display label, its X/Y columns, its own chart type (mix a bar series into a line chart), which Y axis it belongs to, and its **Style**. Series can point at **different tables**, so two logs can be overlaid on one figure, and assigning a series to the **right** axis gives it its own scale: pain 0–10 on the left, pressure around 1000 hPa on the right.
  - On a category axis (text on X, for example), rows with the same name are drawn as separate items, one per row; when you overlay tables, the first occurrences line up, then the second, and so on.
  - When columns share a heading, the second and later ones are called `k (2)`, `k (3)`. For a layout such as `T, k, T, k`, each suggested series uses the X of its own pair.
  - **Pick a data asset…** <Badge type="tip" text="Added in v0.38.0 (2026-08-17)" /> — a series can also draw from a **data asset**: a `.csv` / `.txt` / `.dat` file already in your assets, or one you pick from disk, without pasting its table into the note. Choose **Pick a data asset…** from **+ Add data source** (or from a card's ⇄ to switch an existing source to a file). The picker shows what is inside each file <Badge type="tip" text="Added in v0.94.15 (2026-10-23)" /> — its columns, its number of rows and small overlaid lines of up to four numeric columns, each in the colour of its column name and plotted against the X column, with peaks kept — so files with similar names can be told apart; files in which no numeric column was found are folded away under a count and can be shown again (fixing the header row or delimiter on the next screen sometimes makes them usable). Pick the file, confirm how it is read on the import screen (**Use in chart**), and the series draws from the file. An empty chart block offers the same **Pick a data asset…** beside the table names. This is how a past measurement or a reference pattern is overlaid on a figure in another note: today's XRD scan stays a table in today's note, last week's sample and the literature pattern come straight from the asset library. The file itself stays the source of truth — the block remembers only which asset and how it was read — a material that is only in the [Trash](/storage-and-sync#archive-and-trash) keeps its file, so the series still draws; once it is deleted permanently, the series shows *(asset not found)*.
  - **Style** <Badge type="tip" text="Added in v0.36.0 (2026-08-14)" /> — besides the color: line type (solid, dashed, dotted), line width, marker visibility, shape (circle, square, triangle, diamond, each also hollow) and size, and bar width. For a figure that will be printed in black and white, this is how series stay distinguishable without relying on color. Bar width also has **Line** <Badge type="tip" text="Added in v0.189.0 (2026-12-03)" />: a bar as thin as a line, for data that is only positions and heights (a peak list, for example). Put it in the same chart as a curve to compare positions.
  - **Line drawing** <Badge type="tip" text="Added in v0.184.0 (2026-12-02)" /> — for a line series, Style also has these.
    - **Connect by**: **X order** (the default) draws the line from the smallest X up. **Row order** draws it in the order the rows are written in the table, so a line that goes back and forth, or a loop, can be drawn.
    - **Step**: joins the points at right angles, like stairs.
    - **Fill under line**: lightly fills between the line and the axis. It has no effect while Offset is on.
  - **Error** <Badge type="tip" text="Added in v0.184.0 (2026-12-02)" /> — a field in the series row. Pick a numeric column that is not used for X or Y, and each point gets a ± error bar. Only symmetric errors are supported: the bar extends by the same length up and down. It applies to line, scatter and unstacked bar series, not to histograms or stacked bars. A series that is not thinned out (for example on a category axis) gets no error bars once it has more than 4,000 points, and a line under the figure says "Error bars are not drawn for series with many points".
    ![A line chart of dough height in mm against time in min, each point with a vertical error bar for the standard deviation](/screenshots/chart-error-bars.png)
  - **Fitted line** <Badge type="tip" text="Added in v0.191.0 (2026-12-04)" /> — a switch in the Style of a line or scatter series. It draws a least-squares straight line through the series, dashed in the series color, and writes its equation and R² in the empty corner above the line, such as `y = 0.054x + 3.11 (R² = 0.999)`. The line is fitted the way the figure is drawn: on a log axis it fits log₁₀ of the values, so the line is straight on screen and the equation says so (`log₁₀y = …`). It is drawn only when the X axis is numeric, not with Offset, and needs at least two usable points: cells that are not numbers are left out, and on a log axis so are values at 0 or below. The fitted line does not appear in the legend or the tooltip.

  - **Box plot** <Badge type="tip" text="Added in v0.197.0 (2026-12-06)" /> — a chart type for comparing how values spread, such as repeated measurements under several conditions. Each box is drawn from the values in a series' Y column. The box runs from the first quartile (Q1) to the third (Q3) with a line at the median. The whiskers reach the furthest value that lies no more than 1.5 times the box's height (Q3 − Q1) below Q1 or above Q3; values beyond that are drawn as small circles (outliers). Quartiles are interpolated between values, as Excel's `QUARTILE.INC` does.
    - In a box plot, the series row has **Group** where X would be. Pick a column and the values are split into one box per value of that column. Rows whose cell in that column is empty are left out. With **None (one box from all values)**, the series becomes one box, named after the series.
    - When several series use a Group, their boxes sit side by side at each group in the series' colors, with a legend. When no series uses a Group, each series is one box on the X axis and there is no legend.
    - Hover a box to see n, the upper whisker, Q3, the median, Q1 and the lower whisker; hover an outlier to see its value.
    - Settings that don't apply to a box plot are hidden: the X axis scale type and its min/max, the right Y axis, the **Error** column, a series' own chart type, **Offset**, **Log scale** and **Equal scale on both axes**. Marks and panels work as in other charts.

    ![A box plot of loaf height in cm for three flours — bread flour, all-purpose flour and whole wheat — with a red box for Oven A and a blue box for Oven B at each flour, and two outliers drawn as small circles](/screenshots/chart-box-plot.png)
    ![The Group field of a box plot series set to the flour column, with the hint "Splits the values into one box per value of this column. With several series, boxes sit side by side in their colors"](/screenshots/chart-box-group.png)

  - **Panels** <Badge type="tip" text="Added in v0.71.0 (2026-09-11)" /> — right under the chart type, above Offset. Splits one figure into a grid of up to 4 × 4 panels and assigns each series to one of them (a series' own **Panel** field sits in its settings). Where Offset stacks spectra inside a single frame and gives up the y-axis values to do it, panels keep each plot's own y axis — which is how four different quantities (σ, S, PF, κ against temperature) go into one figure. **Join panels vertically** / **horizontally** presses the panels in that direction flush against each other and shares that axis: the range is unified across them and only the outer panel carries its ticks and axis name. Nothing is inferred from your data — panels stay independent until you join them. Axis names and ranges belong to each panel (pick the panel at the top of the **Axes** tab; the tick kind and Advanced settings are marked **(all panels)** and apply to every one), and the chosen panel is the same one Offset and the legend's panel corner edit; a joined direction shares one setting, since both panels are drawn against the same axis. When every panel ends up with the same y-axis name, it is drawn once down the left side instead of repeated. Offset is per panel too, so one panel can stack reference patterns while the panel below keeps absolute counts. Tick styling stays common to the whole figure.

  - **Offset** <Badge type="tip" text="Added in v0.36.0 (2026-08-14)" /> — right under the chart type. This is the figure spectra are compared in: a measurement and its reference patterns offset vertically inside one frame, as XRD work is usually shown. Turning it on removes the Y-axis ticks — a row's height is a position for comparison, not an absolute intensity. Choose how heights are **normalized** (max to 1, or raw values), the **gap** between rows, the **order** (first at the bottom or the top), and where **row labels** go (in the figure or in the legend). Named in the figure, the corner each name sits in is set under Appearance <Badge type="tip" text="Added in v0.37.2 (2026-08-16)" />. Individual series can be nudged under **Offset adjustments** with **scale** and **row position**. Placing separate chart blocks side by side cannot produce this figure — each one repeats its own padding and axes.
- **Axes** — the X-axis scale type (**Auto** / **Time** / **Numeric** / **Category** — auto-detection can be overridden), axis labels, and min/max ranges for the X axis and for the left — and, when in use, the right — Y axis. Each axis also has an **Advanced** section: visibility toggles for the axis, axis line, ticks and tick labels, tick-label rotation, tick direction (inward, the academic default, or outward), and grid lines. The scale you pick applies to bar charts too <Badge type="tip" text="Added in v0.37.2 (2026-08-16)" />: choose **Numeric** or **Time** and the bars sit on that axis and take a min/max, which is how you narrow a bar chart to a range. On **Auto**, bars follow the same detection as the other chart types — a numeric X column puts them on a numeric axis, so a range can be set without changing anything. Text labels stay categorical, and so do dates on a bar chart, where one bar is one record. Pick **Category** to line numeric labels up at even spacing instead. Value axes fit the data range, while the Y axis starts at zero for bars and histograms, where the length is the quantity. A range cannot be set on a category axis, and the panel says so under the field.
  - **Reverse direction** and **Log scale** <Badge type="tip" text="Added in v0.184.0 (2026-12-02)" /> — also in each axis's Advanced section. Reverse direction flips the axis; Log scale makes it logarithmic. Log scale works only on numeric axes: it stays linear on time and category axes, with Offset, on stacked bars, and when an end of the range is 0 or below.
  - **Equal scale on both axes** <Badge type="tip" text="Added in v0.184.0 (2026-12-02)" /> — makes one unit the same length on the X and Y axes by widening the axis with the narrower range around its center. It never shrinks an axis, so no data is cut off. It works on line and scatter charts when both X and Y are numeric axes, and has no effect with Offset, a log axis, or joined panels. An axis whose min or max you set yourself is not moved, and if you set a range on both axes nothing changes.
  - **Marks** <Badge type="tip" text="Added in v0.191.0 (2026-12-04)" /> — at the end of the Axes tab (not shown for a histogram). Lay reference lines and shaded ranges over the data: an upper limit, a target range, or the time something started. **Add mark** adds one; each has a **Kind** (**Horizontal line**, **Vertical line**, **Horizontal band**, **Vertical band**), a **Value** (a band has a start and an end), and an optional label drawn beside it. In a split figure, choose a panel or **All panels**; while the right Y axis is in use, a horizontal mark can belong to it. A chart holds up to 20 marks. <Badge type="tip" text="Added in v0.218.0 (2026-12-11)" /> Each mark can also have a **color** (the same six as annotations; gray if you pick none), a **weight** and **solid / dashed**; with none chosen it stays a gray dashed line, and a band is filled with a light tint of the chosen color. While you annotate, the **Marks** button at the left of the toolbar adds and edits them too (see **Annotations** below). On a numeric or time axis, the range grows to include a mark's value, so a limit outside the data still shows (a range you set yourself is kept; on a category axis a vertical mark is placed by the category name); on a log axis a mark at 0 or below is skipped. With Offset, horizontal marks are not drawn, since the rows' heights are positions for comparison; vertical marks are. Marks do not appear in the legend or the tooltip.
  - **Annotations** <Badge type="tip" text="Added in v0.216.0 (2026-12-10)" /> — press **Annotate** (the pencil icon) at the top right of the chart to draw text, arrows, rectangles and ellipses with the same toolbar as [image annotations](#annotating-an-image), including colors, fill, style and undo. Annotations stay with the data: change the axis range or the data and an arrow on a peak still points at the peak. Release an arrow's tip near a data point and it snaps to that point. Annotations are drawn inside the plot area; anything beyond the axis range is hidden. In a split figure, pick the panel at the left of the toolbar; positions are read against the left Y axis. Annotations are part of the drawn figure, so print, PDF and Word export include them; they do not appear in the legend or the tooltip. For a reference line or a shaded range you can also use **Marks** above; marks widen the axis range, annotations do not. While annotating, the **Marks** button at the left of the toolbar opens the list of marks (kind, value, label, color, weight, solid / dashed); choose **Place by clicking** and the point you click on the chart becomes the mark's value (drag for the start and end of a band). Changes to marks are saved right away and are not part of the annotation undo.

    ![A line chart of the loaf's core temperature against baking time, with a vermillion arrow pointing at the peak at 30 minutes (96 °C), the label "Peak 96 °C" on a white box, and a dashed bluish-green ellipse around the peak; a light blue band marks 0 to 10 minutes as Preheat](/screenshots/chart-annotations.png)

    ![A scatter chart of dough height against proof time with a dashed fitted line and its equation y = 0.054x + 3.11 (R² = 0.999), a horizontal dashed line labeled Ready to bake, a grey vertical band labeled Fold from 40 to 50 min, and a vertical dashed line labeled Oven on at 70 min](/screenshots/chart-fit-and-marks.png)
    ![The Marks list in the Axes tab: a horizontal line at 7.5 labeled Ready to bake, a vertical band from 40 to 50 labeled Fold, a vertical line at 70 labeled Oven on, and an Add mark button](/screenshots/chart-marks-settings.png)

- **Appearance** — panel labels (a)(b)(c)(d) <Badge type="tip" text="Added in v0.71.0 (2026-09-11)" /> for a split figure, so the text can point at one of them (they are numbered left to right, top to bottom, and re-lettered when the split changes; pick which corner they sit in, since the top left is often where the data runs), a figure caption shown under the chart, the aspect ratio (**√2:1** standard, **golden φ:1**, **2:1**, **3:1**, and spectrum-friendly **4:1** / **5:1** for wide patterns like XRD, plus **1:1**), the legend (above the plot aligned to its frame, inside any of the four corners, or below; horizontal or vertical; in a split figure its **Scope** <Badge type="tip" text="Added in v0.73.0 (2026-09-15)" /> too — **One for the figure** merges series with the same name into one entry and one color across panels, **Per panel** puts a legend of each panel's own series inside it, and **Panel corner** moves the legend for just the panels where the data runs through it), and the plot frame. While offset rows are named in the figure there is no legend to place, so this is where **Name position** appears instead <Badge type="tip" text="Added in v0.37.2 (2026-08-16)" />: the names go in one of the four corners of their own row — inside it, so a name belongs to the row it names rather than to the gap above or below.

![The chart settings panel on the Type & Series tab, with series grouped under a note table and a data asset](/screenshots/chart-settings.png)

![The chart data picker: each file shows its columns, row count and a small line, and files without numeric columns are folded away](/screenshots/chart-data-picker.png)

Axis labels and series display labels are written in **LaTeX markup** <Badge type="tip" text="Added in v0.70.0 (2026-09-11)" />. `\it{C}` is italic (LaTeX's own `\textit{C}` works too), `H_2O` is a subscript, `cm^3` is a superscript, and commands like `\theta`, `\lambda`, `\Delta`, `\pm` and `\deg` become Greek letters and symbols. Escape a character with a backslash (`\{`) to write it literally. A command that isn't recognized is left as you typed it, so a misspelling stays visible instead of vanishing.

Italics also have a shortcut: select the text in the field and press **⌘I** (Ctrl+I on Windows). Selecting a wrapped range and pressing it again removes the wrapping.

Braces work as they do in LaTeX: a single character needs none (`H_2O` and `H_{2}O` give the same figure), and anything longer is grouped, as in `10^{-3}`.

**Only what you type into a field is read as markup.** When an axis label or display label is left empty, the column or table name that fills in appears exactly as written. Measure a column named `temp_c` and the legend still says `temp_c` — a column name is a heading for the data, not text written to be displayed. To typeset a column name, copy it into the display label field.

The markup only applies inside the figure: axis labels, the legend, and offset row names. Tooltips and the Markdown export show the plain text. For the usual typesetting, where a quantity is italic but its subscript is upright, close the italics before the subscript — `\it{C}_p` — while `\it{C_p}` italicizes the subscript too.

The table stays the source of truth: edit a cell or add a record and the chart follows. If the referenced table is deleted, the block shows "The referenced table was not found in this note" and lets you pick another one. If a series draws from a data asset that no longer exists (for example after it was deleted permanently from the Trash), the block says "The referenced data asset was not found" instead. When a series has many points (more than 4,000 in the visible range), the chart draws a thinned set of them and a line under the figure says so. <Badge type="tip" text="Added in v0.141.1 (2026-11-18)" /> A line keeps the peaks and dips of each stretch; scatter and bar series are sampled at even intervals. The data itself is not changed.

### Figure types <Badge type="tip" text="Added in v0.184.0 (2026-12-02)" /> {#chart-figure-types}

For figures that should follow the same conventions every time. Save the current chart settings as a **type**, then apply it to another chart.

You can also ask for a look in words; see [Asking for a chart look](/ai-chat-and-ask#asking-for-a-chart-look). <Badge type="tip" text="Added in v0.185.0 (2026-12-03)" />

The **Type & Series** tab of the settings panel starts with a **Figure type** row.

![The top of the chart settings panel: the Figure type row with a saved type named Paper figure chosen, an Apply button and a More menu, above the Type field](/screenshots/chart-figure-type-row.png)

- **Save current settings as a type**: in the **More** menu on the right. Give it a **Type name** and it is saved as one of your types. With no types yet, the row says "Save the current settings as a type to apply them here".
- Pick one under **Choose a type** and press **Apply** to put it on another chart. Afterwards the row says "Applied: ...".
- The **More** menu also has **Export type as JSON**, **Import from JSON** and **Delete this type**. An exported type includes your column names as hints, and the menu says so: "Your column names are included as hints". Hand the JSON file to someone else, or use it in another note.

Applying a type changes the chart like this.

- The axis and appearance settings are copied: chart type, axis labels, scale type, ranges, the equal-scale setting, aspect ratio, legend, frame and so on. Series get the style settings, such as line type, width, markers and connect-by.
- <Badge type="tip" text="Added in v0.187.0 (2026-12-03)" /> A type can also give series different settings, in the order of the series: put the second series on the right Y axis, draw it as a line over bars, or stack the bars. Saving the current settings as a type keeps these differences.
- No series is removed, and series names and colors stay as they are.
- If the column-name hints in the type match the columns of the chart's table, the X column may switch, and when no series from that table uses a column matching the Y hints yet, series for the matching columns may be added (up to 8 series in all). If nothing matches, the columns stay.
- <Badge type="tip" text="Added in v0.198.2 (2026-12-07)" /> A type saved from a [box plot](#the-time-series-table-and-charts) split by a **Group** column keeps that column's name as a hint too. When such a type is applied and a column of the table matches, series that have no group yet are split by that column. A series' own Y column is never chosen, and a series that already has a group keeps it. Versions before v0.198.2 cannot read a type that carries this hint.

Some things are not part of a type: the data itself, what a series refers to (table or asset), and the caption.

<Badge type="tip" text="Added in v0.191.0 (2026-12-04)" /> A [fitted line](#the-time-series-table-and-charts) is part of a series' style, and [marks](#the-time-series-table-and-charts) are part of a type too. Applying a type that has marks replaces the chart's marks; a type without marks leaves them as they are.

<Badge type="tip" text="Added in v0.186.0 (2026-12-03)" /> A panel split is part of a type: the number of rows and columns, joining the panels, and the panel letters. Each panel's own axis names and ranges are not. When a type with panels is applied to a chart that is not split yet, the series go into the panels in order.

A type is kept in the chart as settings, so someone without the type sees the same figure when they open it.

Importing a type with the same name as one you have asks "A type named "..." already exists. Replace it?" You can **Replace** it or **Keep both**. A file that can't be read says "This file could not be read as a figure type".

## Importing measurement data <Badge type="tip" text="Added in v0.36.0 (2026-08-14)" /> {#importing-measurement-data}

The `.csv`, `.txt`, and `.dat` files instruments write can become tables in a note, preamble and trailing notes and all.

Pick **Data** from the `/` menu — the picker offers both the files already in your assets and a new one from disk. Dropping a file straight onto the editor opens the same screen. When the imported table ends up last in the note, an empty line is added below it with the cursor on it, so you can keep writing.

Drop a single Excel file (`.xlsx`) onto the note and the original goes into your materials, and the same import screen opens. If the workbook has several sheets, pick one under **Sheet**. The sheet you choose becomes a `<workbook> / <sheet>.csv` material and the table is built from it. To put the file in without making a table, press **Keep as attachment**. A file that cannot be read is attached as before. `.xls` is not covered.

Short sets of values can also just be pasted. Tab-separated text copied from a text editor or the like (two or more rows and columns, with the same number of columns on every line) becomes a table on an empty line; pasted into a table cell, it spreads from that cell, adding rows and columns as needed. One undo takes it back. A paste that would reach into a [protected column](#protecting-columns) does not spread. Inside code blocks and calculation fields it is pasted as text.

The header row, the range to read, and the delimiter are already guessed when it opens. The original file is on the left, the resulting table on the right, so the usual interaction is to glance at both and press **Import**. The settings above are there for when the guess is wrong.

- **Row range** — the header row and the last data row. The preamble and the trailing notes fall outside it
- **Delimiter** — comma, tab, space, or any single character. For output padded with runs of spaces to line the columns up, use **Treat consecutive delimiters as one**

A quoted cell that contains line breaks (as CSV and Excel write them) stays one cell, and the row numbers then count such a row as one. UTF-8, UTF-16 with a byte-order mark, Shift_JIS and Windows-1252 files are read.

![The data import screen: the original file on the left, the resulting table on the right](/screenshots/data-import.png)

Lines like `Device Model: OVEN-LOG T4` from the preamble are **kept alongside the table as the conditions the data was measured under**. A converter usually discards them first; in a lab note they are part of the record.

An imported table carries its **source** next to its name. Press it to reopen the same screen and rebuild the table with a corrected range or delimiter — the table keeps its place and its name. The file itself stays as a **Data** asset, so the numbers lead back to the raw output. Importing the same file twice does not add a second asset.

A long note table is cut off with a "show N more rows" button at its foot, so a note does not fill up with data; press it to see all of it. By default, though, a file becomes a [data table](#data-tables), which has no row limit (importing, viewing, editing the note and reopening have been tried with 230,000 rows, 188 MB, in the web version and the desktop app; see the [record of the measurement](/evaluations/large-data-tables)) — choose **Table in the note** on the import screen when you want an editable table instead (warned above 200 rows, refused above 1,000).

A file does not have to become a table to be plotted — a chart can read a data asset directly (see [charts](#the-time-series-table-and-charts) above), which keeps a note free of tables that exist only to be drawn.

![An imported table with its source shown next to the name, trimmed at the foot](/screenshots/imported-table.png)

## Data tables <Badge type="tip" text="Added in v0.62.0 (2026-09-08)" /> {#data-tables}

A measurement file with thousands of rows does not belong in the body of a note as an ordinary table: every edit would re-serialize all of it, and the editor stalls. A **data table** keeps the file where it is — as a **Data** asset — and shows it in the note through a reference. The note stores only which asset, how to read it, and the table's name. The rows are read from the asset when the note opens, and only the rows on screen are drawn, so a 2,000-row log scrolls as lightly as a short one.

For a large file, the import screen estimates the delimiter and header row from the first 5,000 lines, and the preview shows only the beginning. A large file takes a while before the table appears (about 4 seconds for 230,000 rows); the screen does not stall in the meantime. The measurement is written up in the [record of the measurement](/evaluations/large-data-tables).

The import screen asks how to insert the data: **Data table** (the default) or **Table in the note**. A note table can be edited cell by cell but gets heavy as it grows, so the screen warns above 200 rows and refuses above 1,000. Pasting a large table from a spreadsheet opens the same screen instead of dropping the rows straight into the note.

![The import screen asks whether to insert a data table or a table in the note](/screenshots/data-import-insert-as.png)

What a data table can do:

- **Sort by a column** — click a header. Only what you see changes; the asset never does.
- **Expand** — the ⤢ button above the table opens it at full height, still drawing only the visible rows.
- **Feed charts and calculations** — refer to it by its name, exactly like a note table.
- **Switch forms** — press the **source** badge above the table to reopen the import screen and choose the other form. A note table that came from a file can become a data table the same way.

A data table is read-only by design: the numbers are the instrument's, and editing them by hand is exactly what a lab record should not do. To correct the data, correct the file and re-import.

### Bringing in only part of a file <Badge type="tip" text="Added in v0.144.0 (2026-11-18)" /> {#bringing-in-part-of-a-file}

Open **Filter** on the import screen to choose the columns to keep and the conditions rows must meet. Only rows that satisfy every condition stay, and the preview and the row count on the right already show the result after filtering. The filtered result is saved as a new, small **Data** asset, and the table refers to that asset; the original file stays in your library as it was. Under the table's name, one line says how it was filtered (the number of rows and the conditions). The badge shows the original file's name, and for a table in the note the conditions are in its tooltip. Columns such as dates, version numbers or times are treated as text, so filter them with equals or contains (a date range is not available yet). Press the **from …** badge and the same screen opens with those conditions in place, so you can change them. The row warning and the limits (200 rows and 1,000 rows) count the rows after filtering, so even a large file can become a table in the note once it is filtered down. For a large file, opening **Filter** reads the whole file, so it takes a moment.

![The import screen with the Filter section open: columns to keep, two conditions, and the filtered preview with its row count](/screenshots/data-import-filter.png)

![A data table brought in through a filter. The line under its name says how many rows were kept and by which conditions](/screenshots/data-table-filtered.png)

### Moving between the two forms <Badge type="tip" text="Added in v0.64.0 (2026-09-08)" /> {#moving-between-the-two-forms}

A table can change form after it is already in the note, in both directions. Open the ⠿ menu beside the block and choose:

- **Turn into a data table** — the rows are written out as a CSV **Data** asset and the block becomes a reference to it, so the note gets light again without importing anything a second time. Above 200 rows the same action also appears as a badge on the table's caption row, which is how a long table pasted from a spreadsheet gets rescued. Superscripts in cells are written with `^` (10^19). Link destinations, images, and superscripts in headings cannot be kept in a data table, so you are asked first when the table has any.
- **Turn into a note table** — the rows come back into the body, and the table's name and its link to the asset come back with them, so nothing is lost by going either way. Only tables of at most 1,000 rows can return: putting a longer one back would bring in the very weight a data table exists to avoid, so the entry is greyed out and says so.

Turning a table into a data table never removes anything from your library. The asset stays there, just as an image does when you delete it from a note. Going back and forth does not pile up copies either: as long as the rows still match, the same asset is used again, and a new one is written only once you have actually changed something.

![The block menu of a data table, with the entry that turns it back into a table in the note](/screenshots/table-form-switch.png)

### Adding a computed column

To add a column to a data table, write the formula in a **Calculation** block and send its result to the table:

1. Write a line that reads the table, for example `temp_f = table["Oven log"]["temp_c"] * 9 / 5 + 32`. The name is optional — a bare expression gets one (`v1 = …`) the moment you press the arrow.
2. Hover over the line and press the **⇥** button that appears to the right of its result, then pick the data table (a line that already sends to a table always shows its **⇥**). Its own columns cannot be overwritten; type a name for the new column — it starts as the variable name — and press **Add column**.

The column appears at the right of the data table with a calculator badge; hover it to see which calculation produced it. Nothing is written to the asset or to the note's rows: the formula lives in the calculation block, and clearing the target removes the column. Charts and other calculation blocks read the new column like any other, so a converted unit or a normalized intensity is one line away.

Because a computed column is a formula rather than data, it is only visible inside the note that holds the calculation, and it goes away with it. When the result deserves to be data in its own right, press **⤓** above the table: every column, the computed ones included, is written out as a new CSV asset that records the original as the asset it came from. <Badge type="tip" text="Added in v0.64.0 (2026-09-08)" />

![A data table with a computed column, and the calculation block that sent it below; the badges above the table show the source file and the size, next to the expand and export buttons](/screenshots/data-table.png)

## Linking notes with @

Type `@` anywhere in the text to open the link menu. Candidates are grouped:

| Group | Contains |
|---|---|
| **This note** | Headings inside the current note. |
| **Other notes** | Your other notes, most recent first. |
| **AI Knowledge** | Knowledge-layer pages. The kind (Topic, Claim, and so on) appears on the right; the text gets "@", an AI mark, and the title. |
| **Document materials** | Materials from your library — PDF and Word for citing sources, and (inside a table cell) data files and images. |
| **New** | **Create a new note…** — name it in a dialog, and it is created and linked in one step. |

Right after `@` the menu lists your most recent notes and materials; keep typing and it searches all of them, however old. When materials share a name — each sample's own `XRD.txt`, say — the menu shows the folder each one was imported from on a second line (or when it was added, if it has no folder), and typing part of a folder name narrows the list to that folder.

What you type is split into words at spaces, and a candidate is listed when every word appears somewhere in it, in any order — "XRD conditions" also finds "Conditions for the XRD run" — so adding words narrows the list. Notes match on their title and also on their folder, headings, and body text; materials match on their name and folder, and also on their text (the text of a PDF or Word file, or what OCR read from an image). Title matches come first, then heading or folder matches, then body matches; a candidate found by anything other than its title shows where on a second line ("Heading: …" or "Body: …"). Body text is searched once you have typed at least two characters. <Badge type="tip" text="Added in v0.98.1 (2026-10-27)" /> A link typed inside a table remembers its row, so each row opens its own file.

Mentions are live references, not plain text: rename a note and every `@mention` of it updates in the notes that refer to it — even in a note you already have open in a side peek elsewhere, without reopening it. Referring notes that are not open keep their last-updated date, so they do not show up as updated on Home; a note you have open is saved as usual and counts as updated. <Badge type="tip" text="Improved in v0.109.2 (2026-11-02)" /> Mentions in table cells follow too, and the row stays linked to the note (its **Input from** entries and line names in a plan follow the new name as well). <Badge type="tip" text="Added in v0.16.10 (2026-07-03)" /> Copying and pasting a mention — within a note or into another one — keeps what it points to. A mention connects two notes without saying which came first: the graphs draw it as a dashed line without an arrow, and the lineage views leave it out. To record that a note was built from another, derive it instead ([Derived notes](/labels-and-provenance#derived-notes)).

![The @ menu grouped by other notes, AI knowledge, and create-new](/screenshots/at-mention.png)

## Selecting multiple blocks <Badge type="tip" text="Added in v0.86.0 (2026-10-02)" /> {#selecting-multiple-blocks}

Drag across several blocks to select them together. You can also start the drag in the blank margin to the left or right of the text, or anywhere around the page: a selection box appears, and every block it touches is selected — handy when the selection starts or ends on an image. Drag the ⠿ handle of any selected block to move them all at once. A floating toolbar appears with **Delete**, **Color**, and **Ask AI about selection**, so you can clean up or question a whole passage at once. Images and other blocks without text (math, PDFs, charts) get a green outline while selected — images are also tinted — so you can see they are part of the selection before you move it.

## Finding text in a note <Badge type="tip" text="Added in v0.15.2 (2026-06-08)" />

`⌘F` (`Ctrl+F` on Windows/Linux) opens the **Find in note** bar. Matches are highlighted with a counter ("2/7"); `Enter` jumps to the next match, `Shift+Enter` to the previous, **Match case** toggles case sensitivity, and `Esc` closes the bar. The search also covers what a [voice note](/voice-notes) block is showing — the utterances, the clean copy or the summary in its open tab — counted in page order with the rest of the note. In the **Transcript** tab only the utterances on screen are searched, so choose **Show all** first to search the whole meeting.

![The find-in-note bar with a highlighted match](/screenshots/find-in-note.png)

## Inserting saved memos

**Memo** in the slash menu opens the **Select memo** picker with everything you have captured — quick memos (`⌘⇧M`, `Ctrl+Shift+M` on Windows/Linux — or the **+** that appears when you hover **Memos** in the sidebar's **Notes** tab) and notes-to-self from your phone. Pick one to drop it into the note as a quote block that stays linked to the memo — you can see when the memo changes and bring the new text in ([details](/mobile#quoted-memos)). See [Mobile](/mobile) for capturing on the go.

![The Select memo picker](/screenshots/memo-picker.png)

## Saving

Graphium autosaves three seconds after you stop editing; the header shows **Unsaved**, **Saving...**, and **Saved** so you always know where you stand. `⌘S` (`Ctrl+S` on Windows/Linux) saves immediately. Just opening a note never writes it — the file's last-modified time only changes when you actually change something.

Edits from the last three seconds are also written when you close a peek, switch notes, or close the desktop app's window — the app waits for the write before it closes (up to a few seconds if the storage location does not answer). If the app is ended a different way — the Dock's **Quit**, logging out, or shutting down on macOS; log off, shut down, or **End task** on Windows — it does not get a chance to write out anything typed since the last autosave. In the browser, closing or reloading the tab cannot wait for a write, so while something is still unsaved the browser asks whether you really want to leave; stay for a moment and the save finishes. Switching to another tab or leaving the page also triggers an early write of anything unsaved, so you may see more entries in **History** than one continuous editing session would otherwise produce.

## History and versions

Every save is kept. The **History** tab in the right panel lists when each save was made and what changed, such as "1 added, 2 changed"; press an entry to read the text that changed. Your own edits carry no name. Edits by other people show the name from their author profile ([Settings](/settings) → **Sharing** → **Your name**), with the email on hover, and AI edits show **AI** and the model that made them. Anything other than a plain edit also shows its type, like **Derive**, **AI Generate**, or **Template**. Changes inside a table cell, and changes that only touch formatting (bold, a link's address, an inline formula), are kept as edits too.

![The history panel with a pinned version and the revision list](/screenshots/history.png)

### Version snapshots <Badge type="tip" text="Added in v0.18.0 (2026-07-15)" />

Automatic history is fine-grained; sometimes you want to pin a moment on purpose — "the state we submitted." Press `⌘⇧S` (`Ctrl+Shift+S` on Windows/Linux; `⌘⌥S` works too, for keyboards where `⌘⇧S` is taken) or click **Save version** at the top of the **History** tab.

Saved versions are listed in the same panel. Each one offers:

| Action | What it does |
|---|---|
| **Open** | View the version side-by-side, marked **Read-only** |
| **Fork from here** | Create a new note from this version, with lineage back to the original |
| **Restore this version** | Put this note back to that content. The content you had just before is kept in the panel as **Before restore**, so you can switch back |
| **Rename** | Give the version a meaningful name |
| **Delete** | Remove the version (the note itself is untouched) |

Forking is how you explore a different direction without losing the original: the new note records where it came from, and that link shows up in the [lineage graph](/labels-and-provenance#graph-views-beyond-one-note).

Knowledge pages you've edited by hand get a version automatically, right before the AI rewrites them (topic revision, merge, cross-update, or regenerate). This only kicks in once a page has some human editing history — a page the AI generated and you've never touched isn't versioned this way, since the AI can freely regenerate it. These automatic versions show a small **AI** badge in the panel so you can tell them apart from ones you saved yourself, and they can be restored with one click the same way a Skill's versions can. The copies kept so that [upkeep operations can be undone](/knowledge-layer#undo-maintenance) are a separate store, not part of this list, and they are removed after one year. Undoing through MCP also shows up in the history. When an outside AI rewrites a knowledge page through MCP, no version is made here — go back from the Upkeep history in Upkeep. <Badge type="tip" text="Added in v0.79.0 (2026-09-18)" />

### Automatic checkpoints <Badge type="tip" text="Added in v0.234.27 (2026-12-29)" /> {#automatic-checkpoints}

While you edit your own notes, Graphium automatically keeps copies of the content as it was before saving, at intervals and before large deletions. The copies appear in the **History** tab as quiet rows with a date and **Restore**; click a row to read it. A copy taken just before a large part of the note disappeared is marked **Before deletion**.

- Copies from today and yesterday are all kept (up to 50 per note per day). For earlier days, one per day is kept, plus the **Before deletion** ones
- Copies are removed 30 days after they were taken
- Restoring also keeps what you had just before, so you can switch back
- Photos and other media files themselves are not part of a copy, so media you have permanently deleted does not come back
- Permanently deleting a note deletes its copies too

![The body of a note has been deleted. The history panel lists two copies, Today marked Before deletion and Yesterday, each with Restore. The first one is open beside the note with its text.](/screenshots/history-checkpoints.png)

### Seal as evidence <Badge type="tip" text="Added in v0.127.0 (2026-11-09)" /> {#seal-as-evidence}

Sometimes you need to show someone later that "this content already existed before this date" — to answer a research-integrity question, or as evidence of priority. **Sealing** a saved point burns its content into a seal file and hands it to outside timestamp services. How far this goes for a lab notebook is set out in [Using Graphium as a lab notebook](/lab-notebook).

**How it works**

1. In **History**, press the lock button (**Seal as evidence**) on the row of the point you want to seal.
2. A confirmation appears. Once sealed, the point can no longer be renamed or deleted.
3. Two timestamps are then requested. One arrives immediately. The other (the one that uses Bitcoin) takes a few hours to confirm; Graphium collects it in the background the next time the app is open. Nothing changes in how you work while it waits.
4. Right after sealing you are asked whether to export the evidence. If you choose later, you can still export it from the row in History.

![Two rows in History. The top row, v2 "First rise…" (the name is cut short), has the Sealed badge, "Proven to exist before 2026-11-05 16:22 · 1 pending", and the check and export buttons. The bottom row, v1 "Starter test", has the rename, lock (Seal as evidence) and delete buttons.](/screenshots/history-seal.png)

**What the row shows**

| Shown | Meaning |
|---|---|
| **Sealed** | This point is sealed |
| **Proven to exist before {time}** | A timestamp is attached |
| **{count} pending** | Waiting for the timestamp that confirms in a few hours |
| **No timestamp yet** | Sealed, but no timestamp yet (for example while offline; it is added later) |
| **The seal file is missing or does not match** | The recorded seal was deleted or changed |

**Check the seal** compares the stored record with the received proofs inside the app. **Export evidence** builds a zip you can show to a third party.

**What this proves, and what it does not**

- It proves one thing: **"this content existed before this time."** Changing the content is detectable, and the date cannot be moved back.
- It does **not** prove who wrote it, nor that it is your own work and not a copy or AI output.
- It does **not** promise that the record cannot disappear. Whoever owns the device can delete the sealed files; the app only guards against accidents. After sealing, keep the exported zip somewhere else too (a NAS, an external disk). If a seal in the middle is deleted, the chain to later seals shows a gap; if the newest one is deleted, nothing shows it.
- It is not a regulated electronic lab notebook for 21 CFR Part 11 or GLP. There is no user authentication or electronic signature.
- Points the AI took automatically cannot be sealed. To use content after an AI rewrite as evidence, press **Save version** yourself first, then seal that.
- Media are recorded by the hash of their content at sealing time. Media over 50 MB, and references that are only a URL (bookmarks and the like), cannot have their content sealed.

**What is sent outside**

Only a hash computed from the content (32 bytes) is sent for the timestamps. The text and media are not sent. The services can see your IP address and the time of the request. Nothing is sent until you press the seal button. See the [privacy policy](https://github.com/kumagallium/Graphium/blob/main/docs/PRIVACY.md) for details.

The immediate timestamp comes from [FreeTSA](https://freetsa.org/), and the one that confirms within a few hours from the public [OpenTimestamps](https://opentimestamps.org/) calendars. Both are free public services, and Graphium is grateful to them.

**What is in the evidence zip, and how to check it without Graphium**

| File | Content |
|---|---|
| `seal-manifest.json` | The sealed content itself (the full note and the media hashes). It includes the AI chats inside the note and its edit history (the editors' names and email addresses), so choose who you hand it to. Seals made from the release after v0.199.1 on also record the Graphium version under `generator` |
| `media/` | The media, named by hash |
| `rfc3161/<n>.tsr`, `rfc3161/<n>-ca.pem` | The immediate timestamp and that authority's root certificate |
| `ots/<n>.ots` | The timestamp that confirms in a few hours (OpenTimestamps) |
| `VERIFY.md` | How to check it (English) |

- For media, run `shasum -a 256 media/*` and compare with the hashes under `media` in `seal-manifest.json`.
- For the immediate timestamp, run `openssl ts -verify -data seal-manifest.json -in rfc3161/1.tsr -CAfile rfc3161/1-ca.pem`. `Verification: OK` means the content existed before that time.
- For OpenTimestamps, drop `seal-manifest.json` and the `.ots` file on [opentimestamps.org](https://opentimestamps.org).

::: warning The web version cannot add timestamps
The web version has no component that can send requests out, because the public timestamp services do not accept direct requests from a browser. You can still seal, but no timestamp is attached; use the desktop app when you need timestamp evidence.
:::

## Folders

Under the title of every note sits a **Folder** button. Folder names are free-form ("battery project", "reading notes") — type to create one, or pick from folders you have used before. Made a typo? While the list is still open, a folder you just created has a pencil to fix its name, and unchecking it undoes the folder altogether. To rename or delete a folder that is already in use, use the sidebar (see below). Folders are the fastest way to slice the notes list (**Filter by folder**) and to color the global graph by project.

![The Folder button under a note title with its dropdown open: a "Folder" heading, a "Search folders, or type to create…" field, and two unchecked folder rows, Bread (3) and Reading (2).](/screenshots/folder-picker.png)

**Plan notes** <Badge type="tip" text="Added in v0.74.0 (2026-09-15)" /> <Badge type="tip" text="Changed in v0.154.0 (2026-11-22)" />: choose **Treat as a plan** in a note's **⋯** menu (a check mark shows it is on) and the note becomes a **Plan note** — the rows of its [table with a note per row](#the-index-table) become **Operation notes**. Choose it again to turn the note back into an ordinary note. The **Plan Template** and **Make an experiment plan** in [AI chat](/ai-chat-and-ask) start a note that is already a plan, and inserting the Plan Template into a note you have open (`/` → **Template**) turns that note into a plan too. Folders have nothing to do with it: a plan stays a plan wherever you file it. You can tell a plan at a glance: <Badge type="tip" text="Added in v0.161.0 (2026-11-24)" /> an open Plan note shows a **Plan** tag to the left of its title at the top, and in the note list a plan icon appears next to its title. Earlier versions made a note a plan by filing it in a folder named **Plan** ("計画" in Japanese); notes you filed there stay plans, and that folder is now an ordinary folder you can rename or delete.

<Badge type="tip" text="Added in v0.49.0 (2026-08-31)" /> The sidebar's **Notes** tab lists your **Folders** too (open or close the list by pressing the **Folders** heading). Folders holding the most notes come first (a folder counts the notes in its subfolders too; folders with the same count go by name). It shows up to eight top-level folders; with more, **Show N more** appears — press it to see them all, and it turns into **Show less**. If the selected folder is among the hidden ones, the full list is open from the start. Click one and the notes list shows only what is inside it. The notes inside a subfolder don't mix into the parent's list, just as in Finder or File Explorer; open a subfolder from the left nav, where it is listed under its parent. <Badge type="tip" text="Changed in v0.156.3 (2026-11-24)" /> Notes that are in no folder collect under **Unfiled**. **New folder** creates an empty folder to fill later, and the **+** that appears when you hover a folder (on touch devices, when you select it) creates one inside it (nesting goes one level deep).

<Badge type="tip" text="Added in v0.51.0 (2026-09-01)" /> While a folder is open, the breadcrumb above the list reads **All Notes › Sourdough › Day 7** — click any step to go back to it, or **All Notes** to drop the filter. **New in folder** starts a note already inside the folder you are looking at, and right-clicking a folder offers **Rename** and **Delete folder**.

<Badge type="tip" text="Added in v0.52.0 (2026-09-03)" /> Drag a note by its title text in the list and drop it on a folder in the sidebar. Dropping while a folder is open **moves** the note — it leaves the folder you are looking at and joins the one you dropped on; from **All Notes** there is nothing to leave, so it simply joins. Hold `Cmd` (`Ctrl` on Windows) while dropping to keep it where it is and add the new folder as well. Notes you have selected move together.

On an iPad or another touch device, press and hold anywhere on a row (about 0.4 seconds) to pick it up. Picking up a checked row carries all the checked notes. A small label with the count follows your finger; release it over a folder in the sidebar. Holding over a closed folder opens it, and moving to the top or bottom edge of the folder list scrolls it. By touch the drag always moves (there is no way to also keep the current folder), and it does nothing on narrow screens where the left nav is hidden.

### Rename a folder in place <Badge type="tip" text="Added in v0.63.0 (2026-09-08)" />

Hover a folder in the sidebar (or select it) and a pencil appears. Click it and the name becomes an input field — `Enter` confirms, `Esc` cancels. Double-clicking the name, or pressing `Enter` while the folder is selected, does the same thing. The right-click **Rename** entry still works as before. Renaming a folder brings its subfolders along, and reaches every note, memo, and material filed under it. Folders that only hold materials (the ones that don't show up in the notes tree) get the same treatment from the pencil (or right-click) on their row in the material gallery's **Folders** filter.

![A folder row in the sidebar, hovered to reveal the rename pencil](/screenshots/folder-rename-inline.png)

::: warning Deleting a folder never deletes notes
Renaming or deleting a folder takes its subfolders with it — a folder and what sits under it move together. The notes themselves are never deleted: any note that is not in another folder becomes **Unfiled**. To throw notes away, open the folder and delete them from the list.
:::

::: tip One note, several folders
Unlike folders on your computer, a note can sit in more than one folder at once — think of it as a shortcut. Deleting a folder never deletes the notes inside it: any note that is not in another folder simply becomes **Unfiled**.
:::

## Empty-note hints

A brand-new note shows a quiet row of hints below the editor: "Start writing, or try one of these:" — four ways to start.

- **Bring in files** — bring existing files into Graphium ([Bringing in files](/materials-and-citations))
- **Write a step** — inserts one step, with its title ready to be typed over ([Steps](/labels-and-provenance))
- **Ask AI** ("Ask in the chat beside this note, then add the answer to the note") — opens the chat in the right panel with the cursor in the input, and the note stays open beside it
- **Search** (`⌘K`, `Ctrl+K` on Windows) — opens the search box

The **Ask AI** chip only appears once AI is [set up](/ai-setup). The hints disappear as soon as the note has content.
