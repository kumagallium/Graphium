---
pageClass: roadmap-page
outline: 2
---

# Feature roadmap

Graphium has shipped small releases since March 2026. This page is the retrospective view: the milestones that changed what you can do, newest month first, with links into the manual. It is deliberately selective — for every pull request in every release, see the [release history](/release-history).

::: tip Reading the versions
Feature pages carry a badge like <Badge type="tip" text="Added in v0.18.0 (2026-07-15)" /> next to the section that describes them. If your app is older than a badge, [update it](/desktop-app#updating) to get the feature.
:::

<!-- Adding a milestone: put one row at the top of the newest month's table (newest first). Keep the description, without its title link, within 160 characters; the detail belongs in the linked page.
When the month changes: add `## Month YYYY {#m-YYYY-MM}` on top and close the previous month in the same pull request. Write a one-line summary right under its heading, pick 3-5 highlights, and move the rest into `::: details` (pnpm manual:check fails until you do). The current month stays open.
Area: decided by the page the row links to first. Only when that does not settle it, end the row with an HTML comment reading "area: id" (ids: AREAS in scripts/roadmap-parse.mjs).
Chip name: the link the row starts with (else the leading bold text, else the first clause). Only when that is long or unclear, add an HTML comment reading "chip: Short name". The at-a-glance chips and the pace chart are built from this file. -->

<RoadmapPace />

## At a glance {#at-a-glance}

Newest month first. Tinted chips are that month's highlights. Pick an area to see every milestone in it, and pick a chip to jump to its row in the descriptions below.

<RoadmapQuick />

## December 2026 {#m-2026-12}

| Version | Date | Milestone |
|---|---|---|
| **v0.234.27** | 2026-12-29 | [Bring back deleted text](/notes-and-editor#automatic-checkpoints). Copies of a note are kept as you edit, and you can restore one from its history. |
| **v0.234.16** | 2026-12-27 | [Topics read like a book index](/knowledge-layer#browsing-knowledge). Each topic shows a one-sentence definition and its source names, grouped by type. |
| **v0.234.15** | 2026-12-27 | [Decide on another assistant's edits in the note](/mcp-server#revise-a-note-from-your-assistant). Edits from Claude Desktop and others are laid over the note, to accept or skip one by one. |
| **v0.234.14** | 2026-12-27 | [Decide on AI edits in the note](/ai-chat-and-ask#asking-the-chat-to-edit). Edits you asked for in the chat are laid over the note, to accept or skip one by one. |
| **v0.234.13** | 2026-12-27 | [Check what an answer rests on](/ai-chat-and-ask#checking-the-sources). Rest on a number in the answer to read the text the AI was given. Click it to open the note there. |
| **v0.234.11** | 2026-12-27 | [Python results come first](/notes-and-editor#python-result-first). A note opens showing the figure and its caption, and the code opens when you need it. |
| **v0.234.10** | 2026-12-26 | [Edit a chart by clicking it](/notes-and-editor#editing-on-the-chart). Click a label, axis, point, legend entry or caption, and change it in a small window beside it. |
| **v0.234.7** | 2026-12-26 | [Reorder steps from the graph](/labels-and-provenance#editing-from-the-graph). Click a line to add a step in between, move one there with its contents, or unlink. |
| **v0.234.6** | 2026-12-26 | [From an image back to its conditions](/materials-and-citations#material-steps). Open a photo and see the steps and conditions behind it, without looking for the note. |
| **v0.234.3** | 2026-12-25 | [Compare notes side by side](/labels-and-provenance#compare-notes). Line up notes from repeated work and see which conditions you changed and how the results moved, in one table. |
| **v0.234.0** | 2026-12-25 | [Values go to the right item](/labels-and-provenance#value-owner). In "12 g of flour", 12 g belongs to the flour. Click a value to see what it belongs to, and change it there. |
| **v0.234.0** | 2026-12-25 | [Take photos from a video](/materials-and-citations#photos-from-a-video). Film a notebook or a book while turning the pages, and add photos of the spreads or pages to your materials. |
| **v0.233.0** | 2026-12-25 | [Continue in another note](/labels-and-provenance#continue-in-another-note). Split a note between two steps when the day or the person changes. What the last step made carries over. |
| **v0.233.0** | 2026-12-25 | [See steps as flows](/labels-and-provenance#process-list). A continuing note sits under the one it came from, and steps across several notes read as one figure. |
| **v0.232.2** | 2026-12-23 | [Units in table headers](/notes-and-editor#header-units). Write the unit once in a column header, such as `Mass [g]`, and calculations read the numbers with it |
| **v0.232.1** | 2026-12-23 | [Saved Python code](/notes-and-editor#python-saved-code). Name code you use often and copy it into other notes. Copying does not run it, and past notes never change. |
| **v0.232.0** | 2026-12-23 | [Share a folder of notes](/storage-and-sync#share-a-folder). See which notes are not shared yet or have changed since, then share them together |
| **v0.232.0** | 2026-12-23 | [Ask about long files](/ai-chat-and-ask#attaching-files-to-a-chat). When a file does not fit, passages related to your question are passed. Works best in the language of the file. |
| **v0.232.0** | 2026-12-23 | [Write a step in fields](/labels-and-provenance#step-fields). Used, Conditions and Made sit under each step title. Write without building a table; existing tables and highlights show there too. |
| **v0.232.0** | 2026-12-23 | [Columns with choices](/notes-and-editor#select-columns). Fill in a category or a status from a list, so sorting and totals stay together. Other values are allowed. |
| **v0.232.0** | 2026-12-23 | [List of saved formulas](/notes-and-editor#saved-formulas-list). See, search and delete saved formulas in the Materials tab, set as mathematics next to their names. <!--chip: Formula list--> |
| **v0.232.0** | 2026-12-23 | [Dark theme](/settings#dark-theme). Read light text on a dark page, or match your device. Charts and handwriting stay on white, and printing is always light. |
| **v0.231.0** | 2026-12-23 | [Saved formulas for calculations](/notes-and-editor#reusing-definitions). Keep a constant, a formula or a whole calculation and copy it into other notes. Past notes never change. <!--chip: Saved formulas--> |
| **v0.230.3** | 2026-12-23 | [Share button on a note](/storage-and-sync#publish-and-unpublish). Check where it goes and share from the top right. A dot shows edits made since; one press updates the copy. |
| **v0.230.0** | 2026-12-23 | [Choose what AI may reference](/ai-chat-and-ask#choosing-what-ai-may-reference). Mark a folder or note Don't reference and it stays out of chat and Knowledge. Trusted shows beside a cited source. <!--chip: What AI may use--> |
| **v0.229.0** | 2026-12-23 | [Formulas as typeset math](/notes-and-editor#calculations). A calc block lists formulas with fractions and symbols. Click a line to edit it in place; leave it and it is math again. |
| **v0.229.0** | 2026-12-23 | [Read images with AI](/materials-and-citations#reading-text-from-images-ocr). AI reads handwriting in photos so the material is found by its words. One or many; automatic sending is off by default. |
| **v0.228.0** | 2026-12-22 | [Versions of a material](/materials-and-citations#material-versions). A figure an assistant redraws keeps its earlier versions and shows as one material in the list. A note can switch to the newest. |
| **v0.227.0** | 2026-12-22 | [Asking for Python](/ai-chat-and-ask#asking-for-python). Ask in the chat and it suggests a Python block that makes new tables from your tables. Adding it does not run it; it runs when you press Run. |
| **v0.226.3** | 2026-12-22 | [Adding files to a chat](/ai-chat-and-ask#attaching-files-to-a-chat). Drop a Word or PDF file onto the chat input: it goes into materials and you can ask about it there. `@` picks materials too. |
| **v0.226.0** | 2026-12-22 | [Adding from any screen](/materials-and-citations#add-from-any-screen). The round button at the bottom right keeps a memo, a photo or video, a recording or a URL on the spot. Same place on every screen, on a computer too. <!--chip: Capture now--> |
| **v0.225.4** | 2026-12-22 | [Check the amount before a large intake](/materials-and-citations#check-before-a-large-intake). See counts and sizes by type and leave some out, such as videos. Time left shows while it runs. |
| **v0.225.3** | 2026-12-21 | [Updates install themselves](/desktop-app#updating). A new version downloads in the background and is installed the next time you open the app. You can turn it off. |
| **v0.225.1** | 2026-12-21 | [Find old Office files and tables by their contents](/materials-and-citations#searching-tables). `⌘K` finds CSV files, Excel sheets and old .doc, .xls and .ppt files by the words inside them, including the ones you already have. <!--chip: Search inside tables--> |
| **v0.225.0** | 2026-12-21 | [Writing by hand](/notes-and-editor#handwriting). Open a space in the note and write with a pen or finger. Done turns it into an image you can write on again. |
| **v0.224.3** | 2026-12-21 | [Tables the way papers draw them](/notes-and-editor#table-look). Heavy lines above and below, a thin one under the heading. Numbers line up, and PDF and Word carry the table's name. |
| **v0.224.0** | 2026-12-21 | [Skills choose where they apply](/ai-chat-and-ask#skill-where-to-use). Add your field's conventions to procedure extraction, topics, recording summaries and handwriting reading. The output format stays fixed. |
| **v0.223.0** | 2026-12-21 | [Runs from instruments and robots](/instruments). Control software sends each run; you import a series into one note, one row per run. The instrument cannot read or change notes. |
| **v0.221.8** | 2026-12-17 | [Calculations as tables](/notes-and-editor#calculation-table). See inputs, intermediate values and results in one table, and chart them directly. |
| **v0.221.0** | 2026-12-15 | [Python reads and writes tables](/notes-and-editor#python-tables). A Python block reads the note's tables as `tables`, and writes a result to a column once you allow it. |
| **v0.220.1** | 2026-12-14 | [Assistants place tool screens in notes](/mcp-server#panels-from-your-assistant). A screen from a tool your outside assistant called can be kept in a note; it loads only when you press **Open the panel**. |
| **v0.220.0** | 2026-12-13 | [Panels in their own place](/ai-chat-and-ask#panels-from-connected-servers). Panels from connected servers can use 3D, heavy computation and remembered state like an ordinary web page, without reaching Graphium or other panels. |
| **v0.219.0** | 2026-12-11 | [Python block](/notes-and-editor#python). Run Python in a note (since v0.213.0). From v0.219.0 the last result, text and figures, stays in the note and can be read without Python. |
| **v0.218.0** | 2026-12-11 | [Annotations in exports, and a scale bar](/notes-and-editor#annotating-an-image). Image annotations print, export to PDF and Word, and are searchable. Enter the image width for a correctly sized scale bar; the AI can annotate charts too. |
| **v0.216.0** | 2026-12-10 | [Annotate a chart](/notes-and-editor#the-time-series-table-and-charts). The same tools as image annotations put arrows and labels on peaks. They stay on the data when the axes change, and they are included in exports. |
| **v0.215.0** | 2026-12-09 | [Annotate an image](/notes-and-editor#annotating-an-image). Draw text, arrows, rectangles and ellipses over a photo or figure, in thin lines and colorblind-safe colors for paper figures. The image itself is unchanged. |
| **v0.212.1** | 2026-12-09 | [Pass tables to a custom block](/notes-and-editor#pass-tables). Pick up to 3 tables in the same note and the HTML plots or calculates from them. Only picked tables go; copying the note or changing the HTML clears the pick. |
| **v0.212.0** | 2026-12-09 | [Excel calculations into a note](/materials-and-citations#excel-calculations-to-a-note). An Excel file that calculates with formulas becomes tables plus a calc block. Only columns matching the values Excel saved switch to calculations. |
| **v0.211.0** | 2026-12-08 | [Asking for a calculation](/ai-chat-and-ask#asking-for-a-calculation). Ask the chat and it suggests a calc block that reads the note's tables, tried once first so a suggestion never arrives with errors. |
| **v0.210.4** | 2026-12-08 | [Custom blocks](/notes-and-editor#tool-panels). Place your own HTML or an AI-made tool as a block. AI answers return as drafts; versions sit on the left shelf. |
| **v0.210.0** | 2026-12-08 | [Your AI proposes edits to a note](/mcp-server#revise-a-note-from-your-assistant). Ask an assistant to revise a note and a revision arrives, not a second note. Adopt the changes you pick from the diff as a new version of the same note. |
| **v0.209.0** | 2026-12-08 | [Charts from your assistant](/mcp-server#charts-from-your-assistant). Ask Claude for a chart of a note's table: it appears in the conversation, you adjust and send it, and it goes into the note when you apply it in Graphium. |
| **v0.208.0** | 2026-12-08 | [See the chart before you apply it](/ai-chat-and-ask#asking-for-a-new-chart). The chat's chart suggestions draw the real chart, and you can switch its type and columns before applying. |
| **v0.208.0** | 2026-12-08 | [Write the export to a folder](/storage-and-sync#bulk-export-folder). On the desktop app, the export can go to a folder instead of a ZIP, with no size limit on materials, ready to put where another AI can read it. |
| **v0.207.0** | 2026-12-08 | [Knowledge pages in the export](/storage-and-sync#bulk-export-knowledge). Exporting notes also takes the pages the AI put together and the lines to their sources, so another AI can follow them. |
| **v0.206.0** | 2026-12-08 | [Back up all your data to a folder](/storage-and-sync#folder-backup). On the desktop app, copy all your data, materials and memos included, in one step. Set the copy as the save folder to open it. |
| **v0.205.0** | 2026-12-08 | [Chat answers use your names](/materials-and-citations#aligning-extracted-names). When you put an answer into a note, its steps, materials and tools take the names already in your notes, so they meet your past records in the graph. |
| **v0.202.0** | 2026-12-07 | [MCP Apps and HTML previews on Windows](/ai-chat-and-ask#panels-from-connected-servers). The Windows desktop app now opens panels from connected servers and HTML previews, in the same isolated frame as on macOS. |
| **v0.201.0** | 2026-12-07 | [Use an MCP App's result in the note](/notes-and-editor#using-the-result). One button adds the result as a plain table, image or text below the block. Exports, search and AI read it too. |
| **v0.199.2** | 2026-12-07 | [Ask AI in an MCP App](/notes-and-editor#ask-ai-to-fill-in). Say what you want in a few words and AI fills in the tool's fields. You check them and draw; the note's text is not sent. |
| **v0.197.0** | 2026-12-06 | [Box plots](/notes-and-editor#the-time-series-table-and-charts). Compare how repeated measurements spread: one box per condition from a column, side by side by series, with outliers. You can also ask the chat for one. |
| **v0.195.0** | 2026-12-05 | [Writing on the printed Operations graph](/labels-and-provenance#paper-notes). A plan's printout ends with its Operations graph. Notes by a box or an arrow come back from a photo as memos on that operation's note or that arrow. <!--chip: Notes on the Operations graph--> |
| **v0.194.0** | 2026-12-05 | [Writing on the printed step diagram](/labels-and-provenance#paper-notes). The printout ends with a diagram of the steps. Notes written by hand beside a box or an arrow come back from a photo as memos on that step or arrow. <!--chip: Notes on the printed diagram--> |
| **v0.193.0** | 2026-12-05 | [Mine / Shared in the left nav](/storage-and-sync#browse-and-fork). Browse the shared folder from a left nav laid out like your own. Memos moved to the Notes tab. |
| **v0.192.0** | 2026-12-04 | [Handwritten notes on paper into steps](/labels-and-provenance#paper-notes). Write on the printed plan, choose a photo of it, and after you check them the notes go just below the nearest line or into empty table cells. <!--chip: Notes from paper--> |
| **v0.191.0** | 2026-12-04 | [Fitted lines and marks on charts](/notes-and-editor#the-time-series-table-and-charts). Draw a least-squares line with its equation and R², and lay reference lines and bands over the data, from the settings or by asking the chat. |
| **v0.190.0** | 2026-12-03 | [Talk to the AI by voice](/voice-notes#ask-ai-by-voice). While writing by voice, a question or request reaches the AI without addressing it, and a suggestion goes in when you say "apply it". |
| **v0.189.0** | 2026-12-03 | [Ask the chat for a new chart](/ai-chat-and-ask#asking-for-a-new-chart). With a table in the note, the AI suggests a chart to add; press Apply and it goes in after the table. |
| **v0.188.0** | 2026-12-03 | [HTML screens from AI answers](/notes-and-editor#html-preview). A small screen the AI wrote in HTML runs in the chat when you press Run, in a frame that gets none of your data, and can be kept in a note. |
| **v0.188.0** | 2026-12-03 | [Write by voice](/voice-notes#write-by-voice). Without mouse or keyboard, what you say goes into the note. A recording can also be sorted into steps afterwards. |
| **v0.186.0** | 2026-12-03 | [Diagrams from text](/notes-and-editor#diagrams). Flowcharts and sequence diagrams written in Mermaid are drawn in chat answers and in a Diagram block in notes. |
| **v0.185.0** | 2026-12-03 | [Ask the chat for a chart look](/ai-chat-and-ask#asking-for-a-chart-look). Say how a chart should look; the AI suggests the change as a card you apply or skip. |
| **v0.184.0** | 2026-12-02 | [Chart figure types and drawing](/notes-and-editor#chart-figure-types). Save settings as a type and share it; add error bars, row-order lines and equal axis scales. |
| **v0.183.0** | 2026-12-02 | [Calling a tool from a note](/notes-and-editor#calling-a-tool-from-a-note). Without AI, type values or pick a table column and the MCP App goes into the note. |
| **v0.181.0** | 2026-12-02 | [Panels from connected servers in chat](/ai-chat-and-ask#panels-from-connected-servers). When the AI uses a tool that has a panel, the panel opens under the answer — a structure you can turn, for example. |
| **v0.180.0** | 2026-12-02 | [Export provenance for many notes at once](/storage-and-sync#bulk-prov-export) — selected notes or all of them as one ZIP of PROV-JSON-LD, with plan provenance and an index of how the notes connect. |
| **v0.178.0** | 2026-12-02 | [Memo from any app](/mobile#memo-from-any-app). One key opens a small memo window while you use another app. |
| **v0.177.3** | 2026-12-01 | [Find text in a web page, document or conversation](/materials-and-citations#finding-text-in-a-material) — `⌘F` also works in the reader view, Office previews, data files and AI conversations. <!--chip: Find inside a material--> |
| **v0.177.0** | 2026-12-01 | [YouTube videos](/materials-and-citations#reading-materials-side-peek-and-reader-view) open as a card with title, channel and thumbnail, and play in place on the macOS desktop app and the web version. <!--chip: YouTube cards and playback--> |

## November 2026 {#m-2026-11}

<a id="chapter-8"></a>From papers to a plan, to the record, to a saved point sealed as evidence. Web pages and AI conversations come in too.

![A plan note made from a chat](/screenshots/plan-note-from-chat.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.173.0** | 2026-11-26 | [Ask the chat to edit a note or skill](/ai-chat-and-ask#asking-the-chat-to-edit) — ask the chat to fix something and it puts a card of block-by-block old and new changes under its reply, and nothing changes until you press **Apply**. <!--chip: Suggested edits from chat--> |
| **v0.147.0** | 2026-11-18 | [Bring in AI conversations](/materials-and-citations#bring-in-ai-conversations) — in the desktop app, each Claude Code conversation can be kept as one material, with your messages and excerpts of the AI's replies. |
| **v0.127.0** | 2026-11-09 | [Seal a saved point as evidence](/notes-and-editor#seal-as-evidence) — a saved point in a note's history is sealed with two outside timestamp proofs, and the **Export evidence** zip can be checked by anyone with `openssl` and `ots`. |
| **v0.122.0** | 2026-11-06 | [From papers to the next experiment's plan](/ai-chat-and-ask#making-an-experiment-plan) — steps from several papers share one name per operation, material and instrument, and **Make an experiment plan** makes a plan note. <!--chip: From papers to an experiment plan--> |
| **v0.112.0** | 2026-11-04 | [Web clip](/web-clip) — a Chrome extension sends the text you select on a page as a memo with the page as its source, quoted in that page's note in the "Web clips" folder. |

::: details More in November

| Version | Date | Milestone |
|---|---|---|
| **v0.175.0** | 2026-11-30 | [Reactions on memos and knowledge pages](/knowledge-layer#reactions) — you can mark what you read with **Makes sense** or **Spark**, in the knowledge list, a page heading or a memo, and filter by them later. <!--chip: Reactions--> |
| **v0.171.0** | 2026-11-25 | [Put phone captures into the note you have open](/mobile#inbox-beside-the-note) — with an inbox folder connected, the **Mobile** icon at the right edge of a note lists new captures, and a drag or double-click puts one in. <!--chip: Phone captures beside the note--> |
| **v0.169.0** | 2026-11-25 | [See the notes you went back to, on Home](/notes-and-editor#the-notes-list) — a note you change on a later day also appears on that day as an **Updated** row, while staying on the day it was made, and only your own notes get one. <!--chip: Updated rows on Home--> |
| **v0.168.0** | 2026-11-25 | [A shorter model assignment](/ai-setup#model-assignment) — with one model the assignment is one line, **All three tiers use "(model name)"**, and with two or more each tier's description is just its uses. <!--chip: One-line model assignment--> |
| **v0.167.0** | 2026-11-25 | [Rename a material](/materials-and-citations#renaming-materials) — a URL material can be given a name in your own words, and materials and chats can also be renamed from the material peek and the chat list. <!--chip: Rename URLs and chats--> |
| **v0.164.0** | 2026-11-24 | [See what other people shared, on Home](/storage-and-sync#shared-records-on-home) — switching the who switch on Home to **Shared authors** lists the notes other people put in the shared folders by day (desktop app). <!--chip: Shared records on Home--> |
| **v0.163.0** | 2026-11-24 | [Bring in files you attach in a chat](/mcp-server#files-you-attach-in-a-chat) — ask ChatGPT (or Codex) to add a file you attached, and it waits for **Bring in** (desktop app); only files in a few set folders can be offered. <!--chip: Chat attachments--> |
| **v0.160.0** | 2026-11-24 | [See the shared records for each row of a plan](/storage-and-sync#records-by-plan-row) — once a plan is shared, the notes people create from its rows and share are listed by row with who shared them and when (desktop app). <!--chip: Records by plan row--> |
| **v0.158.0** | 2026-11-24 | [Ask how to use Graphium](/ai-chat-and-ask#asking-how-to-use-graphium) in chat: "Ask how to" in the left nav answers from the manual bundled in the app, down to the steps, without reading your notes. <!--chip: Ask how to--> |
| **v0.156.0** | 2026-11-23 | [Speak instead of typing](/ai-chat-and-ask#speaking-instead-of-typing) in the ⌘K box and both chat inputs (desktop app); the speech becomes text on your computer and is only put into the box. <!--chip: Voice input--> |
| **v0.155.0** | 2026-11-22 | [A source date apart from the creation date](/notes-and-editor#source-date) — a note can carry the date of its source, even just a year, and the **Source date** column puts your notes and brought-in sources on one timeline. <!--chip: Source date on notes--> |
| **v0.154.0** | 2026-11-22 | [A note is a plan by its own setting, not by its folder](/notes-and-editor#folders) — **Treat as a plan** in a note's **⋯** menu, or the Plan Template, makes a plan note that stays a plan in any folder. <!--chip: Plans by their own setting--> |
| **v0.153.0** | 2026-11-20 | [Show a linked file or import it as a table](/materials-and-citations#linked-read) — a linked PDF or image can be shown in place and a linked CSV imported as a table from **/data**, without copying the original. |
| **v0.151.0** | 2026-11-19 | [Let others update a shared note, one after another](/storage-and-sync#accept-updates) — the author of a shared note can accept updates from others, nothing is overwritten if someone updated first, and the last five versions can be restored. |
| **v0.149.0** | 2026-11-19 | [Find a brought-in AI conversation by what was said, and make knowledge from it](/materials-and-citations#bring-in-ai-conversations) — `⌘K`, the conversation list and the MCP server find a conversation by its words, and the ones where you wrote the most are offered for knowledge. |
| **v0.148.0** | 2026-11-19 | [Name a linked file as the source data](/materials-and-citations#source-data) — a small table or figure you brought in can record the linked raw file it came from, and the asset graph and provenance export lead back to it. |
| **v0.146.0** | 2026-11-18 | [Link a file without copying it](/materials-and-citations#linked-files) — on the desktop app, a file inside a registered linked folder can be linked as a material, with only its location kept and nothing copied. |
| **v0.145.0** | 2026-11-18 | [Handwriting photos are easier to find on a Mac](/materials-and-citations#reading-text-from-images-ocr) — the macOS desktop app keeps the system's own reading of an image only for search, so what is shown, copied and exported does not change. |
| **v0.144.0** | 2026-11-18 | [Bring in only part of a large file](/notes-and-editor#bringing-in-part-of-a-file) — the **Filter** section of the import screen keeps the columns and the rows you choose, so the note gets a small copy of only what matches. |
| **v0.143.0** | 2026-11-18 | [Narrow Home to one folder](/notes-and-editor#the-notes-list) — the **Folder** button on Home narrows the list, calendar and search to one folder, and in the desktop app a note is also found by words spoken in its recording. |
| **v0.142.0** | 2026-11-18 | [Images are read by an on-device model](/materials-and-citations#reading-text-from-images-ocr) — the desktop app reads text in images with the on-device PP-OCRv6 small, and Tesseract reads until it arrives and in the browser version. |
| **v0.140.0** | 2026-11-17 | [Export a note to Word](/storage-and-sync#export-to-word) — **Word (.docx)** in the note menu saves headings, tables, stored images and charts in a Word file; images at an external URL go in as links. <!--chip: Export to Word--> |
| **v0.139.0** | 2026-11-17 | [Readable copies of shared notes](/storage-and-sync#readable-copies) — a shared folder can also hold shared notes as Markdown with provenance, readable without Graphium; AI chats, edit history and memos are left out. <!--chip: Readable copies in the shared folder--> |
| **v0.137.3** | 2026-11-16 | [A page tells you when a note changed under it](/knowledge-layer#sources-behind-sentences) — opening a Topic or Q&A page lists notes whose copied passage is gone, with **Re-read this note**, and no AI is involved. <!--chip: Notice when a note changed--> |
| **v0.137.0** | 2026-11-15 | [Photos and audio from your phone are read on arrival](/mobile#sending-captures-to-your-desktop) — after an inbox import, the desktop app reads photos and transcribes audio on its own, and over MCP the assistant offers to save at a conclusion. <!--chip: Phone captures read on arrival--> |
| **v0.136.0** | 2026-11-15 | [Use your notes from the ChatGPT desktop app](/mcp-server#register-from-the-app) — settings now has a ChatGPT row, and **Register** lets Work-mode conversations in the ChatGPT desktop app search your notes and save new ones. <!--chip: Use from ChatGPT--> |
| **v0.134.0** | 2026-11-14 | [Your assistant runs the AI steps and draws the graphs](/mcp-server#topics-from-your-assistant) — over MCP, assistants like Claude can use their own model to [turn a paper into a procedure note](/mcp-server#procedure-notes-from-your-assistant), make or revise topics, and [draw graphs](/mcp-server#graphs-in-the-conversation) in the conversation. <!--chip: AI steps and graphs over MCP--> |
| **v0.133.0** | 2026-11-14 | [Each topic sentence keeps the passage it came from](/knowledge-layer#sources-behind-sentences) — each sentence keeps the source passage it restates, checked against the source without AI before saving, and `@source` opens the PDF at that passage. <!--chip: The passage behind each sentence--> |
| **v0.130.0** | 2026-11-13 | [Open a note in a separate window](/notes-and-editor#open-in-a-separate-window) — **Open in a separate window** in the side peek header moves a note to its own window, where it stays editable. <!--chip: Open in a separate window--> |
| **v0.129.0** | 2026-11-10 | [Seeing a note inside the conversation](/mcp-server#note-preview-in-the-conversation) — in clients that support MCP Apps (such as Claude Desktop), a note can be shown inside the conversation as a read-only view. |
| **v0.128.0** | 2026-11-09 | [Seeing what the AI read and used](/ai-chat-and-ask#seeing-what-the-ai-read-and-used) — on a wide window the global graph sits beside the chat and colors the pages the AI read and the pages it cited for each answer. <!--chip: What the AI read and used--> |
| **v0.126.0** | 2026-11-09 | [A Search button and tabs in the left nav](/notes-and-editor#the-notes-list) — the left nav gets a **Search** button and **Notes / Knowledge / Materials / Chat** tabs, so Knowledge and Materials are one click away while you write. <!--chip: Search button and tabs--> |
| **v0.125.6** | 2026-11-09 | [Use only the tiers your AI can handle](/ai-setup#turning-a-tier-on-or-off) — the standard and advanced (formerly precise) tiers can each be turned off, which hides their features while what you already made stays. <!--chip: Turn tiers on or off--> |
| **v0.125.0** | 2026-11-08 | [Choose AI models by how demanding the work is](/ai-setup#model-assignment) — models are assigned in three tiers (default, standard, precise), each falling back to the one below, so one small model is enough to start. <!--chip: Models by task difficulty--> |
| **v0.124.0** | 2026-11-06 | [All your templates in one list](/notes-and-editor#the-template-list) — **Templates** in the left nav lists built-in, your own and shared templates, and exports one to a file with its images and PDFs. |
| **v0.123.2** | 2026-11-06 | [Where this plan comes from](/ai-chat-and-ask#where-the-plan-comes-from) — an experiment plan note ends with what each condition, material, instrument and step rests on, with items that differ from sources or are unwritten set apart. |
| **v0.122.0** | 2026-11-06 | [A shared folder for each audience](/storage-and-sync#several-shared-folders) — register folders for different audiences, such as the whole organization and one team, and choose where each share goes; folder permissions decide who reads. |
| **v0.121.0** | 2026-11-06 | [Quote from a PDF next to your note, and go back to the sentence](/materials-and-citations#quote-in-note) — select text in a material open in the side peek and press **Quote in note** to make a quote memo; **Open source** opens the PDF with that sentence marked. <!--chip: Quote from a PDF and jump back--> |
| **v0.120.0** | 2026-11-05 | [The AI writes Korean too](/settings#display-language) — with the Korean UI, knowledge pages, summaries, meeting notes and chat replies come back in Korean. |
| **v0.119.0** | 2026-11-05 | [Graphium in Korean](/settings#display-language) — choose **한국어** under Settings → Display & Language and the whole UI switches to Korean. |
| **v0.118.0** | 2026-11-05 | [One Tidy up for me, and it writes both sides](/knowledge-layer#log-and-upkeep) — the Upkeep screen has two tabs, **Upkeep** and **Upkeep history**, and one press runs the source check; where sources or pages disagree, the AI writes both sides. <!--chip: Tidy-up writes both sides--> |
| **v0.117.0** | 2026-11-04 | [Tidy up your knowledge for you](/knowledge-layer#log-and-upkeep) — one press of **Tidy up for me** has the AI check your knowledge, merge duplicates and rebuild outdated pages, all undoable; what needs you stays folded away. |
| **v0.116.0** | 2026-11-04 | [The AI follows what you recorded](/ai-chat-and-ask#letting-the-ai-search-again) — when you let the AI search again, it can find notes that used a material or tool and trace a result, showing each lookup (experimental). |
| **v0.115.0** | 2026-11-04 | [Register Graphium with Claude or Codex from Settings](/mcp-server#register-from-the-app) — on the desktop app, one press of **Register** lets Claude Desktop, Claude Code and Codex search and save to your notes, with no build. <!--chip: Register with Claude or Codex--> |
| **v0.114.0** | 2026-11-04 | [The chat asks before a tool changes something](/ai-setup#asking-before-a-tool-changes-something) — before the AI posts, sends or deletes through a connected tool, it shows what it will send and waits for **Run it**; read-only tools run without asking. <!--chip: Confirm before a tool writes--> |
| **v0.113.0** | 2026-11-04 | [Connect external tools by picking one and pasting a key](/ai-setup#pick-a-tool-and-paste-a-key) — no MCP JSON to write: pick from a checked list (Tavily web search for now) or a search of the official MCP Registry, then paste a key. <!--chip: Connect tools by pasting a key--> |
| **v0.111.0** | 2026-11-03 | [Images in a chat message](/ai-chat-and-ask#adding-images-to-a-message) — paste, drop or attach up to four photos or screenshots to a chat; a model that cannot see images gets the text read from them on your device. |
| **v0.110.0** | 2026-11-02 | [Talk about one folder only](/ai-chat-and-ask#chat-without-a-note-open) — the **Folder to search** chip limits the AI to that folder's notes and knowledge; via MCP an assistant can save a conversation into a folder and search it. |

:::

## October 2026 {#m-2026-10}

<a id="chapter-7"></a>Voice notes, your own templates and column attributes arrive, and outside assistants can help tend your knowledge.

![A voice note block](/screenshots/voice-note-block.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.105.0** | 2026-10-30 | [One table, with column attributes](/notes-and-editor#the-index-table) — the ⋮⋮ above a column adds a date/time column or links rows to notes, so one table can hold the experiment name and a date/time. <!--chip: Column attributes--> |
| **v0.99.0** | 2026-10-27 | [Embeddings made on your own computer](/settings#ai) — searching by meaning works with any AI provider, using bge-m3 by default, and nothing leaves the machine. <!--chip: On-device embeddings--> <!--area: ask--> |
| **v0.91.0** | 2026-10-20 | [Voice notes](/voice-notes) — choose **Voice note** in the **+ Note ▾** menu (or type `/audio`) to record a meeting on your computer and turn it into a transcript, with the audio never leaving it. |
| **v0.88.0** | 2026-10-09 | [Your own templates](/notes-and-editor#templates) — choose **Save as template** in a note’s **⋯** menu to keep the page as your own template, which appears as **Mine** in the `/template` picker. |
| **v0.87.0** | 2026-10-07 | [Upkeep you can undo, and upkeep from an outside AI](/knowledge-layer#undo-maintenance) — merges, regenerations and archives of knowledge pages can be undone from the **Upkeep history** tab, and the same upkeep works through MCP. <!--chip: Undo upkeep, upkeep over MCP--> |

::: details More in October

| Version | Date | Milestone |
|---|---|---|
| **v0.109.0** | 2026-10-30 | [Memos reach more places](/materials-and-citations#memo-markers-on-materials) — memos on images, videos and PDFs show as markers on the picture, `⌘⇧M` writes a memo on whatever you are looking at, and connections can carry memos. |
| **v0.108.0** | 2026-10-30 | [Bringing edits back from Word, Excel or PowerPoint](/materials-and-citations#bringing-edits-back) — edit the copy and come back: a material nothing cites is replaced, and a cited one is kept with the edits added as a new version. <!--chip: Bring edits back from Office--> |
| **v0.107.0** | 2026-10-30 | [Excel and PowerPoint in the side peek](/materials-and-citations#reading-materials-side-peek-and-reader-view) — sheets open as sortable tables and slides as text; on the desktop, **Open in app** opens a read-only copy in Word, Excel or PowerPoint. |
| **v0.106.0** | 2026-10-30 | [Protecting columns](/notes-and-editor#protecting-columns) — guard a column handed over in a template against accidental edits; cells a calculation writes are protected automatically, the reference cell stays editable. |
| **v0.104.0** | 2026-10-29 | [Exporting a plan](/labels-and-provenance#plan-prov-export) — a plan note exports itself and its operation notes as one PROV-JSON-LD file that includes memos and the note body, so an AI reading it sees what you wrote. |
| **v0.102.0** | 2026-10-29 | [Side by side from ⌘K](/ai-chat-and-ask#finding-notes) — while you write, a note or asset chosen in the Composer opens in the side peek, with no link and no trace in provenance; `⇧Enter` goes there instead. |
| **v0.101.0** | 2026-10-28 | [Reading one cell](/notes-and-editor#reading-one-cell) — `cell("table", "row", "column")` reads one value by the name in the first column, so calculations work between single cells and survive rows moving. |
| **v0.100.0** | 2026-10-28 | [Editing your own templates](/notes-and-editor#templates) — **Edit contents** in the template list opens a template in the note editor with autosave, and **Revert changes** restores what it had when opened. |
| **v0.98.0** | 2026-10-27 | [Having your assistant make insights](/mcp-server#having-your-assistant-make-insights) across your claims with its own model, going through the app's four review checks. |
| **v0.97.0** | 2026-10-26 | [Having your assistant make claims](/mcp-server#having-your-assistant-make-claims) — claims are made from a note, memo, PDF, Word file or web page with the assistant's own model, and each run can be undone in one step. |
| **v0.96.0** | 2026-10-26 | [Taking notes during a voice note](/voice-notes#notes) beside the recording, which clean-up and summaries read as hints; **Write out** sends the transcript, clean copy or summary to a note or file. |
| **v0.95.8** | 2026-10-26 | [Choosing where to connect](/ai-setup#choose-where-to-connect) — adding AI starts with "Where do you want to connect?" and one list of cloud services you can narrow to free tiers; pasting a key checks the connection. |
| **v0.95.7** | 2026-10-26 | [Chat without a note open](/ai-chat-and-ask#chat-without-a-note-open) — chat without a note is a two-column screen with a date-grouped chat list and the conversation; the **Grounding** chip remembers **Internal** and **External** per chat. <!--chip: Two-column chat screen--> |
| **v0.94.9** | 2026-10-22 | [Your to-dos and task tools](/mcp-server#your-to-dos-and-task-tools) — an assistant can read unchecked to-dos across your notes with `list_todos`; Graphium only records them and has no due date, owner or priority. |
| **v0.94.8** | 2026-10-22 | [Choosing from services with a free tier](/ai-setup#free-tier-services) — while no model is registered, AI settings lists free-to-use services with the same facts, and Connect opens the form with the address filled in. <!--chip: Free-tier services--> |
| **v0.94.7** | 2026-10-22 | [Lineage as a stack from the origin](/labels-and-provenance#graph-views-beyond-one-note) — the Lineage tab reads downward from the note's origin, with derived notes grouped under the heading they came from; click a card to open it in place. |
| **v0.94.6** | 2026-10-22 | [Naming lines in a plan's Operations graph](/labels-and-provenance#the-provenance-graph-panel) — lines can carry your own names, and operation nodes can be arranged by hand even when the plan has several tables. <!--chip: Named lines in a plan graph--> |
| **v0.94.5** | 2026-10-22 | [Named islands in the Global Graph](/labels-and-provenance#graph-views-beyond-one-note) — topic islands are grouped by topic similarity and named after the topic at their center; click a name to see its topics and most cited sources. |
| **v0.94.0** | 2026-10-21 | [Hiding names and contact details](/voice-notes#hiding) — the clean copy and summary replace people, organizations, contact details and ID numbers with placeholders, and only those can be added to the note. |
| **v0.93.0** | 2026-10-21 | [Letting the AI search again](/ai-chat-and-ask#letting-the-ai-search-again) — in **Internal** and **External** chats the AI can search your notes and Knowledge again in its own words (experimental, off by default). |
| **v0.92.2** | 2026-10-21 | [Connect GitHub Copilot with one button](/ai-setup#connect-github-copilot-with-one-button) — **Use your GitHub account** in **Settings → AI** connects Copilot without a terminal or an API key. <!--chip: One-button GitHub Copilot--> |
| **v0.92.0** | 2026-10-20 | [Voice notes](/voice-notes#transcript-block) — a finished voice note block has **Transcript**, **Clean copy** and **Summary** tabs, and **Add to note** puts only what you choose into the note. <!--chip: Voice note clean-up and summary--> |
| **v0.86.0** | 2026-10-02 | [Box selection](/notes-and-editor#selecting-multiple-blocks) — drag from the blank margin beside the text to draw a box and select every block it touches. |
| **v0.85.1** | 2026-10-01 | [A4 page breaks and A4 by default](/notes-and-editor#a4-width) — the A4 sheet marks where printing starts a new page, and **Start new notes on A4 width** in Settings opens the notes you start on A4. <!--chip: A4 page breaks--> |

:::

## September 2026 {#m-2026-09}

<a id="chapter-6"></a>Bring in the files you already have, propose changes to shared notes, and check knowledge against its sources.

![The source check list](/screenshots/source-check-list.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.78.0** | 2026-09-17 | [Topics are built from your sources](/knowledge-layer#the-kinds) — adding a note, PDF, Word doc, URL or chat to knowledge makes the AI read it, pick the topics it adds to, and revise each one citing the source directly. <!--chip: Topics built from sources--> |
| **v0.77.0** | 2026-09-17 | [Source check](/ai-grounding) — check whether claims and topic points are actually written in the sources they cite, with each result kept alongside the quote from the original. |
| **v0.74.0** | 2026-09-15 | [Processes that span notes](/labels-and-provenance#step-blocks) — a note in the **Plan** folder becomes a plan, notes made from its table rows are its **operations**, and the Global Graph gains a **Timeline** mode. |
| **v0.67.0** | 2026-09-08 | [Propose changes to a shared note, and take them in](/storage-and-sync#propose-changes) — fork a shared note, edit it, and share it back as a proposal; the author reads a three-way diff, ticks what to keep, and takes it in. <!--chip: Propose changes to a shared note--> |
| **v0.63.0** | 2026-09-08 | [Bring in what you already have](/materials-and-citations#bring-in-what-you-already-have) — Markdown becomes notes, PDF, Word, images and delimited data become materials, and folders come along as they were. |

::: details More in September

| Version | Date | Milestone |
|---|---|---|
| **v0.85.0** | 2026-09-30 | [Writing on A4 width](/notes-and-editor#a4-width) — choose **Write on A4 width** in a note’s **⋯** menu to write on an A4 sheet whose text column matches the printed page. |
| **v0.84.0** | 2026-09-30 | [Zoom and small screens](/desktop-app#desktop-shortcuts) — the desktop app zooms the whole window with `⌘−` / `⌘+` / `⌘0` (`Ctrl` on Windows), and the level is remembered. <!--area: app--> |
| **v0.83.0** | 2026-09-25 | [A Global Graph with structure](/labels-and-provenance#the-provenance-graph-panel) — single-link claims and sources fold into their note, and connected notes settle into islands. |
| **v0.82.0** | 2026-09-25 | [Operations grouped by table](/labels-and-provenance#step-blocks) — a plan with several tables of this kind draws one band per table in its Operations flow, so each reads as a layer. |
| **v0.81.3** | 2026-09-24 | [The full check suggests what to investigate next](/knowledge-layer#worth-investigating) — the full check lists questions whose answer would change a page, separate from the issues, and **Ask in chat** starts a conversation. <!--chip: What to investigate next--> |
| **v0.81.1** | 2026-09-18 | [Knowledge Schema](/knowledge-layer#knowledge-schema) — one editable built-in document sets the conventions for Topics, Q&A, and Claims: citations, incremental revision, and upkeep. |
| **v0.81.0** | 2026-09-18 | [A chat that isn't about a note](/ai-chat-and-ask#chat-without-a-note-open) — the **Chat** entry in the sidebar holds conversations that belong to no particular note and answer by cross-searching your notes and Knowledge. |
| **v0.80.0** | 2026-09-18 | [Long sources are read in windows](/knowledge-layer#notes-vs-knowledge) — topics read a long document in full, in overlapping windows, and source check shows where a quote sits, such as the page of a PDF. |
| **v0.79.0** | 2026-09-18 | [Q&A pages](/knowledge-layer#keeping-a-whole-qa) — a good AI chat answer can be kept as a single knowledge page titled by the question, and the MCP server’s `save_answer` creates the same page. |
| **v0.76.0** | 2026-09-16 | [Add all to knowledge](/materials-and-citations#bring-in-what-you-already-have) — everything you just brought in goes into the knowledge pipeline in one go, right from the intake report. |
| **v0.75.0** | 2026-09-16 | Claims gather on [Topic](/knowledge-layer#the-kinds) pages by concept, similar topics can be [merged](/knowledge-layer#merging-topics), and [insights and world grounding](/settings#ai) start off on a fresh install. <!--chip: Topics--> |
| **v0.73.0** | 2026-09-15 | [Legend scope and a panel’s own corner](/notes-and-editor#the-time-series-table-and-charts) — the legend of a split figure is either one for the whole figure or one per panel. <!--chip: Legend scope per panel--> |
| **v0.72.0** | 2026-09-11 | [Line up measurements taken at different points](/notes-and-editor#fitting-a-curve) — `polyfit` and `polyval` in a calculation block fit one measured quantity as a polynomial and read it back at another instrument’s points. <!--chip: Curve fitting (polyfit)--> |
| **v0.71.0** | 2026-09-11 | [Split a chart into panels](/notes-and-editor#the-time-series-table-and-charts) — one chart block can hold a grid of plots, with each series assigned to a panel and each panel keeping its own axes. |
| **v0.70.0** | 2026-09-11 | [Typeset chart axis and legend labels](/notes-and-editor#the-time-series-table-and-charts) — axis labels and series display labels take LaTeX markup, so a figure keeps the typesetting it would have in a paper. <!--chip: Typeset chart labels--> |
| **v0.68.0** | 2026-09-08 | [Find text inside a PDF](/materials-and-citations#finding-text-in-a-pdf) (`⌘F`) — search the PDF you are reading, with every match highlighted across pages and `Enter` walking through them. |
| **v0.66.0** | 2026-09-08 | Extract slides and sheets from Office files that are already in your library. <!--chip: Slides and sheets from Office files--> <!--area: collect--> |
| **v0.65.0** | 2026-09-08 | PowerPoint and Excel become materials (slide text, images, sheets as tables), and re-imported files no longer duplicate notes. <!--chip: PowerPoint and Excel import--> <!--area: collect--> |
| **v0.64.0** | 2026-09-08 | [Tables move between the note and the library](/notes-and-editor#moving-between-the-two-forms) — a note table becomes a data table and back, and a data table returns to the note while it stays under 1,000 rows, keeping its name and link to the asset. <!--chip: Tables to data tables and back--> |
| **v0.62.0** | 2026-09-08 | [Data tables](/notes-and-editor#data-tables) — a measurement file with thousands of rows stays an asset and shows in the note by reference; a note table is refused above 1,000 rows. |
| **v0.61.1** | 2026-09-08 | [Shift-click to select a range](/notes-and-editor#the-notes-list) — works in every list (notes, knowledge, materials, memos), alongside drag selection. |
| **v0.61.0** | 2026-09-08 | [Shared copies leave out AI chats and edit history](/storage-and-sync#publish-and-unpublish) — sharing hands over the record only, leaving out AI chats and edit history unless a Settings switch (or the bulk share checkbox) includes them. <!--chip: Shares leave out chats and history--> |
| **v0.60.0** | 2026-09-08 | [Stages inside a step](/labels-and-provenance#editing-from-the-graph) — a parameter table can hold more than one row, each row a stage of the step, and **Add stage** in the flow panel records the next conditions. |
| **v0.59.0** | 2026-09-07 | [Ask AI about a shared note](/ai-chat-and-ask#asking-about-a-shared-note) — ask from the **Ask AI** rail of a shared entry opened in full view, grounded in the shared text; the conversation stays on your device. |
| **v0.58.0** | 2026-09-07 | [Open a shared entry in full view](/storage-and-sync#browse-and-fork) — double-click or press **Open in full view** to read at full width, with a right-hand rail for Comments, History, Process, and Backlinks. |
| **v0.57.0** | 2026-09-06 | [Reply with a comment](/storage-and-sync#reply-with-a-comment) — comment on a shared entry or one of its paragraphs and reply in a thread; the author sees the thread beside their own note. |
| **v0.56.0** | 2026-09-06 | [Memos take folders too](/mobile#the-memo-gallery) — memos file into the same folders as notes and materials, chosen from the picker left of **New memo**. |
| **v0.55.0** | 2026-09-04 | [See where a capture lands before you send it](/mobile#sending-captures-to-your-desktop) — pick a folder in **Send into** at the top of the phone screen and the photos and notes you send arrive already filed there. <!--chip: Capture destination--> |
| **v0.54.0** | 2026-09-04 | [The shared library mirrors your own sidebar](/storage-and-sync#browse-and-fork) — labels, Processes and Assets tabs collect what is inside shared notes, and a page can be shared as a template. <!--chip: Shared library tabs, shared templates--> |
| **v0.53.0** | 2026-09-03 | [Shared notes keep their folder](/storage-and-sync#browse-and-fork) — a shared note carries its folder so the shared library can be filtered by it; forking leaves the folder behind. |
| **v0.52.0** | 2026-09-03 | [Filing, by hand or by dropping](/notes-and-editor#folders) — drag a note onto a folder to move it, hold Cmd to put it in both; materials take folders too. <!--chip: Drag into folders--> |
| **v0.51.0** | 2026-09-01 | [Folders you can navigate, not just filter](/notes-and-editor#folders) — a breadcrumb shows the current folder and takes you back up, and **New in folder** starts a note already inside it. <!--chip: Navigate folders--> |
| **v0.50.0** | 2026-09-01 | [Calculations can read your tables](/notes-and-editor#calculations) — a calc block can read a column of a table in the same note, so a total follows the rows you actually recorded. <!--chip: Calculations read tables--> |

:::

## August 2026 {#m-2026-08}

<a id="chapter-5"></a>Tables, charts and calculations, folders to file things in, a team to share with, and assistants that can ask your notes.

![The shared library](/screenshots/shared-library.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.49.0** | 2026-08-31 | [Folders for your notes](/notes-and-editor#folders) — open a folder in the sidebar to list only its notes; a note can sit in several folders, and folders nest one level deep. <!--chip: Folders--> |
| **v0.46.0** | 2026-08-28 | [Your notes can answer from an AI assistant](/mcp-server) — Graphium runs as an MCP server, so Claude Desktop, Claude Code, Cursor and other MCP clients can search your notes and write a conclusion back. <!--chip: Graphium as an MCP server--> |
| **v0.39.0** | 2026-08-17 | [Search reaches into note bodies and asset text](/ai-chat-and-ask#finding-notes) — a full-text index kept on this device means no AI model is needed and it works offline. <!--chip: Full-text search of notes and assets--> |
| **v0.34.0** | 2026-08-13 | [Date/time columns and charts](/notes-and-editor#the-time-series-table-and-charts): rows stamp their own date and time, and a chart block draws tables in a publication-ready style, with tables overlaid and two Y axes when units differ. |
| **v0.33.0** | 2026-08-13 | [Run AI on a GitHub Copilot plan](/ai-setup#adding-a-model) — no API key, through the signed-in `copilot` CLI; this release also removes the Claude subscription provider. |

::: details More in August

| Version | Date | Milestone |
|---|---|---|
| **v0.48.0** | 2026-08-31 | [Tables hold up to real data](/notes-and-editor#tables) — a long table opens in an expanded view and sorts by column, and cells can carry the data file behind a number and images inline. <!--chip: Expand and sort tables--> |
| **v0.47.0** | 2026-08-28 | [Headings fold away what sits under them](/notes-and-editor#collapsing-headings) — click the arrow beside a heading to fold everything down to the next heading of the same or higher level; it is a view setting, so exports keep the full text. <!--chip: Collapsible headings--> |
| **v0.45.0** | 2026-08-25 | [You can see why the AI found what it found](/faq) — insight scanning reports the coverage it measured ("covered n/m"), so "no new insights" tells you whether everything was looked at. <!--chip: Insight scan coverage--> <!--area: know--> |
| **v0.44.0** | 2026-08-25 | [Knowledge travels to the team too](/storage-and-sync#share-knowledge-pages-too) — summaries, claims and insights share and fork like notes, and can be shared in bulk from the lists. <!--chip: Share knowledge pages--> |
| **v0.43.0** | 2026-08-25 | [Graphs remember how you arrange them](/labels-and-provenance#arranging-graphs-by-hand) — drag nodes and the arrangement is kept per graph across sessions and devices; a reset button returns to automatic layout. <!--chip: Arrange graphs by hand--> |
| **v0.42.0** | 2026-08-24 | [Reference another note's output as this step's input](/labels-and-provenance) — the Prev-step chip reaches across notes, adding a row to the input table whose name is a blue link back to the source. <!--chip: Reference another note's output--> |
| **v0.41.0** | 2026-08-21 | [Copy a process into a new note](/labels-and-provenance#process-list) — pick a past process from the list and start the next run from a full copy, with where it came from recorded in both notes' lineage. |
| **v0.40.0** | 2026-08-20 | [Inherit from past steps](/labels-and-provenance#inheriting-from-past-steps) — pick a past step name from the step's icon, and the parameters, materials and tools it recorded are added **empty**. |
| **v0.38.0** | 2026-08-17 | [Charts draw series straight from data assets](/notes-and-editor#the-time-series-table-and-charts) — a series can come from a `.csv` / `.txt` / `.dat` in your asset library, so it overlays on a figure in another note without pasting its table. <!--chip: Charts from data assets--> |
| **v0.37.0** | 2026-08-14 | [The same file stops arriving twice](/materials-and-citations#bringing-the-same-file-in-twice) — dropping a file already in your library reuses that material, and since the check reads contents, a renamed copy is recognised too. <!--chip: No duplicate files--> |
| **v0.36.0** | 2026-08-14 | [Turn measurement data into tables](/notes-and-editor#importing-measurement-data) — the `.csv` / `.txt` / `.dat` files instruments write, preamble and all, with how they were read and the measurement conditions kept as provenance. |
| **v0.35.0** | 2026-08-13 | [Calculations run in the note](/notes-and-editor#calculations) — write `target = 5 g` and the calculation runs with units carried through. `⌘D` duplicates a block, and `⌘K` opens from any screen. |
| **v0.32.0** | 2026-08-13 | [A readable line width](/notes-and-editor#readable-line-width) by default — on wide screens the note body becomes a centered column, with a per-note **Full width** toggle for wide tables and charts. |
| **v0.31.0** | 2026-08-12 | [Cite shared entries in your notes](/storage-and-sync#cite-a-shared-entry-in-your-notes) — a **Cite shared entry** slash command inserts a citation card for a note, reference, or data file in the team's shared folder. |
| **v0.30.0** | 2026-08-09 | [Build procedures from the graph](/labels-and-provenance#editing-from-the-graph) — the flow view becomes a node editor, and adding or renaming steps and filling in their details lands in the note's own tables. |
| **v0.27.0** | 2026-08-03 | [Columns](/notes-and-editor#columns) — place blocks side by side, from the slash menu or by dropping a block on another's edge; narrow layouts stack on their own. |

:::

## July 2026 {#m-2026-07}

<a id="chapter-4"></a>Choose what an answer draws on; records gain steps and versions, and capture starts from your phone.

![A step block](/screenshots/step-block.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.23.1** | 2026-07-29 | [Capture on your phone, receive on your desktop](/mobile#sending-captures-to-your-desktop) through your own cloud storage. <!--chip: Capture on your phone--> |
| **v0.23.0** | 2026-07-28 | [Step blocks](/labels-and-provenance#step-blocks) — a real container for one action, with prev/next links that give the graph its order. |
| **v0.18.0** | 2026-07-15 | [Version snapshots](/notes-and-editor#version-snapshots) — pin a state, reopen it read-only, or fork a new note from it. The **Turn into** menu lands the same day. |
| **v0.17.1** | 2026-07-06 | [Chats stay with the note and keep running](/ai-chat-and-ask#chats-stay-with-the-note-and-keep-running) — switch away mid-answer and it still lands in the right place. <!--chip: Chats stay with the note--> |
| **v0.16.8** | 2026-07-02 | A [three-way grounding scope](/ai-chat-and-ask#choosing-what-grounds-the-answer) (external / internal / this note), and [turning a chat into knowledge](/knowledge-layer#saving-chat-findings-as-knowledge) through a candidate picker. <!--chip: Three scopes--> |

::: details More in July

| Version | Date | Milestone |
|---|---|---|
| **v0.26.0** | 2026-07-30 | [Voice memos](/mobile) record inside Graphium on your phone — tap to record, play it back, then capture — instead of bouncing through the OS recorder. |
| **v0.25.0** | 2026-07-30 | This manual goes live at `/Graphium/manual/`, in English and Japanese. <!--chip: This manual--> <!--area: app--> |
| **v0.24.0** | 2026-07-30 | [Write formulas without knowing LaTeX](/notes-and-editor#math) with a visual editor and symbol palette. Mobile capture is now a standard feature, and image OCR runs on upload and in bulk. <!--chip: Visual formula editor--> |
| **v0.21.0** | 2026-07-26 | [Read text from images](/materials-and-citations#reading-text-from-images-ocr) on your own device — photographed labels and screenshots become searchable. |
| **v0.19.2** | 2026-07-23 | [Block-anchored memos](/materials-and-citations#block-anchored-memos): a memo can point at one block, not just the note. |
| **v0.17.3** | 2026-07-13 | [Knowledge growth becomes provenance](/knowledge-layer#provenance-of-knowledge): every generation step is recorded as a PROV activity. <!--chip: Knowledge growth as provenance--> |
| **v0.16.10** | 2026-07-03 | [Edit, regenerate, and fork](/ai-chat-and-ask#editing-regenerating-and-forking) any message in a chat. `@mentions` follow renamed notes. |

:::

## June 2026 {#m-2026-06}

<a id="chapter-3"></a>Translate sources into notes, connect the AI to outside tools and the web, and see everything in one graph.

![An answer in chat](/screenshots/chat-answer.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.16.6** | 2026-06-30 | [Web search in chat](/ai-chat-and-ask#web-search-in-chat) — answers can reach past your own notes, and say which is which. |
| **v0.16.5** | 2026-06-29 | The [global graph](/labels-and-provenance#graph-views-beyond-one-note): every note, source, and knowledge entry in one layered view. |
| **v0.14.0** | 2026-06-05 | [Translate a PDF or web page into a note](/materials-and-citations#turning-materials-into-notes-and-knowledge-ai), page by page, with figures placed back where they belong. <!--chip: Translate a PDF or web page--> |
| **v0.13.6** | 2026-06-04 | [MCP servers](/ai-setup#mcp-servers) connect directly, so the AI can call external tools — web search, your own APIs. |

::: details More in June

| Version | Date | Milestone |
|---|---|---|
| **v0.16.0** | 2026-06-19 | Use a Claude subscription with **no API key**, through the `claude` CLI you already signed into. *(Removed in a later release; see [Setting up AI](/ai-setup).)* <!--chip: Claude subscription (later removed)--> |
| **v0.15.2** | 2026-06-08 | [Find in note](/notes-and-editor#finding-text-in-a-note) (`⌘F`). |

:::

## May 2026 {#m-2026-05}

<a id="chapter-2"></a>Notes start growing into knowledge, and sources sit beside the note you write from them.

![A knowledge page](/screenshots/knowledge-page-banner.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.9.2** | 2026-05-26 | [Reader view and side peek](/materials-and-citations#reading-materials-side-peek-and-reader-view) for PDFs and web pages — read a source beside your note and quote from it. |
| **v0.8.0** | 2026-05-21 | [World grounding](/ai-grounding) — position a claim against outside knowledge instead of trusting it blindly. **Windows** desktop builds start here. |
| **v0.7.0** | 2026-05-21 | The [Knowledge layer](/knowledge-layer) gets its full scaffolding: notes distil into claims, and claims generalize into insights, each citing its sources. <!--chip: Knowledge layer--> |
| **v0.6.0** | 2026-05-05 | [Team-shared storage](/storage-and-sync#sharing-notes-with-your-team) — publish a note to a shared folder and fork what others shared. |

::: details More in May

| Version | Date | Milestone |
|---|---|---|
| **v0.12.3** | 2026-05-29 | [Cite your own knowledge](/materials-and-citations#citing-knowledge-in-a-note) from the slash menu — `/claims` and `/insights` with multi-select. |
| **v0.12.0** | 2026-05-28 | The [Usage tab](/ai-setup#the-usage-tab): tokens and estimated cost per feature, so AI spending is never a surprise. |

:::

## April 2026 {#m-2026-04}

Use it without an account, choose where notes live, and take provenance out in a standard format.

| Version | Date | Milestone |
|---|---|---|
| **v0.5.0** | 2026-04-30 | [Inline labels](/labels-and-provenance#inline-labels) become first-class: mark a span as Input / Tool / Parameter / Output from the toolbar. macOS builds are signed and notarized. |
| **v0.3.10** | 2026-04-25 | Pick your own [storage folder](/storage-and-sync#changing-the-storage-folder) — point it at a synced folder and sync comes for free. |
| **v0.3.0** | 2026-04-12 | Notes work **without an account** (local storage), and the **desktop app** arrives with a bundled AI backend and auto-update; AI chat gains history. <!--chip: No account needed, desktop app--> <!--area: share--> |
| **v0.2.0** | 2026-04-08 | **PROV-JSON-LD export** — provenance leaves Graphium in a W3C standard format. Plus the PDF block and an audit trail of note edits. <!--area: trace--> |

## March 2026 {#m-2026-03}

<a id="chapter-1"></a>The first release: a block editor that remembers where things came from.

![The editor and its provenance graph](/screenshots/editor-with-graph_en.png)

| Version | Date | Milestone |
|---|---|---|
| **v0.1.0** | 2026-03-26 | First release: a block editor on BlockNote, provenance labels, derived notes, and a network graph of how notes relate. <!--area: trace--> |

## Requests welcome

Graphium grows with the people who use it. If something you need is missing — or something already here gets in your way — please tell me: [@kumagallium on X](https://x.com/kumagallium), or open an [issue](https://github.com/kumagallium/Graphium/issues) on GitHub.
