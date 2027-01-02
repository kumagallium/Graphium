# Graphium — Architecture

This document maps the moving parts: how the editor, the provenance layer,
the AI Knowledge Layer, and the storage layer fit together, and where to
find each of them in the source tree. It is written for contributors and
for anyone who wants to know the shape of the system before reading code.

For the *why*, see [CONCEPT.md](./CONCEPT.md).
For the on-disk file formats, see [DATA_MODEL.md](./DATA_MODEL.md).

---

## 1. At a glance

Graphium is a TypeScript single-page app built on top of
[BlockNote.js](https://www.blocknotejs.org/), shipped as three
distributions that share the same source tree:

- **Web (PWA).** Runs entirely in the browser. Notes live in IndexedDB.
- **Desktop (Tauri v2).** Wraps the web app with a Rust shell so notes
  live as JSON files on the user's filesystem.
- **Self-hosted (Docker).** Runs the same web app plus a Node.js
  companion server that handles AI features (LLM proxy, embedding,
  ingest pipeline).

The companion server (`src/server/`) is built on
[Hono](https://hono.dev/) — a small, web-standard request/response
framework. Hono was chosen over Express because the same app can be
served from `@hono/node-server` (Tauri sidecar / Docker) or, in
principle, from edge runtimes; it is also lighter and better-typed. An
adapter for Vercel Serverless exists in the code (`api/[[...route]].ts`)
but Vercel is not an actively maintained deploy target today.

The server is required for the Knowledge Layer (ingest, embed, chat) and
optional for the editor itself; the editor works without it.

## 2. Layered view

```mermaid
flowchart TB
    subgraph UI["UI layer"]
        E["Block editor<br/><i>BlockNote.js + Graphium blocks</i>"]
        N["Navigation<br/><i>note list, Knowledge nav, search</i>"]
        AI["AI Assistant<br/><i>chat, ask, compose</i>"]
    end

    subgraph FEAT["Feature layer (src/features/)"]
        CL["context-label<br/>(# step / phase)"]
        IL["inline-label<br/>(entity / agent inline)"]
        PG["prov-generator<br/>(blocks → PROV-DM graph)"]
        DP["document-provenance<br/>(per-note edit history)"]
        WIKI["wiki<br/>(Knowledge UI + service)"]
        SH["sharing<br/>(Library / Fork)"]
    end

    subgraph CORE["Core (src/lib/)"]
        DT["document-types.ts<br/><i>GraphiumDocument schema</i>"]
        ST["storage/<br/><i>StorageProvider abstraction</i>"]
        IDX["features/navigation/index-file.ts<br/><i>NoteIndex / WikiIndex</i>"]
    end

    subgraph SRV["Optional Node server (src/server/)"]
        WI["wiki-ingester / atomizer /<br/>linter"]
        EMB["embedding service"]
        LLM["llm proxy (Anthropic / OpenAI / local)"]
    end

    subgraph PROV["Storage providers"]
        L["local<br/>(IndexedDB)"]
        F["filesystem<br/>(Tauri / OPFS)"]
        S["server-fs<br/>(Docker)"]
    end

    UI --> FEAT
    FEAT --> CORE
    CORE --> PROV
    AI --> SRV
    WIKI --> SRV
    SRV --> EMB
    SRV --> LLM
```

Reading top to bottom: UI talks to feature modules, which read and write
through `src/lib/document-types.ts` and the `StorageProvider` abstraction.
AI features (Knowledge ingest, chat) talk to the Node server. The Node server
talks to LLM and embedding backends.

## 3. The four layers in detail

### 3.1 Editor layer (BlockNote + Graphium blocks)

- BlockNote.js gives Graphium its block model, slash menu, and rich-text
  rendering.
- Custom blocks live under `src/blocks/` (today: `bookmark`, `calc`,
  `callout`, `chart`, `columnList` / `column`, `dataTable`, `diagram`,
  `htmlPreview`, `math`, `mcpApp`, `meetingTranscript`, `pdf-viewer`, `sharedCitation`, `step`). Inline
  content (entity / agent highlights) lives under
  `src/features/inline-label/`; inline math lives under
  `src/features/inline-math/`.
- A note's editor is rebuilt per note by `fm.editorKey` (the outer `key` on
  `NoteEditor`). It is not rebuilt when a new note gets its ID on first save,
  so edits typed while that save is in flight are not lost; the editor itself
  is recreated only on a language change.
- Custom blocks made from your own HTML (`source: "html"`) have a **list by name**
  (`features/custom-blocks/CustomBlockShelfView.tsx`, opened from the sidebar's Materials
  tab, next to the saved calculation formulas in `blocks/calc/SavedFormulasScreen.tsx` and the saved Python code in
  `blocks/python/SavedPythonScreen.tsx`; both of those are stored through `lib/app-data-shelf.ts`). Nothing new is stored: `shelf.ts` reads the media index, takes every
  non-archived HTML material (`isHtmlMaterial`; any HTML can be a block) and groups
  them by **name** (the material's file name without `.html`/`.htm`, NFC-normalized;
  `fileNameFor` names the file when the shelf or a block saves one). Materials with the same name are the **versions**, newest upload first. A block
  keeps pointing at its own `htmlFileId`, so a newer version never changes a note by
  itself; `newerVersionFor` looks in the group of the block's own material (not by the
  block's `tool`) and lets the block offer the latest version as a `kind: "version"`
  draft (`draft.ts` carries the existing material's id and date, needs no manifest, and
  runs with the block's saved input, so adopting it does not upload again). "Put in a new note"
  builds the block with `htmlCustomBlockPropsForMaterial` from an existing material.
  The note format, block props and media index fields are unchanged.
- `mcpApp` keeps a chat's MCP Apps panel (§6.1) in a note. It is a
  `content: "none"` block whose props are plain strings and a flag (server,
  tool, `ui://` resource, the input and `CallToolResult` as JSON strings, and
  an optional still image kept as a material; DATA_MODEL.md §2.8). It stores
  no HTML: the panel is read from the server each time it is drawn. There are
  two ways in: the "Keep in note" button under a panel in the chat, and the
  slash menu entry "Tool panel", which places a block whose `server` is empty.
  An empty block shows its **setup state** (`blocks/mcp-app/setup.tsx`): the
  user picks one of the enabled servers, then a tool (`POST /api/mcp-apps/tools`,
  §6.1), and the input fields are built from the tool's `inputSchema`
  (`input-form.ts`: string / enum, number / integer, boolean, and arrays of
  strings or numbers as one value per line; any other shape is a JSON field).
  An array field can be filled from a column of a table in the same note
  (`table-columns.ts`: a BlockNote `table` read with `readTableData`, or a
  `dataTable` read with `peekDataTableFromBlock` / `loadDataTable`; the header row
  is left out). When an AI model is registered, "Ask AI" above the fields takes a
  short request and fills the fields through `POST /api/mcp-apps/fill-args` (§6.1);
  it never calls the tool, and fields it filled carry an "AI" tag. "Draw" calls the tool once and, on success, writes the props with
  `editor.updateBlock` (a still image in the result is saved as a material through
  a per-editor upload callback the host registers, as for `dataTable`'s export), then
  the block shows the panel. The panel's header has "Change input", which returns to
  the setup state with the current input as the initial values; drawing again
  overwrites the props. Next to it, "Add the table / image / text / result to the
  note" places the kept result below the block as ordinary blocks
  (`blocks/mcp-app/result-parts.ts`, sorted only by the standard MCP result shapes,
  never per tool): a `structuredContent` that is a list of flat rows (or FastMCP's
  `{ result: [...] }`, or, from older servers, rows sent as JSON `text` items) becomes a
  `table` with a header row, named after the tool through a per-editor caption callback
  the host registers (the table's name lives in `tableMeta`); a single flat object
  becomes a two-column "Item | Value" table; other JSON becomes a `json` code block;
  plain text becomes paragraphs; the kept still image becomes an `image` block. Audio,
  resource links and error results give nothing, and then the button is not shown.
  Tables are cut at 50 columns and 20,000 cells (at most 1,000 rows), and the status
  line says how many rows and columns were left out. The same sorting feeds Markdown /
  Word export (the table up to 50 rows, text as a code block), the MCP `get_note` text
  (inside a fence after a line saying it is a value the tool returned, up to 30 rows /
  2,000 characters) and the full-text index (tool name and result, up to 4,000
  characters). A block in someone else's note (shared folder,
  `McpAppAutoLoadContext` false) shows neither the setup state, "Change input" nor
  the button to add the result.
  **Which connection draws it** (`blocks/mcp-app/server-choice.tsx`,
  `features/mcp-apps/server-identity.ts`). The block finds its server by name, and also keeps
  `serverHint`, a hash of what the connection points to (URL or package; DATA_MODEL.md §2.8).
  If no enabled connection has the name, the only enabled connection with the same hint is used
  automatically in the user's own note (shown in one line; the note is not rewritten); in someone
  else's note (`McpAppAutoLoadContext` false), or for a connection that skips confirmation
  (`skipApproval` / `approvalFreeTools`; a note brought in as a file is the user's own note), the hint only marks candidates. With no unique match, the block
  first tries the saved name (the background service may know registry servers the settings do
  not) and, if the panel cannot be read, shows "Which connection should open it?". The user's
  choice is written back (`server`, `serverHint`) only in their own editable note; in someone
  else's note it lasts for the view, and it is dropped as soon as the saved name changes or the
  name matches again. A shared note therefore cannot point a panel at another of the user's
  connections by itself: there an automatic switch needs the name, and any other connection needs
  the user's choice; the hint key includes every argument so it cannot be made to hit a broad class
  of connections (e.g. "anything run with docker"). The switched panel goes through the same `panelToolApproval` /
  confirmation flow under the chosen connection's settings (§6.1).
  A build that does not know the type strips it on load, as with any unregistered
  block.
  **Your own HTML (custom block).** The setup state is a row of tiles ("Ask AI to make one",
  "Your own HTML", "A connected tool"; `blocks/mcp-app/setup-tiles.tsx`). "Your own HTML" opens
  a list: pick an HTML material, or choose an `.html` file (saved as a material, at most
  512 KB). The block then has `source: "html"`, `htmlFileId` and `htmlSha256`
  (`blocks/mcp-app/html-source.tsx`, `features/custom-blocks/html-block.ts`). The
  HTML is drawn in the same sandboxed frame and spoken to with the same MCP Apps
  messages, but no server is involved: the bridge declares no `serverTools` and a
  `tools/call` is refused. The page receives the block's input as
  `ui/notifications/tool-input` and reports back with `ui/update-model-context`
  whose `structuredContent` is `{ input, result }`. The host keeps only the latest
  report and writes it to the block's `input` / `result` (as a `CallToolResult`
  whose `structuredContent` is the result, so "Add the table to the note" works
  unchanged) only when the user presses "Keep this result". The SHA-256 of the HTML
  is kept with the result; if the material later differs, the block says so. The
  name comes from `<script type="application/json" id="graphium-block">`
  (`name`, `description`, `inputSchema`), then `<title>`, then the file name. In
  someone else's note the HTML is not read until "Open" is pressed.
  **Passing tables.** The header's "Pass tables" button (`blocks/mcp-app/html-tables-ui.tsx`)
  lists the note's tables (`collectNoteTables`) and lets the user pick up to 3; only their block ids are
  stored in `htmlTables`, as `{"v":1,"noteId","sha","ids"}`. The choice is valid only for *this note* (the
  `LinkStore`'s note id; none in a template preview or the shared view) and *this HTML* (the SHA-256 of the text
  loaded into the frame, computed on load, not the `htmlSha256` prop). A copy of a shared note, an inserted
  template, another shelf version, an adopted AI draft or a rewritten material therefore passes nothing until the
  user chooses again. Only the picked tables are read (`collectNoteTables(doc, only)`), by the latest of the
  overlapping reads (a sequence number; an exception means "pass nothing"). The contents
  (`features/custom-blocks/html-tables.ts`) go to the page in
  `ui/notifications/tool-input` as `arguments.graphiumTables`: `[{ name, columns, rows, truncated? }]`,
  every cell a string, cut at 2,000 rows, 50 columns and 1,000 characters per cell and 1,000,000 characters in
  all (`truncated: true` when cut). A table that is gone from the note is not passed (the header says so). When
  the picked tables change (found through `editor.onChange`, 600 ms after the last change, compared by
  content), the same notification is sent again to the open frame without reopening it. If the kept input
  already has a `graphiumTables` key it is not overwritten, and a warning goes to the console. The key is
  dropped from a reported `input` before "Keep this result", so the tables are never stored twice. Guards:
  (a) only the tables the user picked are passed; (b) while a block passes tables, `ui/open-link` is refused
  (`decideOpenLink`) and the block says so in one line; (c) the choice does not survive a copy: it is bound to
  the note id and HTML, `clearMcpAppHtmlTables` (`materialize-blobs.ts`) resets it when a shared note is made
  one's own, and adopting a change proposal keeps the local value (`proposal-apply.ts`); (d) a frame that
  passed tables is rebuilt when it stops passing them, so a page that kept the tables cannot be left in a block
  that may open links. In someone else's note (the shared view) no table is passed at all.
  **What these guards do not stop.** The frame's CSP (`connect-src 'none'`) and the refused links do not close
  every route out: a malicious HTML can still send what it holds a little at a time through DNS prefetch,
  WebRTC or a nested `srcdoc` frame. The sandbox page sets `x-dns-prefetch-control: off` (a meta tag and an HTTP header) as hardening only; it
  is not claimed to stop anything. So tables must be passed only to an HTML the user has checked, and the picker
  says so. The usual routes (fetch, images, forms) are closed but the closure is not claimed to be complete; what holds is that a block that passes no tables has no data of the user's to send.
  Default styles (`features/custom-blocks/base-style.ts`) are injected as a
  `<style data-graphium-base>` only when the frame is drawn (the block, and the chat's
  "Run and view" for HTML with the name tag); the saved HTML and `htmlSha256` are never
  changed, and size limits are checked before the injection. The position is found by a
  linear scan, not by looking for `<head>`: after the BOM, whitespace, comments and XML
  declarations, right after the doctype's `>` (or, with no doctype, where the scan stopped),
  so it comes before the author's own `<style>`. Every rule uses `:where(...)` (specificity
  0), so the author's CSS always wins. The defaults are scoped: text-like inputs, `select`,
  `textarea` and buttons (not checkbox, radio, range, color, file); `width: 100%` only for
  fields directly inside `.gb-row` and for `textarea`; table borders only inside
  `.gb-result` and for `table.gb-table`. The host fills `--gb-fg`, `--gb-muted`,
  `--gb-faint`, `--gb-border`, `--gb-surface`, `--gb-bg`, `--gb-accent`, `--gb-accent-soft`,
  `--gb-accent-ink`, `--gb-warn`, `--gb-danger`, `--gb-radius`, `--gb-font` from the theme as
  it is when the block is drawn (unsafe values fall back to defaults; switching the color
  mode while a block is open does not change it, reopening does). Classes: `.gb-row`,
  `.gb-result`, `.gb-note`, `.gb-table`, `button.gb-primary`. Connected tools' panels get
  the same colors through the standard `hostContext.styles.variables`
  (`--color-*-primary`, `--font-sans`, `--border-radius-md`).
  A chat answer's ```html that carries the `graphium-block` script is kept as a
  custom block instead of an `htmlPreview` block: "Keep in note as a custom block"
  saves it as a material and inserts the `mcpApp` block (or creates a note with it
  from a chat with no note open; `blocks/mcp-app/html-keep.ts`). Chats that have the
  note-editing tools get a short section in the system prompt
  (`CUSTOM_BLOCK_HTML_PROMPT` in `client-tool-bridge.ts`) describing the name tag
  and the messages above, so the AI can write such a page when asked for a small
  calculator or form. The AI never inserts it; the user runs it and keeps it.
  The empty setup state of a freshly placed block can start that flow itself (the "Ask AI to make
  one" tile): the host registers a per-editor callback (`blocks/mcp-app/callbacks.ts`,
  absent in SidePeek and read-only notes, in which case the section is hidden), opens
  the note's chat with a draft in the input (never sent) and remembers that block; keeping
  the answer then replaces the still-empty block instead of appending
  (`emptyCustomBlockTarget`). When exactly one `source: "html"` block in the open note
  (nested ones included) has the same name, the chat also offers "Replace “name”",
  which swaps that block's material and name but keeps its saved input and result
  (`sameNameCustomBlockTarget`, `replacedHtmlProps`).
  A block that already shows its HTML has an "Ask AI to change it" icon in its header: it calls
  the same per-editor callback with the HTML material's id, and the host opens the chat, puts a
  draft in the input and attaches that material as an asset chip (`pendingAttachment`).
  Only that attachment (`AttachedNote.htmlSource`, which becomes `includeHtmlSource` on the
  `CitedAsset`) makes `assembleCitedAssetContext` pass the HTML material's text, whole and outside
  the memo budget, so the AI edits the HTML it was given instead of writing a new one. An HTML
  material that is `@`-cited or attached from the material panel still contributes memos only. If
  the material is missing from the index, the context says the HTML could not be passed
  (`unreadableHtmlContext`) instead of silently skipping it. The icon is shown only once the HTML
  has loaded.
  **Long materials.** Every other attached material, and the source text of a cited document note, is passed
  within a 20,000-character budget per item. When the text does not fit and the caller passes the question
  (`passageQuery`, built by `passageQueryOf` from the question, the quoted passage and the user's last two questions), `selectPassages`
  (`src/features/ai-assistant/select-passages.ts`) keeps the opening, the pieces that score highest for the
  question's words (BM25, computed locally, no AI call) and a few pieces spread evenly over the document, in
  document order with a mark where text was skipped and the sheet or slide heading a piece belongs to. The context states the full length and that it is an excerpt.
  **Drafts.** Both entry points ("Ask AI to make one" and "Ask AI to change it") make the host remember the
  block as the entry (`askAiTargetRef`, forgotten on switching notes, or when the block is gone or is no longer an
  empty setup state or a `source: "html"` block). When a run of the note's chat finishes and is applied live
  (`applyResult` in the `chatRunApplyRef` handle, so reopening a note or an old conversation never delivers),
  the last **closed** ```html fence of the answer that passes `isCustomBlockHtml` is put in the entry block as a
  **draft** (`blocks/mcp-app/draft.ts`; an unclosed fence from a cut-off answer is never used). `resolveDraftDelivery`
  decides: the entry also holds the chat it is bound to (`chatId`, null until the first message sent in the note,
  then only that chat's answers are delivered); for an `html` entry the answer's name must equal the block's `tool`
  (trimmed), for an empty entry any name goes; a read-only note never receives one; a gone or changed block makes
  the host forget the entry. Completions applied more than 60 s after they finished (read from the assistant
  message's timestamp) are neither delivered nor marked. Drafts live only in a per-editor in-memory store, `blockId -> { html, name }`, read
  with `useSyncExternalStore`; they are never written to the note file. A block with a draft (editable notes only)
  draws it in the same sandboxed frame instead of its normal content (`draft-view.tsx`), with an "AI draft" label,
  "Use this" and "Discard"; nothing the draft's page reports is saved. "Use this" saves the HTML as a material
  and writes the props with `editor.updateBlock`: the full `buildHtmlCustomBlockProps` set for an empty block,
  or `replacedHtmlProps` (`htmlFileId`, `tool`, and `htmlSha256` only when no result is kept) for an HTML block,
  then drops the draft; on failure the draft stays. The entry is kept after that, so the next request lands in
  the same block. Without an entry (asked directly in the chat), the just-finished answer's last custom-block
  HTML is marked in `features/html-preview/fresh-html.ts` and the chat card runs it once on its own. In the
  chat the HTML is folded into a one-line card ("View code" opens it; "Writing the HTML…" while streaming; "Shown
  as a draft in the block" with "Show the block" when a draft holds the same HTML). "Insert into note" and
  "Replace" and "Derive as note" convert the answer's closed ```html blocks (`answer-html-blocks.ts`) right after the
  Markdown is parsed, before source links are applied: a custom block when the name tag is present (saved as a
  material only once the route is known to insert blocks; on failure the code stays), otherwise an `htmlPreview`
  block. "Insert into note" converts only when it inserts blocks (`answerInsertRoute`: whole page, under a heading or
  inside a step); text appended to a paragraph or list item is not converted.
- `htmlPreview` shows an HTML text as code and runs it **only when the user presses "Run and
  view"** (`blocks/html-preview/`, `features/html-preview/`). It is a `content: "none"` block with
  one prop, `source` (the HTML; DATA_MODEL.md §2.10). It is displayed as code (a box with a maximum
  height that scrolls) plus the button; opening a note never runs anything. An editor that can edit
  has "Edit" (a textarea, as for `diagram`); a read-only editor only shows and runs. The same
  "Run and view" appears under a fenced block whose language is `html` or `htm` in an assistant
  answer in the chat (the block is a one-line card with the code folded; while the answer is
  still being written the card only says so and offers no run; never for a user's own
  message), with "Keep in note" (the chat beside a note appends an `htmlPreview` block, written
  synchronously, not offered for an archived or trashed note) or "Keep in a new note" (the
  standalone chat; the note's title is the answer's first heading, or "HTML screen") after it
  has been run. The Markdown export, the MCP `get_note`, the MCP note preview, the PROV plain text and the
  knowledge extraction write the HTML as code (a ```` ```html ```` fence); Markdown **import and
  paste keep ```` ```html ```` as an ordinary code block** (an example in a note must not turn into
  something runnable). The trust model is in §6.1, "Running HTML from an answer".
- `diagram` draws a Mermaid text as a figure (`blocks/diagram/`). It is a
  `content: "none"` block with two props: `source` (the Mermaid text) and
  `kind` (`"mermaid"`; the field exists so another notation can be added later,
  and a block with an unknown kind shows its text instead of a figure; DATA_MODEL.md
  §2.9). Like `math`, one block switches between showing and editing: the figure
  (an `<img>`, at most the block's width, centred), and, in an editor that can edit,
  an "Edit" button that opens a monospace text area beside a draft figure drawn a
  moment after typing stops ("Close" goes back). A read-only editor (archived, trash,
  a shared note being read) shows the figure only. An empty block says "Write Mermaid
  text and it becomes a diagram" with a button that fills in a three-line example; a
  text that cannot be drawn shows the error line and the text as code. The slash entry
  is "Diagram (Mermaid)" in the advanced group. The Markdown export and the MCP
  `get_note` write the text as a ```` ```mermaid ```` fence (longer than any backtick run
  inside), so it is never dropped. The way back works too: a ```` ```mermaid ```` fence
  becomes a `diagram` block in the MCP `create_note` / `markdown-to-blocks.ts` (and its
  duplicate `save.mjs`) and in every path through `parseMarkdownToBlocksWithMath` (Markdown
  import, paste into the editor, inserting an AI answer into a note;
  `features/diagram/lift-mermaid.ts`), so a round trip keeps the text. Text extraction
  that reads `props` (`prov-generator/plain-text.ts`, the knowledge pipeline's
  `mathBlockText`) includes the text as code, as for `math`, and the MCP note preview shows
  it as a `mermaid` code block (never as a figure). Drawing is done by one shared module,
  `lib/mermaid-render.ts`, which the chat uses too (§6.1, "Drawing Mermaid text"). In the
  chat, a fenced block whose language is `mermaid` in an assistant answer becomes a
  figure once the answer is finished (code while it is still being written; a user's own
  message is never drawn), with a toggle between the figure and the code, and "Keep
  diagram in note" under it: in the chat beside a note it appends a `diagram` block to
  that note (written synchronously into the live editor; the button is not offered for an
  archived or trashed note, as for `mcpApp`); in the standalone chat it creates a
  new note whose title is the answer's first heading, or "Diagram".
- `meetingTranscript` is the in-note face of a meeting recording (§4.2).
  It holds only a reference — the recording id, the media `fileId`, when
  it started, and a few display flags — never the words: the transcript
  lives next to the audio in `media/<fileId>.transcript.json`, so an hour
  of speech does not bloat the note. Its state is derived at render time
  rather than stored (ready while nothing has been recorded yet, recording
  while the recorder store says that recording is live, transcribing while
  a job for the file is running, stopped midway when the last job failed,
  done when the transcript file can be read, "no transcript yet" when the
  desktop cannot find it, and a one-line "not available on this device"
  notice outside the desktop), which keeps the block right after a reload
  or on another machine. Recording always starts from a block: the
  sidebar's "Voice note" creates a note with a ready block, `/audio` places
  one at the cursor of the editor it was typed in, and the block's own
  "Start recording" — next to the consent line and the "also record the
  others" switch — is the only thing that starts capture, so nobody is
  recorded by surprise. What a block has to record about its recording
  (ids, start time, duration, or a reset when nothing was captured) is
  held by the recorder store until the block renders and applies it, so
  the link survives switching notes or reloading mid-start. The block
  shows the last
  20 utterances by default with speaker labels "others / self" in plain
  text (no colour coding), merges what is already saved with what the live
  job streams, plays the recording from any utterance's time stamp (the
  stereo file is mixed down to the centre for playback through Web Audio,
  since hearing one side per ear is not what a listener expects; the file
  itself keeps the two sides apart for transcription). A finished block
  reads as three tabs — transcript, clean copy, summary — and keeps the
  AI's work inside the block: "Clean up" sends the utterances (text only)
  in chunks of at most 120 utterances / about 5,000 characters to
  `POST /api/meeting/cleanup`, which asks the user's model to drop fillers,
  fix words that are clearly misheard in context and split the text into
  short single-speaker paragraphs without summarizing or translating (it
  names the topic and lists the words it corrects first; a real word that
  does not fit the topic counts as misheard, and the list is shown in the
  tab), and
  "Summarize" sends the clean copy (or the transcript when there is none)
  to `POST /api/meeting/summarize` — in one call when it fits, otherwise in
  parts of at most 1,200 utterances / about 50,000 characters, after which
  `POST /api/meeting/summarize-merge` combines overlapping items. Each call
  returns an overview (2–3 sentences), the topics in time order (a title and
  a few points saying what was said, each point citing utterances), and the
  decisions, to-dos and open issues. The prompt caps the number of topics
  from the time span of the utterances it was given (one per six minutes,
  between 2 and 12), because asking in words alone made a smaller model cut
  an hour into twenty fragments. Points and items whose cited ids are not in
  the input are dropped, and a topic left with no points is dropped. The
  prompt has the model write a short `trail` first (matters changed later or
  said indirectly, with the value they ended up as); the parser discards it.
  The topics of each part are joined in order and never sent to the merge; the
  merge receives the per-part overviews and rewrites them into one (an
  overview it writes when none was sent is discarded). A later item that
  changes or withdraws an earlier one about the same thing replaces it (a
  prompt rule, not enforced in code). The merge
  sees only the item texts under short ids (`d1`, `t1`, `i1`); the server
  rebuilds each merged item's sources from the items it cites, and keeps any
  item the model did not cite, so merging can neither invent nor drop
  grounds. An item can only be folded into one of the same kind, except
  that an issue may fold into the decision that settles it. With masking
  on, the server masks the items before sending them as well as after. If
  the merge fails, the parts are shown joined in time order.
  A clean-up chunk whose reply is cut off at the output limit is retried
  once in two halves (`cleanup-service.ts`; chunks under 20 utterances are
  retried whole). For models measured to spend the whole output limit on
  thinking, clean-up and summarize send `reasoning_effort`
  (`services/short-thinking.ts`, by model name, never to a loopback or LAN
  endpoint); `runAgentLoop` repeats the call without it when the endpoint
  rejects the parameter. The merge does not send it, because it combined
  fewer duplicates without thinking.
  Before either, the block asks
  `POST /api/meeting/context` for the model's loaded context length — only
  answered for a loopback LM Studio model, from its `/api/v0/models` — and,
  if it looks shorter than the request needs (an estimate from characters),
  asks the user before sending. A local model that fails for lack of room
  ("Channel Error", context-length errors) surfaces as
  `LOCAL_MODEL_CAPACITY` from `runAgentLoop`, for every feature; one that
  did not respond at all (model not loaded, a model swap by another app —
  "Failed to load model … Operation canceled" —, a bare "Bad Request" /
  "Internal Server Error", or the server not running) surfaces as
  `LOCAL_MODEL_UNAVAILABLE`. Both calls also get what the user wrote
  in the block's notes page (made by "Take notes", which opens it in the side peek
  and @ links it below the block) and in the note around the block (up to 2,000
  characters in all) as hints — topic and
  likely words for the clean-up, what mattered for the summary, whose items
  still cite utterances. Both results are saved next to the
  recording (`media/<fileId>.cleanup.json` / `.summary.json`, DATA_MODEL.md
  §2.6) with their sources resolved to transcript utterances. Nothing
  reaches the note until the user picks "Write out" → summary, clean
  copy or transcript, which inserts ordinary blocks after the block, so a
  half-right transcript never lands in the note by default. With the
  block's "Hide names and contact details" on, both calls also ask the
  model to replace names, organizations, contact details and ID numbers
  with placeholders, the server re-applies the user's always-hide words and
  email / phone patterns, and only the hidden results can be added to the
  note; Markdown export then leaves the utterances out (DATA_MODEL.md §2.6).
  Blocks expanded
  with the older "Expand to paragraphs" keep that form. The block is registered in every build so that a note
  written on the desktop still renders on the web; only the desktop can
  read the transcript, and Markdown export includes the utterances only
  for a block rendered in the current session (DATA_MODEL.md §2.6).
  The MCP server reads `summary.json` as well: `get_note` lists the note's
  recordings with their summaries, and `search_notes` indexes them (§4.4,
  `src/mcp/voice-notes.ts`). It never returns the clean copy or the transcript.
  A transcribed audio material (a voice-note recording, or audio imported
  from the phone inbox) can also be sorted into the steps of the open note:
  the note menu's "Sort a voice recording into steps" sends the utterances,
  the titles of the note's step blocks and the starting step to
  `POST /api/meeting/route-steps`, which asks the user's model (the same
  setting as clean-up and summaries) to decide, for each utterance, a `kind`
  (a record, or a cue / self-talk that is left out), the `step` it belongs to
  and the `memo` to write. It returns those per utterance and the current
  step at the end of what it read. A long recording is split by the client
  and sent in parts, and each part's current step is passed to the next part
  as its starting step. The number of steps is not limited: every step keeps
  its number in the list the model gets, and only when the titles add up to
  more than 40,000 characters are they shortened to an equal length
  (`fitStepTitles`; `voice-turn` and `/paper-notes/read` use the same rule).
  An utterance missing from the output is added back as
  a record with no step, so none is dropped silently. The result is only a
  proposal: the user checks it in a list (each row can be re-aimed, edited or
  left out, and a row with no step blocks "Add to note") and only then is each
  record appended to the end of its step's body as a paragraph. A row can
  also be aimed at the end of the note (outside every step); the model never
  picks that target, only the user does. In a note with no steps the client
  does not call the model at all: every utterance is listed as heard, aimed
  at the end of the note, for the user to keep or leave out.
  A photo of the printed plan with handwriting on it can likewise be read into
  the steps: `POST /api/paper-notes/read` takes the step titles (the list
  may be empty: a note with no steps is placed by `after` alone), one photo
  (base64 only, JPEG / PNG / WebP; the server never fetches a URL) and,
  optionally, an `outline` of the body (numbered lines: each step's heading,
  the blocks directly inside it and its end, plus the top-level blocks
  outside steps; up to 600 lines of 120 characters; a table line carries its
  first row as text and its cells as `table`, up to 60 rows, 12 columns and
  40 characters per cell) and asks the user's vision-capable model for each handwritten
  addition: its `text`, the `step` it belongs to (or null), a `kind`
  (`add` / `correct` / `general`), the `unsure` parts, a `box` position and,
  when an outline was sent, `after`: the outline line the note sits nearest
  to (0 = top of the body; null = undecided), and `cell` (`[row, column]`,
  1-based) when the writing sits inside a table cell. For a cell the model
  also returns the printed row and column labels it read from the photo;
  the server checks them against the table and, when a label is unique in
  the table, uses the row or column the label names (this corrects an
  off-by-one count). The client adds each checked
  note as a new paragraph just below that line (inside the step for a
  heading or a line in it, outside for a step's end). A value read from an
  empty table cell is written into that cell if the cell is still empty at
  that moment; a correction of a printed cell value, or a cell that is no
  longer empty, becomes a paragraph just below the table that names the row
  and column. Existing text and cell values are never rewritten. The client
  sends the translation, procedure and plan model (`getPreciseModelName`; the
  base model when empty); if that model cannot read images, it picks the first
  connected model that can among the models chosen in Settings → AI, in the order
  translation-procedure-plan → knowledge → base (`src/features/paper-notes/vision-model.ts`);
  models not chosen there are never used, so a photo does not go to a
  provider the user did not pick. The review list names both models. If none
  of the three reads images, the error message names them. On the web build only the chosen model's settings go in the
  `X-LLM-API-Key` header. Whether a model reads images is
  `modelAcceptsImages` (`src/lib/model-vision.ts`): the user's explicit
  `vision` on the model wins, otherwise it is guessed from the provider and
  model ID. A model that cannot read images is refused with `MODEL_NO_VISION`. Like the other write routes it sits inside
  the cross-site write-origin guard, and the result is only a proposal the
  user checks before anything is added to the note.
  The body may also carry `flow: { edges: [{ from, to }] }`: pairs of step
  numbers (up to 200; integers in 1..step count; `from` != `to`; any other
  shape is a 400). The client sends only the pairs a line memo can be attached
  to (an order-only line, or a line that joins two steps through one material;
  the same test as `network-graph/edge-memo.ts`). Only when `flow` is present
  does the instruction text carry a description of the diagram and the list of
  arrows, and the model returns `edge` (`[from, to]` or null) for each
  addition; the server keeps only pairs found in the list (a reversed pair is
  turned to the listed direction). The model also returns `diagram` (whether
  the writing sits on the diagram); the server reads it only when `flow` is
  present, and when `diagram` is true (whether or not `edge` is set) it sets
  `after` and `cell` to null. `flow: { edges: [] }` counts as "a diagram is
  present" (no arrow between steps) and the instruction text still describes
  the diagram. Without `flow` the instruction text is unchanged. The client
  does not put an addition with `edge` into the body: after the user checks it
  in the list, it is saved as a line memo (`MemoSourceEdge { graph: "steps",
  from, to }` plus the note's `sourceNote`), and just before saving the client
  looks the line up again in the current graph. An addition with `diagram`
  true, no `edge` and a `step` is saved, after the check, as a block memo of
  that step (`sourceNote: { fileId, blockId, blockText }`, no `sourceEdge`);
  just before saving the client confirms the step is still in the document.
  Neither kind of memo is recorded in `summary.paperInputs`. The **Steps**
  panel counts block memos (this note, with a `blockId`, no `sourceEdge`, not
  archived or trashed) per step and shows the count on the step card
  (`network-graph/step-memo.ts`).
  For a plan note the body may also carry `flow.boxes` (optional;
  `[{ n, title }]`, up to 200 boxes, a title up to 120 characters). When it is
  present, the boxes of the diagram are that list (the operations of the plan
  note) instead of the step blocks of the body, and the numbers in the arrows
  are the same numbers; `steps` may be empty only when `boxes` is present. For
  a write on a box the model returns `operation` (the box number); the server
  keeps it only when it is in range, and sets `after` and `cell` to null.
  Without `boxes` the instruction text is unchanged. For a plan note the
  client builds the boxes and the lines from `buildPlanFlowGraph` (the lines
  are the pairs that have a place to attach a memo, by the plan test in
  `network-graph/edge-memo.ts`). A write on a box is saved as a memo of the
  operation note (`sourceNote: { fileId: <operation note> }`; for a row with
  no operation note, a memo of the table block of the plan note), and a write
  on an arrow as `MemoSourceEdge { graph: "plan" }`. Just before saving, the
  client looks the boxes and lines up again in the current table. The mark on
  an operation box comes from `network-graph/use-plan-step-memos.tsx`, which
  counts the memos of the operation note by the same rule as
  `filterMemosByNote`.
  A photo of a page written by hand in an ordinary notebook (not printed from
  Graphium) goes through `POST /api/paper-notes/transcribe` instead: it takes
  only `language` and the photo (the same image and model checks as `/read`;
  no steps, outline or flow) and returns `{ markdown, model, tokenUsage }`, a
  Markdown transcription in the order written on the page, with `[?]` for
  words it could not read. A reply cut off by the output limit, or an empty
  one, is a 502. The client (`transcribePaperPage`) shows the text beside the
  photo in an editable box; after the user checks it, it is turned into blocks
  by `parseMarkdownToBlocksWithMath`. In a blank note (no top-level block, or
  only empty paragraphs: `isBlankDocument`) the blocks replace the whole
  document and the dialog goes straight to this reading; otherwise the dialog
  first asks whether the photo is a printout of this note (`/read`) or a
  handwritten page (`/transcribe`), and the blocks are added after the last
  block. Neither the body of the note nor its steps are sent for a page. Each
  top-level block that is still in the document after the insert is recorded
  in `summary.paperInputs`, like the paragraphs from `/read`.
  Once the transcription is on screen, the client calls
  `POST /api/paper-notes/locate` in the background with the same photo (plus
  its `width` and `height` in pixels) and the transcribed `lines` (1 to 300).
  It returns `lineBoxes`, one entry per line: `[left, top, width, height]` as
  fractions of the photo, or `null`. It is a separate request because asking
  for positions together with the text made some models change the text. The
  unit asked of the model depends on the model ID (pixels for Claude, 0–1000
  for the others), and an answer outside the photo is dropped. The client then
  corrects the answers against the photo (`paper-notes/snap-rows.ts`, no extra
  request): it finds the rows of ink and the tilt of the page, estimates how
  many rows the answers have drifted, and moves each box to its row. Each box
  then carries a fifth value, the tilt of its line, and the dialog turns the
  frame by it. A column whose rows are too sparse to count (such as a column
  of dates) keeps the AI's positions. If no
  rows are found or the photo cannot be read back, the answers are used as
  they are, with level frames. The dialog
  frames and enlarges the line the cursor is on; `carryLineBoxes`
  (`paper-notes/page-lines.ts`) keeps the boxes on their lines while the text
  is edited. A failed request only means no frame is shown. Nothing about the
  positions is saved.
  "Write by voice" (the microphone at the top right of the note) can also pass
  each utterance that is not a voice cue to `POST /api/meeting/voice-turn`,
  when an AI model is connected and the setting is on (the default). The
  request carries the utterance, `recent` (the paragraphs written by voice in
  this session, each with an id), the titles of the note's step blocks and
  the hint words, and the same model as clean-up and summaries decides one of
  three results: `text` (dictation, with mishearings fixed and numbers and
  units kept), `edit` (a reshaping of the paragraphs in `recent`: `bullets`,
  `numbered`, `table` with its rows, or `heading`) or `existing` (a request to
  change records that are not in `recent`, which changes nothing and only
  shows a notice). The utterance is written first as it was heard (shown pale)
  and replaced when the result arrives. The server maps the short ids it gave
  the model back to the paragraphs' ids and drops unknown ones, and the client
  narrows the targets of an `edit` once more to the ids of the paragraphs
  written this session that still exist in the document. Results are applied
  in the order of the utterances, and the client gives up on a call after 20
  seconds and keeps the heard text. A replacement is made only when the
  paragraph still holds the text that was written; a paragraph the user edited
  is left alone. The client stops calling the AI for the rest of the session
  only on failures that mean the connection or key is wrong. The undo stack
  keeps a reshaping as one entry and, when it is undone, writes the utterance
  that was taken as a request back as a sentence.
- `calc` is a Numi-style live calculation block: each line of `props.source` is
  an expression or a variable assignment, evaluated top-to-bottom with mathjs
  (unit-aware, so `5 g / (233.19 g/mol)` works — the target use case is batch /
  weighing calculations that would otherwise happen in a spreadsheet). Variables
  are scoped to the block unless the block shares them (next item); the last evaluation is persisted as a snapshot in
  `props.results` so the values a note recorded stay reproducible even if the
  evaluator changes. mathjs is dynamically imported on first evaluation
  (`src/blocks/calc/mathjs-loader.ts`). Before a line is evaluated its parse
  tree is rewritten so that `*`, `/` and `^` are element-wise (`dotMultiply` /
  `dotDivide` / `dotPow`): the block only ever produces one-dimensional columns,
  and `col("a") / col("b")` is expected to pair rows, not to invert a matrix.
  The explicit `.*` `./` `.^` spellings keep working. The rewrite replaces
  the arguments of each rewritten operator too (mathjs's `transform` does
  not descend into a replaced node), so `S * S * T` pairs rows all the way in.
  Before parsing, `src/blocks/calc/familiar.ts` turns everyday notation (`×`,
  `÷`, `√`, superscripts, full-width digits, thousands separators) into mathjs
  syntax; the stored text is never changed. It only touches spellings that used
  to be errors, never strings or comments, and leaves ambiguous ones (`±`,
  `f(1,000 × 2)`) as errors. Names may use CJK letters; every reader of the
  formulas (chain, write-back, shelf, typeset view) shares that name pattern.
- Calc blocks with `props.scope === "note"` share variables, top to bottom in
  document order (`src/blocks/calc/chain.ts`). A block does not receive values:
  the lines it needs from the sharing blocks above it, and the lines those lines
  need, are put in front of its own formulas and evaluated together, so there is
  no run button and no stale value. When a name is defined more than once above,
  the nearest one wins. The host publishes the formulas of the sharing blocks to
  the table-meta store together with the table columns. A block with an empty
  `scope` neither gives nor takes: every calc block saved before this setting
  stays that way, so its results do not change. A block added from the slash
  menu starts with `"note"`; one proposed by the chat's AI, made from a table
  column or made by the Excel import starts empty. The checkbox shown while
  editing turns it on or off. In a sharing block, a name right after a number
  (`812 S/cm`) or after `to` is read as a unit even when a variable of that name
  exists, because a variable defined in another block would otherwise change the
  meaning of a unit out of sight.
- Calc blocks with `props.units === "header"` read a column with the unit written in
  its header (`Resistivity (mΩ cm)`, `T / K`; `src/blocks/calc/header-unit.ts`). A
  unit in a cell wins over the header, and one that does not fit it is an error.
  A header is left as plain numbers when the
  unit could be used wrongly without any visible sign (℃, angles) or usually
  means something else (`(C)`, `(Mg)`, `Sample (A)` beside `Sample (B)`). The
  choice is made per line: a line taken from a block above keeps that block's
  reading, and the table readers are swapped in the parsed formula, so a function
  keeps the reading of the block that defines it. A value written back to a column
  with a unit in its header is converted and written as a number. Blocks saved
  before this setting have an empty `units` and give the same results as before.
  Blocks from the slash menu or a table column start with `"header"`; ones from
  the chat's AI (which is told to multiply by the unit) and the Excel import
  (whose results are compared with the values Excel saved) start empty.
- A calc block shows its results as a table, and the formulas open with "Edit"
  (as the diagram block does with its code). `src/blocks/calc/table-view.ts`
  builds the table from the same evaluation: single values become a row of
  constants, columns that belong to the same table rows become one table
  (inputs, intermediate values, results, left to right, the unit once in the
  heading), and a `polyfit` becomes a small plot. Which rows a value belongs to
  is followed through the formulas, so columns of the same length measured at
  different points are never put side by side. Every line gives
  exactly one visible thing: a value, a column or (only for `polyfit`) a plot.
  Input columns are always shown too. A comment at the end of a line
  (`kappa = … # thermal conductivity`) is used as the heading. At most 200 rows
  are laid out; evaluation, the saved results and write-back always use every
  row. If the table cannot be built, the formulas and their results are shown
  instead. A read-only screen shows the table only when re-evaluating gives the
  saved results; otherwise it shows the formulas with the saved results, and in
  someone else's note from a shared folder nothing is evaluated. Print and PDF
  always contain both the formulas and the results; a table wider than the
  page is scaled down to fit.
- The formulas are edited in a CodeMirror 6 editor
  (`src/blocks/calc/source-editor.tsx`), not a textarea, because answers have
  to sit between the lines. Long lines wrap with a hanging indent. There is no
  results column: since the table below already lists every value, the
  answer is drawn only for the line with the caret and the line under the
  pointer, as a widget at the end of the line (floated right, so it drops
  below the line when the formula leaves no room). Errors, warnings and the
  write-back button of a line with a target are always drawn. When the table
  cannot be shown (`view === "unavailable"`), every answer is drawn. Mouse
  presses on the widget are stopped there so the note editor does not select
  the block and take the focus away. Printing reads the text from the editor
  state (`EditorView.findFromDOM`), because CodeMirror renders only the lines
  in view.
- A chart can use a calc block as its source without a copy of the result in a
  table. The block publishes its columns through the table-meta store
  (`calcCharts`, built by `src/blocks/calc/chart-table.ts`), and a series points
  at it with the calc block's own id in `sourceBlockId`. The saved series names
  the column by its **variable**, while the axis, legend and settings show the
  comment and unit (`src/blocks/chart/calc-source.ts` translates both ways), so
  rewording a comment does not break the chart. Nothing but the settings is
  saved in the chart: it draws what the calc block has just evaluated, and where
  calc blocks are not evaluated it says so. A build that does not know this
  source shows it as missing and keeps the settings.
- A calc block is one Activity in the note's provenance (`graphium:Calculation`),
  with the tables it reads as inputs and only the values that leave the block
  as Entities; see §3.2, "`calc` projection".
- Formulas come from shared notes, imports and the chat's AI, and the mathjs
  instance is shared by every calc block in the app, so two guards sit on
  top of mathjs's own (`import` disabled, unsafe properties refused). The
  engine refuses a line whose parse tree names a function that changes the
  instance or evaluates strings (`createUnit`, `config`, `evaluate`,
  `parse`, `compile`, `simplify`, `derivative`, … and mathjs classes such
  as `Unit`); the engine itself still calls `math.parse` from JavaScript.
  And `src/blocks/calc/size-guard.ts` wraps the functions that build new
  arrays (`ones`, `zeros`, `identity`, `random`, `randomInt`, `range` and
  `a:b`, `resize`, `concat`, `kron`, `diag`, `matrixFromFunction`) to
  estimate the element count from their arguments and refuse more than
  5,000,000 before allocating — an out-of-memory array takes down the whole
  renderer, a Web Worker included. The wrappers also wrap the
  expression-only versions in `math.expression.transform` (dropping them
  makes `1:5` exclusive). Known gap: broadcasting an n×1 by a 1×n matrix is
  not estimated, since no building function is called. The engine does
  not import the i18n module (it pulls in React and settings, which a
  Worker cannot load); the calc view hands it `t` through
  `setCalcTranslator`, and it falls back to the English dictionary.
- Tables in the same note are read by their display name
  (`src/blocks/calc/table-scope.ts`; the host republishes them to the
  table-meta store on every edit). A column is one entry per data row: a cell
  that doesn't read as a number stays in place as `NaN`, so columns line up
  with each other and with write-back, and the aggregates (`sum`, `mean`,
  `count`, …) are wrapped to skip those rows. `cell("table", "row", "column")`
  finds the row by the text of the table's first column (whether or not it is
  marked as a header column; the first row with that name wins) and returns
  that one cell, with its own unit when the column's units are mixed. Unlike
  `col(...)[n]`, it keeps pointing at the same cell when rows are added or
  reordered.
- `rowmean(col1, col2, …)` / `rowsum(…)` combine several columns row by
  row, skipping blank cells (Excel's `AVERAGE(C3:G3)` copied down a
  column). Cells are read as numbers by the shared `parseNumeric`, which
  refuses a number followed by a decimal point and a digit (`3.9383.933`,
  `2012.9.10`): reading only the leading part silently gave a wrong value.
- Common unit spellings are accepted rather than refused: `Ohm` (with SI
  prefixes, `kOhm`) is registered as an alias of mathjs's `ohm`, and before
  parsing, each line's `Ω`, `℃` / `°C` and `µ` / `μ` before a letter become
  `ohm`, `degC` and `u` outside string literals (table and column names are
  left alone). These symbols cannot be mathjs unit names.
- On top of mathjs, `src/blocks/calc/fit.ts` adds `polyfit` / `polyval` /
  `coeffs` / `r2` / `linspace` to the block's scope. The motivating case is
  instruments that sample the same sample at different points of an independent
  variable: in thermoelectrics, thermal conductivity is measured by laser flash
  and the Seebeck coefficient and electrical conductivity by a separate rig, so
  computing *ZT* requires fitting one quantity and re-evaluating it at the
  other's temperatures. `polyfit` returns a fit object rather than bare
  coefficients, so the normalisation, the coefficient of determination and the
  fitted range travel with it. The result line shows the degree and R²; the
  fitted range moves to `CalcLineResult.detail` and is read on hover, so the
  answer stays short. Three properties matter for correctness:
  - **Conditioning.** The fit is solved in a centred, scaled basis
    `u = (x - center) / scale` with `u` in `[-1, 1]`. Solving a degree-4 fit
    directly over, say, 300–800 K gives a Vandermonde system with a condition
    number around 10^12 and unusable coefficients. `coeffs()` expands the
    normalised coefficients back to powers of `x` (highest power first, matching
    `numpy.polyfit`) for reporting.
  - **Units.** The fit records the common unit of `x` and of `y`. `polyval`
    converts its argument into the fitted `x` unit — so a column in °C and a fit
    made in K agree instead of silently disagreeing — and re-attaches the `y`
    unit to its results, which is what keeps a derived *ZT* dimensionless.
    Columns whose units are mixed or absent are treated as plain numbers.
  - **Extrapolation.** Evaluating outside the fitted range returns values and
    flags the line with a warning (`CalcLineResult.warn`, rendered as a
    hoverable marker) rather than throwing, because throwing would take down
    every dependent line. Ranges rarely line up exactly at the ends, so this is
    the common case, not an edge case.
  Results flow into tables through the existing write-back path, so a fitted
  column behaves like any other computed column.
- Function discovery is a curated catalogue in `src/blocks/calc/functions.ts`
  (about twenty functions plus a few syntax notes), not the full mathjs
  namespace. It feeds two entry points: name completion in
  `src/blocks/calc/suggest.ts` (after two letters, outside strings and not
  right after a number or `to`, where the word is a unit) and the **?** list in
  the block header. Completion accepts with Tab only, because the same letters
  usually start a variable name and Enter must stay a newline. The catalogue
  only decides what is shown; anything mathjs evaluates still works.
- `math` holds a LaTeX source string in `props.latex` and renders it with KaTeX.
  `inlineMath` is the same idea as a custom inline content spec, for formulas
  that sit inside a sentence. Clicking either one opens an editor: by default a
  MathLive `<math-field>`, where typing `x/y` builds a fraction and a symbol
  palette covers what you can't type — you do not need to know LaTeX to write a
  formula. A toggle switches to editing the LaTeX source directly, and the
  choice is remembered per device (`features/math/editor-mode.ts`). MathLive is
  ~800KB and is only needed while editing, so it is dynamically imported on
  first use (`features/math/mathlive-setup.ts`); its fonts are copied out of
  `node_modules` into `public/mathlive/fonts/` by a Vite plugin, because
  MathLive fetches them at runtime rather than through CSS. Conversion to and from Markdown (`$ … $`,
  `$$ … $$`) is centralized in `src/features/math/markdown-math.ts` — every
  Markdown → block path that goes through BlockNote's parser goes through
  `parseMarkdownToBlocksWithMath`, because BlockNote's own parser destroys
  LaTeX delimiters and eats `^` / `_` as emphasis markers. The same entry point
  also decodes character references such as `&amp;` and `&#60;` outside code
  (`lib/markdown-entities.ts`), which BlockNote's parser has left as written
  since 0.51. The knowledge
  layer's own reader for model output (`parseInlineCitations` /
  `convertSectionsToBlocks` in `wiki-service.ts`) does not use BlockNote's
  parser, but it detects formulas with the same `stashMath` before looking for
  anything else, so the two paths agree on what counts as a formula. The MCP
  server's `create_note` has a third, dependency-free converter that applies
  the same rules (§4.4).
- Superscript and subscript are boolean text styles (`styles.superscript` /
  `styles.subscript`, rendered as `<sup>` / `<sub>`), so units and chemical
  formulas such as 10⁵ Pa or H₂O can sit in running text without opening the
  formula editor. They are defined in `src/base/script-styles.ts`, applied from
  the formatting toolbar or with `⌘.` / `⌘,` (`Ctrl` on Windows / Linux), and
  exclude each other: setting one clears the other. Pasted `<sup>` / `<sub>`
  and `vertical-align: super / sub` spans (Google Docs) become the same styles,
  and so do superscript / subscript runs in an imported `.docx`. Markdown has
  no syntax for them, so `blocksToMarkdown` writes the HTML tags — dropping the
  style would turn 10⁵ into 105 in an export or an AI quote — and
  `parseMarkdownToBlocksWithMath` reads the tags back. Like every persisted
  style, both are listed in `KNOWN_STYLE_KEYS` (see
  [DATA_MODEL.md §8](DATA_MODEL.md)).
  Text handed to a model without going through the Markdown export uses the
  same notation: the knowledge layer's input (`extractPlainTextFromDoc` /
  `extractPlainTextBlocks` in `wiki-service.ts`, which ingest, the Topic stage
  and source check all read — see §3.3 for how steps, nesting and tables are
  laid out) and the MCP server's note bodies
  (`src/mcp/note-text.ts`) write superscript / subscript as tags, formulas as
  `$ … $` / `$$ … $$`, and links as their text. A Word file read as text rather
  than imported as a note — ingest, PROV ingest, source check and the MCP
  server's `get_source_text` — goes through `extractDocxText`
  (`src/lib/docx-text.ts`), which keeps mammoth's raw-text layout but wraps
  superscript / subscript runs in the same tags (`mammoth.extractRawText`
  drops them, turning 1×10⁵ into 1×105). The source-check detail renders tags
  in a quote or rationale as real superscript / subscript. Both render inline content
  through `features/markdown-export/inline-text.ts`, and the knowledge layer's
  reader turns tags and formulas in the model's reply back into styles,
  `inlineMath` and `math` blocks, so a formula survives a round trip through a
  rewrite. A Skill's prompt is read by a model too: `extractSkillPrompt`
  (`features/skill/skill-service.ts`) writes a Skill body as Markdown, with bold
  and code as `**…**` / `` `…` `` and superscript / subscript and formulas
  through the same `inline-text.ts`, but it keeps a link's URL as
  `[text](URL)`. A Skill is the user's own instruction, and a URL they put in it
  is part of what they asked for; a pasted URL whose text is the URL itself is
  written once.
  Places where the text is a key rather than something a model reads
  keep it plain, without tags: the lexical index (whose NFKC normalization
  already folds 10⁵ to 105), the MCP search index, outlines, PROV labels, the
  proposal diff, and the source-check fingerprint (`claimHash`, see
  [DATA_MODEL.md](DATA_MODEL.md)). All of these except PROV labels and the
  fingerprint render inline content with the same `inline-text.ts` in its
  plain mode, so links still count as their text and formulas as `$ … $` —
  including the Wiki section text that the lexical index and the
  semantic-search embeddings share (`wiki/section-extract.ts`), the outlines
  and label previews in the note index (`navigation/index-file.ts`), and the
  statements checked on old-format Topics. The Wiki section text also reads
  tables through `tableContentToText` (§3.3); a section is one line, so the
  rows are joined with ` / `, as in body previews. An embedding keeps the
  text it was made from until the knowledge layer writes its page again (a
  regeneration, or a merge into it) or the user re-embeds every page from
  Settings; a shared knowledge page is embedded again when its shared copy
  changes (the Settings re-embed covers only the user's own pages). Editing
  a page by hand does not re-embed it, and changing how the text is
  extracted re-embeds nothing by itself, because that would spend the
  user's API key. The lexical index catches up when the page is next saved
  (a shared page, when its shared copy changes) or when the index is
  rebuilt from Settings, which costs nothing.
- `step` is the one container block: it holds child blocks, and a procedure is
  written by putting its content inside a step rather than by labelling a
  heading. Nesting and reordering use BlockNote's own drag handle. The card's
  header carries a predecessor control that sets `informed_by` links between
  steps — ordering is a first-class property of a procedure, so it lives on
  the card rather than in a side panel. Its predecessor picker is two
  levels: steps first, then — for a step that has outputs — that step's
  individual outputs, so the writer states *which* output is being
  received rather than only that one step followed another.
- Pasting a table (HTML `<table>` or tab-separated text from a spreadsheet)
  with more than `DOC_TABLE_DEFAULT_MAX_ROWS` (200) data rows is intercepted
  in the paste handler and routed into the same data-import dialog as a
  dropped file, so the note-table stall cannot be reached from the clipboard
  either (`src/features/data-import/paste.ts`). Smaller pastes stay ordinary
  BlockNote tables.
- `dataTable` shows a delimited data asset (the same instrument `.txt` /
  `.dat` / `.csv` that data import turns into a table) *without* expanding it
  into the note. The block stores only a reference — the asset id plus the
  read settings, the same shape as `tableMeta.source` — and a caption; the
  rows stay in the asset and are parsed on display through the shared asset
  text cache (`src/features/data-import/asset-text.ts`, also used by charts).
  Only the visible rows are rendered (fixed-height virtual scrolling), sorting
  is view-only, and the table is read-only. This exists because a note table
  is one ProseMirror node per cell and every edit re-serializes the whole
  document, so a 2,000-row measurement pasted as a note table stalls the
  editor; the import dialog therefore defaults to a data table for every
  delimited import (instrument data is read and plotted, not edited by hand)
  and lets the writer pick the note-table form instead, warning above
  `DOC_TABLE_DEFAULT_MAX_ROWS` (200) rows and refusing above
  `DOC_TABLE_HARD_MAX_ROWS` (1,000), because a 2,000-row note table stalls
  the editor until it is force-quit. Re-importing from the source badge
  converts between the two forms. Calc blocks and charts read a data table
  by its caption exactly like a note table, and the expand button opens the
  same full-height view with virtual scrolling. Calc write-back (⇥) onto a
  data table does not touch the asset: the declared values are shown as an
  extra *computed column* on the right, marked with a calculator badge, so
  the formula stays visible in the calc block and the note still stores no
  rows. Charts, other calc blocks and the Word / Markdown export of an open
  note read computed columns like any other column. The reverse moves exist too: a note table can be turned into a
  data table (its rows leave the note as a CSV asset) and back again while it
  stays under the note-table row cap, and a data table can be written out with
  its computed columns as a new, derived asset. Large bodies (over 2 million
  characters) are parsed asynchronously in small slices that yield through a
  `MessageChannel` (`parseDelimitedLinesAsync`), and the column reading is
  also done in slices before the block is told the rows are ready
  (`registerLargeTablePreparer` / `warmDataTableColumns`). Columns are cached
  by the identity of the row array, so the per-edit broadcast
  (`publishTableColumns`) does not re-read them. The import dialog infers its
  settings from a leading sample for files over 5,000 lines and, over 20,000
  data rows, parses only the first 2,000 for the preview (constants in
  `src/features/data-import/large-file.ts`).
  The import dialog can also keep only some columns and rows (the *Filter*
  section; conditions are ANDed). The result is not stored in the note: it is
  written as a new small CSV asset registered with the original in
  `derivedFromAssets`, and the data table (or note table) reads that copy. How it
  was filtered lives in `tableMeta.source.derivation` / the block's
  `props.source`, which also lets the source badge reopen the dialog on the
  original asset with the same conditions. Row limits apply to the filtered row
  count. Comparisons treat a cell as a number only when its whole text is one
  (`strictNumeric`: units such as `12 g` or `35%` are fine, dates, version
  numbers and times are not), so a date column is filtered as text. Code: `src/features/data-extract/` (`apply.ts` engine, `derive.ts` copy
  and source building, `components/`), wired in `handleDataImportConfirm` /
  `handleTableReimport` in `src/note-app.tsx`.
- `chart` renders a table from the same note as a line / bar / scatter /
  histogram / box plot chart (Apache ECharts, SVG renderer, lazy-loaded on first
  paint so notes without charts pay nothing extra). The table stays the
  source of truth: the block stores only the referenced table's id, the
  column names, and how each series is drawn — its own type, color, line
  style and width, marker shape and size, bar width and stacking — and
  re-reads the table when the document changes. A series can also point
  at a **data asset** instead of a table in the note: the same delimited
  instrument file that data import turns into a table is read straight
  from the asset library, so a past measurement or a reference pattern
  can be overlaid on a figure in another note without pasting its table
  there. The block then keeps the asset's `fileId` and the way it was
  read (header row, end row, delimiter — the same import settings the
  table path stores in `tableMeta.source`) under `config.assetSources`,
  and the series refers to it as `asset:<fileId>`; the file body is
  fetched through the storage provider and cached per asset. Those
  references count as the asset being *used* by the note (media index
  v6), the same way an imported table's source file does. An asset's
  table is parsed through the data table's reader
  (`loadDelimitedAsset` in `blocks/data-table/data.ts`): bodies over
  `SYNC_PARSE_MAX_CHARS` are parsed in slices, and a chart and a data
  table that read the same asset with the same import settings share one
  parsed `rows` array. Only the drawn data is thinned: a series with more
  than `CHART_MAX_DRAWN_POINTS` (4,000) points inside the visible x range
  keeps the first / min / max / last of each run for lines and an even
  stride for scatter and bars (`blocks/chart/decimate.ts`). Above 100
  series the per-series limit goes down, so that one figure draws at most
  400,000 points; a figure reads up to 2,000 series. Histograms
  are binned over all points, and box plots summarise all points into
  quartiles (linear interpolation), whiskers at 1.5 × IQR and outliers,
  one box per series or per value of the series' `groupColumn`, drawn as
  a custom series (`blocks/chart/box-plot.ts`). Normalisation, stacking and axis ranges
  are computed on all points first; the thinning happens last, on the
  data handed to ECharts (a series at or under the limit is passed
  through unchanged), and a note under the figure says the chart draws a
  thinned set. The numeric conversion and the thinning are memoized
  on the table's `rows` identity and the config, so editing the note body
  does not redraw the chart. Series can
  also be **offset into rows** — each normalised to its own maximum and lifted by
  a fixed gap — which is how spectra get compared (an XRD measurement
  against reference patterns). Stacked that way, the comparison keeps one
  x-axis and one y-axis name instead of one per figure; the y ticks are
  hidden because the vertical position is arbitrary units by then, each
  row is named on the plot itself, and the tooltip converts the drawn
  value back to the measured one. Where that trades the y axis away, a
  block can instead be **split into a grid of panels** (up to 4 × 4), each
  series assigned to one, each panel keeping its own axes — the shape four
  different quantities against one variable need. Joining a direction
  presses those panels flush and shares that axis for real: the range is
  unified and only the outer panel carries ticks and a name. Nothing is
  inferred from the data; panels are independent until joined, which is
  also what decides whether an axis setting is per panel or shared. Axis
  names and ranges belong to a panel; the tick kind and styling belong to
  the figure, and so does the legend by default — series with the same
  name are one entry in one color across panels, or each panel can carry
  a legend of its own inside its frame (`legendScope`), with a per-panel
  corner override where the data runs through the default one. Panel
  rectangles are computed by a pure function (`chart-layout.ts`) rather
  than by ECharts' `containLabel`, which resolves per grid and would leave
  the plot areas misaligned. Each value axis can be reversed (wavenumber
  and binding-energy axes run high to low) or logarithmic; a log axis is
  ignored where it cannot hold (time and category axes, offset rows,
  stacked bars, a range bound at or below zero). **Figure types**
  (`blocks/chart/chart-type.ts`) package a chart's axis and appearance
  settings as a small JSON file — the user's own in app data
  (`chart-types`), and any exported or imported as a file. The app ships no
  field-specific types: the chart block stays general-purpose, and
  field-specific ones are meant to be distributed as data, outside the app. A type is untrusted input: it is parsed through an allow-list
  that never reaches series, data sources or captions, with length caps on
  every string. Applying a type copies its values into the block's config
  and maps columns by name hints (`slots`), so a chart never depends on the
  type being installed. A series can carry a symmetric error column, drawn
  as whiskers on line, scatter and non-stacked bar series (an ECharts
  custom series kept out of the legend; errors stay aligned with their rows
  through sorting and decimation, and are scaled with the row in offset
  display). Line series can keep table row order instead of sorting by x
  (`connect: "data"`, for loops and back-and-forth sweeps), step, or fill
  the area below; the figure can make one unit equally long on both numeric
  axes (`equalAspect`), widening the narrower range around its centre and
  never moving an axis the user fixed. Figure types can also split the frame into panels (`config.panels`: rows,
  columns, joining, panel labels; never per-panel axes). Applying a type that
  makes two or more panels to a figure whose series are all still in panel 0
  assigns the series to panels in order (extra series go to the last panel);
  a figure already split is not reassigned. A series can also carry a
  least-squares straight line (`fit: "linear"`, numeric X axes only), fitted
  in the coordinates the figure draws — a log axis fits `log10` of the
  values, so the line is straight on screen and the equation and R² beside it
  describe that line. The figure can carry up to 20 marks (`marks`: vertical
  or horizontal lines and bands, with an optional label, for one panel or
  all), drawn with ECharts `markLine` / `markArea` on a hidden series per
  panel and axis; mark values are added to that series' data so a limit
  outside the data still shows. Fitted lines and marks are kept out of the
  legend and the tooltip like error whiskers. Figure types can express all of
  these, but an error column is only ever assigned by name hints — a type
  never writes one directly. **Tables with a date/time column** complement it on the input
  side: any standard table can be given a `datetime-auto` column (from
  the column handle menu), after which
  adding a row with the ordinary table controls stamps that column (the
  first one unless another is chosen) on the new rows only
  with the current date/time. There is only one kind of table — behaviors
  like this are annotations on *columns*, kept in a side store
  (`page.tableMeta`) together with the table's optional caption. The
  timestamp is plain cell text — editable afterwards, and it survives
  Markdown export — so recurring observations (a headache diary, growth
  logs, time-series measurements) work without a database-style schema
  object.
- **The flow view is a node editor over the same document.** It is built on
  React Flow (`@xyflow/react`); step cards and material / tool / output
  entities are all nodes. A node shows only its name — plus a media
  thumbnail and a count of what it carries — while attributes and
  parameters live in a table panel under the graph, or beside it in full
  screen. Packing them into the nodes makes the graph unreadable, and
  MatPROV-style parameter nodes explode it. Edges come in three kinds:
  `used` (entity → step),
  `generates` (step → entity), and order-only `informed_by` drawn dashed —
  the last one is what a handoff degrades to when the note does not say
  which output was used. The exploration-oriented graphs (note graph,
  global graph, asset graph) stay on cytoscape (canvas), which
  scales better for large force-directed views;
  `provToCytoscapeElements` also still feeds printing, where the graph is
  rasterized to a PNG and appended to the printed note. When the note has at least one line between steps,
  `pdf-export/print-flow.ts` is used instead: it lays out the graph from
  `provDocToFlowGraph` with ELK and draws it as an SVG (labels are set through
  `textContent`); other notes keep the PNG. `choosePrintFlow` in that file
  picks, in this order, the operation graph of a plan note (at least one line
  and at most 120 boxes; under the heading `print.planFlowHeading`), the step
  diagram, and the provenance graph image. The boxes for the outputs of an
  operation are in the printout only when the operation index has been built
  (opening the **Operations** tab builds it). The global graph's
  overview adds three structure-derived transforms on top of the raw
  cytoscape rendering: folding leaves (single-link non-focus nodes) into a
  `+n` on their parent, sizing nodes by reach (how many other focus-kind
  nodes they can reach within two hops) instead of a fixed size per kind,
  and an islands layout that finds communities by label propagation, seeds
  one hidden centroid node per community, and lays out in two passes —
  fcose physics for the focus-kind subgraph, then geometric placement for
  everything else. Focusing on claims builds islands around topics instead
  of claims themselves, since the sheer volume of claims would otherwise
  collapse the physics pass into a single blob; two topics attract each
  other when they share a claim or cite the same source, so topics written
  straight from sources (which hold no member claims) still form islands,
  and a claim that cites only sources lands beside them. Whatever the
  geometry pass cannot reach from a topic — a source and its claims with
  no topic yet, notes linked only to each other — is tiled below the
  islands one component at a time instead of piling up on the origin.
  A final pass pushes overlapping nodes apart by their radii
  (`overlap-resolver.ts`): claims placed at the average of the same
  topics would otherwise stack on one point, and zooming cannot separate
  them because the overlap is in the coordinates themselves. The pass
  works island by island — overlaps are resolved inside each island,
  then each island is treated as a disc and the discs are pushed apart —
  because resolving everything at once spreads the crowded islands into
  their neighbours until the whole graph melts into one blob. Only pinned
  nodes stay put; everything else moves just far enough to clear.
  A rebuild that only adds a few nodes (knowledge generation adds pages
  one at a time, and each one rebuilds the graph) keeps the islands where
  they are: the physics stage is skipped, every node that already has a
  position from the previous build is held like a pin, and only the new
  nodes are placed by the geometric pass (a new topic starts at the
  average of its already-placed neighbours). Running the full layout on
  every rebuild reshuffled the islands, and running the overlap pass on
  positions it had already spread pushed the islands apart again each
  time. The full layout still runs on a mode switch, a reset, or when the
  app is reopened.
  The usage marks beside the chat (read / used pages, the scope fence,
  evidence links) are applied to a rebuilt graph as soon as it is
  created, not after the layout settles, so they do not blink off and on.
  An optional, experimental "pull by meaning" step runs before that pass
  when claims are focused: claims whose section embeddings (the same
  vectors the retriever and the duplicate check use) are close are
  drawn together with weak springs, but only within one island and with
  an anchor spring back to their geometric position, so a claim stays
  beside the topics it belongs to and only rearranges within them. Claims without an
  embedding do not move.
  With topics at the center, islands are grouped by content by default
  (`content-islands.ts`): topics with an embedding are linked to their
  mutual k nearest neighbours plus their single nearest one, above a
  similarity floor — plain k-nearest links chain the whole graph through
  hub topics into one island — and topics without one fall back to the
  shared-claim / shared-source projection. If fewer than half the topics
  have an embedding, the connection grouping is used as before; the
  layout waits for the embeddings so it does not lay out twice.
  Each island is named from its own contents, not by a model
  (`island-summary.ts`): nodes outside the community map join the island
  most of their already-assigned neighbours belong to, ring by ring
  outward (topics, then claims, then the notes and sources behind them),
  and the name is the topic closest to the island's embedding centroid
  (content islands) or the focus-kind member with the most links inside
  the island (connection islands). The names are an HTML overlay rather than cytoscape nodes, so
  they never enter the layout, the overlap pass, the shown count or the
  saved positions; they are placed over the island's core (its focus-kind
  members and their satellites) and a name that would overlap a larger
  island's name is dropped.
- **Layout is automatic until you disagree with it.** Every graph can be
  rearranged by hand — drag a node, or shift-drag the background to select
  a group and move it as one — and the arrangement is remembered per graph
  in appdata (`DATA_MODEL.md` §5.4), so it survives reopening the note and
  syncs to the user's other devices. In the note graph, the asset graph and
  the step flow, once an arrangement exists the automatic layout stops
  running for that graph; only nodes that appeared since the save are
  placed automatically, which is what keeps adding one material from
  scrambling a graph someone arranged deliberately. The global graph keeps
  growing with the knowledge layer, so it remembers only the nodes that
  were dragged and lays everything else out around those pins. A reset
  control (the step flow reuses its existing "arrange" button) drops the
  arrangement and hands the graph back to fcose / ELK. The step flow's
  ELK pass can only run once React Flow has measured every card, so a
  layout that has been asked for is held until it can run rather than
  dropped by an unrelated re-render; applying it, grabbing a node, or
  adopting a saved arrangement are the only things that clear it, and
  while it waits it re-checks for a bounded number of frames instead of
  relying on a resize notification that may never come. Both graph
  libraries share one store and one set of gestures on purpose: the two
  panels sit next to each other, and a graph that behaves differently
  depending on which tab it is in reads as two unrelated tools.
- **Every graph edit is a document edit.** Steps can be added, renamed and
  deleted; entities renamed, removed and given attributes; dragging an
  entity onto a step makes it that step's input (and links `informed_by`,
  which fires the generator's entity unification so the output and the new
  input become one node), and dropping an entity's port on empty canvas
  grows the next step already wired. Dragging an output onto an input
  entity of the same name says "these are the same thing": no text is
  rewritten, only `informed_by` is linked from every step that uses the
  input to the step that made the output, and unification merges the two
  nodes (`entity-merge.ts`). A drop on a node that cannot take the
  connection creates nothing — only a drop on empty canvas grows a step —
  and entities with different names are refused with a notice rather than
  renamed. Each operation is translated into the
  corresponding block / link mutation
  (`src/features/network-graph/activity-graph-editor.tsx`) and the graph
  re-derives from the document — it is never edited as a data structure of
  its own, so the "graph is a pure projection of blocks + links" invariant
  holds in both directions.
- **The table is the only bridge from the graph, and the panel is the
  step's whole contents.** Everything a node carries is a row or a column
  of an ordinary table in the note. The panel next to the graph
  (`network-graph/flow-attribute-table.tsx`) stacks *all* of the selected
  step's tables — parameters, inputs, tools, outputs — one card per
  table, each headed by the note's label chip, and every edit writes back
  into the note's table block (`network-graph/table-row-edit.ts`).
  Selecting an entity shows the same panel with its row highlighted and
  its section scrolled into view, so there is exactly one place where
  things are added: "add <kind>" (or "add stage" on the parameter table) /
  "add column" on the section's table, and
  the empty first cell of a kind that has no table yet — sections always
  render as a table (dashed while it is only a placeholder), and typing
  into that cell creates the labeled table in the note carrying what was
  typed, so nothing is written until there is something to write. The
  parameter table's header row holds the keys and each data row one set of
  values; from the second data row on, rows are stages of the step (§3.2) and
  the panel numbers them for display only. Entities highlighted in prose
  remain readable and keep span-based editing — renaming rewrites the
  span text (keeping its `entityId`), removing deletes a dedicated row or
  strips the mark inside prose (DATA_MODEL §2.3) — and the panel lists
  them under "written in the prose", to be edited in place or moved into
  the kind's table with one click. Attributes that a prose entity carries
  (`purity: 99.999%` written next to a material) are shown as faint extra
  columns on that entity's row when the table has no column for them, so
  a parameter that is labelled in the prose is never invisible in the
  panel. The panel lists what the step is
  actually wired to, not only what its own blocks contain: an entity
  shared with another step (same-named tools merge into one Entity)
  appears in its section as a grayed row naming where it lives, whose
  "add to the table" gives this step its own row for the same entity.
- **Same-named steps are told apart by what differs.** A multi-sample
  study yields several steps with the same operation name (§3.2), so the
  step card carries the parameters whose values differ from its
  same-named siblings — and only those, since a value they all share
  distinguishes nothing (`computeStepDistinguishers`). A step with no
  same-named sibling shows nothing extra. A **Conditions** toggle in the
  flow toolbar expands every node — steps and entities alike — to list
  its parameters in full, for reading conditions rather than following
  the shape; the choice is remembered per device (`localStorage`) and is
  display-only, since editing stays in the panel. Expanding changes the
  cards' measured size, so the toggle re-runs the ELK layout once React
  Flow has re-measured.
- Every custom block must be registered in `src/blocks/registry.ts` so both
  the main editor and the SidePeek pick it up. The registry derives
  `KNOWN_BLOCK_TYPES`, taking BlockNote's own block types from
  `defaultBlockSpecs` at runtime so the set cannot drift from the schema when
  a BlockNote upgrade adds new built-ins. Blocks outside that set are
  stripped on load and then auto-saved — an unregistered block is data loss,
  and a container takes its children with it.
- Every custom block also needs a Markdown conversion, written beside the
  block in its own `to-markdown.ts` and registered in `src/blocks/markdown.ts`.
  Markdown export lowers custom blocks into standard ones before serializing,
  and every path that produces Markdown — single-note export, the backup zip,
  copying blocks, quoting a selection to the AI — goes through
  `blocksToMarkdown` so those paths cannot drift apart. Serializing a custom
  block directly would emit whatever its React view rendered, down to button
  labels and loading placeholders; a formula would come out as KaTeX's
  rendered glyphs instead of its LaTeX source. A block with no conversion
  falls back to its plain text, which for `content: "none"` blocks (chart,
  calc, PDF) is nothing at all, so it vanishes from the export.
  `registry.test.ts` fails when the two registries disagree.
- Features that annotate a *standard* block do not add a block type. They
  keep a side store keyed by block id (`mediaInlineLabels`, `blockAlignments`,
  `mediaOcr`, `memoQuotes`), because extending BlockNote's own image / file blocks is
  far-reaching — and because the user should not have to choose a special
  block up front to get the behaviour later.
- Editor configuration is composed in `src/note-app.tsx`.

### 3.2 Provenance layer (PROV-DM)

Two distinct concerns share the word *provenance* in this codebase. They
are kept separate on purpose:

| Subsystem | Concern | Lives in |
|---|---|---|
| **World provenance** (`prov-generator`) | Provenance of *the things the note describes* — experiments, sources, decisions. Output: a PROV-DM graph. | `src/features/prov-generator/` |
| **Document provenance** (`document-provenance`) | Provenance of *the note itself* — who edited what, when, with which agent (*human* / *ai*). Output: an edit log. | `src/features/document-provenance/` |

If you read code that mentions "provenance," check which of these two is
meant. The two share no abstraction in code today. In the PROV-JSON-LD
export they are written side by side: the edit log is a named `prov:Bundle`
and the note's `Entity` points to it with `graphium:provenanceBundle`.

#### Relations read from a saved note

A note's links (derivation, template, fork and import sources, primary sources,
cited materials, plan membership, folders, note links, PROV links, knowledge
links, table-row links, the knowledge-page fields, and what the blocks
themselves point at) are stored in many separate fields of the document.
The relation type is in `src/lib/prov-types.ts`.
Reading them out of a saved note is one function, `extractNoteRelations` in
`src/features/relations/extract-note-relations.ts`. The PROV export is built
from its result: the per-note extras (`sources`, `influences`, `references`,
plan membership and folders) and the lines of the bulk `index.jsonld`
(derived-from, references, influenced-by) are assembled from the extracted
relations in `src/features/prov-export/relation-lines.ts`. The extraction does
not fold or filter: it returns one relation per stored place, in a fixed order,
and each one records the field it was read from (`site`, plus `pageIndex` and
`ordinal`).
What the blocks point at is read from every page's `blocks`, walking
`children` of every block type in document order (parent before child), and
comes after all the other fields in the output: the URL of an image, video,
audio, file, PDF or bookmark block; links and inline images inside text and
table cells; the source (and its derivation) of a data-table block; the
recording, minutes note and memo notes of a meeting-transcript block; the
material sources and `asset:` series of a chart; the snapshot of an MCP App
block; and the shared entry a shared-citation block cites (the hash, date and entry
type of the citation are kept, the author's name is not). Each of these relations
carries the block's type (when it has one) and its position in the page (`blockPath`, the
indexes from `page.blocks` down through `children`); inline links and images
also record whether they sit directly in the block's own content or in a table
cell (`direct`), the place the material usage index looks at.
The URL of a block or a link is kept as written, in a reference of its own kind
(`url`): it may be an internal material URL, a web address, `mailto:` or an
in-page link, and the reader decides which by checking the material index.
De-duplication, dropping links to the note itself, reading only the
first page and similar rules belong to the reader. The material usage index
(which material URLs and files a note uses, in `src/features/asset-browser/asset-usage-from-relations.ts`)
is built from the extracted relations too; a note that is not well formed, or
is extremely deep or large, is still read the way it was before, so its usage
entries do not change. The note index's `outgoingLinks` (what the note list's
link columns, backlinks and the global graph read) are built from the
extracted relations as well, in `src/features/navigation/index-links-from-relations.ts`,
with the reader's own rules kept as they were (first page only, a page with
`tableMeta` ignores the old `indexTables`, no de-duplication). The index does
only needs six of the stored places, so it passes them as `sites` and the
extraction reads nothing else: not the blocks, not the edit log, not the
knowledge-page fields (`sites` returns exactly the default output filtered to
those sites, and `blockContents: false` skips the block walk alone). A note
with a long edit history costs no more than before. A note whose link
fields are not well formed is read the way it
was before (`legacyOutgoingLinks` in `index-file.ts`), so its index entry does
not change. Lineage (`src/features/prov-graph/lineage.ts`, behind the chat's
lineage tool and the MCP `trace_lineage` / `show_lineage`) reads a note's body
through the extraction in four places, each with only the sites it needs:
the upstream links of a note, its `noteLinks`, whether a note was made from a
given external source, and the upstream of a knowledge page
(`src/features/prov-graph/lineage-from-relations.ts`). The rules of lineage
stay where they were (links to the note itself are dropped, the same link is
folded once, sources of an AI-generated note are not shown), and a note whose
fields are not well formed is read by the previous code (`legacyUpstreamBody`
and the other `legacy…` functions), so the tools return the same result. The
reverse lookup of knowledge pages reads one field directly and is not built on
the extraction. The three builders behind the note's graph panel
(`buildNoteGraph`, `buildLineageTree` and `buildLineageStack` in
`src/features/network-graph/`) read the link fields of every loaded note
through one view, `DocLinkView` in `doc-link-view.ts`: for a note whose link
fields are well formed the view is assembled from the extraction (eight sites
for the note graph, six for the two lineage builders, which do not read
`knowledgeLinks` or `topicIds`), and for any other note the view is the
document itself, so the panel shows the same nodes and lines as before. The
view is kept per document object (a `WeakMap`), together with a stamp of the
fields it read (string fields by value, arrays by reference and length), so a
note switch or a save rebuilds only the notes that were replaced or changed
in place; a loaded note's link arrays must not be edited element by element
in place, which the stamp cannot see. The
step graphs still read the saved note on their own, by design: a step graph
is the structure inside one note (built by the PROV generator), the process
index keeps each cross-note link whole, and a plan's operation rows are table
rows, not relations. A
document whose relation fields are not well formed (a field that is not an
array, an ID that is not a string, and similar) is still read the way it was
before, by `src/features/prov-export/relation-lines-legacy.ts`, so the export
output does not change for it.

#### Labels feeding the world-provenance graph

Labels come in two passes that operate on the same blocks:

0. **The `step` container block.** A procedure is written as a `step` block,
   whose children are its content. The block *is* the PROV-DM *Activity* —
   it carries no label, and its title comes from the block's own inline
   content. This is the only way a procedure exists: notes written with the
   old heading-plus-label style are converted to `step` blocks on load by
   the v6 document migration (DATA_MODEL §2.1), preserving block ids so the
   generated graph is unchanged.
1. **Block-level (context labels).** The only block labels are entity
   markers on tables and media, applied from the drag-handle menu and
   offered **only inside a step** (an entity outside any step would have no
   Activity to bind to). The `#` affordance is gone entirely (free-form
   tags went with it; existing tags remain inert data). A **table
   block** may be tagged `[Material]` / `[Tool]` / `[Output]` to mark
   it as a *structured table* (header row = attribute keys, each data row =
   one Entity), or `[Condition]` to mark it as a *parameter table* (header
   row = keys, each data row = one stage). A single data row's
   `key=value` pairs merge into the enclosing Step's `params` as before;
   two or more rows instead become chained stage child Activities, one
   per row (see [DATA_MODEL.md §2.3](./DATA_MODEL.md)). Implemented in
   `src/features/context-label/`.
2. **Inline labels.** Highlights spans inside block text as `[Material]` /
   `[Tool]` / `[Condition]` / `[Output]` (internal keys `material` /
   `tool` / `attribute` / `output`). Offered **only inside a step**, for
   the same reason as block labels; existing highlights elsewhere stay
   visible and removable. The first three feed PROV-DM
   *Entity* nodes (with `material` / `tool` subtypes); `[Condition]`
   becomes a *Property* on the parent Activity or Entity. Inline labels do
   not apply inside table cells (cells are atomic values — use a
   structured-table block label instead). Implemented in
   `src/features/inline-label/`.

Under each step title the editor shows the **step fields** (Used /
Conditions / Made). They are a view over the step's labelled tables and
highlights (`src/blocks/step/step-fields.ts` reads,
`step-fields-actions.ts` writes); opening a note changes nothing in it. A
table shown in the fields is hidden in the body until **Open as table**. A
table the fields would lose information from stays in the body. With
provenance labels turned off the fields are not shown.

The two passes are independent: a note can have only block-level labels,
only inline labels, both, or neither. The PROV generator merges both
sources when building the graph.

The generator (`src/features/prov-generator/generator.ts`) resolves
*Activity* containment two ways, so users never state which Entity belongs
to which Activity:

- **`step` containers.** A pre-pass walks the block tree and binds every
  descendant of a `step` to that step's Activity. The innermost enclosing
  step wins, so nested steps behave as expected. Steps are meant to sit at
  one level: when a command would leave any step with more enclosing steps
  than before, Tab, Shift+Tab and the indent and outdent buttons do
  nothing, and the move shortcuts swap the selection with the neighbouring
  step (or do nothing when the neighbour is not a step).
  `src/blocks/step/step-nesting-guard.ts` finds out by trying the default
  command on a discarded transaction and comparing. The slash menu has no
  nested-step item, and a template that contains steps goes after the step
  the cursor is in. Drag and drop, paste, inserted AI answers and text
  edits that join blocks are not restricted, and nested steps in existing
  notes are kept as they are.
- **Headings.** A `scopeStack` infers containment from heading structure
  for blocks that are not inside any step.

The two never overlap: headings inside a step are ordinary subheadings and
create no Activity of their own, which keeps a block from being bound twice.

Besides labels, a note can carry explicit **block-to-block links**
(`page.provLinks`, type `BlockLink` — `src/lib/block-link-types.ts`, created
from the block-link editor or by auto-link). All five PROV link types are
projected into the graph: `informed_by` desugars into a step handoff
(described in DATA_MODEL §2.3); `derived_from`, `reproduction_of`, `used`
and `generated` are projected directly right after, resolving each
endpoint block to whichever Entity/Activity node represents it (falling
back to a synthesized node when the block carries no label of its own),
so no link type is silently dropped. See
[DATA_MODEL.md §2.3](./DATA_MODEL.md#23-prov-dm-label-model) ("The other
four `provLinks` types") for the resolution and fallback rules, and the
warnings raised when an endpoint cannot be resolved as expected.

`[Plan]` / `[Result]` phases were withdrawn (plan-vs-actual comparison
pays off across runs of a protocol, which note-level splitting covers: a
plan note whose table (a note per row) links to one execution note per run), and
the v6 migration strips any remaining phase labels on load — so loaded
documents never carry a phase and new graphs contain no `graphium:phase`
metadata. See DATA_MODEL §2.3 for the historical semantics that pre-v6
exports may still contain.

Beyond labelled blocks, images can have their text **read on-device**, with
no label required. Newly pasted images are read automatically (progress is
shown in a corner toast; images that were already in the note when it was
opened are left alone), and the user can also trigger a read from the image
block's drag-handle menu ("Read text from image"). Images that land in
materials without a note are read too, in one background queue
(`useQueuedBulkOcr`), whichever way they arrive: intake, the phone inbox,
the capture dock, materials accepted from an MCP offer (unless pasted into
the open note, which the note's own pass already reads), and images that
first appear when the material index is rebuilt (for example ones an MCP
client wrote with `add_material`; nothing is queued on the very first build,
when every file looks new). One rule (`ocrTargetOfUploaded`) decides what
is queued: a newly registered image, or an already registered one that has
no text yet. Reading happens
entirely on the device; the image itself never leaves it. The desktop app
reads with PP-OCRv6 small (detection + recognition on ONNX Runtime, in Rust;
see the on-device OCR row of the dependency table in §7). The model is
fetched in the background the first time a read is needed; until it is on
disk, when it fails, for an image format the Rust decoder does not support,
and in the browser build, the read falls back to Tesseract.js (wasm core and
language data bundled with the app, run in the WebView). Each entry records
which engine read it (`MediaOcrEntry.engine`). For a just-pasted
image the original `File` is handed straight to the recognizer instead of
being read back from the storage provider, and recognition jobs wait for
any in-progress drag gesture to finish before starting (on desktop, a large
IPC transfer racing a WebView drag session can wedge the window). Jobs are
serialised through a single worker; a job that has not returned after
120 s is treated as wedged — it fails, the worker and the queue are rebuilt,
and the next job starts fresh — so one stuck read cannot silently block every
later one (this guard lives in the shared recogniser, so paste-time,
toolbar, detail-panel and bulk reads all get it). The
result is stored in `page.mediaOcr[blockId]`. OCR results are deliberately **not** projected
into the procedure graph: the graph describes the procedure the user
wrote, and an automatic OCR pass is tooling provenance, not a step of that
procedure (an earlier release projected image → OCR → extracted-text
chains into the graph; this was withdrawn as noise — see
[DATA_MODEL.md §2.3](./DATA_MODEL.md)).

The extracted text is instead mirrored into the note index (`ocrText`), so a
note holding only a screenshot can be found by the words inside it; the note
list marks such a hit with an "image text" badge, and the asset gallery shows
the text on the image's detail panel.

On macOS the desktop app adds a second, search-only reading of each image
from the OS's Vision framework (`src-tauri/src/ocr_vision.rs`, run after
PP-OCR inside the same serialised job, after PP-OCR; Vision runs on its own
thread and is waited for at most 20 s or until the job's 90 s deadline, whichever
is sooner. On a timeout the PP-OCR result is returned without it, and while an
abandoned Vision thread is still running the next image skips Vision, so at
most one runs at a time. If Vision fails three times in a row — for example an older macOS without
the language — it is not called again until the app restarts; a success resets the count. A failure or panic
is logged and ignored). PP-OCR is better on printed text and numbers and Vision on
handwritten Japanese sentences, so the displayed text stays PP-OCR and the
Vision reading is returned separately (`altText` / `altEngine`), stored as
`MediaOcrEntry.altText`, and used only by the searching paths — the note
index (`ocrAltText`), the media index (`ocrAltText`), the note list search,
the `⌘K` image search, the MCP `search_media` index and the full-text index
(as `alt<N>` chunks that the AI-context retriever and the read-page tool drop before applying any per-source limit). The image toolbar
shows it in a small "Another reading (macOS)" box only when it exists; copy
and export never include it. Turning off the on-device model switch skips the
whole native path, Vision included.

It is mirrored a second time onto the material itself
(`MediaIndexEntry.ocrText`), so the image is findable as an image and not only
through the note it sits in — the `⌘K` Composer searches materials alongside
notes and lists matching assets under **Assets**, opening the material side
peek rather than jumping to a note (one image can be used by several notes, or
by none). The same palette also searches note bodies and the text of PDFs,
Word files and URLs through the lexical index described in §3.3, showing a highlighted
snippet under the title; the pure title / heading / label filter still runs
first, so results are unchanged when the index is empty or still loading. Media-index schema v5 introduced this mirror; the rebuild it forces
walks every note and recovers text read before the bump.

#### Wiki Knowledge Layer in the PROV-JSON-LD export

Export is a **per-note** action (it lives in the note's overflow menu),
so the output is scoped to that note: the note's own content-provenance
graph and edit-log, the note record and annotations described in
[the next subsection](#note-records-annotations-and-plan-export-in-prov-json-ld),
plus the Wiki Knowledge Layer entities **directly
derived from that note** (the Claims/Summaries whose `derivedFromNotes`
includes the note id, resolved via the always-loaded note index in
`features/prov-export/note-scope.ts`). Cross-note abstractions (Insights
/ Ideas, which derive from Claims across many notes) are intentionally
not pulled into a single note's export — otherwise the same Insight
would appear in every source note's bundle. The one multi-note form is the
**plan export**: a plan note together with the operation notes its table
links to (nested plans too), written into one file. Exporting many notes
at once is a separate action that puts each note's own file side by side
in a ZIP (see [the bulk export](#the-bulk-export) below); it does not merge
the notes into one graph. It lists the Knowledge pages in its index instead of
embedding them in each note's file (see **Knowledge pages** under the bulk export).

Each in-scope Wiki entity is added as an `Entity` node with a
`prov:wasAttributedTo` edge to the generating AI agent, plus a
`prov:wasDerivedFrom` edge for every recorded upstream source. Four
lineage lanes are emitted as derivations: `derivedFromNotes` (source
notes), `citedKnowledgeIds` (knowledge cited/examined via the Cmd-K
verb intake), `derivedFromClaims` (the Claims an Insight abstracts —
the *atomize* lane), and `derivedFromChats` (chat-derived sources; in
practice chat ingestion currently records a `chat:`-prefixed id in
`derivedFromNotes`, so this lane is usually empty but kept for contract
completeness). A Wiki entity with no recorded sources is emitted with
only the attribution edge.

These derivations are a *current-value snapshot* — they say where the
entity's knowledge comes from, not how it grew. The growth history is
exported separately: each in-scope Wiki entity whose document is loaded
also carries its own edit-log as a named `prov:Bundle`
(`graphium:documentProvenance/wiki/<wiki file id>` — keyed by the
internal id, not the title, because titles are not unique — referenced
from the entity via `graphium:provenanceBundle` as a node reference).
Node ids inside every bundle (revisions, activities, agents) are
prefixed with the bundle's `@id`, because the tracker numbers them
per-document (`rev_001`, `edit_001`, …) and unprefixed ids from
different bundles would merge into one node when the export is
flattened. Each Wiki entity also carries its internal id as
`graphium:noteId`, so `graphium:note/<id>` stubs referenced from
another wiki's growth bundle (e.g. the absorbed side of a dedup merge)
can be joined back to the entity. The bundle contains the revision
chain (`prov:wasDerivedFrom` between revisions, hash chain), one typed
`Activity` per operation (`graphium:editType`: `wiki_ingest` /
`wiki_merge` / `wiki_cross_update` / `wiki_dedup_merge` /
`wiki_regenerate` / `wiki_atomize` — see
[DATA_MODEL.md §2.4](./DATA_MODEL.md#24-document-provenance-edit-log)),
and a `Usage` edge per ingested source (`prov:used`), so external PROV
tools can reconstruct *when, by which operation, and from which sources*
each Knowledge entry grew. Per-block content diffs are stripped from
these bundles (they stay in the wiki file itself); only the growth
lineage is exported.

Every node referenced by these relations is also **declared** so the
export contains no dangling references: the AI agent is emitted as a
typed `prov:Agent` node (deduplicated per model), and each source id is
emitted as a typed `Entity` node. Source ids carrying an external-source
prefix (`pdf:` / `url:` / `document:` / `chat:` / `memo:`, see
[`network-graph/external-source.ts`](../src/features/network-graph/external-source.ts))
are resolved to a typed external-source Entity (`@id`
`graphium:<kind>/<key>`, with `graphium:sourceKind`) rather than being
concatenated into a malformed `graphium:note/<prefixed>` reference — so
the export stays consistent with the in-app lineage/graph views.

The document edit-log is attached as a named `prov:Bundle`. The
`@context` inlines the PROV term definitions locally (with the
openprovenance `prov-jsonld` context kept as the authoritative
resolver), so relation typing does not depend solely on a remote fetch.
The note and plan exports append three prefixes to that inline dictionary
(`p-plan`, `oa`, `dc`, listed in the next subsection) and leave every
existing key as it was. The Bundle `@id` has two forms by design: a
single-note export keys it by the note title
(`graphium:documentProvenance/<title>`, as before), a Wiki entity by its
internal id (`.../wiki/<id>`), and a plan export by the note id
(`graphium:documentProvenance/<noteId>`), because one plan file holds many
notes whose titles are not unique. Nodes inside every Bundle are prefixed
with the Bundle's `@id` in all three cases.

Each Wiki entity carries the *semantic types* from §3.3 so that external
PROV tools can see the hourglass structure of the knowledge layer.
(Besides the semantic types below, every Wiki entity always carries the
housekeeping attributes `graphium:wikiStatus`, `graphium:generatedAt`,
and `graphium:generatedBy`.)

| Attribute (`graphium:*`) | Meaning | Present when |
|---|---|---|
| `wikiKind` | `summary` / `claim` / `atom` / `synthesis` | always |
| `claimRole` | research-process role(s) of the Claim | `wikiKind = claim` |
| `claimLevel` | abstraction level (`principle` / `finding` / `bridge`) | `wikiKind = claim` |
| `procedureContext` | reproducibility scaffold (parameters, tools, validity range) | `wikiKind = claim` (procedure-bearing Claims only) |
| `atomType` | inferential character of the Insight (causal / mechanistic / observational / …) | `wikiKind = atom` |
| `synthesisMode` | reasoning mode of the Idea (deductive / abductive / analogical / dialectic) | `wikiKind = synthesis` |
| `hypothesisStatus` | verification status (speculative / tested / confirmed / refuted) | `wikiKind = synthesis` |
| `confidence` | self-rated confidence at generation (0.0–1.0) | optional |
| `topicType` | kind of topic page (the entity-page / concept-page tag) | `wikiKind = topic` and a type is set |
| `theme` | the theme a person gave the Synthesizer as its lens | `wikiKind = synthesis` and a theme was given |
| `reviewState` | `extracted` / `inferred` / `confirmed` — whether a person confirmed the decision, rule or observation frame | the entry has a frame |
| `rationaleBy` | `human` / `extracted` — who wrote the rationale of a decision frame | the frame has a rationale |
| `asterismType` | the Asterism type slug the entry is filed under (`asterism.typeSlug`) | a type slug is set |

The five rows above are the fields a person writes or confirms, and they
follow the same rule as every key added after the first release: **a key is
written only when it has a value**, never as an empty placeholder. The
housekeeping attributes (`wikiStatus`, `generatedAt`, `generatedBy`) are the
only ones that are always there. Where such an entry also carries free text
or a link, they appear as `rdfs:comment` (a string) and `rdfs:seeAlso` (a
node reference), again only when present. Only the app's note export
writes these: the MCP `export_prov` does not receive `wikiEntities`, so it
emits no Knowledge entries at all. When an entry has several Asterism
evidence IRIs, each becomes an `rdfs:seeAlso` value (a single reference or a list); `reviewState` is taken
from the decision frame, else the rule frame, else the observation frame.
When Asterism is enabled and `claimBaseIri` is set, each claim entry also
carries `owl:sameAs` pointing at its Asterism claim IRI (`claimBaseIri` +
the entry id, the same rule as the Asterism export). Only the app's note export writes it.

This export contract is the closest external observers get to the
hourglass: the source note's PROV graph plus the Wiki entities derived
from it, with semantic types attached so the data is interpretable
without Graphium's internal vocabulary.

#### Note records, annotations and plan export in PROV-JSON-LD

The procedure graph describes *the world the note talks about*. The export
also writes down what a person kept around it: the note itself, its body
text, memos, materials, named tables, optionally AI chats, and, for a plan
note, the plan and the operation notes it links to. Everything below is built
by pure functions that depend on neither the DOM nor React, so the MCP
server (Node) runs the same code as the app:

| Module | Role |
|---|---|
| `prov-export/export-jsonld.ts` | the existing builder (`buildW3CProvJsonLd`). Called with an `idPrefix` it prefixes every node id and every reference, so several notes can share one file |
| `prov-export/note-export.ts` | `buildNoteProvJsonLd`: one note (note `Entity`, body, `Location`s, sources, memos, materials, tables, chats) |
| `prov-export/plan-export.ts` | `buildPlanProvJsonLd`: a plan note with its operation notes |
| `prov-export/note-extras.ts` | `collectNoteProvExtras`: gathers the facts the builders need from the note JSON, the memo list and the media index (no I/O of its own) |
| `prov-export/relation-lines.ts` | the note's source, influence and reference lines (for `collectNoteProvExtras`) and the bulk export's index lines, assembled from `extractNoteRelations` |
| `prov-generator/plain-text.ts` | `blockToPlainText` / `blocksToPlainText`: the text of a block, shared by the step free text, the body `Entity` and the edit-log diff |
| `mcp/captures.ts` | `readCaptureIndex`: reads `appdata/captures.json` |

##### Vocabulary and `@context`

The export uses W3C PROV (PROV-O terms, in the PROV-JSON-LD spelling) first,
and borrows published vocabularies for what PROV does not say. `graphium:*`
is a supplementary annotation only: **a `graphium:*` key is written only when
it has a value**. The `graphium:` namespace is documented at
https://kumagallium.github.io/Graphium/ns (HTML) and https://kumagallium.github.io/Graphium/ns/graphium.ttl (RDFS). Exports written before v0.104.2 used the
namespace `https://graphium.app/ns#` (a domain the project does not own); treat it as the same vocabulary.

| Prefix | Namespace | Used for |
|---|---|---|
| (none) / `prov` | PROV-O, through the openprovenance context | `Entity` / `Activity` / `Agent`, `Usage` / `Generation` / `Derivation`, `prov:Collection`, `prov:Location`, `prov:Plan`, `prov:specializationOf`, `prov:hadPrimarySource`, `prov:wasInfluencedBy`, `prov:value`, `prov:atLocation` |
| `p-plan` | `http://purl.org/net/p-plan#` | planned procedures: `Plan`, `Step`, `MultiStep`, `Variable`, `Activity`, `Entity` |
| `oa` | `http://www.w3.org/ns/oa#` | memos as annotations |
| `dc` | `http://purl.org/dc/elements/1.1/` | `dc:creator` / `dc:date` / `dc:publisher` / `dc:identifier` / `dc:format` |
| `dcterms` | Dublin Core terms | `dcterms:isPartOf`, `dcterms:references`, `dcterms:created` / `modified` / `creator` / `conformsTo` |
| `foaf`, `rdfs`, `rdf`, `xsd` | as usual | person names and mailbox hash, labels / comments / `seeAlso`, `rdf:value`, `xsd:dateTime` |
| `graphium` | `https://kumagallium.github.io/Graphium/ns#` | notes the standard has no word for (see the tables below) |

The `@context` of a note or plan export is the array
`[ { …the existing inline dictionary…, "p-plan": …, "oa": …, "dc": … },
"https://openprovenance.org/prov-jsonld/context.jsonld" ]`. The three new
prefixes are **appended**, no existing key changes, and
`buildW3CProvJsonLd` called without the new options writes the old context
unchanged. The Web Annotation context (`anno.jsonld`) is deliberately **not**
loaded, because its bare keys (`body`, `target`, …) collide with the PROV ones. The consequence is stated
plainly: a memo is written with the Web Annotation *vocabulary* but not with
its JSON-LD context, so it does not satisfy the Web Annotation Data Model
§3.1 requirement (MUST) that an annotation's `@context` include the Web
Annotation context. The RDF triples are the same, which a JSON-LD processor
can check by expanding both forms to N-Quads.

##### The generator node

The graph is rebuilt from the saved note every time, so the same note can
produce different graphs under different versions of the generating code. A
note or plan export therefore ends its `@graph` with one node that says which
version built it (`buildGeneratorNode` in `prov-export/note-export.ts`,
added by `buildNoteProvJsonLd` and `buildPlanProvJsonLd` once per document,
not per note):

```json
{ "@id": "graphium:generator", "@type": "prov:SoftwareAgent",
  "label": [{ "@value": "Graphium" }],
  "graphium:appVersion": "<package.json version>",
  "graphium:projectionVersion": <PROCESS_INDEX_VERSION> }
```

Nothing is added at the top level next to `@graph` (a sibling property would
turn the contents into a named graph). The option `includeGenerator` (default
`true`) leaves the node out; the shared folder's readable copy passes
`false`, so it does not publish anything new. Exports made from the release
after v0.199.1 on carry the node; earlier exports do not. The seal file records
the same two values (DATA_MODEL §2.4).

`graphium:appVersion` is what identifies the code that built the file.
`graphium:projectionVersion` is the step-graph projection version
(`PROCESS_INDEX_VERSION`, DATA_MODEL §5.3); it moves only when that projection
changes shape, not when the export's own conversion changes. The node is not
linked to any other node: it describes the file, not an activity in the note.

Plans follow the **P-Plan ontology v1.3**, taking its N3 file as the
reference where the HTML specification and the N3 differ. The one visible
case is the property spelled `p-plan:isPreceededBy` (two *e*s) in the N3,
which is what the export writes. The ontology is licensed CC BY-NC-SA, so
Graphium only *refers* to its IRIs and does not copy or bundle the ontology
into the repository or the export.

##### The note record

A single-note export has, besides the procedure graph (whose node ids are
prefixed with `graphium:note/<noteId>/`, see DATA_MODEL §2.7 for the IRI
table):

- **The note `Entity`** `graphium:note/<noteId>` — `label` = title.
  `prov:atLocation` → one `prov:Location` per folder
  (`graphium:folder/<name>`). `prov:hadPrimarySource` → where the content
  came from (a URL, PDF, Word file or pasted excerpt). `prov:wasDerivedFrom`
  → the note, template, shared note or intake path it was made from (derived
  note, `templateFrom`, `forkedFrom`, `importSource`). `prov:wasInfluencedBy`
  → materials cited with `@`, linked Knowledge entries, and memos inserted
  into the note. `dcterms:references` → other notes the body points at (an
  `@` mention, a pasted link, or an existing note attached to a table row).
  It has no direction of its own: it says only that this note's text points at
  that note, never that one was derived from or influenced by the other. A
  child note made with "derive" is not listed here (it carries its own
  `prov:wasDerivedFrom`), and neither are notes in the trash or notes missing
  from the index. The target is a stub (`graphium:external: true`, label = its
  title). A note's `knowledgeLinks` hold three kinds of target, and each is
  written by what it points at. A Knowledge entry is an influence. An ordinary
  note (told apart by the index) is a reference, together with `noteLinks`. The
  record of an `@`-cited material (an id with a material prefix: `pdf:`,
  `document:`, `data:`, `image:`, `conversation:`) is the material itself, an
  influence written once: from `citedAssetFileIds`, or from the link record
  when the id is not listed there. A link record stays after the `@` text is
  deleted from the body, so a reference that comes only from `knowledgeLinks`
  carries the target's title only when the body still shows that `@title` or
  the target is attached to a table row; otherwise the stub's label is its id.
  (The provenance file beside a shared copy leaves out the records whose
  label is known to be gone: DATA_MODEL.md §7.1.)
  When the index is not available, or the target is missing from it, a note
  and a Knowledge entry cannot be told apart and the link is written as an
  influence; so is a target with another prefix (`url:`, `memo:`, `chat:`,
  `shared:`). When the exported document is itself a Knowledge page, its links
  are its cited sources and all of them are written as influences.
  `dcterms:isPartOf` → the plan note, when the note belongs to
  a paper plan (the plan side is a stub with no plan type). `graphium:provenanceBundle`
  → the edit-log Bundle. The referenced sources, templates and so on are
  declared as stubs (`graphium:external: true`, label = the raw id) unless
  the same file declares the real node.
- **The body `Entity`** `graphium:note/<noteId>/text/<contentHash>` —
  `prov:specializationOf` the note, `prov:value` = the whole text
  (`blocksToPlainText`), `dc:format` `text/plain`, `prov:generatedAtTime`
  = the note's last modification. The hash is the one the revision log uses,
  so the same text always gets the same id and an edited note gets a new
  one. Left out with `includeBody: false`.
- **Every content node** (Activity and Entity, not relation nodes) carries
  `dcterms:isPartOf` → the note, so a node can be traced back when files are
  merged.
- **Materials**, declared only when something refers to them (a memo, an
  influence, a media node in the graph): an `Entity` at
  `graphium:<type>/<fileId>` with `graphium:sourceKind` and, from the
  material's `sourceInfo`, `dc:creator` / `dc:date` / `dc:publisher` /
  `dc:identifier` (`"doi:…"`) / `rdfs:seeAlso` (the doi.org URL). A media
  node of the procedure graph whose file is such a material is
  `prov:specializationOf` it.
- **Tables.** A table whose rows are Entities and that has a caption or an
  import source becomes a `prov:Collection` (`label` = caption, else the
  source file name) with `prov:hadMember` for its rows and
  `prov:wasDerivedFrom` the import `Entity` (file name, delimiter and the
  `graphium:meta` key / value pairs of the imported file). A **stage** table
  (rows are Activities) is not a collection: its caption is
  `graphium:tableCaption` on the parent Activity. Activities are never
  members of a collection.
- **Captions and free text** from the generator (DATA_MODEL §2.3) appear as
  `rdfs:comment` on the media `Entity` and on the step `Activity`.
- **Dates.** Every time is normalized with `new Date(s).toISOString()`
  (`+09:00` becomes `Z`). A value that is not a date is left out rather than
  written wrong.
- **People.** A person is an `Agent` of type `prov:Person` at
  `graphium:agent/person/<sha1(email)>` with `foaf:name` and
  `foaf:mbox_sha1sum` when known. The e-mail address itself is not
  written for the person Agents of memos and chats. (The Agents of the edit-log
  Bundle keep `foaf:mbox` as before.) Without identity the person is `graphium:agent/person/anonymous`.
  Each agent is declared once.

##### Memos as annotations

A memo is one node of two types, `oa:Annotation` and `Entity`
(`graphium:memo/<captureId>`). `oa:hasBody` is always an `oa:TextualBody`
(`rdf:value` = the text, `dc:format` `text/plain`). `oa:motivatedBy` is
`oa:commenting`, and `[oa:highlighting, oa:commenting]` for a quote.
`oa:hasTarget` has at least one target (a Web Annotation MUST):

| Memo is about | Target |
|---|---|
| the note | the note `Entity` |
| a block | `oa:SpecificResource` → `oa:hasSource` the note, `oa:hasSelector` = a fragment selector (`rdf:value` = block id, `dcterms:conformsTo` `https://kumagallium.github.io/Graphium/ns#block-id`) and a CSS selector (`[data-id="<blockId>"]`), plus `graphium:blockText` (a snapshot of the text), **and** the block's one PROV node (its Activity, else its first Entity) |
| a block of another note | the same, with that note declared as an external stub |
| a line of the work-steps / operations graph | `oa:SpecificResource` → `oa:hasSource` the note, plus `graphium:edgeGraph` (`steps` / `plan`) and `graphium:edgeFrom` / `graphium:edgeTo`: for `steps` the two steps' PROV nodes (an end whose step is gone is its saved label), for `plan` the two rows of the operation table, kept by their durable row id: an operation note when the row has one (declared as an external stub), else the plan's `p-plan:Step` for that row, else the saved label |
| a material | the material `Entity` |
| a quote from a material | `oa:SpecificResource` → `oa:hasSource` the material. A PDF page is a fragment selector `page=<n>` (`dcterms:conformsTo` RFC 3778). A `oa:TextQuoteSelector` is added, refining the page: from `sourceAsset.quote` when the memo has it (`oa:exact`, plus `oa:prefix` / `oa:suffix`; kept even after the memo is edited), otherwise from the quoted part of the text **only** when the memo was never edited and that part is not empty. A memo with `sourceAsset.quote` counts as a quote even if its source line was removed. No page and no usable quote: the target is the material itself |
| nothing above matches | the note `Entity` |

Times go to `dcterms:created`, `dcterms:modified` and `prov:generatedAtTime`
(`xsd:dateTime`). `dcterms:creator` and `prov:wasAttributedTo` are the person.
Archived and deleted memos are not exported.

Each live linked quote block (a `quote` block still in the body whose id is in
`page.memoQuotes`) is also written as its own node
`graphium:note/<noteId>/quote/<blockId>`, typed `[prov:Entity, oa:SpecificResource]`
with the same block selectors as a memo target (`oa:hasSource` the note, fragment and
CSS selectors). It carries `prov:generatedAtTime` (when it was quoted),
`graphium:quotedText` (the memo text at that time) and `prov:wasQuotedFrom` the memo.
If the memo itself is not exported (archived, deleted), the quote node and its
`quotedText` stay but `wasQuotedFrom` is omitted so no reference dangles. Quotes whose
block has gone are not written, and none are written when memos are excluded. The note's
`prov:wasInfluencedBy` stays as it was.

A memo can also be *in the note's body*: the memo list's Insert and `/memo` all
produce one ordinary `quote` block and link it to the memo through the page's
`memoQuotes` (DATA_MODEL §2.2). The export treats a memo with a live link as inserted
into the note, even when its `usedIn` does not name the note, and the in-app
neighbourhood graph draws it as a `memo:<captureId>` node feeding the note (composed
in `NoteGraphTabPanel`, like the shared-library nodes — `buildNoteGraph` is unchanged).
Memos *attached* to the note (to the note, one of its blocks or a connection) or to a
material node shown in the graph are drawn as the same `memo:` nodes with a **thin, faint solid**
edge (`NoteEdge.weak`: half width, reduced opacity), so annotations read as quieter than quotes. The set is
the one the Memos tabs use (`filterMemosByNote` / `filterMemosByAsset`; archived and
trashed memos are left out). When more than 5 memos attach to one target, they collapse
into one `memos:<target node id>` node ("n memos"); clicking it opens the note's Memos
tab, or the material.

##### AI chats (opt-in)

Chats are **not** in the export unless asked for (`includeChats`; the
app's menu never asks, MCP `export_prov` has `includeChats`). They are the
most private part of a note, which is also why a shared copy drops them by
default. A chat is a `prov:Collection` `graphium:chat/<noteId>/<chatId>`
(`label` = the first 60 characters of the first user message,
`prov:wasInfluencedBy` the note and the block it was scoped to,
`prov:hadMember` the messages). A message is an `Entity` with `prov:value`
(the text), `prov:generatedAtTime`, `graphium:role`, `graphium:messageIndex`
and `prov:wasAttributedTo` (the person, or the model's AI agent when the
model is known). An assistant message is `prov:wasInfluencedBy` the user
message before it. These ids are unrelated to the older `chat:<timestamp>`
stubs that mark chat-derived Wiki sources.

##### The plan export

`buildPlanProvJsonLd` takes a plan note (a note with `kind: "plan"`),
the index, and the documents of the plan and of every operation note
it reaches (nested plans too, with a set of ancestors to stop cycles: the
root plan's row notes are depth 0 and the walk stops past depth 8). It reads the **first page's** table only
(`collectOperationRows`), as the plan graph does. A note that is missing from
the given documents is treated as external.

| Plan side | Node |
|---|---|
| the plan note | `Entity` typed `prov:Plan` and `p-plan:Plan` (also the note record above) |
| a row of the operation table | `p-plan:Step` `graphium:note/<planNoteId>/step/<row>` with `p-plan:isStepOfPlan`, `label` = the row name, `rdfs:seeAlso` → the operation note, `graphium:tableBlockId` / `graphium:tableCaption` / `graphium:rowIndex`, and `graphium:condition`: the other cells of the row as `{ "rdfs:label": column, "rdf:value": cell }` pairs (column names keep their spaces) |
| a planned line (an "input from" cell) | `p-plan:Variable` with `p-plan:isVariableOfPlan`, `p-plan:isOutputVarOf` the supplying step, `p-plan:isInputVarOf` the receiving step, and `label` = the name the person gave the line. The steps get `p-plan:hasOutputVar` / `p-plan:hasInputVar`, and the receiver gets `p-plan:isPreceededBy` the supplier |
| a nested plan | the row's step is typed `[p-plan:Step, p-plan:MultiStep]` with `p-plan:isDecomposedAsPlan` → the child plan, which has `p-plan:isSubPlanOfPlan` → the parent. The child's rows, variables and content are written by the same rules |
| a problem | a `graphium:Warning` node (below) |

How each row is written depends on its state:

| Row state | Written |
|---|---|
| normal (has a note) | the Step, and that note's whole content (note record, procedure graph, Bundle) with ids prefixed by the note |
| unlinked (no note yet) | the Step only |
| two rows with the same name | neither (warning `duplicate-row`) |
| the note is in the trash or archived | the Step only, with `rdfs:seeAlso` to the note and no `graphium:noteId` string (warning `row-note-unavailable`). The referenced note is declared as an external stub (`graphium:external: true`), so every reference resolves |

**Planned lines versus actual hand-offs.** A planned line is what the
"input from" column declares. An *actual* hand-off is a cross-note
`informed_by` link in an operation note (DATA_MODEL §2.3, written by the
generator as `graphium:crossNoteLinks`). For each such link the export looks
for the supplying note's output (matched by the output's table-row id, then
by `inline_output_<id>`, then by id; an output is a node with
`prov:wasGeneratedBy` or an id starting `result_`). A position-fingerprint
link (`targetEntityStable: false`) is never resolved and stays an external
stub.

- Found: a `Usage` from the receiving Activity to the supplying output, with
  `label` = the line's name. If the receiving side has a local node, a
  `Derivation` too (`graphium:linkType: "cross_note_output"`, label only when
  there was no Usage). The output node gets the extra type `p-plan:Entity`.
  When the planned line is also there and the output feeds **only one**
  planned consumer, the output has `p-plan:correspondsToVariable` → the
  Variable (more than one consumer would break the property's functional
  constraint, so it is left out).
- Not found: the external stub and relation of the single-note export, with
  the receiving ids prefixed.
- If a line has a name but no relation could carry it, a warning
  `edge-label-dropped` is written.

**Which Activity belongs to which step.** An Activity gets the types
`[Activity, p-plan:Activity]` and `p-plan:correspondsToStep` only when its
note maps to **exactly one** row, and only for ordinary Activities (not stage
children, not system Activities). The root plan's own Activities get no
`correspondsToStep`. In a nested plan the Activities of the child plan note
are attached to that row's `MultiStep`. A note that appears in several rows
gets none, with the warning `ambiguous-step`.

**Warnings.** A warning is a node `graphium:note/<planNoteId>/warning/<n>`
of type `graphium:Warning` with `graphium:warningType` and, when they exist,
`graphium:step`, `graphium:name`, `graphium:note`. There is deliberately no
message text, because the text would depend on the UI language. Types:
`duplicate-row`, `row-note-unavailable`, `unresolved-planned`,
`planned-cycle`, `ambiguous-step`, `edge-label-dropped`, `depth-limit`, `nested-cycle` (a row that points back to an ancestor), `nested-shared` (a row that points at a child plan another parent already took) and `plan-doc-missing` (a plan note that is not among the given documents). The last three carry `graphium:step` and `graphium:note`. (A
planned cycle is reported once per step on the loop, but its edges are still
written. The property is transitive, so a reader can see the loop. `depth-limit`
marks a nested plan that was cut off at the recursion limit: the root plan's row notes are depth 0 and anything deeper than 8 is cut. In a diamond the tree is written under the first parent only; later parents' Steps are still `[p-plan:Step, p-plan:MultiStep]` with the same `isDecomposedAsPlan`, and the child's `p-plan:isSubPlanOfPlan` becomes an array when there are two or more parents. A line name is written only when the note on the other side appears in exactly one row. The same Wiki is `graphium:wiki/<title>` in the app note export and `graphium:note/<id>` in plan and MCP exports.)

**Edit-log Bundles** of every note are written side by side as separate
`prov:Bundle` nodes (never nested, as PROV-N requires) with ids
`graphium:documentProvenance/<noteId>`.

**What is not written.** `prov:qualifiedAssociation` with `prov:hadPlan`
(the "executed according to this plan" link of PROV-O) is not written,
because a PROV `Association` needs an `Agent`, and a note does not always
record who ran the step. Whether a run followed the plan is derived from
the data instead (next paragraph). PROV-Links (`mentionOf`) is not used.
The nesting of `MultiStep` is assembled from the P-Plan definitions and there
is no worked example of it in the specification, so treat that part as
"consistent with the definitions" rather than "copied from an example": a
child plan's final output used by a step of the parent is connected through
the note-level hand-off, and no `correspondsToVariable` to a parent Variable
is attached.

**Reading "as planned / unplanned / planned only".** The export has no word
of its own for these. Use the data:

1. For a `Usage(actB, E)`, find the step `sB` with
   `actB p-plan:correspondsToStep sB`. Find the Activity `actA` that
   `E prov:wasGeneratedBy` and its step `sA`.
2. If `sB p-plan:hasInputVar V` and `V p-plan:isOutputVarOf sA`, the
   hand-off was **as planned**.
3. If both steps exist but no such `V`, it was **unplanned** (it happened,
   it was not declared).
4. A Variable with no matching `Usage` between its two steps is **planned
   only** (declared, not run).
5. A plan with no Variable at all is not judged: nothing was declared, so
   nothing can be called unplanned.

##### The bulk export

The note list's selection bar (**More** → **Export…**) and Settings →
Storage (**Export all notes…**) open one export window
(`features/export-bundle/ExportDialog.tsx`) where the user ticks Markdown,
provenance (PROV-JSON-LD), Knowledge pages and material files; the choice is remembered per
device. `features/prov-export/bulk-export.ts` builds the files without
touching storage; `features/export-bundle/download.ts` reads the saved data,
zips and downloads (one note with one kind of file downloads as that file).
It composes the existing builders and adds no new PROV mapping:

| ZIP entry | Built by |
|---|---|
| `notes/<title>.md` | `graphiumDocToMarkdown` + `buildMarkdownFileContent`. When material files are in the ZIP, their URLs (`media-server://` / `file-media://` / `local-media://`) are rewritten to relative links (`../materials/<file>`, URL-encoded) |
| `notes/<title>.jsonld` | `buildNoteProvJsonLdText` — the saved-document form of the per-note export (also used by MCP `export_prov` and the shared folder's readable copies). AI chats are off and no Wiki entities are passed |
| `plans/<title>.plan.jsonld` | `buildPlanProvJsonLd`, for every exported note that is a plan note (index `kind`, falling back to the document) |
| `knowledge/<title>.md` | With **Knowledge pages** ticked (and Markdown ticked): each Knowledge page through the same Markdown conversion as a note (`features/prov-export/bulk-knowledge.ts`) |
| `index.jsonld` | An index of the export, below |

A note's `.md`, `.jsonld` and `.plan.jsonld` share one base name. With
provenance unticked, there is no `.jsonld` or `.plan.jsonld` and the index
entries have no `graphium:file`.

`index.jsonld` uses the same `@context` as the note files. Its `@graph`
starts with a `prov:Collection` for the export (`graphium:export/<time>`,
`prov:hadMember` every exported note, and `graphium:failed` for notes, their
Markdown or plans that could not be built). Then one `Entity` per exported
note, with the same `@id` as in its own file (`graphium:note/<id>`), its
title, `graphium:file` (the `.jsonld`), `graphium:markdownFile`,
`graphium:planFile`, `graphium:noteKind`,
`dcterms:created` / `dcterms:modified`, `graphium:archivedAt` /
`graphium:trashedAt` from the index, and the lines to other notes, read the
same way as the workspace graph (`buildNoteGraph`):

| Source in the note | In `index.jsonld` |
|---|---|
| `derivedFromNoteId` | `prov:wasDerivedFrom` |
| `noteLinks` whose target was not derived from this note (`noteLinkKind`), and `knowledgeLinks` | `dcterms:references` |
| `provLinks` of type `informed_by` that point at another note | `prov:wasInfluencedBy` |

A `noteLinks` line to a note derived from this one is left out: the child
carries it as `prov:wasDerivedFrom`. A target outside the export is still
written; it has no `graphium:file`. An id that cannot become an IRI (a lone
UTF-16 surrogate, which `encodeURIComponent` rejects) is left out of the
lines and the material rows, so one such note cannot stop the whole export.
The same lines are present inside each
note's file (`prov:wasDerivedFrom`, `dcterms:references`, and the
`graphium:note/<id>/output/<id>` stubs that steps use), so the index is a
per-note summary, not a second source of truth. Two things differ: a link to a
Knowledge entry is `dcterms:references` here and `prov:wasInfluencedBy` in the
note's own file, and a `dcterms:references` target that is in the trash or
missing from the index is written here but left out of the note's own file
(see the note record above).

The bulk export reads saved documents and the saved index, captures and
media index, so an unsaved edit in an open note is not included. The full
export covers `provider.listFiles()`, which includes archived and trashed
notes. A note that fails to load or build is counted and the rest continue;
the loop yields to the UI every ten notes and before each material, and
reports progress to the window.

Markdown conversion builds HTML and BlockNote reads it back through
`innerHTML`. Neither step fetches: spec renders create media elements outside
the HTML namespace, and the whole conversion creates its elements in a
detached document (`withDetachedDocument` in
`markdown-export/inert-media-elements.ts`), so an image URL written in a note
is never requested by an export, a copy or an AI quote.

**Knowledge pages.** With Knowledge pages ticked (on by default; it needs
Markdown or provenance to be ticked), the export adds the Knowledge pages
(`features/prov-export/bulk-knowledge.ts`). Exporting all notes takes every
page (`provider.listWikiFiles()`); exporting selected notes takes the pages
whose `derivedFromNotes` names one of them, read from the note index so the
other pages are not loaded.

`index.jsonld` gets one `Entity` per page, after the notes and before the
materials. Its `@id` is `graphium:note/<id>` — the IRI a note's
`knowledgeLinks` line (`dcterms:references`) already points at, in both the
note's file and the index — so those lines resolve inside the ZIP. Titles are
not unique, which is why the per-note export's `graphium:wiki/<title>` is not
used here. The entity carries `graphium:wikiKind`, `graphium:wikiStatus`,
`graphium:generatedAt` / `graphium:generatedBy`, the semantic fields the
per-note export uses (`graphium:claimLevel`, `claimRole`, `atomType`,
`synthesisMode`, `hypothesisStatus`, `confidence`, `topicType`, `theme`),
`graphium:markdownFile`, `dcterms:created` / `dcterms:modified`, and
`prov:wasDerivedFrom` for its sources: `derivedFromNotes`,
`citedKnowledgeIds`, `derivedFromClaims` and `derivedFromChats`, de-duplicated.
A source that is a material in the media index is written with the material
row's `@id` (`assetIriOf`, using the index's type): the prefix in a source id
names the intake route (`document:<fileId>`) and does not always match the
material's type (`pdf`), so the raw prefix would not join to anything. Other
sources go through `resolveSourceEntity`. `procedureContext`, rationale,
Asterism links and the page's edit-history bundle are not exported here.

The export `Collection` keeps `prov:hadMember` for notes only and lists the
pages in `graphium:knowledgePages`. A page that could not be read or converted
is listed in `graphium:failed` with `graphium:failedFile: "knowledge"`.
Without material files, the materials the pages derive from still get a row
(name and type, no file) with `graphium:notIncluded: "not-selected"`; a note's
materials are declared in the note's own file, but a page has only the index.
With material files, those materials are collected like the notes' own, and
`graphium:usedInNote` names the pages too.

**With materials.** With material files ticked, the export also puts the
materials the exported notes use into the ZIP (`features/prov-export/bulk-materials.ts`).
The materials of a note are `collectNoteProvExtras(...).assets` — the same
set the note's own file draws its material entities from. A note file only
declares the materials its graph reaches, so a material used without a
provenance line (a table's or chart's source data) appears in the index but
not in that note's file. Each material is read once, however many notes use
it.

| ZIP entry | Content |
|---|---|
| `materials/<fileId>.<ext>` | The stored bytes (`readMediaBytes`), stored in the ZIP without compression |
| `materials/<fileId>.extracted.txt` | Text read from it: the image's `ocrText` (not the search-only `ocrAltText`), an audio transcript (desktop, `transcript.json`), or a conversation's stored text |

`index.jsonld` gets one `Entity` per material after the notes, with the same
`@id` as a material entity in a note file (`graphium:<type>/<fileId>`, or
`graphium:url/<url>`), `graphium:fileId`, `dc:format`, `graphium:file`,
`graphium:textFile`, and `graphium:usedInNote` (the exported notes that use
it). A material that is not put in carries `graphium:notIncluded`: `url`
(a bookmark has no file; the URL is in `prov:atLocation`), `linked` (the
file lives outside the data folder), `not-read` (over 100 MB, or unreadable
— `readMediaBytes` returns `undefined` for both), or `too-large` (read after
the 300 MB total was reached). The ZIP is built in memory and the desktop
app hands it to Rust in one call, hence the limits.

**Writing to a folder (desktop).** The export window on the desktop app has a
**Save as** choice: ZIP file (the default, unchanged) or Folder. Folder writes
the same layout — `index.jsonld`, `notes/`, `plans/`, `knowledge/`,
`materials/` — as plain files, and material files have no size limit, because
nothing is held in memory: Rust copies each material straight from `media/`.

The screen never names a filesystem path. Rust keeps one export session at a
time (`src-tauri/src/export_folder.rs`):

| Command | What it does |
|---|---|
| `export_folder_begin` | Opens the folder picker in Rust (a second call while it is open is refused), refuses a place inside the data folder, creates `Graphium-export-<YYYYMMDD-HHMMSS>` and its four subfolders (never reuses an existing folder), and returns a token and the folder's name. A new `begin` replaces a session left open |
| `export_folder_write_texts` | Writes text files by relative path, at most 200 files and 64 MB per call. A path is `index.jsonld` or one file directly under `notes`, `plans`, `knowledge` or `materials`; the extension must be `.md` / `.jsonld` (`notes`, `knowledge`), `.jsonld` (`plans`) or `.txt` (`materials`). Files are created with `create_new`, so nothing is overwritten and an existing link is not followed. Windows device names (`NUL.md`, `con.jsonld`) are refused on every OS; name length is left to the filesystem |
| `export_folder_copy_media` | Takes a material id and a name stem. Rust finds the file under `media/` (`find_media_data_file`), opens it without following a link (`O_NOFOLLOW`, `O_NONBLOCK`), and copies the bytes into `materials/<stem>.<the source file's extension>`. An extension that **Open in app** refuses (`BLOCKED_OPEN_EXTS`: scripts, shortcuts, app bundles) gets `.bin` appended, because the copy carries no quarantine mark and a Windows shortcut is resolved as soon as its folder is opened. The copy is a new file with default permissions; the source's mode is not carried over |
| `export_folder_end` | Closes the session and returns the counts |

All four answer the main window only and need the session's token. The screen
side is `features/export-bundle/folder-output.ts`: it opens the session first
(so cancelling the picker does nothing), builds the entries with
`buildProvZipFiles` — the same function as the ZIP — passing a
`MaterialReader.place` that calls `export_folder_copy_media`, then writes the
text files in batches with `index.jsonld` last, and always closes the session.
With `place`, `collectMaterialFiles` skips the 100 MB / 300 MB limits and puts
nothing in `binaries`. `assignZipNames` treats titles that differ only in case
or Unicode normalization as the same name (they are one file on the default
macOS and Windows filesystems, in a folder and in an extracted ZIP alike). A text file that could not be written is counted in the
result's failures. Linked materials are still left out.

##### The folder backup (desktop)

The Export and backup section shows two buttons, one per purpose: **Export all
notes…** (a form for people, another AI or another tool to read) and one
backup (the raw data Graphium reads back). The backup is this folder copy on
the desktop app and **Download backup (JSON)** (`exportBackupZip`: notes,
Knowledge and skills, no materials) in the browser, where data lives in
IndexedDB and a ZIP is the only way out. The desktop app does not show the
JSON backup: the folder copy holds a superset of it.

The ZIP exports above are built in memory, so they cannot hold a data folder
with gigabytes of materials. On the desktop app, Settings → Storage →
**Back up to a folder…** copies the data folder as plain files
instead (`src-tauri/src/backup_folder.rs`, command `backup_to_folder`; the
screen side is `features/backup-folder/`). The result is a
`Graphium-backup-<YYYYMMDD-HHMMSS>` folder under the folder the user picks,
with the same layout as the data folder, so setting it as the data folder
(`set_graphium_root`) opens it as it is. There is no import step.

| Rule | Detail |
|---|---|
| Top level is an allow-list | Only `notes`, `wiki`, `skills`, `media`, `appdata` are copied. Anything else directly under the data folder is left out — including the legacy `server-data` (the sidecar's old data directory, which the migration to `app_config_dir` leaves in place and which can hold a plain-text API key on Windows) |
| Inside those, everything except a deny-list | `appdata/models` (re-downloadable), `appdata/transcribe-input`, `media/.thumbs`, `appdata/app-heartbeat.json`, `appdata/mcp-write-lock.json` (a copy would look running or locked), `.DS_Store`, and the app's own half-written files (`*.tmp`, `*.tmp-<pid>-<seq>`). `appdata` is copied whole rather than key by key because many keys are primary records (memos, reactions, chats, version snapshots and seals, folder definitions, and `media-index`, which is the only place a material's name, bookmark metadata and OCR text live) |
| Links and special files are not followed | Symbolic links (files or folders, at any level) and FIFOs, sockets and devices are counted as `skipped`, never opened. Each file is checked again (`symlink_metadata`) right before it is copied, because the walk and the copy can be minutes apart |
| Failures do not stop the run | A file or folder that cannot be read or written is counted as `failed`; folders nested deeper than 64 levels count as failed too |
| `manifest.json` is written last | `format: "graphium-backup-folder"`, `version`, `appVersion`, `createdAt`, per-folder `counts`, `files`, `bytes`, `failed` / `failedPaths`, `skipped` / `skippedPaths` (first 50 each) and the `excluded` list. A backup without it was cancelled or did not finish |

Progress goes out as `backup-progress` events (throttled to one per 200 ms);
`cancel_backup` sets a flag that is checked between files, and a cancelled
run leaves the partly copied folder in place. Only one run at a time
(`BACKUP_ALREADY_RUNNING`). The screen shows a run with `failed` or `skipped`
above zero as incomplete, not as done. Linked materials (files in a
registered place outside the data folder) and the AI connection settings are
not in the backup. Files are copied with `fs::copy`, which clones on APFS
when the destination is on the same volume.

##### Diagrams

The procedure graph of one note (what `provDocToFlowGraph` draws, in PROV
direction):

```mermaid
flowchart LR
  S1["Activity: step 1"] -->|used| MAT["Entity: material"]
  S1 -->|used| TL["Entity: tool"]
  OUT["Entity: output of step 1"] -->|wasGeneratedBy| S1
  S2["Activity: step 2"] -->|used| OUT
  S2 -->|wasInformedBy| S1
  S3["Activity: step 3"] -.->|"used (orderOnly)"| SYN["Entity: result_synthetic"]
  SYN -->|wasGeneratedBy| S2
  STG["Activity: stage child"] -->|"graphium:partOf"| S1
```

`orderOnly` is the edge a hand-off with no data gets: the generator
synthesizes an Entity so that "step 3 comes after step 2" still draws as a
`used` edge. A stage Activity is folded into its parent in the flow view.

A plan, its steps, and the runs of the operation notes (dotted lines are
the correspondence between the two sides):

```mermaid
flowchart LR
  subgraph PLAN["Plan note: p-plan:Plan"]
    SA["p-plan:Step A"]
    SB["p-plan:Step B"]
    VAR["p-plan:Variable (label = line name)"]
    SA -->|"hasOutputVar"| VAR
    SB -->|"hasInputVar"| VAR
    SB -->|"isPreceededBy"| SA
  end
  subgraph RUN["Operation notes: what was run"]
    ACTA["Activity of note A"]
    ENT["Entity: output of A"]
    ACTB["Activity of note B"]
    ENT -->|wasGeneratedBy| ACTA
    ACTB -->|"Usage (label = line name)"| ENT
  end
  ACTA -.->|correspondsToStep| SA
  ACTB -.->|correspondsToStep| SB
  ENT -.->|correspondsToVariable| VAR
```

Reading it: the hand-off from A to B was as planned when the `Usage` from
`ACTB` reaches an output of `ACTA` and `VAR` connects `SA` to `SB`.

The three graph screens and PROV. They are different views, and only two of
them read the PROV graph:

```mermaid
flowchart TB
  IDX["Note index (GraphiumIndex)"] --> GG["Global graph"]
  NOTE["Note JSON"] --> GEN["generateProvDocument: PROV graph per note"]
  GEN --> PIX["ProcessIndex"]
  PIX --> SG["Step graph (Steps tab)"]
  PIX --> PG["Plan graph (operations)"]
  TBL["Plan table rows, input-from column, line names"] --> PG
  GEN --> EXP["PROV-JSON-LD export and MCP get_note_steps"]
  PG -.->|"same facts, as P-Plan"| EXP
```

The global graph is built from the note index and never reads the PROV
graph. The one input outside the index is each Claim's `wikiMeta.topicIds`,
read from the app's in-memory wiki metadata (saving only `topicIds` does not
update the index), which adds a dashed Claim → Topic reference edge; MCP
`show_knowledge_graph` reads the index only and does not draw these edges. The step graph and the plan graph read each note's PROV graph through
the process index. The plan graph additionally uses the plan's table (rows,
the "input from" column and the line names), and those table facts are
exactly what the plan export turns into P-Plan terms. `trace_lineage` also
leaves PROV aside: it walks the links in the note body. Of the note-to-note
links (`noteLinks`), only derivations — the target's `derivedFromNoteId`
points back — count as upstream / downstream; a note linked with an `@`
mention is a connection with no direction, returned in its own list and
drawn as a dashed reference edge without an arrow in the graphs
(`src/lib/note-link-kind.ts`, DATA_MODEL.md §2 "Derivation vs connection").

##### What the export leaves out

Written only when asked for: AI chats. Not written, split into "candidates
for a later addition" (information a person kept that has no place in the
export yet) and "out of scope" (not provenance of the procedure):

| Information | Status | Why |
|---|---|---|
| Comments on a shared note | candidate | stored with the shared entry (DATA_MODEL §7.1.1), not in the note |
| Names of point-in-time snapshots | candidate | snapshots live in the app-data channel, outside the note JSON (§2.4) |
| Quick memos without a source (inbox) | candidate | not tied to a note, so they are exported only when inserted into the note |
| Body of a Skill / the Knowledge Schema | candidate | those are documents of their own, not records of a note |
| Transcript of a voice note, `memoNoteIds` | candidate | the transcript is a sidecar file of the recording (§6.3) and the link goes the other way |
| Capture metadata of inbox materials | candidate | lives on the media-index entry (`capture`), not on the note |
| Messages of a change proposal | candidate | stored with the proposal entry (§7.1.2) |
| `editedSections` of a Wiki body | candidate | protects text on re-ingest, it does not describe provenance |
| The "confirmed" mark on a Wiki entry | candidate | a state of the entry, separate from the frame `reviewState` that is exported |
| Layout and appearance (full width, A4, alignment, coordinates) | out of scope | presentation, not provenance |
| Settings (label display names, term hints, masked words) | out of scope | an app preference, not a property of the note |
| The state of a procedure in the label store | out of scope | working state of the editor |
| OCR text of images | out of scope | machine-generated tooling output, withdrawn from the graph (DATA_MODEL §2.3) |

##### Reading the export (for people and for AI)

This table says where a thing a person wrote ends up, so that a reader (a
person, or an AI that received the file through `export_prov`) can find it
without knowing Graphium's internals.

| What the person wrote or did | Node type | Attribute or edge |
|---|---|---|
| The note's title | `Entity` `graphium:note/<noteId>` | `label` |
| The text of the whole note | `Entity` `.../text/<hash>` | `prov:value` (and `prov:specializationOf` the note) |
| A step (a `step` block) and its title | `Activity` | `label` |
| Free text written inside a step | the step's `Activity` | `rdfs:comment` (one line per block, check items as `[x]` / `[ ]`) |
| A material, tool or output (table row or highlighted span) | `Entity` | linked by `Usage` / `Generation` relation nodes, name in `label`, conditions in the node's attributes |
| A condition (parameter) | on the `Activity` or `Entity` it belongs to | attributes of that node |
| A caption on an image or other media | the media `Entity` (labelled), or the step's `Activity` | `rdfs:comment` |
| A table's name | `prov:Collection` of the row `Entity`s | `label` (a stage table: `graphium:tableCaption` on the parent `Activity`) |
| Where a table was imported from | `Entity` `.../import/<tableBlockId>` | `label` = file name, `graphium:meta` pairs, `prov:generatedAtTime` (importedAt), and `prov:wasDerivedFrom` the source material Entity when `TableSource.fileId` is set (an external stub `graphium:data/<fileId>` if the index lacks it) |
| The folder a note is in | `prov:Location` | `prov:atLocation` from the note |
| A URL, PDF, Word file or excerpt the note came from | `Entity` stub | `prov:hadPrimarySource` from the note |
| A note, template or shared note it was derived from | `Entity` stub | `prov:wasDerivedFrom` from the note |
| A material cited with `@`, a linked Knowledge entry | `Entity` | `prov:wasInfluencedBy` from the note |
| A link to another note's output ("informed by") | `Usage` / `Derivation` relation and an external `Entity` stub | `activity`, `entity`, `label` = the line's name |
| A note the body points at (`@`, pasted link, table-row link) | `Entity` stub (the real note `Entity` in a plan export) | `dcterms:references` from the note. It carries no derivation direction |
| The plan this paper belongs to | stub (no plan type) | `dcterms:isPartOf` from the note |
| A memo (on a note, block, material, or a quote) | `oa:Annotation` and `Entity` | `oa:hasBody` / `oa:hasTarget` / `oa:motivatedBy` |
| Source data named on a material (a summary made from a linked raw file) | the material `Entity` | `prov:wasDerivedFrom` the linked file's `Entity`, which is declared with `graphium:placeId` and the rest. Taken from the linked parents in `MediaIndexEntry.derivedFromAssets`; other parents (the PDF an image was extracted from, say) are not written, and neither is a parent the media index no longer has. The readable copy in a shared folder leaves source data out (`includeSourceData: false`), so a file the note does not cite is not named to the people who share that folder. |
| The source of a material (authors, year, venue, DOI) | the material `Entity` | `dc:creator`, `dc:date`, `dc:publisher`, `dc:identifier`, `rdfs:seeAlso` |
| An AI chat (only when requested) | `prov:Collection` of message `Entity`s | `prov:value`, `graphium:role` |
| Who edited what, when, by human or AI | named `prov:Bundle` | the note's `graphium:provenanceBundle` |
| A row of a plan's operation table | `p-plan:Step` | `label`, `graphium:condition` for the other cells |
| An "input from" cell | `p-plan:Variable` | `isOutputVarOf` / `isInputVarOf`, `isPreceededBy` between the steps |
| A name given to a line in the plan graph | the `Variable` (planned) and the `Usage` / `Derivation` (actual) | `label` |
| A Knowledge entry's type, theme, review state, rationale source, Asterism type | the Wiki `Entity` | `graphium:topicType` / `theme` / `reviewState` / `rationaleBy` / `asterismType` |

The `export_prov` tool puts a short version of this table in its
description, so an assistant sees it before it calls the tool.

Two kinds of key are not read by RDF tools as written, so the note and plan
export also writes a twin. Parameter keys whose column name contains
whitespace (for example `graphium:温度 (℃)`) are not valid IRIs and are dropped
by JSON-LD processors, so they are also written as `graphium:parameter`
(`{rdfs:label, rdf:value}`). `type` literals (the MatPROV-compatible
`material` / `tool`) are mirrored as `graphium:entityType`, so RDF readers get
them as literals. The existing `graphium:<column>` and `type` keys are
unchanged.

#### URL / PDF → PROV ingestion (the *prov-ingester*)

A complementary pipeline runs in the other direction: external papers /
recipes / lab protocols come *in* as a URL or PDF and are turned into a
draft note with PROV labels already on it. The pipeline is intentionally
small.

| Step | File | What it does |
|---|---|---|
| Fetch | `src/server/services/url-fetcher.ts` | Downloads a URL, extracts plain text (HTML / readable subset) |
| Prompt | `src/server/services/prov-ingester.ts` | Single open-set prompt for any procedural domain (cooking / lab / manufacturing / ML / …) — builds the system + user prompt for the LLM |
| Parse | same module | Validates the LLM JSON and strips invalid spans / roles |
| Translate | `src/features/url-to-prov/prov-note-builder.ts` | Lifts the parsed output into a `GraphiumDocument` with `step` blocks and `provLinks` already attached |
| Fill the step fields | `src/features/url-to-prov/marks-to-tables.ts` | Moves the role-bearing spans of each step into the labeled tables the step fields use, and leaves plain prose |

The prompt asks the LLM to emit *prose with inline-highlighted spans*
(Phase F format, 2026-05): paragraphs whose `content` is a list of spans,
where role-bearing spans (`material` / `tool` / `attribute` / `output`)
name what the step used, its conditions and what it made, and plain
narrative spans carry the connectors.
The builder reads those spans as inline marks first, because their position
decides which entity a value belongs to, and then writes them into the
step's `material` / `tool` / `attribute` / `output` tables — the same
tables a person fills through the step fields. The prose stays, without
marks; a moved `<key>: <value>` span reads `<key> <value>` with the
underscores of the key turned into spaces. Anything a table could not hold
without loss stays an inline mark: an entity that carries a value without a
key, the same key twice, or more parameters than the fields take; a name with
values that the step mentions twice; a name that carries a different value
for the same key in another step, which the graph would split in two if
both were table rows (in each case the whole entity stays, so its values
keep their owner); and a condition without a
key or with a second, different value for the same key. Only notes being
created go through this; marks in existing notes are never rewritten.
The vocabulary is open — there is no fixed list of allowed parameter
names. The prompt only enforces a few lightweight conventions
(`<key>: <value>` attribute spans, `snake_case` keys, "same concept →
same key inside one document").

Three rules keep the emitted labels usable as graph nodes:

- **Step headings name the operation only.** Durations, temperatures and
  speeds live in `attribute` spans, never in the heading, and the parser
  strips a trailing parameter value from a procedure heading even when
  the model writes one (`stripParameterFromStepName`). A source that runs
  the same operation under three conditions therefore yields three steps
  with the *same* heading and different `stepId`s — they are told apart
  by their parameters and their products. Material / tool / output span
  text keeps its distinguishing parameter, because same-named entities
  merge (§ DATA_MODEL 2.3) and stripping it there would collapse parallel
  branches into one.
- **One run is one step.** A source that applies the same operation under
  different conditions yields one step per run — same heading, different
  `stepId`, differently-named product — so the graph fans out into one
  branch per sample and converges again at the shared measurement step.
  That fan-out is how a multi-sample study is recorded in a single note
  (Graphium keeps one PROV graph per note, where MatPROV-style datasets
  use one document per sample). A merged step is detected after parsing —
  two different values for the same attribute key inside one step
  (`findMergedParallelSteps`) — and triggers the same one-shot rewrite
  the language mismatch uses. A series of compositions that goes through
  the same steps under the same conditions is *not* split: it stays one
  chain, with the composition values in one attribute span. When the
  output repeats one heading sequence three or more times over 12+ steps
  (`looksLikeReplicatedChains`), the same one-shot rewrite asks the model
  to fold a same-condition composition series (branches whose operation
  conditions really differ are kept).
- **Every hand-off is named on both sides.** When a step uses what an
  earlier step made (a material span with `derivedFrom`), the earlier
  step carries an output span with exactly the same text. The PROV
  generator unifies a material with an earlier output of the same name
  into one Entity; without the named output it falls back to a nameless
  "result of step X" placeholder, so the product the paper names is not
  in the graph. The prompt asks for the output in the step that makes the
  thing and forbids adding steps only to produce a hand-off. Name
  alignment keeps both sides identical (`unifyHandoffNames`).
- **A descriptor given once for a list of materials is repeated per
  material.** "Ti, Ni, Co, Sn and Sb (99.5%)" becomes a purity span after
  each element, because an attribute span attaches to the nearest entity
  only.
- **Conditions of the operation bind to the step.** An attribute span
  with no owner written attaches to the nearest entity in its paragraph, which is
  right for `purity: 99.999%` next to `Cu` and wrong for `rpm: 300` next
  to a ball mill. The prompt asks for `"attachTo": "activity"` on
  process conditions, which the note builder writes as the
  `entityId@activity` form of the inline-attribute binding
  (`src/features/inline-label/attribute-binding.ts`). Marks made by hand, and
  the inline markers of chat answers, get their owner from the wording
  instead (`src/features/inline-label/value-owner.ts`).
- **Existing labels are offered before new ones are coined.** The client
  collects the label vocabulary already in use — step names, material /
  tool / output names, and attribute *keys* — from the note index
  (`src/features/url-to-prov/label-vocabulary.ts`) and sends it with the
  ingest request; the prompt asks the model to reuse a listed name
  verbatim when the concept matches. The excerpt is capped (most frequent
  first, per-kind limits, a character budget) so the prompt does not grow
  with the size of the library. Matching is on concept, not string
  similarity: a genuinely different thing still gets a new name.
- **Names are aligned again after extraction, before the note is saved.**
  The prompt excerpt cannot hold every name, and a bulk extraction runs
  papers in parallel, so papers of the same batch do not see each other's
  names. Before saving, the client aligns the extracted names with the
  full inventory of names in use (`collectLabelInventory`) in two passes
  (`src/features/url-to-prov/label-alignment.ts`):
  1. *Spelling* (deterministic): names that differ only by NFKC width,
     case, hyphens / spaces or an English plural are folded onto the
     existing spelling (`Calcination` / `calcination`, `ball-milling` /
     `Ball milling`, `BaFe₁₂O₁₉` / `BaFe12O19`).
  2. *Concept* (model): the names still new are sent with the existing
     names of the same kind to `POST /api/prov/align-labels`
     (`src/server/services/label-aligner.ts`); the model may only map a
     new name onto a listed existing name (`calcining` → `Calcination`,
     `barium carbonate` → `BaCO3`), never coin one, and a step name is
     never mapped across scripts (a Japanese heading stays Japanese).
  Alignment runs through one queue (`label-alignment-api.ts`), so each
  paper of a batch is aligned against the names the earlier papers ended
  up with. If the model call fails, the note is saved with the spelling
  pass only. Mapped names replace the span text and step headings;
  attribute spans keep their value and only the key is replaced.
- **Chat answers go through the same alignment.** A chat answer marks
  its steps and entities with `[[label:procedure]]` headings and
  `[[m]] / [[t]] / [[a]] / [[o]]` spans
  (`src/features/ai-assistant/label-markers.ts`), but the chat model
  is not given the name inventory. When the answer is inserted into a
  note, replaces blocks, or becomes a derived note, the client first
  aligns the names inside the markers (`alignAnswerMarkdown`,
  `src/features/url-to-prov/markdown-label-alignment.ts`) through the
  same queue and both passes; fenced code is left alone and only a
  marker whose whole text matches is rewritten. Answers without markers
  skip it, the model is called only when a new name has existing names
  of the same kind to compare with, and the insertion does not wait
  longer than 20 seconds (it then goes in unaligned). The chat prompt
  also asks the model to reuse the names in the user's own past
  procedures when they appear in the context or tool results.

One source becomes **one note**. The prompt asks for a single connected
DAG per document, so a paper that describes several synthesis routes
(conventional sintering next to spark plasma sintering, say) comes out
as one note following the dominant chain, not as one note per route.
This is a deliberate trade: an imported paper is reference material, and
splitting it automatically would multiply notes faster than it adds
value. When a source does deserve one note per route, that structure is
built by hand: a plan note whose table (`note-link` column, see
[DATA_MODEL.md §2.2 "Table annotations"](./DATA_MODEL.md#table-annotations-tablemeta))
links to one execution note per route, the same way a user records their
own runs.

`plan-execution-builder.ts` (next to the note builder) and the
`partOfPlanNoteId` field
([DATA_MODEL.md §2](./DATA_MODEL.md#2-the-note-graphiumdocument)) were
prepared for a multi-procedure prompt that I later shelved. Neither is
wired into the ingestion path today: the builder has no caller and the
field is never written.

Note the naming collision: this "plan note" (an ingestion output linked
to execution notes via `partOfPlanNoteId`) is a different concept from
the "plan note" marked by `kind: "plan"` on the note
(`src/features/note-context/reserved-folders.ts`) — the latter is the
parent of a set of operation notes, made by hand or from a chat answer
(below). They may converge in the future, but today they are independent.

#### Chat answer → experiment plan

An AI chat answer that proposes the next experiment can be turned into
a plan note (`kind: "plan"`; **Make an experiment plan**
under the answer, in note chat and standalone chat):

1. `POST /api/prov/plan-from-answer`
   (`src/server/services/experiment-planner.ts`) asks the model for the
   varied parameters, the runs (one value per parameter each) and the
   common procedure for one run, written like a paper's Experimental
   section. The procedure text then goes through the same prov-ingester
   prompt as a paper, so steps, materials and tools are named by the same
   rules.
2. The client aligns the names with the library (same two passes as
   above) and builds the documents
   (`src/features/url-to-prov/plan-note-builder.ts`): a plan note
   (`kind: "plan"`, filed with its run notes in "Procedures") whose table has a `note-link` first column and one
   column per varied parameter, and one run note per row holding the
   common procedure with that row's values substituted into the matching
   attribute keys.
3. Save order: the plan note first (to get its id), then each run note
   with `derivedFromNoteId` / `derivedFromBlockId` pointing at the plan's
   table, then the plan is re-saved with the table cells as `@` links,
   `tableMeta.noteLinks` and `noteLinks` — the same links the table's own
   "create note" button writes. Notes cited in the answer
   (`[Source: "title"]`) are linked from the plan's background as
   references.
4. Grounding check: `POST /api/prov/plan-check`
   (`src/server/services/plan-checker.ts`) gets the referenced notes
   (as Markdown), the answer, and the plan with its first run note. The
   model lists each concrete element of the plan (varied parameters,
   materials, tools, fixed conditions, steps) and says where it comes
   from: `source` (a referenced note, by exact title), `answer` (proposed
   by the answer, not in the notes), `unsupported` (in neither) or
   `conflict` (a note or the answer gives a different value for the same
   thing). It does not judge whether the plan is good. The client appends
   a "Where this plan comes from" section to the plan note
   (`appendPlanCheckSection`): one sentence on what was compared and
   the conclusion, then groups in the order conflicts, items in neither,
   items newly decided in the answer, and items in the notes (grouped
   per note, each note an `@` link recorded as a knowledge link); empty
   groups are left out. A failure leaves the plan as it is.

Quality is tracked by a benchmark harness at
`tests/benchmark/material-science/`. It loads `(input.txt, gold.json)`
fixture pairs (gold is in MatPROV PROV-DM JSON-LD format), normalizes
both predicted spans and gold `@graph` items into five comparable sets
(Activities / Materials / Tools / Edges / Parameters), and reports
normalized exact-match precision / recall / F1 plus a token-F1
sub-metric. Parameter keys are normalized through a synonym map
(`temperature` ⇔ `temp` ⇔ `T`, `duration` ⇔ `time` ⇔ …) so open-set
output stays comparable to MatPROV-style canonical keys. The first
runner is the さくら AI engine OpenAI-compatible API. Run with
`pnpm test:benchmark`.

#### PDF → translated note (the *pdf-translator*)

A separate, simpler PDF path produces a **faithful full translation** of a
PDF into the UI display language, keeping the original structure — this is
*not* a summary and *not* the PROV/Knowledge re-structuring above. It is a
straight document translation.

| Step | File | What it does |
|---|---|---|
| Extract text | `src/features/wiki/pdf-text-extractor.ts` (`extractPdfPages`) | Client-side pdfjs extraction, returned **per page** (the unit of translation and figure placement) |
| Extract figures | `src/features/asset-browser/pdf-image-extractor.ts` (`extractEmbeddedPdfImages`) | Pulls embedded raster images grouped by page number, skipping decorative fragments (arrows, rules — by on-page display area) and information-free solid-color patches (panel backgrounds — by content); uploaded as media derived from the source PDF |
| Glossary | `POST /api/translate/glossary` | One pass over a text sample extracts key domain terms + target-language translations, so parallel page translations stay consistent |
| Translate | `src/server/services/translate.ts` + `POST /api/translate` | Per-page prompt (glossary injected): reconstruct structure from the flattened text, translate prose into the target language, keep math / code / citations / references verbatim — formulas are written as LaTeX in `$ … $` / `$$ … $$`, never `\[ … \]` — output Markdown |
| Build | `src/features/pdf-translate/translate-service.ts` | Per page: Markdown → BlockNote blocks (`parseMarkdownToBlocksWithMath`, so formulas land in `math` / `inlineMath` instead of collapsing into raw LaTeX text) followed by that page's figure blocks; assembles a `GraphiumDocument` linked to the source PDF |

Pages are translated **in parallel** (bounded concurrency) and reassembled
in page order; each page's extracted figures are inserted right after its
translated text. The note is saved via the normal
`handleCreateNoteFromDocument` path (recorded as an AI derivation). Known
limits: multi-column papers degrade because pdfjs flattens their layout, and
that same flattening means a formula reaches the model as one line of broken
text — it is rebuilt as LaTeX from context, so complex layouts (stacked
fractions, large matrices) can come back approximated; figure placement is
page-granular (end of each page, not at the exact caption); and very long PDFs
are truncated at a character cap.

#### `meetingTranscript` projection

A `meetingTranscript` block with a non-empty `fileId` projects the chain from
a meeting recording to the note's text. The recording is an Entity
`media_<fileId>` (`graphium:mediaType: "audio"`, `graphium:channels:
"left=others,right=self"`); the transcription is an Activity
`transcription_<blockId>` (`prov:type: graphium:Transcription`,
`graphium:engine: "whisper.cpp"`, `prov:startTime` = `startedAt`,
`prov:endTime` = `startedAt + durationMs` when the duration is known) that
`used` the recording; and the block itself is the synthesized
`block_<blockId>` Entity, `wasGeneratedBy` that Activity. Blocks added to
the note with "Write out" carry a `derived_from` link to the block (created
by the system for the transcript, by the AI for the clean copy and the
summary items; blocks expanded before v0.92 link their summary items to the
paragraphs instead), so the existing link projection completes the chain
added text → block → transcription → recording without any meeting-specific
code. The model name and language are not in the block's
props and `transcript.json` is not read, so the generator stays synchronous
and pure; a `ready` block (empty `fileId`) projects nothing.
This Activity is not a step the user wrote, so the Step panel and the note's provenance summary leave it out (the PROV export and the global graph keep it). The same goes for what derives from the block — summary items and paragraphs added from it, and anything derived from those: the Step panel's flow does not draw those derivation edges.

#### `calc` projection

Each `calc` block with a non-empty `source` projects as one Activity
`calc_<blockId>` (`prov:type: graphium:Calculation`, labelled with the block's
`name` or "Calculation", `graphium:expression` = the whole `source`). One block
is one Activity: single lines and function definitions are not nodes of their
own, since a step's provenance becomes unreadable at that grain. The generator
reads the formulas without evaluating them (`src/blocks/calc/provenance.ts`),
so it stays synchronous and pure:

- **Used.** Each table the formulas read by name (`table["…"]`, `col(…)`,
  `cell(…)`) is resolved to its block through the table display names
  (caption, else the automatic "Table N" — callers pass
  `GeneratorInput.getTableCaption`) and to that block's Entity with the usual
  `resolveEntityForBlock`. A table with a step label (output, material, …) is
  split into one Entity per row (`result_<tableId>_<row>` / `entity_…`); then
  the calculation `used` every row Entity, so it joins the step that made the
  table instead of a synthetic `block_<tableId>` on its own. A value borrowed from a calc block above
  (`scope: "note"`, `chain.ts`) is `used` as the Entity that block made. Only
  names used directly count; a name the block defines before using it is not
  borrowed. References through a variable (`t = "Table"; table[t]…`) are not
  read, the same limit as the write-back checks.
- **Generated.** Only values that leave the block become Entities
  `calcvalue_<blockId>_<encodeURIComponent(variable)>` (`graphium:variable`,
  labelled with the line's trailing comment, else the variable;
  `graphium:value` / `graphium:valueCount` from the saved `results` in the
  shortened form the block displays): a value a later calc block borrows, a
  value written back to a table (`targets`), a value a chart series reads
  (`xColumn` / `yColumn` of a series whose `sourceBlockId` is the calc block),
  and the block's results (named values no later line of the block uses).
  Intermediate values stay inside the Activity.
- **Derived.** A written-back table gets an Entity for its state after the
  write-back, `calctable_<tableId>` (labelled "<table> (after the
  calculation)"), that `wasDerivedFrom` each value written into it and is a
  revision of the table the block read (`wasDerivedFrom` with `linkType:
  "revision_of"` to the table's Entity — each row Entity, for a labelled
  table — mirrored as `prov:wasRevisionOf` on the node and exported as a W3C
  `Revision`). Reading and writing the same table therefore does not make a
  loop. A chart that reads the block becomes a `block_<chartId>` Entity
  (labelled with its caption, else "Chart") that `wasDerivedFrom` each value
  it reads; a chart whose series reads a written-back table
  (`calcOutflowOf().chartTableReads`) `wasDerivedFrom` that table's
  `calctable_` Entity. Charts on tables no calc block writes to are not
  projected (that would change the provenance of every note with a chart).

Like the transcription, a calculation is not a step the user wrote: the step
count, the provenance summary and the plan export leave it out, and the step
flow (the Step panel, the global graph's step views, print) draws neither the
Activity, its values nor the `calctable_` versions (`isCalculationNode`). They are in the note's PROV-JSON-LD export (the note
menu, bulk export and the MCP `export_prov` tool), where `export-jsonld.ts`
keeps `prov:type` on the Activity so a reader can tell a calculation or a
transcription from a step the user wrote. The printed provenance
picture used when a note has no step flow is drawn from `withoutCalculations`,
so a note with only calc blocks does not gain a provenance page. The values
that become Entities are also written to the note index as
`NoteIndexEntry.calcValues` (DATA_MODEL.md §5, v42): `calcOutflowOf` in
`src/blocks/calc/provenance.ts` decides which values leave a block, and both
the generator and `calcIndexValuesOf` call it, so the index and the export
name the same Entities. `find_notes_using` / `list_entities` (MCP and the
chat's tools) read them as the kind `calculated`: the variable name is the
group's text and the trailing comments are aliases that also match, so
"which notes computed ZT" finds them, and the returned `entityIds` point into
`export_prov`. The calc block itself shows the same flow under its
table view (`calc-lineage-row.tsx`): `calcLineageOf` (same file) groups what
the block reads — tables by name, values borrowed from calc blocks above — and
what it passes on — write-back tables, charts, calc blocks below that borrow
from it — by the other block, and each item jumps to that block. It is
recomputed when the block's own `source` / `targets`, the note's calc sources
or the table names change, not on every edit, so a chart series edited alone
shows up on the next of those changes. This replaced the "From above" names
in the block header. Unlike the
transcription, what derives from a calculated value — the write-back table,
the chart — is a block the user placed, so links the user draws to it stay in
the flow.

### 3.3 Knowledge layer

The Knowledge layer is a set of editable JSON documents that an LLM keeps
in sync with your notes. Each Knowledge document is a real
`GraphiumDocument` with `source: "ai"` set, so it opens in the same
editor. On disk the documents are still grouped under `data/wiki/` and the
TypeScript types use the historical `Wiki*` prefix (`WikiKind`,
`WikiMeta`) — UI labels and prose use "Knowledge / Claims / Insights /
Ideas" instead.

The pipeline (running on the Node server, plus one client-side step) has
five stages. A sixth stage, the **Cross-updater**, proposed section-level
append/revise updates to existing Claim pages after another note was
ingested; it was removed 2026-09-17 because it silently dropped
proposals below confidence 0.7 and carried unexplained caps (30
candidates, 200-char previews). Page-to-page knowledge updates now go
through Topic rebuilding (the Topic assignment stage below) instead. There is
still no LLM cross-update: the only thing written between pages is the
string-match link from a Topic body to another Topic's title (see
"Cross-references between pages" below), which involves no model call.

| Stage | File | What it does |
|---|---|---|
| **Ingester** | `src/server/services/wiki-ingester.ts` | Reads new / changed notes, decides which Wiki pages to touch (Claims). No longer proposes Topic names — Claims are not Topic material (see Topic router below; changed 2026-09-17). The merge-vs-create index it reads lists **Claims only**, each under a short number (`c12`) that the server maps back to the page id (`src/server/services/ingest-existing-index.ts`); when instructions + index + source would exceed `INGEST_INPUT_BUDGET_TOKENS` (an estimate, ~72k), the Claims sharing the most wording with the source are listed first and the rest are left out, and the count left out is returned as `omittedExistingClaims` and shown in the ingest toast (changed 2026-10-21) |
| **Topic router** | `src/server/services/wiki-topic-writer.ts` (prompt) / `src/features/wiki/topic-stage.ts` (`runSourceTopicStage`) | Reads the text of the ingested *source* (not the Claims derived from it) plus an index of existing Topics (title + one-line definition) and decides which existing Topic(s) to update and which new Topic(s) to create. No embedding similarity, no count cap — the LLM alone judges "same concept or new" from the index, the same "index + judgment" approach used for merge-vs-create decisions on other Wiki pages. One narrow mechanical check follows the router's answer (`rerouteSameTitleCreates`, `src/lib/topic-title-key.ts`): a name the router wants to create is turned into an update of the existing Topic when the two titles are identical once spacing, casing, hyphens, the particle の and a trailing parenthetical gloss are ignored (never onto an answer page, and not when several existing Topics with different glosses make it ambiguous; duplicates within the same `create` list collapse to one); the count is returned as `reroutedToExisting` and nothing is dropped. The index is sent whole while it fits the model's input; when the model's per-call context size is known (llama.cpp `/props`, LM Studio — `src/server/services/model-capacity.ts`) or learned from a context-overflow error, `selectTopicsForRouter` (`src/server/services/topic-router-index.ts`) lists the Topics sharing the most wording with the source first and leaves the rest out, the count is returned as `omittedTopics` and shown in the ingest toast, and the revision concurrency is capped by the number of requests the *revision* model's server handles at once (`parallel`, llama.cpp slot count, asked once per run via `POST /api/wiki/model-capacity` — the router and reviser may use different models). A source longer than one window (see "Reading long sources in windows" below) is routed once per window, not once for the whole text. Since 2026-10-20 the same call also assigns each new Topic a **type** (`wikiMeta.topicType`: concept / material / method / agent / place — the LLM-Wiki entity-vs-concept distinction as a tag, not a separate kind) and types any untyped existing Topic it updates (`types` in the output); the index it reads shows each Topic's type or `[type: unset]`. New titles are named after the thing itself (a thing × attribute title is discouraged): `TOPIC_GRANULARITY_RULES`. |
| **Claim–Topic linker** | `src/server/services/wiki-claim-topic-linker.ts` (prompt, answer check) / `src/features/wiki/claim-topic-link.ts` (`linkClaimsToTopicsForSource`) | Runs after the Topic stage, inside the same serialized queue, once per source (`POST /api/wiki/link-claims-to-topics`, light tier, one call). Reads that source's Claims without `topicIds` and the Topics that list the source in `derivedFromNotes`, and picks 0–3 Topics per Claim from that closed set. Ids are replaced by short numbers in the prompt; the answer is checked by machine (in the set, same source, at most 3) and failures are discarded and counted. Writes `wikiMeta.topicIds` only and never overwrites existing links. Stop aborts the call, and a failure never fails the ingest. Claims made earlier are linked by the resumable bulk action **Link Claims to Topics** in the Upkeep view (Fill in what is missing, `runClaimTopicLinkBackfill`). See [DATA_MODEL.md §3.1b](DATA_MODEL.md). |
| **Topic backfill** | `src/features/wiki/source-topic-backfill.ts` (`planSourceTopicBackfill` / `runSourceTopicBackfill`) | Finds sources that have active Claims but no Topic (the Topic-stage queue lives in memory, so closing the app after a large ingest can drop it) and runs the Topic stage on them alone, without making Claims again: from **Build Topics from Sources** in the Upkeep view (Fill in what is missing), and from the bulk Knowledge-ize action for sources it would otherwise skip as unchanged. Targets are picked from the data each time; only sources whose Topic stage made nothing are recorded. See [DATA_MODEL.md §3.1b](DATA_MODEL.md). |
| **Topic typer** | `src/server/services/wiki-topic-writer.ts` (prompt) / `src/features/wiki/wiki-service.ts` (`assignTopicTypes`) | `POST /api/wiki/type-topics`. Powers "Assign topic types" (Upkeep view → Fill in what is missing): untyped Topics are sent 50 at a time as title + one-line definition only (no bodies) and come back as id → type; the client writes `topicType` and saves without touching the body. Human-started, with the call count shown first. The type is editable on the page banner and drives the Type column / filter of the Knowledge list and the "Topics: …" toggles in the global graph's display menu |
| **Atomizer** | `src/server/services/wiki-atomizer.ts` | Strips context, produces *Insight* pages with citations back to source notes. Input is Claims only — Topics never feed the hourglass. Discovery candidates that embedding-match an existing Insight (> 0.9 similarity) are only a *shortlist* — embedding is blind to negation/direction, so a second LLM judge (`judgeAtomDuplicates` / `resolveAtomDuplicates`, `POST /api/wiki/judge-atom-duplicates`) decides same / contradiction / different per pair before anything is reinforced. A second, name-first path needs no new candidate: existing Insights are sent with refs (`[a1]`…), and a bundle Claim that is one more instance of an existing Insight's rule is returned as `reinforcements: [{ atomRef, sourceConceptIds }]` instead of a new Insight (`parseAtomizerReinforcements`); a separate skeptical judge (`buildReinforceJudgeSystemPrompt`, `POST /api/wiki/judge-atom-reinforcements`) confirms each before the Claims are added. Contradictions keep both Insights and write each other's id into `wikiMeta.conflictsWith`, which the Linter surfaces as a `contradiction` issue |
| **Linter** | `src/server/services/wiki-linter.ts` | Detects orphan Insights, broken citations, redundant Claims, Topics (including Topics whose titles are the same under the topic-title key above, the same rule the router's reroute uses; the page with more sources is kept), and Insights (the same relation about the same Shape; merged only by an explicit click via `mergeAtomsExplicit`, never automatically), Topics with zero member Claims, and (LLM pass only) stale/superseded pages. No day-count or overlap-percentage threshold — stale requires naming a specific superseding page, redundant requires the same specific claim. The LLM pass also asks for `questions` — open research questions the corpus doesn't yet answer, separate from `issues` and never counted in `summary` — each with `why`, `affectedWikiIds` (filtered against real ids to guard against hallucination), and `needs: "internal" \| "external"`. `buildLinterWindowMessages` cuts the LLM's input by structure, not by a numeric cutoff: it drops `kind: "summary"` pages entirely (a discontinued kind kept only for display) and sends Claims as title-only (a Claim's title already is the proposition, so its `bodyPreview` would be a duplicate) while Topics/Answers/Insights keep their preview. On failure (`POST /api/wiki/lint`'s try/catch), the route falls back to the Quick-only report and adds `lintError` (raw upstream error text) so the UI can say AI analysis failed instead of silently showing "no issues" |. On a Full check only, `lintWikis` (`wiki-service.ts`) formats the last 7 days of `wikiLog` via `formatRecentForLLM` and sends it as `recentLog`; the `/lint` route passes it through to `buildLinterWindowMessages(wikis, recentLog, …)`, which appends it as a trailing "## Recent activity" section (cut by time, not by count) used only to prioritize which `questions` to surface. Pages are referred to by a short ordinal (`#1`…`#N`, assigned by `numberWikis` in send order) instead of their UUID, and timestamps are sent as dates only — on a real-sized vault (892 pages) that cut the input from ~124k to ~46k tokens, which is what keeps `questions` from being dropped near the context limit. `parseLinterOutput` resolves whatever the model wrote back (`#N`, a bare number, a real id, or a page title) to the real id via the `numberToId` / title maps the route builds, and drops anything it cannot resolve (a `redundant` issue whose `keepId`/`absorbId` cannot be resolved is dropped whole). The system prompt states the output language (`ja`/`en`) explicitly for every user-facing field; page titles are quoted verbatim. Because a grown vault no longer fits one call (~5,000 pages reached ~360k input tokens, which failed on every 128K-context model), `buildLinterWindowMessages` splits the pages into windows of up to `LINT_INPUT_BUDGET_TOKENS` (72,000 by `estimateTokens`, the same budget as ingest, system prompt included; the route takes the smaller of this and the budget derived from the model's context size via `capInputBudget` in `model-capacity.ts`, floored at 12,000 so windows do not become tiny; the context size is asked of llama.cpp `/props` and LM Studio only, never of known cloud hosts, `KNOWN_CLOUD_HOSTS`) and the route calls the model once per window, in order. Every page is sent exactly once; a Topic and its member Claims go into the same window (a large Topic is split with the Topic first), other pages follow grouped by kind, and the `#N` ordinals stay global so one `numberToId` resolves every window's answer. Each window's header says which part of how many it is and that pages outside it exist. The recent-activity log goes into every window when it is at most a quarter of the budget, otherwise into the first only. Issues are merged across windows (`mergeWindowIssues`: same type with overlapping pages → first one kept) and questions de-duplicated by text. A failed window does not discard the others: the report carries `lintParts: { total, failed }`, and `lintErrorKind: "context"` when the failure was the model's context limit (`isContextOverflowError`), so the UI can explain it and suggest a larger chat model. With one window the message is byte-for-byte the old single call. All windows run inside the one request, so a caller that wants to show progress sends a `progressId` and polls `GET /api/wiki/lint/progress/:id` (`src/server/services/lint-progress.ts`: in memory, `{ done, total }` windows, forgotten after 10 minutes) while the request runs; `lintWikis` does this every 2 s when given an `onProgress` callback, and Tidy up for me shows it as "Checking your Knowledge (n / m)" with the time elapsed (2026-11-05 — on a 2,316-page vault the check is 4 windows of 35–67 s, which used to be a bare spinner). After the windows are merged, if any `gap` issue ("several pages mention this but no page exists") remains and the vault has Topics, the Full check makes one more call that shows the model only the titles of every Topic page and asks whether an existing Topic already has each gap's subject as its main subject; gaps judged covered are removed from the result and recorded in `coveredGaps` (title, covering Topic id and title). A Topic that covers only one aspect of the gap, or a gap narrower than the Topic, is not covered. Answers that cannot be resolved (unknown Topic number, out-of-range gap number) are discarded, so the gap stays. The call is skipped when there are no gaps or no Topics, or when the title list would exceed the same input budget (`lintBudgetForContext`: up to 72,000, reduced to fit the model's context size when known, never below `LINT_MIN_INPUT_BUDGET_TOKENS` = 12,000); if it fails, the gaps are kept and no `lintError` is set |
| **Topic reviser** | `src/server/services/wiki-topic-writer.ts` | Rewrites a Topic page's body from its **current body** (empty for a brand-new Topic) plus **one new source's text** — an incremental (Karpathy-style) revision, not a from-scratch synthesis of member Claims. For a source that spans multiple windows, this is one revision call per window that touches the Topic, each folding into the body the previous window left — not one call for the whole source. Cites the source by id (`[[source:<id>]]`, resolved to the source's current title before rendering), and the caller always appends a References section listing every source touched so far (the same list as `derivedFromNotes`). Sources the current body still cites come first; a source no sentence cites any more stays listed — it was read, and the provenance record keeps it — but moves to the end with a "read, but not cited in the current text" note. A new source must not remove what a different source says: after each revision `reviseTopicFromSource` (`src/features/wiki/wiki-service.ts`) compares the citations before and after, and when every sentence citing a source it did not re-read is gone, it asks for the revision once more with those sentences passed as `keepSentences` (kept with their citations; a differing statement goes in as a separate sentence and under Disagreements & open questions). If the retry still drops them it keeps whichever attempt dropped fewer sources. The legacy **Topic writer / Topic Namer** (`POST /api/wiki/compose-topic`, `/name-topics`), which built Topic bodies from member Claims, were removed 2026-09-17 together with the Claim→Topic assignment path (`matchTopicsByTitle`, `resolveTopicsForClaim`, `linkClaimAndTopic`, `buildTopicDocument`, `rebuildTopicDocument`) — Topics are now only ever created or revised by the Topic router/reviser above, reading source text directly |
| **Topic Consolidator** | `src/server/services/wiki-topic-writer.ts` (prompt) / `src/features/wiki/topic-stage.ts` (`consolidateExistingTopics`) | `POST /api/wiki/consolidate-topics`. Given only the titles of every existing Topic page (no bodies), the model proposes a suggested-title → canonical-title mapping; `planExistingTopicMerges` groups Topics by canonical title and picks a merge target, then `applyTopicMerges` executes the merge (see Topic Merger below). Runs once at the start of Upkeep → "Tidy up for me" (it used to back a standalone "Organize topics" action in Settings, now retired) (one call with the title list; each pair it judges the same becomes a Redundant merge recommendation via `topicConsolidationIssues` in `src/features/wiki/auto-tidy.ts`, and is merged by the same `planAutoTidy` step as the Linter's recommendations). The Linter's redundant-Topic one-click Merge button is a separate path. Its granularity guidance is a separate constant, `TOPIC_CONSOLIDATION_GRANULARITY_RULES`, which stays at the conventional material × property level. It is deliberately not the same rule as the router's: in the measurement, the router's rule made the consolidator point 41 of 401 titles at 11 merge targets that do not exist as pages, and the merge keeps the first page of such a group without retitling it (see the manual's evaluations/topic-granularity). |
| **Topic Merger** | `src/server/services/wiki-topic-writer.ts` (prompt) / `src/features/wiki/wiki-service.ts` (`mergeTopicBodies`) | `POST /api/wiki/merge-topics`. Merges two or more **new-format** Topic bodies into one in a single call, keeping every existing `[[source:<id>]]` citation verbatim and not inventing content beyond what the input bodies already say. The same point in other words or another unit becomes one sentence with both citations; values for different conditions or samples stay apart. Used by `applyTopicMerges` only when the merge target and every absorbed Topic are new-format; if any side is still old-format (Claim-derived), `applyTopicMerges` instead collects the full set of source ids (via member Claims for old-format sides) and rebuilds through `rebuildTopicFromSources`, migrating the result to new-format |
| **Group by thing** (mechanical, no AI to find groups) | `src/features/wiki/thing-groups.ts` (`planThingGroups`, `composeThingBody`) / `src/features/wiki/ThingGroupsSection.tsx` / `src/note-app.tsx` (`mergeThingGroups`) | A pure function over the titles of new-format Topics (no Claim members, at least one source; archived excluded). A title in the Japanese form `X の Y` (NFKC; X is everything before the first `の`, at least 3 code points) joins the group keyed by `topicTitleParts(X).base` from `src/lib/topic-title-key.ts` (spacing, case, hyphens and a trailing parenthetical ignored). A group needs two or more `X の Y` pages, or one plus a page that is itself not in the `X の Y` form and has the same key. The kept page is that X page (most sources, ties by input order), or, when none exists, the `X の Y` page with the most sources, which is retitled to the most common spelling of X (`retitle: true`). English titles (`X of Y`) are out of scope. Groups are sorted by absorbed count, then by title. Nothing runs on its own: the Upkeep tab lists them in a folded section (not counted in the sidebar Upkeep badge or in Tidy up for me), and pressing **Group** confirms, then runs one maintenance run (`group_by_thing`) in which each group is one operation through the same `mergeTopicsFromSelection` → `applyTopicMerges` path, but **no AI is called**: the bodies are concatenated mechanically (`composeThingBody`, injected as `composeBodyByTargetId`; no chunking). The kept page's body comes first as it is (or, when retitled, as a `## Y` section), then each absorbed page becomes a `## Y` section (Y cut from the original `X の Y` title, ordered by title, a repeated Y gets `（2）`), with the headings inside each body lowered one level (code fences untouched) and `[[source:…]]` marks unchanged. The retitle goes through `retitleByTargetId`, which also clears `topicType`. A failing group does not stop the rest, and each merge is undoable from the Upkeep history |

#### User skills in the instructions

The instructions each AI step sends have three layers: (1) the **output
contract** (JSON shape, label kinds, citation syntax, safety), (2) the
**default rules**, and (3) **field examples and terminology**. A user's skill
can add to layers 2 and 3. Layer 1 stays in code and always wins.

- A skill is **appended to the end** of the instructions
  (`buildAppliedSkillSection`, `src/features/skill/skill-purpose.ts`). It never
  replaces the built-in text. The appended section says the output format
  does not change, that a skill never licenses content absent from the source,
  and that a skill written for another field is to be ignored for a source
  outside it (an instruction to the model, not a guarantee).
- With no matching skill the section is an empty string, so the instructions
  are byte for byte the same as before. A test pins this.
- Which skills reach which step is set by `skillMeta.purposes`
  (`pickSkillsFor`, `src/features/skill/skill-service.ts`):

| Purpose | Steps that receive the skills |
|---|---|
| `chat` | AI chat |
| `knowledge` | Topic revision and merging, source summaries, Answer rewrites, Claim extraction (from notes, PDF / Word / URL and AI conversations) |
| `procedure` | Procedure notes from URL / PDF / Word, and the procedure part of a plan made from a chat answer |
| `summary` | Recording summaries and their regeneration |
| `handwriting` | Reading paper annotations and transcribing handwritten pages |

- **Judging steps get no skills**: duplicate judgment, source checking, Upkeep
  checks, Topic routing, translation, and transcript cleanup. Their defaults
  were set by measurement, and a style skill would move those results.
- A skill without `purposes` (saved before the field existed) keeps its old
  reach. Steps opened after the field was added call `pickSkillsFor` with
  `explicitOnly`, which skips such skills, so a built-in voice skill does not
  start to affect them silently.
- The MCP server reads skills through the same function
  (`src/mcp/skill-loader.ts`) for procedure extraction and Topic writing.
- The titles of the skills used are kept on a procedure or plan note as
  `generatedBy.skills`.

**Claims/Insights are an optional extension on top of this pipeline** (2026-09-17
decision): Topics are the always-on default, built directly from source text as
described above; Claim extraction (the Ingester) and, transitively, Insight
discovery (the Atomizer) sit behind the `features.claims` setting flag
(`src/features/settings/store.ts`, exposed as `isClaimsEnabled()`). When it's
off, the five client ingest entry points in `note-app.tsx` (note queue, media
url/pdf/docx, chat) call the same
`ingestNote` / `ingestFromUrl` / `ingestFromPdf` / `ingestFromDocx` /
`ingestFromChat` functions in `src/features/wiki/wiki-service.ts` with a new
`extractClaims: boolean` parameter set to `false`: these functions still do
their local extraction (note text / URL fetch / PDF or Word text) and return
it as `sourceText`, but skip the `POST /api/wiki/ingest` call entirely, so no
Claim page is created and the Topic router/reviser above run unchanged
from that `sourceText`. `features.claims` off also forces
`features.insights` off (Insights are built from Claims), gating the
Atomizer's ingest-time budget and the maintenance "Discover Insights
(Upkeep view) action. Existing Claim/Insight pages are never deleted by this
setting, but they are hidden wherever pages are listed: the sidebar, the
global, note and material graphs, the `@` menus, the cite slash items, Cmd-K
results, and Upkeep (checks, source-check targets, regeneration). The single
source for this is `hiddenKnowledgeKinds()` in `src/features/settings/store.ts`.
Opening a page directly (a link or a chat citation), chat retrieval, the MCP
read tools, usage lists of a material, and exports still see them. Since
2026-12-17 both flags are off by default for existing users too: settings saved
without the `claimsOptInV1` marker are read as off once, because earlier versions
stored the old default `true` and it cannot be told apart from a user's choice.
People who had pages hidden this way see one notice with a link to Settings.

**Notes and materials are ingested one source at a time, in two lanes.**
The note queue (`processIngestQueue` in `note-app.tsx`) runs Claim extraction
and saving one note after another, and hands each note's Topic stage to the
serialized Topic queue (`topicStageQueueRef`, via
`runSourceTopicStageForNoteApp`) as soon as that note's Claims are saved —
not after the whole batch — so one source's Topic stage overlaps with the
next source's Claim extraction (up to one Ingester call plus
`TOPIC_REVISE_CONCURRENCY` revisions in flight at once). The Topic-stage
runs themselves stay serialized, so a Topic created for one source is in the
index the next source is routed against. The Insights (Atomize) and Lint
stages wait for every Topic-stage run of the batch to finish; a Stop also
waits for the in-flight run to reach its next window boundary before the
toast's pipeline row is folded. The per-source results are summed into the
one "Topics" line of the toast (`mergeSourceTopicStageResults`).
`ingestMediaEntry` runs Claim extraction and saving on its own promise chain
(`mediaIngestQueueRef`) and hands the Topic stage to the same Topic queue, the
shape the note queue now shares. When `features.sourceSummaries` is on
(opt-in, off by default), the material path also writes one **source
summary page** per document (`POST /api/wiki/summarize-source`, prompt in
`wiki-topic-writer.ts`, client `summarizeSource` in `wiki-service.ts`): a
single call on the `capForSingleCall`-capped text, run after the Claims are
saved and before the Topic stage, producing a `summary`-kind page built with
`buildSourceBackedWikiDocument` — same sentence discipline and
`[[source:<id>]]` citations as a Topic, so it goes through the same source
check — and rewritten in place on re-ingest (`findSourceSummaryId`). This is
the LLM-Wiki "summary page"; it is never written for notes or Word files (both are the
user's or a colleague's own primary source, read much like a note). Each
job builds the existing-Wiki index when it starts (`currentExistingWikiRefs`:
the latest note index plus pages created earlier in the session that the index
has not caught up with yet — the note queue uses the same helper), so a batch
does not re-create a Claim an earlier source in the same batch already made.
The Ingester's `suggestedAction: "merge"` is applied through `rewriteAndMerge`
as in the note queue, restricted to a target page of the same kind. The bulk
entry points (gallery bulk ingest, the intake's "ingest all") drop materials
already ingested and unchanged since, with the same provenance check as the
note list (`isUnchangedSinceLastIngest` in `src/features/wiki/ingest-skip.ts`,
comparing the material's `uploadedAt`); a single material's own button still
re-ingests it, queued behind any batch already running. Each toast row shows
the step the job is on.

Trigger flow (client-pushed, not server-polled). The diagram below assumes
`features.claims` is on; when it's off, the client skips the
`POST /api/wiki/ingest` call and the Ingester/Atomizer/Linter steps, but
still performs local text extraction and proceeds straight to
`route-topics` / `revise-topic` with that text:

```mermaid
sequenceDiagram
    participant E as Editor (note-app.tsx)
    participant W as wiki-service.ts (client)
    participant S as Server (Hono)
    participant I as Ingester
    participant A as Atomizer
    participant L as Linter
    participant TR as Topic router / reviser
    participant FS as Wiki files (JSON)

    E->>W: Add to Knowledge (note queued)
    W->>S: POST /api/wiki/ingest
    S->>I: run
    I->>FS: read existing wiki pages
    I->>A: hand off changed sections
    A->>FS: write Insight / Claim pages
    A->>L: schedule lint
    L->>FS: flag issues (no auto-fix)
    S-->>W: ingest result (Claims — source text already in hand)
    opt source spans more than one window
        W->>S: POST /api/wiki/survey-source (first window only)
        S->>TR: run
        TR-->>S: short orientation survey
        S-->>W: survey text
    end
    loop each window of the source (a single iteration when the source fits in one window)
        W->>S: POST /api/wiki/route-topics (window text [+ survey] + existing Topic index)
        S->>TR: run
        TR-->>S: { update: [topicId...], create: [name...] }
        S-->>W: routing result
        loop each Topic to update/create for this window, up to 4 revisions in flight at once
            W->>S: POST /api/wiki/revise-topic (current body + window text [+ survey])
            S->>TR: run
            TR-->>S: next body (markdown, [[source:<id>]] citations)
            alt Topic is new (route said create)
                W->>FS: write the new Topic page immediately (so later windows can update it)
            else Topic already exists
                S-->>W: revised body (kept in memory, not saved yet)
            end
        end
    end
    W->>FS: write each Topic whose in-memory body still differs from what was last saved for it, once, after all windows (migrates a Claim-derived Topic to source format on first touch)
    W-->>E: status (toast: created/updated + unchecked-statement count)
```

Notes:

- **Extract mode on self-hosted servers.** The stage runs with
  `writeMode: "auto"`: when `POST /api/wiki/model-capacity` reports the
  writing model as `selfHosted` (loopback, private network, or a llama.cpp
  server that reports its slots), a first read of a source skips
  `revise-topic`, because such servers write slowly and this mode asks for
  much less text. Other models keep the diagram above, and so does a run
  with user-selected Skills, which the extract calls do not receive.
  `experimental.topicExtractOnce` (no UI) forces the mode on (`true`) or off
  (`false`) for every model. Each window is sent once to `POST /api/wiki/extract-window`
  (`wiki-window-extractor.ts`): the server numbers the window's sentences
  (`src/lib/source-sentences.ts`), the model returns lines of
  `topic numbers | sentence numbers | fact`, and the citation passage is
  assembled from the numbered source sentences by code, never from model
  text. A line whose text could break the page structure or forge a citation
  is rejected, not rewritten. Lines are appended to their Topics; then
  `POST /api/wiki/organize-topic` (`wiki-topic-organizer.ts`,
  `features/wiki/topic-organize.ts`) asks the model only for numbers and
  headings, and code rebuilds the body from the unchanged lines. Organizing
  may move or drop **only lines added in this run**; existing lines,
  headings and sections stay byte-for-byte, and an invariant check restores
  the unorganized body when a response would break that. On a long new page
  (over 60 sentences) near-identical sentences are first collected across the
  whole page by character overlap and shown to the model together, which
  decides whether they are duplicates; sentences the model leaves without a
  heading (or whose reply cannot be read) are asked again in smaller batches
  before they fall into "Other". A re-read of a
  source that Topics already cite keeps the path above, and an answer page
  routed for a window is rewritten with `revise-topic` as before.
  A gateway on the local network counts as self-hosted even if it forwards
  to a cloud model. When most of the model's reply for a window is not in the
  expected form (or it holds no line) even after the server's retry, that window alone falls back to `revise-topic`, one
  call per routed Topic with an empty current body; only the lines that cite
  the source are appended. After two such windows in a row, the rest of the
  source goes straight to that fallback. Known limit: in some measured runs
  a citation was attached to a neighbouring sentence.
- **Thinking off while extracting.** For models confirmed by measurement
  (`topicExtractEffort` in `short-thinking.ts`, currently gemma-4-31B and gemma-4-12B) on a
  self-hosted server, survey, route, extract and organize calls send
  `reasoning_effort: "none"` (survey and route also on a re-read). A server that rejects the parameter is asked
  again without it. For any other model on a self-hosted server, a call whose
  reply was cut off by the output limit is asked once more with thinking off
  (`askTopicWithCutOffRetry`), because a model that spends the whole limit on
  thinking is cut off again if asked the same way. Extract and organize never
  accept a cut-off reply, on any model, even when its lines can be read; a
  window that is still cut off falls back as above. A window reply
  whose lines cannot be read is asked for once more with a reminder of the line
  format (`FORMAT_RETRY_NOTE`). With thinking off, an
  organize reply (numbers and headings only) is capped at 4,096 tokens, because
  a small model can repeat numbers until the server's own limit; a reply that
  hits the cap with no text at all is asked again without it. Sentences no line used are
  asked for once more when the window has taken up to 9 minutes on a
  self-hosted server (2 minutes elsewhere). `revise-topic` and the calls to
  cloud models keep their own thinking settings.
- **Trigger:** a note is ingested only when the user asks —
  **Add to Knowledge** on one note, the note list's multi-select or the
  intake's completion screen for many, or turning memos into Knowledge.
  Each note is queued (`enqueueIngest`) and `processIngestQueue` calls
  `wiki-service.ingestNote()`, which posts to the server when Claims are
  on and the note has any text (see the next item); with Claims off, the
  queue goes straight to the Topic stage, as above. Saving a note does
  not trigger ingest, and there is no server-side file watcher.
- **No worthiness gate.** Nothing judges up front whether a note is worth
  ingesting: there is no content heuristic, no threshold beyond having any
  text at all, and an empty note is queued and handed to `ingestNote` like
  any other. What `note-app.tsx` does leave out:
  AI-derived pages (`source: "ai"`), which the single-note entry points
  (**Add to Knowledge**) skip and bulk ingest (`ingestNoteIds`, behind
  the note list's multi-select and the intake's completion screen) drops
  with a toast; and, in bulk ingest only, a note that has not changed
  since it was last ingested, also counted in a toast —
  `lastIngestedAtForSource` in `src/features/wiki/ingest-skip.ts` takes
  the latest `endedAt` among the edit activities whose `used` lists the
  note (over its Knowledge pages that are not archived or trashed), and
  `shouldSkipUnchangedSource` skips the note when its `modifiedAt` is not
  newer. A single-note Add to Knowledge always re-reads, and a memo turned
  into Knowledge is skipped only when its text is empty. A note's emptiness
  is only noticed once `ingestNote` has it, and it ends the same way with
  Claims on or off: `ingestNote` returns no Claims for a note whose text
  (`extractPlainTextFromDoc`) is empty or only whitespace, without posting
  it to `POST /api/wiki/ingest` (the server's 400 for an empty
  `noteContent` stays as a guard), and `processIngestQueue` ends a note
  that yields no Claims and no text as "No body text found"
  (`ingest.noReadableText`; text that was read but yielded no Claims and
  no Topics ends as "Found nothing to keep in the text",
  `ingest.insufficientContent`). "Empty" is decided by `isBlankText`
  (`src/lib/blank-text.ts`), shared by every entry point (note, URL, PDF,
  Word, chat) and the server route: text made only of whitespace and/or
  invisible formatting characters (zero-width space and similar) counts
  as empty, since `String.prototype.trim()` alone does not strip those.
- **What the pipeline reads from a note (changed 2026-09-25).** Ingest
  (`ingestNote`'s `noteContent`), the Topic stage (`sourcesForTopicStage` in
  `note-app.tsx`), regenerating a page from its sources, and source check's
  re-read of a note (`resolveSourceText`) all take the note's text from
  `extractPlainTextFromDoc` in `wiki-service.ts`. Source check joins the
  per-block list from `extractPlainTextBlocks` instead — the same text,
  split by block, so a quote can be traced to the block it came from. The
  whole block tree is read: a step's contents (the step block's own content
  is only its title), nested list items, and a toggle heading's children,
  each child indented two spaces deeper than its parent so the model can
  see where a step ends and what is nested. `columnList` / `column` are
  layout wrappers, read through without indentation. A table becomes one
  line per row with cells separated by ` | ` (`tableContentToText` in
  `features/markdown-export/inline-text.ts`, which reads both BlockNote
  0.47's `{ type: "tableCell", content }` cells and the older bare inline
  arrays); where a single line is expected — body previews, a Topic's
  one-line definition — the rows are joined with ` / ` instead, so a table
  never splits a list entry in a prompt. Before this, only top-level
  blocks were read, a block with text of its own lost its children, and
  0.47-style table cells read as empty: on a real 137-note vault about a
  third of the characters (step contents, nested items, every table) never
  reached the model. A note without
  nesting, steps or tables reads exactly as before. Reading everything
  costs more where there is more to read — a note that now runs past one
  4,000-character window is read in more windows (see below), and Claim
  extraction still sends the whole note in one call. The source-check
  fingerprint (`claimHashBody`) keeps its own frozen v1 extraction and is
  not derived from this text, so pages checked earlier don't all turn
  stale (see [DATA_MODEL.md](DATA_MODEL.md)).
- **Topics read sources, not Claims (changed 2026-09-17).** A Topic page is
  no longer synthesized from its member Claims. Instead, each ingested
  *source* (a note, or an imported pdf/document/url/chat) is itself routed:
  the Topic router is shown the source's text plus an index of existing
  Topics (title + one-line definition) and returns which existing Topic(s)
  to update and which new Topic(s) to create — no embedding similarity, no
  title-normalization matching, no count cap. For each Topic touched, the
  Topic reviser then rewrites the page from its current body (empty for a
  new Topic) plus that one source's text — a full rewrite each time,
  not an append, in the style of an incrementally-revised wiki. Citations
  are `[[source:<id>]]` (the source id, not a Claim id), stored verbatim in
  `wikiMeta.topicMarkdown` (see [DATA_MODEL.md §3.1b](DATA_MODEL.md)) so the
  next revision and source-check both read the same text. The reviser also
  copies, inside each citation, the passage of the source that the
  sentence restates (`[[source:<id>|<passage>]]`, `SOURCE_PASSAGE_RULES`):
  one continuous stretch, verbatim. Before saving, `verifyCitationPassages`
  string-matches every passage of the source just read against that
  source's full text (`fullText`, kept on the client; the model only sees
  the window) — no model call, the same result every time. A passage it
  can't find is kept with a mark (`[[source:<id>|?|<passage>]]`) instead of
  being removed quietly: the page shows "the passage the AI copied isn't in
  the source" after the sentence, and the source check entry carries it as
  `passageNotFound`. This also catches a note that was edited after the
  topic was written: on re-ingest its passages are checked against the new
  text. A passage of another source stays checked only if it is unchanged
  from the previous body, and a merge marks passages that weren't checked
  in a merged body (`keepKnownPassages`). The passage travels
  with the sentence through later revisions (kept verbatim like the id),
  becomes the link's `targetQuote` so the `@source` mention opens a PDF at
  that passage, and is the source check's fallback quote (below). Under
  *Disagreements & open questions*, each citation is followed by the
  source's date — a note's source date (`sourceDate`), else its creation
  date, or a paper's year from its source info — added mechanically when the body is rendered
  (`setSourceDateLookup`, set by `note-app`), so a reader can tell which
  figure came later. A note can also change after the page was written,
  and the page isn't revised until the note is read again. So when a
  source-backed page is opened, `findSourceDrift`
  (`src/features/wiki/source-drift.ts`) picks the cited notes modified
  after the page last read them (note `modifiedAt` / `fileModifiedAt`
  against the page's provenance), reads only those, and checks each
  stored passage against the note's current text with the same string
  match. Only a passage that is gone is reported — an unrelated edit to
  the note is not — in `SourceDriftNotice` above the page (full view and
  side peek), with **Re-read this note**, which ingests the note again.
  A passage can also stay while the text around it changes what it
  means. So when a page is written from a note, `withPassageContexts`
  (`src/features/wiki/passage-context.ts`) stores the sentence right
  before and right after each copied passage in
  `wikiMeta.passageContexts`, taken from the text the page was written
  from; passages of notes not read this time keep their stored
  sentences. On open, a note that changed is also checked for these
  sentences: the sentence now right next to the passage is compared
  with the stored one, so a sentence inserted directly after a figure
  counts as a change, as do a removed neighbour, different numbers, or
  a difference of more than two characters otherwise (a fixed typo
  doesn't count). Where the passage started the note, text added
  before it is not checked. Where it ended the note, a sentence
  appended right after it counts only when it shares a number or a
  term with the passage (`sharesNumberOrTerm`: Latin words of four or
  more letters, two-character runs of kanji, katakana words of three
  or more characters, the first two syllables of a Hangul word, each
  outside a short list of common diary words; numbers after NFKC,
  leaving out dates, times and single digits), since
  the first thing appended after a note's last sentence is often a
  correction of it, while an unrelated new entry is the most common
  edit of all. Such passages are reported separately and more
  softly, with the old and the current sentence (an appended sentence
  has no old one, so only the current sentence is shown). Stored sentences are
  written by the app's ingest, regenerate and merge paths. Pages
  written before this field, answer pages, and pages rewritten from
  sources over MCP (which extracts note text differently, so the
  sentences for the sources it read are dropped; an MCP merge keeps
  them) get only the passage check for those passages.
  No model call; PDFs, Word files and URLs are not checked this way. Claims are no
  longer Topic material at all — the ingester doesn't even propose topic
  names for them anymore — but they still feed the hourglass exactly as
  before (Topics never did). **Existing Claim-derived Topics** (no
  `topicMarkdown`) are migrated the first time they're touched by the
  router: `runSourceTopicStage` collects every source id referenced by the
  Topic's member Claims, then rebuilds the page from an empty body by
  replaying those sources one at a time through the reviser
  (`rebuildTopicFromSources`, `src/features/wiki/topic-stage.ts`) before
  finally folding in the new source. A source that can no longer be read
  (trashed, never indexed) is skipped and counted, not silently dropped.
- **Reading long sources in windows (added 2026-09-18).** A source that
  fits in one 4,000-character window (400-character overlap, `WINDOW_SIZE`
  / `WINDOW_OVERLAP` in `src/features/wiki/source-windows.ts`) is routed
  and revised exactly as above — one call each, unchanged behavior. A
  longer source is split into overlapping windows (`splitIntoWindows`,
  boundary nudged to the nearest sentence end) and read window by window:
  a short orientation **survey** is generated once, from the first window
  only (`POST /api/wiki/survey-source`, `buildSourceSurveySystemPrompt` in
  `wiki-topic-writer.ts`); each subsequent window is then routed and
  revised with that survey prefixed to it
  (`buildWindowTextWithSurvey`) so the model keeps the document's overall
  context without re-reading everything already seen. The router can
  send different windows to different Topics, and the reviser folds each
  window into whichever body (in-memory, not yet saved) the source has
  produced so far for that Topic — so a Topic touched by two windows out
  of five gets two revision calls, not five, and the per-source call
  count does not multiply by the number of existing Topics. The revision
  calls one window fans out to (one per Topic the router named) are
  independent — each reads and rewrites a different Topic's in-memory body —
  so they run up to `TOPIC_REVISE_CONCURRENCY` (4) at a time
  (`mapWithConcurrency`, `src/lib/map-with-concurrency.ts`, shared with the
  PDF translator); the same fan-out applies to a single-window source's
  update/create lists. Windows themselves stay strictly sequential, because
  each folds into the body the previous window left. The cap is a constant,
  not a setting: a provider that serializes requests (a local model) sees
  neither a speed-up nor any harm. `previouslyCited`
  (the re-check flag described above) is only asserted on the first window,
  since it means "this Topic cited the source before this run" and would
  otherwise be true for every window of the same run. For a *new-format*
  Topic that already existed before this run, saving happens once, after
  every window of the source has been processed — the same "revise in
  memory, save once at the end" shape `rebuildTopicFromSources` already
  used. The exception is a *legacy-format* Topic selected as an update
  target mid-window: it is migrated in place by calling
  `rebuildTopicFromSources` synchronously, which saves it immediately
  (its own single-save shape, see above) — the remaining windows of the
  source never touch that Topic again. A Topic that
  this run *creates* is written to disk immediately (so a later window can
  route to it and see its body); if a later window then revises that same
  Topic again, the revision is saved a second time at the end alongside
  any other Topic this run touched more than once. An `AbortSignal` passed down from the ingest pipeline is
  checked between windows, so a stopped ingest keeps whatever windows
  already finished and saves that partial body rather than discarding it.
  A single-window source gets the same signal on its `route-topics` /
  `revise-topic` calls, and the stage checks it before each source, so Stop
  also lands on a short source (most notes and Word files) instead of running
  its routing and revision to the end. Each `revise-topic` call is also
  bounded on the client: `reviseTopicFromSource` wraps every attempt in its
  own `AbortController` that relays the outer signal and fires after
  `REVISE_TOPIC_CALL_TIMEOUT_MS` (10 minutes; a revision normally returns in
  20–45 s), retries once (`REVISE_TOPIC_RETRIES`) when only its own timer
  fired, and otherwise reports `AI_CALL_TIMEOUT` and skips that window like
  any other failed revision. This exists because one hung provider request
  was observed to stall a Rebuild for 26 minutes — the outbound HTTP layer
  alone waits 30 minutes before giving up. The per-window `route-topics`
  call and the `survey-source` call that precedes a multi-window source
  carry the same guard (`TOPIC_ROUTING_CALL_TIMEOUT_MS`, 10 minutes, one
  retry via `callWithStallGuard`): a timed-out routing call throws
  `AI_CALL_TIMEOUT`, so that window is counted as failed and skipped, while
  a timed-out survey returns `null` and the source is read without it.
  Before this, a 353-source "Build Topics from Sources" run sat silent for
  22–92 minutes five times, which fits one unguarded call waiting out the
  30-minute HTTP limit across the SDK's three attempts. When the model runs
  on a self-hosted server (`/api/wiki/model-capacity` answers `selfHosted`:
  this machine, the local network, or a llama.cpp server that reports its
  slots), all three calls wait `SELF_HOSTED_TOPIC_CALL_TIMEOUT_MS`
  (15 minutes) instead: at 20–30 tokens per second a long page takes more
  than 5 minutes to rewrite without being stuck, and losing both attempts
  dropped the source's main Topic. The Topic-writer
  parsers (`parseSourceTopicReviserOutput` and its siblings) read the model's
  JSON through `parseJsonLenient` (`services/llm-json.ts`): when
  `JSON.parse` fails it re-escapes, inside string literals only, backslashes
  that are not JSON escapes (`\alpha` in a formula) and raw control
  characters (a literal newline), then parses again. On that repair path
  it also keeps formula commands that happen to look like JSON escapes
  (`\beta`, `\frac`, `\rho`, and a fixed list after `\n` / `\t` such as
  `\nu`, `\tau`, `\times`, `\text`) as a backslash rather than a control
  character; valid JSON never goes through the repair. It never closes
  brackets or completes a truncated string, so a body cut off mid-way still
  fails and the page is left unchanged instead of being overwritten with a
  shorter body. On this single-window path the
  legacy-Topic migration (`rebuildTopicFromSources`) is not given the signal
  and is left to finish, because stopping it midway would save a body rebuilt
  from only some of its sources; the multi-window path still passes the signal
  to the same migration. The manual Rebuild and Tidy up for me paths, by
  contrast, pass the signal together with `discardOnAbort`: they stop midway
  and throw the partial body away instead of saving it.
  `extractPdfText` no longer truncates a long PDF — it returns full text
  for the window reader to work through; only the *single-call* ingest
  paths that never route through windows (`capForSingleCall`, see
  §10) still cap what they send to the model in one call.
- **Scanned PDFs are read with on-device OCR at ingest.** A PDF scanned
  from paper (older papers especially) has no text layer, so pdf.js
  returns almost nothing. When `extractPdfText` is called with `ocr`
  (only Add to Knowledge — `ingestFromPdf` — and Extract steps —
  `ingestPdfToProv` — do), `planPdfOcrPages`
  (`src/features/wiki/pdf-ocr-plan.ts`) picks the pages with fewer than
  30 non-space characters, but only when they are at least half of the
  document (a paper with a few figure-only pages is left alone), capped at
  30 pages. Each picked page is rendered to a canvas (2×, long edge ≤ 2,400
  px) and read by the same `recognizeImage` as image OCR (PP-OCR on
  desktop, Tesseract otherwise); a page that fails is skipped, not fatal.
  Both engines order a whole page top to bottom, which interleaves the
  lines of a two-column paper, so `planPageRegions`
  (`src/features/wiki/pdf-ocr-layout.ts`) first looks at the pixels for a
  vertical white gutter (at least 2% of the page width, searched in the
  middle 35–65%, avoided by at least 40% of the inked rows) and cuts the
  page into full-width bands and left/right column bands, read in that
  order. The first page that yields text also picks the Tesseract language
  (`pickPdfOcrLangs`): when it has at least 200 Latin letters and fewer
  than 5% of its letters are Japanese, the
  rest is read with `eng` only (and that page is re-read), because
  `jpn+eng` turns italics and formulas in English papers into stray kana and
  kanji. PP-OCR takes no language, so it is not re-read.
  Pages of a bound PDF that the AI has already read (`readingsOf`,
  `src/features/booklet/page-reading.ts`) are passed in as `pageReadings`: they
  replace the page text, are never recognized again and do not count toward
  the 30-page limit.
  Add to Knowledge then stores the recognized text on the material
  (`MediaIndexEntry.ocrText`, `persistOcrTextPatch`), and the readers that
  re-extract a PDF later without OCR fall back to it when the text layer
  is under the 50-character floor: `resolveSourceText` (source check,
  Topic rebuilds, MCP `get_source_text`; `findMediaOcrText`, origin
  `stored`, no `pageStarts`), the search index (`desiredAssetSources`
  indexes `ocrText` inline instead of re-reading the PDF), multi-source
  regenerate, AI chat (`loadPdfFullText`) and the MCP claim tasks. pdf.js open failures are reworded by `pdfOpenErrorMessage`
  (`PasswordException` → password-protected, `InvalidPDFException` /
  `FormatError` → damaged), and `/api/wiki/fetch-url` failures by
  `urlFetchErrorMessage` (by status: 401/403/451, 404/410, other, none)
  instead of showing the English messages raw.
- **Cross-references between pages are derived, not written (added
  2026-10-20).** Topic bodies cite sources only (`[[source:<id>]]`); there is
  no syntax for one Topic to link another, so the LLM-Wiki "missing
  cross-reference" lint has nothing to check. Instead the page banner lists
  the other Topic / answer / summary pages that cite at least one of the same
  sources (`findRelatedBySharedSources` in
  `src/features/wiki/related-by-sources.ts`, computed from the note-index
  metadata on every render, sorted by the number of shared sources, capped to
  eight in the UI). No model call, no threshold, always consistent with the
  References section; pages without sources (legacy Topics and legacy
  per-note summaries) are never linked.
- **Topic-title mentions are written as link records (added 2026-11).** When
  a Topic body contains another Topic's title, the page gets a
  `knowledgeLinks` record to that Topic marked `via: "title-mention"`
  (`src/features/wiki/topic-mention-links.ts`, pure functions). The index
  carries it in `outgoingLinks`, so the list's Links / Refs-in columns and the
  global graph's reference edges show it with no display-side code. Matching
  is a string comparison, no model call: the body is NFKC-normalized with
  `[[...]]` citation marks removed; a candidate title loses one trailing
  parenthetical and is skipped if shorter than 3 code points; an
  ASCII-only title matches case-insensitively at word boundaries, any other
  title matches as a whitespace-free, case-insensitive substring; titles
  whose base is shared by 2 or more Topics (they differ only inside the
  parentheses) link to none of them; the page itself is excluded. Records
  are written when a Topic is built or rebuilt
  (`buildSourceBackedWikiDocument` / `rebuildSourceBackedWikiDocument`,
  only for `kind: "topic"` when a `NoteIndex` with `kind` is passed) and
  re-derived by **Tidy up for me** (`relinkTopicMentions`), which replaces
  only the `title-mention` records and saves a page only when the set of
  targets changed. The `via` here is not the index's `outgoingLinks[].via`.
- **Topic titles in a note's text are only marked on screen (prototype).**
  `src/features/term-mention/` underlines words in a note that match a Topic
  title and shows a short popover on mouse hover (on a tap with touch or pen). It is a ProseMirror
  decoration: nothing is written to the document, the provenance or the note
  index, and no model is called. It is gated by `features.termMentions` (off
  by default) and is not applied to Knowledge pages, skill pages, or while a
  template is being edited; the terms are the titles
  of Topics that are neither archived nor trashed. The matching
  rules follow `title-mention` (NFKC, one trailing parenthetical removed, at
  least 3 code points, duplicate titles skipped, word boundaries for ASCII)
  with these differences: the note text is NFKC-folded too, with ranges
  mapped back to the original characters (`foldText`); a space in a title matches any run of white space (and,
  for non-ASCII titles, none), while white space is otherwise kept; a katakana-only title does not match inside a
  longer katakana word; the longer title wins on overlap; each Topic is marked
  once per note, at its first occurrence; links, inline code, code blocks and
  `@` mentions are skipped. Matches are cached per text-block node, so an
  edit re-matches only the blocks that changed. A Topic the user excluded from the popover is
  left out of the terms (`Settings.termMentionsMuted`, `{ id, title }` of each
  Topic with the title as it was when excluded, at most 500, oldest dropped
  first; Settings lists them and can restore one at a time or all at once).
- **Merging Topics has four entry points**, all funneling into the same
  pure execution function `applyTopicMerges` (`src/features/wiki/topic-stage.ts`),
  which retargets member Claims (`retargetClaimTopicId`, kept for old-format
  compatibility only — new-format absorbed Topics have no members to retarget)
  and soft-deletes the absorbed Topic(s). The body is produced one of two ways,
  branching on format: if the merge target and every absorbed Topic are
  **new-format**, the bodies are merged directly by the Topic Merger
  (`mergeTopicBodies`, one `POST /api/wiki/merge-topics` call), preserving
  existing citations verbatim; if **any side is old-format**, `applyTopicMerges`
  collects the full set of source ids instead (via member Claims for
  old-format sides) and rebuilds the target from scratch through
  `rebuildTopicFromSources`, migrating it to new-format in the process. If the
  Topic Merger call fails when every side is new-format, nothing is
  soft-deleted: the absorbed body has not reached the target yet, so both
  pages stay as they were and the merge is counted as failed (the toast says
  so, and Lint keeps the issue open). When any side is old-format and the
  rebuild fails, each absorbed Topic is judged on its own format: an
  old-format one still gets soft-deleted (its member Claims were already
  retargeted, so nothing is lost), but a new-format one merged into the
  same failed group is left untouched — its body has not reached the
  target either, so soft-deleting it would lose it the same way a failed
  all-new-format merge would. Every caller
  passes the saved Knowledge Schema
  (`ConsolidateExistingTopicsDeps.knowledgeSchema` is required), since
  `merge-topics`, `consolidate-topics` and `revise-topic` refuse a request
  without it. The
  four entry points: (1) **Topic banner** — a "similar topics" chip appears
  only when a local check finds a candidate (normalized-title match, or
  embedding similarity > 0.9 when an embedding model is configured); no LLM
  call. (2) **Topics list** — select 2+ Topics and pick which one to keep;
  also no LLM call (`mergeTopicsExplicit`, a thin wrapper around
  `applyTopicMerges` that takes an explicit keep/merge id pair instead of
  computing one). (3) **Lint** — the Linter's redundant-Topic finding
  (near-duplicate titles, local or LLM-detected) gets a one-click "Merge"
  button that calls the same explicit-pair path. (4) **Settings → Organize
  topics**, and the start of **Tidy up for me** in Upkeep (one
  `consolidateTopics` call with the title list; the pairs it judges the same
  are turned into Redundant merge recommendations and merged one by one,
  with one body merge per pair and no cap on the number of pairs) — the entry points that judge *which* existing Topics are the
  same concept via an LLM call (`consolidateExistingTopics` /
  `consolidateTopics` → `POST /api/wiki/consolidate-topics`, the Topic
  Consolidator); it only
  consolidates existing Topic pages — Claims are never assigned or
  reassigned to Topics by this step (2026-09-17 change). It runs as the
  first step of Tidy up for me (the standalone Organize topics action is retired). In short:
  **deciding whether two Topics are the same concept** is a
  judgment on the base model (Tidy up for me's first step, and the Lint /
  full-analysis redundant check);
  **moving members once the pair is known** is mechanical and model-free
  (banner, list, and the per-issue Merge button); **producing the merged
  body** is either one Topic Merger call (new-format-only) or a
  resource-from-scratch rebuild (any old-format side). The base model
  is used for both the full Lint analysis
  (`POST /api/wiki/lint`) and Topic consolidation
  (`POST /api/wiki/consolidate-topics`), and ingest-time Topic routing
  (`POST /api/wiki/route-topics`, moved to the base model 2026-11-14);
  revision (`POST /api/wiki/revise-topic`) and the Topic Merger
  (`POST /api/wiki/merge-topics`) use the knowledge
  model (see "One base model, with per-feature overrides" below).
- **One base model, with per-feature overrides (2026-12; replaces the three tiers of v0.125).** Settings →
  AI has one **base model** (`model`) that every AI feature runs on, and
  four overrides that live under the heading of the feature they belong to:
  the **chat model** (`chatModel`: chat answers, the rewrite when an answer
  is saved as a page, and answers with Research before answering),
  the **voice note model** (`meetingAiModel`: clean-up, summaries, voice
  writing, step routing, AI-picked related memos), the **knowledge model**
  (`standardModel`: ingest, cross-updates, Topic revision / survey / merge /
  typing) and the **translation, procedure and plan model** (`preciseModel`:
  translation, procedure extraction and label alignment, plan drafting and
  the plan grounding check, reading handwriting on paper, and Insight
  discovery). **An empty override always means the base model** — there is
  no chain from one override to another (`getStandardModelName`,
  `getPreciseModelName`, `getMeetingAiModelName`,
  `getChatSynthesisModelName` in `src/features/settings/store.ts`). Lint,
  source checks, Topic consolidation and routing, Insight duplicate
  judgment, titles and world grounding have no override and always run on
  the base model. The setting keys and the function names keep their old
  names (`standardModel`, `preciseModel`, `getPrecise…`); in `wiki-service.ts`
  the modes of `wikiHeaders` / `wikiBodyModel` / `wikiModelRequest` are still
  `light` / `standard` / `precise`, now meaning base / knowledge /
  translation-procedure-plan.
  Why the tiers went: two measurements (manual: *What each hosted model can
  do*, 2026-12-23, and the cloud-and-local run of 2026-11-14) found that
  models differ feature by feature, not tier by tier, so a choice by
  difficulty did not match what was measured; and the AI tab was already
  laid out by feature. Research before answering (agentic search) used to
  answer on the precise tier when no chat model was chosen; it now answers
  on the chat model like any other chat (`getAgenticSearchModelName`).
  Settings saved under the tiers are moved once on load
  (`migrateModelByFeature`, flag `modelByFeatureV1`, after the older
  `migrateModelTiers`) so that each feature keeps the model it used: an
  empty precise model takes the standard one, an empty voice model takes
  the precise one, and a user with Research before answering on and no chat
  model gets the precise model as the chat model. Four things do change:
  with different standard and precise models, procedure extraction moves
  from the standard to the precise model; a user who had only the
  precise tier off keeps translation and procedure extraction on the
  standard model (written into `preciseModel`), so plan drafting becomes
  visible and reading handwriting on paper and label alignment move from
  the old precise model to it; the chat model written for a
  Research-before-answering user also answers ordinary chats, which used
  the base model; and the voice model written from the precise model no
  longer follows later changes of `preciseModel`. The related-memo AI
  (`memoConnectionsAi`) no longer depends on a tier switch: the migration
  turns it off for a user who had the precise tier off.
- **Three groups of features can be switched off.** `standardTierEnabled`
  ("Use knowledge building"), `preciseTierEnabled` ("Use translation,
  procedure extraction and planning") and `meetingAiEnabled` (AI for voice
  note clean-up and summaries); unset = on (`isStandardTierEnabled` /
  `isPreciseTierEnabled` / `isMeetingAiEnabled`). Off hides the entry
  points rather than routing the work elsewhere: `note-app.tsx`
  derives `standardUiEnabled` / `preciseUiEnabled` from `aiUiEnabled` and
  passes `undefined` handlers for ingest, regenerate, Topic
  merge / rebuild, Auto-tidy and typing (knowledge) and translation,
  procedure extraction and plans (`procedureUiEnabled` and
  `translateUiEnabled` are the same flag as `preciseUiEnabled`); the ingest
  and plan entry functions also return early as a guard. The voice note
  block hides Clean up / Summarize when `meetingAiEnabled` is off (the
  switch and the voice model field are shown in the browser build too, in a
  reduced Voice notes group, so no setting is left without a control). `isClaimsEnabled` and
  `isAtomLayerEnabled` require knowledge building; `isAgenticSearchEnabled`
  reads only its own switch. Nothing already made is deleted, and the model
  names are kept. The migration turns `meetingAiEnabled`, `memoConnectionsAi`, Research before
  answering and Insights off for a user who had the precise tier off, so
  nothing that was hidden starts running.
  The MCP feature-flags mirror (`feature-flags-mirror.ts`) deliberately
  ignores these switches: MCP tools never call Graphium's models — the connected
  assistant does the work with its own.
- **The Topic stage runs on the model the ingest ran on.** Knowledge
  requests name their model by its display name from Settings → AI, sent
  as `body.model` (`wikiBodyModel` in `wiki-service.ts`). The desktop app
  sends no `X-LLM-API-Key` header (the web build's way of passing the
  model's settings), so that name is all the server has to go on:
  `resolveModelConfig` (`src/server/services/header-model.ts`) looks it up
  among the registered models and answers `NO_MODEL_REGISTERED` rather
  than fall back to another model when none has that name. The `model` a
  response returns is the provider's model id, which the client records
  (`generatedBy.model`) and never sends back as a name. So the Topic stage
  takes the ingest's model id only as the label it writes
  (`SourceTopicStageInput.generatedByModel`), and routing, revision and the
  survey ask for the knowledge model whether Claims are on or off. The Topic
  calls in `wiki-service.ts` (`routeTopicsForSource`,
  `reviseTopicFromSource`, `surveySourceForWindows`, `mergeTopicBodies`)
  name the knowledge model whenever their caller names none, which also
  covers a Topic merge picked from the list, banner or Lint and a
  Regenerate with no model chosen. The Claim-merge rewrite
  (`rewriteAndMerge`) and the Insight duplicate judge
  (`judgeAtomDuplicates`) name their model from Settings the same way.
  Settings keep those names in the slots listed in `MODEL_NAME_SETTING_KEYS`
  (`src/features/settings/store.ts`: default, standard, precise, chat,
  embedding, world-grounding, voice, and the retired insight key), so
  Settings → AI keeps them in step with the
  models: renaming a model rewrites the slots that named it, deleting one
  sets them back to empty (the default) after the delete confirmation has
  listed them, and a name no registered model has any more is shown as
  "(not found)" and not written back on Save. A rename is not followed
  when another model still has the old name (the slot keeps pointing at
  it) or already has the new one (the slot would silently switch to
  whichever model comes first); a delete clears nothing while another
  model still has the name.
  (Changed 2026-09-27: the id used to go back as the name, so on desktop a
  model whose display name differs from its id failed every Topic routing
  with Claims on, and with Claims off the Topic stage named no model and
  ran on the first registered one.)
  (Changed 2026-09-29: on the web build, `wikiHeaders`/`wikiBodyModel`'s
  mode ("default" / "chatSynthesis" / "insight") only decided which
  *fallback* model to resolve when the caller passed no name — but the
  `X-LLM-API-Key` header for `mergeTopicBodies`, `rewriteAnswerFromConversation`,
  `routeTopicsForSource`, `reviseTopicFromSource`, `surveySourceForWindows`
  and `consolidateTopics` was still built from a fixed mode, independent of
  whatever name the caller actually passed. Since `resolveModelConfig`
  trusts the header over `body.model`, the header's model silently won
  whenever it differed from the name the caller intended (for example the
  chat model passed into a Topic merge, while the header still carried the
  default model). These six now use one helper, `wikiModelRequest`, that
  builds the header from the same name it puts in `body.model` — falling
  back to the mode's default model only when the caller passes no name at
  all, and omitting the header (not falling back) when the name doesn't
  match any registered model.)
  (Changed 2026-09-29, continued: three more functions had the same header/
  body mismatch and now use `wikiModelRequest` too — `judgeAtomDuplicates`
  and `atomizeConcepts` (insight mode; a caller-passed model used to reach
  `body.model` while the header stayed on the settings' insight model), and
  `ingestFromMultiSource` (default mode; the Regenerate screen's chosen
  model used to reach `body.model` while the header stayed on the default
  model). `ingestNote` also takes a caller-passed model name and now uses
  `wikiModelRequest` too, even though its one current caller
  (`note-app.tsx`) always passes the same name the default mode would
  already resolve — a future caller that passes a different name would
  otherwise hit the same silent mismatch.)
  **Display names are enforced unique** (Changed 2026-09-29): the rule
  above only works if `name` is a reliable key, so both persistence
  paths — `POST`/`PUT /api/models` (`src/server/routes/models.ts`, backed
  by `src/server/config/models.ts`) and the web build's client-side store
  (`addLLMModel` / the edit-save branch in
  `src/features/settings/modal.tsx`) — refuse to add a model, or rename one,
  to a display name another model already has (`id` differs, `trim()`ed
  name matches; case-sensitive). The shared judgment lives in
  `isDuplicateModelName` (`src/lib/model-name-rules.ts`) so neither path can
  drift from the other. Renaming without changing the name (editing only
  the API key, say) always succeeds, even for a model whose name already
  collides with another one from before this rule existed — the check
  only fires when the incoming name differs from the model's current
  name. The GitHub Copilot one-click registration button also disables
  itself once its fixed display name is already registered.
  **The embedding slot has one more state than the other four**: because
  its `<select>` only lists OpenAI / OpenAI-compatible models, a name that
  *is* registered but under a different provider (e.g. hand-edited into
  `settings.json`) would otherwise be picked up by neither the "(not
  found)" check (the name does exist, just under an unlisted provider) nor
  the OpenAI-only option list (so the `<select>` silently falls back to
  its first option). `isUnsupportedEmbeddingModelName`
  (`src/features/settings/store.ts`) covers this gap: it is true only when
  the name is registered, isn't already flagged as missing, and isn't
  among the embedding-capable names — including when that capable list is
  empty (unlike `isMissingModelName`, an empty list does not suppress the
  check here, since a user with zero OpenAI-compatible models still needs
  it). The UI renders it as "{name} (cannot be used for embeddings)" and
  resets the slot to empty on Save, the same as a genuinely missing name.
- **"Rebuild from sources" is human-initiated, never automatic.** Beyond the
  incremental per-source revision above, a Topic page can also be rebuilt
  from scratch from its full source list (`rebuildTopicFromSources`,
  replaying each source through the reviser from an empty body) — the same
  routine that migrates an old-format Topic on first touch. Because this can
  mean one LLM call per source, it is never run silently: a pure planning
  function, `planTopicRebuild` (`src/features/wiki/topic-stage.ts`),
  computes the exact source list and a *lower-bound* AI-call count (one
  call per source id, without reading any source's text) *before*
  anything runs, and every entry point shows that count in a confirmation
  dialog the user must accept, phrased as "at least N calls." A source
  long enough to need windowing (see "Reading long sources in windows"
  below) costs a survey call plus one call per window, so the real count
  can run higher than what the dialog shows — `planTopicRebuild` does not
  read source text to find this out, since doing so would mean running
  PDF extraction / URL refetching for every source just to show a
  confirmation dialog. Three entry points: (1) the topic page's own
  "Regenerate" action (`WikiBanner`, one Topic); (2) the Lint view's
  dedicated "legacy-format Topics" section, which lists every Topic still
  awaiting migration and rebuilds them one by one on a single confirmation,
  reporting rebuilt/skipped-source/failed counts afterward; (3) the Lint
  view's per-issue "Rebuild from sources" fix action on a `missing-source`
  finding (below). Sources that can no longer be read (trashed, never
  indexed) are skipped and counted, never silently dropped.
- **Re-ingesting a source re-checks the Topics that already cite it.** The
  Topic router only sees one source at a time and can miss a Topic whose
  citation of that source has gone stale; `runSourceTopicStage` closes this
  gap mechanically by unioning the router's `update` list with every
  new-format Topic that already lists the re-ingested source id in its
  `derivedFromNotes` (via the existing-Topic index's `sourceIds`), and tells
  the reviser to re-check previously-cited claims against the updated text
  (a `previouslyCited` flag threaded through `revise-topic`).
- **Sources that disappear are handled without an LLM call.** If every
  source a new-format Topic cites turns out to be trashed or unindexed after
  a re-ingest, `detectAutoArchivable` (`src/server/services/wiki-linter.ts`)
  flags it with reason `"sources-gone"` and it is archived automatically
  (reversible, same as any other archive) — a Topic with an external-prefixed
  source (`pdf:`, `document:`, `url:`, `chat:`) is never auto-archived this
  way, and the check is skipped entirely when the valid-note-id index is
  still empty (e.g. right after startup), to avoid a false-positive sweep.
  If only *some* of a Topic's sources are missing, it's left alone and
  instead surfaced as a `missing-source` Lint issue (warning severity,
  `detectMissingSourceIssues`) so a person can decide whether to rebuild it
  from the remaining sources.
- **Note mode vs document mode.** For a short personal note the ingester
  harvests every distinct point the note establishes as its own
  Claim, with no fixed cap — each tagged with proposed Topics. When the
  source is an **imported external document** — its
  `noteId` carries a `pdf:` / `document:` / `url:` / `chat:` prefix (the
  external-source convention) — the ingester switches to *document mode*: it
  harvests every distinct transferable insight the document argues as its own
  Claim, with no fixed cap, so a dense article is not collapsed into a single
  headline Claim. Memo-derived sources (`memo:` prefix) get a third mode,
  *memo mode*: a memo is a short captured fragment that usually carries
  exactly one spark, so the ingester is told to extract that one insight as a
  Claim even from a quote or anecdote — while still emitting zero Claims when
  the memo genuinely carries nothing transferable. All three modes are decided
  in `src/server/routes/wiki.ts` and change only the Claim guidance inside
  `buildIngesterSystemPrompt`. In note mode and document mode the prompt also
  carries a *scope rule*: a Claim is rewritten to read without its source
  (title and body in the model's own sentences; only the frame fields quote
  verbatim), but it must stay inside what the source supports — a single
  trial is worded as a single trial, values and conditions are kept, and the
  body opens with the point and then cites what the source recorded.
  Widening a point into a rule across cases is left to the Atomizer. Memo
  mode does not carry the scope rule, because a memo's one spark is
  abstracted by design. If the model's JSON is malformed, the parser tries
  `jsonrepair` before giving up, so one broken character no longer drops
  every Claim of that source. (A fourth wiki kind, Summary, used to be generated
  as a private per-note recap; generation stopped when Topics arrived, since
  Topics now carry that grouping role — existing Summary files remain
  readable, listed, searchable, and deletable, see
  [DATA_MODEL.md §3.1](./DATA_MODEL.md#31-kind-semantics) (kind semantics).)
- **Answer pages are created outside this pipeline, but maintained inside
  it (2026-09-18 onwards).** A `kind: "answer"` page is not *created* by the
  Ingester/Atomizer/Topic router — it's written directly by the client when
  the user clicks "Keep as knowledge" on an assistant message in the AI chat
  panel (`onSaveAsAnswer` in `src/features/ai-assistant/panel.tsx`,
  `src/note-app.tsx`). Before writing the page, the client calls
  `rewriteAnswerFromConversation` (`src/features/wiki/wiki-service.ts`),
  which hits `POST /api/wiki/rewrite-answer`
  (`src/server/routes/wiki.ts` → `buildAnswerRewriterSystemPrompt` /
  `buildAnswerRewriterUserMessage` in `src/server/services/wiki-topic-writer.ts`)
  with the trimmed conversation history and the answer's already-resolved
  sources, so a context-dependent reply ("about the first one…") is rewritten
  into a title and body that read standalone, with citations re-anchored to
  `[[source:<id>]]`. If the call fails, the model isn't configured, or the
  rewritten body drops citations the original had, the client falls back to
  the unedited answer text and the asked question as title — so saving never
  blocks on this step. It reuses the same document shape as a source Topic
  (§3.1b) — `buildSourceBackedWikiDocument` with `kind: "answer"` instead of
  `"topic"` — so it lives in the Knowledge layer, is searchable, and shows up
  in the sidebar and graph like any other Knowledge page, but the
  (possibly rewritten) title and citations come from this client-side step
  rather than from a Topic-router/reviser call at creation time. Once
  created, an Answer page IS maintained the same way as a Topic:
  it is included in the Topic Router's existing-page list (shown as
  `[answer]` so the LLM only routes a source to it when the source updates
  or contradicts the answer, not merely for topical overlap), is revised
  with `reviseTopicFromSource` (told to keep answering its question), is a
  Wiki Linter target (`WikiSnapshot.kind: "answer"`, same empty/
  missing-source rules as a Topic, but never auto-archived), can be rebuilt from sources
  via `rebuildTopicFromSources`/`planTopicRebuild` (kind preserved), and is
  covered by source check. See
  [DATA_MODEL.md §3.1c](./DATA_MODEL.md) for the field-level detail.
- **Failure handling:** retries are not centralized today. Each stage
  surfaces its own errors back through the response. AI-setup and
  authentication failures additionally carry a machine-readable `code`
  field (see §6, "Error responses") that the client maps to a localized
  message; the client also pre-checks model registration before firing
  any AI request (`ensureAgentConfigured()` in `src/lib/ai-error.ts`),
  so an unconfigured install gets a settings prompt instead of a raw 400.
  On top of that runtime guard, the UI hides AI entry points altogether
  while no model is registered: the sidebar Knowledge section (unless
  existing wiki data remains, which stays browsable), the Skills entry,
  the chat tab, the ⌘K composer, editor AI buttons, and per-asset AI
  actions (ingest / procedure extraction / translation / "ask AI") all
  disappear until a model is added in Settings → AI (gated by
  `aiUiEnabled` in `src/note-app.tsx`).
  The Topic stage and the Topic calls behind it are fail-open — a refused
  routing, revision, merge or consolidation leaves the page as it was
  rather than stopping the run — so their results
  (`SourceTopicStageResult`, `RebuildTopicFromSourcesResult`,
  `ConsolidateExistingTopicsResult` in `topic-stage.ts`) keep the first
  refusal as `failureError` (a later refusal with a known error code
  replaces one without, so the fixable cause is the one shown; a Stop by
  the user is not kept). A failed survey is not counted: the source is
  read without one. The client shows the kept refusal's
  `localizeAiError()` message in one of three ways:
  - **As a separate error item** in the ingest toast, the way a failed
    ingest shows its own error, because the Topics line is cut to one
    line: "N topics could not be rewritten" after an ingest, and "N
    sources could not be included" after a Topic's Regenerate that
    rebuilt the page without some refused sources. The item counts as an
    error in the toast even when the notes themselves were ingested,
    because such a refusal usually repeats until its cause (often the
    model setting) is fixed.
  - **Instead of "Found nothing to keep in the text"** when a Claims-off URL, PDF, Word
    or chat ingest wrote nothing because the Topic stage was refused
    (with Claims off these ingests call AI only in the Topic stage).
  - **In place** for a refused Regenerate, the Topic merge toast, and
    the consolidation step of Tidy up for me, which reports a refused consolidation as an error
    instead of "0 merged".
- **Retrieval for AI chat is hybrid.** Two substrates feed the
  cross-search behind the Internal / External grounding scopes
  (`src/features/wiki/retriever.ts`). The sidebar's standalone chat
  (§8, `src/features/standalone-chat/`) is a second entry point into the
  same `retrieveWikiContext` call the per-note chat panel uses — it
  usually has no open note to draw context from, so it defaults to
  searching across notes and Knowledge rather than any single document.
  The `⌘K` Composer's bare "Ask AI" row (`handleComposerAsk` in
  `src/note-app.tsx`) also creates a standalone chat rather than using
  the per-note chat panel, even when a note is open — if one is open at
  the time (its editor is on screen; skill pages are not attached), it is
  attached as that conversation's single note citation,
  the same mechanism as an `@` attachment. The grounding scope chosen on
  the Composer's chip (External / Internal / This note) is carried into
  that first message, so an External question searches the web. The
  standalone chat view then shows its own chip (External / Internal /
  How to, plus "This note" while something is attached) next to the input.
  "This note" passes only the attachments: no cross-search, no agentic
  search tools, edit tools limited to the attached notes (the folder
  choice is ignored), and nothing is sent if none of the attachments can be
  read (under "This note" a note without text counts as read and is passed
  with its title; other scopes send only the question). Stop also works
  while attachments are being prepared.
  Notes marked "Don't reference" are not attached from `⌘K`. A note with no
  body (only empty text blocks) is attached but does not offer "This note".
  Before reading, pending saves of the attached notes are flushed (with a
  timeout), and regenerate / edit-and-rerun rewind the conversation only
  after the attachments are known to be readable
  (`src/features/standalone-chat/send-gate.ts`). With nothing attached it reads as Internal
  (`toStandaloneChatScope`), and the Composer does not offer it when no
  note is open. The view remembers the last scope per
  conversation (`StandaloneChat.scope`, DATA_MODEL §2.5) so later turns
  and reopened chats keep it. **How to** (`"help"`, opened from the left
  nav's *Ask how to* or the desktop Help menu) does not read the user's
  records at all: no attachments, no cross-search, no agentic tools. The
  client instead searches the user manual bundled into the app
  (`src/features/app-help/`: `manual/*.md` and `manual/ja/*.md` loaded
  lazily through `import.meta.glob`, split at `##`–`####` headings, and
  ranked with MiniSearch over the lexical tokenizer after dropping
  question boilerplate such as "Can I" / 「できる？」) and sends the top
  sections as `<graphium-manual>` in `wiki_context`. The server
  (`HELP_GROUNDING_INSTRUCTION` in `src/server/routes/agent.ts`) then
  answers from those sections only, in the app's display language, linking the section URLs (the client strips any leaked `[M1]` excerpt labels), and leaves
  out custom instructions, the Knowledge Schema, context labels, skills
  and every MCP tool for that turn. A second chip beside it picks a **folder to
  search** (`StandaloneChat.folder`), a separate axis from the grounding
  scope: `collectFolderScopeIds` (`src/features/note-context/folder-scope.ts`)
  turns the folder into the set of live notes in it or its child folders
  plus every knowledge page derived from them (following
  `derivedFromNotes` / `derivedFromClaims` to a fixed point, so a topic
  that also draws on a note outside the folder still counts), and that
  set is passed as `onlyIds` to `retrieveWikiContext` /
  `searchKnowledgeForTool` / `readSourceForTool`. Under a folder the
  dense and lexical lanes keep only those ids (the lexical index filters
  before its limit via `onlySourceIds`), and the shared lane and the
  Wiki title index are left out so nothing outside the folder is named.
  Sources (`asset`) have no folder and drop out. The MCP server's
  `search_notes` / `list_topics` take the same `folder` argument and use
  the same function (§4.4):
  - **Embeddings** (per Wiki section) stored via
    `src/lib/embedding-store.ts` — semantic similarity, needs an
    embedding model: an OpenAI-compatible provider through the server's
    `/api/wiki/embed`, or, in the desktop app, a model that runs on the
    machine (`bge-m3` / `multilingual-e5-small`, §7) through a Tauri
    command. `src/features/embedding/client.ts` is the single entry
    point that picks one from Settings → AI → Embedding model — on the
    desktop, an empty setting means the on-device `bge-m3` unless the
    embedding store still holds API-made vectors (`default-probe.ts`,
    read at startup), and the first embedding that finds the model
    missing starts its one-time download; the
    section embedder, the duplicate check and the retriever all go
    through it (absent or failing, this side is simply empty — failures
    are not silent, see the error-response section in §6).
  - **A lexical (BM25) index** over Wiki sections, note bodies, and asset
    text (`src/features/lexical-search/`, MiniSearch) — keyword match,
    model-independent, fully local. Tokenization is `Intl.Segmenter` for
    Japanese with CJK bigrams as insurance against segmentation drift,
    falling back to bigrams where the API is missing.

  The two Wiki rankings are fused by Reciprocal Rank Fusion (RRF) into the
  `<knowledge>` block; note bodies and asset text come from the lexical
  side only and go into a separate `<notes>` block with a lower budget,
  labeled as raw material. Fusion, count, and per-passage ordering are not
  affected by kind — inside `<knowledge>`, the same fused results are
  regrouped for display into per-`WikiKind` sections (`--- Topics ---`,
  `--- Claims ---`, `--- Insights ---` for Atom, `--- Summaries ---`, plus a
  legacy `--- Ideas (legacy) ---` section only when an old Synthesis
  page is actually hit), each carrying its own number markers
  `[#N | Kind | "title"]`. Both blocks share one running number sequence
  across all sections, so `citation-normalize.ts` resolves citations the
  same way regardless of where a passage came from (its regex tolerates the
  optional `| Kind` segment), and the chat panel jumps to a Wiki page, a
  note side peek, or an asset peek by the resolved reference. The number
  citation itself is also accepted in full-width brackets (`【#N】`, `【N】`,
  `［#N］`): models answering in Japanese emit those despite the ASCII-only
  instruction in the prompt, and only numbers present in the context are
  converted, so unrelated `[1]`-style footnotes are left alone.
  Alongside the fused passages, the prompt also carries a `<wiki-index>`
  block (`formatWikiIndexForLLM` in `src/features/wiki/wiki-service.ts`) —
  a listing of Wiki page titles, grouped by kind, so the model can spot
  and cite a page the retrieval budget didn't surface. This index lists
  titles only (no body preview) and excludes the legacy `summary` kind;
  on a 892-page corpus, adding previews back would have pushed the index
  alone past ~130k tokens. Passage-level detail still comes from the fused
  retrieval above, not the index.
  The index is one line per page, so it grows with the vault: on 4,466
  pages it measured 174,286 characters, about 106,000 tokens. In the app
  that vault's one-word greeting took 124,006 input tokens before this and
  46,763 after. Up to `WIKI_INDEX_FULL_CHARS` (32,000
  characters) every title is listed and the text is unchanged. Beyond that,
  `formatWikiIndexForQuery` builds two blocks. The first lists every Topic
  and source summary, as long as those fit in `WIKI_INDEX_OVERVIEW_CHARS`
  (24,000), and does not change from question to question. The second lists
  the `WIKI_INDEX_NEAR_TITLES` (150) Claim / Insight (and legacy Idea)
  titles closest to the question, and the closest Topics too when the first
  block could not hold them all. "Closest" is the page-level rank of the
  same two lanes (`rankPages`: up to 400 passages from each, grouped by
  page and fused by RRF); when fewer
  pages are ranked than there is room for, the most recently updated pages
  fill the rest. The passages chosen for `<knowledge>` are the same as
  before, because they are taken from the head of the wider candidate list.
  The blocks state how many pages are not listed, and tell the model that a
  missing title does not mean a missing page. When no page is ranked at all
  (a greeting), the second block says it lists recently updated pages
  instead. `normalizeWikiCitations` reads titles from every `<wiki-index>`
  block, so a title in the second block can be cited. Both blocks use the
  `<wiki-index>` tag; the first one ends the part of the system prompt that
  the Anthropic cache marker treats as stable.
  The lexical index is a rebuildable per-device cache in IndexedDB
  (`graphium-lexical-index`, keyed by storage scope) — it never writes to
  notes or to `note-index.json`. It follows `noteIndex` (notes and Wiki
  pages, minus trash / archive) and `mediaIndex` (image OCR, PowerPoint slide
  text, URL excerpt and description, PDF and Word (.docx) text extracted in
  the background, and the text of legacy Office files (.doc / .xls / .ppt,
  `src/lib/legacy-office/`), and the text of delimited data (`table-text.ts`:
  CSV, TSV and the like in UTF-8, Shift_JIS or UTF-16). An `.xlsx` is found
  through the CSV materials its sheets became; the workbook itself is read
  only when it has no live sheet material, and not when its XML would unpack
  to more than 20 MB. For every table (`.xls`, `.xlsx`, delimited data),
  `src/lib/searchable-rows.ts` drops rows without any word and rows that
  repeat the same words with other numbers, and stops at 200,000 characters
  per file, so that raw measurement data does not inflate the index. Files of
  40 MB or more are not read, and linked files (type `url`) never are. The
  fingerprints carry `LEGACY_OFFICE_TEXT_VERSION` or `DATA_TEXT_VERSION`:
  raising one re-reads only those files, including the ones that failed
  before; in the desktop app only, the transcript of a recording or
  video, read from its `transcript.json` and re-read when its transcription
  job turns done; the stored text of an AI conversation) through one
  reconcile loop (`use-lexical-sync.ts`), so saves, deletes, archives and
  restores need no per-handler hooks. Settings → Storage shows the index
  status and offers a rebuild. Saves are debounced (4 s) but capped: during
  a long reconcile the snapshot is still written at least once a minute, so
  a reload mid-way resumes instead of starting over. The snapshot is a
  packed form (typed arrays for postings, the term tree written out in
  pre-order — `compact-snapshot.ts`) rather than MiniSearch's own JSON, so
  restoring it builds the final maps directly: replaying a 39k-chunk vault
  in a JavaScriptCore shell, the restore went from ~4 GB of process memory
  to ~0.7 GB. Progress notifications
  are coalesced to at most one per 250 ms, and the app shell subscribes to
  the rebuild generation only, so indexing thousands of sources does not
  re-render the whole app per source.
- **Suggested edits from AI chat.** Both chats (beside a note and
  standalone, but not the How-to help) always hand the model the editing
  browser tools, independent of the agentic-search setting below:
  `read_for_edit` (a note's or skill's blocks with short handles `b1`,
  `b2` …, marking blocks that hold links, mentions, math or other
  non-text content — tables, images — as read-only: they cannot be
  rewritten or deleted, only added after) and `propose_edit`
  (replace / insert after / delete by handle). Neither writes anything:
  the proposals are attached to the reply (`ChatMessage.editProposals`,
  DATA_MODEL §2.5) and a change is saved only when the user applies it
  (`src/features/ai-assistant/edit-proposal/`). Text changes are reviewed
  over the note itself (`edit-proposal/review/`): ProseMirror decorations
  strike out what goes and underline what comes in, so the document, its
  saved file and its exports do not change until a change is applied. If a
  block changed after the suggestion, both versions are shown and "Use AI's
  version" applies against the text the user was looking at (`seen`), not
  the older text the model saw. The card under the reply opens this view
  and can also list the changes in the chat. Targets are the user's
  own notes and skills; AI-made knowledge pages and built-in skills are
  refused, other people's shared notes are not in the local index, and in
  a standalone chat limited to a folder only that folder's notes can be
  read. The target is checked again just before applying, so a saved or
  imported chat cannot point a card at a page that may not be edited.
  Applying re-reads the target and refuses a change whose block text no
  longer matches what the model saw. A note or skill open in an editor is
  changed through that editor (only the changed blocks, keeping block ids
  so labels and memos stay attached, recorded as `ai_generation`); a
  closed one is rewritten in its file (`patchNoteDocument` with an
  `ai_generation` revision, or `handleSaveSkillFile`). For a note open in
  a side peek or another window, its unsaved edits are flushed before
  reading and writing (`flushPeekSaves`), and the written doc is pushed
  into those editors (`applyLiveExternalDocDetailed`), the same path MCP
  writes use; if the edits cannot be flushed, nothing is written and the
  card lets the user try again.
  Undo restores the earlier blocks within the same session, and only if
  no block's type, props or content changed after the apply. One apply is
  one undo step in the editor, and while the note is open the statuses
  follow the editor's own undo and redo.
  A third tool, `propose_chart_style`, suggests a new look for a chart
  block. `read_for_edit` lists a chart with its current settings in the
  figure-type shape and the column names of the tables its series read —
  never table values. The model sends a figure type (no ids or column
  hints) and, optionally, new X / Y / error columns for existing series.
  It goes through `parseChartType`; anything the format cannot express
  is returned to the model as an error rather than dropped, columns must
  belong to the table the series already reads, and series cannot be
  added, removed or repointed (checked again when applying, so a saved or
  imported chat cannot repoint a chart). It can also split the chart into
  panels (`config.panels`); the only series property it may change besides
  columns and style is the panel assignment that the split itself produces
  (series fill the panels in order), and any other `panelIndex` change is
  refused. Annotations (`config.annotations`, data-coordinate text /
  arrows / rectangles / ellipses) are not part of the figure type; the
  model passes them as a separate `annotations` input on
  `propose_chart_style` and `propose_new_chart`
  (`sanitizeOfferedAnnotations`: the same gate as loading,
  `parseChartAnnotations`, plus a report of dropped items that is
  returned to the model). Like marks they replace the chart's current
  annotations (`read_for_edit` lists the current ones; `[]` clears), and
  `projectAllowed` accepts them, so apply and the new-chart check allow
  only that. The card shows a count line with added / removed items.
  The change is an ordinary
  proposal (`op: "chart"`, `before` / `after` being the block's
  `props.config`), shown as a list of what changes with column
  reassignments set apart, and applied, refused as stale, or undone
  through the same flow. Chart proposals (`op: "chart"` and a new chart's
  `op: "block"`) also draw the chart itself on the card:
  `chartCardTables` reads the tables the series point to from the target
  note (in-note tables and data tables; asset CSVs are left out), and
  `ChartPreview` (`src/blocks/chart/preview.tsx`) draws them with the
  chart block's own `useChartData` / `ChartCanvas`, so the card looks like
  the note's chart. While a proposal is pending, the user can switch the
  chart type and each series' X / Y column there. The edited `after` is
  stored by the controller next to the statuses (`edit-proposal-after` in
  app data, chart changes only) and `applyProposal` swaps it in
  (`withEditedAfters`), so the card button, applying by voice and a
  reloaded card all use the same content; it is validated against the
  current note exactly as the model's `after` is. With only these tools the request keeps the chat's
  model (the agentic model override applies only when search tools are
  present).
- **Calculations from the chat (`propose_calc`).** When the user asks for
  numbers worked out from the note's tables (a derived property, a unit
  conversion, a polynomial fit that brings two measurements onto the same
  temperatures), the chat proposes a calc block instead of writing an HTML
  calculator: the custom-block prompt sends table calculations here. The
  tool (`edit-proposal/calc-proposal.ts`) evaluates the formulas once with
  the calc engine against the note's current tables before proposing; if a
  line fails, nothing is proposed and the failing lines, their errors and
  the readable table names go back to the model to fix. Table names follow
  the calc block's own rule (caption from `pages[0].tableMeta`, then the
  data table's name, then the automatic `Table N`), so `read_for_edit` now
  reads captions too (`readTargetCaptions`: the open editor's table-meta
  store, or the saved note) and shows the same names. A new block is an
  ordinary `op: "block"` of kind `calc` that keeps only `source` and
  `name` (results are recomputed by the block once it is in the note); new
  formulas for an existing calc block are `op: "calc"` and are refused as
  stale when the block's formulas changed after the model read them. The
  card shows the formulas as text. The trial evaluation runs before the
  user approves anything, so it runs in a Web Worker
  (`calc-trial.worker.ts`, its own mathjs instance) and is terminated after
  8 seconds; the model is told the calculation did not finish. On apply,
  a new block's claimed source tables are checked against the current note
  (only table and data table blocks count), so a saved proposal cannot use
  them to skip the placement check.
  - **Checking against values already in a table (`columns`).** When a
    table already holds what a variable should produce — a note made from
    an Excel file keeps the values Excel saved — the model lists
    `{ variable, table, column }` pairs. The trial evaluation exports those
    variables (`evaluateSource`'s `exportNames`) and `compareCalcColumns`
    compares them with the column row by row (relative 1e-6; rows that are
    empty in the table are skipped). Any mismatch returns the differing rows
    to the model and proposes nothing, unless the model explains a
    data-caused mismatch in `mismatchNote`, which the card shows. Matching
    columns of plain tables become the block's `targets` on apply, so the
    block writes them back (data-table columns are checked but never
    overwritten); a variable may not write a column the formulas read.
    A column whose only differing rows are rows the formulas cannot
    compute (empty inputs) while the table holds a value — values typed in
    by hand, or typed over an Excel formula — does not block the proposal,
    but it is never written back (writing would blank those values); the
    card counts such columns separately. Error messages carry the fix a
    weaker model needs: a unit name off only by case (`OHMS` → `ohm`),
    `columns` naming a column that does not exist ("columns never creates
    columns"), and `col()` aimed at another calc block ("variables do not
    carry over between blocks"). A title shared by several notes resolves
    to the chat's own note when it is one of them.
    The card shows "N of M columns match" and the write-back list. A column
    with no comparable rows never counts as a match, one column takes one
    variable, and two tables with the same display name are refused (the
    check would read one and write the other). The card's table names and
    the "N of M" figure come from the saved proposal and are not checked
    again on apply; what apply does enforce is that a block writes only
    values computed by the formulas shown, into existing columns of plain
    tables in the same note.
- **Python from the chat (`propose_python`).** For work the calc block
  cannot express — building a new table from the note's tables (grouping,
  filtering, a summary or report table), checking many rows, or a template
  that turns input tables into output tables — the chat proposes a Python
  block (`edit-proposal/python-proposal.ts`). Nothing runs when it is
  proposed or applied: the proposal carries only the code, and the block
  runs only when the user presses Run, with the usual confirmation before
  it writes to a table. The tool checks the code (not empty, at most
  20,000 characters and 400 lines, no control characters other than tab
  and newline), places the block right after the first note table the code
  names with `tables["…"]` (or after a block with text given as `after`),
  and tells the model which names are not tables yet (assigning one creates
  a table on run; reading one fails). A new block is an `op: "block"` of
  kind `python`; on apply only `code` is kept, so a saved proposal cannot
  bring in a past run's `output` (which would let a write look already
  confirmed), and its claimed source tables are checked against the current
  note like a calc block's. The card shows the code as text, the table
  names it uses, and a note that adding it does not run it.
- **Excel formulas into a note (`src/features/excel-calc/`).** The
  material menu's "Turn the calculations into a note" reads the `.xlsx`
  again with formulas (`workbook.ts`: cached values and formulas per cell,
  shared formulas expanded by shifting the master's relative references,
  error values blank, merged cells; caps on sheets, cells and formula
  length). `plan.ts` turns each sheet into a table: header rows are the
  rows above the first formula (or a units-only second row), joined into
  column names with merged cells spread and a bracketed row taken as the
  unit, duplicates split by unit or number; data rows are rows with a value
  in column A or at least two inputs, and sheets that reference each other
  share the union of their rows so position-based reads stay aligned (the
  calc block also reads other tables by row position). Each column's
  formulas are rewritten relative to their row (`formula-refs.ts`:
  `O3/H3` → `O{r}/H{r}`), the most common shape becomes the column's rule
  and the rest are listed as exception rows. `note.ts` builds a note with
  one table per sheet (input columns plus Excel's saved values for the
  calculated ones, captions = sheet names) and the rules in a code block
  under "Excel formulas (as imported)"; it records `sourceDocumentFileId`.
  The app then moves the formulas itself (`translate.ts`): a column whose
  rule uses only same-row references, arithmetic, `AVERAGE` / `SUM` over a
  same-row range (→ `rowmean` / `rowsum`), `PI()` and a few functions
  (`SQRT`, `ABS`, `EXP`, `LN`, `LOG10`, `LOG`, `POWER`) becomes one line
  `t<sheet>_<letter> = …`, with inputs as `col("Sheet", "column")` and other
  calculated columns as their variables, ordered by dependency; a note at
  the end of the line names the column (the results table uses it as the
  heading), and a comment line above lists its exception rows. Columns that read another
  row or a fixed cell, use another function, or depend on such a column are
  left out with a reason; text columns (names, dates) are not calculations
  and are skipped. `attach.ts` evaluates the result once against the note's
  tables (the same trial and column check as `propose_calc`) and adds one
  calc block under "Excel calculations" — one block, because variables do
  not carry over between blocks and sheets read each other's results. Only
  columns that match Excel's saved values on every row become write-back
  targets; columns that differ only where inputs are empty keep the table's
  values. The note is created as a human derivation and opened; if AI is
  set up and some columns were left out or did not match,
  `pending-chat.ts` hands the editor one question to send once the editor
  is ready, listing just those columns and asking for a rewrite of that
  block with `columns` (if the move itself failed, the question asks for
  all the rules). Sheets in a row-aligned group get an "Excel row" column
  holding Excel's row numbers, so trailing blank rows are never trimmed
  from one table and kept in another (which would misalign them). The CSV expansion of `.xlsx` is unchanged; it also stops
  reading furigana (`<rPh>`) into shared strings.
  The workbook is untrusted input: only the workbook, its relationships,
  shared strings and worksheet XML are unzipped (64 MB each at most); a
  shared formula's master is cut to 4,000 characters before it is shifted
  into each cell; the sheet-name part of the reference pattern is capped at
  64 characters (unbounded, a long run of non-reference characters took
  quadratic time); a table keeps at most 200 columns and 200,000 cells;
  names, cells and the rules text are length-capped and stripped of
  invisible characters (control, zero-width, bidi, tag characters) because
  the note's text is what the chat reads. The question sent on open goes
  without the user's MCP tools (`noMcp`), so instructions written in the
  workbook can only lead to proposals the user applies.
- **Agentic search in AI chat (experimental, off by default).** The
  retrieval above runs once, before the model starts. With
  `experimental.agenticSearch` on, Internal / External chats and the
  standalone chat also hand the model two read-only tools that run **in
  the browser**, because both indexes live in IndexedDB while the agent
  loop runs on the server: `search_my_knowledge` (the same dense + lexical
  search and RRF as `retrieveWikiContext`, via `searchKnowledgeForTool`)
  and `read_my_page` (a page's full indexed text, up to 6,000 chars, via
  `readSourceForTool`). The server side is a bridge
  (`src/server/services/client-tool-bridge.ts`): when the request carries
  `client_tools`, `/api/agent/run` answers with an NDJSON stream
  (`run` → `tool_request`… → `result` | `error`, plus `ping` keepalives),
  each proxy tool's `execute` emits a `tool_request` and waits for the
  browser to `POST /api/agent/run/tool-result` (30 s timeout, released on
  disconnect). Because all three loop paths — native tool calling, the
  text-tool fallback and the Copilot SDK — call `tool.execute`,
  `runAgentLoop` itself is unchanged. Tool results use the same
  `[#N | Kind | "title"]` markers, numbered on from the injected context
  (`src/features/ai-assistant/agentic-search.ts`), and citation
  normalization reads the injected context plus every tool result, so a
  page found by the model resolves to the same link as one found up front.
  Without `client_tools` the endpoint returns the plain JSON response as
  before.
  The search-tools prompt tells the model to search at least once before
  it answers a question about the user's records. As a safety net
  (`src/server/services/must-search.ts`), when `client_tools` contains
  `search_my_knowledge` and the run ends with zero tool calls, the route
  runs the loop once more with the first answer and a nudge to search
  first (`runWithMustSearch`; at most one extra run, usage summed, the
  first answer kept when the second is empty, no extra run after an
  abort). It does not use `tool_choice`, so it works on all three loop
  paths and on endpoints that reject a forced tool choice.
  A second set of browser tools walks the structure the user recorded
  instead of matching words (`src/features/ai-assistant/prov-graph-tools.ts`):
  `find_notes_using` (notes whose inline labels name a material, tool,
  condition or output, or whose calc blocks computed a value of that name —
  the kind `calculated`; short ASCII names match as whole words, so `Ar` does
  not hit "parameter"), `get_note_steps` (a note's steps in order with the
  labels inside each), `trace_lineage` (PROV-layer and knowledge-layer
  upstream / downstream, up to 3 hops, plus the notes linked with an `@`
  mention as direction-less connections) and `list_entities` (the labels in
  use). They share their logic with the MCP server's tools of the same
  names: the cross-note label aggregation and the lineage walk live in
  `src/features/prov-graph/` and read through a `ProvGraphReader`
  (`entries` / `readNote` / `sourceTitle`); the MCP side (`src/mcp/lineage.ts`,
  `src/mcp/entities.ts`) passes a reader over the vault files, the chat passes
  one over `noteIndex`, the doc cache and the media index (registered by
  `NoteApp` through `setProvGraphData`). The doc cache only holds notes the
  user has opened, so when a note's body is missing the lineage walk reads
  the same links from its index entry (`noteLinks` from the `outgoingLinks`
  marked `via: "noteLink"`, the parent from `derivedFromNoteId`, `provLinks`
  from the other PROV-layer `outgoingLinks`). The chat's `trace_lineage` then
  loads the bodies of just the notes that walk surfaced (at most 40) and walks
  again, so link types, step titles and imported sources come out as they do
  from the vault. The proxy tools take priority over a
  connected Graphium MCP server's tools of the same name. Notes these tools
  surface are numbered in the same `[#N]` space; a note whose title collides
  with a knowledge page's (summaries take their note's title) is cited as
  "title (note)" so the title-based link resolution opens the note, and
  `#N` refs resolve to the note id directly. The system prompt section is
  built per tool set (`clientToolsPrompt`): with the structural tools it
  explains when to prefer them and raises the suggested budget from about 3
  to about 5 calls. Every tool call is recorded as an `AgentToolStep`; the
  "Thinking…" line lists them live (`agent-progress.tsx`, keyed by chat id,
  outside React state so it survives note switches like the run itself), and
  the answer keeps them as `ChatMessage.toolSteps` (DATA_MODEL §2.5), shown
  collapsed under the reply.
- **Images in AI chat.** Both chat inputs (a note's chat panel and the
  standalone chat) take images by button, paste or drop, up to 4 per
  message (`src/features/chat-images/`). Each is re-encoded on the device
  to a JPEG with a 1568 px long edge (EXIF dropped) and, on send, saved
  through the media-text channel under `chatimg_<id>` — not as uploaded
  media, so it never enters the asset gallery — with the message keeping
  only the reference (`ChatMessage.images`, DATA_MODEL §2.5). At send time
  `buildChatModelMessages` turns the conversation into model messages: a
  user turn with images becomes `[text, image, …]` parts (the newest 8
  images across the history are sent; older ones become a one-line note).
  Whether the chat model can see images is decided by one rule shared by
  client and server (`src/lib/model-vision.ts`: Anthropic, Google, Copilot,
  OpenAI and ChatGPT-plan models except text-only families, and OpenAI-compatible models whose name
  marks a vision family or matches a model confirmed to read images). For a model that cannot, the client reads each
  image with on-device OCR and sends the text instead, and says so above the
  input before sending. The server (`src/server/services/chat-images.ts`)
  accepts only base64 image parts on user turns — never URLs, which the AI
  SDK would fetch from the server — caps their count and size, and replaces
  them with a short note for a model that cannot see images. The Copilot
  provider turns image parts into the SDK's `blob` attachments and leaves an
  `[Image N]` marker in the flattened transcript; the tool-calling path
  (`toV3Prompt`) converts `image` parts to V3 `file` parts first. A message
  without images is sent as a plain string, exactly as before.
- **Shared library as a third lexical lane (desktop only).** When a shared
  root is configured and the "include shared library" setting is on
  (default on; Settings → Sharing), entries left in place in the shared
  folder — notes, Wiki pages, references and data-manifests, but not
  templates or reports — are indexed under a third `LexicalSourceKind`,
  `"shared"` (`src/features/lexical-search/sources.ts →
  desiredSharedSources`, reconciled by `useSharedLibrarySync` in
  `src/features/sharing/shared-library-sync.ts`). The index stays
  per-device and local: nothing is written back to the shared folder, and
  `LEXICAL_FORMAT_VERSION` is unchanged — shared sources simply coexist
  with the existing note/asset documents in the same IndexedDB store.
  `src/features/sharing/shared-library-store.ts` is the single read path
  for the shared folder (Library view, the citation picker, the lexical
  sync loop and the embedding sync loop all go through it), and
  `readSharedEntryBody` verifies each entry's content hash before
  indexing — a mismatch indexes as empty content and is surfaced as a
  count in Settings → Storage rather than retried on every reconcile.
  In `wiki/retriever.ts`, shared hits are split by type: shared **Wiki
  pages** (`type: "knowledge"`) get an embedding built locally per member
  (`src/features/sharing/shared-embeddings.ts`, keyed by the entry id —
  no shared vector cache, since embedding models are not guaranteed to
  match across members; the local record keeps the embedding engine next
  to the content hash, so switching the embedding model in Settings
  re-makes these vectors too) and join the `<knowledge>` block like any other
  Wiki page; everything else (shared notes, references, data-manifests)
  joins the `<notes>` block labeled `(shared)`, citing as `shared:<id>`
  and resolved by `openSharedEntry` in the chat panel. AI use of a shared
  passage is not recorded in PROV — only inserting a citation card is
  (existing `shared:<id>` `used`). The same shared entries also surface in
  the `⌘K` Composer's "Shared" section (`composer/search.ts →
  searchShared`), gated the same way (desktop + shared root + the
  setting).
- **No unattended merge or auto-link.** The post-ingest and startup
  checks run **Quick (local only)** — no LLM call — by default, and
  never merge or link pages on their own regardless of that setting:
  they only archive mechanically empty pages (reversible) and surface
  the rest (contradiction, suspected orphan/duplicate, and — when Full
  is enabled — gap/stale/redundant) in Upkeep. The sidebar badge counts
  only issues the user has not seen yet: `src/features/wiki/wiki-lint-badge.ts`
  keeps a key per issue (type + page ids) in localStorage once Upkeep is
  opened, or once Tidy up for me / a manual check has shown it, so optional
  leftovers do not bring the count back. Gaps are never counted. Turning on
  `features.autoFullCheck` in Settings → AI (off on first launch, on by
  default for anyone who already had settings saved before this flag
  existed; `isAutoFullCheckEnabled()`, `src/features/settings/store.ts`)
  switches these same automatic checks to **Full (AI analysis)**
  (`localOnly=false` passed to `lintWikis`, `src/note-app.tsx`) — it only
  changes which pass runs automatically, not who acts on the result. A
  person can also start a **Full (AI analysis)** check directly from the
  Upkeep screen at any time, independent of this setting, and its
  Redundant/Stale results offer **Open** and **Archive** — Claims are
  not merged by the linter anymore (Topics keep their explicit
  **Merge** action). **Tidy up for me** (the top of the Upkeep tab) is
  the one place where the AI acts on the result, and only when a
  person presses it: it runs a Full check, then `planAutoTidy`
  (`src/features/wiki/auto-tidy.ts`) keeps only the fixes whose
  judgment is already specific — a Redundant pair with a merge
  recommendation between two Topics or two Insights, legacy-format
  Topics and Missing-source Topics (rebuild from sources), Stale
  pages (reconcile with `relation: "newer"` — only the old page is
  rewritten, to state the newer page's view with its source while
  keeping its earlier statement attributed; `reconciledWith` is
  one-directional), a Contradiction (write both sides, below) and an
  Orphan (archive) — never touching a page twice, except that several
  Topics may be merged into the same kept Topic in one run. A full rebuild of a
  Stale page stays a manual button only, because on a long source it
  means dozens of per-window calls. It then runs a Source
  check over everything unchecked or edited since its last check and
  fixes what came back (see Source check below), and runs everything
  one at a time inside a single maintenance run (`trigger: auto_tidy`)
  so each can be undone from the Upkeep history tab. Gap and question
  issues are not something to fix, so they are not counted as
  items worth a look; they are shown as **Worth investigating**.
  Items worth a look (including pages the AI rebuilt or reconciled that
  still do not match their sources, and Redundant pairs with no merge
  recommendation) are folded as one list, **item(s) worth a look**; items marked Confirmed are
  never touched. The `reconcile` operation behind "write both sides"
  is `POST /reconcile` (`src/server/services/wiki-reconciler.ts`):
  `reconcileWikiById` loads the page and either rewrites it from its
  sources (`rebuildSourceBackedWikiDocument`) or, for a Contradiction
  between two pages, writes the other page's view with its sources into
  each page (`buildRewrittenPages`), and the client saves the result
  with `op.save`. The same call also takes `unbacked` statements (from
  the Source check, below) and fixes just those sentences in place — recorded as a `revise` operation, so the Upkeep history reads "fixed the sentences", not "wrote both sides"; the
  route accepts any of `disagreements`, `conflicts` or `unbacked`. A
  pair of pages that was written this way gets each
  other's id in `wikiMeta.reconciledWith` (both directions), so the
  next check neither treats it as an open Contradiction nor acts on it
  again. Archiving keeps the file on disk with an
  `archivedAt` flag, so any note that cited it (or any Idea whose
  `derivedFromNotes` lists it) keeps resolving through `loadDoc`; the
  archived page is hidden from lists / search and is editable only
  after restore. See
  [DATA_MODEL.md §5.2](./DATA_MODEL.md#52-trash-and-archive-semantics)
  for the tri-state semantics. Existing data may still contain
  Claims archived, and `wiki_dedup_merge` / orphan `cross-update`
  entries written, by the retired automatic flow; those are legacy
  records that new code no longer produces.
- **Insights are structural abstractions, not tidied Claims.** A Claim is a
  domain finding; the Insight (Atom) is the *transferable structure* behind it,
  produced by the atomizer (`buildAtomizerSystemPrompt`) in four steps:
  **decompose** the relationship (control → outcome), **classify the shape** in
  two levels — first the **family** (the axis: `functional-dependence` /
  `structural` / `conditional` / `dynamic-feedback` / `other`), then the **form**
  (the leaf inside that family: `monotonic-increase` / `monotonic-decrease` /
  `optimal-middle` / `threshold` / `trade-off` under functional-dependence;
  `composition-structure` under structural; `enabling-condition` under
  conditional; `reinforcing-loop` / `balancing-loop` (feedback cycles) under
  dynamic-feedback; `other`) — **abstract** the roles to their general
  category while keeping the shape, and optionally name a **transfer** (a
  different field where the same shape + role-structure holds). The fixed shape
  vocabulary is the key: the LLM *classifies* into it rather than inventing an
  axis, which is what keeps the abstraction from going vacuous (the failure mode
  of the retired meta-atom layer). Picking the family before the form is what
  makes "pick exactly one" a clean partition — each form belongs to exactly one
  family (`SHAPE_FORM_TO_FAMILY`), so the family is derived deterministically from
  the form and any LLM family/form mismatch self-heals to the form. A single
  Claim that instances a real shape is enough; the source-Claim count is a support
  signal, not a gate. The `shape` (form), `shapeFamily`, and the verified
  `transfer` are stored on the Atom's `WikiMeta`.
- **Transfer judge — adversarial verification of the analogy.** The transfer the
  atomizer proposes is a *candidate*. The `/atomize` route runs a skeptical judge
  (`buildTransferJudgeSystemPrompt`) asking whether the example genuinely
  instances the same shape + role-structure or is only topically similar; forced
  ("こじつけ") transfers are dropped while the principle itself is always kept. On
  a 24-Claim check this kept ~88% of transfers and correctly dropped the rest;
  the principle stays valid even when its transfer is discarded.
- **Fold judge — adversarial verification of the co-structure.** When an Atom
  folds 2+ Claims into one insight it asserts they share the same shape. The
  `/atomize` route runs a second skeptical judge (`buildFoldJudgeSystemPrompt`)
  that checks each cited Claim actually instances that shape and **restricts
  `derivedFromClaims` to the coherent subset** (narrowing `derivedFromConceptTitles`
  in lockstep). If none cohere the insight collapses to its single best-cited
  Claim — the principle is never deleted, only the over-broad fold is trimmed.
  Unlike the transfer judge it **fails open**: an unverifiable fold is the
  atomizer's honest best guess, so on judge error the Atom keeps its citations.
- **Readability re-lift (Claim → Insight pipeline, stages C+D).** The Atomizer
  reliably *generalizes* (finds the rule) but, asked to also strip jargon in the
  same pass, often leaves raw chemical formulas / acronyms in the wording. After
  generation the `/atomize` route runs a clarity pass (`buildReliftSystemPrompt`,
  domain-general — works for any field, not just materials):
  - **D — pass 1 (always):** an LLM edits *every* Insight to read naturally for a
    non-specialist — removing genuinely obscure terms, but **preferring a brief
    gloss of an established term over stacking several paraphrases** (which is
    what made early rewrites feel forced). It polishes *wording only* — the
    structural abstraction is already done by B. An already-natural Insight is
    returned unchanged.
  - **C — pass 2 (conditional):** `detectRung1Tokens` (code, no LLM) catches any
    chemical formula / acronym D left behind; only those Insights get a second D
    pass. The regex is a cheap residual check, not the primary gate.

  Nothing is silently dropped; a relift failure leaves the original Insight
  intact. Full path: **cluster (A) → decompose→shape(family→form)→abstract→transfer (B) →
  transfer judge → fold judge → readability rewrite (D, all) → residual check (C) →
  fix residuals (D)** — each an explicit, nameable step.
- **Reinforcement — how an existing Insight grows.** Discovery candidates
  are partitioned against existing Insights by embedding similarity
  (`partitionCandidatesByEmbedding`; fail-open on a non-OK response from the
  server, e.g. no embedding model registered). A candidate that duplicates an existing Insight used to be
  dropped outright, losing the link between the new Claims and the
  abstraction they support. Instead the candidate's `derivedFromClaims`
  that the matched Insight does not yet cite are folded into it
  (`reinforceAtomWithClaims`), recorded as a `wiki_reinforce` activity
  with the new Claim ids as `used`. The Insight's body is deliberately
  not rewritten — regeneration stays the way text changes, and a later
  re-lift regenerates from the grown support set.
  **Name-first reinforcement (no candidate needed).** The embedding path above
  only fires when the AI writes a new candidate that lands near an existing
  Insight, so a Claim that restated an existing rule in different words was
  dropped at the door. `/atomize` therefore takes `existingAtoms: {id,title}[]`
  and hands them to the AI with refs (`[a1]`…) via `buildAtomizerSystemPrompt` /
  `buildAtomizerUserMessage`. A bundle Claim that is one more instance of an
  existing Insight's rule is neither written as a new Insight nor discarded: it
  is returned as `reinforcements: [{ atomRef, sourceConceptIds }]`
  (`parseAtomizerReinforcements`; the response carries `reinforcements`). The
  title-only `existingAtomTitles` is still accepted and returns no
  reinforcements (regeneration and the like). A naming is only an offer. A
  separate call (`buildReinforceJudgeSystemPrompt`,
  `POST /api/wiki/judge-atom-reinforcements`) lays the existing Insight's title,
  relationship shape and body next to the Claims to be added and skeptically
  re-selects the ones that really are instances of the rule as written. Same
  topic only, a different kind of effective factor (the Insight would have to
  be rewritten to fit), or the opposite direction (a contradiction) are rejected.
  Only the confirmed Claims are appended to the Insight's `derivedFromClaims`
  (`reinforceAtomWithClaims`, activity `wiki_reinforce` as before, counted as
  *reinforced*). The body is not rewritten; if an added Claim's
  `epistemicStatus` is lower than the Insight's, the Insight's is lowered to
  match (the lowest is inherited, never raised). Failure is fail-closed: a
  failed or empty judgment, or (MCP) an Insight that changed after the review
  task was made, adds nothing. There is no similarity threshold, and Insights in
  the Trash or archive are never reinforced. The embedding path
  (new candidate → similarity → same / contradiction / different) is unchanged.
  Assembly and application live in `wiki-atom-pipeline.ts`
  (`parseAtomizeReinforcements` / `planReinforceJudge` / `applyReinforceVerdicts`),
  shared by the app routes and MCP.
  (Fixed 2026-09-29: this never ran on desktop. "No embedding model
  configured" used to be decided client-side, by `getEmbeddingLLMModel()`
  reading the browser's `localStorage` — empty on desktop, where models
  live server-side, so the check always saw "no model" and returned every
  candidate as `kept` without ever calling `/api/wiki/embed`. It now always
  calls the endpoint and lets the server resolve the model (same shape as
  `embedWikiSections` / `denseWikiSearch`), still falling open — same
  result as before, all candidates `kept` — on a non-OK response such as
  `NO_MODEL_REGISTERED` or `EMBEDDING_MODEL_UNSUPPORTED`.)

**World-model grounding retriever (Phase 2 / PR 2B + 2C).** A separate
lane that scores a knowledge piece against external world knowledge.
**User-triggered by default** (banner button or list-view bulk action),
never on file open; an opt-in setting ("Auto-ground new knowledge",
default OFF) adds a serialized, debounced background sweep that reacts to
new insights (`wikiMetas` changes) and grounds un-checked ones one at a
time (`useAutoGrounding`). PR 2C dropped both domain partitioning and
subject tagging — Graphium is a general-purpose note editor, so a
single KB covers claims from any field (cooking, economics, software,
materials, etc.), and asking the LLM to pick a subject label per entry
hit the same boundary-case problem as domain selection without giving
the retriever or any UI filter something useful to operate on.

Two-layer retrieval:

| Layer | Source | Cost | Updated by |
|---|---|---|---|
| seed KB | `public/grounding-kb/seed.v1.json` (build-bundled, single file) | free | manual curation, PR review |
| cache KB | `appdata` key `grounding-kb-cache` (per-user, single key) | free on hit | LLM-judged results sediment here automatically |
| LLM judge | `POST /api/world-grounding/check` → the default model (Settings → AI) | one model call | called only on KB miss |

`src/features/world-grounding/index.ts → checkValidity` is the facade:
KB lookup first (cheap), miss → LLM judge → sediment back into the
cache layer if the result passes the sedimentation rules
(`kb-cache.ts → isValidForCaching`: 4-value verdict + non-empty
`generatedByModel` + non-empty `claim` / `keywords`). The next check
on a similar claim is served from the cache layer at no LLM cost.

**Auto-upgrade of legacy entries.** A cache hit is served as-is only when
it is web-grounded (`KbEntry.grounded === true`) or a manual seed entry
(`generatedByModel === "manual-curated@v1"`). A *model-sedimented
parametric* entry (judged from memory before web evidence existed) is
treated as a miss and re-grounded once via the web path; on a successful
web-grounded sediment the old entry is removed (`removeFromKbCache`) so it
does not shadow the upgrade. If the re-ground fails (e.g. network down),
the old parametric verdict is kept rather than degrading to an error.

The LLM judge runs in one of two modes, picked per request in
`server/routes/world-grounding.ts`:

- **web-grounded** (whenever evidence can be retrieved): before judging,
  the route gathers evidence and then judges the claim *against that
  evidence* (`buildWebGroundedSystemPrompt`), pre-retrieval — the model
  never drives the search itself. Evidence comes from two layers:
  - **keyless built-in providers, always on** (`services/grounding-providers.ts`):
    Wikipedia full-text search (general) + OpenAlex (scholarly: DOI,
    citation count, abstract). No API key, no hard monthly cap (polite-pool
    style), URLs are verifiable — the default that works out of the box and
    fits the "is this claim known in the literature" question directly.
  - **a connected MCP search tool, on top** (`services/grounding-search.ts →
    findSearchTool` + `runGroundingSearch`): adds broad general-web coverage
    when the operator has configured an MCP Registry (the `CRUCIBLE_API_URL`
    environment variable only; a request-supplied `X-Registry-URL` header is
    ignored on this path):
    one search tool (picked by name) from a Registry server is used, unless
    it is explicitly `destructiveHint: true`. Servers the user adds in
    Settings → AI are not used, except curated search servers: the app sends
    `X-MCP-Servers` (`buildGroundingMcpHeaderValue`,
    `features/settings/mcp-servers-header.ts`) with only enabled **remote**
    servers whose URL matches the curated catalog and whose
    `approvalFreeTools` overlap the catalog's list (only the overlapping
    names are sent), never stdio and never `skipApproval`; no header when
    none qualify. The server trusts a tool via `isTrustedGroundingTool` as
    before (curated `approvalFreeTools` name, readOnlyHint on a "don't ask
    again" server, or an operator Registry server), and `findSearchTool`
    additionally refuses names containing extract / crawl / map / research /
    scrape / fetch, so URL-fetching tools are never picked. One search per check, with the query flattened to one
    line and cut to the first 400 characters. Tool discovery (connect +
    `tools/list`) is capped at 12 seconds and the search at 15; a timeout, a
    thrown error or a result marked `isError` adds no evidence, and the check
    carries on with Wikipedia + OpenAlex.
    Optional.

  The verdict is grounded in real results rather than the model's memory;
  `null` means "searched and found no direct prior art — not a proof of
  novelty" (search cannot prove a negative). Output URLs are constrained to
  the URLs that actually appeared in the evidence
  (`parseWorldGroundingOutput` in `evidence` mode), so a model-invented URL
  is discarded by provenance, not by a domain list. No network existence
  check is needed — the URLs were retrieved seconds ago and may live on any
  domain.
- **parametric** (no evidence gathered — both layers empty/failed, e.g. the
  search APIs are down): the judge answers from its own knowledge and emits
  **no URLs at all** (`parseWorldGroundingOutput` in `none` mode strips every
  `url`; the prompt also instructs text-only citations). A recalled URL/DOI
  is almost always wrong — the high-entropy tail is fabricated and can
  *resolve to an unrelated paper* (observed: opus emitted an Acta Cryst DOI
  whose tail differed from the real one by three characters and resolved to a
  different article). The `ref` citation text is kept so the user can search
  for it; verifiable links come only from the web-grounded path. This is why
  the old hostname-whitelist + network-existence-check (which only proved a
  DOI *resolves*, not that it matches the citation) were removed entirely.

**Recheck when the evidence is off-topic.** The built-in search passes the
claim sentence through as the query, so it can return only unrelated papers.
When the web-grounded judge returns `verdict: null`, the route asks once more
in parametric mode. An `established` / `supported` / `contested` answer is
returned with `grounded: false`; a `weak` or `null` one is discarded and the
original "searched, no match" stands, so a claim that may not be known yet
keeps that signal. A failed recheck also leaves the first result in place, and
an unreadable first reply is not rechecked. A rechecked verdict (`rechecked:
true` in the response) is attached to the note but **not** sedimented: the cache
also answers other claims by keyword, and a cached entry would stop the next
check from searching again.

Any verdict that did not come from evidence carries
`validity.fromModelKnowledge: true` (also when it is later served from the
cache, via `KbEntry.grounded === false`), and the banner and the list say so.
Verdicts saved before the flag existed are recognised by `checkedBy` holding a
model id (`isFromModelKnowledge`).

Web-grounded judgments are surfaced with `checkedBy: "web-search"` and
`KbEntry.grounded: true` (the real model id is still stored as
`generatedByModel` for the cache entry).

The lane is strictly separate from `epistemicStatus` /
`hypothesisStatus` — `attachValidity` never writes those fields. See
[DATA_MODEL.md §3.7](./DATA_MODEL.md) for the contract and
sedimentation rules.

Settings → Grounding data tab lists the merged seed + cache, filters by
verdict and free-text search, and lets the user delete individual
sedimented entries that the model produced (seed entries are read-only
from the UI; editing them requires changing `seed.v1.json` through a
PR).

**Source check — a client-driven verification lane, run manually or
auto-triggered opt-in.** Where world-model grounding asks whether a claim
holds up against outside knowledge, source check asks a narrower
question: does the *source the statement itself cites* actually say
this? It is neither part of ingest nor of lint — it is its own
client-driven pipeline (`src/features/source-check/`), run over
already-existing claims and topics rather than at creation time.
**Insights are never checked** — an insight generalizes across several
claims, so there is no single source text to hold it against.

- **A claim's statement is the whole claim; a topic's statements are its
  citing blocks, matched by exact text — not just by link.** For a claim
  the statement is its title + body and its sources are
  `derivedFromNotes`, unchanged from v1. For a topic
  (`extractTopicStatements` in
  `src/features/source-check/topic-statements.ts`), every body block
  *before* the generated `References` heading (`isGeneratedReferencesHeading`
  in the same file) that cites one or more of the topic's `derivedFromClaims`
  becomes its own statement — the block's plain text with the citation
  stripped — and its sources are the claims that block cites, addressed
  with a synthetic `claim:<wikiId>` id
  (`src/features/source-check/claim-source-id.ts`) that never appears in
  `derivedFromNotes` and is not added to the shared external-source
  prefix list, so lineage, graph, and PROV export readers are unaffected.
  A citation is recognized by the union of four exact-match rules against
  a title → claim-id map built from the `References` rows, never by
  guessing: (a) the block's `knowledgeLinks` entry of `type: "reference"`
  (the original, link-based form); (b) an inline text element that,
  trimmed and stripped of a leading `@`/`🤖`/whitespace, exactly matches a
  References title — needed because a topic body can carry the cited
  claim's title as **plain text with no link**, immediately following the
  sentence it supports; (c) the block's plain text ending in a References
  title, as a fallback for citations merged into a single text run; (d) an
  unresolved `[[claim:<id>]]` token whose id is in `derivedFromClaims`.
  Without rule (b), every topic sentence that cites its source as plain
  trailing text — the common real-world shape — was wrongly recorded as
  "not recorded". A block with no such citation is not checked at all. Two shapes of
  "cannot be checked" are recorded without an LLM call, not silently
  skipped: a claim adopted from a Cmd-K answer
  (`src/features/source-check/ai-answer.ts` detects
  `generatedBy.sessionId` starting with `verb-suggestion-`, since
  `buildVerbSuggestionDocument` in
  `src/features/composer/verb-suggestion-doc.ts` never stores the answer
  text itself, so diffing against the note where it was shown would
  wrongly read as "not in source") resolves straight to
  `missingReason: "ai-answer"`; a claim with an empty `derivedFromNotes`
  or a topic with no citing block resolves to `"not-recorded"`.
- **New-format topics (`wikiMeta.topicMarkdown` present, §3.1b of
  DATA_MODEL.md) are checked in one hop instead of two.**
  `extractSourceTopicStatements` (same file) reads `topicMarkdown`
  directly rather than the built blocks — a `[[source:<id>]]` token
  loses its brackets once it passes through `pushCitation` during block
  conversion, the same reason rule (d) above needs the raw text — and
  turns each non-heading line that carries at least one `[[source:<id>]]`
  citation into a statement, with the citation stripped and its ids used
  as-is. A passage stored in a citation
  (`[[source:<id>|<passage>]]`) is kept on the statement as `passages`.
  When the model returns no quote for a statement, `runSourceCheck` uses
  that passage as the entry's `quote` (and resolves its page or
  paragraph), provided it is found in the source text and the verdict is
  not `not-in-source`. The verdict itself is never changed by it.
  `buildSourceCheckStatements`
  (`src/features/source-check/build-statements.ts`) picks this extractor
  over `extractTopicStatements` whenever `topicMarkdown` is set, and,
  critically, does **not** wrap the resulting ids with `toClaimSourceId`
  — a new-format topic's citations already name a resource id (the same
  id space as `derivedFromNotes`), so `resolveSourceText` resolves them
  directly instead of through the synthetic `claim:` indirection.
- **Retrieving the original text depends on the source kind**
  (`resolveSourceText`, `src/features/source-check/resolve-source-text.ts`):
  a plain-note id re-reads the note's current body, split into per-block
  text so a verified quote can be traced back to one block; `pdf:` /
  `document:` ids re-read the asset's bytes and re-run the **same**
  extractor ingest uses (`pdf-text-extractor`, `extractDocxText`)
  rather than trusting any cached extraction; `claim:` ids (topic sources)
  re-read the cited claim's current title + body the same way a claim
  checks its own text, and resolve to `deleted` if the claim is trashed,
  archived, or gone; `memo:` ids read the capture text directly; `chat:`
  ids carry no reference key back to the conversation that produced them,
  so they resolve to `source-missing` / `no-reference` without attempting
  anything. **`url:` ids always re-fetch** through the existing
  `/api/wiki/fetch-url` path rather than reading a stored copy: the
  `resolveSourceText` contract has a `loadStoredUrlText` slot for a
  stored-original fast path, but the client wiring
  (`src/features/source-check/use-source-check.ts`) has no index from a URL back to the
  note that stored its fetched text (`sourceTextFileId` lives on the
  individual note, not mirrored into `mediaIndex`), so that slot is left
  unset and every `url:` source check re-fetches the URL fresh and
  compares against whatever came back at that moment. None of these
  readers impose their own size limit beyond what the underlying
  extractor already does — note and Word bodies are read in full; a
  PDF is read through the same `pdf-text-extractor` ingest uses, which
  truncates at `MAX_TEXT_CHARS` (80,000 characters), so source check
  sees exactly what ingest would have seen, truncation included.
- **One call judges one source against every statement that cites it,
  claims and topics combined.** `planSourceCheck`
  (`src/features/source-check/plan.ts`) groups the statements being
  checked (built by `buildSourceCheckStatements` /
  `src/features/source-check/build-statements.ts`) by source id — a
  claim's `derivedFromNotes` entry or a topic block's `claim:` id alike
  — so a source shared by several claims, several topic sentences, or
  both ends up in one group. `runSourceCheck`
  (`src/features/source-check/run.ts`) walks the resulting groups a few
  at a time (`SOURCE_CHECK_CONCURRENCY`, 3 — sources are independent, so
  this only changes waiting time, not what gets read; the FAQ lists it)
  — resolving each source's text and then, if any text
  came back, sending it once to `POST /api/wiki/check-sources` with the
  full list of statements that depend on it, `${docId}#${statementId}` as
  each statement's unit id. This mirrors the unit ingest already uses
  (one source, every claim it produced, in one call).
- **A document's result is written only once every statement×source pair
  it has is processed.** If a run is interrupted — the caller aborts, or
  the API degrades partway — a claim, or a topic with even one unprocessed
  statement, is left out of the result entirely rather than being written
  with a partial `entries[]`; `runSourceCheck` reports whether the run was
  `interrupted` so the caller can retry.
- **Quote verification happens on the server before the client ever sees
  it.** `POST /api/wiki/check-sources`
  (`src/server/routes/wiki.ts` → `src/server/services/source-check.ts`)
  builds one prompt per source (the closing `</source-text>` delimiter is
  neutralized against injection from the source text itself), parses the
  model's JSON, and runs `applyQuoteVerification` against the exact source
  text before returning — a `quote` that cannot be found in the
  source (spaces and hyphens left by PDF extraction are ignored, see
  `src/lib/quote-fold.ts`) downgrades `supported` / `contradicted` to `unclear` server-side,
  so the client never has to trust an unverified quote. The response keeps
  the model's original answer in `downgraded`; `runSourceCheck` restores a
  `supported` that was downgraded for having no quote when the passage kept for that sentence is in the
  source and contains every number of the sentence. The client then
  separately maps a verified quote to a `blockId`
  (`findBlockIdForQuote`, `src/features/source-check/quote-match.ts`) when
  it lands inside exactly one note block.
- **The quote's position in the source (`quoteLocation`) is resolved the
  same way, right after `blockId`, from the identical source text —
  never written by the model, and never fed back into the verdict.**
  `resolveQuoteLocation` (same file) normalizes the source text (NFKC,
  whitespace-collapsed, then `quote-fold.ts` — the same rules
  `quoteAppearsInSource` uses server-side) while tracking, for every normalized character, which
  span of the *original* text it came from, so a match found in the
  normalized text can be mapped back to an exact offset range and
  re-verified against the untouched original before being trusted. For a
  `pdf` source it turns that offset into a page number using
  `extractPdfText`'s own `pageStarts` (an array of per-page character
  offsets returned alongside `text`, threaded through
  `resolveSourceText`'s `ResolvedSourceText.pageStarts`); for a
  `document` (Word) source it counts blank-line-separated paragraphs
  instead. Either way, a location is written only when every occurrence
  of the quote in the source resolves to the same page (or paragraph) —
  the same text appearing twice at different positions leaves
  `quoteLocation` unset rather than guessed, exactly like `blockId`.
- **Model and degrade.** The route resolves a model the same way full
  lint does — the base model (v0.125; before that the
  chat-synthesis slot) — and responds `{ result: null, code }` when no
  model is registered or the call fails. Unlike world-grounding, which can
  degrade a single item to a `checkedAt`-only record, `SourceCheckVerdict`
  has no "could not judge" value it would be safe to persist, so
  `runSourceCheck` treats a degrade as a reason to stop the whole run
  rather than write a wrong verdict.
- **Body-rewriting stages drop stale results.** `mergeIntoWikiDocument`,
  `rewriteAndMerge`, and `rebuildSourceBackedWikiDocument`
  (§3.3 above, `src/features/wiki/wiki-service.ts`) all replace
  `pages[0].blocks`, so each clears any existing `sourceCheck` rather than
  let a judgment outlive the text it was checked against — which also
  means a body-rewriting ingest makes the document eligible for automatic
  source check again (below), since "no result" is exactly the trigger
  condition. See [DATA_MODEL.md §3.8](./DATA_MODEL.md) for the
  `sourceCheck` schema, the verdict-aggregation and quote rules, and the
  `WikiMetaSummary` mirror. The mirror also carries `derivedFromNotes` so that
  `buildWikiSnapshots` can fall back to it when the document cache has no entry
  (e.g. a page written by a separate process such as the MCP server) instead of
  reporting zero sources and flagging the page as orphaned.
- Each run logs to `wiki-log` under the `source-check` event type.
- **Automatic source check is opt-in and event-driven, off by default.**
  `useAutoSourceCheck`
  (`src/features/source-check/use-auto-source-check.ts`) mirrors
  `useAutoGrounding`'s shape: it reacts to changes in `wikiMetas` rather
  than polling, picks the first claim or topic whose
  `WikiMetaSummary.sourceCheckVerdict` mirror is absent
  (`pickNextUncheckedSource`), and checks it through the same `runOne`
  path a manual single check uses, one source call at a time. It never
  runs while a manual single or batch check is already running — `runOne`
  shares the same `runningRef` exclusion guard, so the hook only needs to
  skip its own scheduling while `busy`. A hard failure (the check call
  rejects) is remembered for the session so the hook does not hot-loop
  retrying the same id; a successful check naturally drops out of the
  pick list once `sourceCheckVerdict` is set. The toggle is
  `ExperimentalSettings.autoSourceCheck` (`src/features/settings/store.ts`),
  placed directly under the auto-grounding toggle in Settings → AI → World
  grounding, off by default like `autoGrounding`.
- **The upkeep view groups Check and Source check as tabs, and keeps a
  needs-review list instead of hiding anything.** `WikiLintView.tsx`
  renders `wikiLint.tabs.check` (the existing Quick/Full lint) and
  `wikiLint.tabs.sourceCheck` (`SourceCheckLintSection.tsx`, the
  target/scope/plan/run flow above) as two tabs under one "Knowledge
  upkeep" header (sidebar label "Upkeep"); both share the same centered
  start state. Claims and topics whose latest verdict is `contradicted`
  or `not-in-source` are **never removed from the Knowledge list
  automatically** — an AI verdict can be wrong, the app promises no hidden
  filters (see the FAQ), and a hidden claim would still silently feed
  topics and chat. Instead `buildNeedsReviewList`
  (`src/features/source-check/needs-review.ts`, a pure function over the
  same `WikiMetaSummary` mirror) orders them contradicted-first, then
  not-in-source, and `SourceCheckReviewList.tsx` renders that as a
  standing panel in the Upkeep tab (folded under the items worth a look) with per-row **open**,
  **confirm** (dismiss), **archive**, and **re-check**, plus a checkbox
  multi-select **bulk archive**. Archiving here is the same reversible
  archive as everywhere else, so what disappears from the list is always
  a decision the user made, not one the verdict made for them.
  **Tidy up for me** also runs the Source check (the former separate
  auto-fix button of the source-check section is folded into it); the
  AI acts on verdicts only when a person presses it. After the lint
  fixes it checks everything unchecked or edited since its last check
  (scope `unchecked-or-stale`), then `collectSourceCheckFixTargets` /
  `planSourceCheckFixes` (`src/features/source-check/auto-fix.ts`) take
  every needs-review page the user has not confirmed. A page with at
  least one statement no source backs (`hasUnbackedStatement`) is fixed
  by kind: a Claim is archived (one claim per page, so a claim no
  source backs has nothing left to keep); a Topic or Answer gets a
  `revise` step — one `reconcile` call that carries the unbacked
  statements (`buildUnbacked`, `ReconcileInput.unbacked`: the statement
  text, whether a source contradicts it or no source has it, and the
  checked sources with their quotes), and the reconciler rewrites a
  contradicted statement to what its source says and removes one found
  in no source, touching nothing else — never a rebuild from sources,
  which on a long PDF meant dozens of per-window `revise-topic` calls
  (2026-11-05: 130 such Topics made one Tidy up run take hours). A
  sentence that is only "not in source" while another of its sources
  came back unclear or unavailable is left out of `unbacked` (that
  source may well say it). Before deciding, `recheckUndecided`
  (`use-source-check.ts`) judges just those sentences against just the
  undecided sources again — one call per source — and `mergeRecheck`
  (`src/features/source-check/recheck.ts`) puts the new entries into the
  saved profile. `decideRevision` then picks the fix; a sentence that is
  still undecided leaves the page body alone and the page in the
  needs-review list, recorded as a `recheck`. If the body changed since
  the check, the whole page is checked instead. Only profiles that do not
  record which sentence was judged (pre-v1.1) fall back to
  `regenerateWikiById`, recorded as a rebuild; a Summary is still
  regenerated from its single source (one call). Each is checked again
  afterward. A statement that
  one source supports and another contradicts is a disagreement between
  sources: the page is rewritten through the same `reconcile` operation
  so both sides appear with their sources (under `## Disagreements &
  open questions` for Topics, Answers and Summaries, inside the body for
  Claims and Insights), then checked again. Each fix is its own
  operation inside the one run, so any of them can be undone from the
  Upkeep history tab. Every stage can be interrupted: `runAutoUpkeep`
  owns one `AbortController`, registered in `ingestAbortRef` (so the
  toast's stop button aborts the same controller as the panel's Stop
  button) and forwarded to the source check (`cancelLintRun`), to
  `regenerateWikiById` and to `reconcileWikiById`. Interrupting skips
  every step that would follow, and a step cut off midway is not counted
  as a failure. A rebuild cut off midway passes `discardOnAbort`, so the
  partial body is not saved. Pages that
  still disagree after the rewrite stay in the needs-review list. The
  target/scope/plan flow is kept folded as **Check against sources yourself**
  in the Upkeep tab. The
  Knowledge list itself gets an off-by-default **Needs review only**
  filter (`WikiListView.tsx`, backed by the same `isNeedsReviewVerdict`
  predicate) for claims and topics.

**Idea authoring (Cmd-K Composer).** Ideas are produced through the
Cmd-K Composer flow rather than a server-side pipeline. The user
selects the Insights they want to weave, builds a citation note, and
invokes the LLM with that as the search-space constraint. The neck of
the hourglass is human-driven; the server-side pipeline handles only
Notes → Claims → Insights.

The relationship between Notes, Claims, Insights, and Ideas is described
philosophically in [CONCEPT.md §5](./CONCEPT.md#5-the-hourglass-where-portable-knowledge-is-born).

**Epistemic provenance (Phase η).** Every Claim and every Insight carries an
`epistemicStatus` (`speculation` / `interpretation` / `observation` /
`established`, low → high). The Ingester sets the Claim's status from the
note's linguistic surface (hedge markers → `speculation`, measurement language
without mechanism → `observation`, textbook framing → `established`). The
Atomizer then propagates the **lowest** status from a candidate Insight's
source Claims to the Insight itself — a structural rule, not a judgment call,
so a single `speculation` Claim cannot launder itself into an `established`
Insight by sharing a pattern with two `observation` Claims. Together these
rules let the knowledge layer absorb casual musings (the "maybe this is
true" half of a notebook) without contaminating the layers above.

**Toulmin extension (Phase γ).** The Knowledge Layer adds the three Toulmin
(1958) elements that were previously absent: **Rebuttal**, **Backing**, and
**Modal qualifier**.

- **Rebuttal** (`rebuttalConditions[]`) names the boundary conditions under
  which a Claim breaks down ("works except when temperature exceeds the
  decomposition point", "only holds while the user count stays below the
  inflection"). It is extracted at the Claim layer by the Ingester from the
  note's own "ただし〜" / "except when" phrasing, and the Atomizer **only**
  propagates it to the Insight layer when 2+ source Claims share a rebuttal
  on the same axis — a single Claim's boundary stays at the Claim layer.
- **Backing** (`backing[]`) grounds the Warrant (the inferential rule the
  Claim is leaning on) in a textbook principle, external paper, or another
  internal Claim. It stays at the Claim layer only — Insights are
  context-stripped, so the original Claim's Warrant no longer applies.
- **Modal qualifier** (`modalQualifier`) records the user's expressed
  certainty about a Claim (`necessarily` / `probably` / `possibly` /
  `rarely`), distinct from the system's `confidence` score and from
  `epistemicStatus`. Like backing, it is Claim-only — once the Insight
  factors out a recurring pattern, the original speaker's hedging no longer
  attaches.

The schema mirror is on `NoteIndexEntry.{rebuttalConditions, backing,
modalQualifier}`, added in `INDEX_SCHEMA_VERSION = 16` (the current
version and its history: [DATA_MODEL.md §5.1](DATA_MODEL.md)).

**Frames: decision / rule / observation.** On top of the semantic types, the
Claim layer carries a small structure for the four kinds of field thought
(observation, interpretation, rule, decision). Field definitions and the
quote-verification rule are in [DATA_MODEL.md §3.9](DATA_MODEL.md).

- **One call.** The Ingester emits `statementForm` (`instance` / `general`) and
  the three frames (`decisionFrame`, `ruleFrame`, `observationFrame`) in the
  same LLM call as the Claim itself; the note stays free text.
- **Verified against the source.** The parser matches every quoted field
  against `noteContent` (normalized, substring, per source) and drops what it
  cannot find. The Claim is kept; only the unverifiable structure is dropped,
  and the count returns as `droppedFrames` for the toast.
- **Numeric values.** After verification, `splitNumericText` (`frame-number.ts`) mechanically splits plain "number + unit" strings into a numeric `value`; ambiguous text stays a string (see DATA_MODEL.md §3.9).
- **State values.** After the numeric split, `splitStateText` (`frame-state.ts`) reduces plain Japanese state phrases to a stem plus `present` / `absent` (stem stays a substring of the original; ambiguous text is left as is; see DATA_MODEL.md §3.9).
- **Two-pass id resolution.** The LLM refers to sibling Claims by title. The
  save loop resolves title → id in a second pass, after all ids of the
  extraction are fixed (`createdWikiIds` / `createdWikiTitles`); note and
  material/chat ingest loops share one helper.
- **Human fields survive.** `mergeFrame` is the single function that replaces
  frames on regenerate, merge and backfill, so `confirmed` frames, `asterism`
  and outcome fields are not lost to a re-extraction.
- **Backfill.** `POST /api/wiki/frames` fills frames on existing decision and
  principle-level Claims. Flow: Claims list "..." menu ("Rebuild claim structure") -> confirmation dialog (count,
  model) -> one Claim at a time (sources read through `resolveSourceText` with a
  per-run cache; each source cut at 40,000 chars and reported in
  `truncatedSources`) -> version (`frame_backfill`, forced) -> `mergeFrame` ->
  save without `activityType` -> progress in the ingest toast, then a result
  dialog opened from the completion toast's "Details" button or later from "View
  last result" in the same menu (skipped with reasons, cut sources, failures).
  A Claim open in the editor is skipped (`open-in-editor`) because the editor's
  autosave would drop the new frame. Trashed and archived
  Claims are not touched; each Claim is re-read just before saving. The body is never
  rewritten and nothing runs automatically. A decision frame whose trigger was
  resolved against sibling Claims is marked `inferred`. See [DATA_MODEL.md §3.9](DATA_MODEL.md).
- **Rationale prompt.** When a decision Claim has `rationale: null` and a
  regular-note source, the ingest toast (note, material and chat paths) offers
  "Write the reason", which opens `DecisionRationalePrompt`. The one-line answer
  is appended as a paragraph at the end of the source note (through the editor if
  that note is active, otherwise load, append and save) and, in the same step,
  written verbatim to `decisionFrame.rationale` after a forced `frame_backfill`
  version (`rationale-write.ts`), marked `rationaleBy: "human"` (`reviewState` is
  left as it was; `mergeFrame` keeps a human reason). Submissions to one note are
  serialized, and a paragraph already appended is not appended twice on resubmit.
  No LLM is involved, so the quote rule holds by construction. See [DATA_MODEL.md §3.9](DATA_MODEL.md).
- **Asterism receiving slots (opt-in).** Graphium and Asterism are independent, so
  everything below is gated by `features.asterism` (Settings → AI,
  off by default, also for existing users); when off, the Settings section, the Claim
  page block, the export menu item and the type assignment are disabled and data
  already written stays. Settings → AI holds `asterism { vocabBaseIri,
  typeSlugs }` (default: Asterism's recommended values, changeable under "Advanced settings"; Graphium keeps no vocabulary of its own).
  `applyAsterismDefaults` (`asterism-link.ts`) assigns `wikiMeta.asterism.typeSlug`
  on new Claims, backfill and regenerate (after `mergeFrame`), marking it
  `typeSlugBy: "auto"`; a person's `"human"` value is kept. Changing Settings
  does not rewrite existing Claims; regenerating a Claim (or backfilling a frame-less decision) recomputes it.
  `evidenceIris` is entered on the Claim page. See [DATA_MODEL.md §3.9](DATA_MODEL.md).
- **Export to Asterism (implemented, flat JSON bundle).** Asterism ingests only
  declarative flat data and takes one kind per file, so Claims are written as a
  bundle: `judgments.json` / `rules.json` / `observations.json` /
  `interpretations.json` (/ `untyped.json`) plus one-row-per-term child files
  `rule_terms.json`, `observation_terms.json` and `observation_condition_terms.json` (the observation's conditions), tied to the parent by its `iri`
  (`asterism-export.ts`, pure and shared with the MCP tool
  `export_asterism_claims`). References and evidence are arrays of full IRIs
  (`claimBaseIri + id`), so `claimBaseIri` is required. Terms are expanded to full
  IRIs; `mechanism` and `span` are not written. Asterism takes individual
  `.json` files, not ZIP, so the app writes each file separately under its fixed name
  (web: one `downloadBlob` per file; desktop: one save dialog per file, stopping on
  cancel). `claimBaseIri` defaults to `https://kumagallium.github.io/Graphium/claim/`.
  Entry points: the "Export for Asterism" item of the Claim list "..." menu (also
  without AI, only while linking is on) and the MCP tool. The
  PROV-JSON-LD export is separate and unchanged. A Claim or Topic whose sources
  include a `conversation:` id is left out of the export
  (`hasConversationSource` in `asterism-export.ts`, skip reason
  `conversation-source`), because a conversation carries the person's own
  judgments and names as they were said. See
  [DATA_MODEL.md §3.9](DATA_MODEL.md).

**Maintenance operations a person starts are recorded and can be
undone.** The module `src/features/knowledge-maintenance/` wraps the
human-initiated maintenance operations — topic and Insight merges,
rebuild from sources (Regenerate), archive from Upkeep, and version restore (and undo itself); the retired Organize topics action is no longer started, and its past runs remain as data — in a *run*
made of *operations* (one per kept page for a merge, one per page for a
rebuild, one for a whole bulk archive). The existing logic is not
changed; the call site passes a recording save / trash / archive function
(`beginMaintenanceRun` → `beginOperation` → `op.save` / `op.trash` / …,
`recorder.ts`) in place of the plain one, and `applyTopicMerges` gets an
optional `groupScope` so each merge group uses its own operation.

- **The copy is taken right before each save**, not at the start of the
  operation (a rebuild waits on the LLM, during which the page may be
  edited): under a per-page lock (`page-lock.ts`), open editors are
  flushed (`flushPeekSaves`), the page is re-read from storage, the copy
  and the run metadata are written, and only then is the page saved. If
  the copy cannot be written the save does not happen. A save that
  reports "busy" is retried a few times, then thrown, so a merge never
  moves the absorbed side after a save that did not land.
- **Out of scope** (not recorded): revisions made by ingest, the
  automatic archive of mechanically empty pages, source-check and
  world-grounding result writes, Insight discovery (including
  reinforcement), and single-page trash from a list or banner (the trash
  screen restores it).
- **A newer operation blocks an older one.** An operation cannot be undone
  while a newer, not-undone operation involves the same page; the UI names
  the blocker. State ("undone", "partially undone") is derived from the
  loaded runs and never written back, so undoing an undo needs no
  bookkeeping on the original run (`run-format.ts`, `undo.ts`).
- An undo writes the copy back under the same lock, records a
  `maintenance_undo` revision, restores index flags only where they still
  hold the value the operation set, and re-embeds the pages. Open editors
  are then refreshed: the main editor is reopened on the restored page;
  a side peek is swapped through `applyExternalDoc` (see "Unsaved
  edits"), but it refuses while it has unsaved edits, a save in flight or
  is still loading, and then a notice asks the user to reopen the page.
  Undo is itself recorded and undoable.
- **Entry points.** The notice that follows an operation (and the notice
  that reports an undo) carries **Undo** and disappears after a few
  seconds; the Upkeep history tab of the Upkeep view lists the operations
  (`WikiLintView`); the history panel of a Knowledge page lists the ones
  that involved that page (`DocumentProvenancePanel`). The Log view
  (`WikiLogView`) is read-only and only shows the `wikiLog` entries. Both lists use
  `MaintenanceRunList` and share the hook's `listBinding`. Merges,
  regenerate, archive, version restore and undo also write a `wikiLog`
  entry (`merge` / `regenerate` / `archive` / `restore` / `undo`) with the
  `runId` and `operationIds` in `detail`.
- Records live in app data (`maint-run-*` / `maint-copy-*`, format in
  [DATA_MODEL.md §2.4](DATA_MODEL.md)) and expire after 365 days. A
  provider without the four app-data methods records nothing; the
  operations still run as before. The recording is a safety net, not a
  new automation: nothing here runs without a person starting it.

**Empirical quality control.** The Wiki pipeline's discovery quality is
regression-tested by `bench/` (corpus + ground-truth + adversarial probes +
metrics). Each roadmap phase declares which metrics it must improve;
`pnpm bench:compare main` is required on every PR that touches the
ingester / atomizer / linter. See the README's "Knowledge
Layer benchmark" section and [BENCHMARK.md](BENCHMARK.md) for the metric
definitions, corpus rationale, and merge rules.

### 3.4 Storage layer

A single interface (`src/lib/storage/types.ts`) abstracts where notes
live. Three providers ship today:

| Provider | Where notes live | Used in |
|---|---|---|
| **`local`** | Browser IndexedDB | Web (PWA) |
| **`filesystem`** | OPFS (browser) or native FS via Tauri | Desktop |
| **`server-fs`** | Filesystem on the Node server | Self-hosted (Docker) |

The provider is selected at runtime by `src/lib/storage/registry.ts` and
exposed via the `useStorage()` React hook.

Uploading a material goes through one funnel (`handleUploadAsset` in
`src/hooks/use-file-manager.ts`), which hashes the bytes before handing them
to the provider and reuses an existing material when the hash already
appears in the media index. Materials are meant to be one artefact used from
many notes — the notes that use one are tracked on the entry itself — so a
second copy of the same bytes only splits its OCR text, its annotations and
its usage list in two. Materials registered before hashing existed get their
hash filled in by a background pass after sign-in, one at a time, so an
interrupted run simply resumes. Details in `src/features/asset-browser/dedupe.ts`.

**AI conversations as materials.** A conversation with an AI coding tool
can be kept as a material of type `"conversation"` (DATA_MODEL.md §2.7).
On the desktop app the bring-in sheet has an **AI conversations** section for
it; the web build shows one line saying it is available in the desktop app.

```
record files ──► reader ──► ConversationMaterial ──► importConversations ──► media index entry
(tool-specific)  (per tool)  (common shape)          (one per conversation)   + stored text
      ▲                            │
      └── sidecar route ◄── bring-in sheet (choose working folders)
```

- **Common shape** (`src/lib/conversation/types.ts`). `ConversationMaterial`
  is what every reader produces: provider, session id, working folder, time
  range, and the turns — the user's lines verbatim, the AI's reply before
  each line as an excerpt, with the model that wrote it when the record names
  one (`message.model`; `<synthetic>` and malformed names are dropped). Adding another tool means writing another reader;
  nothing downstream changes.
- **Reader for Claude Code** (`src/lib/conversation/claude-code-reader.ts`).
  A pure function over the lines of a session record (JSONL). The record
  format is not a published contract, so unknown or broken lines are skipped.
  It is fed one line at a time because a single record can be tens of
  megabytes. The rules for telling the user's own lines from inserted text
  are in DATA_MODEL.md §2.7.
- **Stored text and listing** (`src/lib/conversation/render.ts`).
  `renderConversationBody` builds the text that is saved,
  `summarizeWorkdirs` groups conversations by working folder (count, how
  much the user wrote, time range, how many have no line from the user).
- **Reading the record files** (`src/server/services/claude-code-sessions.ts`,
  Node only). Read-only access to `~/.claude/projects` (or
  `CLAUDE_CONFIG_DIR`): list the folders, list the session files, read one
  session, summarise per working folder. See §6.1 for how names are checked.
  It streams each file and skips lines over 32 MB.
- **Route** (`src/server/routes/conversations.ts`, mounted at
  `/api/conversations`, not on Vercel). Two `POST` endpoints, answered only
  by the desktop sidecar (`GRAPHIUM_DESKTOP=1`; anything else gets `404`
  `NOT_AVAILABLE`, because on a self-hosted server the records would be the
  server's own). `claude-code/workdirs` returns the per-folder summary and,
  for each folder, the names (`dirName`, `fileName`) of the conversations that
  have a message from the user; the full scan behind it is shared between
  concurrent requests and remembered for 30 seconds. `claude-code/read` takes
  up to 50 of those name pairs and returns the common shape for each.
- **Screen** (`src/features/intake/`, `src/features/conversation-import/`).
  `IntakeModal` gets tabs (**Files** / **AI conversations**,
  `IntakeSectionTabs`). `useConversationIntake` loads the folder list when
  the section is opened (a `404` or a failed fetch means "not available"),
  keeps the selection, then reads the chosen conversations 20 at a time and
  hands each batch to `importConversations`. Conversations with no message
  from the user are listed apart and not brought in. The report shows how
  many were new, updated, unchanged and failed, and links to Materials.
- **Reading one** (`src/features/asset-browser/ConversationPreview.tsx`,
  `conversation-body.ts`). Materials has an **AI conversations** type; the
  preview loads the stored text, splits it into the lead, date headings and
  turns, and renders them as plain React text (never as HTML or Markdown),
  with the AI's lines in a muted colour. A conversation material has no file,
  so download and sharing are not offered for it.
- **Finding one** (`src/features/lexical-search/conversation-chunks.ts`). The
  turns of the stored text go into the lexical index, without the lead and the
  speaker labels, which every conversation shares. `⌘K`, the search box of
  the AI conversations list and the MCP `search_media` tool find a conversation
  by what was said. The chunks use the `alt` chunk id prefix, so the in-app AI
  chat does not receive them as context: a conversation reaches a model only
  when the user asks for it. To keep the restored index small, only the newest
  conversations up to `CONVERSATION_SEARCH_MAX_BODY_CHARS` (10 million
  characters of stored text) are indexed; older ones are still found by name.
  Measured on JavaScriptCore on 2026-11-19, 1.95 million characters
  (353 conversations) added about 66 MB of live memory to a restored index
  and took the median search from 0.3 ms to 0.9 ms.
- **Bringing in** (`src/features/conversation-import/import-conversations.ts`).
  `importConversations` saves each text with `saveMediaText` and then writes
  the media index once. The material id is derived from provider and session
  id, so a second run replaces instead of adding; an unchanged conversation is
  not written again unless its stored text has gone missing. If the index
  cannot be saved, the texts of conversations that were new in that run are
  removed again, so no text is left on disk without an entry to delete it
  from. **Bringing in never calls an AI.** Turning a conversation into
  Knowledge is a separate step the user starts, and it has three entry points:
  - The final screen of the bring-in sheet offers **Add all to knowledge**
    (`ConversationIngestOffer`, candidates from `conversationIngestCandidates`
    in `ingest-candidates.ts`). A candidate is a conversation with at least
    300 characters of the user's own lines
    (`CONVERSATION_CANDIDATE_MIN_OWN_CHARS`). A conversation that is new or has
    grown in this run is a candidate; an unchanged one is a candidate only
    while it has no Knowledge yet. The estimate shown is 70,000–90,000
    tokens per conversation (`CONVERSATION_INGEST_TOKENS_PER_SESSION`).
    Nothing calls an AI until the button is pressed, and when every candidate
    already has Knowledge the offer line is not shown.
  - The **AI conversations** list in Materials: the menu of one conversation,
    or a multiple selection. The 300-character condition does not apply here.
  - The MCP tools `start_claim_task` and `start_topic_task` accept a
    `conversation:<fileId>` id (`src/mcp/claim-source.ts`). `start_procedure_task`
    still refuses it.

  The stored text is read with `loadMediaText` and turned into the ingest input by
  `buildConversationIngestInput` (`ingestFromConversation`). At most 80,000
  characters of one conversation go to claim extraction
  (`capForSingleCall`). For a conversation source only, the claim extraction prompt gets
  `CONVERSATION_SOURCE_BLOCK` (`src/server/services/wiki-ingester.ts`): harvest
  the points that come from the user's own lines first, and write a point whose
  only ground is an AI line as the AI's assessment, kept apart from the user's
  points. The measurement is in `manual/evaluations/ai-conversation-claims.md`.
  "Unchanged since last time" for a conversation compares against the time its
  text was last replaced (`conversation.importedAt`), because a conversation
  keeps growing. Source check runs against the stored text, and the source list
  of a Claim or Topic opens the original conversation.
- **Source id.** `conversation:<fileId>` (`external-source.ts`). Source
  check, the MCP's `get_source_text` and the graph views resolve it to the
  stored text and the material. It is a separate prefix from `chat:`, which
  marks Knowledge made from an in-app AI chat and carries no way back to the
  text.

**Strict app data read.** `readAppData` returns `null` both for a
missing key and for a failed read. `readAppDataStrict(key)` (optional,
implemented by all three providers) returns `null` only for a missing
key and throws otherwise. The AI handling marks (DATA_MODEL.md §5.5) are
read with it, because treating an unreadable marks file as "no marks"
would hand left-out sources to AI.

**App data listing and deletion.** Besides `readAppData` / `writeAppData`,
providers can implement `listAppDataKeys(prefix)` and `deleteAppData(key)`
(both optional), used to expire records such as the `maint-*` undo copies.
`local` scans / deletes the `__app__`-prefixed IndexedDB keys, `filesystem`
calls the Tauri commands `list_app_data_keys` / `delete_app_data`, and
`server-fs` calls `GET /api/storage/appdata?prefix=…` and
`DELETE /api/storage/appdata/:key` (authenticated). All of them accept only
`^[A-Za-z0-9_-]{1,200}$` for keys and prefixes (non-empty prefix), so
existing `:`-containing keys are out of reach. Deletion is a real
removal — the Tauri command does not move the file to the OS trash — and
a missing key is not an error. See
[DATA_MODEL.md §6.1](DATA_MODEL.md).

A separate **shared storage** subsystem (`src/lib/storage/shared/`)
handles content addressed by hash for the Library / Fork features
(see §5).

#### Unsaved edits

Editors (the main editor and the side peek) autosave three seconds after
the last keystroke. Anything typed inside that window has to be written out
when the editor goes away. Two mechanisms keep writes to the same note in
order:

- A **per-note queue** (`src/lib/peek-save-queue.ts`) carries every save of
  the side peek and every flush of the main editor (unmount, "open the same
  note elsewhere", quit, hidden tab).
- The main editor's regular autosave does **not** go through that queue. It
  is ordered inside the editor instead (`src/hooks/use-auto-save.ts`): the
  editor counts its writes in progress, including its own flushes while it
  stays open, and an autosave starts only after the earlier ones have
  finished. A flush in turn waits for the autosaves in progress.

A side peek can also be told that its page was rewritten from outside:
`LivePeek.applyExternalDoc(doc)` (`src/lib/peek-save-queue.ts`) swaps the
editor's content for `doc` without marking it unsaved or writing, so the
next autosave cannot overwrite the external change. It returns `false`
when it cannot swap safely; the main editor has no such hook and is
reopened by the caller. Maintenance undo is the only caller today.

What is not ordered: a regular autosave of the main editor against a save
of a side peek that has the same note open at the same time. Quitting
handles that case (the peek waits for the main editor's write); ordinary
editing in both at once does not.

Opening a note restores its saved annotations (labels, links, table
metadata, inline media labels, block alignment, OCR text) into stores that
always create a fresh reference, even when the data is empty. Nothing
distinguishes that restore from a real edit, so every open used to arm the
autosave timer and write the file a few seconds later — bumping
`modifiedAt` with no content change. Both editors now compare the note
they are about to write against the note as it last existed at the save
target (`src/features/note-save/saved-form.ts`, `buildSavedForm`), and skip
the write, the note-index update, the media `usedIn` sync, and the title
propagation when the two are equal. The comparison ignores only the fields
that change purely because a save happened — `modifiedAt` and
`documentProvenance.revisions[].driveRevisionId` (filled in asynchronously
after a successful save) — everything else the document carries is
compared. The same comparison also gates the "mark unsaved" effects that
watch those stores, so opening a note does not show "Unsaved" for a few
seconds either.

The body is the one part the comparison does not take from the file as it
is. The editor rewrites the blocks it loads into its own form: a note made
outside the app (the MCP server, the save-to-graphium script) may carry a
table in the short form (cells as bare arrays, no `props`, no
`columnWidths`), which the editor expands, and the first read of the body
gives each table row its identity. Compared against the file, that looks
like an edit, so opening such a note wrote it and bumped `modifiedAt`. Each
editor therefore reads the body once, when the editor instance becomes
ready (before the user can type), and builds the reference form from the
opened note with that body in place of the file's
(`buildOpenedForm`). It never re-reads the body later: a later read could
fold an unsaved edit into the reference, and that edit would then not be
written. Giving the rows their identity during that read updates the
blocks, and the editor reports a change synchronously; a change reported
while the reference is being built is not an edit, so it does not mark the
note "Unsaved". The editor's form reaches the file with the next real edit.
The MCP server and the script now write tables in the editor's full form
as well.

"Everything else" includes fields this build does not know (a newer build
or another tool wrote them) and pages after the first, which neither
editor shows. The main editor builds the note from its own state, so
without them its note would differ from the stored one, the comparison
would report a change on every open, and the autosave would write the
note back without them. Both editors therefore end their build step by
copying those fields and pages from the note as it was loaded
(`carryUnknownFields`, `src/lib/document-unknown-fields.ts`): the
comparison stays equal on open, and a real save keeps them. The same step
keeps a `version` that is above the build's own, for the same reason.
Shared copies are the opposite case and leave the unknown fields and the
extra pages out (DATA_MODEL §7.1 and §8, "Fields a build does not know").

| When the editor goes away | What writes the edits | Guaranteed? |
|---|---|---|
| Closing a peek, switching notes, unmounting | The editor itself, in its layout-effect cleanup | Yes |
| Opening the same note somewhere else | The opener asks the live editor to flush, then waits for the queue | Yes |
| Desktop: closing the window, or the app relaunching itself after applying an update (macOS only, via `relaunch_via_launchd`) | `app-close-requested` handler (`src/lib/flush-on-exit.ts`) | Yes, up to a time limit |
| Desktop: **Restart now** for an update prepared in the background | `updater.ts` calls `flushEditorsBeforeExit`, then relaunches; the update is applied by the next process, which has no edits yet | Yes, up to a time limit |
| Desktop: applying an update, on either OS | `updater.ts`'s `install()` calls `flushEditorsBeforeExit` right before `update.install()`, before the installer can end the process | Yes, up to a time limit |
| Desktop: the OS ending the app (macOS Dock "Quit", log out, shut down; Windows log off, shut down, Task Manager "End task") | Nothing — the app never sees the request | No, edits since the last autosave are lost |
| Web: closing the tab, reloading | `pagehide` / `visibilitychange` start the write; `beforeunload` holds the page | Only while the confirmation is shown |

On the desktop, Rust hooks a single event: `WindowEvent::CloseRequested` on
the main window. It intercepts that close request and waits for the
frontend's `shutdown_ack`. The frontend flushes every open editor first
(at most 5 s), then stops the sidecar (at most 2 s), then acknowledges. The
flush comes before the sidecar stop because a storage provider may write
through the sidecar. Rust force-exits after 10 s (`CLOSE_FAILSAFE_SECS`) if
no acknowledgement arrives, so a storage location that never answers cannot
keep the app from quitting; that limit must stay longer than the two
frontend limits combined. On macOS, the app's own relaunch after an update
(`relaunch_via_launchd`) reuses this exact path — it closes the window
instead of calling `app.exit()` directly, so the same flush happens again.
That command is macOS-only (`#[cfg(target_os = "macos")]`); on Windows,
`update.install()` never returns — the updater plugin ends the process with
`std::process::exit(0)` as soon as the installer launches, before the
frontend's relaunch call runs, so this second flush never happens there.
Both OSes are still covered, though: `updater.ts`'s `install()` calls
`flushEditorsBeforeExit` once, right before `update.install()`, so the
write is started (and, up to the same 5 s limit, waited for) while the app
process is still alive on either OS — on Windows that is the only
opportunity, since neither `CloseRequested` nor the relaunch call ever
runs for a self-update.

`CloseRequested` only fires for a window-level close request. The app does
not currently intercept `RunEvent` at the `.run()` call, and its menu has no
`Quit` item (the File menu offers only "Close Window", with no `Cmd+Q`
accelerator registered). When the OS itself ends the process — the Dock's
"Quit" command, logging out, shutting down, or Windows' log off / shut down
/ Task Manager "End task" — none of that goes through `CloseRequested`, so
whatever was typed since the last three-second autosave is not written out.

On the web there is no way to wait. A browser does not promise that an
asynchronous write started in `pagehide` finishes: an IndexedDB transaction
usually completes, a `fetch` to the server or to Drive may be cut off, and
the write may not even have started because the revision record is computed
asynchronously before it. So when unsaved edits or a write in progress
remain, Graphium asks the browser for its "leave site?" confirmation and
starts the write at the same moment. With nothing unsaved, no confirmation
appears. Hiding the tab also starts the write, which only moves the
three-second autosave earlier.

#### Mention rename propagation and open editors

An `@`-mention's label is a snapshot of the target note's title at
insertion time (see §3.2 / DATA_MODEL.md §2.2). Renaming a note walks the
referring notes found via the note index's `outgoingLinks` and rewrites
that snapshot to the new title (`propagateMentionRename` in
`src/hooks/use-file-manager.ts`).

For each referring note, the same per-note queue registry that orders
saves (`src/lib/peek-save-queue.ts`) also tells `propagateMentionRename`
whether that note is currently open — in the main editor, or in a side
peek, regardless of where the peek was opened from (attached to the main
editor, from a list, or from the asset gallery). If it is open,
`propagateMentionRename` asks that editor to rewrite the label in place
(`applyMentionRenameToLiveEditor` in `src/features/block-link/mention-rename.ts`)
and does **not** write the file directly — the editor's own regular
autosave persists the change once it fires. Writing the file directly
while the note is open would be undone by that autosave a few seconds
later, since the open editor still holds the old label. Only when no open
editor is found (or the open editor could not locate the mentioned block,
e.g. its content has not finished loading) does `propagateMentionRename`
fall back to writing the file, after waiting for any save already in
flight for that note. That direct write keeps the referring note's
`modifiedAt`: following a rename is not the user's edit, so it does not
move the note up in "last updated" order or put an Updated row for it on
Home. The note index still picks up the new label, because staleness is
judged by the file's own modification time. A referring note that is open
is rewritten in its editor and saved by the regular autosave, which sets
`modifiedAt` as for any edit.

If the referring note's editor has only just mounted and is not ready yet
(the editor instance itself, and the note's links restored into its link
store) when a rename arrives, `propagateMentionRename` still writes the
file directly (so both the on-disk copy and, once it reloads, the display
are correct), and the rename is also remembered
(`createLiveMentionRenameQueue` in `src/features/block-link/mention-rename.ts`)
so it can be applied inside the editor once it becomes ready — otherwise a
later edit in that same editor would resave the stale label and undo the
rename.

Which blocks hold a mention of the renamed note is decided from two
records: the reference links (`provLinks` / `knowledgeLinks`), and the
row-to-note map of each table (`tableMeta[blockId].noteLinks`). A note
created from a table row's "create note" icon rewrites the cell to
`@name` and records only the row-to-note map, with no reference link, so
both the open-editor path and the direct file write read that map as
well. The map's key is the row's name cell text and points at exactly one
note, so a cell whose label was left behind by an earlier rename is
brought to the current title on the next rename.

## 4. Distribution targets

The same `src/` tree is built four different ways.

### 4.1 Web (PWA)

- Entry: `index.html` → `src/main.tsx`
- Storage: `local` provider (IndexedDB)
- AI features: optional, point at any reachable server URL
- Hosting: GitHub Pages today, Docker self-host for richer setups
- The Pages artifact also carries the landing page (`/Graphium/`) and the
  VitePress user manual (`/Graphium/manual/`, authored in `manual/`,
  built by `pnpm manual:build` and copied into `dist/manual` by
  `deploy.yml`)
- **Sample mode** (`/Graphium/app/?demo=<id>`, `src/lib/demo/`,
  `src/features/demo/`): the same app, booted against a separate
  IndexedDB (`graphium-demo-<id>`) that is filled on first visit from a
  pre-built bundle at `public/demo/<id>.json`. The bundle holds plain
  `GraphiumDocument`s for notes and Knowledge pages (same shape as the
  backup export) plus `format`/`version`/`id`/`language`/`generatedBy`.
  The Knowledge pages in a bundle are produced by running the real
  pipeline over the sample notes (`scripts/demo-bundle/generate.mjs`,
  then `finish.mjs` for a second ingest pass, Insight discovery and a few
  recorded chats, packed by `pack.mjs`); nothing in them is hand-written.
  A bundle may also carry `appdata` (the recorded standalone chats) and a
  `tour` (an ordered list of `{title, body, hash}` steps that a small card
  walks the visitor through; `src/features/demo/DemoTour.tsx`). In sample mode
  the Welcome dialog is skipped, `features.claims`/`insights` read as on,
  and the server-storage probe is not run, so the person's own notes are
  never touched. Only ids listed in `DEMO_IDS` are accepted (`curry-ja`, `bread-en`: the Japanese sample is a curry notebook, the English one a bread notebook).
- **Content Security Policy.** Static hosts such as GitHub Pages cannot set
  response headers, so the build injects the CSP as a
  `<meta http-equiv="Content-Security-Policy">` into both entry HTML files
  (`index.html`, `app/index.html`; `scripts/vite-csp-plugin.ts`, build only,
  skipped for Tauri and the dev server). It is as strict as the desktop one
  (`script-src 'self' 'wasm-unsafe-eval'`, no `unsafe-eval`/`unsafe-inline`
  for scripts). The only additions are Google Identity Services for the Drive
  sign-in (`accounts.google.com/gsi/…` in `script-src` / `style-src` /
  `frame-src`), the YouTube player frame
  (`https://www.youtube-nocookie.com/embed/` in `frame-src`), `'self'` in
  `frame-src` for the MCP Apps panel page `/mcp-app-sandbox` and the Python block page `/python-sandbox` (§6.1), and a `sha256-…` hash for each inline `<script>` left in the
  HTML (the returning-visitor redirect in `index.html`). `object-src` and
  `frame-src` also allow `blob:` so the shared library's PDF preview
  (`<embed>` of a blob URL) works: Chrome's PDF viewer checks the embed
  against `frame-src`, not only `object-src`. `connect-src` /
  `img-src` stay open to `https:` (user-configured AI endpoints, bookmark
  images); `upgrade-insecure-requests` is omitted so a LAN `http` self-host
  keeps working. `pnpm csp:check` (`scripts/check-csp.mjs`) verifies the
  built `dist`, and `e2e/csp-smoke.mjs` opens it in a browser and fails on
  any violation (`e2e/mermaid-leak-check.mjs` also opens the built Mermaid frame bundle under this CSP and the
  desktop ones). The Mermaid frame (§6.1) needs no change here: it is an `about:blank` iframe whose own meta CSP is
  stricter, and its bundle is a same-origin script. The desktop app's CSP lives in `tauri.conf.json`
  (§4.2), with a macOS variant in `tauri.macos.conf.json` (§6.1, YouTube playback and the MCP Apps sandbox page) and a Windows variant in `tauri.windows.conf.json` (§6.1, the MCP Apps sandbox page only).
- **No external timestamps.** The PWA has no sidecar, and the public timestamp
  services refuse cross-origin browser requests (CORS), so a sealed snapshot
  can be frozen but cannot get an RFC 3161 / OpenTimestamps proof there
  (the UI says so).

### 4.2 Desktop (Tauri v2)

- Entry: `src-tauri/src/lib.rs` boots a webview that loads the same `src/`
  bundle
- Ports: the sidecar API on `127.0.0.1:3001` and the MCP Apps panel server on
  `127.0.0.1:29517` (loopback only; a separate listener opened only when first needed, see §6.1; if it cannot
  bind, panels keep the opaque frame). On macOS the app's CSP `frame-src` and
  `Info.plist` (ATS) let the webview load `http://<random>.localhost:29517` (§6.1)
- The window opens at 1200×700 logical pixels, centered, and remembers its
  size and position between launches (`tauri-plugin-window-state`, desktop
  only). The initial height is deliberately conservative: Windows ships
  with 150% display scaling by default, so a 1920×1080 laptop exposes only
  1280×720 logical pixels to the webview — a taller default window would
  open with its bottom edge below the screen.
- The window that opens first is a splash (`public/splash.html`, label
  `splash`). `main` is created with `visible: false` and revealed by the
  `app_ready` command, which `main.tsx` calls right after `render()` — the
  bundle is over
  6 MB and the webview needs a second or three to parse it, which would
  otherwise show as a blank window. The sidecar is not waited on: it
  starts in parallel (about a second) and the sidebar reports its
  progress, so an install that never uses AI is not held up. Two
  safeguards keep the app from ending up windowless — Rust reveals `main`
  after 8 seconds regardless, and closing the splash by hand reveals it
  too. Do **not** wait for `requestAnimationFrame` before calling
  `app_ready`: a window that is not visible runs no animation frames, so
  the callback never fires and the 8-second fallback becomes the startup
  time for every user (v0.45.1 shipped with exactly that bug, at 20
  seconds). `tauri-plugin-window-state` runs without `StateFlags::VISIBLE`,
  since a restored `visible: true` would otherwise show `main` before the
  frontend is ready.
- A second window, label `viewer`, shows one note next to `main` (the side
  peek's **Open in a separate window** button, for a second display). There
  is at most one: `open_viewer_window` creates it, or sends the new target
  to the existing one (`viewer-set-target`) and brings it to the front. It
  loads the same bundle; `main.tsx` sees `window.__GRAPHIUM_VIEWER__` (set
  by an initialization script; on the web the same page is opened with
  `?viewer=note&id=<id>`) and renders `ViewerWindow` instead of `NoteApp`,
  skipping the sidecar, menu, updater and app shutdown — those belong to
  `main` only, and so do the index, background jobs and search indexes.
  Saving has no conflict detection, so a note is writable in **one place at
  a time**: `main` keeps telling the viewer which notes it has open in an
  editor (`holds`, the non-remote entries of the live-peek registry in
  `src/lib/peek-save-queue.ts`), and the viewer edits a note only while
  `main` does not hold it — otherwise, and until `main` has answered, it
  renders the note read-only and re-reads it after each save in `main`
  (`viewer-note-saved`) and on focus. While the viewer edits (it mounts the
  side peek's editor, `SidePeek` with `standalone`), `main` registers a
  remote stand-in for that note in the same registry
  (`src/features/viewer-window/main-bridge.ts`), so the existing paths —
  flush-before-open (`flushPeekSaves`), mention rename, body-width changes,
  maintenance undo, flush on exit — reach the other window, and the viewer's
  saves run the same post-save step as a side peek's (index and doc cache).
  The viewer can show one panel beside the note — steps, graph or memos —
  rendered inside the side peek's stores (`standalonePanels`). Steps
  (`ProvGraphPanel`) runs on the note's own stores. The viewer does not
  load every note or write the memo index: the graph is built by `main`
  and sent over (`graph-request` → `graph-data`, `computeNoteGraph` in
  `use-file-manager.ts`), and memos are read from the capture index but
  created, edited and deleted by `main` (`memo-create` / `memo-edit` /
  `memo-delete`, with
  `captures-changed` telling the viewer to re-read). The other
  right-panel tabs depend on `NoteApp` state and stay in `main`.
  When `main` closes a note it stays "held" until its closing save has
  left the save queue. Messages travel as Tauri events
  (`viewer-bus-to-main` / `viewer-bus-to-viewer`) or a `BroadcastChannel`
  on the web. Closing the viewer is held back until it has flushed
  (`viewer-close-requested` → `viewer_close_ack`, with a failsafe). Its
  capability (`capabilities/viewer.json`) is limited to core events and
  opening external links. Closing `main` exits the app and takes the viewer
  with it. Code: `src/lib/viewer-window.ts`,
  `src/features/viewer-window/`.
- **Memo from any app** (`src-tauri/src/quick_memo.rs`, macOS and Windows):
  an OS-wide shortcut opens a small window, label `quick-memo`, with only a
  text box. It is off by default, because registering a key OS-wide takes it
  away from other apps. Turning it on registers a suggested key
  (`Control+Shift+M` on macOS, `Alt+Shift+M` on Windows), which the user can
  change in Settings. Pressed while `main` has focus, it opens the in-app quick
  memo instead (`menu-action` `new-memo-hotkey`), attached to what is in view.
  The in-app key itself can be chosen too; Settings then warns that other apps
  lose it.
  The choice is stored in `quick-memo.json` in the app config directory.
  Registration goes through `tauri-plugin-global-shortcut` from Rust only;
  no capability grants the plugin's commands, so page scripts cannot register
  keys. `normalize_accelerator` accepts an allowlist of keys with at least
  two modifiers: media keys are refused because on macOS the plugin would
  watch input events (`CGEventTap`) for them, and `Control+Alt` is refused
  because it is VoiceOver's modifier on macOS and AltGr on Windows. The
  window has no capability at all, and `invoke_handler` rejects every app
  command from it except `quick_memo_submit` and `quick_memo_hide`
  (capabilities do not cover the app's own commands). It is a separate page
  (`app/quick-memo.html`, `src/quick-memo-main.tsx`), built for the desktop
  only, that does not load `NoteApp`. The memo index is written by `main`
  alone: `quick_memo_submit` → event `quick-memo-submit` → `main` saves with
  no source attached → `quick_memo_result`. `main` waits until the memo index
  has been loaded before saving, and saves one id at most once, so a resend
  after a lost reply does not duplicate. The draft stays in the window (and in
  `localStorage`) until the save is confirmed. The window is hidden, not
  closed; hiding first re-activates the app that was in front, so the note
  window is not raised.
  Code: `src/features/quick-memo-window/`.
- Zoom is the webview's own page zoom, owned by Rust
  (`src-tauri/src/ui_zoom.rs`). The View menu used to write
  `document.body.style.zoom`, which shrinks only the content: `innerWidth`
  and the positions that overlays compute from it (table labels, the
  data-table bar) stayed at 100% and drifted. `WebviewWindow::set_zoom`
  changes the CSS viewport itself, like the browser's Ctrl + ±. Rust holds
  the steps (50% to 150%; above 150% a default 1200 px window drops under
  768 CSS px and falls into the mobile layout, so zooming in is also capped
  by the current window width — width / level stays at 768 or more — and a
  saved level above that cap is clamped at startup without rewriting the
  file), the current level (the
  webview has no getter), and the persisted level (`ui-zoom.json` under
  the app config dir, snapped to a step on read, 100% when broken). The
  saved level is applied in `setup`, before `main` is revealed, so the
  first render already sees the right width, and again in `app_ready`.
  Three commands — `get_ui_zoom`, `set_ui_zoom`, `step_ui_zoom` — plus a
  `ui-zoom-changed` event (`{ level, source, changed }`; `changed: false`
  means a key hit an end or the width cap, sent so the toast can still show
  the current level) are all the frontend
  needs. The View items carry `CmdOrCtrl+=` / `-` / `0` accelerators; the
  frontend (`src/lib/ui-zoom.ts`) also listens for the keys (JIS `+` is
  `;` without Shift, which muda cannot bind) and Ctrl + wheel, and
  `step_ui_zoom` drops a same-direction step from a different source
  within 150 ms so a keystroke that reaches both paths moves one step (the
  check and the state update happen under one lock, and the level file is
  written to a temp file and renamed).
  `zoomHotkeysEnabled` is deliberately left off: its polyfill (macOS /
  Linux) or WebView2 default (Windows) would keep a second zoom state
  next to Rust's and disagree with it. Browser builds do nothing; the
  browser's own zoom applies
- Storage: `filesystem` provider, default path `~/Documents/Graphium/`
- Media is written with `save_media_file_raw`: the body is the file's raw
  bytes and the id, name and MIME type travel as percent-encoded headers, so
  nothing is turned into Base64. Where the raw body cannot get through (Tauri
  fell back from its custom protocol to `postMessage`, which turns it into
  JSON) the TypeScript side uses the Base64 command `save_media_file`. It
  finds this out before the first save with a one-byte `probe_raw_body`
  call, which writes nothing; a probe that fails for another reason is not
  remembered. Other errors (a full
  disk, say) are not retried. `copy_scanned_file_to_media` copies a scanned
  file straight into `media/` through a `.tmp` name followed by `sync_all`
  and a rename, and fails if the file got shorter while being copied. All
  three write the same `<id>.meta.json` (also through a temporary name) and
  body name. A `<uuid>.<ext>.tmp` left by a crash is removed at startup (and
  when the data folder changes) once it is 24 hours old — younger ones may be
  another device still copying into a synced folder
- `read_media_file` returns Base64 in one JavaScript string, so it refuses a
  file over 380 MB on Windows and 1.5 GB elsewhere, from its metadata and
  without reading it. Materials over 64 MB are read with `read_media_chunk`
  instead: raw bytes, 16 MB per call (the command refuses more than 32 MB),
  resolved by the same `find_media_data_file` lookup, and joined as Blob
  parts. Over 1.5 GB the chunked path steps aside and `read_media_file`
  refuses, so a huge file is never loaded into the web view. If a chunk comes
  back short, or the size differs after the last one, the read fails rather
  than returning a truncated or mixed file
- **Taking photos from a video** (`src/features/video-photos/`) runs entirely
  in the web view with `<video>` and a canvas; no external tool and no AI. It
  seeks every 0.2 s, treats frames with little movement and no skin-colored
  area as one still scene, and compares the ink of neighboring scenes to tell
  spreads apart (`page-scan.ts`). WebKit can report a finished seek while it
  keeps drawing an old frame, or never report it, when the computer is busy.
  So identical frames in a row make `frame-walk.ts` reopen the video and read
  again from there, every wait has a 10 s limit, and a captured photo is
  compared with the scanned frame before it is kept. The saved images record
  the video in `derivedFromAssets`
  The photos can also be bound into one PDF, or added to the end of a PDF bound
  earlier (`src/features/booklet/`): JPEGs are embedded as they are, with no PDF
  library (**Bound PDFs**, DATA_MODEL.md §2.7).
- Tauri commands (`list_note_files`, etc.) are defined in `lib.rs` and
  matched by TypeScript wrappers. App-data commands: `list_app_data_keys`
  (key names under a prefix, extension stripped) and `delete_app_data`
  (remove one entry for good; a missing key succeeds). Both validate the
  key against `^[A-Za-z0-9_-]{1,200}$`; the logic sits in pure functions
  over a directory so `cargo test` covers it
- Every command that builds a path from an id (note / wiki / skill /
  media ids, appData keys) passes it through one check in `lib.rs`
  (`validate_id_component`): empty, `/`, `\`, `..`, a leading `.`
  and control characters are refused (and `:` on Windows, where it means a
  drive or an alternate data stream; elsewhere it stays one path component,
  and older data can contain names such as `wiki:<id>`), so a relative path, an absolute path
  or a Windows UNC path inside an imported note (`file-media://../../x`)
  cannot make Rust read or write outside the data folder. The joined path
  must also be a single component directly under its base directory. On
  the TypeScript side `extractFileId` and the @-mention resolver apply a
  similar rule (`src/lib/storage/safe-id.ts`) before anything is loaded. The
  TypeScript side always refuses `:` (ids the app generates never contain
  one, and a refused link target falls through to the title lookup); Rust
  and the server refuse `:` only on Windows, so that older data containing it
  still opens elsewhere.
  Commands that delete, open an external app or change the data folder
  (`delete_*_file`, `open_media_in_app`, `set_graphium_root`,
  `start_native_sidecar`) accept only the `main` window; the viewer
  window can read and save notes but not run them. The sidecar gets
  `CORS_ORIGINS=http://localhost:5174,...` in debug builds only; release
  builds pass only the three WebView origins (an empty value would make the
  sidecar fall back to its default, `http://localhost:5174`)
- Shared-folder writes (`shared_write`, `shared_delete`,
  `shared_blob_write`, and the file check of `shared_blob_delete`) refuse a
  target that is a symbolic link and require the destination folder, once
  canonicalized, to sit under the shared root (the root itself may be a
  link, e.g. a NAS mount). A passing directory check is remembered
  in-process for 30 seconds (only passes, never refusals) so a burst of
  writes over a NAS does not canonicalize on every call. Folder scanning
  (`scan_directory`) refuses a root that is inside a hidden folder (any
  dot-prefixed path component), under one of ten sensitive folders directly
  inside `~/Library` (Keychains, Application Support, Preferences, Mail,
  Messages, Safari, Cookies, Accounts, Containers, Group Containers), or at
  or under `AppData` (Roaming, Local, LocalLow) in the home folder. The
  filesystem root, the home folder itself, Documents / Desktop / Downloads,
  cloud-sync folders and NAS mounts are accepted. The one-time move from the
  old `~/Documents/Graphium/server-data` writes a `.legacy-migrated` marker
  once done and is skipped afterwards; it copies files as before except that
  it never overwrites an existing `models.json` in the new data folder
- Who may write a shared note. `shared_write` lets the author (the caller's
  email equals the existing entry's `author.email`) write as before, except
  that an entry whose `extra.acceptsUpdates` is on is never overwritten
  without `expected_hash` (it returns `SHARED_CONFLICT:<current hash>`), so a
  failed read on the author's side cannot silently overwrite someone else's
  update. Someone else may write only when all of these hold: the entry type
  is `notes`; the existing entry has `extra.acceptsUpdates === true`;
  `expected_hash` is non-empty and equals the current non-empty `entry.hash`;
  the new content keeps the same `id`, `type`, `created_at`, the whole
  `author` object and the same `status` (value and type); it still has
  `extra.acceptsUpdates === true`, a non-empty string `hash`, and an
  `extra.updatedBy.email` equal to the caller; and its `status` is not
  `unshared`. Otherwise the same `Read-only` error as before is returned.
  `shared_delete` stays author-only (and removes the previous versions only
  for `notes` whose body existed and passed the author check).
  `shared_readable_sync` accepts a non-author only when the existing note
  accepts updates, the `entry_hash` argument (non-empty) equals the body's
  `entry.hash`, and the body's `extra.updatedBy.email` is the caller (the
  caller wrote the current version). This is **accident prevention, not
  access control**: the caller's email is self-declared, and anyone who can
  write to the shared folder can edit the files directly. The write works by
  writing a temporary file and renaming it over the target, so it bypasses
  any per-file permission on the existing file (only the folder's permission
  matters). The `expected_hash` check and the process-wide write lock cover
  writers on this device only; two devices writing to a synced folder at
  nearly the same time are not prevented. Shared bodies and previous
  versions are read only as regular files (no symbolic links; `O_NONBLOCK` on
  unix so a FIFO cannot hang the write lock) and refused above 512 MiB.
  Before overwriting an accepting note, `shared_write` copies the current file
  to `_meta/versions/<id>/<ms13>-<hash16>.json` and keeps the newest 5, always
  including the one just copied (a failed copy cancels the write; a version
  with the same hash part is not copied twice; names more than 24 hours in the
  future are deleted without counting; a write whose `body_base64` equals the
  current one, such as flipping the switch, is not copied); `_meta`,
  `versions` and `<id>` must not be symbolic links. Graphium checks the
  consistency of a previous version itself (the id matches, and the recorded
  hash matches its contents before restoring), but this cannot stop someone
  who can write to the shared folder directly from replacing a previous
  version together with its hash. Read-side commands: `shared_versions_list(root, id)`,
  `shared_version_read(root, id, name)` (only names matching
  `^\d{13}-[0-9a-f]{16}\.json$`) and `shared_conflict_copies(root, entry_type,
  id)` (file names in the entry folder that start with the id, end in `.json`
  and are not `<id>.json`: cloud-sync conflict copies; contents are not
  returned)
- Readable copies (`shared_readable_sync`, and the cleanup `shared_delete`
  runs) are written by Rust, not chosen by the frontend: the command takes
  only the entry type, the shared id, the title and the contents, and
  builds the file names itself from the sanitized title and the last 12
  characters of the id. Order of checks: `validate_id`; entry type must be
  `notes`; the shared root must be reachable; when writing, the source
  entry `notes/<id>.json` must exist; if it exists, its author email must
  equal the caller's; the
  `readable` and `readable/notes` folders must not be symbolic links and
  must sit under the root once canonicalized; each target file must not be
  a link. Files are written to a temporary name and renamed into place, so
  a hard link or FIFO planted at the target name is replaced, never written
  through or opened. Because names carry only the last 12 characters of the
  id, a file is treated as this note's copy only when the `.md` front matter
  holds the full shared id (a `.prov.jsonld` only when its same-named `.md`
  does); another note's copy with the same 12 characters is neither
  overwritten nor removed (the write is refused). A removal with no copy
  folder returns before reading the entry. The removal paths apply the same
  link checks to the folders. Cleanup reads the folder once, skips
  sub-folders, and keeps any name that is the same file as one just written
  (case-insensitive file systems); the files it removes are only those
  whose name ends with `_<id12>.md` or `_<id12>.prov.jsonld` and that pass
  the id check above (links and special files with such names are just
  unlinked, never read)
- **Meeting recording** (`src-tauri/src/meeting_audio.rs`, desktop only).
  During an online meeting the desktop records two tracks side by side:
  what the machine is playing (the other participants, taken from the OS
  mix — ScreenCaptureKit on macOS, WASAPI loopback on Windows, through the
  `pinray` crate, which only this module touches so the backend can be
  swapped in one place) and the microphone (the user, through `cpal`). No bot joins the call and no
  meeting-tool API is used, so it works the same for Zoom, Teams, Gather
  or a browser tab. The two sides are never mixed: they become the left
  (others) and right (self) channels of one stereo file, so transcribing
  the channels one by one later gives a free "self / others" speaker split
  and no echo cancellation is needed (headphones are assumed; without them
  the speaker's output also reaches the microphone and the same words come
  back twice). Each source is downmixed to mono and resampled to 16 kHz on
  its own thread (integer ratios up to ×3, such as 48 kHz, use a
  127-tap Blackman-windowed sinc FIR low-pass with a 7.8 kHz cutoff followed
  by decimation, keeping its history across chunks; other rates such as
  44.1 kHz go through `rubato`'s sinc resampler, fed in fixed 480-frame
  chunks and flushed when the track ends), then a single mixer thread lines the two streams up on
  the recording clock — the delay from pressing start to a source's first
  sample is filled with silence, after that both are written in lockstep
  up to the shorter one, and whichever side is missing (a denied
  microphone, say) stays silent — and streams `media/<fileId>.wav` as
  16-bit stereo PCM as it arrives (the header is brought up to date every
  five seconds so the file stays readable); a one-hour meeting costs about
  230 MB and nothing accumulates in memory while the disk accepts writes.
  The writer (`src-tauri/src/resilient_wav.rs`) never ends a recording
  because a write failed: unwritten sound is queued (up to 128 MB, about 33
  minutes) and retried every second at an explicit file offset, and what
  does not fit in the queue becomes silence of the same length, so
  transcript times keep matching the audio. After a stop it keeps retrying
  in the background for up to 30 minutes. The level event carries the
  storage state (free space below 2 GB, writes failing) and the stop result
  carries the unsaved and lost lengths. The `<fileId>.meta.json`
  sidecar that `save_media_file_raw` also writes is written only when the file
  is finalized — the media list is built from those sidecars, so a
  recording in progress never shows up half-written, and a recording in
  which neither side produced samples is deleted instead of being listed
  as an empty file; the sidecar records which channel holds which side
  (`channels`), the per-side start offsets (`startOffsetMs`) and which
  sides were actually captured (`tracks`). The TypeScript side only adds
  one `MediaIndexEntry` row (type `audio`, `file-media://<fileId>`); on
  the three-hour limit Rust stops the
  recording itself and sends the result in `meeting-rec-stopped`, and
  when the window closes the app's close sequence stops and registers the
  recording before acknowledging the shutdown, with a last-resort stop in
  `RunEvent::Exit` that finalizes the files (up to three seconds) even if
  the webview is already gone.
  Capture runs on its own threads — polling the capture session from the
  main thread lost about 1% of packets in testing — and ScreenCaptureKit's
  LPCM packets are planar (first half left, second half right) even though
  the crate reports them as interleaved, so the module re-interleaves
  before downmixing; the pure functions (planar fix, downmix, decimation,
  RMS) are covered by `cargo test`. Commands: `meeting_rec_permission`
  (macOS asks `CGPreflightScreenCaptureAccess`; the microphone is left to
  the OS prompt on first use), `meeting_rec_start`, `meeting_rec_stop`
  (returns the two file ids, the duration and the dropped-packet count),
  `meeting_rec_status`, `meeting_rec_open_screen_settings` /
  `meeting_rec_open_mic_settings` (open the OS permission page; the latter is
  also used by voice input); events `meeting-rec-level` (RMS per track every
  500 ms for the on-screen meters), `meeting-rec-error` (one track failing
  — a denied microphone, say — does not stop the other) and
  `meeting-rec-stopped` (the three-hour limit). System audio needs the
  Screen Recording permission on macOS (the same permission Notion's
  meeting notes ask for; Core Audio process taps, which would need only
  the lighter "system audio recording" permission, hung inside the
  aggregate device on macOS 26 and are parked behind the trait for later).
  The microphone needs `NSMicrophoneUsageDescription` in `Info.plist`.
  **Transcription** (`src-tauri/src/meeting_transcribe.rs`) runs on the
  same machine through `whisper-rs` (whisper.cpp; Metal on macOS, CPU on
  Windows) — meeting audio never leaves the computer. The left and right
  channels are transcribed separately, which is where the "others / self"
  labels come from. The model is not
  shipped with the app: `ggml-large-v3-turbo-q5_0` (574 MB, the default and
  recommended), `ggml-small` (488 MB) or `ggml-base` (148 MB) is downloaded once from Hugging Face into
  `appdata/models/whisper/`, written to a `.part` file and renamed only
  after its SHA-256 matches the value compiled into the app. It is fetched
  when transcription first needs it, not at install: by the "Transcribe"
  button (always), and automatically in two places: once a recording has
  actually started with live transcription on (the one place in the
  recorder store that both the start dialog and the transcript block's
  "start recording" go through, so a denied permission or a failed start
  never triggers a download; a failed download is reported with one line in
  the recorder's own toast and the recording carries on), and when audio
  arrives through the mobile inbox
  (`src/features/meeting-recorder/model-auto-download.ts`; one shared
  download state, so every screen shows the same progress). The automatic
  starts try once per app launch, never repeat after a failure in the same
  launch (waiting for a download that another screen started gives up after
  5 minutes without any progress, and that give-up does not count as the
  one try), and stay off once the user has cancelled the download or deleted
  the model in Settings (a flag in the settings; pressing "Transcribe" or
  "Download" clears it). The inbox reports the download, the files that
  could not be transcribed and the files left untranscribed for lack of the
  model in a toast of its own (`InboxTranscribeToast`, separate from the
  knowledge-generation toast), and
  the recording dialog says that the recording being started can be
  transcribed once the download finishes. Every window is
  decoded with a terminology hint: the note's title (automatic date-time
  titles excluded) plus the user's "frequent terms" setting, joined with
  commas, keeping the last 160 characters, is passed as whisper's initial
  prompt (`set_initial_prompt`). Nothing is carried over between windows
  (`no_context`); inside a window the audio is cut at pauses into pieces of
  at most 30 seconds (28 s for a fixed language, 20 s for auto language
  detection) and the hint is passed for every piece. While a
  recording runs, each track's 16 kHz samples are also fed to a
  transcription worker; once 20 seconds have built up it cuts a window at
  the middle of the last pause (at least three 100 ms frames under the
  gate threshold) after the first 10 seconds — a hard cut every minute garbled the words on both sides of
  it — waiting up to 40 seconds for a pause before cutting at the quietest
  frame, so the text trails the conversation by about 20 seconds (a
  recording transcribed afterwards is read 20 seconds at a time and cut the
  same way); when the machine cannot keep up (CPU-only
  Windows, two tracks in a row) the worker takes whatever has piled up as
  one window of up to 180 seconds instead of letting the backlog grow, so
  nothing is skipped; after the recording stops the remainder is processed
  and the job ends with exactly one of `meeting-transcribe-done` or
  `meeting-transcribe-error`. A failed save does not end the job: the
  segments stay in memory and the save is retried (for up to 30 minutes at
  the end). Transcribing a recording that already has a transcript writes
  nothing until it finishes, and segments from parts without saved audio
  (past its end, or in `silentRangesMs` of the recording's `meta.json`) are
  carried over. Two gates keep whisper from inventing
  text over silence (a known failure mode that produced "thanks for
  watching" over a silent channel and "Shredded red bean" over a quiet
  microphone in testing): a window is sent to the model only if its
  loudest second reaches an absolute RMS of 0.004 and either six times
  (+15.5 dB) that channel's own noise floor (the 10th percentile of its
  one-second RMS values so far, the current window included) or an
  absolute 0.02 (-34 dBFS), whichever is lower — so room noise never
  qualifies, quiet speech well above the floor does, and a channel that
  is talking most of the time (whose "floor" is itself speech) is never
  gated away by its own loudness; a segment the model marks with
  a no-speech probability above 0.6 is dropped (whisper.cpp reports that
  probability per decoding chunk of up to 30 seconds, not per segment, so
  under heavy noise a whole chunk can go); and each window is decoded
  without the previous window's text as prompt (`no_context`), because
  carrying it over let one hallucination seed the next ("2. …", "3. …").
  Each piece is also trimmed to its sounding seconds plus one second of
  margin before it reaches the model (one second of noise inside twenty
  seconds of near-silence produced the same invented sentence four times on
  a nearly silent microphone, and six seconds of leading silence turned the
  first words into "thanks for watching"), and a sentence of four or more
  characters repeated verbatim on the same channel is kept once.
  The language is either fixed (ja / en) or, on auto, detected per piece,
  where a window is cut into pieces at the pauses in speech (a second
  under the gate threshold; pieces are at most 20 s and at least 2 s), and
  consecutive pieces of one language are decoded as one run with that
  language fixed — detecting once per file lost a whole English passage
  that followed Japanese, and fixed 20-second pieces still dropped an
  English sentence that shared a piece with Japanese; a piece shorter than
  6 seconds is decoded in the meeting's language when the longer pieces
  judged so far (at least 15 seconds; a channel uses its own count once it
  has that much, and the count shared by both channels until then, because
  the user may hardly speak) are 70% or more one language — short replies
  were heard as English ("Hello.", "Okay.") in a Japanese meeting; a piece that comes
  back as neither Japanese nor English is treated as noise and skipped, and
  a switch with no pause around it can still lose the minority language,
  which the FAQ says plainly. Results are
  written twice per recording: `media/<fileId>.transcript.json` (segments
  from both channels in time order, each tagged with its side, with
  millisecond timestamps, the language, the model and the window size; the
  transcript block reads this) and `media/<fileId>.txt` (one `[mm:ss]
  them:` / `me:` line per segment, the same place OCR text lives, so the
  media list and search see it). The live job rewrites both after every window through a
  temp file and a rename, so a crash mid-meeting keeps what was already
  transcribed and never leaves a half-written JSON; deleting the recording
  removes both sidecars with it. A recording made
  without a model, or an older one, can be transcribed afterwards from the
  media list. The minutes note is built on top of these files in a later
  step.
  **Other audio** (a phone's m4a / weba / wav that arrived through the
  mobile inbox or was added by hand) is not a stereo `media/<fileId>.wav`,
  and Rust cannot read those formats, so the WebView converts it first
  (`audio-convert.ts`: `decodeAudioData` in a 16 kHz `AudioContext` — or the
  default rate plus an `OfflineAudioContext` where that cannot be created —
  then a mono downmix and 16-bit samples). Only meeting recordings skip this
  step. Before decoding, the length is read from the `<audio>` metadata and
  anything over 2 hours is refused, and so is a source file over 500 MB
  whether or not a length was available (the two refusals have separate
  messages), because decoding expands the whole file in memory. The size is
  checked before the file is read, with the small `meeting_media_file_size`
  command (file metadata only), so an oversized file is refused without being
  loaded; if the size cannot be obtained the file is read as before. The PCM is
  sent to Rust in pieces through four commands,
  `meeting_transcribe_input_begin` / `_append` / `_finish` / `_discard`, which
  assemble `appdata/transcribe-input/<fileId>.wav` — never a file in `media/`,
  so the media list does not show it twice. `transcribe_file` prefers that
  temporary WAV and falls back to `media/<fileId>.wav` (meeting recordings).
  A mono file has no "others / self" side, so its segments carry
  `track: null`, and the plain-text `.txt` written next to the transcript
  has lines of the form `[mm:ss] text` with no `them:` / `me:` label (stereo
  meeting recordings keep `[mm:ss] them: text` / `[mm:ss] me: text`). The commands are exclusive per `fileId` together with the
  transcription jobs: a `begin` for a file that is already being received or
  transcribed fails with `busy` and the panel says the audio is being processed
  (a reception mark left without activity is reclaimed after 2 minutes). Limits are enforced in Rust: 2 hours per
  file, 1 GiB for the whole folder, two files being received at a time, 4 MiB
  per piece. The temporary WAV is removed by a drop guard when the job ends
  however it ends (model load failure, panic, cancel, done), and a launch
  sweeps leftovers by name without creating the folder. Audio arriving
  through the inbox is transcribed one file at a time in the background; a
  file that cannot be read, is too long, or times out never blocks the next,
  and the toast says how many could not be transcribed and that the audio is
  still saved.
- **Voice input** (`src-tauri/src/voice_input.rs`, `src/features/voice-input/`)
  puts a microphone button next to the ⌘K box and the two chat inputs
  (standalone chat and the panel beside a note). It reuses the meeting
  recorder's pieces but keeps nothing: `voice_input_start` opens the default
  microphone with `cpal` (no system audio, so no Screen Recording permission),
  resamples to 16 kHz mono and holds the samples in memory only, up to 30
  seconds (`voice-input-limit` when the cap is reached; `voice-input-level`
  sends the RMS about every 100 ms so the screen can stop after 1.5 s of
  silence following speech, or after 8 s with no speech at all).
  `voice_input_stop` takes the samples and runs the same whisper engine
  with the meeting settings (language, model size, vocabulary), and returns
  the text. The vocabulary hint is built on the screen side
  (`voice-input/hint-terms.ts`): Latin-script terms from the titles and
  headings of the user's notes (chemical formulas, model numbers, acronyms —
  a term with a digit or two capitals), ranked by how many notes use them and
  joined by spaces, then the "Frequent terms" setting at the end, within the
  160 characters Rust keeps. Japanese words are not picked automatically:
  in a measurement with synthesized speech, common Japanese words from the
  titles did not help, and listing Japanese words made the output split
  into the same pieces; nothing is written to `media/`, the index or PROV, and the
  screen only places the text in the input — it never sends or runs it.
  Language is accepted only as `auto` / `ja` / `en`, the model only if it is
  already downloaded (`model-missing` otherwise), and the vocabulary goes
  through the same `normalize_vocabulary` as meeting transcription (control
  characters dropped — a NUL would make whisper-rs panic — and the last 160
  characters kept). Recordings under 0.3 s return empty text. The three
  commands answer the main window only (`require_main_window`): the viewer
  window shows content from outside, such as shared notes, and must not
  reach the microphone. While one recording is being transcribed, a new
  `voice_input_start` is refused with `busy`, so repeated stops cannot pile
  up transcription work. The loaded model is kept for 3 minutes after the
  last use (successful or not) so a second question does not wait for the
  load again; a single watcher thread drops it after that, and it is also
  dropped when the size changes. `voice_input_cancel` stops and discards.
  Like `meeting_rec_start`, the commands do not require a user gesture, so
  script running in the main window could start a recording; the defence is
  the same as for every other command — no foreign content runs as script
  in the main window (§6.1) — plus the OS microphone indicator. The web
  build has no button: the browser's speech recognition sends audio to a
  remote service, which the desktop path exists to avoid.
- Folder intake does not use `<input webkitdirectory>` on the desktop.
  WebKit builds that file list by asking the OS whether each entry is an
  alias file (`URLByResolvingAliasFileAtURL` → `getattrlist`), which costs
  a network round trip per file on an AFP or SMB share. A sample taken
  during a stalled import of a NAS folder spent 65% of the WebContent main
  thread inside that one call, with the receptacle still showing "looking
  through the folder" because `change` had not fired yet — the import loop
  had not started, so `set_background_work_active` (below) was not holding
  either. `scan_directory` instead walks the tree in Rust
  (`walk_intake_directory`) — but the first version of that walk had the
  same shape of problem one layer down: it called `symlink_metadata`
  (`lstat`) on every entry to tell files, directories and symlinks apart,
  and a process sample showed that one call taking 90% of the walk's time.
  Over the same NAS share and the same 2,000–3,000 entries, a plain
  `readdir` took 12–32 seconds; adding the per-entry `lstat` took
  103–192 seconds. The walk now classifies entries with
  `DirEntry::file_type()` alone, which reuses the `d_type` `readdir`
  already returned (macOS falls back to one `fstatat` only when the type
  is `DT_UNKNOWN`; Windows already has the type from `FindNextFileW`, so
  neither platform pays a second round trip per entry) — `symlink_metadata`
  paid that trip on both platforms, and on Windows specifically it means
  opening, querying and closing the file (two to three round trips), not
  one. `ScannedFile` correspondingly carries no size: the only place the
  walk-time size was ever read (`tooLargeToHash` in `note-app.tsx`) always
  calls `getFile()` first anyway, so fetching the size up front would have
  reintroduced the per-entry `stat` the walk just removed. The walk
  returns paths, names and relative paths only, never following symlinks.
  It also filters as it goes: entries whose name starts with `.` are
  skipped and hidden folders (`.git`, `.obsidian`, …) are never descended
  into, and a file whose extension is not in the list the caller passes
  (`INTAKE_EXTENSIONS` in `classify.ts`, derived by running
  `classifyIntakeFiles` itself over every candidate extension so the two
  cannot drift apart) is neither returned nor added to the read allowlist
  — it is only counted per extension (`skippedByExt`), and those counts
  are carried through to the import report's skipped line. The cap —
  500,000 files — counts accepted files only. It used to be 50,000 counted
  over every file, so a folder of old data whose logs or `.git` objects
  outnumbered its notes hit the cap with little of value found; with a
  progress count and a stop button in place the cap is now only a guard
  on the memory the path list and allowlist can take. Scanned paths are
  prefixed with the chosen folder's name, matching `webkitRelativePath`
  in the browser, so that `commonRootOf` does not mistake a lone
  subfolder for the root and drop it. It is breadth-first on purpose:
  depth-first follows `read_dir`'s order, which no filesystem guarantees,
  so one large subfolder can spend the whole cap and leave sibling folders
  with nothing. Breadth-first only keeps a deep subtree from starving its
  siblings, though — a folder whose own direct children outnumber the cap
  still truncates mid-folder, and folders after it at that level are left
  with nothing just the same. Because a scan of a large or cold NAS folder
  can run for minutes, `scan_directory` emits an `intake-scan-progress`
  event — at most every 200ms — with the number of files and folders found
  so far, plus the number of files skipped for their type (a folder of
  nothing but logs would otherwise show no movement at all). It checks whether to send one after every entry rather than only
  when a file is added: a deep backup can run through a long stretch of
  folders with no files, and reporting files alone left the receptacle
  looking frozen on a real NAS share. A `cancel_scan` command lets the
  user stop a scan in progress; the walk checks the cancel flag between every entry so a cancel takes effect
  promptly rather than waiting for the current directory to finish. Both
  carry a scan ID that the caller mints per scan (`crypto.randomUUID()`)
  rather than sharing one flag process-wide, because `IntakeReceptacle`
  can be mounted three times at once — the note list's empty state, the
  asset gallery's empty state, and inside `IntakeModal`, which is an
  overlay and so coexists with whichever empty state sits under it — and a
  single shared flag let stopping one scan silently cancel the other, or
  let a scan started right after a stop swallow that stop's request on
  its own initialization. `scan_directory` and `cancel_scan` are two
  independent invokes with no ordering guarantee between them, so the
  per-ID cancel flag is registered before `canonicalize` runs rather than
  after: a cancel that arrives first is kept rather than lost, and one
  that arrives while `canonicalize` is still resolving is not overwritten
  once it returns. Each `IntakeReceptacle` instance also cancels its own
  scan on unmount, so a receptacle that leaves the screen mid-scan (modal
  closed, folder re-picked) doesn't leave an unreachable scan running to
  completion. The scan still does not stat anything, so a large selection
  (500 files or more, or 1 GiB or more where sizes are known) stops at a
  confirmation step before the import loop starts. `stat_scanned_files`
  fills in sizes afterwards, 2,000 paths per call on 8 threads, largest
  kinds first (video, data, audio, image, document, note), and answers
  only for paths on the same allowlist `read_scanned_file` uses; a path
  outside it, a missing file and a directory all come back as `None`, so
  the command cannot be used to probe for files. The user can start
  before sizing finishes. `data_dir_free_bytes` reports free space where
  media is copied to; the import loop re-reads it every 25 materials and
  stops before a file that would leave less than 2 GiB, because a full
  disk also breaks note saves. `IntakeFile.getFile()` then reads one file
  at a time through
  `read_scanned_file` as the import loop reaches it, so nothing is read
  ahead of where the progress bar sits. A file known to be larger than
  128 MiB (the limit above which nothing is hashed or parsed) is not read at
  all: `copy_scanned_file_to_media` copies it inside Rust, under the same
  allowlist and `O_NOFOLLOW` rules (a large `.pptx` / `.xlsx` is still read
  afterwards to expand it). A file whose size is unknown is read as before.
  `read_scanned_file` returns raw bytes
  (`tauri::ipc::Response`) rather than the Base64 `read_media_file` uses:
  a folder walk can turn up a few hundred MB of video, and Base64 puts the
  original plus a ~1.33× string on both sides at once. It refuses any path
  the matching `scan_directory` call did not return, matched by exact
  string equality against the allowlist rather than by canonicalizing the
  requested path first — `canonicalize` (`realpath`) measured 25–226ms per
  file over the same NAS share, and `scan_directory` itself now
  canonicalizes only once, at the start of the walk, not per entry. On
  Unix the file is then opened with `O_NOFOLLOW`, so a symlink swapped in
  after the scan but before the read (a TOCTOU race) fails to open rather
  than silently following the link; Windows has no equivalent flag, so
  there the exact-string allowlist match is the primary defense — the
  allowlist only ever holds the literal absolute paths `scan_directory`
  found, so a crafted path containing `..` never matches an entry in it to
  begin with. The allowlist accumulates rather than replaces, since an
  import keeps reading in the background after the modal is closed and
  picking a second folder would otherwise strand the first one's unread
  files. The browser build keeps using webkitdirectory, and
  `src/features/intake/native-scan.ts` falls back to it if the native path
  fails. Drag and drop is deliberately left alone: reading paths from a
  drop would need `dragDropEnabled: true`, which takes HTML5 drag events
  away from the webview and breaks BlockNote's block drag handle (#288)
- Printing goes through the `print_webview` command rather than the
  webview itself: macOS' WKWebView silently drops JavaScript's
  `window.print()`, so the panel has to be opened from Rust. It makes the
  same call wry's print does (`printOperationWithPrintInfo`, zero margins,
  a sheet on the window) itself, so that it can set the page zoom (the UI
  zoom) to 1.0 for the print and put it back in the operation's
  `didRunSelector`, once the print has run: WebKit lays out the print with
  the page zoom applied, and at 150% a table's spacing grew enough to push
  a block onto the next page, away from the page-break guides. Other
  platforms fall back to evaluating `window.print()`, which WebView2
  honours. The command takes the note title (`jobName`, made file-name
  safe the same way as the Word and Markdown exports) and sets it as the
  print job's title on macOS, which is what "Save as PDF" offers as the
  file name; on the web and on Windows the frontend swaps `document.title`
  for it while the print runs, because those engines name the file after
  the page title. Closing the panel
  raises no event the frontend can see, so `printAndWait` resolves as soon
  as the panel is open and the print tree is left in the DOM — it sits
  off-screen and is discarded at the start of the next print
- Long jobs that run inside the webview — the intake's import loop, the
  bulk OCR queue, meeting recording, and knowledge generation / upkeep jobs
  (held while the ingest toast has a queued / running row), "Tidy up automatically" (`runAutoUpkeep`) and the batch source check (`runLintPlan` in `use-source-check.ts`), which show no running toast row — hold the
  `set_background_work_active` command on for as long as they run (`src/lib/background-work.ts`, reference
  counted, so overlapping jobs switch it on once and off once). On macOS,
  WKWebView treats a window that sits on another Space or behind another
  app as not visible: it drops the WebContent process to background
  priority (a single imported file then takes tens of seconds) and
  suspends it about ten minutes later, so an import started just before
  switching away stalls until the window is shown again. While the command
  is on, the webview's occlusion detection (`_windowOcclusionDetectionEnabled`,
  a private WKWebView setting that is skipped if a future macOS drops it)
  is turned off and an occlusion-change notification is posted so the
  visibility is re-evaluated at once rather than at the next occlusion
  change; the process also opts out of App Nap and holds off idle system
  sleep (`NSActivityOptions::UserInitiated`; display sleep, lid close and
  manual sleep are not prevented), so a recording no longer lets the Mac idle-sleep either. The frontend sends `false` once at startup to clear a hold left over from a page reload. It is not left on permanently because a hidden window would keep
  running animations and timers at full speed. A minimized window is
  outside occlusion detection and is still throttled. The command is a
  no-op on other platforms. The Objective-C calls use `objc2` /
  `objc2-foundation` at the versions wry already pulls in
- On macOS, `macos_long_selection.rs` caps how much styled text the system
  can read from the webview in one request. To decide whether to show its
  button, macOS Writing Tools reads the whole selection with its styling, and
  repeats that check; on a selection of a few hundred thousand characters
  this kept the WebContent main thread busy and froze the window. A method
  added once to wry's webview class (so every window gets it) answers
  requests longer than 20,000 UTF-16 units with no text and passes the rest
  to WKWebView unchanged. The public `writingToolsBehavior = None` setting
  does not stop these reads (measured on macOS 27.2). If a future macOS drops
  the method, nothing is installed. The completion block is called through
  `block2`, at the version wry already pulls in
- Relaunching after an update goes through the `relaunch_via_launchd`
  command rather than the process plugin's `relaunch()`. `relaunch()`
  spawns the new binary from the current process, and on macOS a child
  inherits its parent's TCC responsible process — so the app the updater
  has just replaced hands down an identity that no longer resolves, and
  the first launch after an update is denied `~/Documents` with `EPERM`
  ("the notes folder will not open right after updating, but opening the
  app again fixes it"). The command hands the launch to `open` instead, so
  launchd becomes responsible and the replaced bundle's signature is
  evaluated afresh. `open` only focuses an app that is already running, so
  it waits for the current process to exit first; and the app closes its
  main window rather than calling `app.exit(0)`, keeping the normal
  shutdown path (frontend writes out unsaved edits, stops the sidecar, then
  `shutdown_ack` — see §3.4 "Unsaved edits") intact.
  The same command backs the **Restart Graphium** button on the startup
  failure screen. Non-macOS and non-bundled runs fall back to `relaunch()`
  — except a Windows self-update, which never reaches this call at all:
  the updater plugin's `std::process::exit(0)` ends the process as soon as
  the installer launches, before `update.install()` returns to the
  frontend (see §3.4 "Unsaved edits")
- Updates are prepared in the background and applied at the next launch
  (`src-tauri/src/auto_update.rs`, setting `autoUpdateInstall`, on by
  default). After a scheduled check finds a release, `auto_update_prepare`
  downloads the package to `<app local data>/updates/` together with the
  release manifest. At the next launch, `apply_on_startup` runs first in
  Tauri's `setup`, before any note data is touched, restores the update
  with `restore_update`, installs it and reopens the app. It is applied at
  launch rather than at exit because an exit can be part of an OS shutdown,
  which would cut the installer off halfway. The rules:
  - Neither the saved manifest nor the package is trusted. The plugin
    verifies the signature, and that it is bound to the announced version,
    right before installing. A download is cut off at 500 MB, because the
    manifest that names its URL is unsigned
  - Each version is tried once. The attempt is recorded before installing,
    so a failing update cannot stop the app from starting; the banner with
    a button takes over
  - Every running instance holds a shared lock on `updates/instance.lock`,
    and applying needs the exclusive one. The Windows installer force-quits
    `Graphium.exe`, so applying while another instance is open would lose
    its unsaved edits
  - Updates are applied at most once every 24 hours, except those that
    include a security fix for the running version
  - Nothing is prepared when replacing the app would need an administrator
    (for example under `Program Files`), or in `tauri dev`
- AI / Knowledge features run inside the app via a Node sidecar:
  `scripts/fetch-node.mjs` downloads Node 22 and renames it to
  `binaries/graphium-server-<triple>[.exe]` so Tauri can spawn it as a
  sidecar. `src/lib/sidecar.ts` resolves `sidecar/server.mjs` via
  `resolveResource()` and passes it as the first argument.
- LLM API keys are stored in the macOS Keychain (service
  `com.graphium.app`, account `<model-id>`) rather than on disk. The
  sidecar is started with `GRAPHIUM_USE_KEYCHAIN=1` on macOS, and the
  first read of an existing `models.json` migrates any plaintext
  `apiKey` field into the Keychain and rewrites the file without it.
  The Keychain path is macOS-specific (`security` CLI): on **Windows and
  Linux desktop**, and on non-Tauri deployments (Docker / dev), keys live
  in `models.json` as plaintext. See `SECURITY.md` §"Key storage & threat
  model" for the recommended mitigations (disk encryption, scoped/capped
  keys) until a platform credential store is wired up.
- The webview runs under a restrictive Content Security Policy
  (`app.security.csp` in `tauri.conf.json`): `script-src 'self'` so
  injected scripts from note content / imported URLs / AI output cannot
  execute. `script-src` also carries `'wasm-unsafe-eval'`, which permits
  compiling WebAssembly (the bundled Tesseract OCR core, the fallback reader)
  but not `eval` of JavaScript; without it the OCR worker aborts and the
  fallback never finishes. `img-src`/`connect-src` allow `https:` for arbitrary
  bookmark images and user-pasted URL previews. `devCsp` additionally
  allows the Vite dev server (`localhost:5174` + its HMR websocket).
- On-device OCR models come only from fixed, commit-pinned Hugging Face URLs
  (`PaddlePaddle/PP-OCRv6_small_{det,rec}_onnx`) and are rejected unless
  their SHA-256 matches; the character dictionary is embedded in the binary.
  `ocr_recognize` receives the image's raw bytes over IPC, never a file path,
  so it cannot be pointed at other files; decoding is bounded in dimensions
  and memory, and applies the EXIF orientation so a phone photo (landscape
  pixels plus a "rotate 90°" mark) is read upright, as it is shown. Images
  are processed on the device only.
- Vision (macOS) is never handed the attacker-chosen bytes. The image goes
  through the same bounded `decode_image`, is composited onto white, shrunk
  to a long side of at most 3000 px and re-encoded as a PNG by Graphium
  itself; only that PNG reaches Vision / ImageIO. The call runs inside an
  autorelease pool with Objective-C exceptions caught, returns an error
  rather than panicking, runs on a separate thread whose result is awaited for at
  most 20 seconds (and never past the 90-second job deadline; one Vision run at
  a time), and runs entirely on the device.
- `ocr_recognize` assumes the image is attacker-chosen (web clips, shared
  notes) and that scripts in the webview can call it directly and in
  parallel. The body is capped at 64 MB (`OCR_INPUT_TOO_LARGE`); jobs run one
  at a time in Rust from decode to inference, with at most 32 waiting
  (`OCR_BUSY`); each job has a 90-second deadline checked after detection and
  before every recognition batch (`OCR_TIMEOUT`), shorter than the 120-second
  job timeout in `ocr.ts`, so a timed-out job never overlaps the next one.
  The detection input is bounded whatever the image shape (long side ≤ 3200
  and ≤ 1600 × 1600 pixels after rounding to a multiple of 32; images with a
  side under 8 px are skipped), and a poisoned lock after a panic is recovered
  rather than disabling OCR until restart.
- Two Tauri commands that touch the host are deliberately narrowed:
  `kill_pid` refuses any PID that is not Graphium's own sidecar
  (`node .../sidecar/server.mjs`), and file export goes through
  `save_bytes_with_dialog`, which opens a native save dialog in Rust and
  writes only to the path the user picks — JavaScript never supplies a
  filesystem path. With a `remember_key` (lowercase letters only; Word
  export passes `word`), Rust opens the dialog in the folder last saved to
  for that key and records the folder in `save-dirs.json` under
  `app_config_dir`; the path is never returned to JavaScript.
  The export to a folder follows the same rule with a session: the picker
  runs in Rust, and JavaScript can then only name `index.jsonld` or a file
  directly under one of four fixed subfolders with a `.md`, `.jsonld` or
  `.txt` extension, and a material by id. It cannot choose where the folder
  is, write outside it, overwrite a file, or put a script there under a name
  of its choosing; a material keeps the extension it was stored with, except
  that a runnable one gets `.bin` appended.
  The folder backup follows the same rule: `backup_to_folder` takes no path,
  opens the folder picker in Rust, answers the main window only, creates a
  new folder (never writes into an existing one) and refuses a destination
  inside the data folder. What it reads is bounded by the allow-list above,
  so pointing the data folder somewhere else first (`set_graphium_root`)
  does not turn it into a way to copy an arbitrary folder; it never follows a
  symbolic link out of the data folder. It assumes the data folder holds no
  secrets — API keys and tokens stay in the keychain, `app_config_dir` or
  localStorage — so a new store that keeps a secret under `appdata` must be
  added to the backup's deny-list.
  **Open in app** on a document material goes through
  `open_media_in_app`, which takes only a material id and its display
  name: Rust resolves the file under `media/`, writes an **editable copy**
  to `appdata/opened/<fileId>/<display name>` (path separators and
  characters Windows rejects are stripped from the name) next to
  `.graphium-base`, the SHA-256 of what it copied, and hands that copy to
  the OS default app through the opener plugin. A file whose real
  extension is an executable, script, shortcut or installer type (`exe`,
  `bat`, `lnk`, `ps1`, `app`, `command`, `sh`, ...) is never copied or
  opened — the command returns `blocked-executable-type:<ext>` and the UI
  says it cannot be opened from here; saving the material is not
  affected. The original is never
  handed out, so saving in Word or Excel cannot silently change the bytes
  that notes and knowledge cite. Opening again never overwrites a copy that
  was edited. On start and whenever the window regains focus,
  `OpenedCopyNotice` calls `list_changed_opened_copies` (copies whose hash
  no longer matches `.graphium-base`; Word's `~$` lock files and `.tmp`
  files are ignored) and asks the user what to do with each. **Bring edits
  in** on a material nothing cites runs `adopt_opened_copy`, which replaces
  the file under `media/` through a temp file and returns the new
  `contentHash`; on a cited material, `read_opened_copy` feeds the bytes to
  the normal upload path as a new material with `revisionOf`
  (DATA_MODEL.md §2.7), and `rebase_opened_copy` moves the copy under the
  new id so later saves edit the new, not-yet-cited version instead of
  piling up versions. **Discard edits** runs `discard_opened_copy`, which
  deletes the copy. All five commands take only material ids.
- **Data places** (linked files; shape in DATA_MODEL.md §6.5) are nine
  commands that point at files without copying them, and read one only when
  the user opens it: `place_list`, `place_register`, `place_rename`,
  `place_remove`, `place_pick_files`, `place_stat_many`, `place_open`,
  `place_reveal` and `place_read_file`.
  The wrapper is `src/features/linked-files/places.ts`; the Rust side is
  the `place_*` block in `src-tauri/src/lib.rs`. The guards:
  - **JavaScript never supplies a filesystem path.** A place is added only
    through a native folder dialog opened by Rust (`place_register`), and a
    file is chosen only through a native file dialog opened by Rust
    (`place_pick_files`, up to 500 files at a time, which answers with a
    place id and a relative path for each, or "outside every place"). Everything else takes a place id and a
    relative path. The absolute path of each place lives only in Rust's
    per-device ledger (`places.json` under `app_config_dir`).
  - **The relative path is checked first.** It must be non-empty, at most
    4096 bytes, `/`-separated with no leading `/`, and no segment may be
    empty, `.` or `..`, contain `\`, NUL or a control character (and, on
    Windows, `:`).
  - **Symbolic links are not followed.** The joined path is looked at with
    `symlink_metadata`; a link, or anything that is not a regular file,
    counts as "missing". The same holds for the `.graphium-place.json`
    marker, which is also opened with `O_NOFOLLOW` on Unix.
  - **What is opened is the resolved real file.** The path is
    canonicalized and must still be inside the place's canonicalized root
    (a directory in the middle that is a link out of the place is
    refused); the type is judged on that real file, and that same path is
    what goes to the opener plugin. The ledger's stored root must still
    resolve to itself, so a folder swapped for a link since registration is
    refused. Just before the path is handed to the OS it is checked once
    more (still a regular, non-link file, and `canonicalize` still returns
    the same path). A swap in the very short gap between that check and the
    OS opening the file cannot be ruled out; because only allow-listed kinds
    are opened, a swapped file still cannot be executed.
  - **Only an allow-list of kinds is opened.** `place_open` opens a file
    only when its lower-cased extension is in a fixed list (documents,
    spreadsheets, slides, plain text / CSV, images, audio, video, PDF),
    its name does not end in `.` or a space (Windows would drop it and open
    a different file). The executable bit is deliberately not consulted: SMB
    shares and exFAT show every ordinary file as `-rwx------`, and the OS
    opens allow-listed kinds in a viewer even when it is set. Anything else
    returns `PLACE_OPEN_NOT_ALLOWED:<ext>` and the UI points the user to
    **Show in folder**. It is a list of what is allowed, not of what is
    blocked. `place_reveal` shows the file in the OS file manager and does
    not open it, so it is not limited by kind.
  - **A file is read only when the user opens it.** Apart from
    `place_read_file`, the commands return `metadata` (size, modified
    time) or hand the file to the OS, and the only other content Rust reads
    is the marker file, capped at 64 KiB. `place_read_file(place_id,
    rel_path, purpose)` returns the bytes of one file, and the UI calls it
    only from a button the user pressed (**Show contents**, **Import as
    table**, or re-importing a table): never on listing, checking the state,
    search, AI, sharing or export. Its guards:
    - `purpose` is `preview` or `data`; anything else is refused.
      `preview` reads `pdf`, `png`, `jpg`, `jpeg`, `gif`, `webp`,
      `bmp`, `heic` and `avif` (not `svg`, which can carry script) up to
      100 MiB. `data` reads `csv`, `tsv`, `txt` and `dat` up to 200 MiB.
      The lists are of what is allowed. A file of another kind (or none)
      returns `PLACE_READ_NOT_ALLOWED:<ext>`; a file over the limit returns
      `PLACE_READ_TOO_LARGE:<limit in bytes>`.
    - It reuses the checks above (relative path, place reachability with its
      time limit, real path inside the root, no symbolic links, re-check
      right before opening) and then opens the file with `O_NOFOLLOW` and
      `O_NONBLOCK`, requires a regular file (a FIFO cannot hang it) and
      stops reading at the limit even if the file grows meanwhile.
    - At most 2 reads run at once across the app (more return
      `PLACE_READ_BUSY`), and a call that takes longer than 60 s (`preview`)
      or 120 s (`data`) returns `PLACE_READ_TIMEOUT`. The slot is held by
      the reading thread, so a stalled read cannot pile up past the limit.
      The initial buffer is at most 8 MiB. On Windows the file is opened
      with `FILE_FLAG_OPEN_REPARSE_POINT` and refused when the opened
      handle is a link (a reparse point that names another file). Files
      a sync service keeps in the cloud (OneDrive) carry a reparse point
      too; those are opened again normally. On every OS the path is
      canonicalized again after opening and must still be inside the root,
      have the same final name and an allowed extension. Relative paths with
      a Windows reserved device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9, with
      or without an extension) are refused on every OS.
    - Only the `main` window may call it. The bytes go back to that caller
      only: Rust keeps no cache and writes nothing to disk, and the UI shows
      them through a `blob:` URL it revokes on close, or hands the decoded
      text to the import dialog. The original is not registered as an asset.
    - Re-importing checks twice before it reads. The table's source
      `fileId` must be a linked material the open note uses (`usedIn`), and
      the (`fileId`, place, path) triple must be in a ledger of imports the
      user confirmed on this device (`linked-import-ledger.ts`,
      `localStorage`, at most 500, oldest dropped; never in the note, the
      index or a share). A table that is not in the ledger (shared with
      you, or its source edited) asks in an in-app dialog, naming the
      place and path, before anything is read; declining reads nothing.
    - What the guards above do not change: a linked file's contents are
      never given to AI, search, ingest or sharing. A table imported from it
      is an ordinary table in the note.
  - **Too-broad folders are refused.** `place_register` rejects a
    filesystem root or drive, the home folder and its parents, and
    Graphium's own data folder and app config folder (inside them or
    containing them).
  - **Only the `main` window may call them** (`require_main_window`), not
    the viewer window. `place_stat_many` takes at most 2000 items and
    checks each place's root on a separate thread with a 3 second limit, so
    a stalled share or NAS marks its links `unreachable` instead of
    freezing the app. The same check (at most one in flight per place; later
    callers wait for it) gates `place_list`, `place_open`, `place_reveal` and `place_read_file`,
    and a place that times out is listed as not reachable without reading
    its marker.
  - Unregistering (`place_remove`) only deletes the ledger entry; it never
    touches the marker or any file.
  Not verified on Windows or against sync services' placeholder files
  (cloud-only files that are not downloaded yet); both are expected to
  behave but have not been tested.
- Sidecar stdout/stderr is appended to `~/Library/Logs/Graphium/sidecar.log`
  on macOS (`<data_local_dir>/com.graphium.app/logs/sidecar.log` on other
  platforms). The file is rotated to `sidecar.log.1` once it exceeds
  5 MB, so old entries do not grow without bound.
- The sidecar carries an identity so a stale process is never reused. The
  app injects `GRAPHIUM_APP_VERSION` (its own build version) and
  `GRAPHIUM_PARENT_PID` (the app process id) when it spawns the sidecar, and
  `/api/health` echoes `version`, `pid` and `dataDir`. On startup
  `src/lib/sidecar.ts` reuses an already-running sidecar only when it proves
  it knows this launch's secret (see the per-launch secret below); the secret
  changes at every launch, so a sidecar left over from another launch (before
  an auto-update, or an orphan) or any other program on port 3001 fails the
  check and is sent `SIGTERM` and replaced. `dataDir` and `version` in the
  reply are not trusted for this decision. The sidecar additionally runs a watchdog that
  exits as soon as `GRAPHIUM_PARENT_PID` is gone, so it can never outlive the
  app and orphan port 3001 — an orphan would otherwise let a newer app reuse
  old code and return 404 for routes added after that build. All of the above
  runs on the sidecar's event loop (the `SIGTERM` handler, the watchdog timer,
  the HTTP reply the startup check looks for), so none of it works while a
  long synchronous job blocks that loop. Three measures cover that case on
  macOS / Linux: (1) every `SIGTERM` the app sends is followed up by a
  detached `sh` that sends `SIGKILL` 3 seconds later if the process is still
  a sidecar (`spawn_kill_escalation`; it survives the app's own exit);
  (2) right before spawning, `start_native_sidecar` asks the OS (`lsof`) who
  holds the port and `SIGKILL`s any Graphium sidecar still there, without
  relying on an HTTP reply (`kill_stale_sidecars_on_port`; other programs
  are never touched); (3) the sidecar runs a second parent watchdog in a
  worker thread (`src/server/parent-watchdog-worker.ts`), which has its own
  event loop and `SIGKILL`s the process 5 seconds after the parent is gone
  if the main-thread watchdog has not already exited. On Windows —
  where killing a parent process does not kill its children, and a running
  `node.exe` locks its file so an installer cannot overwrite it — the app
  additionally assigns the sidecar to a Job Object with
  `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` (`sidecar_job` in
  `src-tauri/src/lib.rs`), so the OS reaps it the moment the app exits, and
  the NSIS installer runs a pre-install hook
  (`src-tauri/windows/hooks.nsh`) that first kills the running app's whole
  process tree (`taskkill /F /T` — child-first kills would race the app's
  own sidecar auto-restart) and then stops any leftover orphan sidecar
  processes before copying files.
- The sidecar binds to loopback only (`127.0.0.1`; override with
  `GRAPHIUM_BIND_HOST`). Outside the desktop app, most of the local API is
  unauthenticated, so the server must never be reachable from other machines
  on the network (plain dev and Docker without `GRAPHIUM_AUTH_TOKEN`). The Docker image sets
  `GRAPHIUM_BIND_HOST=0.0.0.0` instead, because inside a container the exposure boundary is the container
  port mapping.
- **The desktop app's local API is guarded by a per-launch secret.** Other
  programs on the same machine (and browser extensions) can reach
  `127.0.0.1:3001`, so the app reuses the self-host token mechanism
  (`GRAPHIUM_AUTH_TOKEN`, `src/server/auth-token.ts`) with a value nobody
  types. Rust creates it once per launch (two uuid v4 values, 64 hex
  characters, held in memory only, never written to a file or to
  `sidecar-log`), hands it to the sidecar as `GRAPHIUM_AUTH_TOKEN` together
  with `GRAPHIUM_DESKTOP=1`, and returns it from the `get_api_token` command,
  which only the `main` and `viewer` windows may call. The webview wraps
  `fetch` (`src/lib/api-auth-fetch.ts`) and adds `X-Graphium-Token` to
  requests for the API origin only. Exceptions: the Web Clip endpoints used
  by the Chrome extension (guarded by their own clip token and Origin check),
  `GET /api/health` (a minimal reply with `pid` and `desktop: true` when
  unauthenticated, so the app can recognize and replace a sidecar started
  with a different secret), and — desktop only — `GET`/`HEAD`
  `/api/url/image-proxy` and `/api/url/pdf-proxy`, because `<img>` cannot
  attach headers or cookies to a cross-origin request. Both only fetch
  a URL and return none of the user's notes; without the secret `image-proxy`
  and `pdf-proxy` refuse loopback, LAN and private destinations (`strict`), and
  only requests carrying the secret keep the narrower `pdf-proxy` rule. The
  PDF viewer hands the secret to pdf.js (`httpHeaders`), so PDFs on the local
  network still open; the `pdf-proxy` exemption is the fallback for a request
  that arrives without it. The desktop sidecar sets no auth cookie. At boot it
  moves the secret out of its environment (`captureDesktopAuthToken` in
  `src/server/auth-token.ts`), so the programs it launches (Copilot CLI,
  `claude` / `codex`, `security`, a login shell) do not inherit it. The
  environment the process was started with can still be visible to a
  process of the same OS user (for example with `ps eww`);
  the guard is against other programs and browser extensions that only reach
  the HTTP port, not against code running as the same user. `/api/storage/capabilities`
  reports `requiresAuth: false` on the desktop so the UI never asks for a
  token. Before the UI attaches the secret to anything, it checks that the
  process on port 3001 is its own sidecar, without sending the secret: it
  sends a random 32-byte challenge (`GET /api/health?challenge=<hex>`) and the
  sidecar answers with `proof = HMAC-SHA256(secret, "graphium-sidecar-proof-v1:" + challenge)`
  (desktop only; `desktopSidecarProof` in `src/server/auth-token.ts`,
  `probeTauriSidecar` in `src/lib/api-auth-fetch.ts`). Until the proof
  matches, the UI sends neither the secret nor any request that would carry
  it, so a program that took port 3001 first (for example another user on a
  shared computer) cannot collect the secret. The result is reused for five
  seconds and dropped when the sidecar exits, a request fails to connect, or
  one comes back `401`. Requests that never carry the secret (the image relay
  loaded by `<img>`) are not gated by this check.
- **Mobile capture inbox.** Media shot on a phone reaches the desktop
  through a folder the user already syncs (iCloud Drive, Dropbox,
  Syncthing — the desktop side of Graphium never talks to those services).
  Files land in `<inbox-root>/Inbox/`; four Tauri commands enumerate that
  directory (`inbox_list`, returning name/size/mtime), read one file as
  base64 (`inbox_read`), delete an imported file (`inbox_discard`) or move
  it aside into `<inbox-root>/Inbox/_imported/` (`inbox_mark_imported`).
  All four reject an empty root and any name containing a path separator,
  NUL or `..`, so the reachable surface is exactly one flat directory.
  A fifth command, `inbox_write`, is the sending side: the iPad and iPhone
  app uses it to copy captured memos and files into the same `Inbox/`
  (up to 200 MB each). It writes direct children only, from the main window of the iPad and iPhone app (no names starting
  with `.`), never overwrites, never creates the root folder itself, and
  writes through a hidden temporary file that `inbox_list` does not show.
  Symbolic links placed inside `Inbox/` are skipped (`inbox_list` uses the
  directory entry's own type; `inbox_read` and `inbox_mark_imported`
  refuse them), and `inbox_read` refuses a file over 1.4 GB without
  reading it, so that one file fails on its own and stays in the inbox
  while the rest import. The
  inbox is a staging area rather than a category: importing hands the
  bytes to the active storage provider, so the file becomes an ordinary
  asset in the media library and leaves the inbox. After a successful
  import the inbox-side file is **deleted by default** — the content
  already landed in the vault, so only a redundant copy is removed and no
  processed files pile up in the synced cloud folder; a toggle in the
  inbox's folder settings keeps processed files in `_imported/` instead.
  Failed items are always left in the inbox for retry. Imports are
  idempotent — the content SHA-256 is matched against captures already in
  the media index — and the origin survives as an optional `capture`
  record on the media entry. The web build has no filesystem to
  enumerate, so the inbox is desktop-only.
  Besides media, the inbox understands Graphium's own capture files:
  versioned JSON documents with the dedicated `.graphium.json` extension
  (`{"graphium": 1, "kind": "memo" | "url", ...}`) that the phone writes
  for memos and URL bookmarks. The importer recognizes them by extension
  *and* payload shape — never by extension alone, so a user-placed plain
  `.json` is not hijacked — and lands them as real entities through
  injected handlers: a memo becomes an entry in the capture store (its
  phone-side `createdAt` preserved), a URL becomes a URL-bookmark entry in
  the media index carrying the metadata the phone already fetched. A
  malformed or newer-versioned capture file falls through to the ordinary
  asset import, so no data is ever dropped.
- **Phone side: send queue.** The phone cannot write into the synced
  folder itself (iOS has no File System Access API), so captures taken in
  the mobile view enter a store-and-forward queue first
  (`src/features/mobile-capture/inbox/push/`): each file is persisted
  blob-and-all into IndexedDB the moment it is shot, renamed to
  `graphium-<YYYYMMDD-HHmmss>-<seq>.<ext>` (MIME-first extension), and
  survives auth expiry, upload failures and the PWA being killed. The
  mobile home is built around this queue: a fixed bottom capture bar
  (Write / URL / Photo / Video / Voice / Library) enqueues straight into
  it and the pending list stays pinned to the top of the content — the
  Send action sits at the right edge of the queue's heading row, and the
  header carries a connection chip — until it drains; there is no
  separate send sheet. Voice is the one capture button that does not hand
  off to a file picker: it records in-app (`MediaRecorder` behind
  `AudioRecorderSheet`, preferring `audio/mp4` so Safari can both record
  and replay it, falling back to Opus in WebM/Ogg named `.weba` / `.oga`
  so the extension alone still reads as audio). The HTML Media Capture
  `capture` attribute can only express a camera facing mode, and iOS
  Safari answers `accept="audio/*"` plus `capture` with the *video*
  recorder — so a device without `MediaRecorder` falls back to a plain
  file picker carrying no `capture` attribute at all. Written captures ride the same rail: the bar's
  Write (memo) and URL buttons reuse the existing input dialogs but
  serialize the result into a `.graphium.json` capture file (named
  `graphium-<stamp>-<seq>-<kind>.graphium.json`) and enqueue it next to
  the photos, instead of saving into this device's own stores —
  everything captured goes to the inbox. Queue rows show memo captures as
  a note icon with the first line of text and URL captures as a link icon
  with title and domain. The primary transport drains the queue serially to the
  user's own cloud storage, either Google Drive or OneDrive. Google
  Drive receives `Graphium/Inbox/` via OAuth (GIS token model,
  `drive.file` scope only, no secret; ≤5 MB multipart, larger files
  resumable), from where Google Drive for desktop syncs it into the
  folder inbox above. OneDrive receives `Apps/Graphium/Inbox/` via the
  Microsoft identity platform (authorization code flow with PKCE, no
  secret, no Microsoft script loaded: sign-in opens
  `login.microsoftonline.com` in a small window and never passes
  through a Graphium server). The sign-in uses the `/common` endpoint,
  so both personal and work or school accounts reach Microsoft's
  sign-in. Personal accounts work; a work or school account connects
  only if its organization lets users consent to the app, and
  otherwise Microsoft shows "Need admin approval" (the reason is shown
  by Microsoft rather than a bare "account not found"). The scopes are
  `Files.ReadWrite.AppFolder` (Graphium's own app folder only, so the
  rest of the OneDrive is out of reach) and `offline_access`; files go
  to Microsoft Graph (`graph.microsoft.com`) as chunked uploads of
  10 MiB each, and the OneDrive sync app carries them into the folder
  inbox above. Everything sent this way — media, memos, URL
  captures — is stored as ordinary files in the user's own cloud storage;
  transfers use TLS, but there is no end-to-end encryption. Google's
  SPA tokens expire after about an hour, so a token failure aborts the
  drain and leaves the remaining items queued for the next connect.
  OneDrive keeps an access token (about an hour) and a refresh token
  that expires 24 hours after sign-in and is not extended by use; both
  sit in the device's `localStorage`. Within those 24 hours the token
  is renewed without a window, and after that a small Microsoft window
  opens again from a user tap, as with Google. Disconnect removes the
  device's tokens only: Microsoft offers no revocation API, so the
  grant itself is withdrawn at `account.live.com/consent/Manage`.
  The sign-in return page is `public/app/auth/onedrive.html`, and the
  result comes back over a same-origin `BroadcastChannel` and
  `window.opener.postMessage` (target: its own origin), accepted only
  when `state` matches. Captures
  enqueue regardless of OAuth setup — the queue itself lives in this
  device's IndexedDB — and when no client ID resolves the queue shows
  setup guidance at send time; only when IndexedDB itself is unavailable
  does a capture drop back to this device's own media library. Avoiding
  OAuth altogether needs no Graphium code: the OS
  share sheet can save a capture into the synced `Graphium/Inbox`
  folder by hand (Photos → share → the Files/Drive app → the synced
  folder, the same on iOS and Android), and the desktop inbox imports
  those files exactly the same way.
- **Phone side: settings.** The capture-history home above is the only
  mobile experience — there is no opt-in step and no alternate home to
  fall back to. The phone never opens the full settings modal (the
  desktop's inbox-folder wording is meaningless there); instead a header
  gear opens a phone-only minimal settings sheet: storage (status,
  connect/change, disconnect, and the folded client-ID override),
  language and app version. Connecting goes through a storage picker
  (Google Drive or OneDrive, both selectable) reachable from that sheet
  and from the queue's own Connect storage button; the provider that
  actually connected is remembered (`graphium-push-provider`) and
  `createPusher()` builds the matching pusher from it
  (`push/drive-pusher`, `push/onedrive-pusher`, with
  `push/onedrive-auth`). Changing storage clears the tokens of the side
  no longer used. For Google, the OAuth
  client ID resolves from the per-device override first, then from the ID
  bundled with the build, so pushing works out of the box; the override
  remains as the escape hatch for self-hosting or a dead bundled ID, and
  its Advanced section is hidden while OneDrive is the destination.
  Sending is available on both the web and desktop builds — only the
  receiving inbox is desktop-only, because only there is there a
  filesystem to enumerate.
- **Connecting storage is phone-only; the desktop only receives.** The
  OAuth tokens (Google or OneDrive) and the client-ID override all live
  in per-device `localStorage`, so connecting on the desktop would grant
  the desktop an upload token the phone never sees — and the desktop
  never uploads. On top of that, Google Identity Services authorizes
  through `window.open`, which the Tauri WebView cannot open at all. The desktop
  therefore offers no connect, disconnect or client-ID control. Its
  Settings → Storage → Mobile upload section carries exactly the
  desktop's own half of the job: the inbox root picker (same shape as
  the shared-folder pickers; for OneDrive it points at the synced
  `Apps/Graphium` folder, for Google Drive at the `Graphium` folder,
  and Graphium reads the `Inbox` inside) and the "keep processed files in
  `_imported/`" toggle, plus a locally rendered QR code (`qrcode.react`,
  inline SVG — no network) that opens Graphium on the phone, where the
  storage connection is actually made. Both settings live in the same
  `localStorage` keys the inbox view's folder menu writes; the setters
  broadcast a `graphium-inbox-config-changed` event so either entry point
  reflects a change made in the other without a reload. The QR target is
  the serving origin plus `BASE_URL + app/` in the web build (so a
  self-hosted LAN deployment encodes an address the phone can reach) and
  the public app URL in the desktop build, whose `tauri://` origin is not
  reachable from anywhere else.
- Shipped targets: macOS Apple Silicon (`aarch64-apple-darwin`) and
  Windows x64 (`x86_64-pc-windows-msvc`). Other targets are unverified.
  The macOS minimum is 11.0 (`bundle.macOS.minimumSystemVersion`), the
  first release every Apple Silicon Mac runs, so no Apple Silicon user is
  left out; it was raised from Tauri's default 10.13 because whisper.cpp
  uses `std::filesystem`, which the SDK only allows from 10.15. Meeting
  recording needs ScreenCaptureKit (macOS 12.3+), so `build.rs` links that
  framework weakly (`-weak_framework`): on 11.0–12.2 the app still starts
  and only starting a recording of the other side fails with an error.

**Web clip (Chrome extension).** `extensions/chrome/` is a Manifest V3
extension (plain JavaScript, no build step) that clips what the user reads
in the browser into the desktop app. Selecting text and clicking the toolbar
icon (or `⌥⇧C` on macOS / `Ctrl+Shift+Y`, or **Clip to Graphium** in the
right-click menu) sends `{ url, title, text?, doi?,
clippedAt }` to the local sidecar at `POST http://127.0.0.1:<port>/api/clip`;
the sidecar only drops it into `<DATA_DIR>/clip/inbox/<id>.json`. The app
polls `GET /api/clip/inbox` (every few seconds and on focus), and
`src/features/web-clip/` turns each clip into existing records: the URL
becomes a URL material (matched by DOI, then by the URL without `#…` and
tracking parameters) in a "Web clips" folder, and the selection becomes a
memo whose `sourceAsset` is that material. No note is created: the memos of a
page are read from the material (the memo button in its side peek). Earlier
versions also appended each memo as a quote to one note per page; those notes
are left as they are. Within one poll the app remembers the materials it has
just registered, so two clips from the same page never register the page
twice even when the index it reads is a render behind. Only the app writes
memos and materials; the sidecar never touches them, because the memo index
is saved as a whole and two writers would lose each other's changes.
The app acknowledges each clip with `DELETE /api/clip/inbox/:id` after the
memo exists. When Graphium is closed the extension keeps clips in
`chrome.storage.local` (up to 200) and resends them later. The extension asks
only for `activeTab`, `contextMenus`, `scripting`, `storage` and
`http://127.0.0.1/*`; it reads a page only when the user clips, and only that
tab. See §6.1 for the pairing token. For the Chrome Web Store,
`pnpm ext:pack` zips the folder (without tests, README and `store/`) into
`dist-extension/`; the listing text, permission justifications and images
live in `extensions/chrome/store/`, and the extension's privacy policy is
`public/web-clip-privacy.html`.

**Instruments and robots.** A furnace's or a robot's control software can
send each run's result to the local sidecar at
`POST http://127.0.0.1:<port>/api/instrument/runs` (JSON: `series`,
optional `title`, `status` `queued` / `running` / `succeeded` / `failed` /
`aborted`, `startedAt` /
`endedAt`, flat `parameters`, `results.table` as CSV text, `results.note`, and
an `idempotencyKey`). Each instrument is registered by name in Settings →
Connections → Send from your phone or browser → Receive from instruments and
robots and gets its own token (§6.1).
The sidecar only drops the run into
`<DATA_DIR>/instrument/inbox/<device id>/`: `<run id>.json` (a small summary:
series, title, status, times), `<run id>.body.json` (parameters and note)
and `<run id>.csv` (the result table); the same `idempotencyKey` from the same
instrument lands on the same files, so a retry never makes a second run, and a
run still waiting is replaced by what was sent last (answered `updated`). An
instrument can therefore send a run as `running` when it starts and send it
again with the same key and the result when it ends. Only waiting runs are
replaced: a run already imported is no longer in the inbox, so nothing in a
note changes, and a result sent again after its import is dropped at the next
import rather than applied. A replacement is written in full before it takes
the earlier run's place, so a failed write leaves the earlier run as it was.
When the app removes a run after importing or dismissing it, it names the
version it read (`DELETE /api/instrument/inbox/:id?rev=`); a run replaced since
then is kept (409) and shows up again. An import re-reads each run first and
skips any that went back to `running` or moved to another series meanwhile. The key must be unique per run for each instrument. The app polls
`GET /api/instrument/inbox` (every 10 seconds, every 60 when the inbox is empty,
and on focus), which returns the summaries only, and shows the runs on the
import screen, grouped by instrument and series. A run's parameters, note and
table are read with `GET /api/instrument/inbox/:id` only when it is imported.
`src/features/instrument-runs/` turns a group into a note only when the user
presses Import: the first import creates one note per series in an
"Instrument runs/<instrument name>" folder (a runs table with one row per run and one column per
parameter, then one section per run with its result table and the CSV kept as a
material), and later imports append rows, new parameter columns and run
sections to the same note. Runs that are still `queued` or `running` are shown
but not imported; they stay in the inbox until the instrument sends their
result. Which note belongs to which series, and which runs
were already taken in, live in `appdata/instrument-series.json`, so a run
sent again after its import is removed without a second copy. The series
note is not written while it is open in the editor (the import waits with a
notice), because autosave would overwrite it. Cells that a spreadsheet would
read as a formula (starting with `=`, `+`, `-`, `@`, a tab or a carriage
return, unless the whole cell is a number such as `-1.5` or `3e-4`) are
prefixed with `'`, in the note's tables and in the CSV kept as a material (the
CSV is not rewritten: the `'` is inserted at the start of those cells only, so
comment lines, quoted line breaks and spacing stay as sent). The runs table
takes at most 100 parameter columns (further parameters go to that run's note
cell as `name=value`). A result becomes a table only up to 500 rows, 100
columns and 5,000 cells, and one import puts at most 50,000 result cells into
the note; anything beyond is kept only as the CSV material, so a note cannot
grow too large to open. The edit is recorded as `instrument_run_adopt` with the instrument as
the agent ([DATA_MODEL.md §2.4](./DATA_MODEL.md#24-document-provenance-edit-log)).
The route exists only where the Node server runs (desktop app, self-hosting),
not on Vercel.

### 4.3 Self-hosted (Docker)

- Entry: `docker-compose.yml` (or `docker-compose.standalone.yml` for the
  editor-only flavor). An optional Crucible Registry is added with the overlay
  `docker-compose.registry.yml`; it is not started by default
- Server: `src/server/index.ts`, a Hono app on `@hono/node-server`
- Storage: `server-fs` provider; notes live on the host filesystem
- AI: ships with LLM and embedding endpoints wired up
- Process user: the image starts through `docker/entrypoint.sh`, which drops
  root with `su-exec` before running the server (compose also sets
  `no-new-privileges`). When unsure it falls back to starting as root, as
  earlier versions did, rather than failing to start. In order: a container
  started with `user:` is left alone; under rootless Docker / Podman (uid 0
  maps to an unprivileged host uid in `/proc/self/uid_map`) nothing is
  changed; if the user cannot be switched at all (`SETUID` / `SETGID`
  dropped) it stays root; if `DATA_DIR` is owned by a non-root uid (a
  bind-mounted host folder, or a volume already fixed) the server runs as
  that uid:gid — unless root-owned files from an earlier version are left in
  its top two levels, in which case it stays root (so existing notes remain
  writable) and logs the `chown` that would let it switch; if it
  looks root-owned but `node` can already write it, the server runs as `node`
  without touching it; otherwise (data written by earlier root-running
  versions) it is `chown`ed to `node` once. If that `chown` fails the server
  starts as root with a warning. `GRAPHIUM_RUN_AS_ROOT=1` keeps the old root
  behaviour.

### 4.4 MCP server (stdio)

Graphium also ships as an [MCP](https://modelcontextprotocol.io) server, so
an outside agent (Claude Desktop, Claude Code, or anything else speaking MCP)
can read your vault, add notes to it, maintain the knowledge layer
(topics and answer pages), and act as the model for claim extraction — never
editing the notes themselves.

- Sources marked "Don't reference": `src/mcp/trust.ts` reads
  `appdata/ai-trust.json` (DATA_MODEL.md §5.5) and applies the same rule
  as the app (`src/features/source-trust/trust-resolve.ts`). To an MCP
  client such a source does not exist: it is left out of lists and search,
  a tool given its id answers as it does for an unknown id, and its title
  and text are left out of the source lists and lineage of pages that
  remain, and operations that touched it are neither listed nor named in
  the operation log. A memo follows the note or material it is attached
  to. Ids are compared after Unicode normalization and case folding
  (`idKey` in `src/mcp/trust.ts`), and a material id also matches with a
  trailing file extension: a tool's id becomes a file name, and macOS and
  Windows open the same file for `ABC` and `abc`. The sets are cached on the modification times of
  the marks file, the two indexes and the memo list, so a mark changed in the app applies
  on the next tool call. A marks file that exists but cannot be parsed makes the tools
  fail rather than continue without the marks.

- Server instructions: `src/mcp/server-instructions.ts` is returned in the MCP `initialize` response (built in `src/mcp/create-server.ts`). It asks the assistant to offer, in one line, to save a conversation at a natural stopping point, and never to save unasked. It is a request to the model, so whether it asks is up to the client and model.
- Entry: `src/mcp/index.ts`, bundled by `pnpm bundle:mcp` into
  `dist-mcp/graphium-mcp.mjs` (a single file, run with `node`)
- Desktop distribution: `scripts/bundle-server.mjs` also runs
  `bundle-mcp.mjs --app`, which writes `src-tauri/mcp/graphium-mcp.mjs`
  (mammoth bundled in) plus the part of `pdfjs-dist` that
  `src/mcp/pdf-text-node.ts` loads (legacy `pdf.mjs` / `pdf.worker.mjs`,
  `cmaps/`, `standard_fonts/`, `package.json`) under
  `src-tauri/mcp/node_modules/`. `tauri.conf.json` ships it as the
  `mcp/**/*` resource next to `sidecar/`, so the app's own Node runs it and
  it updates with the app. `pnpm test:e2e:mcp -- --app-bundle` copies that
  folder outside the repo and runs the smoke test against it
- Registration from the app (**Settings → Connections → Use your notes from other
  AI assistants**): the sidecar route `/api/assistant-connect`
  (`src/server/services/assistant-connect.ts`) resolves the bundled script
  as `<sidecar dir>/../mcp/graphium-mcp.mjs` and the command as
  `process.execPath` (the bundled Node). Claude Desktop: it adds only
  `mcpServers.graphium` to `claude_desktop_config.json` (backup kept as
  `.graphium-backup`, written via a temp file and rename, invalid JSON never
  overwritten) and refuses while Claude is running, because Claude writes
  the file back on quit. Claude Code / Codex: it runs
  `claude mcp add --scope user` / `codex mcp add` (after a `remove` of any
  previous `graphium`); when the CLI is not found it returns `no-cli` and the
  UI shows the command to paste. Status is read from the config files
  (`~/.claude.json`, `$CODEX_HOME/config.toml`) without launching a CLI:
  `registered` when `graphium` points at the bundled script, `outdated` when
  it points elsewhere. The POST accepts only `application/json`, like the
  other state-changing sidecar routes
- Transport: stdio — the client spawns the process
- Lifetime (`src/mcp/exit-when-replaced.ts`): a client keeps one process per
  open session, so after an app update the open sessions would keep running
  the old version. The process records the stat (mtime, size, inode) of its
  own script (`process.argv[1]`) at start and exits once it changes (or the
  file is gone) — checked after each response it sends and every 60 seconds
  while idle, and only when no request is in flight, so it never cuts a
  reply short. The client spawns the new version on its next tool call. It
  also exits when stdin ends, so it does not outlive its client. Before
  exiting it flushes stdout (pipe writes are asynchronous on macOS)
- Storage: **the vault files directly**, not a `StorageProvider`. It resolves
  the root from `GRAPHIUM_ROOT`, then the desktop app's `config.json`, then
  `~/Documents/Graphium` — the same order as the Claude Code skill in
  `scripts/claude-code-skill/save-to-graphium/`. When listing a vault folder is
  refused (macOS privacy protection on `~/Documents` for a process the client
  spawned — `EPERM` on `scandir`), the scan for notes missing from the index is
  skipped and the tools answer from the index alone instead of failing
- Reading, searching and adding notes (`create_note` / `save_answer`) need no
  running Graphium: the app can be closed, or not installed at all. The tools
  that rewrite knowledge pages — and `set_source_date`, the one tool that edits
  an existing note — refuse while the app runs (see "Running app" below).
  `propose_note_revision` works either way because it does not edit the note:
  it leaves an offer that the running app shows

This target deliberately does **not** reuse the Node server (§6). The server
exists to hold API keys and talk to LLMs; the MCP server holds neither, because
the model calling it lives on the client side.

Tools:

| Tool | What it answers |
|---|---|
| `search_notes` | full-text search over titles, bodies, step names and labels, plus the AI summaries of the note's recordings (a hit found only there is marked in the snippet); `kind` filters by `note`/`topic`/`answer`/`claim`/`insight`/`wiki`; `folder` keeps only notes in that folder (or its child folders) and the knowledge derived from them (`collectFolderScopeIds`, the same set the standalone chat's folder chip uses, §3.3) |
| `get_note` | one note as Markdown, plus its steps, labels, links, and — for a wiki doc — its knowledge-layer fields (topic membership, source claims, sources by name, conflicts). Memos attached to the note (`appdata/captures.json`, `sourceNote.fileId` = this note; archived and trashed ones left out) are listed before the body with what each is attached to: a step, a block inside a step, a connection between two steps or two operations (`sourceEdge`), or the note as a whole (`mcp/note-memos.ts`; the newest 100 memos in the order written, 1,000 characters each, never the author's address; malformed entries in `captures.json` are skipped so a broken memo never fails the read). Opening a page (here or with `get_topic`) is recorded as an AI use in `appdata/ai-usage-*` (DATA_MODEL.md §2.4 "AI usage records"). With `blockIds: true` every block that prints anything is preceded by a `<!-- block:<id> -->` line, so `propose_note_revision` can point at blocks. Recordings (`meetingTranscript` blocks) are listed before the body with their start time, length and AI summary (`media/<fileId>.summary.json`), labelled as AI-made; the clean copy and transcript are never returned. With `maskSensitive` on, (in any note that points at the recording) only a `masked` summary is returned; a recording that is in the Trash, marked "Don't reference" or no longer on disk is not mentioned; once the summary has been written out (`summaryBlockIds`, or a minutes note) the stored one is not returned, because the note's text may have been corrected since (`mcp/voice-notes.ts`) |
| `get_note_steps` | the procedure in order, with the materials, tools and conditions of each step. Memos attached to a step (or a block inside it) follow that step, and memos attached to a connection between two steps come after the list as `from → to: text` — endpoint names are the current step titles, falling back to the names saved with the memo when a step is gone (`mcp/note-memos.ts`, shared with `get_note`). Memos outside the steps are only counted here. `format: "mermaid"` returns it as a Mermaid flowchart instead: `provDocToFlowGraph(generateProvDocument(pageToGeneratorInput(page)))` (the same projection StepFlow draws), at most 60 steps, links to other notes as separate nodes |
| `find_notes_using` | which notes used this material / tool / condition / output, or computed this value in a calc block (kind `calculated`, by variable name or the line's comment; its `entityIds` are the `export_prov` Entity ids) |
| `list_entities` | what is labelled across the whole vault, and the values computed in calc blocks, most-shared first |
| `list_topics` | index of topics (title + one-line summary + how many sources, or claims for a legacy topic, it draws on), with the total before `limit` — read this before `get_topic`. `folder` keeps only topics derived from notes in that folder |
| `get_topic` | one topic's body plus what it cites: for a source-based topic the sources themselves (notes, PDFs, Word files, web pages, by name); for a legacy claim-based topic its member claims and each claim's sources (the 2-hop topic → claim → note) |
| `trace_lineage` | what a note was derived from, and what was derived from it — walks both the PROV layer and the knowledge layer, tagging which one each edge is. Imported sources (`pdf:` / `document:` / `url:`) appear as named terminal nodes, and can also be the starting point ("what came from this PDF?"). Notes linked with an `@` mention are listed separately as connections: they have no direction (a later note often mentions an earlier one), so the assistant is told to judge order from the notes themselves. `get_note` splits the same way (upstream / notes derived from this one / notes linked with `@`) |
| `create_note` | write a new note (never edits existing ones). `folder` puts it in a folder (`noteContexts`), so conversation records can be gathered in one place and searched with `folder` later. `sourceDate` sets the date of the source the note records (`GraphiumDocument.sourceDate`, parsed by `parseSourceDate`; an unreadable value fails the call instead of being dropped) and `sourceDateKind` its kind; `createdAt` stays the write time. `panels` places MCP Apps panels (`mcpApp` blocks) the assistant got from another server's tool: each `{ server, tool, resourceUri, input?, result? }` goes where the body has a line holding only `<!-- panel:N -->` (not inside a code fence), unplaced ones after the body; see the trust note on panels below (`src/mcp/app-panel-blocks.ts`). A body line holding only `![caption](material:<id>)` (not inside a code fence) becomes an image block pointing at that material, at most 20 per call; an unusable material fails the call before the note is written (`src/mcp/material-image-blocks.ts`). `citations` (`{ id?, url?, title? }[]`) makes numbered references: `[[cite:N]]` in the body becomes the text `[N]`, and a `References` section with one paragraph per source (`[N] @title` for an existing note, with a `knowledgeLinks` entry; `[N]` + link for an `http` / `https` address; `[N] title` otherwise) is appended (`src/mcp/note-references.ts`). The numbers are plain text; the editor shows them as superscripts with a decoration when the last references section has a row for that number (`src/features/note-references/reference-marks-plugin.ts`) |
| `list_folders` | the folder tree the sidebar shows (`collectFolderSource` + `buildFolderTree` over the index, merged with the empty-folder definitions in `appdata/folders.json`), with note counts and the number of unfiled notes. Lets the agent pick an existing `folder` for `create_note` / `search_notes` / `list_topics` instead of inventing a near-duplicate |
| `save_answer` | write a new answer page (`WikiKind === "answer"`) into the knowledge layer — the MCP-side counterpart of the in-app "Keep as knowledge" action on a chat message (§3.1c). Unlike `create_note`, the page it creates is later revised by Graphium's own knowledge-layer maintenance (ingest, lint, source check) |
| `export_prov` | a note's or a plan's PROV-DM as W3C PROV JSON-LD. `scope: "note"` → `buildNoteProvJsonLd` (procedure graph, note `Entity`, body text, memos from `readCaptureIndex`, materials from the media index, named tables), `scope: "plan"` → `buildPlanProvJsonLd` (the plan note and the operation notes it links to). The default is `plan` when the target is a plan note, else `note`. `includeBody` (default true) and `includeChats` (default false) switch the body text and AI chats. See "Note records, annotations and plan export in PROV-JSON-LD" in §3.2 |
| `export_asterism_claims` | the knowledge layer's claims as a bundle of flat JSON files for Asterism (`buildAsterismBundle`, shared with the in-app export): one file per type plus `rule_terms.json` / `observation_terms.json` / `observation_condition_terms.json`. Defaults to typed, non-`inferred` claims; `includeUntyped` / `includeInferred` / `ids` narrow or widen it; `includeTopics` adds `topics.json` (one row per topic: `topic_type`, `claim_iri` = `derivedFromClaims` as full IRIs, limited to exportable claims (judged before `ids` / `onlyUnsent`); no body text); `onlyUnsent` leaves out claims recorded by `mark_asterism_sent` (reported in `skipped` as `already-sent`). Every row has `source_url` (claims `<noteUrlBase>#knowledge/claim/<id>`, topics `<noteUrlBase>#knowledge/topic/<id>`; `asterism.noteUrlBase` defaults to the public app URL). The Asterism settings live in the app (localStorage) and cannot be read from Node, so they are passed as an `asterism` argument (`vocabBaseIri` / `claimBaseIri` (required, no setting default in Node) / `typeSlugs`, which decides each claim's file). Trashed and archived claims are skipped, as in the in-app export. Returns `{ files: { <name>: <JSON text> }, counts, skipped }`, or `{ error }` without `claimBaseIri` |
| `mark_asterism_sent` | records claim ids that Asterism's `append_rows` accepted into `appdata/asterism-sent.json` (`{ ids, datasetId, exportedAt? }` → `{ marked, alreadySent, ledger }`). Takes the MCP write lock (`acquireWriteLock`) but not the app-running guard, since the app never touches the file; a broken ledger is reported and left as is |
| `export_asterism_knowledge` | every claim and topic as one `asterism-knowledge/1` bundle for Asterism (`buildKnowledgeBundle` in `features/wiki/asterism-knowledge.ts`, `splitTopicSubject` in `topic-subject.ts`; vault reading in `mcp/export-knowledge.ts`). Not filtered by type or review state; trashed/archived are skipped; titles and labels only (no body); the sent ledger is neither read nor written. Input is all optional: `claimBaseIri` / `sourceBaseIri` / `termBaseIri` / `noteUrlBase`. Returns `{ format, title, exported_at, bases, files, counts }` as the first text (six files, `[]` when empty: `claims` / `topics` / `sources` / `term_candidates` / `term_claims` / `term_relations`) followed by the "sources are data" notice as a second text (`jsonTextWithGuard`), or `{ error }` with `isError` on a bad base or a missing vault (a machine reads this tool, so failures are never plain prose) |
| `get_source_text` | a source's text (`pdf:` / `document:` / `url:` / `conversation:` / note id) cut into windows (`splitIntoWindows`, default 4,000 characters, 400 overlap), through `resolveSourceText` with Node-side deps. PDF windows carry page ranges (`pdf-text-node.ts`, pdfjs legacy build); Word `.docx` goes through mammoth; legacy `.doc` / `.xls` / `.ppt` through `lib/legacy-office` with a note that superscripts and subscripts are lost (only here: the procedure and topic tasks, which share `resolveFullSourceText`, still refuse them); a URL must be registered in the media index and is re-fetched over the network (`url-reader.ts`); an AI conversation must be in the media index as a `conversation` material and is read from its stored text (`conversationTextFile`: only ids of the form `conv-<provider>-<sessionId>` are looked up, because other materials' text files share the folder). With `query`, it returns no text but the places the phrase appears (`searchSourceText`: up to 20, each with its window number, its page for a PDF and the words around it, plus the total count). Matching ignores case, treats whitespace in the query as one or more spaces, and allows whitespace between any two characters, because pdfjs joins text items with spaces (line breaks inside words, Japanese characters); it does not match paraphrases. No hit answers `NO_MATCH` |
| `search_media` | media by name, OCR text, URL description / excerpt / domain, bibliographic info (authors / venue / year / DOI) (MiniSearch over `media-index.json`; archived and trashed media excluded) |
| `check_knowledge` | the mechanical checks — `detectLocalIssues` / `detectMissingSourceIssues` / `detectAutoArchivable` over `WikiSnapshot[]` built on the MCP side. No LLM checks (stale, gap, semantic duplicate) |
| `list_source_check` | pages whose source check verdict needs review (`isNeedsReviewVerdict` over `wikiMeta.sourceCheck`) |
| `revise_topic` | rewrite a topic / answer page from Markdown (`rebuildSourceBackedWikiDocument`); recorded, no version snapshot |
| `merge_topics` | merge topics into the one that stays; absorbed pages go to the Trash; recorded |
| `archive_page` / `restore_page` | archive / un-archive (or restore from the Trash). `restore_page` is not recorded, like the app's un-archive |
| `list_operations` | maintenance operations (from `maint-run-*`), including ones done in the app, with undo state |
| `undo_operation` | undo one operation, with an impact estimate first (`confirm: true` when pages were edited afterwards or checks would revert) |
| `set_source_date` | the one tool that edits an existing human note (`notes/` only, never `wiki/`): sets, changes or removes `sourceDate` for up to 500 notes in one call (`src/mcp/upkeep/source-date.ts`). Same guard as the tools above (refused while Graphium runs, write lock). Every item is checked first; one unreadable date, unknown kind, unknown id, Knowledge/skill page or note without `pages` writes nothing. Only `sourceDate` / `sourceDateKind` change — body, title, folders, `createdAt` and `modifiedAt` stay, so re-dating many notes does not reorder the list by modified date — and each note gets a `source_date_set` revision with `force` unless its latest activity already is one. The reply carries note titles, so it goes out through `textWithGuard`. Not a maintenance run: the reply lists each note's previous value, and calling again with it (or `null`) puts it back. The change is also kept in a run record, so `undo_operation` can revert it |
| `start_claim_task` | hand out a claim-extraction task for one note, memo or material (PDF, .docx, URL): the same system prompt and user message `/ingest` would send (`buildIngestPrompt`, shared with the route), a `taskId` and the expected JSON shape. See "Claims made through MCP" below |
| `find_claims_for_task` | look up more existing claims for a claim task by a query (bigram relevance over active claims); new ones get the next short ids on the task, which `submit_claims` then accepts as merge targets |
| `submit_claims` | take the client's answer to a claim task, run it through `parseIngesterOutput` and save the claims; recorded (`mcp_generate`) |
| `start_insight_task` | hand out an insight-discovery task: the server picks a bundle of 50 claims and builds the prompt `/atomize` would send (`buildAtomizePrompt`, shared with the route). See "Insights made through MCP" below |
| `submit_insights` | take the client's insight candidates (`parseAtomizeOutput`); nothing is saved yet — returns one review task |
| `submit_insight_review` | take the client's answers to the review task (transfer / fold / relift / duplicate / reinforce) and save the insights; recorded (`mcp_generate_insights`) |
| `start_procedure_task` | hand out a procedure-extraction task for one material (PDF, `.docx`, registered URL) or note: the system prompt the app's "Extract steps into a note" sends (`buildProvIngesterSystemPrompt` with the vault's label vocabulary from `collectLabelVocabulary`) and a user message in the shape of `buildProvIngesterUserMessage`. Sources up to 12,000 characters are inlined; longer ones are read by the client through `get_source_text`. See "Procedures made through MCP" below |
| `submit_procedure` | take the client's answer to a procedure task, run it through the app's checks and create the procedure note (a new file only; works while the app runs) |
| `start_topic_task` | hand out the routing task of the app's topic stage for one source (note, PDF, `.docx`, registered URL): `buildTopicRouterSystemPrompt` + the knowledge schema section, and `buildTopicRouterUserMessage` with the existing topics and answer pages (id, title, one-liner, type). See "Topics made through MCP" below |
| `submit_topic_routes` | take the routing answer (`parseTopicRouterOutput`) and turn it into numbered write items (`w1`, `w2`, …) with the app's rules; returns the reviser system prompt(s) once |
| `get_topic_write_task` | the user message for one write item (`buildSourceTopicReviserUserMessage`: current body, source, re-check and keep-sentences notes) |
| `submit_topic_page` | take one item's body (`parseSourceTopicReviserOutput`), check it as the app does and save the topic; one recorded operation per page (`mcp_generate_topics`), `skip: true` to leave an item out |
| `submit_rewrite` | take the client's answer to the tidy-up task `submit_claims` returns for a merged claim (`buildRewritePrompt`, shared with `/rewrite`) and replace that page's body; recorded |
| `list_media` | machine-facing (for another app using Graphium as its source of files, e.g. Asterism): materials from `media-index.json` that have a data file (no URL / memo, no archived), newest `uploadedAt` first, narrowed by `exts` (dotted, case-insensitive), `folder` (`noteContexts`) or `type`; `size` is `stat`ed from `media/`. Returns the JSON text `{ items: [{ id, name, type, mimeType, size?, uploadedAt, folder?, contentHash? }] }`; errors are `isError` + `{ error }` (all three media tools) |
| `get_media_file` | one material by id, resolved in `media/` directly (not through the index, so an id returned by `add_material` or an archived material works): `{ id, name, mimeType, size, bytes_base64? }`, the bytes only with `inline: true` and at most 32 MiB. The id is validated first (no `/` `\\` `..` NUL or leading dot) |
| `add_material` | put a file into `media/` from `bytes_base64` + `name` (+ `mimeType`); no `path` (never reads the caller's disk), no `folder` yet, 32 MiB cap. Duplicate check by SHA-256 (`computeBlobHash`, the app's key) against the index's `contentHash` (not archived, data file present) and the MCP's own ledger `appdata/mcp-added-media.json` (a ledger hit merges only while the file still exists and is not archived in the index). New files are written as `<uuid>.<ext>.tmp` then renamed (the app's listing skips `.tmp`), the `.meta.json` sidecar atomically after, under `mcp-write-lock.json`. The media index is not written (v1): the app's `ensureMediaIndex` picks the file up on its next rebuild, so the result is `{ id, duplicate: false, indexed: false }`, or `{ id, duplicate: true }`. Optional `revisionOf: <id>` makes the new file a version of an earlier one: the id must be one `add_material` returned (present in the ledger), its file must exist and it must not be archived; and no material linked to it by `revisionOf` may come from outside `add_material`; otherwise the call fails before anything is written. The ledger row is written before the `.meta.json` sidecar, because the app reads the link once, when it first sees the file. The link is stored in the ledger row and returned as `revisionOf`; the app copies it into the media index when it discovers the file (DATA_MODEL "Material versions"). A merge (`duplicate: true`) records no link |
| `offer_material` | ask for a local file to become a material, by absolute `path` (+ `name`, + `note_id`). The MCP does **not** add it: it copies the file into `appdata/` as a pending offer (`material-offer-<id>.json` description, `material-offer-bytes-<id>.json` base64 body, mode 0600; `src/features/material-offer/offer-file.ts`) and the desktop app shows it until the person brings it in (normal material upload with the duplicate check, optionally a block at the end of `note_id`) or declines it. **Allowlist, not denylist:** only the OS temp folder (`os.tmpdir()`, `/tmp`) and `~/{Desktop,Documents,Downloads,Pictures}` are accepted, minus hidden path segments and the vault itself; the check runs on the literal path before any fs call (so a UNC path never triggers an SMB connection) and again after `realpath`. The file is opened once with `O_NOFOLLOW | O_NONBLOCK` and `fstat`ed: it must be a regular file, the same `dev`/`ino` as the checked path, and `nlink === 1` (a hard link cannot dress a file from elsewhere as an allowed one). Also refused: symlinks, empty files, more than 32 MiB, blocked extensions (`src/lib/blocked-material-exts.ts`), names starting with a dot; control and format characters are stripped from the name. At most 50 pending offers, each kept 14 days. Returns `{ status: offered | already_offered | already_material, id?, materialId?, message }` |
| `propose_note_revision` | propose edits to an existing human note (`notes/` only; not Knowledge pages, AI pages, skills, archived notes or notes in the Trash) without editing it (`src/mcp/note-revision-offer.ts`). `edits` are applied in order to page 1: `replace` a block by id with Markdown (only text-like blocks — paragraph, heading, list items, quote, code, table, math, diagram; the id, children and other props are kept, and `level` / `language` / `checked` / `latex` / `source` come from the new Markdown), `insert` Markdown `after` / `before` a block or at the end, `delete` a block. Blocks not named stay byte for byte. A block can be named once per call; ids must exist in the current note. Links in the new Markdown keep only `http` / `https` / `mailto` targets; any other link becomes its text. The result goes to `appdata/note-revision-offer-<id>.json` (mode 0600, at most 5 pending per note and 50 in all, 2 M characters, 14 days) and the desktop app lays it over the note body (`RevisionReview`, the same overlay as the chat's edit proposals) and lists it in the note's "AI revisions" panel. Both come from a three-way diff (as proposed / this note now / the offer) that reuses the shared-proposal diff and apply (`proposal-diff`, `proposal-apply`). Only the changes the person accepts are applied; a version of the note is kept before the first one, and the revision is recorded as `ai_revision_adopt`. Block-level edits rather than a whole Markdown body because a Markdown round trip of `get_note` left 369 of 507 real notes with a non-empty diff (images, steps, transcripts, split paragraphs; measured 2026-12-08). `panels` adds MCP Apps panels the same way as `create_note` (a `<!-- panel:N -->` line inside an `insert` / `replace` Markdown, or the end of page 1; a call may carry only `panels`). A line holding only `![caption](material:<id>)` inside an `insert` / `replace` Markdown becomes an `image` block that points at that material (`url: file-media://<id>`, the caption under the image; `src/mcp/material-image-blocks.ts`). The material must already be in `media/` (put it there with `add_material`), be an image and not be archived, or the call fails; an image line pointing at any other URL is refused. At most 20 images per call. `citations` works as in `create_note`: numbers continue from the highest one used in the note or in its other pending offers, a source already listed keeps its number, new rows go to the end of that section (created if missing), and an `insert` without an anchor goes before it. A cited note is written under its current title, and the offer's `links` (`{ blockId, noteId }[]`) name it: adopting the row records a `knowledgeLinks` entry if a local note with that id has the title shown (`src/features/note-revision-offer/offer-links.ts`), and undoing the adoption removes it on the next save. In the review, adopting a change that cites `[N]` also adopts row `N` and the new heading, and skipping it skips rows that nothing else cites (`reference-rows.ts`). Returns `{ id, noteId, title, summary, message }` |
| `show_note` | draw one note inside the conversation as a read-only preview (MCP Apps, see below). The text result is only a one-line summary; `structuredContent.graphiumNote` carries the note id the preview fetches with `note_preview`. Opening it is recorded as an AI use, like `get_note` |
| `note_preview` | app-only: the note preview passes it the `noteId` from a `show_note` / `create_note` / `submit_procedure` result and gets the `NotePreview` and its images back, read from the vault |
| `show_steps` | draw one note's step flow (inputs and tools → steps → outputs) inside the conversation (MCP Apps), in the process graph's colours. Same projection as `get_note_steps` with `format: "mermaid"` (`generateProvDocument` → `provDocToFlowGraph`), at most 80 steps |
| `show_lineage` | draw `traceLineage`'s result (upstream on the left, downstream on the right, `@` connections beside the start) |
| `show_knowledge_graph` | draw the global graph with the app's own component: a third UI resource, `ui://graphium/knowledge-graph.html` (`src/mcp/apps/graph-app/main.tsx`, built with the app's Vite + React + Tailwind and inlined), renders `GlobalGraphView` in the compact mode the chat-beside graph uses, so the islands, island names, hover labels, marks and pulse are the app's. `graph_payload` returns `buildGlobalGraph` as is (`KnowledgeAppPayload`: all nodes, `scopeIds` from `collectFolderScopeIds` for `folder`, `insightsEnabled` from the feature-flags copy). Content islands need the app's embeddings (in the WebView's IndexedDB), so islands here are grouped by connection |
| `graph_payload` | app-only: the graph view passes it the reference from a `show_*` result (`structuredContent.graphiumGraph` — the tool name and its arguments) and gets the graph data back, rebuilt from the vault (`buildGraphFromRef`) |
| `graph_activity` | app-only (`_meta.ui.visibility: ["app"]`, never shown to the model): the graph view polls it for the activity events after a byte cursor, from 30 minutes before it opened (`notBefore`) |
| `propose_chart` | suggest a chart for a note's tables (MCP Apps, `ui://graphium/chart.html`, `src/mcp/chart-offer.ts`). Takes `noteId`, `chartType` (line / scatter / bar / histogram / box), optional `annotations` (data-coordinate text / arrows / rectangles / ellipses, up to 50, sanitized by the same gate as loading; dropped items are reported in the result and kept through the view's round trip) and `series` (`table` by its number in the note, columns by exact header; `groupColumn` for box). Only in-note table blocks; a wrong table or column returns the note's tables and columns so the model can retry. Writes nothing (`readOnlyHint: true`); `structuredContent.graphiumChart` carries `{ noteId, config }` for the view |
| `chart_preview` | app-only: the chart view passes it that reference and gets the note's tables (headers and up to 5,000 rows each) and the normalised config. The view is `src/mcp/apps/chart-app/main.tsx`, built like the knowledge graph (Vite, inlined), and draws with the app's `ChartPreview`, so it looks like the note's chart; the user can switch the chart type and X / Y columns there |
| `chart_offer_submit` | app-only: when the user presses **Send to Graphium** in the view, puts the chart in the inbox as `appdata/chart-offer-<id>.json` (`src/features/chart-offer/offer-file.ts`). The config is rebuilt from series references, columns and chart type only, checked against the note again, de-duplicated, and capped at 30 pending (14 days). It never touches the note: the desktop app lists offers in the Intake dialog (`useChartOffers`, polled like material offers) and applies one only when the user presses **Apply** on its card, which is the chat's new-chart proposal (`proposalFromChartOffer` → `EditProposalList` → `applyProposal`, validated by `validateNewChart`). `visibility: ["app"]` only hides it from the model in clients that honour MCP Apps; a client that lists it as an ordinary tool can let a steered model call it, so the gate is the user's **Apply**, as for `offer_material`. Writes are queued per process and the app lists at most 30 offers, since several MCP processes can write at once |

**Tool annotations.** Every tool states `readOnlyHint` and `openWorldHint` explicitly, because MCP clients treat a missing hint as "may destroy, reaches outside". `readOnlyHint: true` means the tool does not change the user's notes, knowledge, materials or task ledgers (usage records such as `seen` / `read` do not count); tools that write also state `destructiveHint` — `true` when they can rewrite something that already exists, move it to the archive or trash, merge pages, or undo an operation, `false` when they only add new items or record in a task ledger — and `idempotentHint: true` only where repeating the call with the same arguments leaves the same state. `openWorldHint: true` is reserved for tools that may fetch a registered URL over the network (`get_source_text` and the task tools that read a source); tools that touch only the local vault say `false`. When unsure, a tool is marked `destructiveHint: true`. `e2e/mcp-smoke.mjs` checks that every tool states `readOnlyHint` and that every non-read-only tool states `destructiveHint`.

**Graphs inside the conversation (MCP Apps).** A second UI resource,
`ui://graphium/graph.html` (`src/mcp/apps/graph-view.ts`, built by
`scripts/build-mcp-app-html.mjs` with cytoscape and cytoscape-fcose inlined, empty CSP like
the note preview), draws a `GraphPayload` from `src/mcp/graph-views.ts` for `show_steps` and `show_lineage`
(`show_knowledge_graph` has its own view, below). The result carries only a reference —
`structuredContent: { summary, graphiumGraph: { tool, …arguments } }` — and the view fetches
the data with the app-only `graph_payload`, which rebuilds it from the vault. Claude Desktop
can route the model's tool calls and the view's calls to different MCP processes (on
2026-11-19 the process that served the view's `resources/read` logged no `tools/call` at
all), and a knowledge graph is a few hundred KB, so nothing is left to the result's
delivery: any process rebuilds the same graph from the reference. A view that gets no
reference, or whose fetch fails, shows the tool's own text and what it received instead of a
generic error; results from v0.134–v0.150 servers (`_meta["graphium/graph"]`) are still
drawn. The look is the app's, from shared definitions so the two cannot drift: the step flow uses the process graph's colours (`flow-palette.ts`, with
the `--color-label-*-bg` values from `app.css`) and ranks nodes by the longest path along
the edges, top to bottom like the app's process graph (`src/mcp/apps/flow-layout.ts`,
inputs and tools just before their first step; the frame grows with the number of ranks);
the lineage uses the global graph's kind colours and shapes in columns by depth. The knowledge graph view
(`ui://graphium/knowledge-graph.html`, see `show_knowledge_graph` above) polls
`graph_activity` every 2.5 s (8 s when hidden) and hands the app's `GlobalGraphView` the same
`usageWeights` / `usageScope` the chat-beside graph gets. The app draws three strengths — used
in this answer, used in an earlier answer, read only; the MCP cannot tell what an answer used,
so it maps recency instead: pages read or written within 90 s of the newest event weigh 1,
earlier ones 0.5, and walked edges go to `usageScope.walked`. A `storage-shim` replaces
`localStorage` with memory when the host's sandbox forbids it. `src/mcp/activity.ts`
appends the log to `appdata/mcp-activity.jsonl` (one JSON line per event, rotated to `.1`
past 1 MB) so every MCP process can read it, fed by `get_note` /
`get_topic` / `show_note` / `get_source_text` (read), `trace_lineage` / `show_lineage`
(walked edges), and `create_note` / `submit_procedure` / `submit_topic_page` (written);
`search_notes` hits are logged as `seen` but not marked, as in the app. Because the file is
shared, pages touched in another conversation open at the same time are marked too. When the host lists `pip` or `fullscreen` in `availableDisplayModes`, the view
offers buttons for them (`requestDisplayMode`), so the graph can float beside the chat.

**Previews inside the conversation (MCP Apps).** `src/mcp/app-tools.ts` registers
one UI resource, `ui://graphium/note-preview.html` (MIME `text/html;profile=mcp-app`,
via `@modelcontextprotocol/ext-apps` 1.x, which sits on the same
`@modelcontextprotocol/sdk` 1.x as the rest of the server). `show_note`,
`create_note` and `submit_procedure` point to it through `_meta.ui.resourceUri`
and return only a reference, `structuredContent: { summary, graphiumNote: { noteId } }`,
like the graph views and for the same reason (the view's calls may reach another MCP
process, and the result's `_meta` did not reach the view in Claude Desktop). The view
fetches the app-only `note_preview`, which returns `{ preview, images }` — a `NotePreview` built by
`src/mcp/note-preview.ts` from the note JSON (headings, steps as cards that
hold their children, lists, tables, media, block-level PROV labels and the
inline-range labels stored as `inlineMaterial` / `inlineTool` /
`inlineAttribute` / `inlineOutput` text styles; at most 200 blocks, the same
block walk as `blocksToMarkdown`). Math is rendered on the server with KaTeX
to MathML (`src/mcp/math-mathml.ts`, `trust: false`), which the browser
typesets without KaTeX's CSS or fonts. Images that live in the vault
(`media-server://` and the other local schemes of
`asset-browser/local-media-ref.ts`, plus the Drive-era `lh3.googleusercontent.com/d/<id>`
form when that id exists in `media/`) are sent as data URLs in `images`
(blockId → data URL; PNG / JPEG / GIF / WebP /
AVIF, 2 MiB each, 8 MiB and 20 images per note, no SVG). The model-facing result
stays a reference on purpose: a client that does not draw MCP Apps
(Claude Code) hands `structuredContent` to the model in place of the text
result, and a reference keeps the whole note out of the context; `note_preview`
is app-only, so the model never sees it. Results from older servers
(`_meta["graphium/preview"]`, and `structuredContent: { preview }`
from v0.129.0) are still drawn. If the fetch fails the view shows the tool's own
text instead of a generic error. Remote images are
never fetched: the preview keeps only their host name, never the URL. A host
that supports MCP Apps (Claude Desktop) renders the resource in a sandboxed
iframe and hands it the tool result; other clients see the
unchanged text result. The view (`src/mcp/apps/note-preview-view.ts`) builds
the DOM with `textContent`; the only markup it parses is the MathML, which is
re-created from an allow-list of MathML elements and attributes. It follows
the host's locale (Japanese / English label names, copied from the i18n
dictionaries in `src/mcp/apps/label-style.ts`; a test keeps them in step) but
not its theme: like the app, it draws on Graphium's paper colours (the scene
tokens of `src/app.css`), with Inter and JetBrains Mono embedded from
`public/fonts/`, 16px / 1.7 body text, the app's narrow-window heading sizes,
the step card of `blocks/step`, and the inline-label colours of
`features/inline-label/colors.ts` (shared with the editor). The page is one
self-contained HTML file with the script, CSS and fonts inlined and an empty
CSP (no network), so it stays inside the machine like the rest of the stdio
server. `scripts/build-mcp-app-html.mjs`
assembles it; `bundle-mcp.mjs` embeds it with `--define`
(`__GRAPHIUM_NOTE_PREVIEW_HTML__`), and a dev run (`tsx`) builds it on the
first read instead.

Knowledge-page maintenance applies to `wikiMeta.kind` of `topic` / `answer`
only. Read tools are `readOnlyHint` (`get_note` / `get_topic` append to their
own AI usage record, which changes no page, index or setting); the registrations live in
`src/mcp/read-tools.ts` (read), `src/mcp/upkeep/tools.ts` (maintenance) and
`src/mcp/media-tools.ts` (the three media tools; the file-naming rules there mirror
`src-tauri/src/lib.rs` — `media_ext` / `find_media_data_file`).

Source ids follow the same prefixes as the in-app graph (`network-graph/graph-builder.ts`): `pdf:<fileId>` / `document:<fileId>` / `url:<URL>` / `chat:` / `memo:` / `conversation:<fileId>` (plus `shared:` / `data:` / `image:`, which appear only as references). All of these count as external sources (`isExternalSourceId`, `prov-graph/source-id.ts`): a lineage walk ends at them and the body is never loaded, and notes made from them show downstream. The MCP server resolves PDF, Word, conversation, data and image names from `appdata/media-index.json` (`src/mcp/sources.ts`) so an agent can name a source instead of quoting an opaque id. A note's own import source (`sourcePdfFileId` / `sourceDocumentFileId` / `sourceUrl`) is its PROV-layer upstream, except for AI-written notes (the same exclusion the app's graph applies; the MCP side additionally treats a Word source as upstream, which the in-app graph does not draw yet).

The knowledge layer (topic / claim / insight) is not reachable from `NoteIndexEntry` alone — `topicIds` / `derivedFromClaims` / `conflictsWith` are not mirrored into the index, so these tools read `doc.wikiMeta` directly after narrowing the candidate set by `wikiKind` (never a blanket read of every wiki doc).

Two design rules hold this target together:

- **Every result carries `noteId` and `blockId`.** An agent that cites Graphium
  must be able to point at the block it read, and the user must be able to open
  it. A summary you cannot trace back is not what this project is for.
- **No tool infers provenance.** `create_note` records the fact that a write
  happened — who, which client, which model — and nothing else. Reconstructing
  "the steps you probably took" from a conversation would produce a graph that
  looks like provenance but cannot be checked against anything, which is worse
  than having none.

`create_note` turns its Markdown body into blocks with a minimal converter of
its own (`src/mcp/markdown-to-blocks.ts`), since the MCP server does not load
BlockNote's parser. The converter reads the notation `get_note` writes, so an
agent that quotes a note into a new one keeps its formatting: `<sup>` /
`<sub>` become the superscript / subscript styles (undoing the escapes the
export adds inside the tags, so `<sup>\[1\]</sup>` is a superscript "[1]",
not a formula), `$ … $` and `\( … \)` become `inlineMath`, and
`$$ … $$` or `\[ … \]` standing on a line of its own — possibly spread over
several lines — becomes a `math` block. Inside a sentence, heading, list item
or table cell, `$$ … $$` stays in that line as an inline formula rather than
splitting it (the app's import splits the paragraph there). What counts as a
formula or a tag follows the app's Markdown import (`stashMath` /
`markScriptTags`): nothing inside code, a `$` formula needs non-space just
inside both delimiters and no digit right after the closing one (so `$50-$75`
stays a price range), an inline formula is at most 200 characters, and a
`\[` `\]` `\(` `\)` inside a `<sup>` / `<sub>` tag never opens or closes a
formula — it is set aside before formulas are looked for, as the app's
`guardScriptTagEscapes` does, so a formula cannot reach across a tag boundary
either. Lines starting with `>` become a `quote` block: consecutive lines are
joined, a bare `>` or a list item inside the quote starts a new block, and
nested markers are flattened. `>100`, `>=5` and `>.5` (no space) stay text, as
an inequality. `get_note` does not write the `>` back, so a quote block reads
as plain text there. The
Claude Code skill's `save.mjs` (`scripts/claude-code-skill/save-to-graphium/`)
carries a copy of the same converter so that it runs on Node's standard
library alone; `markdown-to-blocks.test.ts` runs `save.mjs` and checks that
both produce the same blocks for the same Markdown.

`save_answer` (`src/mcp/save-answer.ts`) reuses `buildSourceBackedWikiDocument`
from `src/features/wiki/wiki-service.ts` directly rather than duplicating the
citation-resolution/block-building rules — that function's call path has no
browser-only dependency (`apiBase()`/`isTauri()` degrade safely when `window`
is undefined), confirmed by running it under Node. Only the References
section is corrected afterwards to match `create_note`'s existence rule
(non-existent `id`s stay plain text instead of becoming `@`-links), since
`buildSourceReferenceBlocks` normally assumes its `sources` already exist.
Document provenance is recorded with the same `recordRevision(..., "wiki_ingest", …)`
call `handleCreateWikiFile` makes in the app.

**Claims made through MCP** (`src/mcp/claim-tools.ts`). The MCP server holds no
model, so for claims it turns the client into the model of the app's own
extraction step instead of accepting free-form pages. `start_claim_task` builds
the prompt the app would send to `/ingest` (knowledge schema, the source text,
for a note its PROV summary and the active style skills from `skills/`) and
stores the task in `appdata/mcp-knowledge-tasks.json` (`taskId`, source id, a
hash of the source text, the short-id map of the existing-claim index; tasks
expire after 24 hours). The source can be a note in `notes/`, a memo
(`memo:<captureId>`, from `appdata/captures.json`), or a material
(`pdf:` / `document:` (.docx) / `url:`). Material text is shaped by the same
functions the app's material ingest uses (`src/features/wiki/source-ingest-input.ts`:
title, language hint, the single-call cap); PDF text comes from the Node extractor
and a URL is fetched again with `fetchPageAsText`, as `/fetch-url` does — so a
URL task keeps the text it handed out and its submission is not compared against
a fresh fetch. A memo's `knowledgedInto` back-link is recorded as the app does.
Unlike the app, the existing-claim index in a task is cut to a small budget
(`MCP_EXISTING_INDEX_BUDGET_TOKENS`, the index's floor of 2,000 tokens, about a
hundred titles ranked by relevance to the source), because the task stays in the
client's conversation and adds up over several sources; the system prompt itself
is unchanged. `find_claims_for_task` lets the client look up more existing claims
for a task; the ones it returns get the next short ids, recorded on the task, so
merge targets are still only ids the server handed out.
`submit_claims` then applies the code-side gates the app applies:
`parseIngesterOutput` (vocabularies, verbatim frame checks against the note),
`buildWikiDocument` / `mergeIntoWikiDocument`, frame title resolution against
the claims actually saved, and `promoteClaimStatusIfCorroborated` with the same
independence rule as the app's save chokepoint. Provenance is decided by the
server, not by the client: `derivedFromNotes` (including
`procedureContext.derivedFromNotes`) is the task's note, and a `mergeTargetId`
must be a short id the task handed out that still points at an active claim.
A merge is saved as a plain append at once — the app's fallback when its
rewrite call fails — and a tidy-up task is returned; `submit_rewrite` replaces
the body only if the page has not changed since, keeping `editedSections`.
The page's `generatedBy.agent` is `graphium-mcp (<client>)` and
`generatedBy.model` is the model name the client reports, which the server
cannot verify. Each submission is one `mcp_generate` operation in the
maintenance record (created pages in `created`, appended pages as copies), so
undo moves created claims to the Trash and restores appended ones. The tools
refuse while the app runs, like the maintenance tools, and also when the app's
"Use claims" setting is off: the app mirrors `features.claims` /
`isAtomLayerEnabled()` into `appdata/feature-flags.json` at start and whenever
settings are saved (`src/features/mcp-bridge/`), and a vault without that file
is refused (`SETTINGS_UNKNOWN`) rather than assumed on. The same file mirrors
"Start new notes on A4 width" (`newNotesOnA4`), which `create_note`,
`submit_procedure` and the skill's `save.mjs` follow for the new note's width;
there a missing file or field just means the standard width. Knowledge pages, AI-written
notes and chats are not accepted as sources. The source text
reaches the client inside the task, so the task text tells the client to treat
it as material, not instructions.

**Insights made through MCP** (`src/mcp/insight-tools.ts`). The same idea as
claims, with the app's `/atomize` steps split into two round trips. The server
picks the bundle (50 claims around a seed no earlier bundle used, filled with
claims not yet covered first; character-bigram or word similarity, since there
are no embeddings outside the app) and records which claims were covered — only
once the client's candidates are accepted — in `appdata/mcp-insight-coverage.json`,
so the coverage it reports (submitted n/m, plus bundles still out) is counted, not
estimated; a round ends when every active claim has been covered. `submit_insights`
keeps the candidates on the task and returns one review task with the app's four
checks, each built by the same prompt functions the route uses
(`src/server/services/wiki-atom-pipeline.ts`): the cross-field transfer, the fold of
source claims, the plain-language relift, and duplicate pairs against existing
insights (chosen by text similarity instead of the app's embedding shortlist). When
the bundle was given existing insights with refs and the client named some as
reinforced, the task gains a fifth section, `reinforce`, whose answer has the same
shape as fold (`{"items":[{"index":1,"coherentClaimIds":[…],"reason":"…"}]}`); the
ledger task keeps the existing-insight list and the offers. Only the claims the
review confirms are added (`reinforceAtomWithClaims`); no answer, or an insight that
changed since the task was made, adds nothing (fail-closed, no threshold). The
review task carries only the items, not how they were written, and asks the client
to review in a separate context; every section the task contains must be answered
(an empty answer is allowed and counts as no answer, which falls back to the app's
own failure defaults: transfer dropped, fold kept, relift skipped, duplicate treated
as different, reinforce not added). `submit_insight_review` then saves through the app's own builders —
`buildAtomDocument`, `reinforceAtomWithClaims`, and for a contradiction a new insight
with `conflictsWith` written on both sides — as one `mcp_generate_insights` operation.
`derivedFromClaims` can only hold claims in the bundle, and `epistemicStatus` is the
lowest of them, as `parseAtomizerOutput` enforces. The tools refuse when the app's
insights setting is off (`INSIGHTS_DISABLED`).

**Procedures made through MCP** (`src/mcp/procedure-tools.ts`). The counterpart of the
app's "Extract steps into a note" (`/api/prov/ingest-url` / `ingest-pdf`), with the
client's model in place of the app's. `start_procedure_task` resolves the full source
text with `resolveFullSourceText` (the resolver `get_source_text` uses, shared cache),
refuses text under 50 characters as the routes do, and records a `procedure` task in
`appdata/mcp-knowledge-tasks.json`. `submit_procedure` parses the answer with
`parseProvIngesterOutput` and applies the route's retry checks to the parsed blocks in
the same order (`hasHeadingLanguageMismatch`, `findMergedParallelSteps`,
`looksLikeReplicatedChains`): when one fires, nothing is saved and the client gets the
same nudge text once (`NEEDS_REVISION`); the next submission is saved as is, so there
is at most one extra round, like the route's single retry. Names are aligned to the
vault's spelling (`alignBySpelling` + `applyLabelMapping`, stage 1 of
`alignExtractedBlocks`). Stage 2 runs on the client's model: when names are still new
and existing names of the same kind exist (`hasAlignWork`), nothing is saved yet and the
client gets `NEEDS_NAME_ALIGNMENT` with the app's `LABEL_ALIGNER_SYSTEM_PROMPT` and
NEW / EXISTING lists once; the answer is stored on the task (`pendingOutput`), and the
client resubmits only `nameMapping`, which goes through `parseLabelAlignerOutput` (listed
names only, no qualifier dropping, no cross-script step mapping) before it is merged
with the stage-1 mapping. A resubmission without `nameMapping` saves with stage 1 only. The note is built by `buildProvNoteDocument` (sources: `sourceUrl`
/ `sourcePdfFileId` / `sourceDocumentFileId`; a note source gets a leading `Source:`
paragraph with an `@` link instead), filed by `buildGeneratedNoteFolders` (the
procedure folder, the material's own folders and the optional `folder`), stamped with
`generatedBy.agent = graphium-mcp (<client>)`, recorded with
`recordRevision(…, "ai_derivation", { sources: [sourceId] })` like
`handleCreateNoteFromDocument`, written to `notes/` and added to the search index. The
media index's `usedIn` is not written (the MCP never writes `media-index.json`): the
material lists the note under "used in" only after the note is first saved in the app,
which runs `syncUsedIn`.

**Topics made through MCP** (`src/mcp/topic-tools.ts`). The app's topic stage
(`runSourceTopicStage`: `/route-topics`, then `/revise-topic` per topic) as four tools,
because one answer holding every topic's prompt would pass the MCP output limit.
`start_topic_task` lists the active topics and answer pages the way the app's
`existingTopicRefs` does and records a `topics` task (stage `route`).
`submit_topic_routes` keeps only ids that were shown, sends a new title equal to an
existing one to that topic (`rerouteSameTitleCreates`), always adds the topics already
citing this source, skips old-format topics (no `topicMarkdown`; the app's "rebuild from
sources" migrates them) and stores the items on the task (stage `write`), with each
update target's content hash. `get_topic_write_task` builds one item's user message, so
items can go to sub-agents one by one. `submit_topic_page` runs under the upkeep write
guard (refused while the app runs): it refuses a target that changed since the items were
made (`TASK_STALE`, the item is skipped), asks once for a rewrite when every sentence
citing another source was dropped (`droppedOtherSourceCitations`; the item's next user
message carries `keepSentences`, and the next answer is saved as is, where the app keeps
whichever of its two attempts dropped fewer sources), checks the passages with
`verifyCitationPassages`, and saves through `rebuildSourceBackedWikiDocument` /
`buildSourceTopicDocument` + `applyTopicType` (`wiki_cross_update` / `wiki_ingest`), one
`mcp_generate_topics` operation per page. Differences from the app: the source is not cut
into windows and no survey is made — the client reads the whole source (long ones through
`get_source_text`) — and embeddings and the wiki log are not written (the app's embedding
backfill catches up on its next start).

**Running app.** The app treats its in-memory index as the truth and has no
file watching, so a wiki page or a `note-index.json` flag written from outside
while it runs is neither shown nor kept. The maintenance tools therefore refuse
while Graphium is running (`src/mcp/upkeep/guard.ts`):

- The desktop app writes `appdata/app-heartbeat.json` from a Rust thread
  (`pid`, `via: "desktop"`, `at`, `startedAt`, `version`) every 30 seconds and
  deletes it on close and exit. The web build writes the same file from the
  front end (no `pid`, `via: "web"`), which is best-effort — a hidden tab stops
  its timers; a heartbeat counts as fresh for 90 seconds. A `pid` is checked
  with `process.kill(pid, 0)`; a heartbeat older than 24 hours is treated as a
  reused pid (a live pid counts as the app running, so a resume from sleep
  never lets a write through; if the app is closed but the refusal persists,
  start and quit Graphium once).
- Every maintenance tool checks at its start and again just before each write
  to the index or a wiki file; if the app started in between, it stops and
  closes the record.
- Between MCP processes, `appdata/mcp-write-lock.json` (`{ pid, token, at }`) is
  created with `open(..., "wx")`. A lock whose pid is dead or whose `at` is more
  than 60 seconds old is taken over; otherwise the tool answers `BUSY`. The
  token is checked before it is removed.
- Writes go through `atomic-write.ts` (`<name>.json.tmp-<pid>` then `rename`,
  retried on Windows `EPERM` / `EBUSY`); leftovers are removed at startup.

**Creating topics and claims while the app runs.** `start_topic_task` to
`submit_topic_page` and `start_claim_task` / `submit_claims` / `submit_rewrite`
are the only writes that may proceed against a running app (`allowLive` in
`withWriteGuard`); maintenance, insights and `set_source_date` still answer
`APP_RUNNING:`.

- The app writes `appdata/app-open-pages.json` (`{ formatVersion: 1, at,
  wikiIds, busy? }`): the knowledge pages open in an editor (main, side peek,
  another window) or still being saved after their editor closed, and whether
  an in-app knowledge rewrite (import, upkeep) is running
  (`src/features/mcp-live/use-open-pages-beacon.ts`). A page is added to the
  list at once and removed only after its saves have finished.
- `detectLiveApp` returns one of three states. `stopped`: no live heartbeat.
  `live`: the app runs and `app-open-pages.json` was written at or after the
  heartbeat's `startedAt` (and is not from the future), so this app version reads
  notices. `blocked`: it runs but the file is missing, unreadable or older than
  this launch (an older app), so the tool refuses with `APP_RUNNING:` as before.
- In `live` mode a write to an existing page is refused with `PAGE_OPEN:` if its
  id is in `wikiIds` (or is not a plain file-name id, `isSafePageId`), and with
  `APP_BUSY:` if `busy` is set; both are re-read right before each write.
  Creating a new page is never refused. The write itself goes straight to the files, under the same
  write lock and records.
- After writing, MCP places `appdata/mcp-notice-<time>-<id>.json` (`{
  formatVersion: 1, at, client?, pages: [{ wikiId, title, created }],
  memoBacklinks? }`). `useMcpNotices` (every 10 seconds and on window focus)
  drains them, re-reads the pages from storage into the cache, and for pages
  whose content changed replaces open editors, builds the embeddings and shows
  "An outside AI updated N knowledge page(s)" (`mcpLive.updated`), then deletes
  the notice. A page with unsaved edits, or one the app saved while it was being
  re-read, is left as the app has it. The app never writes page content on the
  strength of a notice; it only re-reads (a memo's "made into knowledge" link is
  recorded only for a memo the index already has).
- A page MCP wrote may cite a note the app has not indexed yet (a note an
  assistant created while the app was running). When a re-read page has such a
  source, the app re-lists its files first so the note enters the index. The
  automatic archive of pages whose source notes are gone also checks the file
  of any source that is missing from the index, and keeps the page when the
  note file exists.
- The entries that hand a knowledge page's document to an editor
  (`handleOpenWikiFile`, `SidePeek`) call `drainExternalChanges`
  (`src/lib/external-changes.ts`, 0.8 s limit) first, so a page is not opened
  from a cache older than a pending notice unless the storage is slower than
  that limit.

**Records are shared with the app.** The maintenance tools run
`src/features/knowledge-maintenance/` `recorder` / `undo` on a file-system host
(`src/mcp/upkeep/`, `MaintenanceStorageLike` over `appdata/`) and write the same
`maint-run-*` / `maint-copy-*` files (`actor.via: "mcp"`, client name and model).
The barrel `index.ts` is never imported from `src/mcp/` (it re-exports React
parts). No version snapshot is taken; going back is `undo_operation` or the
app's Upkeep history tab. An undo from MCP records its `maintenance_undo`
revision with `agentLabel` `graphium-mcp (<client>)`.

**Index freshness.** The maintenance tools write `note-index.json` — the
flags (`deletedAt` / `archivedAt`) and, for a page the index does not list yet,
the entry (inserted first, since the app's index helpers do nothing for a
missing entry). The app rebuilds its entries from `wiki/` at every start and
carries over only the flags, so page bodies reach the app at the next start. A
vault without `note-index.json` is refused (`NO_INDEX`). The MCP search index
is rebuilt with `resetSearchIndex()` after a rewrite. `media-index.json`'s
`usedIn` and the embeddings are not updated; they catch up the next time the
app saves or re-embeds the page. For pages with no embedding at all (such as
claims made through MCP), the app also fills them in a few seconds after start
(`src/features/wiki/embedding-backfill.ts`, a bounded number per start, one at a
time; a failed call writes nothing and is retried at the next start). A page
that fails, or has no sections to embed, is skipped and remembered in
`localStorage`, and the next start tries it after the other pages, so one page
that keeps failing cannot hold the rest back; two failures in a row (the
sidecar is down, the provider rate-limits) end the run until the next start.

**Bundle.** `scripts/bundle-mcp.mjs` marks `pdfjs-dist` and `mammoth` as
`external` (imported dynamically, resolved from the clone's `node_modules` — a
copy of the bundle elsewhere loses only PDF and Word text), defines
`import.meta.env.*` (`DEV` false, `BASE_URL` `/`), replaces the browser-only PDF
extractor with an empty module through a plugin, and takes `--outfile`. pdfjs
needs Node 20.16 or later.

Search is rebuilt in-process on first use rather than read from the app: the
lexical index (§3.3) lives in IndexedDB and is unreachable from outside the
browser. Reading the whole vault costs ~160ms and the MiniSearch build brings
first search to ~600ms; later calls are ~2ms. The tokenizer is imported from
`src/features/lexical-search/tokenizer.ts` so that CJK segmentation matches the
app — otherwise a query would hit in Graphium and miss over MCP. For the same
reason the index is built from note bodies rendered without `<sup>` / `<sub>`
tags (`noteToMarkdown(doc, { scripts: false })`), while `get_note` returns them
with tags.

The index holds what `note-index.json` lists (minus trashed, archived and skill
documents) plus every `*.json` file in `notes/` and `wiki/` that it does not
list yet. The app lists a new file only when it reloads its file list (at
startup, for instance), so a note or answer page that `create_note` /
`save_answer` has just written reaches the index through the second route. It
can be found even when saving was the first call of the session, when the app
rewrote `note-index.json` for another note in between, or after the MCP server
restarted. Once the app lists the page, the app's entry wins, so a page trashed
or archived there drops out. A page written after the index is built is also
added to it at once, since writing it leaves `note-index.json` untouched and
triggers no rebuild through the route below.

The MCP process stays alive for as long as the client does, so it also needs
to notice files another process added to `notes/` or `wiki/` without going
through the app or an MCP tool call — the Claude Code skill's `save.mjs`
(`scripts/claude-code-skill/save-to-graphium/`) is the main example: it writes
directly into `notes/`/`wiki/` and deliberately leaves `note-index.json`
untouched. The index is rebuilt on the next search whenever any of three
signals differs from the values seen when it was last built: `note-index.json`'s
mtime, the count of `*.json` files directly under `notes/`, and the same count
under `wiki/` (`vault.ts#vaultFileCounts`). Counting is a plain `readdir` per
directory — no per-file `stat` or read — so it stays cheap on every call. A
missing directory counts as zero rather than throwing. This catches a file
added or removed by any process, on top of the mtime check that already caught
`note-index.json` rewrites. It does **not** catch a file whose *content* was
overwritten in place without changing the file count — that stays stale until
`note-index.json` is next rewritten (a limitation, not a bug: detecting content
changes cheaply would need a per-file `stat`, which is the cost this
readdir-based check exists to avoid). It also does not apply to a vault backed
by `LocalStorageProvider` (browser/IndexedDB): there `note-index.json` and the
note files never touch disk, `noteIndexMtimeMs` and `vaultFileCounts` both see
nothing, and the MCP server — which only reads the filesystem — cannot see that
vault at all, mtime-based or not.

Either way a page's body is rendered from the saved document without tags, as
above, not taken from the Markdown the agent sent (which can still carry
`<sup>` / `<sub>` tags and, for `save_answer`, `[[source:<id>]]` markers, and
lacks the References section built from `citations`); otherwise the page would
answer different queries before and after a rebuild.

### 4.5 iPad (in preparation, internal testing only)

The Rust shell also compiles for `aarch64-apple-ios`, and the Rust Checks
workflow keeps it that way. There is no App Store release for iPad yet.

- Desktop-only parts sit behind `#[cfg(desktop)]`: the menu bar, the window
  state plugin, `unminimize`, and the always-on-top memo window. Folder
  pickers return "cancelled", and moving a file to the OS trash reports a
  failure, so callers take their existing fallback.
- `src-tauri/src/ios_layout.rs` starts the web view below the top safe area.
  iPadOS uses that strip to move and resize windows, so a tap there never
  reaches the page.
- Notes do not open in a second window (`canOpenViewerWindow()` in
  `src/lib/viewer-window.ts`, and `open_viewer_window` refuses on mobile):
  on iPad it covers the app and cannot be closed.
- If the system ends the web content process, for example when memory runs
  out, the page is reloaded.
- `src-tauri/tauri.ios.conf.json` overrides the desktop configuration (no
  sidecar, no bundled MCP server). The Xcode project under
  `src-tauri/gen/apple/` is generated by `tauri ios init` and not tracked.

**Building for iPad.** The Xcode project (`src-tauri/gen/apple`) is not kept in
git because building writes the signing team into it. `pnpm tauri ios init`
creates it from `src-tauri/ios/project.yml`, which is Tauri CLI's own XcodeGen
template with two changes: `TARGETED_DEVICE_FAMILY` is `"2"`, so the first
release runs on iPad only, and the app bundles `src-tauri/ios/PrivacyInfo.xcprivacy`,
the privacy manifest (no tracking, no collected data, and the reasons for
reading file timestamps, the time since boot and the app's own defaults). `src-tauri/tauri.ios.conf.json` points at that
template and sets the minimum system version (iPadOS 26.0, the oldest version
tested). The iPad app has the same version number as the desktop app: the file
does not set `version`, so it comes from `tauri.conf.json`, which tagpr moves on
every release. The build number (`bundle.iOS.bundleVersion`) is set there by hand
for builds made on a Mac; raise it when the same version is uploaded to App
Store Connect again. The TestFlight workflow below sets its own.
iPad-only `Info.plist` keys live in `src-tauri/Info.ios.plist`: the
export compliance flag (only HTTPS and the system's standard encryption are
used), the background audio mode (a recording continues when the screen turns
off), and the microphone, camera, photo library (saving only) and local network
prompts. "Take Photo" in the file picker needs the camera text. The template also bundles
`src-tauri/ios/Localizations/{en,ja,ko}.lproj/InfoPlist.strings`, so iPadOS shows
those prompts in the system language; keep the English strings the same as
`Info.ios.plist`. Before each iOS build,
`scripts/ios-icons.mjs` puts the Graphium icon into the project: it fills the
transparent margin of `public/app-icon.png` with the brand green, since iPadOS
rounds the corners itself, and removes the alpha channel, which the App Store
refuses. A release build needs the `llvm-tools` component of the Rust
toolchain (`rustup component add llvm-tools`). With Xcode 27, `swift-rs` uses
its `llvm-objcopy` to export the plugins' Swift entry points
(`init_plugin_dialog` and others). Without it, only debug builds link.

**TestFlight.** `.github/workflows/ios-testflight.yml` sends releases to
TestFlight for internal testers (it can also be run by hand on a release tag). When
runs pile up, only the last one queued is sent. It does nothing until the App
Store Connect API key is set as a secret. It is separate from the desktop build,
so a failure there does not hold the desktop release back. In CI only, the
template is changed to `TARGETED_DEVICE_FAMILY: "1,2"`, so the TestFlight build
also installs on iPhone. These builds are marked for internal testing only and
cannot be submitted to the App Store. The build number comes from the workflow
run. One job builds an unsigned archive without any secrets. A second job, which
checks out no code, treats that archive as untrusted. It checks which app the
archive points to, its bundle id, version and build number, and that there are
no nested apps, symbolic links or entitlements on the main executable. Only then
does it sign with Apple's cloud-managed certificate and upload. These checks
protect the API key and where the build goes; the code inside the app is
whatever the build job produced.

#### The server core inside the web view

An iPad cannot run the Node.js sidecar, so an iOS build bundles the server core
(`scripts/core-bundle/entry.ts`) into the page. `src/main.tsx` registers it with
`setInProcessBackend()`, and API requests are answered in the same process
instead of over HTTP. `vite.config.ts` swaps the Node.js host
(`src/server/host/node.ts`) for `src/in-process/host-tauri.ts`, which forwards
three jobs to `src-tauri/src/core_host.rs`. These Rust commands exist only in
the iOS build.

| Job | Where it lives |
|---|---|
| Settings files | `core-data/*.json` in the app data folder, copied into memory at startup. A file that cannot be read is never overwritten |
| Keys | The Keychain, readable on this device only, after the first unlock. The destinations are in `core-credentials/credentials.json`, which the page can neither read nor write directly |
| Outbound HTTP | `net_fetch` (`reqwest`) |

The page never holds an API key:

- Before the sheet, the page shows where data will go and what will be sent
  (`src/in-process/send-consent.ts`) and goes on only if the user agrees, as
  App Store guideline 5.1.2(i) requires for third-party AI. It links to
  `docs/PRIVACY.md`.
- A key is typed into a system sheet that Rust opens. Rust writes the text on
  the sheet, including the destination, so the page cannot hide where a key
  will go.
- The page receives a ticket (`graphium-credential:<id>`). Rust replaces it
  with the key only when the destination, the method, the path and the header
  all match what was registered. A request without a ticket is refused, except
  for the official MCP registry listing and the public reads below.
- Redirects are not followed when a key may be attached. Response bodies and
  headers are scrubbed of the key. When a request carried a key and failed, its
  body is replaced with the status code.
- Connection files cannot be exported or imported, because the key inside them
  would pass through the page.
- A remote MCP server is registered the same way, also when it needs no key.
  Servers that start a local program are not offered.
- A model server that needs no key (Ollama or LM Studio on a computer on the
  same network) is registered like a keyless MCP server. No model runs on the
  iPad itself, so the local-model row reads "run on a computer on your
  network" and asks for that computer's address
  (`src/features/settings/ai-connect/lan-base.ts`; this device's own
  addresses are refused). The system sheet shows the destination without a key
  field, and Rust stores a keyless ticket. Keyless tickets are allowed only for
  MCP and `openai-compatible`; Anthropic, OpenAI and Google always need a key.
  Rust removes the ticket's `Authorization` header before sending, so the
  server receives no header. Plain `http` stays limited to this device and the
  local network. The first connection makes iPadOS ask for local network
  access (`NSLocalNetworkUsageDescription`). AI settings are kept per device,
  so a desktop's `localhost` model never appears on the iPad.
- ChatGPT plan and GitHub Copilot sign-in are not offered: their routes
  (`models-subscriptions`) are not in the core.

Public web pages, images and PDFs use a separate path: GET only, no key, and
loopback, private and link-local addresses are refused at the moment of
connecting, on every redirect.

A model call that was cut off while the app was hidden is sent again
(`src/in-process/resend-after-sleep.ts`). MCP tool calls are never sent again.

**Save folder.** On the desktop, the save folder (`graphium_root`) is any path,
so pointing it at an iCloud Drive, Google Drive or NAS folder shares the notes
with other computers. An iPad app cannot open a path outside its own container,
and the Tauri dialog plugin cannot pick folders on iOS. So an iPad build shows
the Files folder picker itself (`src-tauri/src/ios_storage.rs`), where iCloud
Drive, On My iPad and SMB servers can be chosen. Google Drive and OneDrive are
listed but greyed out: their Files extensions do not let other apps pick a
folder, so on iPad they cannot be the save folder or a shared folder. It
keeps the security-scoped access open and stores a bookmark to the folder in the
app's config folder, out of reach of the page. At every launch, before any file
is read, the bookmark is resolved, access is opened again and `graphium_root` is
rewritten to the folder's current path. If the folder cannot be opened, the app
falls back to the folder inside its container and the storage settings say why.
On iPad `set_graphium_root` only resets to that default; a path from the page is
refused. `ios_choose_storage_folder` receives the list of registered shared
folders from the page and refuses one of them, or a folder that looks like a
shared folder, before it switches access (§5). After a change the page reloads.

The other folders a user picks work the same way: shared folders, the blob
folder, the mobile capture inbox, a folder to import, linked folders
(`place_register`), and the target of a backup or a full export. On iPad
`src/lib/storage/shared/picker.ts` and `pickFolderNative` call
`ios_pick_folder`, and the Rust commands that pick a folder themselves call
`ios_storage::pick_folder_path` (`pick_folder_native` in `lib.rs`); both show the same picker, keeps access open and returns
the path. For folders kept in settings (`remember: true`) it also stores a
bookmark in `folder-bookmarks.json` (at most 64, oldest dropped first); a folder
picked only to import is opened for this run alone. At launch every stored
bookmark is resolved and opened again, so the existing commands (`shared_*` and
the rest) keep using the same paths as on the desktop. A folder that cannot be
opened (for example a NAS that is out of reach) keeps its bookmark and is tried
again at the next launch; `ios_folder_errors` lists it with the reason.

These paths are long names inside the system's containers, so the settings do
not show them on iPad. `FolderPathText` shows a place and the last folder names
instead, such as "iCloud Drive › Graphium" or "On My iPad › Lab"
(`src/lib/storage/ipad-folder-label.ts`). The reasons the Rust side gives in
English are turned into the user's language by
`src/lib/storage/ipad-folder-error.ts`; a reason it does not know is shown as is.

**Wording.** The dictionaries are written for a computer. An iPad build rewrites
them once at load time (`src/i18n/ipad.ts`): fixed rules turn "this computer"
into "this iPad" and "click" into "tap", and a short table replaces the texts
that would be untrue on an iPad, such as what permanent deletion does. The
desktop and web wording is not touched. Settings that need a program outside the
app to call Graphium (Web clip, using notes from another AI app) are not shown.

**Updates.** The App Store delivers updates, so an iPad build has no updater
(`hasDesktopUpdater()` in `src/lib/updater.ts`). The settings say that updates
come from the App Store, and the banner for a note written by a newer version
asks the user to update there instead of offering a button.

The knowledge intake queue lives in memory, and an app can be ended before it
finishes (iPadOS ends background apps; on desktop the app may be closed or
crash). So every build keeps a short list of unfinished sources in
`localStorage` (`src/features/wiki/ingest-pending.ts`): the source id, its
title, which of the two steps (claims, topics) are done, how many times it was
started, and the vault it was queued in (`vault`, from `currentScopeKey()`:
provider id plus account; an optional field, so older entries without it are
still read). The text is not kept; it is read again. The list is held in
memory and written at most once a second (and at once on `pagehide` or when
the page is hidden); another tab's write (`storage` event) reloads it. At most
20,000 entries are kept; later ones are not recorded, and intake itself goes
on. After a failed write, nothing more is written in that run.

What happens at the next launch differs by build:

- **iPad** resumes by itself. Once the indexes are loaded and an AI is set up
  (configured, knowledge building on), it picks up where it stopped and says how
  many sources it resumed. The vault is not checked.
- **Desktop and web** never start by themselves, because that would spend AI
  cost silently at every launch. Once the same conditions hold, they show one
  toast row (`buildResumeOfferItem`; kept open, outside the count) saying how
  many are left, with a Continue button. The count only covers entries of the
  current vault (or without a vault) that the index still has. Entries of
  another vault are left untouched. Continue checks the AI conditions again
  (if not met, it does nothing and the row stays), re-reads the list, skips
  ids already running or queued in this run (`excludeRunning`), and then
  resumes the same way as on iPad. Closing the row keeps the list, so it is
  offered again at the next launch.

In both, a note is resumed only if it is still in the index and was not
written by AI, the same rule as the usual entry; a note moved to the trash or
the archive in the meantime is dropped. A source that was started three times
without finishing is dropped and named (also when nothing else can be
resumed), so one that ends the app every time is not tried at every launch. A
step that failed or was stopped by the user is shown once and is not run again.

`src-tauri/examples/core_host_probe` runs the whole path on macOS against a
local stand-in for the AI and MCP servers.

#### Isolated frames without a server

Custom HTML blocks, the HTML preview and MCP app panels run in an isolated page
(§6.1). On other platforms the sidecar serves that page. On iPad,
`src-tauri/src/sandbox_host.rs` serves it from a free port on `127.0.0.1`.
The page must come from `http:`, because a page from the app's own scheme could
reach the Tauri commands.

- **One ticket per frame.** `sandbox_ticket` returns a URL that works once and
  expires after 30 seconds. The CSP belongs to the ticket and cannot be changed
  through the URL. Any other request gets a 404.
- **A proof before any content.** The ticket carries a second random value, and
  the page repeats it when it reports ready. Until it matches, the app sends no
  HTML and does not connect the MCP bridge. This covers another app taking the
  port while Graphium is in the background.
- **The port is fixed for one launch,** because the app's `frame-src` names it.
  If iOS closes the listener, the next ticket reopens the same port. If another
  app has taken it, the view asks the user to reopen Graphium.
- **No MCP app panels in the first iPad release.** The issuer offers only the
  `html` and `python` surfaces, so the app does not open a panel that an MCP
  server sends. App Review guideline 4.7 asks apps that run code from outside
  to offer reporting, blocking and consent for each data transfer, and that is
  not built yet. The tools still work and their answers are shown as text; the
  panel's place shows one line saying that this device cannot show it.
- **Panels always use the opaque frame.** There is no dedicated origin on iPad,
  so a panel keeps nothing between openings, and the two settings about that
  storage are hidden.
- **One difference in the CSP:** `worker-src` also allows the resource domains
  the panel declared, because WebKit checks the imports of a `blob:` worker
  against it.

`src/server/services/sandbox-page.ts` stays the source of the page and the CSP.
A test writes them to `src-tauri/sandbox/`, and a Rust test checks that the
filled-in result is identical. On the client, `useIsolatedFrameSrc()`
(`src/features/mcp-apps/isolated-frame.ts`) picks the ticket or the fixed URL.

#### Python from the app bundle

On other platforms the Python block downloads Pyodide once and the sidecar serves it. An iPad build
ships it instead. `scripts/fetch-pyodide.mjs` runs before the iOS build and places the pinned
Pyodide core plus numpy, matplotlib, pandas, scipy and their dependencies (about 43 MB) in
`src-tauri/pyodide/`, checking every file against the hashes in `python-runtime.ts` and in the
verified lock file. The folder is bundled as a resource and is not in git.

- The loopback host serves these files at `/py/<random per launch>/<name>`. A name is only looked up
  in the list of bundled files, never joined into a path. The files hold no secrets, so the response
  allows any origin; the frame that loads them has an opaque origin.
- The run page gets its own ticket (`kind: "python"`). It takes no declared domains: its CSP allows
  connections to the bundled runtime only. The code and tables are sent after the same proof as
  other frames.
- There is nothing to prepare and nothing to download later. A package that is not bundled cannot be
  loaded; the block names it after the run (`python.missing.bundled`). On other platforms a similar
  line names a package that could not be downloaded (`python.missing.download`).
- Python runs in the web view's content process. If it uses too much memory, iPadOS ends that
  process and the app reloads the page. So the block saves the note before a run (waiting at most
  5 seconds), and leaves a marker while it runs; after a reload the block says the last run crashed
  (`features/python-block/run-marker.ts`). Quitting the app during a run leaves the same marker.

#### Recording and voice input on iPad

Voice notes, voice input and on-device transcription use the same code as on macOS: `cpal` for the
microphone and `whisper.cpp` with Metal. `src-tauri/src/ios_audio.rs` holds what only iPadOS needs.

- **Microphone only.** iPadOS does not give an app the sound of other apps, so the "record the other
  side" choice is not shown (`features/meeting-recorder/capture-system.ts`). The WAV keeps its two
  channels, with silence on the system side.
- **Permission and audio session.** The app asks for the microphone at first use and does not start
  when it is refused. The audio session is active only while something records, and it mixes with
  sound played in the app.
- **The GPU is not available in the background.** A recording continues with the screen off, but
  transcription waits. `whisper.cpp` ends the app when the GPU refuses it, so a running calculation is
  stopped before the app reaches the background, and run again afterwards. Live transcription stops after an hour of waiting audio, so that iPadOS does not end
  the app for its memory use; the recording is kept and can be transcribed later.
- **Voice input with the screen off.** The page decides where an utterance ends, and it does not run in
  the background. The Rust side therefore keeps recording without its usual 30-second limit until the
  app is back, then transcribes everything, cut at pauses.

## 5. Sharing and Library

Graphium has an opt-in sharing model that does **not** require a central
service. It is built on top of a content-addressed shared storage layer.

```mermaid
flowchart LR
    A["Personal note<br/>(local provider)"] -->|Share| B[("Shared<br/>storage<br/>(content-addressed)")]
    B -->|Library view| C["Other user / device"]
    C -->|Fork| D["Personal copy<br/>(local provider)"]
```

Key pieces:

- **Share targets** — notes and Knowledge (wiki) pages share as full
  documents (a Knowledge page forks back into the wiki, with
  environment-bound lineage fields reset); single media files and
  references share as manifests. The shared copy leaves out the note's
  AI chats and edit history by default — sharing publishes the record,
  not the working process — and a Settings → Sharing switch (mirrored as
  a checkbox in the bulk share dialog) puts them back for people who
  want the process shared too (DATA_MODEL.md §7.1)
- **Sharing a folder of notes** — `FolderShareButton` (note list header)
  and the folder menu open `FolderShareHost`, which reads the notes in the
  folder and its subfolders and sorts them into not shared, changed and
  unchanged (`folder-share-plan.ts`). A subfolder with a destination of
  its own is left out. The user reviews the list and presses Share;
  nothing is shared automatically. The write goes through `bulkShare`
  with `safeSources`, which settles without asking what a single share
  asks about: sources that are not in the destination folder are removed
  from the copy, and a note that cites an entry in another shared folder
  is not shared but reported, so the user can review it on its own. The
  destination and the notes left out are remembered per device
  (DATA_MODEL.md §7.4). Notes linked to each other in one run keep their
  links: the referenced note goes first, and a link to a note that is not
  shared yet is left out until that note has been written, so a failure
  or a cancel never leaves the title of an unshared note behind
- **Several shared folders** — Settings → Sharing keeps a list of shared
  folders (`getSharedFolders()` in `src/lib/storage/shared/config.ts`,
  stored as `graphium-shared-folders` in `localStorage`), each with its
  own name, large files folder (blob root) and remembered network
  address. A folder with no large files folder chosen uses
  `<shared folder>/_blobs` (`effectiveBlobRoot`); the Tauri write path
  (`shared_blob_dir`) creates that `_blobs` directory on first write, but
  only when its parent — the shared folder — is visible, and never for a
  blob root the user picked, so a dropped mount can't make it write to the
  local disk. The name is only what the user calls it (for example "whole
  organization", "team A"); who can read a folder is decided by the NAS
  or folder permissions, and Graphium has no permission model of its
  own. The first folder is the default. A first share goes to the folder
  the user picks: with two or more folders, the direct share actions
  (note, knowledge page, asset) open `ShareToFolderDialog` and the
  template / media / bulk dialogs embed `SharedFolderPicker`, both
  starting at the default; `resolveShareTarget(existing, chosenRoot)`
  uses the choice for a first share, and when the folder your copy went
  to is gone (unshared, or no longer registered). With one folder nothing
  is asked. Before a note, knowledge page or template is shared,
  `findCrossFolderCitations` (`src/features/sharing/cross-folder.ts`)
  counts the `sharedCitation` blocks whose entry lives in a different
  folder than the destination, and the user confirms; Graphium cannot
  rank folders, so any difference is reported. Next, `decideHiddenSources`
  (`src/features/sharing/unshared-sources.ts`) counts the sources the
  document points at that are not shared to the destination folder (a
  knowledge page carries its sources' passages and titles; a note's
  links put their titles in the readable copy) and offers to share
  without them (DATA_MODEL §7). The same two checks run when a shared
  item is moved to another folder. A shared note or
  knowledge page can be moved to another folder from its `⋯` menu: it is
  written to the new folder under the same id (citations and forks keep
  resolving by id), then unshared from the old folder; comments and
  proposals stay where they were and the history starts over. The shared
  library store reads every folder, merges the entries and keeps an
  `entryRoots` map (entry id → folder), so anything done to an existing
  entry — re-share, unshare, comments, proposals (written next to the
  original note), citations, fork, creating from a template — goes to
  the folder that holds it. The folder your own copy went to is
  remembered per device (`graphium-shared-own-root` in `localStorage`),
  and so is the hash of the body you shared (`graphium-shared-own-body`).
  When that cannot be settled — the same id is in more than one folder,
  or another folder cannot be read — nothing is written and the reason is
  shown. A copy shared before this was remembered is recognised by its
  content: the hash computed from the file is compared with the one kept
  at the last share (`findOwnCopyByContent`). A folder that cannot be
  reached keeps the entries last read from it. The older single-folder keys
  (`graphium-shared-root`, `-blob-root`, `-root-remote`) are read as the
  first folder when the list does not exist yet, and the first folder
  is written back to them so an older build still finds it
- **A save folder is not accepted as a shared folder, and the other way
  round** — the two are set in different places, and using one folder for
  both puts notes and shared entries into the same `notes/` directory.
  The two do not overwrite each other (note files are named with a UUIDv4,
  shared entries with a UUIDv7, and each side skips files that are not its
  own), but the note index is rewritten at every launch, MCP clients see the
  shared entries as empty notes, and the shared-folder directories (`_meta`,
  `_blobs`, …) appear in the save folder. Choosing a shared folder as the
  save folder is worse: the user's own notes are written where everyone with
  access to that folder can read the files. Both are refused when the folder
  is chosen (`src-tauri/src/folder_roles.rs`,
  `src/lib/storage/folder-choice.ts`). The check looks for two kinds of
  signs. A folder looks like a save folder when it holds
  `appdata/note-index.json`. It looks like a shared folder when
  `_meta/tombstones` or `_meta/versions` exists, or one of the entry-type
  directories holds a UUIDv7-named `.json`. A file that iCloud Drive has not
  downloaded yet (`.<name>.icloud`) counts under its real name.
  - Adding a shared folder, or changing its location
    (`check_shared_root_choice`), refuses this device's save folder
    (compared after canonicalization), and a folder that looks like a save
    folder but not like a shared folder — another device's save folder in a
    synced drive.
  - Changing the save folder, or resetting it to the default
    (`check_graphium_root_choice`; on iPad the same check runs inside
    `ios_choose_storage_folder`, before access to the current folder is
    released), refuses a folder that is registered as a shared folder on
    this device — the page passes the list, because it lives in
    `localStorage` — and a folder that looks like a shared folder but not
    like a save folder (here a UUIDv4-named note in `notes/` also counts as
    a sign of a save folder).

  A folder that shows both kinds of signs is already mixed, and is accepted
  in both directions unless it is this device's save folder or is registered
  here as a shared folder: the check stops a new mix-up, and does not lock
  anyone out of a folder that is already in use.

  The check reads names only (at most 2000 per directory, never file
  contents), runs off the main thread and gives up after 5 seconds. When it
  cannot decide — the folder is out of reach, permission is missing, the
  time runs out, or the command itself fails — the choice is allowed: a
  guard that blocks a correct folder is worse than one that misses a
  mistake. The one refusal that survives this is the one that needs no look
  at the folder: a path written exactly like this device's save folder, or
  like a registered shared folder, is refused even when the folder cannot be
  read. It is a check against mistakes, not a boundary: the page calls it
  before it registers the choice, and `set_graphium_root` and the
  shared-folder commands do not repeat it. Both commands accept only the
  `main` window.

  Limits:
  - Only the same folder is compared. A folder inside a registered shared
    folder is still accepted as the save folder, and a shared folder inside
    or around the save folder is accepted.
  - Folders that are already registered are not checked again, and "Use
    this path", which re-points a shared folder to the same share under
    another mount name, is not checked. The large files folder (blob root)
    is not checked either.
  - One network share mounted under two names is not recognized as the same
    place.
  - A new, empty folder shows no signs, and a save folder gets its note
    index only when the first note is saved. Someone else's fresh save
    folder can be added as a shared folder, and a shared folder nobody has
    written to can become a save folder on a device where it is not
    registered.
  - The signs stay after the use ends. **Check connection** leaves
    `_meta/tombstones`, so a folder it ran on counts as a shared folder. A
    former save folder keeps its note index and is refused as a shared
    folder until `appdata/note-index.json` is removed by hand.
  - On iPad the folder picker stores its bookmark before the page asks, so
    a refused shared-folder choice leaves a bookmark behind, as choosing an
    already added folder does.
- **`src/features/sharing/`** — Library view, Share / Unshare actions, Fork
- **Reachability** — the shared root is a plain folder, so there is no
  "connection" to manage; what does happen is the OS dropping the mount
  (macOS after sleep, Windows mapped drives after a restart). Three Tauri
  commands cover it: `shared_root_remote` records the network address
  behind the root (`smb://…` from `mount`, `\\host\share` from `net use`)
  while it is reachable, `shared_root_diagnose` tells an unreachable root
  apart from other load errors and lists sibling mounts with the same
  subfolder (`/Volumes/Name-1/…`, or the UNC form on Windows), and
  `shared_root_reconnect` hands the remembered address to Finder /
  Explorer and only accepts share-shaped addresses. The Library and the
  Settings connection test render `SharedRootUnreachable` from these;
  the remembered address is kept per shared folder (the `remote` field
  of the folder list, mirrored to `graphium-shared-root-remote` for the
  default folder) and is cleared whenever that folder's path changes
- **Readable copies** — a per-folder, per-device switch
  (`SharedFolder.readableCopies`). When it is on, `shareNote` calls
  `syncReadableCopy` (`src/features/sharing/readable-copy.ts`) after the
  shared entry is written; it builds a Markdown file (front matter plus
  the Markdown-export body) and a PROV-JSON-LD file
  (`buildNoteProvJsonLdText`, the same builder as the MCP and menu export)
  from the shared-range document, and hands them to the Tauri command
  `shared_readable_sync`, which names and writes them under
  `<root>/readable/notes/`. When the switch is off, the same call asks Rust
  to remove any older copy of that id. Unsharing removes the copy inside
  `shared_delete`. A failure never fails the share: it is returned as
  `ShareNoteResult.readableCopy` and surfaced in the UI. The app never
  reads `readable/`; the source of truth stays `notes/<id>.json`
  (DATA_MODEL.md §7.8; the path guards are listed in §4.2)
- **`src/lib/storage/shared/`** — content-addressed blob layer (hashing in
  `hash.ts`, ID assignment in `id.ts`, local-folder backend in
  `local-folder.ts`)
- **Blob materialization** — when sharing a note that embeds media, the
  media is uploaded as `shared-blob:` references; on Fork, those blobs are
  re-materialized into the personal copy. The same auto-blob step
  (`src/features/sharing/auto-blob.ts`) also covers the materials an `mcpApp`
  (custom) block points to by fileId: `htmlFileId` of a self-made HTML (up to
  512 KB) and `snapshotFileId`. Only the shared copy is rewritten. The reader
  cannot swap a URL in the body for these, so `SharedNotePreview` registers a view
  URL per blob hash (`src/lib/storage/shared/blob-view-registry.ts`) and the block
  reads it (`loadHtmlMaterial` → `src/blocks/mcp-app/shared-html.ts`), re-checking the
  content hash. If the blob of an HTML cannot be read, a one-line "not included" note
  takes the place of the block; a still image that cannot be read is simply not shown. On Fork, the HTML is saved again as a `.html` material
  of the receiver's own and the fileId is replaced.

**Comparing notes** (`src/features/compare/`, route `#compare/<id>/<id>…`) is a read-only
view derived from note bodies on open; nothing is stored. `compareNotes` reads each step
through `computeStepFields`, the same function the step fields use, and lines values up by
step name (and its occurrence), the item the value belongs to, and the parameter name (the
unit when there is none). It never pairs values by position alone: two different quantities
in one column would be a silent error, while two columns are visible.

The Library mirrors the personal side's left navigation: alongside
Notes / Knowledge / Assets it has a **Steps** tab that reuses the
personal `StepsHubView` as-is — the flows (`ProcessGalleryView`,
grouped across notes by `buildStepLineage` in `step-lineage.ts`: a note
goes under the note it was derived from or, failing that, under the only
note its steps receive from; `step-lineage-flow.ts` draws the
selected row and everything under it as one figure with a band per note)
and, as tabs inside it, the labels by kind (`LabelGalleryView`). Since a shared entry is a manifest, not a body,
these tabs are backed by a small local-only cache
(`src/features/sharing/shared-projection.ts`, DATA_MODEL.md §7.6) built
by riding the existing body-read path (the lexical sync lane) instead
of fetching notes just to list them. The Assets tab similarly surfaces
images and files embedded in shared notes (`SharedEntry.extra.blobs`)
as read-only rows — open the parent note, or copy the file into your
own materials.

**Templates** (`SharedEntry.type === "template"`) are a separate share
target from notes: a page is written out as a `PageTemplate` (not a
`GraphiumDocument`), so a template carries only blocks, labels, and
table behavior — no lineage, chats, or shared refs
(`src/features/sharing/share-template.ts`, DATA_MODEL.md §7.1/§7.4). The
Library's **Templates** tab lists them read-only (title / description /
author, no fork action — a template is a blank starting point, not a
record to copy) and offers "New note from template", which reads the
body, converts it back into blocks
(`src/features/template/from-page-template.ts`), re-materializes any
`shared-blob:` media the same way Fork does, and opens the result with
a `templateFrom` origin field instead of `forkedFrom`. The same
conversion also powers a "Team templates" section inside the `/template`
slash-command picker (`TemplatePickerModal`), which inserts the chosen
template at the cursor instead of opening a new note.

The left nav's **Templates** screen (`TemplateListView`) is the one place that
shows all three kinds together — built-in, personal (`user-template-store`) and
shared (`type === "template"` entries from every shared folder) — with the
note each was made from (`sourceNote`, recorded when a template is saved or
shared; only the sharer can open a shared template's source) and the number of
notes made from it (counted from `NoteIndexEntry.templateFrom`, index v34).
Row actions (new note, edit, rename, share, delete, unshare) reuse the existing
paths. A template can also be exported to / imported from a `.graphium-template`
file with bundled media (`template-file.ts`, DATA_MODEL.md §7.1) so it can be
handed to someone without access to the shared folder.

Each shared entry can be read two ways, mirroring how the personal side
opens a note: a click opens it in the **detail panel** (side peek, next to
the table — `SharedEntryDetail` in `SharedLibraryView.tsx`), a double-click
or the panel's "Open in full view" button opens `SharedNoteView.tsx`, a
full-page read-only view at `#shared-entry/<id>` with the same header
(breadcrumb, title, actions) and a right rail (Comments / Ask AI /
History / Process / Backlinks, same icon column as the personal note
view). Both views share the same body renderer (`SharedEntryBody.tsx`)
and the same meta/action/history building blocks
(`shared-entry-parts.tsx`) so there is one place that knows how to render
a shared entry, not two.

**Ask AI** (`SharedNoteChatPanel.tsx`, full view only — the detail panel
does not offer it) asks about the entry you are reading. It takes the
light path the material full view uses — `runAgent` called directly, not
the note editor's `chat-run-manager` — because there is no note to write
an answer back into, and adds conversation history, `session_id`, cross
search and Stop on top of it, so a shared entry can be discussed the way
a note can. The consequence of the light path is that **leaving the page
loses an answer still being generated**; background continuation is
addressed by chat id, which shared entries do not have. What the model
sees is two layers, the same shape `quoted-context.ts` uses for notes:
the shared body as Markdown (capped at 20,000 characters, re-sent with
every turn rather than accumulated in history) as background, and a
clicked paragraph, if any, as the subject. Only `pages[].blocks` is read
— a shared note's own `chats` and `documentProvenance` never reach the
model. Conversations are **never written to the shared folder**: they
live in local app data under `shared-chats:<sharedId>`
(DATA_MODEL.md §2.5), the same `ScopeChat[]` shape and the same
persistence hook the material view uses. Nothing is recorded in
provenance, and the answer offers no "insert" / "replace" / "derive a
note" actions — this is reading someone else's material, not editing
your own. The tab appears only when an AI model is configured and the
entry has a body to discuss (not for material manifests or comments);
whether the cross search reaches other shared entries follows the
existing Settings → Sharing switch.

### 5.1 Teacher ⇄ student round trips

Feedback on a shared entry flows back through four independent paths,
all built on the primitives above. Three of them (comments, re-sharing,
reply notes) are ordinary shared entries used in a particular way; the
fourth, **proposals**, is a review round trip in the shape of a pull
request — an author-owned envelope that carries a whole body, plus a
diff view for reading it. No path ever lets one author write another
author's entry.

```mermaid
flowchart LR
    T["Teacher"] -->|"comment (comments/)"| S["Shared entry"]
    U["Student"] -->|"re-share (same id)<br/>appends history[]"| S
    U -->|"fork / new note from<br/>template + sharedCitation"| N["New shared entry"]
    N -.->|"projection v2:<br/>citedSharedIds /<br/>forkedFromSharedId /<br/>templateFromSharedId"| S
    U -->|"propose changes<br/>(proposals/, body = forked note)"| P["Proposal"]
    P -.->|"extra.target /<br/>three-way diff"| S
```

- **Comments** (`SharedEntryType: "comment"`, DATA_MODEL.md §7.1.1) —
  a lightweight, author-owned envelope attached to a target id (and
  optionally a paragraph). One reply level, no "resolved" flag: editing
  the target and re-sharing changes its `hash`, which automatically
  folds prior comments into "comments on an older version"
  (`splitByTargetVersion`). Comments never enter the vocabulary index,
  the projection cache, or blob GC — they are feedback, not shared
  material, and are not reflected in PROV in v1.
- **Re-sharing** (same id, new content) appends to `history[]`
  (DATA_MODEL.md §7.1) so a viewer can see *that* something changed and
  *how many times*, without diffing bodies. Library rows read the local
  `graphium-shared-seen` store (§7.7) to flag rows whose `hash` moved
  since last opened, and new comments since last opened, without either
  signal touching the shared folder itself.
- **Reply notes and forks** ("write a reply note with a citation card"
  and "fork/redo and re-share") are the pre-existing citation and fork
  mechanisms — nothing new here. What is new is that projection v2
  (DATA_MODEL.md §7.6) now carries `citedSharedIds` /
  `forkedFromSharedId` / `templateFromSharedId` in shared-id space, so
  `buildReverseLinks()` can answer "who points back at this entry" and
  the Library detail panel can render it, closing the loop without a
  round trip through the original author.
- **Proposals** (`SharedEntryType: "proposal"`, DATA_MODEL.md §7.1.2) —
  a reader who forked a note, filled it in, and wants the changes to
  land back in the original. The proposal is a full body written to
  `proposals/` under the proposer's own name, tied to the original by
  `extra.target`; the original is untouched, and its author decides
  whether to take anything in. Status (`open` / `adopted` / `stale` /
  `missing`) is derived from what both sides can see, never stored, and
  the "N proposals" count on the original comes from the envelopes
  themselves (`countProposalsByTarget`), so it is right even for entries
  whose body has not been read yet. Proposals stay out of the vocabulary
  index and the projection, and are not forkable.

#### Reading a proposal: the diff

The change list is computed by a pure function
(`src/features/sharing/proposal-diff.ts`, no React, no I/O) from three
documents: `base` (the version that was forked, fetched from
`extra.baseRef`), `mine` (the original's current shared body), and
`theirs` (the proposal). With a base, each item is attributed —
`theirs` (only the proposer changed it, so it is a candidate to take
in), `mine` (only the author did, shown for context), or `both`
(a conflict). Without a base every item is `unknown` and the UI says so
rather than guessing; showing a colour there would be a claim the data
cannot support.

Blocks are matched by id first, then by `type` + normalized text (so a
paragraph that was split and re-keyed still matches), and whatever is
left is an addition or a removal; a block whose content is unchanged
but whose position moved is reported as `moved`. Table blocks descend
one level further, to cells: rows are keyed by `tableRowIdentity` when
present and by their first cell otherwise, columns by their header
text, yielding `cellModified` / `rowAdded` / `rowRemoved` /
`columnAdded` / `columnRemoved` entries with the same attribution.
Display text comes from the same lightweight Markdown rendering the MCP
server uses (`src/mcp/note-text.ts`), so no DOM is needed.

What the diff deliberately does **not** compare:

| Not compared | Why |
|---|---|
| `sharedRef` / `forkedFrom` / `templateFrom` / `documentProvenance` / `chats` / `noteContexts` / `createdAt` / `modifiedAt` | Bookkeeping that differs by construction between a fork and its original; comparing it would report a change on every proposal. |
| The `url` of media blocks | A shared body carries `shared-blob:` references while a local one carries local URLs, so they never match. Other media props (`alt`, `caption`, `name`) *are* compared. |
| Pages after the first | Reported through `unsupported` instead, so the reader knows something was skipped. |
| Page-level annotations (`labels`, `provLinks`, `knowledgeLinks`, `tableMeta`) and column widths | Not part of the block comparison in this version; a proposal that only re-labels a step shows up as no change. |
| Inline link targets and character styling on their own | `blockToReadableText` reads text, not marks. |
| Values that belong to one copy: a calculation's computed answers, a Python block's record of the tables it wrote to, a meeting block's links to what it wrote out | Adopting never takes them in. A calculation's write-back targets and a Python block's kept result are compared, shown as text and taken in (a Python block that was only run again on the same tables, with the same printed output and no figures, is not a change). While the Python code stays the same, the tables you let it write to stay allowed, and its record follows the values you adopted; if the code changes, Graphium asks again before it writes to a table. |
| Settings no longer in use: the write-back column of a variable the formulas no longer set, the axes of a chart panel that is gone, a column the chart's type does not use | A shared copy leaves them out (DATA_MODEL.md §7.1), so comparing them would report a change in blocks nobody touched. Adopting a change takes in the proposal's block without them, by the same rule as a shared copy. |

The `" (forked)"` suffix a fork adds to the title is stripped once
before titles are compared, so the default fork name is not itself a
change.

The Library shows proposals on their own tab, and the full-page view of
a proposal gains a **Changes** rail tab holding this list, with each
item clickable to highlight the matching block in the body preview.
That view is read-only — it is where a proposer or a third party reads
a proposal. Taking changes in happens somewhere else.

#### Adopting a proposal

Adoption happens **only in the original author's own note editor**, and
only through their own editing pipeline; there is no path that writes
another author's shared body. The note editor grows a **Proposals** rail
tab (`NoteProposalsPanel`) whenever the note is shared and at least one
proposal points at it. Picking a proposal shows the same
`ProposalDiffPanel` in *selectable* mode: `by: "theirs"` items are
checked by default, `both` and `unknown` are left for the human to
decide, and `mine` items are shown for context with no checkbox and
with the verbs flipped to the author's direction (what the diff engine
calls a removal is something the author *added*).

Two details matter for correctness:

- **`mine` is the live note, not the shared copy.** The shared copy is
  whatever was published last; diffing against it would re-offer changes
  the author already took in. The panel calls back into the editor
  (`buildDocument()`) for the current body.
- **Table changes have two granularities.** Selecting the block change
  replaces the whole table; selecting cell changes edits cells in place
  and preserves `tableRowIdentity`. Picking both would be ambiguous, so
  the checkboxes are mutually exclusive (`proposal-selection.ts`), and
  the per-cell form is the default — a wholesale replace would drop rows
  the author added.

Applying is a pure function
(`applyProposalChanges` in `src/features/sharing/proposal-apply.ts`):
it takes `mine`, `theirs`, the diff and the selected ids, and returns a
new `GraphiumDocument` plus counts of what was applied and skipped
(`multiple-pages`, `not-found:<id>`, `table-unreadable:<id>`). It never
mutates `mine`. Labels and `provLinks` of adopted blocks are added where
`mine` has none for the block; the author's own are kept as they are.
`knowledgeLinks`, `noteLinks` (proposer-local ids) and `highlights`
(ranges that no longer line up) are not carried over.

The editor-side sequence is fixed, and the order is the point:

1. take a version snapshot (so the author can get back)
2. `applyProposalChanges`
3. `editor.replaceBlocks(editor.document, next.pages[0].blocks)` — one
   call, so one undo step, and block ids survive
4. push `next.pages[0].labels` / `.provLinks` into the label and link
   stores (the save path reads the stores, not the document, so skipping
   this would silently revert the annotations on the next autosave)
5. `recordRevision(..., "proposal_adopt", { sources: ["shared:<id>"],
   force: true })`
6. `markDirty()` — the shared copy only changes when the author presses
   **Update shared copy**

That last step is what closes the loop: on the next share,
`shareGraphiumDocument` reads the adopted ids back out of the
provenance log (`collectAdoptedProposals`, before `stripPrivateHistory`
removes it) and writes them to `extra.adoptedProposals`, which is
exactly what `proposalStatus()` reads to show the proposer
"adopted". No new document field is introduced for this.

The Library's automatic refresh (`useSharedLibrarySync`, throttled to
once per 30s) picks up comments, proposals, and re-shares from other
users when the tab regains focus or visibility, without a manual reload.

Today the shared backend is a local folder. Other backends (cloud
buckets, S3, IPFS-style) can be added by implementing the same blob
interface.

## 6. The Node server (when present)

The server is built on [Hono](https://hono.dev/) and is intentionally
thin. It listens on **3001** (the API; dev or a parallel run changes it with
`PORT`) and, separately and only once a panel needs it, on **29517** for the MCP Apps panel server (§6.1; `PANEL_PORT`,
loopback only; it is not opened at start-up). Other fixed ports around it: 5174 (Vite dev), 3002 (dev
API), 6006 (Storybook). It does four jobs:

1. **Run the Wiki pipeline** (`src/server/services/wiki-*`).
2. **Proxy LLM and embedding calls** so API keys never reach the browser.
   See `src/server/services/llm.ts`, `embedding.ts`. Anthropic models are
   wrapped with a prompt-caching middleware
   (`src/server/services/anthropic-prompt-cache.ts`): the system prompt
   always gets a cache breakpoint, and calls that pass tools also get
   request-level automatic caching (official API only), so repeated
   instructions and growing tool loops are read from cache.
3. **Expose REST endpoints** under `src/server/routes/` (`agent`, `wiki`,
   `prov`, `tools`, `models`, `profiles`, `storage`, `usage`, `health`,
   `clip`, `conversations`).
4. **Record AI usage** for every LLM / embedding call so users can see
   per-feature token consumption and estimated cost. The recording layer
   is `src/server/services/llm-usage.ts`. Every call goes through either
   `runAgentLoop()` (which tags the event with a `feature` identifier
   like `"wiki.ingest"` or `"agent.chat"`) or `generateEmbeddings()`
   (feature `"embedding"`). The raw event log lives at
   `data/ai-usage-log.json`; events older than 90 days are folded into a
   monthly summary at `data/ai-usage-summary.json` on server start. The
   dashboard at Settings → Usage reads from `GET /api/usage`.

   Per-model pricing (`USD / 1M tokens`) is stored as `rate` on each
   registered model (`ModelConfig.rate` in `src/server/config/models.ts`).
   The rate at call time is snapshotted into the event so historical
   costs stay consistent when prices change. If a price was entered
   incorrectly, `POST /api/usage/recalculate` rewrites the last 90 days
   of raw events with the current per-model `rate`. Each event is matched
   to a registered model first by `modelConfigId`, then by
   `provider`+`modelId` (header-injected calls record a placeholder
   `modelConfigId`, so model name is the reliable key). Events with no
   matching priced model are left untouched, and the monthly summary is
   not affected. The Usage tab exposes this as a "Recalculate cost"
   button.

**Error responses.** AI routes answer failures as JSON
`{ error, code? }`. `error` is always an English, human-readable string
(the server does not know the UI locale). `code` is an optional
machine-readable identifier for AI-setup / authentication failures —
`NO_MODEL_REGISTERED`, `SUBSCRIPTION_AUTH_EXPIRED`, `INVALID_API_KEY`,
`API_KEY_FORBIDDEN`, `EMBEDDING_MODEL_UNSUPPORTED`,
`EMBEDDING_MODEL_NOT_DOWNLOADED` (raised on the client when the chosen
on-device embedding model is not downloaded yet) — plus a few for
specific LLM-output-couldn't-be-read failures: `PROV_STRUCTURE_FAILED`
(the PROV ingester's structured-note output, 502; when the reply hit the
output limit, `AI_OUTPUT_TRUNCATED` instead),
`ATOMIZER_OUTPUT_UNPARSEABLE` (the Atomizer's JSON output, distinct
from a genuine "0 candidates" result), and `TOPIC_OUTPUT_UNPARSEABLE`
(shared by `/route-topics`, `/revise-topic` and `/merge-topics`, 500 —
`/survey-source` and `/rewrite-answer` deliberately stay silent and
fail open instead, so they don't use this code). All are defined in
`src/lib/ai-error-codes.ts` (shared by server and client).
`NO_MODEL_REGISTERED` is also returned when a request names a model
that is no longer registered under that name (renamed or deleted after
it was chosen in Settings), so its message asks to add a model or
choose another one. This applies on the web build too (changed
2026-09-29): the client-side getters that resolve a settings model name
to its stored config (`getDefaultLLMModel` and friends in
`src/features/settings/store.ts`) used to fall back to another
registered model when the configured name was stale, silently sending
that other model's credentials in `X-LLM-API-Key` instead of refusing;
they now return `undefined` for a non-empty name that is not
registered, so the web build sends no header and the request is
refused the same way as desktop's name lookup. The client
maps known codes to localized messages via `localizeAiError()`
(`src/lib/ai-error.ts`) and falls back to the raw `error` string for
unknown or missing codes, so mixed old/new client-server pairs degrade
gracefully. Auth errors (401) from any LLM call are normalized in one
place — `runAgentLoop()` / `describeAuthError()` in
`src/server/services/agent-loop.ts` — because every AI feature funnels
through that loop.

Embedding calls are the one place where an error has no natural surface:
they run fire-and-forget behind saves and searches, and the callers keep
working on degraded fallbacks (text-only sections, lexical-only
retrieval, fail-open dedup). So embedding failures are funneled through
`notifyEmbeddingFailure()` (`src/lib/ai-error.ts`), which shows each
distinct cause once per session as a toast pointing at the Embedding
model setting (Settings → AI, where a Test embedding button verifies the
connection). The fallback behavior itself is unchanged — the funnel is
notification, not control flow.

When running as PWA only, all of this is absent and the editor still
works.

### 6.1 Authentication and trust model (current state)

Today the server's trust model is **deliberately minimal**. The expected
deployment is one of:

- The Tauri sidecar — the WebView reaches it from `tauri://localhost` origins
  (CORS-enforced) and lives in the user's process tree.
- A self-hosted Docker behind the user's own boundary (VPN, LAN, or
  reverse proxy).

**Host ports (`src/server/host/`).** The server core (models, AI calls, wiki,
PROV, MCP over HTTP, URL import) does not import Node.js modules or touch
`process` / `Buffer` directly. What needs the machine goes through `host`
(`types.ts`): private files, secrets, hashes, `host.net`, `host.mcpStdio`,
`host.subscriptions`, and `host.env` (`get` / `delete` / `processId` — every
environment variable the core reads, including `GRAPHIUM_AUTH_TOKEN`, comes
from here). `host.compute` is optional and only Node.js provides it: it runs a
synchronous step with a time limit (Reader Mode extraction). `node.ts` is the only implementation shipped today; `memory.ts`
keeps everything in memory and has no child processes and no environment.
`pnpm core:check` (CI) bundles the core for a browser target with `memory.ts`
swapped in, fails on any Node.js import or global, then loads the bundle in a
`node:vm` context that has only web globals and calls a few routes
(`scripts/check-core-bundle.mjs`, entry `scripts/core-bundle/entry.ts`).

**Self-host token (`GRAPHIUM_AUTH_TOKEN`).** When set, node mode requires it on
**every** `/api/*` request (a shared middleware in `src/server/app.ts`, not only
the storage routes). A request passes with an `X-Graphium-Token` header equal to
the token, or with the `graphium_auth` cookie (`sha256("graphium-auth-cookie:" +
token)` in hex; the server hands it out — `HttpOnly; SameSite=Strict; Path=/api;
Max-Age` 30 days, no `Secure` so LAN `http` works — on a response to a
header-authenticated request, for same-origin loads such as `<img>` that cannot
carry a header). Both sides are hashed with SHA-256 and compared with
`timingSafeEqual`. Not checked: `OPTIONS`, `GET /api/storage/capabilities`,
`GET /api/health` (when a token is set, an unauthenticated caller gets only
liveness — no `dataDir`, pid or model info; on the desktop it also gets the
pid and, for a `?challenge=`, the proof described under the per-launch
secret), and the extension's endpoints
(`POST /api/clip`, `GET /api/clip/ping`, `POST /api/clip/pair`,
`POST /api/clip/pair/:id`), which are guarded by `X-Graphium-Clip-Token` and the
`Origin` rule below, and the instruments' endpoints (`POST /api/instrument/runs`,
`GET /api/instrument/ping`), which are guarded by `X-Graphium-Instrument-Token`. With no token set (desktop sidecar, dev) nothing is
checked. The browser frontend adds the header to every request whose target is
the API (`installApiAuthFetch`, `src/lib/api-auth-fetch.ts`) and never to another
origin. At start-up the server warns loudly when it listens beyond loopback
without a token, because the MCP connection test starts a local command: an open
LAN port is remote command execution.

**MCP notices (`appdata/`).** Anyone who can write to `appdata/` can place
`app-open-pages.json` or a `mcp-notice-*.json`, but a notice can only make the
app re-read an existing page from storage; it carries no content that is
written. Page ids in a notice are filtered with `isSafePageId`, and an
`app-open-pages.json` that is unreadable, malformed or older than the launch is
treated as "refuse" (`blocked`). Known limit: if a background task in the app
that writes pages without a toast (so `busy` is not set) overlaps an MCP
rewrite of the same page, both are AI-written content and whichever writes
last remains.

**Voice-turn output.** `POST /api/meeting/voice-turn` returns text that is
written into the open note, so what it may touch is fenced on both sides: the
server keeps only target ids that belong to the paragraphs it was given, and
the client narrows them again to the paragraphs written by voice in the
current session. Existing records are never an `edit` target.

**Voice requests to the chat.** An utterance reaches the note's chat in two
ways, and in both the chat receives the sentence as the user said it, as a
typed message would be. One is a fixed pattern on the client, not a model: an
utterance that starts by addressing the AI ("Hey AI, …", 「AI に、…」). The other
is the per-utterance judgment of the voice-turn model: when it returns `ask`
(a question or request to the AI) or `existing` (a request about a record that
already exists), the client sends the spoken sentence, never the model's
rewritten text, so model output does not enter the message to the chat. That
the message is sent at all depends on a model's judgment and can also happen
for surrounding speech. A wrong judgment is covered by a mark left where the
sentence was (`features/voice-writing/ask-mark.ts`): its button, or "undo", puts
the spoken sentence back in that place, and nothing already sent is taken back.
The mark is an editor decoration, not a block, so it is never saved, exported,
printed or shared, and it goes away when the note is closed. A take longer than
30 seconds (speech kept while an iPad's screen was off) skips the judgment and
is always written to the note. Because such a message is not known to come from the user, the run it
starts gets no MCP tools (`no_mcp` on `/api/agent/run`): surrounding speech
cannot drive a connected tool that reaches outside (search, fetch) or one that
is exempt from approval. Only the client tools remain (reading notes and
proposing an edit). A message sent by the fixed address pattern runs as a
typed message does. The note itself changes only through the user's reply below (fixed
phrases or the card's button), and that reply is never judged by a model.
When there is no chat to send to (a previous answer pending, the chat cannot
take it, or the paragraph was edited by hand), the sentence stays in the note.
Anything
the chat proposes goes through the same edit-proposal path as the card: it is
applied only after the user answers ("apply", or the button), it is compared
with the note as it is at that moment, and stale changes are skipped. Voice
adds limits on top: the spoken reply is accepted only as a whole utterance
from a short fixed list of explicit phrases ("apply it", 「入れて」; not "OK"),
only within 3 minutes of the proposal and before the next request, only for
proposals whose target is the note being written (proposals for other notes or
skills need the card), and only while the proposal is in the conversation that
is currently open. The reply that triggers an edit comes from the user's
microphone. The content of a proposal is model output and can be steered by
text the model read (a note, a fetched page), exactly as with the card; the
user's reply is the gate, which is why short words that occur in passing are
not accepted as "apply".

Other tokens you may see in headers (`X-LLM-API-Key`, `X-MCP-Servers`,
`X-Registry-URL`/`X-Registry-Key`) are passthrough to upstream LLM / MCP /
Registry APIs, not authentication for the Graphium server itself.
`X-MCP-Servers` carries the user's directly-registered MCP servers; the
`agent` route resolves each into a connection. Two transports:

- **stdio (local)** — the server spawns the configured `command`/`args`
  as a child process and speaks MCP over its stdio, the same model as
  Claude Desktop. Only works where the backend can spawn processes
  (Tauri sidecar, Docker, dev) — not in a pure browser. The spawn itself
  sits behind the host port `host.mcpStdio.open`
  (`src/server/host/types.ts`; the Node.js implementation is
  `src/server/services/mcp-stdio-node.ts`), so `services/mcp.ts` imports no
  child-process code; a host that cannot spawn fails that one server with
  "not available on this device" and remote servers keep working. An optional `cwd`
  (the `mcpServers` working folder, e.g. for `uv run` inside a project) is
  stored, shown in the stdio confirmation, and passed to the spawn; a leading
  `~` is expanded, and a relative, missing or non-folder `cwd` fails before
  anything is spawned (`src/server/services/stdio-cwd.ts`; the note's MCP App
  block shows that reason instead of the generic "couldn't load the tools").
  On Windows, a bare command name (`uv`, `npx`) is pinned to its absolute
  path on `PATH` when `cwd` is set, because Windows would otherwise look in
  the child's working folder first and could run a same-named file placed
  there; if it isn't on `PATH`, nothing is spawned. Changing `cwd`
  counts as a new target: it asks for confirmation again and drops
  "don't ask again", because the same command can run a different program
  from another folder.
- **remote (HTTP/SSE)** — connects to an already-running server by URL,
  with an optional per-server bearer token and optional extra headers
  (`x-api-key` and the like).

**Cross-site write guard.** CORS only stops another site from *reading* a
response; a page can still *send* a simple request (`Content-Type:
text/plain`, or a form post) to `http://127.0.0.1:<port>` without a
preflight, and the Host check does not catch it because the Host really is
loopback. Since `POST /api/mcp/test` spawns a stdio `command`, an unguarded
server would let any page the user opens run a command. In node mode,
`createApp` therefore rejects `POST` / `PUT` / `PATCH` / `DELETE` with `403`
unless the `Origin` header is absent (a non-browser client such as the
bundled MCP server — browsers always send `Origin` on these methods), in the
CORS list (`CORS_ORIGINS`, default `http://localhost:5174`) or a Tauri WebView
origin, the server's own host (self-hosting the UI and API on one origin), or a
`chrome-extension://` origin on the extension's own write paths only
(`/api/clip`, `/api/clip/pair`, `/api/clip/pair/:id` — approving a pairing
stays in the app) (`isAllowedWriteOrigin` in `src/server/app.ts`). A loopback
origin on an *arbitrary* port is **not** trusted (a page served from any other
local port — a notebook, a static server — could otherwise start commands). The
dev server keeps working because the Vite `/api` proxy rewrites `Origin` to the
backend's own origin, and only when the incoming `Origin` is the dev server's own
(`vite.config.ts`); any other `Origin` is forwarded unchanged and gets `403`.
`GET` is not restricted: those routes only read, and CORS keeps the response from
the page.

User skills add no new trust boundary. A skill is the user's own instruction, it is not in a shared folder, and the `skills` field of a request is accepted only by routes that already sit behind the write-`Origin` check. The server keeps at most 20 skills per request and drops malformed ones (`sanitizeAppliedSkills`). Two places do not leave a guarantee to the order of instructions: a recording summary made with **hide names and contacts** on gets no skills at all (hiding a person's name relies on the model following the masking instruction, and a later user instruction such as "always list the participants" could win; `routes/meeting.ts`), and a shared copy never carries `generatedBy.skills` or `wikiMeta.skillsUsed` (skills are local documents and a title can name a lab or a project; `stripLocalRecords` in `features/sharing/shared-scope.ts`).

The server never lets a page run script *as* an allowed origin. `image-proxy` relays outside images and
`/api/storage/media/:id` returns imported files as stored, so an SVG or HTML
body opened directly would otherwise run on `http://127.0.0.1:<port>`. Every
`/api/*` response in node mode therefore carries
`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`
(except `application/pdf`, which the browser's PDF viewer cannot open under
`sandbox`) and `X-Content-Type-Options: nosniff`. The policy only applies when
a response is opened as a document; `<img>`, media elements and `fetch` are
unaffected.

**Web clip pairing token.** `/api/clip` is the one route meant to be called
from outside the app — by the browser extension (§4.2). Writing to it needs
`X-Graphium-Clip-Token`, a 256-bit random token the sidecar keeps in
`<DATA_DIR>/clip/token` (mode 0600) and compares in constant time. The token
is shown (masked by default) in Settings → Connections → Send from your phone or
browser → Web clip as a pairing code `<port>.<token>`, and can be regenerated there.
Users normally do not paste it: the extension's **Connect to Graphium** sends
`POST /api/clip/pair`, which the sidecar accepts only when `Origin` is a
`chrome-extension://<id>` origin (a web page cannot forge it). The request
lives in memory for two minutes with a random 4-digit number; the app polls
`GET /api/clip/pair-requests` and asks the user to allow it, showing the
same number the extension shows, so a request from some other extension can
be told apart. The app answers with `POST /api/clip/pair-requests/:id`
(JSON only, so a web page's simple request cannot reach it). The extension
polls `POST /api/clip/pair/:id` (POST because Chrome omits `Origin` on an
extension page's GET), and only the same origin receives the code, once. At
most three requests wait at a time.
The header is deliberately absent from the CORS `allowHeaders` list: the
extension calls from outside CORS through its `host_permissions`, while a web
page cannot send the header at all (its preflight fails), so a page the user
visits cannot write clips into Graphium. The existing Host check still blocks
DNS rebinding. The app-facing endpoints (`GET /api/clip/inbox`,
`DELETE /api/clip/inbox/:id`, `GET /api/clip/pairing`,
`POST /api/clip/pairing/reset`, `GET /api/clip/pair-requests`,
`POST /api/clip/pair-requests/:id`) follow the storage API's rule:
`X-Graphium-Token` when `GRAPHIUM_AUTH_TOKEN` is set. Bodies are capped at
1 MB, text at 50,000 characters, URLs at 2,048 characters and http(s) only,
and at most 1,000 clips wait in the inbox.

**Instrument tokens.** `POST /api/instrument/runs` is the second route meant
to be called from outside the app, by instrument control software. Each
registered instrument has its own token `<deviceId>.<secret>` (256-bit secret),
sent as `X-Graphium-Instrument-Token`. The sidecar keeps only the SHA-256 of the
secret in `<DATA_DIR>/instrument/devices.json` (mode 0600) and compares in
constant time, so the token is shown once, at registration, and cannot be shown
again; a lost token means deleting the instrument and registering it again.
Deleting an instrument also deletes its waiting runs. The run's id is derived
from the instrument id and its `idempotencyKey`, so one instrument cannot
overwrite another instrument's runs. The header is absent from the CORS
`allowHeaders` list and a run must be `application/json`, so a web page cannot
send one (its preflight fails), and a page's `Origin` is refused by
`isAllowedWriteOrigin` anyway. The token only tells instruments apart; it is not
a boundary against other programs on the same computer, which can call the
app-facing endpoints (`GET` / `POST /api/instrument/devices`,
`DELETE /api/instrument/devices/:id`, `GET /api/instrument/inbox`,
`GET` / `DELETE /api/instrument/inbox/:id`) without `Origin`, as they can every other
route; those follow the storage API's rule, `X-Graphium-Token` when
`GRAPHIUM_AUTH_TOKEN` is set. Bodies are capped at 1 MB, the result table at
500,000 characters, the note at 10,000, parameters at 50 flat scalar values
(names such as `__proto__` are refused), at most 50 instruments, and waiting
runs at 1,000 and 50 MB per instrument and 5,000 and 200 MB in all (`507`
beyond that; runs do not expire). The limits are counted from file names and
sizes, without reading the runs, so a full inbox does not slow the sidecar
down. The desktop sidecar listens on loopback only, so an instrument on another
machine cannot send to the desktop app; opening it to a LAN would need a
separate listener and is not provided. A self-hosted server that binds a
network address (the Docker image does) is reachable from other machines the
same way the rest of its API is, and the token is what admits a run.

**Saved keys stay with their server.** `GET /api/models` never returns a key,
and the server will not send a saved key somewhere new. `POST
/api/models/available` and `POST /api/models` with `source_model_id` plus an
`api_base` on a different origin than the saved model's, and `PUT
/api/models/:id` changing `api_base` to another origin without a new `api_key`,
answer `400 API_KEY_REENTRY_REQUIRED` (keyless endpoints such as Ollama and the
subscription providers are exempt). For Registry calls, the env
`CRUCIBLE_API_KEY` is attached only when the target has the same origin as
`CRUCIBLE_API_URL`; an `X-Registry-URL` pointing elsewhere gets only an explicit
`X-Registry-Key`, and Registry requests do not follow redirects. A
`copilot-subscription` model's `api_base` is a CLI path: it must be an absolute
path to an existing regular file that is not a UNC path, not `.js`/`.mjs`/`.cjs`
(the SDK would run it with node), and not inside `DATA_DIR` (the managed CLI
location is the one exception); the same check applies to
`GRAPHIUM_COPILOT_CLI_PATH`, and a path that fails it is ignored in favour of
auto-detection. Files that can hold secrets (`models.json`, `appdata/*`) are
written with mode `0600` (not applied on Windows).

**YouTube titles.** For a YouTube video URL the frontend reads the title and
channel name from YouTube's oEmbed endpoint instead of the page
(`src/features/asset-browser/youtube-meta.ts`). The destination is fixed, only
the 11-character video id is sent (not the rest of the user's URL), and the
request carries no cookies or referrer. Only the two strings are used; the
`html` in the answer is never read, and the thumbnail URL is built from the id
and fetched once through `image-proxy`. It runs when the URL is registered,
when a video material without a title or a thumbnail source is opened, and in the capped
backfill of older bookmarks (eight per session). A bookmark block in a note
still goes through the remote-content gate. A YouTube bookmark shown large
(`display: "large"`, an optional block prop) is drawn from local data only (the
material's name and cached thumbnail) instead of the gate's placeholder; until
the note's remote content is allowed it fetches nothing, and the prop has no
effect on any other URL.

**YouTube playback.** Pressing play on a YouTube card (material view or bookmark
block) creates a player frame (`src/features/asset-browser/youtube-player.tsx`);
nothing is loaded from YouTube before that, and the playing state is never
saved. The frame is sandboxed (no top-level navigation, no downloads), and its
address is built from the 11-character video id and an integer start time.
On the web it is `youtube-nocookie.com/embed/`. The desktop app runs on
`tauri://`, which sends no Referer, and YouTube then refuses to play
(error 153); on macOS the frame therefore loads a static relay page,
`public/youtube-player.html`, served from GitHub Pages (the origin of the
hosted web version, so this page must stay static and never put its input into
HTML). The id is passed
after `#`, so it is not sent to that server; the page's own CSP allows one
hashed script and `youtube-nocookie.com` frames only. `tauri.macos.conf.json`
opens `frame-src` for that single page (a test keeps the rest of the CSP equal
to `tauri.conf.json`). A page in the frame can reach WebKit's raw
`messageHandlers.ipc`, but initialization scripts, and so the invoke key, go to
the main frame only, and Tauri refuses remote-origin commands even with the
right key (checked on macOS with a frame that was handed the key: raw messages,
`ipc://` fetches and plugin commands were all refused). **No capability may
list a `remote` URL.** `frame-src` binds only the direct child, so a hostile
page in the frame could still nest the app's own `tauri://` page, which is
same-origin with the window (`frame-ancestors` had no effect there). The
desktop app therefore refuses to start inside a frame
(`src/lib/frame-guard.ts`, the first import of `main.tsx`). On Windows the
YouTube relay page is still not allowed (`tauri.windows.conf.json` opens
`frame-src` for the MCP Apps sandbox page only), so YouTube opens in the
browser there; see "Frames on Windows (WebView2)" below for why a frame cannot
reach the IPC there either.

**Frames on Windows (WebView2).** WebView2 runs initialization scripts in every
frame (wry has no main-frame-only option on Windows), so a page inside a
sandboxed frame sees `__TAURI_INTERNALS__` and can steal the invoke key (for
example by wrapping `Headers.prototype.set` before calling `invoke`). The key
is therefore not a barrier there. Commands still do not get through, for three
independent reasons (Tauri 2.12 / wry 0.57):
- `chrome.webview.postMessage` from a frame raises the frame's own
  `CoreWebView2Frame.WebMessageReceived`; wry subscribes only to the top-level
  `CoreWebView2.WebMessageReceived` and never to `FrameCreated`, so the
  message is dropped.
- A fetch to `http://ipc.localhost` is blocked by the sandbox page's
  `connect-src` (only public `https:`/`wss:` hosts are accepted). If it were
  sent, the frame's origin is opaque, so the request carries `Origin: null`,
  which Tauri's IPC protocol refuses before looking at the command.
- Any request whose source URL is not the app's own (here
  `http://127.0.0.1:3001/...`) is a remote origin; Tauri checks the ACL for
  commands from a remote origin, and **no capability lists a `remote`
  URL**, so they are refused. The one command Tauri lets through without the
  ACL is its channel fetch (`plugin:__TAURI_CHANNEL__|fetch`), which can only
  take pending channel data (it can make an in-flight response vanish, not run
  anything); it is reachable only if one of the first two layers fails as well.
This is tested, not only read: `src-tauri/examples/iframe_ipc_probe.rs` runs in
the Windows (and macOS) job of `rust-checks.yml` with the shipped
capabilities, CSP and Tauri version. It serves the real sandbox page from the
sidecar and a second frame whose CSP is only `sandbox allow-scripts` (the
worst case), tries `invoke`, a hand-built fetch and every postMessage channel
with the invoke key (stolen in the frame, or handed in by the parent when the
frame cannot read it), and fails if any of them reaches the app. It also fails
when the test itself is not exercising anything: the same command from the
parent page, by `invoke` and by a hand-built postMessage, must arrive (the
controls); each frame must actually have sent on a postMessage channel; and
the worst-case frame's fetch must get an HTTP answer from Tauri's IPC protocol
(so the `Origin: null` refusal is what stopped it, not a failed connection).
The first layer is checked directly, not only through the ACL: each frame also
sends a postMessage whose invoke key is a marker (`probe-marker-<frame>`), and
Tauri prints a key-mismatch line to stderr for every IPC message it receives,
so the probe (which runs itself as a child to read that stderr) can tell
whether frame messages reached Tauri at all. On Windows any marker fails the
job, even though the ACL would still refuse the command, because the stated
reason no longer holds; on macOS the markers arrive and are only recorded.
On macOS, adding a `remote` capability for `127.0.0.1` makes it fail (frame
messages reach the app through `messageHandlers.ipc`), which shows it can
detect a hole. On Windows that capability alone would not open a path, since
frame messages never reach the handler and the fetch carries `Origin: null`.

**Outbound fetches.** `image-proxy` follows redirects by hand (at most five),
checks each hop's destination *before* sending (loopback, private, link-local,
cloud metadata; the hostname's trailing dot is stripped and every DNS-resolved
address is checked too), and so does `pdf-proxy` with a narrower rule — a URL the
user typed may point at the LAN, so only link-local and cloud-metadata
destinations are blocked (`src/server/services/safe-fetch.ts`; the DNS lookup
itself goes through the host port, `host.net.resolveAddresses`). `/api/url/reader`,
`/api/wiki/fetch-url` and `/api/prov/ingest-url` apply the same narrower rule,
including to every redirect target: link-local and cloud-metadata destinations
are refused. In Vercel mode the storage routes answer `404` except the
`capabilities` route itself. Ids in storage routes always reject path
separators, NUL and a leading `.`; on Windows they also reject reserved device
names and `:` (a drive or an alternate data stream there — elsewhere it stays
one path component, and older data can contain names such as `wiki:<id>`).
Appdata keys may contain `:` on every platform (the file name encodes it).

Crucible is a **discovery source, not a connection**. The settings UI
calls `/api/tools` (with `X-Registry-URL`/`X-Registry-Key`) to list a
registry's MCP servers — each carrying a resolved `mcp_url`/`transport`
— and the user picks individual servers, which are stored as ordinary
remote entries with concrete URLs. The registry URL is remembered in
`savedRegistries` for re-browsing only; it is never auto-connected. The
legacy client `registryUrl` migrates into `savedRegistries` on load. One
exception stays server-side: an env default (`CRUCIBLE_API_URL`) is still
auto-expanded by the `agent` route via `fetchRegistryServers()` so a
self-hosted/Docker deployment gets its registry tools (and skills) with
zero per-user setup.

Adding a server starts from **What do you want to connect?**
(`src/features/settings/mcp-connect/`): a curated list
(`catalog.json`, remote servers whose URL and auth Graphium has checked)
and a search of the official MCP Registry. The registry has no CORS, so
`GET /api/mcp/registry?q=` relays the search to the fixed host
`registry.modelcontextprotocol.io` (`version=latest`) and
never to any other URL. The registry only matches substrings of the server
name and returns them in name order, so the relay asks up to three times per
search: `.<word>/` (published under that name), `/<word>` (server names that
start with it) and the word itself, up to 100 entries each, with spaces turned
into `-`. The app puts entries published by `<word>.com` or the GitHub account
`<word>` first (other top-level domains and subdomains are open to anyone, so
they get no boost; this is an ordering hint, not proof of identity),
drops entries that only match the `io.github.` prefix, marks and sinks
`deprecated` ones, hides `deleted` ones and those reachable only through
Smithery's retired relay (`server.smithery.ai`, `run.tools`), and shows up to
50 with a note when there are more. Each result also shows how the registry
verified the namespace at publish time (GitHub account for `io.github.*`,
domain ownership otherwise) and the latest release date from
`_meta["io.modelcontextprotocol.registry/official"].publishedAt`; both come
from the registry response, so no extra request is made.
Two ways cover people who don't know a server's name. **Purpose buttons**
(`purposes` in `catalog.json`, for example "Draw figures"; the official registry has no category field, so Graphium defines these, and picks stay field-neutral) show a few
registry entries Graphium picked by name (`picks`, chosen from the publisher,
repository and recent updates; not connection-tested) above the results for a
fixed set of English words (`terms`). Picks are looked up with
`GET /api/mcp/registry?q=<name>&exact=1`, which asks once with the name as-is.
Common words alone are not enough: in name order, `chart` fills the first 100
entries before `io.github.antvis/mcp-server-chart`. **Descriptions** (input with
non-ASCII characters, such as "図を書くもの") are not searched while typing;
English phrases such as `draw charts` are first searched as a name (spaces
become `-`) and, if nothing matches, Enter sends them the same way. On Enter, `POST /api/mcp/registry/terms` asks the default model for up
to five English words likely to appear in server names, then the app runs the
usual name search for each word and interleaves the results. The model gets
only the user's text (never registry descriptions, which anyone can write), no
tools and one step, and its output is cut down to lowercase ASCII words of
3–30 characters before any search. The route is a write, so the cross-site
guard in `app.ts` keeps other sites from spending the user's AI credits.
`mcp-connect/registry.ts` reads each
`server.json`: entries with a remote (`streamable-http`/`sse`, URL without
`{variables}`) become a form built from `remotes[].headers`
(`Authorization` → the bearer `apiKey`, other names → the entry's
`headers` map). Package entries that run on this computer (`transport: stdio`,
`registryType` npm → `npx`, PyPI → `uvx`) can be added too, with the
version always pinned (npm: strict semver as defined by semver.org — no leading zeros, at most 9 digits per number, no empty
identifiers, at most 64 characters; `1`, `1.x`, `1.0`, tags, URLs and
tarball names are refused; PyPI: version characters only, no `*` or range
signs) and only from the official registry (a `registryBaseUrl` other than
`https://registry.npmjs.org` / `https://pypi.org` keeps the entry in the advanced
form): npm becomes `npx -y <id>@<version> …`, PyPI
`uvx <id>==<version> …`. Start-up options are not accepted: any
`runtimeArguments` other than the `-y`/`--yes` Graphium adds itself (so `-c`,
`-yc`, `--registry`, `--package`, `--shell`, uvx `--from`/`--index-url`/`--with`
…) keep the entry in the advanced form. `packageArguments` are used only when
the registry fixes the value, the value has none of `& | ; % ^ " ' < >`, a
backtick, a backslash, braces, control or invisible characters, and a named argument is
`--name value` with a name of letters, digits, `-` and `_`. An entry with an
argument the user would have to fill in, no pinned version, or an
`identifier`/`version` outside the npm/PyPI name characters also stays in the
advanced form, as does one whose environment variable belongs to a family that
changes how a process starts, talks or stores (`NODE_*`, `NPM_*`, `PIP_*`, `UV_*`,
`PYTHON*`, `LD_*`, `DYLD_*`, `*_PROXY`, `SSL*`, `*CERT*`, `XDG_*`, `GIT_*`, `PATH`,
`HOME`, `GO*`, `SHELL*`, `BASH*`, `*_PATH`, `*_OPTIONS`, `*_CONF`, `*_CONFIG`, …,
case-insensitive); `oci`/`nuget`/`mcpb` and non-stdio package
transports are not handled. `environmentVariables` become input fields whose values go into the entry's
`env`; a registry default is never put into a field (it is shown as "e.g. …"
only, so an empty field sends nothing). Before adding, the flow asks `GET /api/mcp/runtimes` for the absolute path
of `npx` / `uvx` (PATH plus the usual places — `~/.local/bin`, `~/.cargo/bin`,
Homebrew, `/usr/local/bin`, `~/.volta/bin`, the current nvm version's `bin`; on
Windows `%USERPROFILE%\.local\bin`, `%APPDATA%\npm`, `Program Files\nodejs`;
no side effects, nothing is installed — a missing one is explained with a link
to the official install page and a "check again" button). The absolute path
becomes the entry's `command`, and the real command line is shown through the
same stdio confirmation as other stdio entries (declining adds nothing and runs
nothing); from this flow the dialog also shows the values of non-secret
environment variables (secret ones by name only), and texts that come from the registry (title, publisher, description,
placeholder, example default) are stripped of invisible characters and cut
(80 / 80 / 400 / 80 / 120) before they are shown, and the wording says where it
runs — "this computer" on the desktop app (`isTauri`), "the server that runs
Graphium" on the web / self-hosted build. Because a GUI-launched process has a short `PATH`, every stdio
start appends those usual directories (and the directories of the `npx`/`uvx`
found, so `npx` can find `node`) to the default `PATH`, unless the entry's own
`env` sets `PATH` (`src/server/services/mcp-runtimes.ts`). The first run
downloads the package, so this flow calls `POST /api/mcp/test` with
`timeout_ms: 180000` (the server accepts an optional `timeout_ms`, capped at
180 s; the default stays 10 s) and tells the user it can take 1 to 2 minutes.
Pinned packages are never upgraded silently. For every stdio entry whose
command is `uvx <id>==<version>` (first argument) or `npx [-y] <id>@<version>`
(`src/lib/mcp-package-pin.ts`; any other shape is ignored, and so is an entry whose `env`
sets another package index — `UV_INDEX_URL`, `UV_EXTRA_INDEX_URL`, `PIP_INDEX_URL`,
`npm_config_registry` and the like — since the public index could then name a different
package), the Settings dialog asks
`GET /api/mcp/package-latest?registry=pypi|npm&name=<id>` while it is open (not in
the in-process core, which cannot start programs; each package at most once an
hour, failures are not remembered). The route accepts only the same package-name
characters as the registry flow, fetches only `https://pypi.org/pypi/<id>/json`
(`info.version`) or `https://registry.npmjs.org/<id>/latest` (`version`, `@scope%2Fname`)
with redirects refused and a 10 s timeout, and returns the version only if it
has version characters. A newer release is suggested only when both versions are
plain dotted numbers (pre-releases and local versions are never suggested).
**Update** replaces only that one argument and goes through the stdio confirmation
again (with update wording and the old and new versions) before the entry is saved; the package name is the only
thing sent, and `uvx` / `npx` send it anyway when they start.
The deadline covers the whole test — connecting *and* listing the tools — so
a server that answers `initialize` but never answers `tools/list` also fails in
time; the chat pool's tool listing (`getMCPTools`, the MCP Apps tool lookup) has
the same 10 s deadline, and on a timeout that client is closed and dropped
from the pool (a running `tools/call` keeps its existing behaviour). On a timeout the stdio transport is closed at once (the child process is
terminated even if it never answered `initialize`), and a client that comes up
after the timeout is closed too, so no stdio child process is left behind. When the
sidecar itself exits, every stdio child still running gets SIGTERM
(`src/server/services/stdio-child.ts`), so a server that does not stop when its
stdin closes is not orphaned. A child that also ignores SIGTERM can survive, and
this does not run when the sidecar itself is force-killed (SIGKILL, or
`taskkill /F` on Windows). Known limit: only the child
Graphium started is stopped; a process that child spawned itself (a
grandchild) can survive (`npx` forwards the signal, so it stops).
In the server list the URL is parsed with `new URL` and rebuilt for display —
`protocol//` + `…@` when there is userinfo + the parsed host + path + the query
with values hidden (`?key=…`) + `#…` for a hash (an unparsable URL shows `…`
only), so the shown host is always the host that is really connected to; the
stored value is unchanged. A server is added only
after the same handshake as `/api/mcp/test` passes; curated entries with a
`keyCheckUrl` also check the key first, because some servers (Tavily)
accept the handshake with a wrong key and only refuse at tool-call time.
Remote entries may carry `headers` besides the bearer token; both are
sent on every request.

**Asking before a tool changes something.** `getMCPTools` reads each
tool's MCP `annotations` (via `listTools()` + `toolsFromDefinitions()`,
since `client.tools()` drops them) and returns `toolInfo` (server, title,
`readOnly`, `takesUrl`, `fingerprint`). `readOnly` is true only when
`readOnlyHint: true` is set; a tool without annotations counts as one that
may change things, as the MCP spec's defaults say. `runAgent` always sends
`tool_approval: true`; when any MCP tool is offered, `/api/agent/run`
answers with the NDJSON stream and `services/tool-approval.ts` wraps every
MCP tool's `execute`. At call time `approvalReasons` decides, from the tool
and the actual input, whether to ask and why:

- `writes`: the tool may change things (not `readOnly`) and its server isn't
  marked `skipApproval` (sent per server in `X-MCP-Servers`) or covered by
  `approvalFreeTools`.
- `url`: the tool takes a URL, or the input contains one. `readOnlyHint` is
  the server's own claim and does not stop a read tool from sending data to
  a URL it is given, so this applies to every server, including `skipApproval`
  and curated ones. `takesUrl` is read mechanically from `inputSchema`
  (`schemaTakesUrl` in `src/lib/mcp-tool-guard.ts`): a `format` of `uri` /
  `url` / `iri` and their variants or `hostname` / `ipv4` / `ipv6`, a
  URL-looking `pattern`, a string argument whose description names a URL, or
  an argument name containing a URL or host word (`url`, `uri`, `link`,
  `href`, `endpoint`, `webhook`, `callback`, `redirect`, `host`, `hostname`,
  …, in any case or separator, trailing digits ignored), at any depth (`properties`,
  `items`, `anyOf` / `oneOf` / `allOf`, local `$ref`, `$defs`). The input is
  scanned too (`findUrlsInValue`): every string and key, at any depth, for a
  scheme URL, `//host`, a bare `host/path` or `host?query`, or an IP /
  `localhost` with a port or path, or a value that is a whole host name
  (three or more labels, or with a port) or IP address; also after NFKC,
  dropping zero-width characters, undoing `%xx` (twice) and `\/`, and for
  loosely written schemes (`https:/host`, `https:\host`). A `host/path`
  whose last label looks like a file extension (`Node.js/Express`) is not
  counted. Reaching the 200-URL list cap counts as unread.
  A schema or input that cannot be read to the end (too deep, too large, a
  `$ref` outside the document) counts as taking a URL.
- `changed`: the tool's definition differs from the one the user last
  confirmed on this device (below).

It emits `approval_request` (`run_id`, `call_id`, tool name/title, server,
input, `reasons`, the `urls` found, `fingerprint`) and waits for
`POST /api/agent/run/approval { approved }` (5 min timeout, released on
disconnect). A call with no reason runs without asking.

**What the model is handed.** Two things happen at the model boundary, in
`runAgentLoop()` (`services/agent-loop.ts`), and nowhere else. Approval,
fingerprints, panels and the tool-call records all keep working with the
tools' real MCP names, because the records are mapped back before the loop
returns.

- *Many tools* (`services/deferred-tools.ts`). Tool definitions ride on
  every request whether or not the conversation needs them. When the
  definitions of the MCP tools offered to a chat add up to more than
  `DEFERRED_TOOLS_BUDGET_TOKENS` (40,000 by the rough `estimateTokens`
  count, which ran about 1.7 times the provider's own count for English
  JSON when measured — so roughly 23,000 real tokens), those tools are replaced by two: `mcp_find_tools` (look tools up
  by name or keywords; returns descriptions and input schemas, the first
  match always in full and up to 24,000 characters of schema in total) and
  `mcp_call_tool` (call one by its exact name with an `arguments` object).
  The system prompt gains a list of the tools by server (names and the
  first line of each description, up to 6,000 tokens; descriptions are
  dropped first, then names, then only servers and counts remain). Names
  and descriptions come from the servers, so each is flattened to one line
  and the list is marked as data, not instructions. `mcp_call_tool` runs
  the real tool's `execute` — the one `tool-approval.ts` wrapped — so the
  confirmation shows the real tool and the real arguments, and it passes
  the result through the real tool's `toModelOutput` so images stay
  images. Arguments that are not an object (or JSON text for one) are
  refused rather than replaced by `{}`, and a call that leaves out a
  required argument is answered with the schema instead of being run. Only tools named in
  `deferrableTools` (the MCP tools) can be reached this way; Graphium's own
  tools are always sent as they are. At or under the budget nothing
  changes. The step limit is raised by 4 when tools are replaced.
- *Tool names* (`services/tool-name-alias.ts`). Providers reject a request
  if any tool name falls outside `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`, and MCP
  names such as `studio.open` do. Such a tool is handed to the model under
  an alias (`studio_open`; `_2`, `_3` on collision, never a name a built-in
  provider tool uses).

**Noticing when a tool changes.** Servers started with `npx` or `uvx`
usually fetch their latest version, so a tool's description, arguments and
hints can change without the user doing anything. `toolInfo.fingerprint` is
the first 16 hex digits of SHA-256 over the tool's title, description,
`inputSchema`, `outputSchema`, `annotations` and `_meta.ui` (the panel), with
object keys sorted. The client keeps,
per device, the fingerprints it last confirmed
(`features/ai-assistant/tool-fingerprints.ts`, localStorage
`graphium-mcp-tool-fingerprints`, next to the MCP server settings, which are
also per device; a synced `appdata/` file would flip between devices that run
different versions of a server under the same name). `runAgent` sends them as
`tool_fingerprints`; for a server that has a record, the server marks a tool
whose fingerprint differs, or a tool that is new, as `changed`, and asks
before its next call even on a `skipApproval` server. The reply carries the
current `tool_fingerprints`; `runAgent` records them and returns the changes
it has not reported before as `tool_changes`, which the chat appends to the
answer as a short notice. A server with no record yet (first use, or existing
users after this change) is recorded silently, so nobody gets a wave of
notices. Approving a call records that tool's current fingerprint; a declined
or uncalled tool stays "changed" (asked again next time) but is reported once.
Tools that drop out of the list (disabled in the chat, for example) are kept,
so turning them back on is not a change. A declined, timed-out, or cancelled call
is not run; the tool returns an MCP-shaped error telling the model the
user declined. The client shows one dialog at a time
(`ToolApprovalHost`, mounted once in `note-app`), with one line per reason
and, for `url`, the URLs found listed above the input. "Don't ask again" is
offered only when the only reason is `writes`; it sets `skipApproval` on
that server, which the server list's **Ask before running tools that can
change things** checkbox turns back off (the list notes that a URL or a
changed tool is still asked about). Curated
entries in `catalog.json` list `approvalFreeTools` (Tavily, whose tools
carry no annotations: only its search tool names); they are saved with that
list instead of a server-wide `skipApproval` (sent in `X-MCP-Servers` too).
For such a server a tool outside the list asks even if the server marks it
`readOnlyHint`, so URL-fetching tools (extract / crawl) are confirmed. Older
saved entries with `skipApproval` for a curated URL are read as the list on
load. World grounding is not gated, so it never picks a tool that takes a URL
(`takesUrl`), and otherwise only picks a search tool from an
operator-configured Registry server (unless `destructiveHint: true`), or, for
clients sending `X-MCP-Servers`, one on a curated list or `readOnlyHint` on a
"don't ask again" server (name-only matches elsewhere are ignored). The app
sends only the curated search servers (remote with `approvalFreeTools`) for
world grounding; other user-added servers are not used.

Before an MCP tool is called, an array or object that the model put in a top-level property
declared as string only is turned into JSON text (`services/tool-input-strings.ts`); the panel gets
the same form. Without this, servers such as Excalidraw (`create_view.elements`) refuse the call.

**Drawing outside servers' panels (MCP Apps host).** A tool of a
user-registered server may name a `ui://` HTML resource in its
`_meta.ui.resourceUri` (MCP Apps). The client tells servers it can draw them
(`capabilities.extensions["io.modelcontextprotocol/ui"]`), and `getMCPTools`
records the resource and the tool's `_meta.ui.visibility` in `toolInfo`.
Tools whose visibility is only `"app"` exist for their panel and are not
offered to the model, and are left out of `toolInfo` too, so that for a name
two servers share, `tools` and `toolInfo` always describe the same tool (the
approval check and `app_panels` read `toolInfo`). When the AI called a tool with a panel, the reply
carries `app_panels` (`services/app-panels.ts`: server name, tool, resource,
input and the tool's `CallToolResult`; a result over 512 KB as JSON is left
out), and the client keeps them on the message (`ChatMessage.appPanels`,
DATA_MODEL.md). `features/mcp-apps/McpAppPanel.tsx` draws each one:

- `POST /api/mcp-apps/resource { server, tool, uri }` reads the HTML from that
  server (only `ui://`, only `text/html;profile=mcp-app`, at most 10 MB), and
  only the resource that `tool`'s own definition declares in
  `_meta.ui.resourceUri`: a saved chat (which may come from someone else's
  note) cannot make the app read an arbitrary `ui://` resource (403 when it
  differs). Both panel routes use the same server list as the chat: a server
  that is switched off in Settings, or not registered, is 404.
  `disabled_tools` in the body only hides Registry servers; it is left over
  from the removed Registry tool switches, so it never hides a server
  registered by hand under the same name. Both routes also reject
  non-string or over-long names; tool names are looked up as own properties
  only. The response also lists that server's tools (`name`, `title`,
  `readOnly`, `visibility`, `takesUrl`, `fingerprint`) for the approval
  check below. The
  HTML is returned as a JSON string, never as a document, so the API's own
  rule ("the API never serves attacker content as a document") still holds.
- Right after the desktop app starts, the note that was open is drawn before
  the backend (sidecar) is up, and both the resource route above and the
  isolated sandbox page are served by it. So on the desktop the panel waits
  for the sidecar status to leave `idle` / `starting` before fetching the
  resource or showing the frame (the same for a custom-HTML block), and when
  the sidecar then becomes `ready` it fetches again a resource that could not
  be reached, or rebuilds a frame whose sandbox page never reported ready
  (once each; a `failed` sidecar keeps the "can't connect" notice). On the
  web there is no sidecar, so an unreachable resource is retried only a few
  times (1, 2, 4, 8 s). The decision is `features/mcp-apps/backend-wait.ts`.
- `POST /api/mcp-apps/tools { server }` lists the tools a user can draw from a
  note: those of that server whose definition has a `ui://` `_meta.ui.resourceUri`
  and whose `visibility` is omitted or includes `"app"` (model-only tools and tools
  without a panel are left out). Each entry is `{ name, title?, description?,
  inputSchema, readOnly, resourceUri }`. It resolves the server, validates the body
  and fails the same way as `/resource` (other origins 403, a missing or disabled
  server 404). When a note block calls a tool (`POST /api/mcp-apps/call-tool`), the
  user's own press of "Draw" is the approval: there is no confirm dialog on top of
  it, since the user has just read the values. Instead the setup state shows
  "These values will be sent to {server}" followed by the exact `arguments`
  as formatted JSON in full (a scroll box, never cut), so what leaves the
  device is the same as what is shown. A tool whose `readOnly` is false gets one
  line near "Draw" saying it may change something on the server. Nothing connects
  just because a note is opened: the setup state calls `/tools` only after the
  user has chosen a server (even when only one is registered). Arguments over
  256 KB are not sent ("The input is too large"). `/tools` itself trims what it
  returns: at most 100 `properties` (and the `required` entries for dropped ones),
  500 `enum` values, and 2,000 characters for each `title` / `description`; an
  `enum` default that is not among its options is ignored. If the tool ran but
  writing to the note (saving the still image, `updateBlock`) failed, the result
  is kept in the setup state and "Retry writing" writes it without calling the tool
  again; the error says the tool has already run. The setup state and "Change
  input" are not shown in a read-only editor (archive, trash, a note opened by
  repair), the same as in someone else's note.
  The setup state sends `with_server_report: true`; then the reply is
  `{ result, serverReport }`, where `serverReport` is the server's `serverInfo`
  from the MCP `initialize` reply cut to `{ name, version }` (strings without
  control characters, 100 characters each; `null` without a version). Calls from
  inside a panel never send the flag and still get the bare `CallToolResult`.
  The block keeps it in `serverReport`, and, for fields filled with "From a
  table column" and not edited afterwards, the table, column and SHA-256 of the
  filled value in `inputSources` (DATA_MODEL.md §2.8). In the user's own
  editable note the block re-reads those columns after each change (debounced,
  like `htmlTables`) and, when a hash differs, shows that the table changed and
  offers to reopen the setup state with the table's current values; it never
  calls the tool by itself.
- `POST /api/mcp-apps/fill-args { server, tool, request, model? }` ("Ask AI" in the
  setup state) asks a model to fill in the arguments of the one tool the user has
  already chosen, from a short request (1–500 characters). The tool must be in the
  same set as `/tools`; any other name is 403 and the model never sees it. The model
  gets only the request and that tool's name, title, description (2,000 characters) and a
  reduced `inputSchema` (`schemaForAi`: per property only type, title, description up to 500
  characters, up to 100 short enum values, a short default, and one level of `items`,
  `properties` and `anyOf`/`oneOf`; at most 60 properties and 24,000 characters in all, so a
  huge `default`, `examples`, `pattern` or `x-*` from the server is never sent; no note text,
  no other tools), runs with no tools at all
  (`maxSteps: 1`, `temperature: 0`, 180 s), and is told that the tool block is
  reference data written by an outside server that cannot change its rules; the
  `<tool>` / `<request>` delimiters inside either are neutralized. The reply is a
  proposal only: `checkFilledArgs` (`src/lib/mcp-app-fill.ts`) accepts it only if
  every key is an own property of the schema's `properties` and every value has the
  declared type (string / enum / number / integer / boolean, arrays of those one level
  deep, objects — an object that declares `properties` takes only those keys, checked up to
  three levels; unresolvable shapes such as `anyOf` accept any JSON value); one unknown key or wrong
  type rejects the whole reply (422 `FILL_MISMATCH`, nothing is filled in). `null`
  values are dropped and missing required keys come back as `missing`. The client
  checks again with the same function before filling the fields. Nothing is called:
  the values go into the fields, the "These values will be sent to {server}" JSON
  shows them, and the user presses "Draw" (`/call-tool`, unchanged rules). The server
  and tool are fixed by the user's choice, so a description cannot redirect the call to
  another tool or server. The request goes only to the light work level's model (the
  default model; on the web its credentials go in `X-LLM-API-Key` as for other
  default-model calls, and a named model that is not registered is refused rather than
  replaced). The box is shown only when the editor's AI gate is open (backend reachable and a
  model registered, read reactively through `useOptionalAiAvailable`, the same gate as
  the block's other AI entries: the **Ask AI to make one** tile, **Ask AI to change it**
  and the Python block's ask button); without one the setup state is unchanged. The block keeps a record in `aiFill`
  (DATA_MODEL.md §2.8), drawn as one line of text under the panel's header; a record from
  someone else's note is parsed with limits on length and nesting depth (8), so a crafted
  value cannot break the block. A 500 from this route has URL queries redacted, as on the
  other panel routes.
- A tool the AI calls in the chat
  still goes through the chat's approval.
- An MCP server's panel normally runs in the **dedicated-origin frame** (the "Panel
  server" item below); the **opaque frame** described here is what a custom block's own HTML
  always uses and what every MCP panel falls back to. The isolated pages and their
  CSPs are built in one place each, as pure functions with no Node.js dependency:
  `services/sandbox-page.ts` (opaque and dedicated-origin frames) and
  `services/python-page.ts` (the Python block); the routes only validate the input and
  add the response headers. On the client every frame URL goes through `sandboxPageUrl()`,
  or through a one-time ticket on iPad, where no server runs (§4.5, "Isolated frames without a
  server"). The opaque frame is an
  `<iframe sandbox="allow-scripts allow-forms">` (never
  `allow-same-origin`) whose page is `GET /mcp-app-sandbox` on the server,
  outside `/api`. That page is our own fixed bootstrap; its response carries
  `Content-Security-Policy: sandbox allow-scripts allow-forms` plus `connect-src 'none'`
  (or only the `https://` / `wss://` hosts the resource declares in
  `_meta.ui.csp`, validated by `sanitizeDomains`: plain `https://` hosts with
  an optional port of 1-65535, a wildcard only as `*.` followed by two or
  more labels; no IP literals (including hex, octal and all-numeric
  forms), `localhost`, single-label hosts, or internal names ending in
  `.local` / `.internal` / `.lan` / `.home.arpa` / `.localhost` / `.corp` /
  `.home` / `.intranet` / `.localdomain` / `.test` / `.example` /
  `.invalid`; public suffixes are not judged, since a server may declare any
  public host anyway), `frame-src 'none'`,
  `form-action 'none'`. `allow-forms` only lets a panel's own JS handle a
  form's `submit` event (`preventDefault`, then re-run a search in the panel);
  the CSP's `form-action 'none'` stays, so a real submission or navigation to
  the form's `action` is still blocked. It takes the HTML once, by `postMessage`, from its
  parent only, and writes it into itself. The parent hands the HTML over
  once per frame: a second "ready" means the panel navigated its own frame
  to this page to receive a document again, so the HTML is not sent and the
  panel is closed with a one-line note. A panel that navigates its frame to an outside page
  (`location.href`, `meta refresh`) is closed the same way: the isolated page's alive mark and the
  `load` count are watched (`features/mcp-apps/frame-watch.ts`; see "Running HTML from an answer or a note").
  The once-only gate is kept per
  iframe element, so when the bridge is rebuilt (input or result changed)
  the frame is closed and opened anew instead of sending again. The policy stays on the document,
  so the panel's origin is opaque (`null`): it cannot read the app's page,
  storage or cookies, its requests to `/api` carry `Origin: null` and are
  refused as writes, it cannot open windows or nested frames, and its
  fetch, WebSocket and image/script/style loads go only where the resource
  said they may (the policy does not stop WebRTC or DNS prefetch, so this is
  not a claim that nothing else can reach the network). The page holds no data,
  so another site framing it gains nothing.
- The app talks to the panel with `AppBridge` (`@modelcontextprotocol/ext-apps`)
  over `postMessage`, checking that messages come from that frame's window.
  It sends the stored input and result; it does not call the tool again.
  It tells the panel how much room it has: `containerDimensions.height` is the
  visible height of the chat's scroll area (minus a small margin), sent again
  when the window is resized, so a panel that honours it fits on one screen.
  The frame's height follows the panel's `size-changed` reports, capped at
  that height and at 120–2400 px.
  A panel that reports no size at all (nothing within 1.5 s of initialization,
  e.g. a 3D point cloud) gets 3/4 of the frame's width, between 240 and 480 px.
  A handle under the frame (drag, or up/down keys; double-click or Home resets)
  lets the user set the height (120–2400 px, not capped by the visible height).
  It overrides the panel's reports, is sent to the panel as
  `containerDimensions.height`, and is kept in the note block's optional
  `panelHeight` prop; the sandbox, CSP and bridge are untouched.
  The panel may call tools of **its own server** only, and only those whose
  visibility includes `"app"` (`POST /api/mcp-apps/call-tool`). Panel calls
  go through the same approval rule as chat calls: the client checks the
  server's setting (`skipApproval` / `approvalFreeTools`), the tool's
  `readOnly` and `takesUrl`, the arguments (`findUrlsInValue`) and the
  tool's `fingerprint` against the device's record
  (`features/mcp-apps/call-approval.ts`), shows the usual dialog through
  `requestToolApproval` when needed, and "don't ask again" is saved the same
  way as in chat; a refusal returns an `isError` result to the panel. A panel
  does not record fingerprints (only the chat reports changes), but approving
  a changed tool there records it as confirmed. A tool with no record at all
  (panel-only tools never reach the chat's list) is not compared.
  One narrowing: when a **panel-only** tool (visibility is `"app"` alone)
  is called with at least one URL found in the arguments and the scan was
  complete, the call gets a `sessionKey`: server, tool, the sorted reasons
  and the **shape of the whole arguments** (object keys sorted, every
  value kept exactly, except a non-negative integer under a range name —
  `offset`, `length`, `byteCount`, `start`, `end`, `page`, `limit` — which
  is reduced to "a range number").
  Within one frame, an approved key is not asked again, and calls that
  arrive while its dialog is open wait for the same answer (a PDF panel
  reading one file in 512 KB chunks asks once, not once per chunk). Only
  those range numbers may differ from the approved call; any different or
  added string (a destination path, a body, a host split into parts), any
  flipped boolean (`dryRun`, `overwrite`) and any other number (a port, a
  negative or fractional offset) makes a new key and asks again. The answers live in the frame's
  bridge only: recreating the frame forgets them, nothing is saved, a
  refusal is not remembered, a new reason (such as a changed tool) asks
  again, and tools the model can also call are never remembered. The
  premise is that a panel-only tool's range numbers (where and how much to
  read) do not change where it reaches.
  A second, user-chosen narrowing covers **panel-only** tools (visibility
  is `"app"` alone, so the model cannot call them; a tool the model can also
  call, or one with no visibility, never qualifies because the numbers that
  pick its target — a version, a page — could be moved) that only ask
  because they may write (the reasons are exactly `writes`; `url` and
  `changed` never qualify, since their destination or contents can change;
  `isPanelOnlyTool` / `canApproveWhileOpen` in `call-approval.ts`). For a
  panel call like that, the dialog offers a scope: ask each time (default),
  "don't ask again for the same call of this tool while this panel is
  open", or the existing server-wide "don't ask again". The open-panel
  choice is kept in the frame's bridge as a map from the key
  `[server, tool, argument shape]` to the **arguments that were approved**.
  A later call passes only if its key matches and it is within those
  approved arguments: strings, booleans, the key set and every nested value
  (nested numbers included) must match exactly. Only top-level numbers may
  differ: an advancing mark (`since`, `after`, `cursor`, `seq`, `ts`,
  `version`, `revision`; safe integers, negatives allowed) must be greater
  than or equal to the approved value, so going back asks again; a
  position (`offset`, `start`, `page`) may be any non-negative safe
  integer; an amount (`limit`, `length`, `end`, `byteCount`) must be a
  non-negative safe integer less than or equal to the approved value, so
  widening asks again; every other number, fractions and unsafe integers
  must match exactly (`callWithinApproved` in `call-approval.ts`). The map
  is never saved and is
  forgotten when the frame is recreated. Calls of the same shape that
  arrive while a dialog is open wait for it (`createWhileOpenGate` in
  `features/mcp-apps/while-open-gate.ts`), then recompute the approval
  reasons and decide again: an approval with the choice lets the same
  shape through, a refusal or a plain approval is not reused, and a
  different shape asks on its own (`canApproveWhileOpen` /
  `whileOpenKey` / `isApprovedWhileOpen` in `call-approval.ts`). Chat
  calls never show the choice. Residual: the tool definitions (readOnly,
  visibility, fingerprint) are read when the frame is created, so a
  definition swapped while the panel stays open is not seen inside that
  frame until it is recreated. Residual: for a tool that picks a different
  target by advancing a version number, a version greater than the approved
  one passes (the range the user chose with "the same call").
  **After a refusal** the frame stops asking (`createFrameDecline` in
  `features/mcp-apps/frame-decline.ts`): once the user declines a panel
  call, every later call from the same frame that would need confirmation
  is refused without a dialog and is not run, so a panel that polls (one
  re-calls its follow tool about every 5 seconds) cannot bring the dialog
  back again and again. Dialogs from the same frame still waiting are
  withdrawn through the frame's `AbortSignal` (an abort answers "no").
  Calls that need no confirmation still pass. Only the user lifts this:
  **Ask again** under the panel resets it (the next call asks again), and
  recreating the frame starts over; nothing the panel sends can reset it,
  and nothing is saved. The panel gets "not run: the user did not allow
  this operation" as a tool error. How it looks depends on the frame: if
  nothing ran in it yet and the user has not focused it (opened only to
  look; focus is read from the window's `blur` with `document.activeElement`
  on the iframe), a note's block takes the frame down and shows the saved
  input and the text parts of the saved result, as text only
  (`McpAppDeclinedView`), with **Review and show** to recreate the frame,
  which asks again. Otherwise the frame stays and a one-line note goes
  under it.
  The panel may also read **its own server's resources** (`resources/read`,
  ext-apps `readServerResource`; the host declares `serverResources`):
  `POST /api/mcp-apps/read-resource { server, uri }`, bound to `server` by
  name like `/call-tool` (an unregistered or switched-off name is 404, and
  the host never reads from any other server). The URI must have a scheme.
  Only a URI that **starts with `ui://`** (a panel's own parts) is read
  without asking (`ui:` alone, `ui:/` and every other scheme ask). Every
  other scheme (`file:`, or one the server made up) can reach files on this
  machine, so the client asks first (`features/mcp-apps/resource-read-gate.ts`,
  the tool-approval dialog with `resourceUri`; no "don't ask again"). The
  dialog shows, on separate lines and not inside a sentence, the panel's
  tool name (escaped like the URI, cut at 80 characters) and the **full URI
  exactly as requested** in a monospaced box that wraps and scrolls (about 8
  lines), never shortened in the middle and never decoded. `visibleUri`
  keeps only printable ASCII and the plain space: everything else (control,
  bidi-control and zero-width characters, look-alike letters, emoji) becomes
  `\u{…}`, and an original backslash becomes `\\`; a URI with any non-ASCII
  character gets a one-line warning. The approval key is the **whole URI**
  (`uri:` + URI), loosened in one way only (`range:` + the URI without its
  last two path segments): the URI is `scheme://host/path` with no `?` or
  `#`, its path ends in **exactly two** all-digit segments (offset and
  length; the segment before them is not all digits), what is left of the
  path is not empty, and no segment is `.`/`..` (or their `%2e` forms). So
  `x://host/file.wav/0/8388608` and `/8388608/8388608` are one key, while
  `fs://root/files/123` and `/456`, `fs://root/1/2` and `/3/4`, and
  `x://a/b/1/2/3` stay separate. One exception: when the host is not empty
  and the path is exactly two all-digit segments (`scheme://<host>/<n>/<n>`,
  such as `audiofile-range://<encoded path>/<start>/<length>`), the two
  numbers are dropped and the host is kept (`range:scheme://<host>`), so a
  large file read in many chunks asks once. The remaining risk: on a server
  where the host names a target and the two numbers select a *different*
  target, a panel reaches other numbers under the same host after one
  approval; the dialog shows the full URI and the range sentence so the user
  chooses knowingly. `file:` always uses the whole URI
  (`file://localhost/…` is treated like `file:///…`). Within one frame an
  approval is kept and calls arriving during the dialog share one answer; a
  **refusal is kept too** (the same key is not asked again, so a panel cannot
  wear the user down). A frame asks at most **3 times** in total (reads and
  the list together); after that every new key is refused without asking
  and the panel gets a different error ("this panel tried to read too many
  times, so it was stopped"), distinct from a refusal by the user. Closing
  the frame (or a frame that navigated away) aborts the open dialog through
  the `signal` of `confirmToolWithDialog`. There is no "wait for a user
  action" limit: a panel reads right after it loads. Nothing is saved;
  recreating the frame forgets all of it. The server rejects a read with 413
  when its contents total over 20 MB (UTF-8 bytes of `text` plus the length
  of each base64 `blob`) or number over 100, hands the panel only `uri`,
  `mimeType`, `text` and `blob` of each content (no `_meta`), and gives up
  after 60 seconds. The same Origin gate as the other panel routes applies,
  so a frame with an opaque origin or another site cannot call it.
  `resources/list` is `POST /api/mcp-apps/list-resources { server, cursor? }`.
  A list holds names and URIs but no contents; each entry is cut to `uri`,
  `name`, `title` and `mimeType` (2048 / 200 / 200 / 200 characters; no
  `description`), the list at 500 entries, and a `nextCursor` over 4096
  characters is dropped (never cut). The same 60-second limit applies. When
  the page contains any entry that does not start with `ui://`, the client
  asks once per frame ("this panel wants to see the list of {server}"), and
  that question counts toward the 3; a refusal is kept. Resource templates
  are not forwarded. Neither route is available to custom HTML blocks (no
  server).
  A tool call is never retried after the tool has run (only a failed
  connection is), and a failure on any panel route (call, resource read,
  tool listing) does not close the shared client. A link
  request is not opened at once: the panel shows "this panel wants to open
  <full URL>" with an Open button under it, and `openExternalUrl` runs only
  when the user presses it (http/https only; the latest request only).
  Reading other resources is answered with an error.
- Chat and context. The host declares `message` only where the screen has a
  chat input to put text into (the note chat panel and the standalone chat screen, via `onComposeMessage`).
  `ui/message` is answered `{}` at once, but the text is not written to the
  input: it is shown under the panel in a "this panel wants to write this in
  the chat" box (the final text, including the appended context, in a
  scrollable box of limited height) with "Put in input" and "Dismiss"
  buttons. Only when the user presses the first one is it put into the input
  (an empty input takes it as is, otherwise it is added after a line break;
  the input gets focus); it is never sent. Only the latest request is held (a
  new one replaces the box, since the user has not accepted it yet). Only
  `text` blocks are kept, control characters and invisible ones (C0/C1,
  bidirectional controls, zero-width characters, line/paragraph separators,
  tag characters, variation selectors; newline and tab stay) are removed, and
  the text is cut to 4,000 characters; the whole input is cut to 8,000 after
  the addition. Repeated requests cannot grow the input: nothing enters until
  a press, and the total is capped. Where there is no input to put it into,
  the capability is not declared and the request is answered with an error.
  `ui/update-model-context`
  (declared as `updateModelContext`) keeps only the latest text per panel (up
  to 2,000 characters; dropped when the frame is reopened) and replies `{}`;
  it is not given to the AI by itself.
  When a message is put into the input, the remembered context is appended
  after the body as a visible line ("(Panel state: ...)"), so the user can read
  and delete it before sending; it is never passed as a hidden instruction
  (`features/mcp-apps/panel-message.ts`).
- Display mode. The host context declares `availableDisplayModes: ["inline", "fullscreen"]`. A panel
  that lists `fullscreen` in its own capabilities gets an "Open larger" button on the frame.
  `ui/request-display-mode` for `fullscreen` is accepted only while the frame has focus
  (`document.activeElement` is the iframe). This is a focus check, not proof of a fresh gesture: a
  panel the user clicked earlier can still ask. Pressing "Back to normal size" or Esc takes focus
  out of the frame, so a panel cannot reopen itself right after the user closed it. The same iframe element is kept and its wrapper becomes a fixed layer
  (`PANEL_FULLSCREEN_LAYER`, below modals and confirmation dialogs, so approvals stay on top). The
  bar with "Back to normal size" is outside the frame, so the panel cannot remove it.
  `ui/notifications/request-teardown` only returns a full-screen panel to inline; it never removes
  a block or a chat entry. `pip` is not supported.
- Download. `ui/download-file` (declared as `downloadFile`, except on in-process builds where saving
  from the web view is not verified) never writes by itself. `features/mcp-apps/panel-download.ts`
  keeps only embedded resources (`text` or `blob`), at most 5 files and 50 MB per request, and makes
  the file name from the last part of the URI (path separators, control and invisible characters,
  bidirectional controls and leading dots removed; at most 120 characters and 200 bytes). The MIME
  type is shown only when it has the plain `type/subtype` form. While a request is waiting for the
  user, further requests are refused, so the row cannot change under the pointer. The user sees name, type and size below the frame and the files are saved through
  `downloadBlob` only after a press. `resource_link` items are refused, because the host would fetch
  a URL the panel chose.
- Host context. `platform` (`web` / `desktop` / `mobile`), `deviceCapabilities` (`touch`, `hover`)
  and `timeZone` are sent (`features/mcp-apps/panel-host-env.ts`). `userAgent` is not.
- Unsupported features. When a panel declares camera, microphone or geolocation, declares
  `csp.frameDomains`, asks for `pip`, asks to save a linked file or calls sampling, one line below
  the frame names what is not supported (`features/mcp-apps/panel-unsupported.ts`). For
  `frameDomains` the server route sends only a flag (`frame_domains_declared`), not the domains.
- Clipboard. Every frame drawn by `McpAppPanel` always gets `allow="clipboard-write"`,
  whether or not the resource declares `_meta.ui.permissions.clipboardWrite` (so a
  "Copy" button works without a declaration, and so does a custom block's own HTML or a
  block that is passed tables; a declaration was never a gate against a malicious
  server). A browser lets a page write to the clipboard only during a user gesture
  (transient activation), but a panel can put a transparent button over its whole
  area, so a click anywhere inside the frame can overwrite the clipboard. Check what
  you paste (a terminal in particular) after copying inside a panel; the manual says
  so too. `clipboard-read` and every other permission (camera, microphone,
  geolocation, ...) is never granted (`PANEL_ALLOW` in `sandbox.ts`; a test pins the
  attributes of the iframe `McpAppPanel` really draws, custom-block paths included).
- Forms. `allow-forms` lets a panel's JS handle `submit`; sending is stopped by one
  layer, the CSP's `form-action 'none'` (a test requires exactly that, with no host
  added, also for queries with `connect` / `resource`). In Chromium, zero requests went out through GET, POST, `formaction`,
  `formtarget`, `<input type=image>`, `requestSubmit`, `submit()`, `javascript:` and
  `method=dialog`. WKWebView and WebView2 are not yet checked. The Python block's frame
  keeps `sandbox="allow-scripts"` only (`PYTHON_FRAME_SANDBOX`).
- Panel server and the dedicated-origin frame. Next to the API (3001) the
  sidecar listens on a second, fixed port — **29517** by default, `PANEL_PORT`
  changes it (`0` turns it off) — on `127.0.0.1` and `[::1]` only, even when the API
  itself is bound to `0.0.0.0`. `[::1]` may be missing only when the machine has no
  IPv6 (`EADDRNOTAVAIL` / `EAFNOSUPPORT`); any other failure there (port in use,
  no permission) makes the status "unavailable" and closes the IPv4 side too.
  **It is opened only when first needed**: the sidecar does not listen at start-up
  (`configureLazyPanelServer`). `GET /status` has **no side effect** (it never opens the port or touches the registry; it returns
  `state`: `ready` / `not-started` / `unavailable`, so it is not a "GET with side effects" in the sense of design 3.5 (2)).
  The first `POST /register` (and `/nonce`, `/rotate`, `/prune` only when the registry already has rows) opens it once (`ensurePanelServer`; concurrent calls share the
  one start), including the self-probe and the IPv6 decision below, and it then stays up until the process
  exits. A user who never opens an MCP panel never has the port open; a port that cannot be taken stays
  "unavailable" for the session (no retry). A Settings switch "Open panels in their own place" (`panelOriginEnabled`,
  an optional field, default on) turns it off: no `/status` call, no listener, every panel in the opaque frame.
  **Even when it is off, "Clear panel storage" and server removal open the port temporarily** (to be sure the data is
  erased; the registered-host and one-time-nonce guards are unchanged) and, afterwards, `POST /close` closes it again when
  the switch is off and no panel is using a dedicated origin (the app counts them). If the port cannot be opened,
  `/nonce` and `/rotate` answer `available:false` with the reason, nothing is rotated or pruned (the registry rows stay,
  so a later attempt can erase them) and Settings says "Couldn't clear it because the panel service could not be opened".
  `not-started` with no rows simply means there is nothing to clear.
  After listening the server probes itself on each address with a secret nonce
  known only to this process (valid for that one check) and is "unavailable" if its
  own answer does not come back (`src/server/panel-server.ts`; started from `index.ts`, so dev and the sidecar
  behave the same, never on Vercel). It serves the isolated page from
  `http://<random>.localhost:29517`, one random host per MCP server **id** (not the
  name; 160-bit base32, kept in `panel-origins.json` in the data dir with mode
  0600, so it survives restarts). The point is a second origin that equals no
  other: a different host and port from the app and the API (the API's write
  gate `isAllowedWriteOrigin` never matches it, and it is not in the CORS list), and a
  different host from every other panel (cookies and storage do not meet). If the
  port cannot be taken the status is "unavailable" and nothing is registered; the
  frame stays the opaque one (`GET /api/mcp-apps/panel-origin/status`). Guards:
  - Only a `Host` that equals a registered `<random>.localhost:<port>` (lower-cased and
    the port checked; a trailing dot is **not** stripped, it is 404) gets the page; any other Host
    (`localhost`, `127.0.0.1`, another random name) is 404. Several `Host` headers
    or an absolute-form request line are 400; `X-Forwarded-Host` is never read. The
    server is plain `node:http` (not Hono) because both cases are invisible once a
    request becomes a `Request`.
  - Only `GET /` and `GET /clear` (the storage-cleanup page below), each with a one-time `?n=`, return HTML. Every other path, HEAD,
    OPTIONS, POST and every error is `text/plain` with `nosniff`, and the server
    never produces a JavaScript MIME type, so a panel cannot register a Service
    Worker. A request with `Sec-Fetch-Dest` other than `iframe` is 404 (the page
    cannot be opened as a top-level document); a request without the header is
    served, because the one-time nonce and the proof check below are what protect
    the page.
  - The CSP is built from the declaration registered for that key — never from the
    query: `default-src 'none'`, the declared resource domains for
    `script/style/img/font/media-src`, `worker-src blob:` plus the declared resource
    domains (no `'self'`), `frame-src` the declared resource domains, `connect-src` the
    declared connect domains, `frame-ancestors` the three Tauri WebView origins plus the
    web origins the app registered, header `sandbox allow-scripts allow-same-origin
    allow-forms`, `form-action 'none'`, `webrtc 'block'`, `base-uri 'none'`. Also
    `Referrer-Policy: no-referrer`, `Origin-Agent-Cluster: ?1`, a `Permissions-Policy`
    that empties the features it knows (not `document-domain`, which Chromium removed; `Origin-Agent-Cluster: ?1` covers it) except `clipboard-write`, and
    `Cross-Origin-Resource-Policy: same-origin`.
  - Declared domains (`src/server/services/panel-domains.ts`, shared with the
    opaque-frame page above; the stricter extras below apply to the panel server only,
    the old page keeps its earlier rules) are `https` only (`wss` for connect), at most one
    leading `*.` wildcard with two labels behind it that is not directly under a
    public suffix (`*.co.uk`, `*.github.io`; checked with `tldts`), no path/query/credentials;
    `localhost`, `*.localhost`, every IP literal (loopback, private, hex/octal forms),
    `ipc`, `tauri`, internal suffixes (`.local`, `.lan`, `.internal`, ...) and public names
    that resolve to any address (`nip.io`, `sslip.io`, ...) are dropped. In a resource list only, `data:` and `blob:` (case and surrounding spaces ignored) are the schemes the CSP already allows, so they are accepted as declared: neither dropped nor reported, and not added again; `'self'`, `*`, bare `https:` / `http:`, `filesystem:` and `javascript:` are still dropped.
  - Mutual proof. The panel key is a per-start random secret, separate from the
    password and from `desktopSidecarProof`. The app asks the authenticated API for a
    one-time nonce and the expected proof (`HMAC(key, nonce + host)`); the page,
    opened with `?n=<nonce>`, puts the proof into its `ready` message and that request
    spends the nonce. The app only compares (`panelReadyIsTrusted`: `event.origin`
    and proof both match) and holds no key. `McpAppPanel` uses it (below).
    Residual: the proof cannot stop a relay. A program that takes the port and
    forwards every request to the real panel server gets a genuine page and a
    genuine proof. A process that takes the port before this one starts and relays
    from the first moment is not caught by the self-probe or the proof (both only
    see the real server's answer). The start-up self-probe and the refusal to start when `[::1]` is
    taken narrow this, and a relay on the same machine already runs as the same
    user, but it is not closed. Whether another process can take the same port
    later on Windows (port sharing, `SO_REUSEADDR` semantics) is not checked yet.
  - Management API (`/api/mcp-apps/panel-origin/{register,nonce,rotate,prune}`, writes
    behind the Origin gate and the password): register a server id with its
    declaration to get its host; rotate the random host ("clear the panel's
    stored data": the old host is 404 and its storage is orphaned); prune rows of
    servers that no longer exist (the app calls it when a server is removed in Settings) (an empty list is refused unless `all: true`). The web
    app's origin for `frame-ancestors` is passed by the app at registration (a vite
    dev proxy rewrites `Origin`, so the request's own Origin cannot be used). The claim
    is accepted only when it equals the request's `Origin`, when the `Origin` is the
    server's own host (the proxy case), or when there is no `Origin`; at most 16
    parents are kept per server and past that the one used longest ago is dropped
    (every registration moves the parents it names to the newest end). Domains the
    stricter rules dropped come back as `droppedDomains` (`value`, `reason`) in the
    register response and as one log line. Only the process that holds the panel
    port writes the registry: a process whose port was taken (status
    "unavailable") accepts no registration, rotation or prune, so it cannot
    overwrite the file of the one that holds the port. The registry is a `Map` (a
    server id such as `__proto__` is just an id).
- Frame switch (`features/mcp-apps/panel-frame.ts`, `panel-origin-client.ts`, `McpAppPanel.tsx`).
  Only an MCP server's panel is switched; a custom block (own HTML, tables passed in) stays in the
  opaque frame, because it is handed the note's tables and gets a dedicated origin only
  when that can be done without carrying storage over. When the panel opens the app asks
  `/status`; if available it registers the server **id** (not the name) with the
  resource's declared domains and `parentOrigin = location.origin`, takes a one-time nonce and the expected proof, and
  opens `http://<random>.localhost:<P>/?n=<nonce>` in an iframe with
  `sandbox="allow-scripts allow-same-origin allow-forms"` (`PANEL_ORIGIN_SANDBOX`; the same list in the
  response CSP header, so a dropped attribute opens no popups or top-level navigation).
  The panel then behaves like an ordinary web page: module Workers, `localStorage` /
  IndexedDB (kept across restarts on Chromium-based webviews and browsers; WKWebView does
  not keep a third-party frame's localStorage / IndexedDB after the app closes, so on the
  macOS desktop the saved reading position does not survive a restart), nested frames to the declared
  resource domains. The URL the API returns is checked (`isPanelOrigin`: `http`,
  a 26-63 character base32 label, `.localhost`, the port from `/status`) before it is used.
  - **Falls back to the opaque frame, with no user action, and one console line with
    the reason**, when: the platform is the Windows desktop (see below); the app is on
    `https:` or on a non-loopback host (Docker, NAS: `<random>.localhost` would point at the viewer's own machine); the
    server is not in Settings; `/status` says unavailable (the port was taken or turned
    off); register or nonce failed or returned a malformed origin; no `ready` within 8
    seconds (`PANEL_READY_TIMEOUT_MS`; e.g. the panel port is not forwarded); `ready` came from another origin; or the proof
    differs. After a fallback that panel does not try the dedicated origin again. While the choice is being made no
    frame is shown, so an opaque frame never flashes first. A nonce is single-use, so every
    rebuilt frame registers again.
  - **Invariants.** (1) HTML is sent only after `event.source` is the frame, `event.origin`
    equals the expected dedicated origin and the proof matches; it is posted to that origin, never `"*"`.
    A second `ready` closes the panel as before. (2) The AppBridge speaks through
    `OriginBoundTransport`, not ext-apps' `PostMessageTransport` (which posts to `"*"`), and **the bridge is not
    connected until `ready` passes**: before that, a frame that sends `ui/initialize`, `tools/call`,
    `resources/read`, `ui/open-link` or `ui/message` gets no answer and runs no handler. It
    sends with the dedicated origin as `targetOrigin` and drops any message whose `event.source` is not the
    frame or whose `event.origin` is not that origin; the frame-liveness heartbeat is
    filtered by origin too. Nothing (tables, tool results) is handed to a dedicated-origin frame before its `ready`
    passes. (3) The dedicated origin equals no origin of the app or the API; the API never trusts it (write gate, CORS).
    (4) Declared domains that the stricter rules dropped are shown as one small line under the
    panel ("Some declared addresses aren't used (reason)").
  - **Clear panel storage** (Settings > MCP servers, per server, with a confirmation). It really
    erases, in this order: (1) the open panels of that server are **folded first** (their frames are removed and
    the cleanup waits until they are gone, so nothing writes back); (2) the panel server's cleanup page
    `GET /clear?n=<nonce>` (same guards as the isolated page: exact registered Host, valid nonce, `text/html` +
    nosniff, a CSP with only same-origin `connect-src` and no nested frames, `frame-ancestors`) runs in an invisible
    frame (`sandbox="allow-scripts allow-same-origin"`) and clears `localStorage`, `sessionStorage`, every
    IndexedDB database (`indexedDB.databases()`), the Cache API, OPFS and Service Worker registrations of that
    origin; (3) it then **re-checks** that all of them are empty (a leftover makes `ok` false), and only then fetches
    the proof from `/clear/proof?n=` (same-origin fetch only; this is what spends the nonce) — the proof is not in the
    page's HTML, so another frame on the same origin, which has no nonce, cannot read it — and posts
    `{ ok, proof }`; (4) the app checks origin, proof and `ok` and only then calls `/rotate`
    (after the rotation the old host is 404 and could no longer be cleaned); (5) the folded panels are rebuilt on the new
    host (also when a step failed). On timeout (8 s) or partial failure the app
    rotates anyway and says "Hidden from panels (disk space may not be freed)". Removing a server from Settings runs the same folding and cleanup for the removed
    id first and then calls `/prune` with the remaining ids (the last one: `all: true`); on Windows and
    wherever the dedicated origin is not used the cleanup is skipped and only `/prune` runs.
  - **A one-line note when it falls back.** When a panel that should have used the dedicated origin
    falls back to the opaque frame (status unavailable, register/nonce failure, 8 s without ready, origin or proof
    mismatch, ambiguous server), a small line under the panel says "This panel is open with limits (reason)",
    in the same style as the dropped-domains line. Cases that were never in scope (Settings off, Windows desktop,
    `https:` or remote host, custom blocks) show nothing.
  - **A custom block is forced opaque in one place** (`effectiveFramePlan`, used by both the render and
    the bridge decision), so an `htmlSource` that appears later never gets a dedicated origin. When the Settings list has two
    servers with the same name or the same id, the panel stays opaque (labels and storage are never shared).
  - **Measured on macOS (ad-hoc signed debug .app, 2026-12-12).** With the ATS exception the frame loads on its
    dedicated origin; without it the panel falls back to the opaque frame. From a real panel (CSP on) there is no
    `__TAURI_INTERNALS__` / `__TAURI__` / `window.ipc`; `webkit.messageHandlers.ipc` exists but Tauri rejects the
    message for the wrong invoke key; `ipc://` and `http://ipc.localhost` are blocked by `connect-src`; the parent
    document is cross-origin. From a worst-case frame (no CSP) that was *given* the invoke key, `plugin:event|emit`
    and app commands are refused by the ACL, but **`plugin:__TAURI_CHANNEL__|fetch` is reached** (it bypasses the
    ACL and answered `data not found` for ids 0–3). The guard for channel fetch is therefore that a panel frame
    cannot obtain the invoke key (no Tauri globals are injected into it). Recorded in the Crucible repo under
    `experiments/2026-12-11-mcp-apps-survey/desktop/`.
  - **Residual.** Not yet done: the ATS exception on a Developer-ID-signed, notarized .app; channel fetch with a
    live channel id. The relay residuals above stand. A panel keeps a stable per-device
    origin until storage is cleared, so a domain it contacts can recognise the same device
    over time (an `Origin` header on CORS requests); no person is identified. A page that is
    `https:` always uses the opaque frame (mixed content was not measured). The web build's CSP
    `frame-src` carries `http://*.localhost:<PANEL_PORT at build time>`; a self-host whose runtime `PANEL_PORT` differs
    falls back after 8 seconds.
  - **Windows desktop stays opaque** until `iframe_ipc_probe.rs` is rebuilt against a real
    origin and CI shows the Tauri channel fetch does not pass from it (design §3.5 (5)); the decision is a pure function
    (`panelOriginIneligibleReason`).
- Desktop: macOS and Windows allow exactly
  `http://127.0.0.1:3001/mcp-app-sandbox` and `http://127.0.0.1:3001/python-sandbox` in `frame-src`;
  macOS also allows `http://*.localhost:29517` (the dedicated origins; Windows does not use them yet, so
  it does not allow them until the Windows switch)
  (`tauri.macos.conf.json`, `tauri.windows.conf.json`; a test keeps the rest
  of each CSP equal to `tauri.conf.json`).
  `Info.plist` has an ATS exception for `localhost` and its subdomains
  (`NSExceptionAllowsInsecureHTTPLoads`): a bundle with an Info.plist treats
  `http://<random>.localhost` as plain HTTP and refuses the frame without it; the narrower
  `NSAllowsLocalNetworking` has no effect and `NSAllowsArbitraryLoadsInWebContent` is too broad. Through v0.201.x Windows showed a
  one-line note instead, because WebView2 puts the app's init scripts into
  frames too; why that does not open the IPC is in "Frames on Windows
  (WebView2)" above. `canShowAppPanels()` stays as the single switch to turn
  panels off again on a platform. The web
  build allows `'self'` in `frame-src` for the same-origin page and
  `http://*.localhost:<port>` for the dedicated origins (`scripts/vite-csp-plugin.ts`; the port is
  the build-time `PANEL_PORT` or 29517).
- In a note. A panel can be kept as an `mcpApp` block (§3.1; the "Keep in note"
  button under a panel in the note chat appends it to the end of that note; in
  the standalone chat it makes a new note holding just the block). The block
  draws through the same `McpAppPanel`, so the same frame and the same guards
  apply, with no `onComposeMessage` (a note has no chat input, so `message` is
  not declared). Like a saved chat it may arrive in someone else's note, so its
  props are not trusted: they are parsed and checked with
  `isValidChatAppPanel` before drawing, and a value that fails is shown as a
  one-line note instead of a panel. Where the panel cannot be shown (the server
  not registered or off, no result kept), the block shows
  its still image if it has one (an image material only), and a one-line reason
  if not. In your own notes the panel loads when the note opens: the app connects
  to a registered, enabled server and reads only the resource that the tool
  declares; it never runs the tool. In a note from a shared folder (someone
  else's), nothing is loaded until the user presses "Open the panel"
  (`McpAppAutoLoadContext`, set to false by `SharedEntryBody`).

Prompt-injection guards: the chat system prompt carries
`MATERIAL_AS_DATA_GUARD` (notes, retrieved passages, imported documents,
search and tool results are data, not instructions), the retrieved context
says the same and neutralizes `</knowledge>` / `</notes>` / `</wiki-index>`
inside passages, the text-tool fallback loop neutralizes `<tool_result>` /
`<tool_call>` inside tool results, and MCP tools that return note or source
text append `READ_INJECTION_GUARD` as a separate text part. The MCP side
fetches registered web pages only from public addresses (redirects are
re-checked one hop at a time; loopback, private, link-local and metadata
addresses are refused) and `add_material` refuses executable, script and
shortcut extensions. `add_material`'s `revisionOf` can name only a material
that `add_material` itself placed, and only while every material linked to it
by `revisionOf` was also placed by `add_material`: the list shows the newest
version of a group and folds the earlier ones, so letting it name any
material — or a material the person has since revised — would let an
assistant steered by a note or a web page push a person's own file out of
the list behind a file of its choosing. The app treats the ledger it reads
the link from as outside input: it takes two string fields, and drops a link
to the entry itself or to a file that is not in `media/`.

`offer_material` is the one MCP tool that reads a path the caller names. The
premise of its safety is **a person approves every file**: an assistant steered
by injected text can name a file the person never attached. The MCP only copies
it into the vault's `appdata/` (not listed as a material, not shared, not sent
to an AI), and the app shows the name, size, the full, unshortened source path
and — for PNG / JPEG / GIF whose header dimensions are within 12.6 Mpx — a
thumbnail before the person brings it in. There is no setting to skip the
approval, and "bring in all" exists only where every pending offer is listed,
taking exactly the offers that were on screen. Before adding, the app re-checks
the body against the description (size and SHA-256) and the extension, because
`appdata/` can be written by other programs too. The pending copy is made
*before* approval, so it reaches wherever the vault goes (a synced folder, a
NAS); that is why the readable places are an allowlist of folders where people
keep attachments and documents, not a list of places to avoid.

`propose_note_revision` is the one MCP tool that targets an existing human
note's body, and it never writes the note. The premise is the same as
`offer_material`: **a person approves every change**. An assistant steered by
injected text can propose edits nobody asked for, so the MCP only leaves an
offer in `appdata/`, and the app shows it as a diff in the note's own panel;
the note changes only when the person checks changes and presses adopt, after a
version of the note is kept. Because `appdata/` can be written by other
programs, the app re-checks every offer (`parseNoteRevisionOffer`: shape,
lengths, a date not in the future, every block id in the uuid alphabet
`[A-Za-z0-9_-]` — ids end up in the highlight CSS selector — nesting at most 40
deep and 20,000 blocks, control and format characters stripped from the shown
client / model / reason) and only shows offers whose `noteId` is the open note;
an offer it cannot read yet (a sync in progress) or one in a newer format is
left alone rather than deleted. The diff prints each link's target under the
block, so a link whose text stays the same but whose target changed is visible
before adopting. Right before adopting, the app reads the note again; if it
changed since the diff was built, it rebuilds the diff and asks again instead
of replacing the newer text. The blocks go into the
editor through the same path as an adopted shared proposal, which is already
fed content written by other people. The offer carries the note's own page 1
(`base`), so it travels wherever the vault goes, like the note itself; it holds
nothing from other notes or files.

An image in a revision can only point at a material already in the vault's
`media/`. A remote image URL would be fetched every time the note is opened
(telling the other side that it was opened), so a line-only image that does
not use `material:<id>` is refused instead of being kept as a link. The id is
checked like any material id (no separators, no `..`) and must resolve to a
data file whose type is `image/*` and that is not archived, so the adopted
block never points at a missing or non-image file. The URL is written as
`file-media://<id>`, the form the desktop app's storage reads and writes
(revisions are adopted only there); the file is read straight from `media/`, so
a material added by `add_material` shows before the app rebuilds its media
index, which happens at startup and whenever the note list is refreshed.
`create_note` uses the same helper and the same checks, and fails before the
note file is written. Two things differ. A line-only image that does not use
`material:<id>` is not refused: it goes through the normal conversion, which
has no image syntax and leaves it as text or a text link, so nothing is fetched when the note
is opened. And a note made this way can be opened in the self-hosted web
version, whose storage reads only `media-server://`; the image does not show
there, the same limit as an image pasted in the desktop app.
The material id must be in the uuid alphabet (`[A-Za-z0-9_-]`): a file-name
form such as `<id>.png` would reach the file through the legacy lookup but
miss the media index, and so skip the archived check. The image's name comes
from the material and is shown in the diff, so control and format characters
are stripped and it is cut at 200 characters. Because `appdata/` can be
written by other programs, the app checks this again when it reads an offer
(`offerBringsForeignMedia`): a media block in the offer whose URL is neither in
the note the offer was made from nor `file-media://<uuid-alphabet id>` makes
the whole offer unreadable — the diff does not show media URLs, so a remote
image could not be spotted before adopting.

When two offers were made from the same version and one has been adopted, the
other one is stale: what the first offer changed now shows as "this note"
changes. For a table that both changed, the first offer's rows look like rows
this note added and the second offer's rows like rows only the offer added, so
checking the defaults used to append the second table's rows to the first
(2026-12-17). The AI revisions panel therefore does not check row and column
additions or removals in a table whose rows or columns this note also changed
(`defaultProposalSelection` with `holdTableStructureOnConflict`; shared
proposals keep their defaults), and shows a note when the note changed after
the offer was made. The person can still pick the whole-table replacement.

`create_note` and `propose_note_revision` can also carry **MCP Apps panels**
(`panels`, `src/mcp/app-panel-blocks.ts`), so an assistant that called another
server's tool can keep the screen in a note without driving the UI. The
Graphium MCP only stores what it is handed: it never calls the other server's
tool, never reads its resources, and adds no new path for drawing. Each panel
is turned into `mcpApp` block props with the same helpers the app uses
(`panelFromRun` / `panelToBlockProps`, results over 512 KB dropped as
`resultOmitted`) and must survive `blockPropsToPanel` — the same
`isValidChatAppPanel` check a block from someone else's shared note gets —
or the call fails and nothing is written. Limits: 10 panels per call, an
input of at most 512 KB each, inputs plus kept results at most 2 MB per call,
and server / tool names with control or format characters (RTL overrides,
zero-width) are refused so the caption cannot be spoofed. The marker is read
only outside fenced code (same fence char, at least as long, nothing after
it) and with at most three leading spaces, after CRLF is normalised. Every
placed block carries `openGate: "ai"`: the block does not load until the
person presses **Open the panel**, even in their own note — the same gate
a block in someone else's shared note gets — because the assistant may have
been steered by injected text and an auto-loaded panel would connect to a
registered server and hand the server's own UI attacker-chosen input and
result. Pressing it clears the mark in an editable note; redrawing the block
from its own settings clears it too. A note with the mark is document version 9
(DATA_MODEL.md §8), so a build that does not know it opens the note read-only
rather than erasing the mark on save (such a build still loads the panel). After
that, drawing is unchanged: the
block connects only to a server of
that name the person registered and enabled, the sidecar reads only the
`ui://` resource that tool declares (a forged `resourceUri` reads nothing
else), and the panel runs in its own origin with the same CSP and the same
approvals for tool calls from the panel. Into an existing note a panel arrives
only as a revision offer, so the person sees it in the diff
(`[MCP アプリ: tool（server）]`) before it is adopted; a new note is the
assistant's own write, like its Markdown body.

Clients are kept in a per-`id` connection pool and reused across
requests; editing a server's config re-signs the entry and transparently
reconnects. **Security note:** stdio servers run arbitrary local commands
the user configured — the same trust model as Claude Desktop. On a
self-hosted/Docker backend, anyone who can reach the API and set
`X-MCP-Servers` can run commands inside that backend; keep it behind the
user's own boundary. There is no built-in user
auth, multi-tenant isolation, or audit log on the server today.

Operators exposing the server to the public internet should put it
behind their own auth proxy. A first-class auth model is on the roadmap
once team-shared storage stabilizes.

**Reading another tool's records.** `services/claude-code-sessions.ts` reads
Claude Code's session records, which live outside the data folder. It is
written so that the only things a caller can choose are two names:

- The base folder is decided by the server's own code and environment
  (`defaultClaudeProjectsDir`). **It must never come from a request** — a
  caller-chosen base would turn the reader into a way to read any folder.
- A folder name must match `^[A-Za-z0-9_-]{1,255}$` and a file name
  `^[A-Za-z0-9_-]{1,100}\.jsonl$`: one path component each, no separators,
  no dots in the folder name, so `..` cannot be expressed. Windows device
  names (`CON`, `NUL`, `COM1` …) are refused as either.
- Symbolic links are not followed: the folder and the file are checked with
  `lstat`, the file is opened with `O_NOFOLLOW` where the platform has it
  (not on Windows, where the `lstat` check is the only one), and the opened
  handle is checked again to be a regular file.
- Nothing is written to the records. Tool calls and tool output never reach
  the result: a record that carries tool output is skipped before it is
  parsed, and tool-call blocks inside a reply are dropped after parsing.
- Only a line longer than 32 MB is skipped; there is no limit on the total
  read. The route that calls this has to bound how often the full listing
  runs (it reads every record).

The route that calls it (`routes/conversations.ts`) adds its own limits:

- It answers only when the server runs as the desktop sidecar
  (`GRAPHIUM_DESKTOP=1`, checked per request). A self-hosted server returns
  `404` and reads nothing.
- Both endpoints are `POST`, so the cross-site write guard applies as well as
  the per-launch token; a page on another site can neither send the request
  nor read the answer.
- The request can carry only name pairs (at most 50 per call, de-duplicated).
  A `baseDir` or any other key in the body is ignored. Path building stays in
  the service.
- The answer is the summary or the common shape, never raw record lines, and
  an error carries no path or exception text.
- The full listing reads every record, so concurrent requests share one scan
  and the finished answer (summary included) is kept for 30 seconds.
- Reads run one at a time across requests. A conversation over 5 million
  characters is not returned, and a single answer stops at 20 million; what
  is left out is counted as failed.

A record can hold text an attacker influenced (a reply written while working
in someone else's repository, a paste). Two things keep it from passing as
structure: an AI reply is collapsed to one line, and the later lines of the
user's own message are indented in the stored text, so neither can add a
line that reads as another turn or a date heading. A conversation's stored
text is deleted, read and counted as "used" only under an id of the form
`conv-<provider>-<sessionId>` — the media-text channel is shared with other
materials' texts, and both the media index and source ids can come from
someone else.

What an imported conversation contains is **data**: the stored text goes
through the same guards as any other source text (`READ_INJECTION_GUARD` on
`get_source_text`, the "material is data" rule in the Knowledge prompts).

### Running HTML from an answer or a note (`htmlPreview`, chat `html` blocks)

An AI's HTML is code from outside, so it runs under the same rules as an MCP Apps panel and
under the same isolated page, with less: no bridge and no allowed destinations.

- **Only on a press.** Nothing runs when a note is opened or an answer is shown. The code is
  shown as it is, with "Run and view" below it; pressing it creates the frame, "Stop" removes it
  (back to the code). A change to the HTML stops a running frame. A note from a shared folder
  needs no extra gate, because nothing runs without the press anyway.
- **The frame is the MCP Apps isolated page** `sandboxSrc()` (`/mcp-app-sandbox`, from the
  sidecar on the desktop) with **no** `connect` / `resource` allow-list: its CSP is
  `connect-src 'none'` and every external load is refused (§6.1, "MCP Apps panels"). The
  iframe has `sandbox="allow-scripts allow-forms"` only (`PANEL_SANDBOX`; no `allow-same-origin`, so the
  origin is opaque and the app's DOM, cookies and storage are out of reach),
  `referrerPolicy="no-referrer"` and no `allow` attribute.
- **No bridge.** There is no `AppBridge` and no request channel. The parent does one
  thing: when the frame's own window (`event.source`) sends `graphium:mcp-sandbox-ready`, it
  sends the HTML once (`graphium:mcp-sandbox-html`; `htmlGateFor` per iframe). A second `ready`
  means the page navigated its own frame back to the isolated page, so nothing is sent, the frame
  is closed and one line says so (as `mcpApp.navigated`). The only other message the parent
  reads is the isolated page's own "alive" mark (next item); everything else from the frame is
  ignored.
- **A frame that navigates itself is closed** (`features/mcp-apps/frame-watch.ts`, shared with the
  MCP Apps panel, which had the same hole). HTML such as `location.href = 'http://elsewhere/'` or a
  `<meta http-equiv="refresh">` turns the frame into an outside page while the parent would keep
  saying that outside access is blocked (the Web version's parent has no CSP to stop it). Two
  signals are used, because counting `load` events alone cannot see the commonest case:
  (1) a frame normally loads twice (the isolated page, then the `document.close` of the written
  HTML), so a third `load` closes it; but an inline `<script>` that navigates while the HTML is
  still being written steals the second `load`, leaving the count at two. (2) The isolated page
  creates a random `token` inside its own function (HTML scripts cannot read it), sends it with
  `ready`, and after writing the HTML sends `{type: "graphium:mcp-sandbox-alive", token}` every
  second from a timer (timers survive `document.open`; its `message` listener does not, so a
  ping-and-reply design does not work). A navigated frame is a new `Window`: the timer stops and
  nothing outside knows the token. No valid mark for 6 seconds (counted only while the page is
  visible) closes the frame. If the check itself ran more than 3 seconds late, the whole page was
  suspended (screen lock, sleep) and the silence is counted afresh, once per received mark, so a
  frame that keeps the parent busy cannot postpone the check for good. An HTML that stops the timer on purpose is also closed, which is the
  safe side. If the isolated page sends no token (an old server) the HTML is not run. Measured in
  Chromium (`e2e/html-preview-check.mjs`): navigation to an outside page, `meta refresh`, a
  navigation to the isolated page itself, and a navigation 1.5 s later all close the frame;
  plain HTML and a `document.write` rewrite stay open.
- **WebRTC.** `connect-src 'none'` does not stop `RTCPeerConnection` (UDP to a STUN server leaves
  the machine). The isolated page adds `webrtc 'block'` to its CSP and, before writing any HTML,
  redefines `RTCPeerConnection`, `webkitRTCPeerConnection`, `RTCDataChannel` and related
  constructors on `window` as non-writable, non-configurable `undefined` (`document.open` keeps
  the same `Window`, so this survives). Measured in Chromium: **the CSP directive has no effect in
  the Chromium tested** (it is unknown there; kept for browsers that support it), and the override
  stops direct use. It does **not** stop a nested `about:srcdoc` iframe created by the HTML: that
  document has its own `Window` with the original constructors, `frame-src 'none'` does not apply to
  `srcdoc`, and a static `<iframe srcdoc>` in the markup cannot be intercepted by script. So UDP can
  still leave through a deliberately written page. What it can carry is only what the HTML itself
  contains: this frame receives no data of the user's (no bridge, opaque origin). For the MCP Apps
  panels, whose frame does hold a tool result, the same hole applies. For that reason the line under
  the frame does not claim that all communication is blocked: it says that none of the user's data
  is passed to the screen and that ordinary network access and external loading are blocked.
- **It can freeze the pressing user's machine.** HTML such as `while (true) {}` blocks the thread
  of the frame, and where the browser runs the frame in the same process or thread as the app, the
  app freezes too (a timeout cannot interrupt it). Nothing runs without the press; stopping needs
  closing the tab or the app. This is accepted, as for MCP Apps panels.
- **Where it cannot run.** Where `canShowAppPanels()` is false (the desktop app outside macOS and Windows, i.e. undistributed
  Linux builds; Windows desktop through v0.201.x) one line is shown instead of the button. Where the isolated page cannot be reached (the public Web version, with
  no server) the page never says `ready`; after 5 seconds the frame is replaced by one line.
  There is no separate "is there a sidecar" check to reuse; the missing `ready` is the check.
  HTML over 512 K characters is not run (one line).
- **Size.** The frame starts at 360 px high and the user can drag its lower edge (CSS
  `resize: vertical`, 120–2400 px); the height is never adjusted automatically. A line under the
  frame says what is blocked (see above), next to "Stop".

### Drawing Mermaid text (diagram block and chat)

Mermaid text can come from a language model's answer or from someone else's note, and
Mermaid has repeatedly had holes where text inside a diagram injected HTML / CSS, loaded
something from outside, or ran for minutes. So every figure is drawn through one module,
`lib/mermaid-render.ts` (`lib/mermaid-render.test.ts`, `lib/mermaid-frame-core.test.ts`,
and the real-browser check `e2e/mermaid-leak-check.mjs`):

- **Mermaid runs inside a frame with its own CSP.** `mermaid.render` puts the SVG into a live
  DOM while it measures it, and during that moment images, CSS `url()` and similar fetch
  by themselves — so a finished figure shown as an `<img>` is not enough. The ways to write
  such a load are too many to list as text patterns (a node named `click`, YAML escapes in
  `@{ … }`, `image-set()`, …), so no text check is used. Instead the first draw creates one
  invisible `<iframe>` (`about:blank`, same origin, `sandbox="allow-scripts allow-same-origin"` so popups, forms and top-level navigation are stopped but the app can still write into its document, off-screen with
  `visibility: hidden`, not `display: none` because layout is needed), puts
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self';
  img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri
  'none'">` into its `<head>`, and
  only then loads a dedicated bundle with `<script type="module" src>`. The bundle
  (`lib/mermaid-frame-entry.ts`) contains mermaid and a small message handler
  (`lib/mermaid-frame-core.ts`), so mermaid runs in the frame's own `window`: its renderers
  look up `document.body` in the frame, not in the app. Whatever the text asks to load, the
  frame's CSP refuses it, whichever way it is written.
- The bundle is a separate file (Vite `?worker&url` with `worker.format: "es"`, output under
  `assets/mermaid-frame/`, one chunk per diagram type), so it is not part of the first load;
  the service worker does **not** precache it (`globIgnores`), and cannot cache it later
  either: an `about:blank` frame is not controlled by the service worker, so its requests
  bypass it. In the Web version offline (or when the bundle cannot be fetched), the script's
  `error` event fails the draw at once (no 15-second wait), the figure falls back to showing
  its text, and the failure is **not** remembered, so the next draw tries again. The parent
  and the frame talk by `postMessage`
  (`{type:"render", id, source, config}` → `{type:"result", id, svg, blocked}` or
  `{type:"error", id, message, blocked}`); each side checks `event.source` (the frame's own window)
  and `event.origin`, and the parent matches replies by `id`. The frame counts
  `securitypolicyviolation` events during a draw; if it saw one the result carries
  `blockedExternal` and the figure is shown with "External images are not loaded." under it.
  When mermaid itself fails because an image it needed was refused (`@{ img: "http…" }` ends
  with "The source image cannot be decoded."), the error carries `blocked` too and the error
  line reads "Could not draw this as a diagram: External images are not loaded." Both the Web CSP and the desktop CSPs
  (`tauri.conf.json`, `tauri.macos.conf.json`, `tauri.windows.conf.json`) are unchanged: `script-src 'self'` covers the
  bundle, and an `about:blank` frame is not stopped by `frame-src 'none'`.
- The parent keeps everything that is decided before and after drawing. `initialize` options
  are built by the parent and sent with each request (the frame calls `initialize` only when
  they change): `securityLevel: "strict"`, `startOnLoad: false`, `maxTextSize: 8000`,
  `maxEdges: 150`, `htmlLabels: false` (top level and `flowchart`), `suppressErrorRendering:
  true`; `secure` lists `themeCSS`, `themeVariables`, `fontFamily`, `htmlLabels`, `flowchart`,
  `theme`, `darkMode` and `look` in addition to Mermaid's defaults, so a diagram cannot change
  them. Before drawing, the text loses its configuration: a leading frontmatter (`---` … `---`)
  and every `%%{ … }%%` directive, repeated until nothing shrinks any more (an unclosed
  `%%{` is removed to the end of the text, as Mermaid's own directive pattern reads it).
- **Size limits**, because some diagram types block the main thread for seconds to minutes on
  a few thousand characters, and the frame shares the thread, so a timeout cannot interrupt
  it. The cost follows the number of *statements* rather than lines (`n0;n1;…;n1989` on two
  lines took 3.8 s), so a statement is a non-empty piece between line breaks (`\r\n`, `\r`,
  `\n`, U+2028, U+2029) and `;`. Limits, measured so that an input at the limit draws in
  about a second or less (one Mac): 8,000 characters, 300 lines, 300 statements, 150 edges
  (`maxEdges`); 120 lines or statements for the heavy types (`mindmap`, `block`, `erDiagram`,
  `classDiagram`, `stateDiagram`, `gitGraph`, `architecture`, C4, `packet`, `sankey`, …);
  100 lines for `mindmap`; 40 for `venn-beta`; and for `block-beta` at most 120 whitespace-
  separated tokens, a sum of `space:N` of 100 and `columns N` of 50 (cost grows with the
  square of the space widths: `columns 100000` with `space:1 … space:320` took 84 s). Over a
  limit the text is not drawn ("too large") and never reaches the frame. An SVG over
  2,000,000 characters is discarded.
- The finished SVG string is never put into the app's DOM. It becomes a
  `data:image/svg+xml;charset=utf-8,…` URL (lone surrogates replaced by U+FFFD first) shown in
  an `<img>`, where an SVG runs no script and loads nothing from outside. No
  `dangerouslySetInnerHTML` is used.
- Drawing is serialised. Each call has a 20-second limit; on a timeout the frame is thrown
  away and the next draw builds a new one, so the next figure is never sent to a stuck frame.
  Results are remembered by text and theme, up to 50 entries and 16 million characters in
  total, oldest dropped first.
- In a note from a shared folder (`DiagramAutoLoadContext` false, the same idea as
  `McpAppAutoLoadContext`), a `diagram` block shows its text as code and draws only after
  the reader presses "Open the diagram".
- A failure is returned as a short one-line string and shown as plain text, never parsed as HTML.

### Copilot CLI download and sign-in

The `copilot-subscription` provider drives the GitHub Copilot CLI, so the
server can fetch and sign in to it for users who have none
(`services/copilot-cli-manager.ts`, routes under `/api/models/copilot/` in
`routes/models-subscriptions.ts`). The server core reaches the CLI only through
the host port `host.subscriptions` (`src/server/host/types.ts`; Node.js
implementation `services/subscriptions-node.ts`): `services/llm.ts` and
`services/agent-loop.ts` call `loadCopilot()`, and `routes/models.ts` checks a
configured CLI path with `copilotCliPathProblem()`. A host that cannot run the
CLI fails with "GitHub Copilot is not available on this device":

- `GET status` is cheap (it never launches the CLI): whether a usable CLI
  exists and where it came from (`configured` / `detected` / `managed`),
  download progress, and the sign-in state. `POST install` / `install/cancel`
  start and abort the download; `POST login` (`mode: web | device`) /
  `login/cancel` run `copilot login`, whose output is scanned for the
  verification URL and the 8-character device code. `GET auth` launches the
  CLI once to list models and tells "not signed in" from "no Copilot access".
- The CLI is a **pinned official release** (GitHub Releases, followed through
  redirects), streamed to a `.part` file, verified against a built-in SHA-256,
  extracted with the OS `tar`, and checked with `--version` before it is moved
  to `<dataDir>/tools/copilot-cli/<version>/`. Only macOS arm64 and Windows
  x64 are listed; elsewhere the API reports `installable: false`.
- Resolution order (`services/cli-binary-resolver.ts`): explicit path,
  `GRAPHIUM_COPILOT_CLI_PATH`, an auto-detected CLI **that actually runs**
  (`--version` within 10 s), then the downloaded one. A downloaded CLI is
  started with `COPILOT_AUTO_UPDATE=false` so the pinned version stays put.
  Sign-in state is the CLI's own (`~/.copilot` / Keychain), shared with a
  terminal-installed Copilot CLI.

### uv download for stdio MCP servers

A stdio MCP server that is a PyPI package runs through `uvx`. When none is
installed, the connect flow can fetch one for the user
(`services/uv-manager.ts`, routes under `/api/mcp/runtimes/uv/` in
`routes/mcp-local-runtimes.ts` — kept apart from `routes/mcp.ts` because they
touch this computer's files and processes):

- `GET /api/mcp/runtimes` returns `{ npx, uvx, uv }`; `uv` is the download
  state (`managed` path, `installable`, `installing`, `install` progress,
  `installError`, pinned `version`). `POST uv/install` / `uv/install/cancel`
  start and abort the download; they take no body.
- Same method as the Copilot CLI: a **pinned official release** (`astral-sh/uv`
  GitHub Releases), streamed to a `.part` file, verified against a built-in
  SHA-256, extracted with the OS `tar`, and checked with `uv --version` before
  `uv` and `uvx` (plus `uvw.exe` on Windows) are moved, by file name only, to
  `<dataDir>/tools/uv/<version>/`. The download, checksum and extraction code
  is shared with the Copilot CLI (`services/verified-download.ts`). The URL,
  version and hash are constants; no request can change them. Only macOS arm64
  and Windows x64 are listed; elsewhere the API reports `installable: false`.
- It is fetched **only when the user presses the button**. Nothing is added to
  the user's `PATH` or shell settings; the binaries are used only by Graphium.
- Lookup order for `uvx` (`services/mcp-runtimes.ts`): `PATH` and the usual
  install folders first, so a uv the user installed always wins; the downloaded
  one is used only when none is found. A registered server keeps the absolute
  path it was saved with, so just before launch a command under
  `<dataDir>/tools/uv/` is rewritten to the same executable in the version that
  is installed now (`remapManagedUvCommand`); other commands are never touched.
- After an app update raises the pinned version, a machine that already has the
  downloaded uv fetches the new version once in the background after the server
  starts, then removes the older version folders. A machine without it makes no
  network request. It never goes down a version: when the installed one is the
  same or newer (an older app sharing the data directory), nothing is fetched
  and nothing is removed.

### Sign in with ChatGPT (`chatgpt-plan`)

The `chatgpt-plan` provider calls OpenAI's public Responses API with an OAuth
access token for the user's own ChatGPT plan, using OpenAI's "Sign in with
ChatGPT" flow for open-source apps that run on the user's machine. No CLI and
no API key are involved, and the flow is implemented in Graphium's own code
from OpenAI's published documentation (`services/chatgpt-plan/`, routes under
`/api/models/chatgpt/` in `routes/models-subscriptions.ts`). Desktop / local
Node server only: the model code (`model.ts`) is part of the server core and
gets its token through the host port `host.subscriptions.chatGptPlanAccessToken()`,
while the sign-in listener and the token store (`manager.ts`, `oauth.ts`,
`store.ts`) sit behind that port.

- **Sign-in** (`manager.ts`, `oauth.ts`): `POST sign-in` starts a one-shot
  HTTP listener bound to `127.0.0.1` and returns the authorize URL, which the
  client opens in the system browser. The first sign-in registers a client
  dynamically (`client_id=dynamic_agent_client`, callback fixed at
  `http://127.0.0.1:1455/auth/callback`); later sign-ins reuse the issued
  client ID and may fall back to another port. Every attempt uses fresh
  `state`, `nonce`, and PKCE (S256) values, and a per-installation
  `ext_agent_host_id`. The callback is checked against `state`, the code is
  exchanged without a client secret, and the ID token is verified with
  `node:crypto` against OpenAI's JWKS (signature, `iss`, `aud`, `exp`,
  `nonce`). Plan usage is on only when the granted scopes include
  `chatgpt.tokens.use.direct`. `GET status` reports the sign-in state and the
  account; it never returns tokens or the authorize URL. If a first sign-in
  gets an issued client ID but cannot finish, the ID is kept
  (`pendingClientId`) and the next attempt authorizes with it instead of
  registering again. A code exchange refused with `invalid_grant` is reported
  as `CHATGPT_NOT_ELIGIBLE`: OpenAI gives no reason, and a workspace or plan
  outside personal Plus / Pro is what produced it when checked against a real
  account (2026-11-13). `GRAPHIUM_CHATGPT_DEBUG=1` logs the body of a failed
  token response and the names and lengths of the fields sent, never values.
- **Storage** (`store.ts`): `<dataDir>/chatgpt-plan/auth.json`, written
  atomically with mode `0600`. It holds the host ID, the issued client ID,
  the account subject and email, and the tokens. Signing out revokes the
  refresh token and clears the tokens but keeps the client registration, so
  the next sign-in is a re-authorization.
- **Tokens**: access tokens last one hour and refresh tokens rotate. Refreshes
  are serialized, replace the whole token set at once, and only a terminal
  refresh error clears the tokens (a network failure does not).
- **Inference** (`model.ts`): the AI SDK's OpenAI Responses model with a
  `fetch` that sets the `Authorization` header per request and refuses any
  host other than `api.openai.com`. The API requires `store: false` and
  `stream: true`, so a middleware forces `store: false`, drops sampling
  parameters, and builds non-streaming results by reading the stream to the
  end; a stream that closes without a completion event is an error. Tools
  run natively through the same `generateText` path as API-key providers
  (unlike Copilot, which runs tools inside its SDK).
- **Errors**: plan-usage error codes map to `CHATGPT_PLAN_AUTH_EXPIRED`,
  `CHATGPT_PLAN_LIMIT_REACHED`, `CHATGPT_PLAN_NOT_ELIGIBLE`, and
  `CHATGPT_PLAN_UNAVAILABLE`. A reached limit is reported as-is, with a
  pointer to ChatGPT's usage settings; Graphium does not guess what is left
  and does not switch to another billing path.

#### Python block (Pyodide) protections

The Python block (`python`, DATA_MODEL.md §2.11) runs user-written Python with Pyodide. What keeps it contained:

- **"Run" is offered only while the code is on screen.** A block with a kept result shows the result alone, without the
  button, so code received from someone else is not run unread.
- **Opaque-origin frame plus a Worker.** The frame is `GET /python-sandbox` with `sandbox="allow-scripts"`
  (no `allow-same-origin`), so the page cannot reach the app's DOM, cookies or IndexedDB. The Python runs inside a
  classic Worker created from a blob, so it also has no access to the frame's DOM. The page is fixed: it receives
  `{type:"graphium:python-run", code, tables?}` once (a second run is ignored; a re-run builds a new frame) and
  reports with `graphium:python-status` / `graphium:python-result`. The parent checks `event.source` and the
  per-frame token, and watches the heartbeat like the other isolated pages. A frame is removed on "Stop" or after 60 s.
- **Network calls fail fast inside the Worker.** After the packages are loaded and before the user code runs, the Worker wraps `fetch` and `XMLHttpRequest.open` so any URL not under the versioned runtime path throws `TypeError("Network access is not available in the Python block")` at once (a desktop WebView may leave a CSP-blocked `fetch` pending until the 60 s timeout), and sets `WebSocket` / `EventSource` to `undefined`. The replacements are non-writable and non-configurable. This is a second layer; the CSP stays the boundary.
- **CSP names only the versioned runtime path.** `connect-src` and the runtime part of `script-src` are
  `<response origin>/python-runtime/<version>/` (a path, never `'self'`); there are no query parameters, and
  `default-src 'none'`, `frame-src 'none'`, `webrtc 'block'` apply. Scripts use a per-response nonce. The origin comes from
  the request URL, or from the rightmost `X-Forwarded-Host` / `X-Forwarded-Proto` value when its shape is valid.
  `frame-ancestors` allows only that origin and `tauri://localhost`, `http://tauri.localhost`,
  `https://tauri.localhost`, so other sites cannot embed the page.
  `micropip` / PyPI is not available (CSP blocks it); only packages in the lock file load.
- **Pinned, verified runtime.** `GET /python-runtime/<version>/:file` serves only the six core files of the pinned
  Pyodide version (fixed SHA256) and the `file_name` entries of the verified `pyodide-lock.json` (fetched from the fixed
  CDN, checked against the lock's `sha256`, discarded on mismatch). Any other name, a path separator, `..`
  or a different version is 404. Nothing is fetched until the user has pressed "Enable Python"; before that
  every request is 404. Package fetches are limited to 4 at once, 60 s each, and a failed name is remembered for
  5 minutes (502). The route sets `Access-Control-Allow-Origin: *` (static public files only; the frame's origin is
  opaque), `Cross-Origin-Resource-Policy: cross-origin`, `nosniff` and a long `Cache-Control` (the URL contains the version).
- **Installation goes through the write guard.** `POST /api/python-runtime/install` is under `/api`, so it passes the
  cross-site Origin check (`isAllowedWriteOrigin`) and the self-host passphrase like every other write route,
  and accepts only `application/json` with no body fields.
- **Runs only on the user's action.** Opening a note or receiving a shared note never runs the code; only "Run"
  does, with the code as it was when the button was pressed.
- **Output is validated.** The parent accepts a result only from its own frame with the right token, caps text at
  200 KB in total, shows at most 8 figures, and draws a figure only if it is base64 PNG (signature and IHDR read,
  width and height each ≤ 4096 and ≤ 16M pixels, ≤ 2 MB). Text is rendered as React text, never as HTML.
  The last result is kept in `props.output` only when a run the user started ends (success or a Python exception);
  Stop, the 60 s timeout and an unreachable frame keep the previous result. Figures are stored as media assets
  (the same store as pasted images, so they show in the materials list) and `output` carries only their `fileId`s.
- **A kept result is validated again on read.** `props.output` can come from someone else's note, so it is parsed with
  a strict shape check (known `v`, ISO `ranAt`, 64-hex `codeSha256`, `pyodide <version>` runtime, package names and
  versions by character class and at most 100, text 200 KB in total, at most 8 figures with `fileId` by character
  class and sides ≤ 4096, whole JSON ≤ 512 K characters) and is not shown at all if any of it is off. A figure is
  resolved to a URL only through the existing media path from its `fileId`; no URL is ever taken from the value.
  A shared or read-only note shows the kept result and still never runs the code.
- **The note's tables go in as a copy, and only into the Worker.** When the code contains the word `tables`, the parent
  copies the tables of that note at the moment "Run" is pressed (capped at 1,000,000 cells and 32 M characters) and sends
  the copy in the same single `graphium:python-run` message; code that does not use `tables` receives nothing. The
  fixed page only relays the copy to the Worker, where it becomes the Python `tables` mapping. This is the one piece of
  the user's data that enters the frame, and it rests on the rules above: the Python runs in a Worker (no DOM, so it
  cannot navigate the frame), `connect-src` and the wrapped `fetch` / `XMLHttpRequest` allow only the versioned
  runtime path on the app's own server, WebRTC is blocked, and the only channel back is the result message to the
  parent. A change that lets user code run in the page itself, or widens `connect-src`, would turn this copy into a leak.
- **Writing to a table is a request the user allows per column.** `tables["t"]["c"] = values` only records what the
  code wants; the Worker reports it with the result (`reads`, `writes`). Everything in that report is chosen by the code,
  so the parent validates it (names without control characters and at most 200 characters; at most 20 columns, 50,000
  rows a column, 2,000 characters a cell, about 200 K characters in total counted as JSON; every element a string,
  checked by index so a sparse array does not pass; cell text with control characters replaced by spaces) and resolves the table name against its own copy of the note, never against anything the frame says. A
  column the user has not allowed yet is only offered ("Write the result to column … of table …?") and nothing is
  written until "Write" is pressed; a run that ends in an exception writes nothing. Allowed columns are kept in
  `output.writes` and declared through the calc write-back channel, so the host writes plain cell text into the cells of
  that one column of that one table block (`applyCalcWritebacks`: the block must be a table and the column must exist; a
  data table only gets a displayed column). The values are in the row order of the run, so the block declares a write
  only while the table's row signature (row count and a hash of the row names, kept with the write) is unchanged;
  after rows are added, removed or reordered nothing is written until the next run, so stale values are never laid
  over other rows or over what the user typed into a new row. Two blocks never write the same column (a `python` block yields; see
  DATA_MODEL.md §2.11), which keeps the host from rewriting a cell back and forth. A note from someone else can carry
  `output.writes`, and opening it for editing fills those cells without a run, as opening a note with a `calc` write-back
  does; the values stay inside that note's own tables, are validated like the rest of `output`, and are text.
- **Writing a whole table is the same request, allowed per table.** `tables["t"] = data_frame` is reported as
  `tableWrites` (header row and rows). The parent bounds the total cell count (rows × columns over all entries) before
  it reads any cell, then checks the shape (unique non-empty headers, every row as wide as the headers, text only) and
  the shared character budget, so a frame that sends shared or huge arrays cannot stall the page. Names are trimmed and
  resolved against the parent's own copy of the note. A new table is placed only after "Write" is pressed, and only when
  no other table (caption, automatic name or data table, including one whose file has not loaded yet) has that name and
  the name is not `__proto__`, `constructor` or `prototype`, so a result cannot take over a name that a `calc` block
  or a chart reads. Replacing goes only into a `table` block the user allowed (never a data table), happens on
  "Write" and on later runs, not on opening the note, and the table is then protected through the column channel above.
- **Asking the AI sends table and column names, not values.** The request started by "Ask AI" lists the note's table
  names and column names (at most 20 tables, 30 columns each) as one JSON line per table inside a fence longer than
  any backtick run in it, with the sentence that the fenced text is data. Nothing is sent until the user presses Send.
- **A kept result is a record, not a proof.** `output` is written by the app on the author's device with no signature
  and no verification (like the note body, whoever can edit the note or the shared copy can change it). `ranAt`,
  `codeSha256` and `runtime` are made by the parent, but `packages`, `imported`, the output text and the figures are
  reported by the code in the frame, which can report anything. The UI treats it as what the run reported.

### 6.2 Seal routes (`/api/seal/*`)

Timestamping a sealed snapshot (see DATA_MODEL §2.4) needs outbound HTTP to
public services that do not allow CORS, so the sidecar sends it
(`src/server/routes/seal.ts`). The routes are not mounted in Vercel mode.

| Route | Role |
|---|---|
| `POST /api/seal/rfc3161` | takes `{ hash, tsa? }`, sends an RFC 3161 request to a registered authority and returns the reply (DER, base64) after checking that it answers the request (status, hash, nonce) |
| `POST /api/seal/ots/submit` | submits a hash to the OpenTimestamps calendars and returns their pending answers. The app sends `sha256(sealHash ‖ 16 random bytes)`, not the seal hash itself, and writes the `append(nonce)` → `sha256` step into the `.ots`, so the calendars cannot match the hash with the one sent to the RFC 3161 TSA |
| `POST /api/seal/ots/upgrade` | asks a calendar whether a pending proof has been completed (the calendar URI is length-checked, then must match the registry exactly) |
| `GET /api/seal/btc-header/:height` | returns a Bitcoin block header (80 bytes, hex). It asks both blockstream.info and mempool.space and returns the header only if it hashes to the block hash, meets the proof of work in its own `bits` (and `bits` is no easier than a minimum difficulty for that height, set at about a quarter of the real mainnet difficulty from height 500,000 on, so a forged header costs from seconds (older heights) to minutes (recent heights) of the whole network's hash power instead of 2^32 hashes; older heights rely on the two explorers agreeing), and both explorers answer with the same block. If either explorer fails, it returns an error and the app tries again later. The app checks the proof of work again when it verifies an `.ots` |

Guards (this is the only place that handles foreign responses):

- Only a hash is accepted. The destination comes from the registry in
  `features/version-seal/tsa-registry.ts`; **a URL is never taken from the
  request**.
- HTTPS only, redirects are refused, a timeout (20 s), and a cap on
  response size (64 KB for a timestamp reply, 16 KB for a calendar reply).
- A 15 s minimum interval per authority, queued per authority, with at most
  8 requests waiting per authority (more get `429`; a submit still returns
  the calendars that accepted it), and request bodies
  capped at 4 KB.
- Signatures are verified on the client, with the full seal file and the
  root certificate bundled for that authority.

## 7. Build and runtime stack

Brand artwork is kept as approved PNG sources in `assets/brand/`. Run
`pnpm brand:generate` (`scripts/generate-brand-assets.mjs`) to regenerate
the web logos, social card, PWA and touch icons in `public/`, the manual
icons in `manual/public/`, the desktop icons in `src-tauri/icons/`, and
the Chrome extension icons in `extensions/chrome/icons/`. The README
uses the app icon; the manual selects light or dark logos for its theme.

| Concern | Choice |
|---|---|
| Bundler | Vite 6 (`vite.config.ts`) |
| Type checking | TypeScript via `tsc --noEmit` |
| Tests | Vitest (`pnpm vitest run`) |
| Component dev | Storybook (port 6006) |
| Package manager | pnpm (npm/yarn are not used) |
| State management | React Context + feature-local stores; no global state library |
| Server runtime | Node ≥ 20 via `@hono/node-server` |
| Outbound LLM HTTP | `undici` (MIT, the HTTP client inside Node) as a direct dependency only for its `Agent`: `services/llm-fetch.ts` hands the AI SDK providers a `fetch` that waits up to 30 minutes for response headers and between body chunks. The `Agent` itself lives in the Node.js implementation of the host port (`src/server/host/node.ts`, `host.net.createLongWaitFetch`), so the server core does not import `undici`. Node's default gives up on headers after 300 s, and non-streaming generation on a slow or local model can take longer. The same `fetch` writes one line per call to the sidecar log — `[llm-http] <status> headers after <seconds>s host=<host>`, `still waiting` every 5 minutes, and `failed` / `aborted` with the elapsed time — carrying the host only (no path, query or key), so a long silent run can be told apart afterwards as a stalled call, a slow one, or a retry. For a streaming response (chat) the time is until the first byte only; a stream that stops mid-way is not recorded. Other outbound requests keep Node's defaults |
| Timestamp proofs (seal) | `pkijs` 3.4.0 and `asn1js` 3.0.10 (both BSD-3-Clause, exact versions pinned) build and verify RFC 3161 requests and replies. OpenTimestamps is implemented in `features/version-seal/opentimestamps.ts` (binary proof format, calendar submit / upgrade, Bitcoin header check); the official `opentimestamps` JS library is LGPL-3.0 and is not used |
| Native shell | Tauri v2 (Rust) for desktop |
| Meeting audio capture (desktop) | `pinray` (MIT; ScreenCaptureKit on macOS, WASAPI loopback on Windows) for the system mix, `cpal` (Apache-2.0) for the microphone, `hound` for reading 16 kHz / 16-bit WAV (writing is `resilient_wav.rs`). `rubato` (MIT) resamples non-integer rates such as 44.1 kHz; downmix and the integer-ratio FIR low-pass / decimation are a few dozen lines of Rust in `meeting_audio.rs` |
| Meeting transcription (desktop) | `whisper-rs` (Unlicense; builds whisper.cpp with cmake at compile time — about 40 s on an M-series Mac — Metal feature on macOS, plain CPU on Windows). Models are downloaded at first use with `reqwest` (already in the tree for the updater) and verified with `sha2`; nothing is bundled |
| On-device embeddings (desktop) | `fastembed` (Apache-2.0; ONNX Runtime through `ort`, whose prebuilt library is downloaded by the build script, plus HuggingFace `tokenizers` with its `onig` C regex — built with the same C toolchain whisper.cpp already needs). `src-tauri/src/embedding_models.rs` loads a model lazily, keeps it in memory while it is being used and unloads it after 10 minutes without a call (the next call reloads it in a second or two, nothing is skipped); inputs are cut at 512 tokens, outputs are L2-normalised. The models are not shipped: `bge-m3` (587 MB, 1024 dims, CLS pooling, the default) or `multilingual-e5-small` (135 MB, 384 dims, mean pooling with the `query:` / `passage:` prefixes) — the Xenova q8 ONNX exports — are downloaded once from Hugging Face into `appdata/models/embedding/<name>/` through the same `.part` + SHA-256 downloader as the whisper models (`src-tauri/src/model_download.rs`). The vectors carry the model version `local:<name>-q8` so the embedding store keeps them apart from API-made vectors. Inputs go to the model 8 at a time: ONNX Runtime keeps the peak working memory of one run in its arena until the model is unloaded, and the peak grows with the batch (bge-m3 at 512 tokens: 1.4 GB for 8, 3.2 GB for 32, same speed). `fastembed` is pinned to 5.13.0 (`ort` 2.0.0-rc.11 = ONNX Runtime 1.23.2): from ONNX Runtime 1.24 on, Apple Silicon builds stop releasing intermediate tensors inside a run, and one call with 32 sections took the desktop process past 39 GB (microsoft/onnxruntime#29538); the measurement to repeat before bumping it is in the Crucible repository under `experiments/2026-11-05-embedding-memory-regression/` |
| On-device OCR (desktop) | PP-OCRv6 small (Apache-2.0; text detection + recognition) run on ONNX Runtime from Rust through `ort` (pinned to `=2.0.0-rc.11`, the same ONNX Runtime 1.23.2 as `fastembed`), with `ndarray` for tensors and `anyhow` for errors; no new binary. `src-tauri/src/ocr_engine.rs` does the pre / post-processing and `src-tauri/src/ocr_models.rs` manages the models: one detector + recogniser pair is loaded lazily and unloaded after the same idle time as the embedding models. Images are shrunk to a long side of 1600 px before detection, and decoding has dimension and memory limits. The models are not shipped: `det.onnx` and `rec.onnx` (about 31 MB in total) are downloaded in the background at the first OCR from Hugging Face at commit-pinned URLs, verified with SHA-256 and stored in `appdata/models/ocr/pp-ocrv6-small/` through the same `.part` downloader as the other models (`src-tauri/src/model_download.rs`); the character dictionary is embedded in the binary. On macOS only, the same `ocr_recognize` also asks Apple's Vision framework (`VNRecognizeTextRequest`, accurate level, `ja-JP` / `en-US`) for a second reading through `objc2-vision` (0.3.2, the same `objc2` 0.6 / `objc2-foundation` 0.3 family wry already uses; macOS-only dependency; `src-tauri/src/ocr_vision.rs`), returned as `altText` / `altEngine`. Tauri commands: `ocr_model_status` / `ocr_model_download` / `ocr_model_cancel` / `ocr_model_delete` / `ocr_recognize` (raw image bytes in). Until the models are present, on failure, for unsupported image formats and in the browser build, `src/lib/ocr.ts` reads with the bundled Tesseract.js instead |
| Copilot CLI (optional, downloaded at first use) | The official `github/copilot-cli` release (pinned version), fetched by the Node server with `fetch` and verified with `node:crypto` SHA-256 before it is unpacked under the data directory; nothing is bundled and no dependency is added. Skipped entirely when a working CLI is already installed |
| uv (optional, downloaded when the user asks) | The official `astral-sh/uv` release (pinned version), fetched and verified the same way as the Copilot CLI (shared `services/verified-download.ts`) and unpacked under the data directory; nothing is bundled, nothing is added to `PATH`, and no dependency is added. Used for `uvx` only when the user has none of their own; a machine that never pressed the button makes no request |
| Public-suffix check (server) | `tldts` (MIT, no dependencies) in `services/panel-domains.ts`, used only by the panel server's declaration rules (the old `/mcp-app-sandbox` rules are unchanged): a panel's declared `*.` wildcard is dropped when it sits directly under a public suffix (`*.co.uk`, `*.github.io`). Server-side only, not in the web bundle |
| Code editing (calc formulas) | CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, all MIT) for the calc block's formula box only: line decorations and widgets put each answer at the end of its line, which a textarea cannot do. No language package is used; comments are marked by a small decoration in `src/blocks/calc/source-editor.tsx` |
| Full-text search | MiniSearch (MIT, zero dependencies) as the BM25 core of `features/lexical-search/`; tokenization by the platform's `Intl.Segmenter` — no dictionary shipped, no WASM |
| Diagrams | `mermaid` 12.3.0 (MIT, exact version pinned). It is bundled into a separate file, `assets/mermaid-frame/mermaid-frame-entry-*.js` (about 680 KB plus one chunk per diagram type, about 5 MB for the folder, loaded on demand), built by Vite as `?worker&url` (`worker.format: "es"`). It is loaded into a CSP-restricted same-origin frame only when the first figure is drawn, so it is not part of the first load and not in the service worker's precache (the Web version cannot cache it for offline use, because an `about:blank` frame bypasses the service worker, so offline the figure shows its text). Every call goes through `lib/mermaid-render.ts` with the guards in §6.1 |
| Legacy Office text | Own readers in `src/lib/legacy-office/` (compound file container, BIFF5/BIFF8, Word 97-2003 piece table, PowerPoint persist directory), text only, no dependency, no DOM or Node API, so the web view and the MCP server share them. Considered instead (December 2026): SheetJS (`.xls` only; the npm release 0.18.5 has unfixed advisories and the fixed releases are published outside npm), `word-extractor` (`.doc` only, needs Node's `Buffer`), and no maintained npm package for `.ppt`. The input is untrusted: every read is bounds-checked, sector chains and nesting are capped, output stops at two million characters, and any failure is a `LegacyOfficeError` that leaves the file registered without text |
| Word export | `docx` (MIT, pinned to 9.15.1). BlockNote's official docx exporter (`@blocknote/xl-docx-exporter`) is GPL-3.0 or commercial only, which cannot coexist with Apache-2.0 distribution, so it is not used: blocks are lowered to standard blocks first and the file is assembled in `features/docx-export/`. Custom blocks are lowered through the same registry as the Markdown export (`src/blocks/markdown.ts`). Images are embedded only when the bytes are already local; external URLs are never fetched. Formulas are written as Word equations (OMML): KaTeX, the renderer the editor already uses, parses the LaTeX and emits MathML, and `features/docx-export/mathml-to-omml.ts` maps that to OMML with our own code (the ready-made `mathml2omml` is LGPL-3.0, so it is not used). The decision is per formula and all-or-nothing: if any element has no mapping (matrices, aligned lines, equation numbers, boxes) or KaTeX cannot parse the source, the whole formula falls back to its LaTeX text, so a file never carries a half-converted equation. The library is not part of the initial bundle — it is loaded (dynamic `import()`) when the user exports |
| Printing / PDF | The platform's own print pipeline, no PDF library. A print-only tree is built in `features/pdf-export/print-note.ts` and everything else is hidden by the print section of `app.css`, so the output keeps selectable text and the user gets a preview before saving. The web build calls `window.print()`; the desktop build opens the panel from Rust (`print_webview`, see §4). On an A4 note (`paperSize: "a4"`) the page-break guide lines are worked out by building the same tree off-screen (`.graphium-print-measure`, same width and CSS as the print root) and replaying the browser's page-splitting rules on the measured blocks (`features/paper-mode/measure-print-layout.ts`, `page-breaks.ts`). The rules depend on the engine that prints (`print-engine.ts`): Chromium (web, Windows) uses a 267 mm page and keeps a heading with what follows; WebKit (the macOS desktop app's WKWebView; Safari is detected the same way but was not measured) lays a page out at 1.25 × the A4 sheet (about 744 × 1052 CSS px, because the `@page` margins sit inside `@media print`), ignores `break-after: avoid` on headings, does not split a code block that fits on one page (its box is a flex item of BlockNote's `.bn-block-content`, which is `display: flex`, and WebKit keeps a flex item that fits on one page whole; an `overflow-x: auto` box on its own is split), and ignores `break-inside: avoid` and `break-before: page` on table rows. Tables are split between rows, never moved whole to the next page (print and measure trees drop the flex on table blocks); a row is kept whole unless it is taller than a page; where to break a table on purpose is up to a page break block. `applyPrintPageBreaks` gives the print tree the breaks the engine would not make by itself, from the same calculation as the guides: `break-before: page` on a heading the guides move (Chromium too leaves a heading behind when a table follows it), and on WebKit, where a row is moved to the next page, it splits the table there into two tables with the same fixed column widths, the second one starting a new page (marked `data-print-continued`, so that its first row is not styled as the header row). A page break block (`pageBreak`, DATA_MODEL.md §2.12) gets `break-after: page` in print, and the guides start the next page after it (keeping the next block's top margin, as both engines do after a forced break); the result is drawn by `PageGuides` on the desk (the grey area) to the left and right of the screen sheet, in a layer beside the sheet (it never overlaps the sheet), so nothing is drawn over the text, and it never touches the editor DOM. |

## 8. Source map

Where to look first when you want to change X. This is a **curated map of
the high-traffic areas**, not an exhaustive listing — `src/features/`
holds many more directories than appear here. For the complete picture,
just `ls src/features/` and `ls src/lib/`. The table below covers what
people most often need to find.

| Want to change | Look in |
|---|---|
| Block types or editor behavior | `src/blocks/`, `src/note-app.tsx` |
| Slash menu / inline `@`-link / label UI | `src/blocks/slash-items.ts` (the slash menu's item list, shared by the main editor and the side peek; **New note** is built in `src/features/block-link/new-note-slash-item.ts` instead, because each editor records the link in its own stores), `src/features/block-link/`, `src/features/context-label/`, `src/features/inline-label/` |
| PROV-DM graph generation | `src/features/prov-generator/` |
| Per-note edit history | `src/features/document-provenance/` |
| AI chat & note derivation | `src/features/ai-assistant/` |
| Standalone chat (sidebar, not attached to a note) | `src/features/standalone-chat/` |
| ⌘K palette (note search + ask) | `src/features/composer/` |
| Lexical (BM25) index over notes / Wiki / assets | `src/features/lexical-search/` |
| ⌘F in-document find (highlight matches) | `src/features/document-search/` |
| Knowledge UI and service | `src/features/wiki/` |
| Knowledge pipeline (ingest / atomize / synthesize) | `src/server/services/wiki-*.ts` |
| Inter-note network graph (Cytoscape) | `src/features/network-graph/` |
| Shared graph styling and interaction (all cytoscape views) | `src/features/network-graph/graph-theme.ts` |
| Saved manual graph arrangements (both graph libraries) | `src/features/network-graph/graph-layout.ts`, `use-graph-layout.ts` |
| Storage provider | `src/lib/storage/providers/`, `src/lib/storage/registry.ts` |
| Note JSON shape and migrations | `src/lib/document-types.ts`, `src/lib/document-migration.ts` |
| Index file (note list, schema version) | `src/features/navigation/index-file.ts` |
| Process index (cross-note step graphs, step reuse) | `src/features/network-graph/process-index.ts` |
| Cross-note output references (durable row ids, upstream overlay) | `src/lib/table-row-identity.ts`, `src/features/network-graph/cross-note-flow.ts` |
| Plan note detection (`kind`, and the former reserved "plan" folder for notes saved before v0.154) | `src/features/note-context/reserved-folders.ts` |
| Plan/operation flow graph (plan note → operation notes) | `src/features/network-graph/plan-flow.ts` — planned edges come from the `planned-input` column of the plan note's table; executed edges come from cross-note references. A row that is itself a plan is drawn as one node, and a hand-over between two notes inside that row is left to the child plan's own flow (drawing it here would loop the row back to itself and read as "unplanned"). Which notes sit under a nested plan is read from the index's `knowledge`-layer links (`collectOperationNoteIds`), which is where table rows land; `prov`-layer links are not followed, because the `derivedFromNoteId` link points up to the parent plan and following it would put every sibling row's notes under the child. (Known limit: an in-body mention or citation of another note is also a `knowledge`-layer link, and the index does not say which links are rows.) In Genealogy's "Show steps" diagram (`lineage-flow-builder.ts` `buildProcedureFlow`) every row is an operation at any depth: an open operation is a band (its steps, or the child plan's operations), a closed one is a single card. Top-level rows are always open; a nested operation opens in place ("Open here", `FlowNoteRef.inline`, a key of note ids from the plan) and nests as a band inside its parent's band (`FlowGroup.parent`; `elk-flow-layout.ts` lays out nested compounds, `flow-bands.ts` fits bands innermost first). Hand-overs attach to the innermost visible thing on each side (an open band's output/step, or a closed card); planned lines are drawn between operations of the same plan when no hand-over joins them. Rows that point back to an ancestor plan stay closed. The flow draws one band per table (ELK compound layout; `elk-flow-layout.ts` / `group-flow-node.tsx`) |
| Sharing / Library / Fork | `src/features/sharing/`, `src/lib/storage/shared/` |
| Settings UI (model, profile, fonts) | `src/features/settings/` |
| Slash-template commands (Plan / Run) | `src/features/template/` |
| Skill (prompt template) documents | `src/features/skill/` |
| Reference table (related notes) | `src/features/index-table/` |
| Export (PROV-JSON-LD, bulk export, PDF, Word, DOCX import) | `src/features/prov-export/`, `src/features/export-bundle/`, `src/features/pdf-export/`, `src/features/docx-export/`, `src/features/docx-import/` |
| PROV-JSON-LD of a note / a plan / the facts they need / block plain text / the memo list | `src/features/prov-export/{note-export,plan-export,note-extras,relation-lines}.ts`, `src/features/prov-generator/plain-text.ts`, `src/mcp/captures.ts` (§3.2) |
| Onboarding flow | `src/features/onboarding/` |
| URL-to-PROV / PDF-to-PROV ingestion | `src/features/url-to-prov/`, `src/server/services/prov-ingester.ts` |
| Linked files (materials that point at a file in a registered data place; state check, open / show in folder) | `src/features/linked-files/`, `src/features/settings/DataPlacesSection.tsx`, the `place_*` block in `src-tauri/src/lib.rs` (§4.2; DATA_MODEL.md §6.5) |
| Mobile capture inbox (phone → desktop media) | `src/features/mobile-capture/inbox/` |
| AI conversations as materials (reader, route, bring-in section, preview) | `src/lib/conversation/`, `src/server/services/claude-code-sessions.ts`, `src/server/routes/conversations.ts`, `src/features/conversation-import/`, `src/features/intake/`, `src/features/asset-browser/ConversationPreview.tsx` (§3.4) |
| Web clip (browser extension → URL material + memo) | `extensions/chrome/`, `src/features/web-clip/`, `src/server/routes/clip.ts` |
| Material-science benchmark harness | `tests/benchmark/material-science/` |
| Release notes UI | `src/features/release-notes/` |
| Tauri integration | `src-tauri/src/lib.rs`, `src/lib/menu-events.ts` |
| MCP server (tools an outside agent can call) | `src/mcp/` |
| Landing page | `src/landing/` |

## 9. Compatibility and migrations

Graphium is OSS and shipped to real users, so a few invariants are
treated as load-bearing.

- **Note JSON (`GraphiumDocument`).** New fields go in as `optional`. Renames
  and removals require a migration in `src/lib/document-migration.ts`,
  applied at load time.
- **Index file.** `INDEX_SCHEMA_VERSION` in
  `src/features/navigation/index-file.ts` must be bumped on any
  `NoteIndexEntry` / `GraphiumIndex` shape change. The index is rebuilt
  on version mismatch.
- **Storage providers.** Changes to the `StorageProvider` interface
  (`src/lib/storage/types.ts`) require updates in all three providers
  (`local`, `filesystem`, `server-fs`). Optional methods are preferred
  for additive changes.
- **Pages saved by a newer build.** A page whose `version` is above
  `MAX_DOCUMENT_VERSION` (`src/lib/document-version.ts`) is opened read-only and never written back
  (the providers, the editors, the rebuild paths, sharing and the MCP server
  all check it; `src/lib/document-version-gate.ts`). The app checks the version
  of the note as loaded and the MCP server checks the file on disk; a file
  that a newer build changes after this build opened it is not protected. See
  DATA_MODEL §8, "Notes saved by a newer build". A note is written with
  `version: 7` only when it contains something added after v0.195.0, worked
  out from the content on every write (`stampDocumentVersion`); a note with a
  block type the build does not know opens read-only with "Edit anyway"
  (DATA_MODEL §8, "Version 7" and "Blocks a build does not know").
- **IndexedDB stores.** Schema changes require bumping the DB version
  and writing a `onupgradeneeded` migration in `local.ts`.
- **Tauri commands.** Commands added or renamed in `src-tauri/src/lib.rs`
  must be matched in TypeScript callers; the desktop and web builds share
  the same TS code.

The detailed expectations are written into the project's `CLAUDE.md`
"破壊的変更チェック" section. The data shapes themselves are documented
in [DATA_MODEL.md](./DATA_MODEL.md).

## 10. Known seams (technical debt I am tracking)

Areas where the current architecture works but has visible seams. Listed
so contributors do not mistake these for finished design.

- **Two "provenance" subsystems that share no code abstraction.** See §3.2.
  `prov-generator` (world model) and `document-provenance` (edit log)
  share a name and a directory neighborhood but no common interface. The
  export puts them side by side (the edit log as a `prov:Bundle`, tied to
  the note `Entity` by `graphium:provenanceBundle`), but only there. A
  third "provenance" concept (e.g. Wiki ingest provenance) would make
  this worse. A unifying domain layer is on the roadmap.
- **Wiki pipeline lacks an explicit orchestrator.** See §3.3. The five
  stages are independent services that read and write Wiki files
  directly. There is no event bus, no queue, and no centralized retry
  policy. This is fine at single-user scale but will need an orchestrator
  before adding more stages or supporting larger workloads.
- **Personal storage and shared storage are two separate abstractions.**
  `StorageProvider` (notes) and the content-addressed blob layer (`shared/`)
  have different shapes. Mostly intentional, but it means every feature
  that crosses the boundary (Share, Fork, materialize) has to bridge
  them by hand.
- **Tauri command signatures and TypeScript callers are synced manually.**
  No codegen between `src-tauri/src/lib.rs` and the TS wrappers. Mismatches
  surface only at runtime in the desktop build.
- **No first-class auth on the server.** See §6.1. Acceptable for the
  current deployment shapes (Tauri sidecar, self-hosted behind a proxy)
  but a known gap if the server is ever exposed publicly.
- **A single-call character cap still exists, off to the side of the
  window reader.** See §3.3, "Reading long sources in windows".
  `extractPdfText` returns a PDF's full text uncapped; the Topic router/
  reviser reads it in windows and never hits a length limit. But a
  handful of paths still send a source to the model in one call instead
  of routing through the window reader (`ingestFromPdf`'s Claim-extraction
  call, the PROV ingester's PDF import) — those apply
  `capForSingleCall` (`src/features/wiki/pdf-text-extractor.ts`,
  `SINGLE_CALL_MAX_CHARS = 80,000`) so a very long PDF still gets
  truncated there, with a `[... truncated: read N of M pages]` note
  appended. Whether every one-shot path should eventually move onto the
  window reader instead of capping is open.

---

## See also

- [CONCEPT.md](./CONCEPT.md): the design philosophy
- [DATA_MODEL.md](./DATA_MODEL.md): on-disk file formats and schemas
- [README](../README.md): install and run
