# Labels & provenance

This is the heart of Graphium. By splitting what you did into steps and marking the materials, tools, conditions, and outputs inside them, you turn an ordinary note into a machine-readable record of *how* a result came to be — a provenance graph built on the W3C PROV-DM standard. This page covers step blocks, the labels, the graph they produce, standards export, derived notes, and the bigger graph views that connect notes together.

The philosophy fits in two lines:

- **Steps and labels are always optional.** A note without a single one is a perfectly good note — see [Notes & editor](/notes-and-editor) for everyday writing.
- **The graph only shows what you chose to mark.** Nothing is inferred behind your back — every node traces back to something you marked.

Write what went in, the tools, the conditions, and what came out in the [step fields](#step-fields) under each step title. You can also add steps and edit them from the **Steps** panel on the right. Or you can select part of the text you have already written and give it a label, which suits picking up a record you began as plain prose. Any of these gives the same record (the same graph), and you can mix them freely.

## Step blocks <Badge type="tip" text="Added in v0.23.0 (2026-07-28)" />

A step block is the editor's only container: it holds the text, tables, and images that belong to one action, and each step becomes an *Activity* in the graph. Split steps by one piece of work you would repeat to reproduce the result (weigh, mix, bake). Inside a step you can write anything, including the purpose or what you noticed. Only what you label (what you used, amounts, conditions, results) goes into the graph; plain sentences stay in the note as reading. To keep an observation apart from the body, you can also attach a [memo](/materials-and-citations#block-anchored-memos) to the step. While a step has no text yet, a faint line reads **Write what happened and what you noticed**; it disappears once you start typing.

Insert one from the slash menu (**Step**, in the **Advanced** group). New steps are titled **Step 1**, **Step 2**, … automatically, and the title is the activity's name.

**Steps added one after another are linked to the previous step.** Choosing **Step** while you are inside a step does not nest it: the next step appears right after the current one. The link shows in the **Prev step** chip next to the title. To branch, remove it or pick another step there.

- Steps separated by a heading are treated as separate flows and are not linked.
- Steps are meant to sit at one level. To group several steps, put a heading above them; write the finer details of one piece of work in the step's body.
- Notes that already have a step inside another step keep working. When the inner step sits directly in the outer step's body, put the cursor in its title and press Shift+Tab to move it out. Blocks that came below it in that body move into the step you moved out.
- Links between steps you have already written do not change.

![Two linked steps, Mix and Ferment. Under each numbered title are the Used, Conditions and Made fields, and the text follows below them](/screenshots/step-block.png)

- The **Prev step** chip in the header links this step to the one it follows. It lists **Steps** first; selecting a step with outputs opens its **Outputs** in a column to the right. **Choose from another note** <Badge type="tip" text="Added in v0.42.0 (2026-08-24)" /> works the same way: search for a note, then each selection adds the next **Note → Step → Output** column on the right so the item's location stays visible. Picking an output **adds a row to the step's material table** (creating the table if the step has none). The row's name becomes a **blue link** — the same look as @-note links — and opens the source note alongside the current one (it turns red if the reference breaks). The source output's attributes (temperature, etc.) are **copied as columns at the moment of picking**; you can edit them freely in this note without touching the source. The source's **current** values stay visible read-only in the step flow's table panel, labelled "From source". The step flow also shows the source step as a one-level **Other note** node connected to the current input by a dashed edge. In the [step fields](#step-fields), the received material appears under **Used** as a link to its source. You can't rename it there, and removing it also removes the connection to the source. Choose **Without a specific output** when you only mean "this came after that". Loops are refused ("Blocked: this would create a cycle").

  ![Choosing an output from another note: the picker cascades Note → Step → Output](/screenshots/cross-note-output-picker.png)

  ![The received material: under Used, Levain links back to its source, with the copied attribute Hydration 100% below it](/screenshots/cross-note-input-row.png)

- The **Next step** chip, next to it in the header, jumps ahead: with no successor it creates one (**Create new**) pre-linked to the current step; with successors it opens a picker to link, unlink, or add.

Chaining steps gives you the run order for free — that order becomes the arrows in the graph. Because a label needs a step to attach to, the [labeling UI](#inline-labels) only appears while your cursor is inside one. Outside of steps, Graphium stays a plain, quiet editor.

### Continue in another note <Badge type="tip" text="Added in v0.233.0 (2026-12-25)" /> {#continue-in-another-note}

When the work moves to another day, or someone else takes over partway, you can put the rest in a note of its own.

| What you want | What to do | What you get |
|---|---|---|
| Move steps you have already written | Point at the boundary between two steps and press **Split the note here** | The steps below the boundary move to a new note |
| Start the part you have not written yet | Press **Continue in a new note** under the last step, or choose the same item in any step's drag handle (⠿) menu | An empty note. The original stays as it is |

![After splitting before Bake: a “Continues in” row stays under Ferment in Country loaf, and the Bake note open beside it already lists Fermented dough under Used](/screenshots/step-split-note.png)

- The new note opens beside the original. Under the step it came from, a **Continues in “…”** row stays; press it to open the rest.
- When you split, the first moved step receives the **Made** items of the step before it as its **Used** items. If the step before it has nothing under Made, the new note only records which step it continues.
- The new note goes into the same folders as the original. If the original carries an AI mark such as **Don't reference**, the new note gets the same mark.
- Right after splitting or starting a continuation, **Undo** at the bottom right puts everything back. If you have written more since then, Graphium does not undo, so that nothing you wrote is lost.
- If the original note is a row in the table of a [plan note](/notes-and-editor#folders), a row for the new note is added right below it.
- One step can have any number of continuations — for example, when you cut a sample in two and take each half its own way.
- You cannot split where a step above receives from a step below, or where another note receives from, or continues, one of the steps that would move.

### Compare notes side by side <Badge type="tip" text="Added in v0.234.3 (2026-12-25)" /> {#compare-notes}

When you repeat the same work with one thing changed, you can see what you changed and how the result moved in one table. Notes without values for a table are shown as text, side by side.

| Where you are | What to press |
|---|---|
| A note you made with **Duplicate as new note** | **Compare side by side** under the title |
| The note list | Select two or more notes, then **Compare side by side** in the bar |

When two or more of the notes have values in their steps, the **Conditions table** comes first. Switch to **Text** at the top to read the notes side by side. When fewer than two notes have values, the text is shown from the start.

![Three Country loaf notes in one table. The columns are Water amount, Temperature, Loaf height and Score, and the values that differ from the nearest value above are highlighted. A line under the table says what was compared. The note of the selected value is open on the right at its Bake step](/screenshots/compare-notes.png)

- Each row is a note, from the oldest at the top. The columns are only the values that differ.
- A highlighted value differs from the nearest value above it in the same column. Notes with no value there are skipped. Rest the pointer on a highlighted value to see which note and value it was compared with.
- Values that are the same in every note are gathered under the table.
- Click a value to open its step next to the table. When you correct it there, the table follows.
- **Add a note** puts another note in the table. You can compare up to 30 notes.
- A note with no values in its steps is left out of the table, and its name is shown above it. It still appears under **Text**.
- **Text** gives each note a column, the oldest on the left. When the columns don't fit, scroll sideways; they all scroll up and down together. Click a title to open that note beside them. With three or more notes, the **×** on a column removes it.
- Comparing only reads your notes, and nothing is saved. It is built from the notes each time you open it.

What the table compares is what you wrote in steps: the [fields](#step-fields) and the text you labeled. Unmarked text and anything outside steps are not compared, so notes can still differ there even when every value in the table is the same. The line under the table says this too. **No value here** means only that this column has no value for that note; the note may still say it somewhere else. Values line up when the step name, the item they belong to and the parameter name are the same, so a step called "Bake" in one note and "Baking" in another becomes two columns. A value without a parameter name, such as "250 °C", is shown under its unit (in conditions, as "Condition (°C)").

### Step fields <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> {#step-fields}

Under each step title are three fields: **Used** (materials and tools), **Conditions**, and **Made** (outputs). You can fill them in without building a table.

- **+ Material or tool** and **+ Output** add a name. For **+ Material or tool**, choose **Material** or **Tool** before you type.
- **+ Amount, model…** on a row (**+ Amount, etc.** on an output) adds an item as a name and a value. Once a row has an item, a small **+** adds more. A material, tool or output takes up to five items.
- **+ Condition** adds a name and a value. **+ Next stage** turns the conditions into a small table with numbered stages.
- After adding with a **+** button, press **Enter** to keep going: the next empty line opens. For a condition, **Enter** on the name moves to the value, and **Enter** on the value moves to the next name. **Enter** on an empty line, or **Esc**, ends.
- Click a name or a value to edit it. The **×** that appears on a row removes it.
- If you add a name that is already there, the field says it is already there and nothing changes.

![A Bake step with staged conditions: under Conditions, a small table lists stages 1 to 3 with temperature and time, and the + Condition and + Next stage buttons below it](/screenshots/step-fields-stages.png)

The fields are another view of the step's [labelled tables](#context-labels-on-tables-and-media) and [highlighted words](#inline-labels). Tables and highlights you already have show up in the fields, and what is saved in the note stays as before. The fields, the tables, and the **Steps** panel hold the same content, so an edit in one shows in the others.

**Open as table** brings the tables back, and **Back to fields** returns. Text you wrote between the tables appears below the fields in its original order. If you select across that text and delete it, the tables shown in the fields stay. Cutting with `⌘X` (`Ctrl+X`) removes them along with the text.

Some tables can't be shown in fields without losing information. They stay as tables, and the field says **Table below**. This applies, for example, to a named table, merged cells, cells with images, links, math or text formatting, more than five item columns, and staged conditions with more than three columns or eight stages. When a step has two or more tables with the same label, the second one onward stays a table.

PDF export and printing use the field layout. A step whose underlying tables have an empty cell prints as those tables instead, so that you can [write in the blank cells on paper](#paper-notes); the screen does not change. Word and Markdown export use tables. When provenance labels are turned off, steps show their tables without fields.

## The provenance graph panel

Once a note has at least one step or label, a **Steps** tab appears in the right-hand panel. Open it and you'll see the provenance graph, which regenerates automatically about half a second after every edit — there is no "generate" button to press.

In a Plan note (a note with **Treat as a plan** turned on; see [Folders](/notes-and-editor#folders)) <Badge type="tip" text="Added in v0.74.0 (2026-09-15)" />, the Steps tab carries two sub-tabs, **Steps** and **Operations**. Steps is the graph described below, for the plan note's own step blocks. Operations draws the plan's [Operation notes](/notes-and-editor#the-index-table) as steps, and as entities only what one operation has actually handed to another — an output no other operation uses, the plan's final product included, is left out. **Add operation** only adds a row to the table — name it, then click the row's node ("Create note") to actually create the operation note, the same way the table itself does. Clicking an existing operation node opens that note; drawing a connection between operations is done from inside the operation note's own steps, not from this view. The flow draws one band per table, named after the table's caption, so each table reads as a layer of the plan. <Badge type="tip" text="Added in v0.82.0 (2026-09-25)" /> <Badge type="tip" text="Added in v0.94.6 (2026-10-22)" /> Operation nodes can be dragged and the arrangement is kept, bands or not (see [Arranging graphs by hand](#arranging-graphs-by-hand)); a band is redrawn around the operations inside it, so it follows them as you move them.

Selecting an operation node opens the plan note's **own table** in the panel below. The conditions listed on a node are that table's columns, so editing them in the panel and editing them in the note's table are the same thing (the selected operation's row is highlighted). Only the first column — the one holding the row-to-note link — is read-only: rewriting it would break the link and drop the row back to "not created". Images placed in a cell show up, and can be removed, exactly as they do in a step's tables.

The Operations graph can also carry **Planned** connections <Badge type="tip" text="Added in v0.74.0 (2026-09-15)" />: a gray dotted line drawn from the plan's **Input from** column (see [Tables with a note per row](/notes-and-editor#the-index-table)), independent of whether any operation note actually references the other's output yet. Drag a port between two operation nodes — or from one of an operation's **outputs**, which is where the executed lines start — to write the source operation's row name into the target row's **Input from** cell (a plan is kept per operation, so which output you dragged from is not recorded); select a planned line and choose **Remove planned line** to clear it. When an actual cross-note reference matches a planned one, the line is drawn as **As planned** (solid green); an actual reference that has no matching plan is **Unplanned** (solid amber). These states are shown by the line's color and style alone — the legend in the graph's lower-left corner names them. A plan with no planned lines at all shows no marks.

<Badge type="tip" text="Added in v0.94.6 (2026-10-22)" /> Select a line and choose **Name this line** to give it a name of your own — *Reaction*, *Product*, whatever that hand-off means in your work. A name belongs to the pair of operations, not to one kind of line: a name given to a planned line stays on it when an actual reference later turns it **As planned**. Names are saved in the plan note itself (never in the operation notes), and the names already used in the plan are offered as suggestions. **Remove name** clears it. Planned lines and line names are a planning aid, so they never appear in a note's own PROV-JSON-LD. They do appear when you export the plan itself (see [Exporting a plan](#plan-prov-export)): a planned line becomes a link between the two steps, and a line name is written on the hand-off between the notes.


![The Operations flow of a plan note: green As planned lines, an amber Unplanned line and gray dotted Planned lines, some named (Flour, Levain, Dough, Shaped loaf), with the legend in the lower-left corner](/screenshots/plan-flow-planned_en.png)
![A note with its provenance graph in the right panel](/screenshots/editor-with-graph_en.png)

<Badge type="tip" text="Added in v0.84.0 (2026-09-30)" /> The right panel — Steps and every other tab — sizes itself to the window: about 30% of the window width, between 320 and 480 px, so the note body keeps its room on a small screen. Drag its left edge to change the width (double-click the edge to go back to the default); Graphium remembers the width you chose. The right panel of a material opened in full view (Memos, Info, Graph, Ask AI) and of a note opened in its own window use the same width, so changing it in one place changes it everywhere. The lineage panel of the global graph and the graph beside a chat can also be resized by dragging their left edge; each remembers its own width. It never takes more than what leaves the note body at least 360 px, and when the window is too narrow for that — or the width you saved is wide, or a side peek is already open — a note with steps does not open the panel by itself; open it from the icon rail when you want it. The panel itself never gets narrower than 300 px, even if that leaves the note body under 360 px; on a narrow window, collapse the sidebar (see [Keyboard shortcuts](/shortcuts)) and the body gets its room back. While the note body is narrower than 560 px, Graphium also tightens the margins inside it (the space on the left for the drag handles, and the strip on the right that holds label badges) so the text keeps as much width as possible; a badge in that strip then shows only its first character, and its full name appears on hover. And when the note body, a side peek and the right panel cannot all sit side by side, the side peek opens over the right edge of the window instead of squeezing the others. While it is open this way it also covers the right panel and the icon rail, so close the peek to switch tabs.

When you open a note that has steps, the Steps panel opens on the right by itself (on a phone it does not; open it from the Steps icon in the bottom bar). If you close it, Graphium remembers and stops opening it, and shows a short notice once; turn it back on under [Settings](/settings) → **Display & Language** → **Show steps in the side panel when a note has steps**. When the window is too narrow to open it, or after you close it, the Steps icon on the right edge shows how many steps the note has.

What you're looking at:

| Element | Meaning |
|---|---|
| Card with a blue band | A step (a PROV *Activity*). The card shows its name and how many conditions it has. When several steps share a name (parallel runs of one operation), the card also carries the conditions whose values differ between them. When its condition table holds more than one row, the card shows a stage count instead (**3 stages**), and expanding it lists each one under a **Stage 1**, **Stage 2**, … heading |
| Colored node | An entity — **Material** (green), **Tool** (amber), **Output** (terracotta) |
| Panel below the graph | The selected step's tables — conditions, materials, tools, outputs — editable here |
| Green edge (`used`) | The step consumed this entity |
| Terracotta edge (`wasGeneratedBy`) | This entity was produced by the step |
| Dashed blue edge (`wasInformedBy`) | Order only: B came after A, but the note doesn't say which output was handed over |

**Conditions** in the top right expands every node to show its conditions and attributes in full. Keep it collapsed to follow the shape of the graph, expand it when you want to compare conditions. The choice is remembered.

The expand button (**Expand view**) opens the graph full-screen, still editable.

**Repeated referents collapse into one node.** If step B's **Material** text matches step A's **Output** text (and B is linked to A as its next step), Graphium unifies them: "the powder A produced" and "the powder B used" become a single entity, and the chain reads continuously across steps. This is also what keeps branches straight when a step has several outputs going to different steps.

### Editing from the graph <Badge type="tip" text="Added in v0.30.0 (2026-08-09)" /> {#editing-from-the-graph}

The panel is a place to write, not just a picture to read. Everything you do here is written into the note — the graph holds no data of its own.

- **Add step** — the button in the top-right adds a step block after the last step and links the two.
- **Select a step card** to rename it, jump to its text (**Go to text**), or delete it. A step with content asks for confirmation, telling you how many blocks go with it.
- **Connect** by dragging the dot under a node onto a step — the entity becomes that step's material. Drop it on empty canvas instead and a new step is created to receive it. When an output and a material of a later step are the same thing but show as two nodes, drag the output onto the material with the same name: the two become one node and the steps are linked. Nothing is merged when the names differ, so match the names first. They are also kept apart when the two give different values for the same column (5 g made, 2 g used). Connecting two steps records order only (the dashed edge). Cycles are blocked.
- **Change the order from a line.** <Badge type="tip" text="Added in v0.234.7 (2026-12-26)" /> Click the line between two steps to put a step in between, or to unlink them.
  - **Add a step in between**, then **New step**, inserts an empty step there. Picking a step under **Move here** moves that step — with everything in it — to that place in the note, and the steps that were around it are joined up. Only steps at the same level of the note are listed.
  - If the later step names something the earlier one made, that line stays when you put a step in between. You wrote it in the note, so reordering doesn't remove it.
  - **Unlink** removes the link between the two steps. The text stays as it is.
- **Take a material or tool out of a step.** <Badge type="tip" text="Added in v0.234.7 (2026-12-26)" /> Click its line and choose **Remove “…” from this step**. A name highlighted in a sentence loses only its highlight; the words stay. A name in a table loses its row, so you are asked first. Other steps that use the same name are not changed.

After each of these, a notice at the bottom right offers **Undo**. When a step was added or moved, `⌘Z` in the note (`Ctrl+Z` on Windows/Linux) also puts back both the text and the links. The same goes for a step you deleted, and for an item received from another note that you removed.

![The small window opened from the line between Mix the dough and Bake after choosing Add a step in between: New step at the top, and Ferment and Cool listed under Move here](/screenshots/step-insert-between.png)

**The panel is the step's contents.** Selecting a node — the step or any of its entities — opens the same panel below the graph (to the right when full-screen): the step's tables, one card per table, in the note's label colors. Selecting an entity just highlights its row. Each card *is* the table in your note — editing here and editing the table in the note are the same act. While nothing is selected the panel folds away to give the graph the room; the divider between them can be dragged to taste (double-click resets it).

| Section | Shape | To add |
|---|---|---|
| **Condition** | one column per key, one row per **stage** | **Column** adds a key, **Add stage** adds a row |
| **Material** / **Tool** / **Output** | one row per entity, one column per attribute | **Add Material** (or **Add Tool**, **Add Output**) adds an entity |

A kind the step doesn't have yet still shows as a table — a dashed card with one empty row. Type into that first cell and the labeled table appears in the note with what you typed already in it (the key for a condition table, the name for the others). Leave it alone and nothing is written, so a step never fills up with empty tables you didn't ask for.

A condition table's rows are **stages** <Badge type="tip" text="Added in v0.60.0 (2026-09-08)" />, and row order is stage order: leave it at one row and everything works exactly as before, but click **Add stage** to record a second set of conditions without leaving the step — a stirring step that ramps through three temperatures is one step with three stages, not three separate steps. The line to draw: split into separate **steps** when something is taken out of or put into the process between them (a sample pulled out for weighing, say); stay with **stages** when only the conditions change and the same material carries through.

![A step card showing 3 stages, with the condition table below it: numbered stage rows and the Add stage button](/screenshots/step-stages.png)

**Entities you highlighted in a sentence** (see [Inline labels](#inline-labels)) keep working as they are, and appear right inside their kind's table as grayed rows — highlighted conditions as grayed columns. Renaming one edits the text in place. **Add to the table** (or clicking its grayed cells) takes it in for real. The sentence is left exactly as it was, highlight and all — adding only adds. Its bound attributes come along as columns (they are values, and keeping them in both places would count the same fact twice), and the grayed row disappears because the highlight and the new row are the same entity. Highlighting and tables are the same data seen two ways, so you can move over at your own pace.

**The same tool used in several steps is one entity.** Write "mortar" as a tool in two steps and the graph draws one node with an edge to each — no duplicates. In the step whose table doesn't hold its row it shows grayed, labeled with where it lives (**In &lt;step&gt;**), and **Add to the table** gives this step its own row for it — still one entity in the graph, because same-named materials and tools merge.

### Memos on connections <Badge type="tip" text="Added in v0.109.0 (2026-10-30)" /> {#memos-on-connections}

A connection in the **Steps** graph, or in the **Operations** graph of a plan note, can carry memos — "let it dry for 12 hours before firing", "cool it before the hand-over". Click a line and a small window opens right away: read the memos on that connection, and write a new one right there. A line that has memos shows a sticky-note mark with the count; click the mark to open the same window. In the **Steps** graph, **Add a step in between** and **Unlink** sit above the memo box (see [Editing from the graph](#editing-from-the-graph)). In the **Operations** graph, the line's own actions sit as small icons at the right of the window's title — name the line (or rename it, or remove the name) and delete the connection (**Remove planned line** on a planned line). Delete asks twice: the first click turns the icon into "Delete?", and a second click within a few seconds does it. A window opened on a screen that is read-only shows none of these actions. Lines that can't carry memos (see below) keep the small menu they always had.

![The Steps graph with a line that carries a sticky-note mark with 1, and the window opened from the line: the heading Ferment to Cool, Add a step in between, Unlink, a box to write a memo, and one memo.](/screenshots/connection-memo.png)

- **In the Steps graph, a memo belongs to the pair of steps**, not to one drawn line. The dashed order-only line between two steps, and the two lines through a material that one step made and the next one uses, are the same connection, so they share their memos. Lines for materials and tools that no step in the note made can't carry memos. Putting a step in between can replace the line that carried a memo; the memo then stays in the **Memos** tab. If several steps use the same material, memo the line that goes into the step you mean.
- **In the Operations graph, a memo belongs to the pair of operations.** A planned line and the actual hand-off between the same two operations share their memos. An operation that has no note yet (a row with no note) can carry memos too, and they stay on the line when you later create that row's note, rename the row or reorder the rows. Recreating the row (a different row) detaches them.
- A memo on a connection is an ordinary memo of the note. It appears in the note's **Memos** tab with "from → to" where a block memo shows the ¶ mark, and in the memo list. The two names are the ones the steps had when you wrote the memo, so the memo stays readable if you rename them later.
- If a step at one end is deleted, or a step is duplicated or pasted so that it becomes a different step, the memos of the old pair come off the line. They are no longer shown on the line, but they stay in the note's **Memos** tab and in the export (where the end is written as the name it had when the memo was written).
- It is written out with the note's other memos when you [export PROV-JSON-LD](#exporting-prov-json-ld), with the two ends attached.
- In a note that is archived or in the trash you can read these memos but not add new ones. The genealogy, the step list and shared notes draw the lines as before.
- <Badge type="tip" text="Added in v0.194.0 (2026-12-05)" /> In the **Steps** panel, a step card that has one or more memos shows a mark with the count (**{n} memo(s) on this step**). Click it to read the memos in a small window, and to write one right there on a screen that can be written on. Memos from a photo of paper and memos attached from the block menu are counted together. The mark on a line is as before.

  ![The Steps panel after adding: the Weigh, Knead, First rise, Preheat and Bake cards and three arrows carry memo marks with counts, and the small window for Bake lists 421 g and out at 17 min under a field to write a memo](/screenshots/paper-notes-step-memos.png)

- <Badge type="tip" text="Added in v0.195.0 (2026-12-05)" /> In the **Operations** graph of a plan note, an operation's box shows a mark with the count when that operation's note has one or more memos (**{n} memo(s) on this operation**). Click it to read that note's memos in a small window, and to write one right there on a screen that can be written on (it becomes a memo of that note). A box for a row with no operation note does not show it.

  ![The Operations tab after adding: the Knead, First rise and Bake boxes and two arrows carry memo marks with counts, and the small window for Bake lists out at 17 min under a field to write a memo. Preheat has no operation note, so its memo went to the plan table and its box has no mark](/screenshots/paper-notes-plan-memos.png)

## Inline labels

Instead of filling in the flow diagram's tables, you can mark a word right in the text. Select a span of text inside a step's body and a second row appears on the formatting toolbar with four label buttons. Each button carries its keyboard shortcut as a small keycap.

| Label | What it marks | Shortcut |
|---|---|---|
| **Material** | Something the step consumed — a sample, a dataset, a reagent | `⌘⇧I` (`Ctrl+Shift+I` on Windows/Linux) |
| **Tool** | The instrument or software used | `⌘⇧E` (`Ctrl+Shift+E`) |
| **Condition** | A setting or condition — temperature, duration, concentration | `⌘⇧P` (`Ctrl+Shift+P`) |
| **Output** | What the step produced | `⌘⇧O` (`Ctrl+Shift+O`) |

(The **Tool** shortcut uses E — think *equipment* — because `⌘⇧T` is taken by the browser.)

![The selection toolbar's label row, with the keyboard shortcut for each label](/screenshots/label-shortcut-keycaps.png)

A few rules about where inline labels work:

- **Step body only.** Step titles name the activity itself, so they can't carry entity labels.
- **Not inside table cells.** To bring a table into the graph, label the whole table instead (see below).
- **Removing is always allowed**, even outside a step: select the highlighted text and click the same label button (or press its shortcut) again to toggle it off. You can also click the small label badge on a labeled block and choose **Remove label**.

#### What a value belongs to {#value-owner}

<Badge type="tip" text="Added in v0.234.0 (2026-12-25)" /> When you label an amount, a temperature or a time as **Condition**, the wording decides what it belongs to. In "12 g of flour", 12 g belongs to the flour. In "bake for 30 min", 30 min is one of the step's **Conditions**. When the wording is unclear, the value also goes to the conditions. You can label the value first and the item after it.

Click a value, and the name of what it **Belongs to** appears above it, with that word outlined. If it is wrong, click the name and pick an item from the same paragraph, or **The step (not tied to an item)**. To attach it to an item in another paragraph or another step, use **Choose from other steps…**.

![A clicked value. The name of what it belongs to appears above it and that word is outlined; clicking the name opens the list of choices](/screenshots/value-owner-menu.png)

Labels you already have keep what they belong to. If an earlier value ended up on the wrong item, you can change it the same way. We [measured how well the wording rules work](/evaluations/value-owner-wording).

#### Merging highlights that mean the same thing

Click a highlight other than a value and press **Link & merge** to merge two highlights that refer to the same thing. For a value, it is inside **Choose from other steps…**. Most of the time you won't need it.

### Labeling a whole media block

Images, videos, audio, files, and PDFs can carry a label as a whole block — "this photo *is* the output of this step." Click the media block to select it and the same four label buttons appear on its toolbar (without keycaps — the shortcuts apply to text selections only). The block becomes a single entity in the graph.

## Context labels on tables and media

The drag handle (⠿) menu offers a **Label** submenu for tables and media blocks — the same four labels, applied at block level:

- On a **table**, the hint reads **Each row becomes a separate item**: every row becomes its own entity, which is why per-cell inline labels are unnecessary. The label shows as a small chip just above the table, aligned to its right edge — click it to change or remove it. <Badge type="tip" text="Added in v0.28.0 (2026-08-04)" />
- On a **media block**, the hint reads **Whole block = one item** — equivalent to labeling it from the toolbar.

![The Label submenu in the drag-handle menu](/screenshots/label-dropdown.png)

As with inline labels, new context labels can only be applied inside a step; existing ones can be changed or removed anywhere. Clicking a label in the menu again removes it.

::: info Legacy heading labels
Older Graphium notes marked procedure steps by labeling headings with **Step**, **Plan**, or **Result**. Step blocks replaced that style, so there is no way to add these labels to a fresh heading — but headings that already carry one still show the **Label** submenu so you can change or remove them.
:::

### Renaming labels

Earlier versions called **Material** "Input" and **Condition** "Parameter". Only the names changed, and labels in your existing notes keep working.

If "Material / Tool / Condition / Output" doesn't match your field's vocabulary, rename them: [Settings](/settings) → **Display & Language**, then open the collapsed **Provenance label names** group. Your custom names appear everywhere (toolbar, graph legend, badges), the underlying PROV-DM role stays standard, and **Reset to defaults** brings the originals back.

## Inheriting from past steps <Badge type="tip" text="Added in v0.40.0 (2026-08-20)" /> {#inheriting-from-past-steps}

Write the same operation often enough and you end up recalling the same conditions from scratch — what you recorded for a sintering run three months ago, or what you even called that step. The icon on the left of a step is the way back to it.

Pressing it lists **the step names you have written before**. Picking one fills in the step title, then offers what that step recorded.

![The list of past step names, opened from the icon](/screenshots/step-history-names.png)

Picking one moves to the second stage, which offers what can be carried over.

![The second stage: choosing what to inherit](/screenshots/step-history-picker.png)

- Steps with **nothing to carry over stay in the list**. Seeing "放電プラズマ焼結" before you type "SPS" is what keeps one operation from splitting into two names — a name that differs by a character is a different step from then on.
- The second stage separates **conditions written on the step itself** from **the materials, tools and outputs it used or produced**. The separation matters: if "pressure 100 MPa" was written on the powder going in, it comes back on the powder. Flattening it into the step's own conditions would leave two records of the same experiment no longer lining up.
- What you pick **arrives empty**. Past values appear only as small greyed examples to jog memory; they are never written into the cells. A number left over from last time reads as this run's condition.
- It is written into tables: conditions become **columns** of the step's condition table, and a material or tool becomes a **row** in that kind's table, with its attributes as columns. In the [step fields](#step-fields), added conditions show with empty values. Empty items of a material or tool don't show there; fill them in with **Open as table**.

The picker appears **only once you have written steps before**. While a step is still unnamed, an outlined **Past steps** chip sits next to the icon as well, and disappears once you start typing.

## Bringing handwritten notes on paper into steps <Badge type="tip" text="Added in v0.192.0 (2026-12-04)" /> {#paper-notes}

Where you cannot bring a computer, [print](/shortcuts) the plan, take it with you, and write on the paper by hand. Later, choose a photo of that paper: the AI reads the handwriting and proposes where each note goes. After you check them, each note is added as a paragraph just below the line nearest to where it was written on the paper. A value written in an empty table cell goes into that cell. Text and values that are already there are not rewritten.

::: info Needs an AI model
The entry point is **Import handwriting**, listed when you open the circle at the bottom right of a note. It appears on ordinary notes when an [AI model](/ai-setup) is connected. It does not appear on knowledge pages, skills, or archived and trashed notes. It also works in a note with no steps: each piece of writing goes directly below the nearest line. The [translation, procedure and plan model](/ai-setup#model-assignment) (the base model when empty) reads the photo. If that model [can't read images](/ai-setup#reads-images), the knowledge model or base model reads it instead if one of them can (in that order); other registered models are never used. The top of the list then says **(model) can't read images, so (model) read this photo**. If none of them can read images, a message naming those models appears and reading stops.
:::

### The flow

1. Print the note and write on the paper
2. Take a photo of the paper
3. Open the note, open the circle at the bottom right and press **Import handwriting**. The dialog opens
4. Choose the photo: **Choose a file**, drop it onto the dialog, or pick a thumbnail under **Choose from your image materials**. Your image materials appear in the same grid as when you choose a material for an image block, and you can filter them by name. SVG, GIF and icon images are not shown, because they are not photos of paper. Photos taken with Graphium on your phone appear in that list when the phone uses the same storage as this computer. A photo chosen from a file is saved to your materials. JPEG, PNG and WebP are the safe formats. An iPhone HEIC photo may not open in the browser version; you then see **This photo format could not be opened here**, and the photo is neither saved nor sent
5. The AI reads the handwriting
6. Check the list against the photo
7. Press **Add to note**. Each note is added as a paragraph in its place

The photo is not pasted into the body. It stays in your materials.

**The photo you choose and this note's body are sent to the connected AI.** What is sent is the one photo you chose, the titles of the steps, and up to the first 120 characters of each line of the body (used to decide which line a note is nearest to). For a table, up to the first 40 characters of each cell are sent (used to decide which cell was written in). When the note has connections between steps, the pairs of step numbers (from which step to which) are sent as well, and when the note has connections but no arrow between steps (only lines for materials), the AI is still told that the diagram exists. The text inside the diagram is not sent; the diagram appears only as part of the photo. Do not choose a photo that shows anything that must not leave your computer.

### A photo of a handwritten page <Badge type="tip" text="Added in v0.220.6 (2026-12-15)" />

You can also use a photo of a page you wrote by hand in an ordinary notebook, not printed from Graphium.

- **A blank note**: after you choose the photo, the AI transcribes the whole page and the dialog shows the text next to the photo. Fix any misreadings (unreadable words are marked `[?]`), then press **Add to note**. The page replaces the empty body.
- **A note that already has text**: after you choose the photo, the dialog asks which kind of paper it is. Choose **A printout of this note** to read only what you added by hand, as described above. Choose **A handwritten page** to transcribe the whole page and add it at the end of the body.

#### Finding a line on the photo <Badge type="tip" text="Added in v0.225.0 (2026-12-21)" /> {#find-line-on-photo}

While you check the text, the photo shows where each line was written:

- Put the cursor on any line. That line is framed on the photo and enlarged below it, together with the lines around it. If the photo is tilted, the frame tilts with the line.
- When there are unreadable words, press **Next** above the text to go from one `[?]` to the next.

The AI finds the places after the text appears, so this starts working a little later. You can edit the text while you wait. The position is approximate: Graphium corrects the AI's answer against the rows of writing it finds in the photo, but on real handwriting it can still be a line or more off, depending on the model ([how often it was right](/evaluations/handwriting-line-position)). If the places cannot be found, the photo shows no frame, and you can still edit and add the text.

![The Import handwriting dialog on a blank note. On the left, the photo of a notebook page with a bread trial written on it (a sample made with handwriting-style fonts, not real handwriting), with the line "added (scribble) after 5 min" framed and enlarged below the photo. On the right, the transcription as editable text with that line's [?] selected, "Unreadable: 1 of 2" and the Next button above it, and the Add to note button below](/screenshots/paper-notes-page-review.png)

For a handwritten page, the body of the note is not sent to the AI. What is sent is the photo you chose and, to find where each line is, the same photo again with the text the AI transcribed from it.

### How to write on the paper

The printout needs no special marks. The AI decides the place from where the note is written.

<Badge type="tip" text="Added in v0.194.0 (2026-12-05)" /> When the note's steps are connected (there is at least one line), the printout ends with a page that shows the same diagram as the **Steps** panel on the right: a box per step, smaller boxes for materials, tools and outputs, and arrows, with room around them to write. Conditions are not shown in the diagram. A note without connections still gets the provenance graph image, as before.

<Badge type="tip" text="Added in v0.195.0 (2026-12-05)" /> In a plan note whose operations are connected (the Operations graph has at least one line and at most 120 boxes), the page after the body shows the Operations graph instead, under the heading **Operations**. It is the same diagram as the **Operations** tab of the **Steps** panel on the right, and it is chosen before the step diagram. Otherwise the printout is as before (the step diagram, or the provenance graph image). The boxes for what an operation produces appear in the printout only when the app has finished building the operation index (opening the **Operations** tab builds it). Planned lines are grey dotted lines.

![A photo of the printed step diagram with handwriting on it: notes beside the Knead, Preheat and Bake boxes, 75 min inside the First rise box, 175 mL under the water box, degas well and move at once beside two arrows, sift the flour pointing at the arrow from Weigh to Knead, and 2 loaves next time in the margin](/screenshots/paper-diagram-photo.png)

| How you write | Proposed place |
|---|---|
| Right beside or below a line of the body | Just below that line |
| Beside a step's title | At the top inside that step (just below the title) |
| Pointed to with an arrow or a line | Just below the line the arrow points to. Draw the arrow toward the step's title. If it points at a word inside a body, the note can be placed on the line that holds that word |
| A printed value struck through, with the new value beside it | Just below the line that holds the value. The text to add takes the form **Correction: 170 → 180**. The original text is not changed |
| In the top margin of the sheet (date, room temperature) | The top of the note |
| In the bottom margin, or below a step's box | The end of the note, or below that step (outside it) |
| Inside or right beside a step's box in the diagram | Not in the body. It is proposed as that step's memo (the same memo you attach from the block menu's **Add memo**). **Where to add** shows **Memo on the step (A)** |
| Beside a small box (material, tool, product) in the diagram | The memo of the step that box is connected to |
| Beside the arrow between two steps in the diagram, or pointed at that arrow with a line | Not in the body. It is proposed as a memo on that arrow (the same memo you write by pressing a line in the **Steps** panel). **Where to add** shows **Memo on the arrow (A → B)** |
| Beside an arrow that cannot be decided | The memo of the nearest step, or no place |
| In a plan note: inside or beside an operation's box in the diagram, or beside a small box (product) hanging from it | Not in the body. It is proposed as that operation note's memo (the one shown in the note's **Memos** tab). **Where to add** shows **Memo on the operation (A)**. If the row has no operation note yet, it is a memo on the table of the plan note (the row's name is in the excerpt) |
| In a plan note: beside the arrow between two operations in the diagram, or pointed at that arrow with a line | Not in the body. It is proposed as a memo on that arrow (the same memo you write by pressing a line in the **Operations** tab). **Where to add** shows **Memo on the arrow (A → B)** |
| In an empty cell of a table | That cell. The row and column are decided from the printed item at the left of the cell and the column heading above it |
| In a table cell that has a printed value (a struck-through correction, for example) | Just below the table. The text to add starts with the row and column names, like **Water, Plan:**. The cell's value is not changed |
| Beside a table | Just below the table |

A note whose place could not be decided appears in the list without one. Choose a place yourself, or remove it.

### Checking the list

What the AI read is a proposal. Nothing enters the body until you have checked it. The photo is on the left and the list of notes on the right. Selecting a row outlines that note on the photo and shows it enlarged below. The outline is approximate and can be off.

![The checking list. On the left, a photo of a printed plan with handwriting on it (the plan is in Japanese) and an enlarged crop of the selected note. On the right, each note with the text to add, the text as read, the Has a number and Not sure marks, and where to add. A real photo of one person's handwriting](/screenshots/paper-notes-review.png)

Each row has:

- **The text to add.** You can edit it
- **The text as the AI read it**, shown below as **Read as: …**
- A **Has a number** mark on rows that contain a number. Handwritten numbers can be misread, so compare them with the photo
- A **Not sure: …** mark for the parts the AI was not confident about
- **Where to add.** You can change it: **Top of the note**, or for each step **Just below the heading**, just below each line, or **Below the step (outside)**. For a place inside a step, the step's name is shown above the field
- **Cell to fill.** Shown when the place is a table. Choose an empty cell by its row and column names, like **Bread flour × Measured**, or **Not in a cell (just below the table)**. If the cell is no longer empty at the moment of adding, nothing is written into it; a paragraph with the row and column names is added just below the table instead
- **Remove**

A value written in an empty table cell goes in like this. The figures use a built sample with handwriting-style text.

![The checking list for table cells. On the left, a built sample photo (the plan is in Japanese) with values written in the empty cells of a table in a handwriting-style font. On the right, each row has where to add and a cell field such as Bread flour × Measured](/screenshots/paper-notes-cells-review.png)

![The table after adding. The empty Measured column now holds the values, and a paragraph below the table reads Water, Plan: Correction: 170 → 175. A built sample](/screenshots/paper-notes-cells-result.png)

Rows without a place change color. **Add to note** stays disabled until you choose a place or press **Remove**. Removed rows collect at the bottom, and **Add back** brings one back.

![The note after adding. A room-temperature memo sits at the top of the body, and a Correction: 170 → 176 paragraph and a measured value sit just below the line of the first step. Added from a real photo of one person's handwriting](/screenshots/paper-notes-result.png)

The AI can mistake one box or arrow for another. In a note with a diagram, every row lets you pick another step or another arrow from **Memos on steps** and **Memos on arrows** near the bottom of **Where to add**. The target the AI read is marked **(as read)**. A saved memo's target cannot be changed afterwards, so correct it here before adding. A row for an arrow memo or a step memo can be switched to a line of the body in **Where to add**, and switched back. For a step memo, the first place offered when you switch to the body is just below the last line of that step. When you press **Add to note**, only the arrow memos and step memos you checked are kept, one by one, as memos (the message reads like "Added 1 item to the note. Saved 10 memo(s)."; the count covers both kinds). A memo is not a change to the body, so `⌘Z` does not undo it; delete it from the memo itself. It is not listed under paragraphs from a paper photo in the edit history. Instead, the memo itself records the source photo, the model that read it, and whether you corrected the reading, and the memo list can show only these memos (**Handwritten notes** under [Filter by source](/mobile#the-memo-gallery)).

![The Import handwriting dialog for that photo: each row has the text to add, Read as, and Where to add set to Memo on the step (Weigh), Memo on the arrow (Weigh → Knead), Memo on the step (Knead) and so on. The selected row's writing is enlarged under the photo](/screenshots/paper-notes-diagram-review.png)

Writing on the diagram is read only for a note whose printout carries the diagram (a note with connections between steps, or a plan note whose operations are connected).

<Badge type="tip" text="Added in v0.195.0 (2026-12-05)" /> In a plan note, each row of the list can be switched to another place under **Memos on operations** and **Memos on arrows**. The choices for memos on steps are not shown in a plan note. What is sent to the AI is the photo, the lines of the body (as before), the titles of the operations, and the pairs of operation numbers (which operation to which). The contents of an operation's table are sent as lines of the body, as before. Memos are proposed only for a note that is not archived or trashed. If a memo could not be saved, only that row stays in the list: choose a place in the body for it and add it again, or cancel. This happens when the step or the line is gone, or when saving failed.

![The Import handwriting dialog for a photo of a printed plan Operations graph (a built sample in a handwriting-style font): Where to add reads Memo on the arrow (Weigh → Knead), Memo on the operation (Knead), Memo on the operation (First rise), Memo on the arrow (First rise → Divide and shape) and so on, and the selected note, sift the flour with a line pointing at the arrow, is enlarged under the photo](/screenshots/paper-notes-plan-review.png)

A box in the diagram shows only the step's title. When steps share a title, or have none, the AI cannot tell the boxes apart and may propose another step or another arrow. In that case the arrow rows in the list also show the step numbers.

The added paragraphs and cell values can be undone in one step (`⌘Z`). The note's [edit history](/data-structure#edit-history) records them as paragraphs from a paper photo, with the source photo (material) and the model that read it. For a value written into a cell, the table and the cell are recorded as well.

### What we measured

We measured, on samples we made, whether the step can be found without marks on the printout: three photos of a printed eight-step bread-making plan with 27 notes overlaid in handwriting-style type, including notes that point to another step with an arrow and struck-through corrections.

| Model | Notes found | Placed on the right step |
|---|---|---|
| Claude Opus 5.5 | 27 of 27 | 27 of 27 |
| Claude Opus 4.7 | 25 of 27 | 23 of 27 |

Depending on the model, notes can be missed and placed on the wrong step. A missed note does not appear in the list, so compare with the photo for anything that is absent as well.

The writing in these samples is a handwriting-style font. For real handwriting, we checked one set of paper written by one person: an eight-step plan printed from Graphium, 13 notes in everyday handwriting, and two photos taken with a phone. Each model read them twice.

| Model | Notes found | Numbers correct | Placed on the right step |
|---|---|---|---|
| Claude Opus 5.5 | 13 of 13 | All | 12 of 13 |
| Claude Opus 4.7 | 13 of 13 | All | 11 of 13 |

Every wrong step was a note with an arrow. Where an arrow meant for another step pointed at a word inside a body, both models placed the note on the step it was written beside. Opus 5.5 split a two-line note in the margin into two entries.

On the same 13 notes we also measured the place (which line the note goes just below), twice per model.

| Model | Notes found | Numbers correct | Placed on the intended line |
|---|---|---|---|
| Claude Opus 5.5 | 13 of 13 | All | 13 of 13 |
| Claude Opus 4.7 | 13 of 13 | All | 11 of 13 |
| gemma-4-31B | 13 of 13 | All | 10 of 13 |

The misses were the notes with arrows and one struck-through correction (placed just below the heading of the same step). On this sheet every step has a single paragraph of body. Whether the right line is chosen when a step has several lines has not been measured yet.

**This is one person's handwriting and 13 notes.** With different handwriting or a different photo, misreadings can happen. Compare the numbers and the places with the photo before adding.

Table cells were measured on samples we made: a plan with two tables and two or three lines per step, printed from Graphium, with 19 notes (9 of them in cells) overlaid in handwriting-style type, as four photos in two layouts.

| Model | Notes found | Placed in the right cell | Placed in another cell | Outside tables, placed on the intended line |
|---|---|---|---|---|
| Claude Opus 5.5 (once) | 38 of 38 | 18 of 18 | 0 | 20 of 20 |
| Claude Opus 4.7 (twice) | 76 of 76 | 36 of 36 | 0 | 39 of 40 |
| gemma-4-31B (twice) | 74 of 76 | 34 of 36 | 0 | 34 of 40 |

When the model answered the row and column by number alone, the row was sometimes off by one, so a value landed on another item (6 of 36 with gemma-4-31B, 1 with Opus 4.7). The model now also reads the printed item at the left of the cell and the column heading from the photo, and these are checked against the table's contents. On these samples no value landed in another cell.

**The writing in these samples is a handwriting-style font, tidier than real handwriting.** In a table whose rows share the same name, or have no names, this check has no effect. Compare **Cell to fill** in the list with the photo before adding.

The full record of how this was measured: [Can handwriting on a printed plan be put back, from a photo, where it was written and into table cells?](/evaluations/paper-notes-placement)

Writing on the diagram was measured on samples we made. We printed two plans from Graphium (7 steps with material boxes and a merge; 6 steps with a fork) and overlaid handwriting-style type on the body page and the diagram page of each, then processed them to look like photos: 8 photos in two layouts. Each layout has 24 notes (10 beside boxes in the diagram, 8 beside arrows, 3 on body lines, 3 in margins). Each model read them twice (96 notes in all).

| Model | Found | Beside a box → that step's memo | Beside an arrow → that arrow | Another arrow | Fell back to a step |
|---|---|---|---|---|---|
| Claude Opus 5.5 | 96 of 96 | 40 of 40 | 32 of 32 | 0 | 0 |
| Claude Opus 4.7 | 96 of 96 | 40 of 40 | 32 of 32 | 0 | 0 |
| gemma-4-31B | 96 of 96 | 40 of 40 | 12 of 32 | 2 | 18 |

gemma-4-31B often returned a note beside an arrow as a memo on a nearby step (18; 5 of them on a step that is at neither end of the arrow). The 2 it put on another arrow were arrows near a merge. The 12 notes on body lines and the 12 in margins were right with all three models, and no body line was mistaken for writing on the diagram.

While the instruction text was being written, Claude Opus 4.7 sometimes left out all the writing on one diagram page (8 notes, not counting one in the margin). Adding "only the boxes, titles and arrows of the diagram are printed; the rest is handwriting" to the instruction text gave the numbers above. **A missed note does not appear in the list, so also compare with the photo for anything that is absent.**

On paper with no diagram (the four photos of the earlier sample with tables), giving the models the connections did not make them propose an arrow memo or a step memo (3 models, twice each). Claude Opus 4.7 proposed 2 table values to the cell one row below in 1 of 6 runs (the other 5 runs, and the 6 runs without the connections, gave 0).

**The writing is a handwriting-style font, not measured with real handwriting. There are only two diagrams. Crowded diagrams and large diagrams were not measured.** Compare the **Memo on the arrow (A → B)** and **Memo on the step (A)** rows in the list with the photo before adding. The conditions and limits are in the [record of the measurement](/evaluations/paper-diagram-notes).

Writing on the Operations graph of a plan note was measured on samples we made. We printed two plans from Graphium (7 operations with one operation that has no note and a merge; 6 operations with a fork) and overlaid handwriting-style type on the body page and the Operations graph page of each, then processed them to look like photos: 8 photos in two layouts. The two plans have 12 and 10 notes. Each model read them twice (88 notes in all).

| Model | Found | Beside a box → that operation | Beside an arrow → that arrow | Fell back to an operation | No place |
|---|---|---|---|---|---|
| Claude Opus 5.5 | 88 of 88 | 36 of 36 | 30 of 32 | 2 | 0 |
| Claude Opus 4.7 | 88 of 88 | 36 of 36 | 32 of 32 | 0 | 0 |
| gemma-4-31B | 82 of 88 | 32 of 36 | 24 of 32 | 6 | 2 |

The 2 notes of Claude Opus 5.5 were in a layout where another note sits just below the Preheat box: it put the note for the Preheat → Bake arrow on the Preheat operation. gemma-4-31B missed 6 notes (4 below the Preheat box, 2 in the top right margin). Notes on body lines and in margins went to their place in the body with all three models, and none was mistaken for writing on the diagram (apart from the margin notes gemma-4-31B missed).

**The writing is a handwriting-style font, not measured with real handwriting. There are only two plans. What was measured is where the notes go; saving was checked with two photos.** Writing beside an operation's output box was not measured (the samples had no output boxes). The conditions and limits are in the [record of the measurement](/evaluations/paper-plan-graph-notes).

## Exporting PROV-JSON-LD

The note menu (the **⋯** button at the top right of the editor) includes **Provenance (PROV-JSON-LD)** in its **Export** row (press the row to open it). It downloads the current note's provenance graph as a `.jsonld` file following the W3C PROV-JSON-LD serialization — readable by standard provenance tools outside Graphium.

![The note's top-right ⋯ menu open, listing Save, Save version, Title with AI, Duplicate as new note, Save as template, Treat as a plan, Full width, Write on A4 width, a Share row, Add to Knowledge, Archive and Move to trash, with the Export row opened to show Print / PDF, Markdown (.md), Word (.docx) and Provenance (PROV-JSON-LD).](/screenshots/note-more-menu.png)

The file ends with one `graphium:generator` node (a `prov:SoftwareAgent`) that records which Graphium version, and which version of the graph-building logic, produced it. Files exported from the release after v0.199.1 on have it. The copy of a note that a shared folder keeps for reading does not.

The export is scoped to the current note. It includes the labeled steps and entities, the note's edit-history agents (human and AI), and any [Knowledge layer](/knowledge-layer) entries derived from the note. It also records the note itself: its title and full text, the folders it sits in, where it came from (a URL, PDF or Word source, a template, or the note it was derived from), the materials and knowledge pages it draws on, your memos about it or quoted into it, and the tables that have a name or an import source. The words written between the labeled steps come out too, attached to the step they belong to, and a media caption comes out with its image or video. AI chats are **not** included in this export. The menu item is available for any saved note, even one with no steps or labels yet.

To export many notes at once — with Markdown, the material files and an index of how they connect — see [Choose what goes in](/storage-and-sync#bulk-prov-export).

### Exporting a plan <Badge type="tip" text="Added in v0.104.0 (2026-10-29)" /> {#plan-prov-export}

In a Plan note, the **Export** row of the **⋯** menu also has **Export plan provenance**, which downloads a single `<title>.plan.jsonld`. It records the plan as a whole: each row of the index table becomes a step, planned lines become links between steps (with the line's name on them), and the operation notes' own provenance sits alongside, so the executed hand-offs between notes are included too — with the same names. A nested plan note is exported inside its parent. The graph panel's three views are unchanged: the workspace graph still draws from your index, not from the PROV output.

Some limits worth knowing. Only the first table on the plan page is read as the index table. A row whose note is in the trash or archived, or has no note yet, still appears as a step but without that note's content, and a row name used twice is skipped. Whether the work went as planned is not stored as a flag; it is read from the data (a hand-off that matches a planned line).

## The note's own history

Provenance has a second axis: not just "how was the result made," but "how was the *note* made." Every save is recorded with who made it — you or an AI — and you can pin versions on purpose. That side of provenance is part of everyday writing, so it lives in [Notes & editor → History and versions](/notes-and-editor#history-and-versions).

## Derived notes

When a new experiment builds on an old one, don't copy-paste — derive. The note menu (**⋯**) has **Duplicate as new note**, and the drag handle (⠿) menu has **Derive new note** for branching from a single block: the new note opens beside the original and keeps its folders and AI marks. On a step, that menu item is [Continue in a new note](#continue-in-another-note). A duplicate opens as a new note carrying a **Derived note** banner with a **Source note** link back to the original. It keeps the original's folders, @ links, plan setting, source date and origin, and cited materials (a copy made from a saved version uses the note's current folders). The derivation is recorded in both notes' histories and in the lineage graph. If **Don't reference** applies to the original, the duplicate gets a **Don't reference** mark of its own ([choosing what AI may reference](/ai-chat-and-ask#choosing-what-ai-may-reference)).

## Turning a URL, PDF, or Word file into a pre-labeled note

If the procedure already exists — a synthesis section of a paper, a protocol on the web — AI can do the labeling pass for you. In the sidebar's **Materials** tab (your [materials](/materials-and-citations) gallery), open the action menu on a URL, PDF, or Word material and choose **Extract steps into a note**. Select several materials and the same action appears as a bulk button.

Graphium reads the source, splits it into step blocks, fills in the [step fields](#step-fields) (**Used**, **Conditions**, **Made**), links the steps in order, and records the source material in the note's lineage. A toast tracks progress, and the result is a normal note — review the fields and edit anything the AI got wrong. A value that does not fit the fields stays as a highlight in the text. This requires a [configured AI model](/ai-setup). Skills whose **Where to use** includes **Procedure extraction** are added to the AI's instructions here, and the note keeps their titles. See [Skills](/ai-chat-and-ask#skills-saved-prompt-templates).

Two habits keep the imported labels tidy. Step titles hold the **operation only**, and **one run is one step** — a source that mills for 0 h, 1 h and 3 h produces three steps all named "Ball milling", each with its own **Condition** values and its own output. The graph fans out into one branch per sample and converges again at the measurement step, which is how a paper with several samples is recorded in a single note. The other habit: names already used elsewhere in your workspace are offered back to the AI, so the same mill comes back as the same tool instead of a near-duplicate.

## Graph views beyond one note

Labels and links also feed graphs that span your whole workspace:

![The right Graph panel on its Neighbors sub-tab: the current note in the center with the topic and claims linked to it, and the 1 hop / 2 hops switch in the header](/screenshots/network-graph.png)

![The right Graph panel on its Genealogy sub-tab, with the Neighbors and Lineage sub-tabs beside it. The plan note Trial series plan sits in a highlighted card labelled You are viewing on a vertical line; under its Hide diagram link are a Show steps button (off) and a diagram of two operations, Baseline loaf and Cold ferment, joined by an arrow, each with an Open note button. Below the card, Made from this reads Operations and more are in the diagram.](/screenshots/genealogy.png)

- **Genealogy** (preview — its look may still change) — the second sub-tab of the right panel's **Graph** tab. It draws one line from top to bottom: what the note was **Made from**, the note **You are viewing** in a highlighted card, and what was **Made from this**. Click a name above to step back to it, or a name below to move the highlight onto it; other things made from the same origin are folded into **N more**. A plan note or a note with steps has **Show diagram**, which opens the same diagram the plan graph and the Steps tab use right under that row — planned lines, as-planned and unplanned lines, and the names you gave to lines appear there too (a plan you are viewing opens with its diagram already shown). In that diagram, **Expand below** moves the highlight onto a note that has steps or derived notes, and **Open note** opens a note beside it. A plan's diagram has a **Show steps** switch (on by default): on, it draws the step diagrams of every operation joined into one, with each operation as a band holding its steps, materials and outputs. When a row is itself a plan, its band holds that plan's operations as cards, joined by planned and actual hand-over lines. **Open here** on a card opens that operation in place, as a band inside the band, showing its steps or the operations under it, at any depth; **Collapse** on an opened band turns it back into a card. Lines attach to the innermost step or card that is showing. Off, it draws the operations only. Any arrangement you set by hand is shared with the plan graph and the Steps tab, and **Expand** opens the whole line full screen. A note with no origin and nothing made from it yet offers **Show Neighbors** instead.
- **Neighbors** <Badge type="tip" text="Updated in v0.109.0 (2026-10-30)" /> — the first sub-tab of **Graph**, shown by default: the current note and everything linked to it. It starts with one hop (directly linked notes and materials, including data tables and other files); the **1 hop / 2 hops** switch in the header widens it to two hops, and the choice is remembered on this device. A note you derived is joined by a solid line with an arrow; a note you only linked with an `@` mention is joined by a dashed line without an arrow, because a mention has no direction — a later note often mentions an earlier one.
- **Lineage** <Badge type="tip" text="Updated in v0.94.7 (2026-10-22)" /> — the third sub-tab of **Graph**. It lists what the current note was derived from, walking upstream as a tree. Click a note to open it. Notes you only linked with an `@` mention are not listed: they are connected, but neither was made from the other.
- **Global Graph** <Badge type="tip" text="Added in v0.16.5 (2026-06-29)" /> — in the sidebar: every note at once, layered as **Sources**, **Notes**, and **Claim · Insight** ([Knowledge layer](/knowledge-layer) entries), with edges for **Derived**, **Used**, and **Reference** relations. Notes linked with an `@` mention are drawn as **Reference** (a dashed line), not **Derived**. By default (**Simple**) everything is drawn in one warm gray: notes dark, knowledge and sources light, all as circles, with thin pale lines — so color appears only where you are looking (a selection, a search hit, a hover). Switch **Color** to **Type** for a color and shape per kind, or to **Folder** to color by project, and **Group by folder** to pull related notes into clusters. In the Islands layout, lines running between two islands are bundled into a few flowing curves, so how the islands connect reads at a glance; lines inside an island stay straight. In the Simple view, pages that AI recently cited in a chat answer or opened through [Graphium's MCP server](/mcp-server) glow green — darker the more recently and often — and sparks run from them along their lines; the glow fades over about a week, and **Light up AI use** in the **Display** menu turns it off (with your system's reduced-motion setting on, pages glow but nothing moves). Only page ids and times are recorded, in your own save folder; **Hide references**, **Show isolated** and the other view switches live under the **Display** menu. The search box and the **Folder** menu narrow the graph in place: matching nodes get an amber border, their immediate neighbours stay as slightly faded context (with the edges between everything shown), nodes further away are simply not drawn, the arrangement stays where it is, and the counter reads **n of m shown**. Clearing the filter brings everything back without re-laying out. Matching titles are also listed under the search box; picking one centers that node and zooms in until its title is readable, without moving the arrangement (Enter still steps through the matches at the current zoom). Click a note or knowledge node to see its genealogy in a panel on the right. **Open note**, or a double-click, opens the preview beside the graph instead of over it.

  <Badge type="tip" text="Added in v0.83.0 (2026-09-25)" /> By default, single-link claims and sources fold into their parent as a small
  count on it, node size follows how far a node's connections reach rather than
  a fixed size per kind, and the layout groups connected notes into islands
  instead of one undifferentiated cloud. All three layers are always shown.
  While nothing is linked yet, every note is shown as a point even though
  **Show isolated** is off; once there is a link, unlinked notes are hidden
  again. The count at the top reads "shown of all".
  The **Display** menu holds the view switches: **Hide references**, **Show
  isolated**, **Group single-link items** (on/off), **Pull by meaning**, and **Island
  center** — **Claim · Insight** when the workspace has a knowledge layer
  (islands are built around topics rather than individual claims, since claims
  usually far outnumber topics), otherwise **Notes**. Zooming out hides the
  labels instead of smearing them together. Zooming in spreads things out the
  way it does in Obsidian: the gaps between nodes grow, while the nodes, lines and
  text grow only a little, so a crowded island opens up into readable names
  (the smallest nodes still keep a visible size). Hovering a node always shows its
  title at a readable size, even from far out, along with the titles of the
  neighbors that fit without overlapping.

  Where titles would overlap, the graph keeps your own notes first, then the
  larger circles, and hides the rest. Zoom in, hover a node, or search for it to
  see a hidden title.

  <Badge type="tip" text="Added in v0.94.5 (2026-10-22)" /> With topics at the center, islands group topics about similar things, by how
  close their embeddings are; topics without an embedding join the island of
  the topics they share sources or findings with, and if fewer than half of the
  topics have one, the graph falls back to grouping by those shared sources and
  findings. Turn off **Group islands by content** in the **Display** menu to
  always group that way. With notes at the center, islands are notes that link
  to each other.

  Each island carries a name, with a count of how many more topics (or notes)
  it holds. The name is taken from what is in the island rather than guessed:
  the topic closest to the island's center of meaning, or the most connected
  member when islands come from connections. Click a name to open a panel with
  the island's counts by kind, its central topics, and its most cited sources;
  click any of them to open it, or **Zoom to this island** to bring it into
  view. Names that would overlap a larger island's name are left out until you
  zoom in, and **Island names** in the **Display** menu turns them off.
  Sources not yet gathered into any topic sit in rows below the islands under
  one heading, **Sources without a topic**; click it for the list.


  ![The Global Graph in Islands layout: topics sized by reach, claims and insights gathered around them, related topics grouped into islands](/screenshots/global-graph-islands_en.png)
- **Activity graph editor** — the **Steps (only)** view described [above](#the-provenance-graph-panel), where the step order itself can be rewired by dragging.
- **Step list** — in the sidebar under **Steps**: the flow each note describes, listed side by side, and the labeled items by kind (see [Step list](#process-list) below).

## Arranging graphs by hand <Badge type="tip" text="Added in v0.43.0 (2026-08-25)" /> {#arranging-graphs-by-hand}

Every graph lays itself out automatically — and until this version, kept doing so. Now the arrangement is yours to keep. This works the same way in every graph in the app: the **Steps** panel, the **Graph** tab, the **Global Graph**, and a material's graph.

![The steps view with Mix and Ferment box-selected, enclosed by a dashed rectangle; Bake stays outside the selection](/screenshots/graph-arrange_en.png)

- **Drag a node to move it.** The arrangement is saved per graph and comes back when you return — on your other devices too, since it is stored with your workspace data. Notes themselves are untouched.
- **Shift-drag the background to select a group.** A dashed rectangle stays around the selection, and dragging any node inside it moves the whole subgraph together. A one-line hint under the graph teaches the gesture until the first time you use it.
- **New nodes don't scramble your work.** Once a graph is arranged by hand, automatic layout stays out of the way: a material or step added later is placed near the existing arrangement instead of everything being reshuffled.
- **Back to automatic** — the ↺ button in the graph's corner (in the Steps view, the existing **Tidy up** button) discards the saved arrangement and hands the graph back to the layout engine.

In the Steps view, grabbing the middle of a card moves it; the small ports at the card's edges still create connections, as before.

## Step list <Badge type="tip" text="Added in v0.40.0 (2026-08-20)" /> {#process-list}

**Steps** in the sidebar lists your flows of steps, one after another.

<Badge type="tip" text="Changed in v0.207.1 (2026-12-08)" /> Tabs under the **Steps** title switch how you look at the steps: **Flows** (the list below, open at first), then one tab per kind of label — **Step**, **Material**, **Tool**, **Condition**, **Output** — each with its count. A label tab lists what you labeled across all notes, one row per name, with how many notes use it; press a row to see those notes. The tabs follow the order you read a step in, not their counts, so they stay where they are as notes are added. A kind no note uses yet has no tab. These lists used to be a **Labels** section in the left nav; they live here now because they are the same steps seen another way. In the **Condition** tab, a row that is only a value also shows, in small type and where it is known, what the value belongs to (the material or tool) and which step it is in.

![The step list. The Bake note is indented under Country loaf, the note it continues, and the steps of both notes are drawn as one figure on the right](/screenshots/process-list.png)

- <Badge type="tip" text="Changed in v0.233.0 (2026-12-25)" /> When a flow continues in another note, that note is indented under the one it continues. The first row shows how many notes the flow has, such as **3 notes**. Notes made from a plan note are grouped under the plan.
- A note is grouped when it was made from another note, or when its steps receive from exactly one other note. A note that receives from two or more notes, or that was made by copying, is listed as a flow of its own.
- The counts in the sidebar and on the **Flows** tab are numbers of flows, not notes.
- Under the title, a row shows the **flow** of its steps (**Ball milling → Hot pressing**), because what an experiment *is* comes across through its sequence long before its name does. Arrows appear only between steps that are actually linked.
- Selecting a row draws the steps of **that row and the rows indented under it** as one figure on the right. Select the plan to see everything, or a row partway down to see only that part. Each note has its own frame, and the button beside a frame's title opens that note.
- On a narrow screen such as a phone, only the list is shown. Press a row to switch to the figure, and **← List** to go back.
- When the selected row continues another note, the step it continues is added as one dashed card.
- When there is too much for one figure, Graphium asks you to select a row further down.
- Search **matches step names too**, so "which notes did a sintering step" is findable without knowing what those notes were called. The whole flow around a match is shown, with the rows that do not match dimmed.
- To use existing steps as the starting point for another run, select the note and choose **Copy these steps and open a note** <Badge type="tip" text="Added in v0.41.0 (2026-08-21)" />. Graphium copies the whole note, opens the copy, and records which note it came from. The original stays unchanged.
- Steps **cannot be edited directly here**. It is derived from the note's text, so use **Open note** to change the original.

Together these answer the question labels exist for: not just "what did I write," but "where did this come from, and what did it lead to."
