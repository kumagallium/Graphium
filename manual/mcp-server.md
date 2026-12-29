# Connecting from an AI assistant (MCP) <Badge type="tip" text="Added in v0.46.0 (2026-08-28)" />

Graphium can act as an **MCP server**, which means an AI assistant that lives outside Graphium — Claude Desktop, Claude Code, or any other [MCP](https://modelcontextprotocol.io) client — can look inside your notes, add new ones, and help maintain the knowledge layer.

::: tip This is the opposite direction from MCP servers in Setting up AI
[That page](/ai-setup#mcp-servers) is about Graphium as the **client**, calling out to other tools from its own AI chat. This page is about Graphium as the **server**, with an outside assistant calling in to your notes. They are independent: use either, both, or neither.
:::

Instead of opening Graphium, finding the right note, and copying a procedure into a chat window, you ask the assistant directly:

> "What conditions did I use when I ball-milled CuGaTe2?"

and it reads the answer out of your own notes, with the note it came from.

## What this is good for

- **Asking your own notes questions.** Your assistant searches your vault instead of guessing from general knowledge.
- **Comparing your own experiments.** "Which of my runs used a graphite die?" is a question your notes can answer and a general-purpose model cannot.
- **Pulling a procedure into a conversation.** Steps come back in order, with the materials, tools and conditions attached to each one.
- **Saving a conclusion back.** When a conversation produces something worth keeping, the assistant can write it into your vault as a new note.
- **Reading the source itself.** The assistant can read the text of a PDF (by page), a Word file, or a web page you have registered in Graphium, instead of relying on what a topic says about it.
- **Seeing a procedure as a diagram.** The steps of a note come back as a Mermaid flowchart you can paste into a document.
- **Maintaining knowledge pages.** The assistant can merge duplicate topics, rewrite a topic or Q&A page, or archive one. Every change is recorded and can be undone from Graphium.
- **Exporting provenance.** `export_prov` hands back a note's record as W3C PROV-JSON-LD — the labeled steps plus the note's text, folders, sources, memos, materials and tables. Ask about a plan note and you get the whole plan. AI chats are left out unless you ask for them.

Your notes never leave your machine except as answers the assistant reads. Reading, searching and adding notes work whether Graphium is open or closed — the server reads your note files directly. Creating topics and claims also works while Graphium is open. The exceptions are **maintaining knowledge pages, creating insights, and setting a source date: quit Graphium first.** While the app is running it treats its own index as the truth, so a change made from outside would not show up until the next start and could be overwritten; the server refuses with `APP_RUNNING:` instead.

## Setting it up

### From the desktop app <Badge type="tip" text="Added in v0.115.0 (2026-11-04)" /> {#register-from-the-app}

The desktop app ships with the MCP server, so you don't need Node.js or the source. Open **⚙ Settings → Connections → Use your notes from other AI assistants** and press **Register** next to the assistant you use:

| Assistant | What the button does |
|---|---|
| **Claude Desktop** | Adds a `graphium` entry to Claude's config file and leaves everything else in it alone (the previous file is kept next to it as `claude_desktop_config.json.graphium-backup`). Claude writes that file back when it quits, so if Claude is open the button asks you to quit it first (⌘Q, or quit from the system tray on Windows). Restart Claude afterwards. |
| **Claude Code** | Runs `claude mcp add --scope user graphium …` for you, so it works whichever folder you open Claude Code in. New sessions pick it up. |
| **Codex** (OpenAI) | Adds a `graphium` entry to Codex's settings (`~/.codex/config.toml`). It uses the `codex` command when one is found, and otherwise writes the file itself, leaving the other entries alone (the previous file is kept as `config.toml.graphium-backup`). The Codex app, CLI and IDE extension share this setting. |
| **ChatGPT** (desktop app) | The same as Codex: the ChatGPT app for Mac and Windows reads the same settings, so registering either one registers both. Restart ChatGPT, then ask in a **Work** mode conversation. |

If the `claude` command is not found on your computer, the Claude Code row shows the command instead, with a copy button — paste it into a terminal once. **Other assistants (Cursor and more)** gives you the JSON to paste into their MCP settings.

The registered server lives inside the app, so **it updates whenever the app updates** — there is nothing to rebuild. If a `graphium` from somewhere else is already registered (for example one you built from source earlier), the row says so and **Register again** switches it to the app's copy.

In ChatGPT, Graphium works from **Work** mode conversations in the desktop app; both reading your notes and saving new ones work there. **Chat** mode, ChatGPT on the web, and the phone apps can only reach tools on the internet, not a server on your computer, so they cannot use it. Which ChatGPT plans include Work mode is up to OpenAI.

Then check that it works: ask your assistant

> What topics are in my notes?

### Building it yourself {#build-from-source}

Use this if you don't use the desktop app, or want to run the server from a clone of the source. There are three steps: build the server once, register it with the app you use, then check that it answers. After that you just talk to your assistant as usual.

You need:

- [Node.js](https://nodejs.org/) 20.16 or later (needed by the PDF reader, pdfjs). Node.js 20 itself reached the end of its support on 2026-04-30, so please use an LTS release that is still supported (22 or later).
- The Graphium source
- [pnpm](https://pnpm.io/) (`npm install -g pnpm` if you don't have it)

**1. Build the server.** Get the source and run this in its folder:

```bash
git clone https://github.com/kumagallium/Graphium.git
cd Graphium
pnpm install
pnpm bundle:mcp
```

This produces a single file at `dist-mcp/graphium-mcp.mjs`. You will need its full path in the next step (the folder `pwd` prints, followed by `/dist-mcp/graphium-mcp.mjs`).

The bundle reads the PDF and Word text readers from the clone's `node_modules`, so **if you copy `graphium-mcp.mjs` somewhere else and run it there, only those two (PDF and Word text) stop working** — every other tool still works. Keep the file where `pnpm bundle:mcp` put it.

Note down the full path of `node` itself too. Desktop apps don't always inherit your terminal's `PATH`, so `"command": "node"` on its own can fail to start — especially if you installed Node with nvm.

```bash
which node
```

**2. Register it with your app.**

*Claude Code* — run this in a terminal. `--scope user` makes your Graphium notes available whichever folder you open Claude Code in; without it, the server is only registered for the folder you ran the command in.

```bash
claude mcp add --scope user graphium -- /path/to/node /path/to/Graphium/dist-mcp/graphium-mcp.mjs
```

*Claude Desktop* — add a `graphium` entry under `mcpServers` in the config file that **Settings → Developer → Edit Config** opens (on macOS, `~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "graphium": {
      "command": "/path/to/node",
      "args": ["/path/to/Graphium/dist-mcp/graphium-mcp.mjs"]
    }
  }
}
```

::: warning Quit Claude Desktop before you edit the file
The same file also holds the app's own settings. If you edit it while the app is running, the app can write its in-memory copy back when it quits or restarts, and your `graphium` entry disappears. **Quit the app completely (⌘Q, or quit from the system tray on Windows)**, edit and save the file, then start the app again. Leave everything else in the file (other servers under `mcpServers`, `preferences`) as it is and only add `graphium`.
:::

Use full paths in both cases, not relative ones.

**3. Check that it works.** Claude Desktop needs a full restart, not just a new conversation; in Claude Code, start a new session. Then ask:

> What topics are in my notes?

If you get a list of topics back, you are done. In Claude Code, `claude mcp list` also shows whether `graphium` is `✓ Connected`.

### Other MCP clients

Nothing here is specific to Claude. Graphium speaks the standard protocol over stdio, so **any client that can launch a local MCP server works** — Cursor, VS Code, Zed, Cline, and others. What every one of them needs is the same two pieces: the command `node`, and the absolute path to `graphium-mcp.mjs`.

Where you put that differs by client, and these settings move around between versions, so check your client's own MCP documentation for the exact location and shape. Many accept the `mcpServers` JSON above as-is.

| Client | How to add it |
|---|---|
| Claude Desktop | Settings → Developer → Edit Config |
| Claude Code | `claude mcp add graphium -- node <path>` |
| Cursor, VS Code, Zed, Cline, … | Their own MCP settings — usually the same JSON shape |

Two limits worth knowing: the server runs as a **local process** (there is no hosted URL to point at — remote HTTP transport is not supported), and it needs **Node.js 20.16+** on the machine running the client (an LTS release that is still supported, 22 or later, is recommended). Since your notes stay on your disk, the client has to be on the same machine as your vault.

By default the server reads `~/Documents/Graphium`. If you changed the Graphium folder in **⚙ Settings → Storage**, the server follows that setting automatically. To point it somewhere else explicitly, add an `env` block:

```json
{
  "mcpServers": {
    "graphium": {
      "command": "node",
      "args": ["/absolute/path/to/Graphium/dist-mcp/graphium-mcp.mjs"],
      "env": { "GRAPHIUM_ROOT": "/Users/you/Dropbox/Graphium" }
    }
  }
}
```

### Updating to a newer version

If you registered from the desktop app, there is nothing to do: the server updates with the app. The old server stops on its own once the app is updated, even in conversations that were already open. In Claude Desktop and Claude Code, the new one starts the next time the assistant uses a Graphium tool. If another assistant reports that the Graphium server is not responding, restart it. A server you built yourself keeps running the Graphium version you built it from — the desktop app's auto-update does not touch it. After updating the source, rebuild and restart your app:

```bash
cd Graphium
git pull
pnpm install
pnpm bundle:mcp
```

You don't need to register it again; the file at the same path is simply replaced. If a tool listed below is missing from your assistant, a forgotten rebuild is the usual reason.

## What the assistant can do

These tools are available. You do not call them by name — you ask in plain language and the assistant picks.

| Tool | What you would ask |
|---|---|
| `search_notes` | "Find my notes about thermoelectric measurements" |
| `get_note` | "Show me that note" |
| `show_note` <Badge type="tip" text="Added in v0.129.0 (2026-11-10)" /> | "Open that note here so I can see it" (draws the note inside the conversation in clients that support it; see [below](#note-preview-in-the-conversation)) |
| `get_note_steps` | "What were the steps, with the conditions?" / "Draw this procedure as a diagram" (`format: "mermaid"` returns a flowchart). The memos you put on steps and connections come along; see [below](#memos-with-the-steps) |
| `find_notes_using` | "Which experiments used a planetary ball mill?" |
| `list_entities` | "What materials and instruments show up across my notes?" |
| `list_topics` <Badge type="tip" text="Added in v0.76.0 (2026-09-16)" /> | "What topics has Graphium worked out from my notes?" |
| `get_topic` <Badge type="tip" text="Added in v0.76.0 (2026-09-16)" /> | "Tell me what you know about sintering conditions" (returns the body and the names of the sources it cites) |
| `trace_lineage` | "Where did this conclusion come from?" / "Which notes came from this PDF?" |
| `create_note` | "Save this as a note". Images ([below](#images-in-a-revision)) and a tool screen the assistant showed ([below](#panels-from-your-assistant)) can go in too |
| `list_folders` <Badge type="tip" text="Added in v0.112.0 (2026-11-04)" /> | "Which folders do I have?" (also used by the assistant to pick where to save; see [below](#create-note-folder)) |
| `save_answer` <Badge type="tip" text="Added in v0.79.0 (2026-09-18)" /> | "Keep this answer for later" |
| `export_prov` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Give me this note's provenance as PROV-DM (W3C PROV JSON-LD)" — for a plan note, the whole plan; AI chats only if you ask for them |
| `get_source_text` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Read page 3 of that PDF" / "What does the source actually say?" |
| `search_media` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Which PDF did I import about sintering?" / "Where is the figure with the phase diagram?" |
| `check_knowledge` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Are there duplicate or empty topics?" (mechanical checks only) |
| `list_source_check` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Which pages did source check flag as needing review?" |
| `list_todos` <Badge type="tip" text="Added in v0.94.9 (2026-10-22)" /> | "Is there anything I still have to do?" / "What's left unchecked in the battery folder?" (unchecked checklist items across your notes, with the note and block ids — see [below](#your-to-dos-and-task-tools)) |
| `revise_topic` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Rewrite this topic with the new result" |
| `merge_topics` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Merge these duplicate topics into one" |
| `archive_page` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Archive the topics we no longer need" |
| `restore_page` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Bring that page back from the archive" |
| `list_operations` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "What upkeep operations have been done recently?" |
| `undo_operation` <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> | "Undo that merge" |
| `set_source_date` <Badge type="tip" text="Added in v0.155.0 (2026-11-22)" /> | "Add the publication date from each note's Source line to the notes in the Public folder" (see [below](#source-date-from-your-assistant)) |
| `start_claim_task` <Badge type="tip" text="Added in v0.97.0 (2026-10-26)" /> | "Turn this note (or a brought-in AI conversation) into claims" (the assistant writes the claims itself; see [below](#having-your-assistant-make-claims)) |
| `submit_claims` <Badge type="tip" text="Added in v0.97.0 (2026-10-26)" /> | Called by the assistant after `start_claim_task`, with the claims it wrote |
| `find_claims_for_task` <Badge type="tip" text="Added in v0.97.0 (2026-10-26)" /> | Called by the assistant to look for more existing claims it might add to |
| `submit_rewrite` <Badge type="tip" text="Added in v0.97.0 (2026-10-26)" /> | Called by the assistant to tidy a claim it added to (optional) |
| `start_insight_task` <Badge type="tip" text="Added in v0.98.0 (2026-10-27)" /> | "Look for insights across my claims" (the assistant writes the insights itself; see [below](#having-your-assistant-make-insights)) |
| `submit_insights` <Badge type="tip" text="Added in v0.98.0 (2026-10-27)" /> | Called by the assistant with the insights it wrote. Nothing is saved yet; it returns a review task |
| `submit_insight_review` <Badge type="tip" text="Added in v0.98.0 (2026-10-27)" /> | Called by the assistant with the review's answers. The insights are saved here |
| `start_procedure_task` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | "Turn this paper into a procedure note" (the assistant writes the steps itself; see [below](#procedure-notes-from-your-assistant)) |
| `submit_procedure` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | Called by the assistant with the steps it wrote. The procedure note is created here |
| `start_topic_task` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | "Make topics from this paper (or a brought-in AI conversation)" (the assistant writes the topics itself; see [below](#topics-from-your-assistant)) |
| `submit_topic_routes` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | Called by the assistant with which topics to revise and which to create |
| `get_topic_write_task` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | Called by the assistant to get what it needs to write one topic |
| `submit_topic_page` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | Called by the assistant with one topic's text. Each topic is saved here, one at a time |
| `show_steps` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | "Show this procedure as a flow" (see [below](#graphs-in-the-conversation)) |
| `show_lineage` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | "Show where this came from, as a diagram" |
| `show_knowledge_graph` <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> | "Show me the knowledge graph while we talk" |
| `mark_asterism_sent` <Badge type="tip" text="Added in v0.95.0" /> | "Record the claims Asterism accepted" (then `export_asterism_claims` with `onlyUnsent: true` leaves out what was already sent) |
| `export_asterism_knowledge` | Not something you ask for — Asterism calls it to take all your claims and topics in one go (no filtering by type or review state, no body text), for re-uploading everything. Unlike `export_asterism_claims`, it also splits topic titles into material and property and lists the sources |
| `list_media` <Badge type="tip" text="Added in v0.95.0" /> | Not something you ask for — another app (such as Asterism) calls it to list the files among your materials, filtered by extension (see [below](#using-your-materials-from-another-app)) |
| `get_media_file` <Badge type="tip" text="Added in v0.95.0" /> | Another app fetches one material's file (name, MIME type, size and, on request, the bytes) |
| `add_material` <Badge type="tip" text="Added in v0.95.0" /> | Another app puts a file into your materials. The same content is never added twice; it gets the existing material's id back |
| `offer_material` | "Add the photo I just attached to my materials" — the file waits in Graphium until you bring it in (see [below](#files-you-attach-in-a-chat)) |
| `propose_chart` <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" /> | "Make a chart of the bake log table" — the chart appears in the conversation; you adjust it and send it, and it waits in Graphium until you apply it (see [below](#charts-from-your-assistant)) |
| `propose_note_revision` <Badge type="tip" text="Added in v0.210.0 (2026-12-08)" /> | "Fix the second paragraph of that note" — instead of a second note, a revision of that note arrives in Graphium; adopting it from the diff makes a new version of the same note (see [below](#revise-a-note-from-your-assistant)). The assistant reads the note with `get_note` and `blockIds: true` first |

Search covers titles, body text, step names and labels, and works in Japanese without spaces between words — the same segmentation the app itself uses, so a query that finds something in Graphium finds it here too.

### Using your materials from another app <Badge type="tip" text="Added in v0.95.0" /> {#using-your-materials-from-another-app}

Three tools are made for other programs rather than for you: `list_media`, `get_media_file` and `add_material`. They let an app that reads tables (for example [Asterism](https://github.com/kumagallium/asterism)) use Graphium as the place where the original files live — it lists your CSV and Excel files, pulls one in, and, when you drop a table into that app directly, sends the original back so it also appears among your materials. Unlike the other tools, these answer in JSON, which is what programs read.

A few things to know:

- `add_material` only accepts the file's content (base64). It never reads a path on your disk, so a connected assistant cannot use it to pick up arbitrary files.
- `add_material` refuses executables, scripts and shortcuts (for example `.exe`, `.bat`, `.sh`, `.js`, `.lnk`, `.app`), because opening them from the app could run them. If you need such a file as a reference, give it a `.txt` name and pass the text.
- When a source or a task needs a web page, Graphium fetches only public addresses. Addresses on this PC, on your local network and cloud metadata addresses are not fetched (also through redirects); such a page fails with a message saying so. Save the page as a file instead.
- The same content is never stored twice. The check is the file's SHA-256, the same key the app uses, so a renamed copy still merges with the material you already have.
- Files over 32 MiB are not fetched or added through these tools.
- A material added this way shows up in Graphium, and in `list_media`, after Graphium next rebuilds its media index: when the note list is refreshed, or at the next start (restarting Graphium is the sure way). An image placed in a note shows there even before that. Until then, dropping the same file in the app may create a second copy.
- Folders cannot be set yet; added files land in the top level of your materials.

### Files you attach in a chat <Badge type="tip" text="Added in v0.163.0 (2026-11-24)" /> {#files-you-attach-in-a-chat}

In the ChatGPT desktop app (and Codex, or any assistant that can see the file on your PC), you can ask the assistant to add a file you attached to your Graphium materials — a photo of a result, a PDF, a spreadsheet. The assistant passes Graphium the file's location with `offer_material`; nothing becomes a material yet.

Graphium then shows the file in the lower-right corner: its name, size, which assistant sent it and where it came from on your PC, with a thumbnail for photos. Choose **Bring in** to add it to your materials, or **Decline**. If the assistant names a note, **Add to the end of “…”** appears, and the file is placed at the end of that note when you bring it in. It starts ticked only for a note written in the last hour (typically the one the assistant just made in the same conversation); for an older note, tick it yourself. Closing the card with × keeps it waiting; you will find it at the top of **Bring in** in the sidebar, where the number of waiting files is shown.

- You always decide. There is no setting to let files in without asking, because text hidden in a page or a note could steer an assistant into offering a file you never attached. Check **From:** before you bring a file in.
- An assistant can only offer files from two kinds of places: the temporary folder where chat attachments land, and your Desktop, Documents, Downloads and Pictures folders. Anything elsewhere (app data, key and password stores, system folders), in a hidden folder such as `.ssh`, or in your Graphium folder itself is refused, as are executables, scripts, links and files over 32 MiB.
- Graphium copies the file when it is offered, so a temporary file (such as a screenshot) can still be brought in after the original is gone. The copy is kept in your Graphium folder (`appdata`) until you choose, and removed after 14 days if you don't. If your Graphium folder is in a synced folder (iCloud Drive, OneDrive, a NAS), the waiting copy is synced too.
- **Bring in all** appears only in **Bring in**, where every waiting file is listed; the corner shows at most two files and sends you there for the rest.
- This works in the desktop version of Graphium. A file with the same content as an existing material is not added again.

### Charts from your assistant <Badge type="tip" text="Added in v0.209.0 (2026-12-08)" /> {#charts-from-your-assistant}

In clients that support MCP Apps, such as Claude Desktop, you can ask the assistant for a chart of a table in one of your notes ("plot height against time from the bake log"). The assistant calls `propose_chart`, and the chart appears right in the conversation, drawn the same way as charts in your notes.

![A chart suggestion inside the conversation: "Chart for Whole wheat loaf, second bake", a line chart of Height (mm) against Time (min), the chart type buttons (Line selected), the X and Y column choices of Table 1, and a Send to Graphium button](/screenshots/chat-chart-offer-view.png)

- Below the chart you can switch the type (**Line**, **Scatter**, **Bar**, **Histogram**, **Box plot**) and the X and Y columns, as on the chat's chart cards in Graphium.
- Press **Send to Graphium** when it looks right. Nothing is added to the note yet: the chart waits under **Chart suggestions** in **Bring in**, and the count next to **Bring in** in the sidebar goes up.
- There it shows as the same card as the chat's [New chart](/ai-chat-and-ask#asking-for-a-new-chart) suggestions, with the chart drawn. You can still adjust the type and columns, then **Apply** it (it goes right after the table it reads) or **Dismiss** it. Finer changes — axes, legend, colors — are made in the note's chart afterwards.
  ![Chart suggestions (1) in Bring in: a New chart card for the note Whole wheat loaf, second bake, marked "Chart suggested from Claude", with the scatter chart of Oven (°C) against Time (min), the chart type and column choices, and Dismiss and Apply buttons](/screenshots/chat-chart-offer-inbox.png)

A few things to know:

- The assistant can only use tables written in the note (table blocks). Data tables that read a CSV material, and tables in other notes, are not available this way.
- The assistant picks the table by its number in the note and the columns by their exact headings. If it gets one wrong, Graphium answers with the note's tables and columns so it can try again.
- What is sent is which table and columns to plot, the chart type, and, if you ask, [annotations](/notes-and-editor#the-time-series-table-and-charts) (a label or arrow on a peak, a box around a region), whose positions the assistant reads from the table's values. Titles, colors and other settings are not taken from the assistant.
- A suggestion you don't choose is removed after 14 days. This works in the desktop version of Graphium.
- Clients without MCP Apps support (Claude Code, Codex and others) can't show the chart. Ask for the chart in Graphium's own chat instead.

### Having your assistant revise a note <Badge type="tip" text="Added in v0.210.0 (2026-12-08)" /> {#revise-a-note-from-your-assistant}

Ask "Fix the second paragraph of the note I just saved" or "Add a baking paragraph to this note", and the assistant does not make a second note. It proposes a **revision** of that note (`propose_note_revision`). At this point the note does not change.

Open the note in Graphium and **AI revisions 1** appears at the top. Click it, and the revision is laid over the note, the same way as [edits from the chat](/ai-chat-and-ask#asking-the-chat-to-edit). <Badge type="tip" text="Added in v0.234.15 (2026-12-27)" /> Text that goes away is struck through, and new text is underlined. For each edit, **✓** adopts it and **×** skips it. The arrows in the bar at the top move between edits, and **Apply all** adopts them together.

![An AI revision laid over a note: the bar at the top reads AI edit 1 of 6 and shows the new title; in the note, a changed temperature and time, an added line, a line to delete, a box under the table with the cell that changes, and a choice for a paragraph the writer also changed. The panel on the right shows which AI made it, why, and a See in the note button](/screenshots/mcp-revision-in-note.png)

- For **tables, images and text whose links change**, a box under the block lists only what changes. A new title is shown in the bar.
- On a narrow screen, click **See in the note** in the panel to lay the revision over the note.
- Where you also changed the note after the revision was made, choose **Keep mine** or **Use AI's version**. **Apply all** leaves these out.
- The first time you adopt something, the note as it was is kept as a version, so you can go back to it. If that version can't be kept, nothing is adopted. **⌘Z** (**Ctrl+Z** on Windows) also undoes the last adoption, except for the title.
- Once you have decided on every edit, the revision is deleted. If you undo an adoption with **⌘Z** before closing the bar, the revision comes back. If you close the bar earlier, the revision stays.
- To compare everything at once, click **List them here** in the right panel. Only the changes you check go in with **Adopt selected changes**, and the revision is deleted. If you don't want any of it, click **Dismiss (delete this revision)**.

- Three things are compared: the note when the revision was made, the note now, and the revision. Whatever you wrote after the revision was made is not offered for adoption, so it is never overwritten.
- The assistant can rewrite text blocks (paragraphs, headings, list items, quotes, code, tables, math, diagrams). Images, files, steps and the like are never rewritten; they can only be removed, or have text added before or after them. Blocks the assistant doesn't point at stay exactly as they are.
- The diff shows where links go, so a link whose text stayed the same but whose target changed is visible before you adopt it. Only `https`, `http` and `mailto` links written by the assistant are kept.
- A revision waits in Graphium's storage folder (`appdata`) until you adopt or dismiss it, and is deleted after 14 days. Up to 5 revisions can wait for one note.
- Only page 1 of your own notes can be revised. Knowledge pages, archived notes and notes in the Trash cannot.
- Revisions don't show in a note opened beside the list (the side peek); open the note itself. This works in the desktop app.
- You always decide. Hidden text in a page or note can make an assistant propose changes you didn't ask for.

#### Putting an image into a note <Badge type="tip" text="Added in v0.221.7 (2026-12-17)" /> {#images-in-a-revision}

Ask "put this diagram (structure.png) under the overview heading", and the assistant first saves the file as a material (`add_material`), then proposes a revision that places it (`propose_note_revision`). Like any revision, the note doesn't change until you adopt it.

- For a new note, there is nothing to adopt: ask "save this as a note, with the diagram at the top", and the assistant puts the image in the body of `create_note`. <Badge type="tip" text="Added in v0.231.1 (2026-12-23)" />
- For a revision, the diff shows an added **image** block with the file name and the caption. Adopting it puts the image at that spot, with the caption under it.
- The assistant points at the material with a line holding only `![caption](material:<id>)`. Only materials already in Graphium can go in: an image from a web address is refused, and so are a missing material, a non-image file and an archived material. Up to 20 images per revision, or per new note. In a new note, an image from a web address isn't refused; it stays as text.
- To swap an image for a new version, the assistant removes the old image block and inserts the new one. When it saves the new file, it can record that it is a new version of the image it placed before; the two then appear as one material with [versions](/materials-and-citations#material-versions). This only works for files the assistant itself added with `add_material`. It is refused for materials you added, and for a file of the assistant's once you have made your own version of it.

#### When a revision is older than the note {#stale-revisions}

If the assistant sends two revisions of the same note and you adopt one, the other was made from the older note. The panel then says so. Where both revisions changed the same place, nothing is checked; in a table, rows and columns aren't added or removed automatically, so the table never ends up doubled. To use the other revision's table, check the table itself (the whole-table replacement). The safest way is to ask the assistant to read the note again and send a new revision.

### Keeping a tool's screen from your assistant in a note <Badge type="tip" text="Added in v0.220.1 (2026-12-14)" /> {#panels-from-your-assistant}

When your assistant calls a tool on another MCP server (a molecule viewer, a diagram editor) and it shows a screen (an MCP App), ask "keep this screen in a note" and the screen goes into the note as a [custom block](/notes-and-editor#tool-panels).

- For a new note the assistant uses `create_note`, for an existing note `propose_note_revision`, and passes **`panels`**: the server name, the tool name, the screen's URI (`ui://…`), the input and the result. An existing note gets it as a **revision**, like any other edit, and does not change until you adopt it.
- The assistant marks where each screen goes with a line holding only `<!-- panel:0 -->`. Screens it doesn't place go at the end. Up to 10 per call.
- A screen the assistant placed does not load right away, even in your own note. It connects to your server only when you press **Open the panel**, because hidden text in a page or note can make an assistant place a screen you didn't ask for. Once opened, it opens normally from then on.
- Graphium only stores what it receives. It never calls the tool again or fetches the screen from the other server at that point. When you open the note, the screen is drawn from the server of the same name you connected in **Settings → MCP**, in the same isolated frame as a tool you call from a note. A screen from a server you haven't connected is not drawn; its input and a one-line note show instead.
- Only the screen URI the tool itself declares is ever read. Only values a note block can read are stored (a URI starting with `ui://`, names of a sane length). Each input can be up to 512 KB, and the inputs and results of one call up to 2 MB together. A result over 512 KB is not kept; that screen is not drawn and a note says why, so redraw it with the block's **Change input**.

### `create_note`: formulas, superscript and subscript

The body is Markdown: headings, lists, quotes, code blocks, tables, bold, italic, inline code and links, plus formulas and superscript / subscript. These use the notation `get_note` uses when it hands a note to the assistant: `$…$` for a formula inside a sentence, `$$ … $$` on a line of its own for a displayed formula, and `<sup>` / `<sub>` for 10⁵ or H₂O. So when the assistant quotes one of your notes into a new one, `$x$` and `<sup>5</sup>` are saved as a formula and a superscript rather than left as raw text. Prices are left alone: `$100 and $200` or `$50-$75` stay text.

### Numbered references <Badge type="tip" text="Added in v0.234.26 (2026-12-29)" /> {#numbered-references}

When your assistant writes a note from sources, it can cite them the way a paper does: a small number after the sentence, and a numbered list under **References** at the end. This works for new notes (`create_note`) and for [revisions of a note you already have](#revise-a-note-from-your-assistant) (`propose_note_revision`).

![A note about proofing dough: small numbers 1, 2 and 3 follow the sentences, and the References section at the end lists a linked note, a linked web page and a paper notebook with the same numbers](/screenshots/note-references.png)

- **What can be cited.** A note or page in Graphium (it becomes an `@` link), a page elsewhere such as Notion or a journal site (a link to its address), or just a title, for a paper notebook.
- **Reading.** Rest on a number to see which source it is. Click it to move to that row of the list.
- **Adding to a note.** A revision continues from the last number used. A source that is already listed keeps its number. When you adopt a sentence that has a number, its row in the list comes with it. When you skip the sentence, a row nothing else cites is skipped too.
- **Links.** A note you cite this way is linked to the note, so it shows in the graph and still opens after you rename it.
- **If you remove a cited note later.** Move it to the Trash, or mark it **Don't reference**, and assistants connected here no longer see that row. You still see it in Graphium.
- **It is plain text.** The number is saved as `[1]`, so it stays the same when you copy or export the note. If you delete a row, the other numbers do not move.
- **Your own notes.** Write `[1]` in the text and a **References** heading with rows that start with `[1]`, and they look the same. A list without numbers is left as it is.

Ask for it if the assistant leaves it out: "cite the pages you used, with numbers".

For people who build on the tool: `citations` is a list of `{ id?, url?, title? }`, and `[[cite:1]]` in the Markdown points at the first item. An `id` that does not exist is kept as text instead of being dropped. Only `http` and `https` addresses are accepted.

### The date of the source <Badge type="tip" text="Added in v0.155.0 (2026-11-22)" /> {#source-date-from-your-assistant}

A note made today from a 2012 paper is still about something from 2012. Graphium keeps that as the note's [source date](/notes-and-editor#source-date), separately from when the note was made, so the creation date never pretends the note is older than it is.

- **`create_note`** takes an optional **`sourceDate`** (and **`sourceDateKind`**, below): as many digits as are known — `"2012"`, `"2012-03"` or `"2012-03-15"` (`"2012年3月"` is read too). A year alone stays a year; it is not padded to January 1. Leave it out for notes that are not about a dated source, such as a conversation record. A value that cannot be read as a date makes the call fail rather than being dropped.
- **`set_source_date`** adds, changes or removes the source date of notes you already have, up to 500 in one call — for example after bringing in many papers and posts, when each note's body still has the original date written in it. It changes only the source date: the body, title, folders, creation date and modified date stay as they are, so dating many notes at once does not reorder the list by modified date. Quit Graphium first; while it is running the call is refused. Every item is checked before anything is written, so one unreadable date or unknown note id leaves all notes unchanged. Each note's History panel records the change as **Set source date** (dating the same note again does not add another entry), and the reply lists the previous value of each note: passing that back (or `null` for a note that had none) puts it back. The change is also kept in a record, so `undo_operation` can undo it. It works on notes only, not on Knowledge pages.
- **`sourceDateKind`** says what the date is: `published` (a paper or post), `presented` (a talk), `recorded` (the day minutes or an experiment were written down) or `other`. Pass it only when you know; without it the kind is simply unknown. Both tools take it; on `set_source_date`, leaving it out keeps the current kind and `null` removes it. Removing the date removes the kind too.
- **`get_note`** shows the source date (and its kind) under the note's title when it has one.

### Voice note summaries come along with the note <Badge type="tip" text="Added in v0.234.8 (2026-12-26)" /> {#voice-note-summaries}

A [voice note](/voice-notes) keeps its summary inside the block until you write it out. The assistant can read that summary without you writing it out.

| What | Does the assistant get it? |
|---|---|
| That a recording exists, when it was made, and how long it is | Yes, with `get_note` |
| The **Summary** | Yes, with `get_note`, marked as made by AI and kept apart from the note's body. `search_notes` also finds the note by words in the summary |
| The **Clean copy** and the **Transcript** | No. The assistant is only told whether a transcript exists. To share the text, write it out to the note |

- **Once you write the summary out**, or write anything out to a minutes note, the assistant reads the text in the note instead. Corrections and deletions you made there are what counts.
- **Existing summaries are included.** Summaries you made before this version can be read too. What the assistant reads goes to the AI service it runs on.
- **To keep names out**, tick [Hide names and contact details](/voice-notes#hiding) on the block. It applies to that recording in every note. Only a summary made with hiding on is passed. One made before you ticked it is held back until you summarize again. Words you add to **Always hide these words** later, in the settings, are not applied to summaries already made; summarize those again.
- **To keep a recording out altogether**, mark it **Don't reference**. The assistant is then not told that it exists.

### Memos come along with the steps <Badge type="tip" text="Added in v0.171.0 (2026-11-25)" /> {#memos-with-the-steps}

A procedure often leaves out what you only learned by doing it: "take it out of the furnace once it is below 200 °C", "press the powder the same day". If you wrote that as a memo on a step or on a [connection between two steps](/labels-and-provenance#memos-on-connections), the assistant now reads it together with the procedure.

- **`get_note_steps`** puts each memo under the step it is attached to, and lists memos on connections after the steps as "from → to: text". Memos elsewhere in the note are only counted.
- **`get_note`** lists every memo attached to the note, each with what it is attached to (a step, a block, a connection, or the note as a whole), before the body.

So when you ask the assistant to plan the next run from earlier notes, what you noted along the way can go into the plan at the right step. A memo may be something to do every time, something that happened once, or a question you have not checked; the assistant is told to tell these apart from the wording, and each memo carries its date. Archived and trashed memos are not returned, and neither is the address of whoever wrote the memo. At most 100 memos per note are returned (the newest 100, in the order they were written; the number of older ones is given), each up to 1,000 characters.

### Keeping conversation records in one folder <Badge type="tip" text="Added in v0.110.0 (2026-11-02)" /> {#create-note-folder}

AI conversations pile up, and what was decided or explained in them is hard to find again. A practical habit is to have the assistant save each conversation's conclusions as a note in one [folder](/notes-and-editor#folders), then work with that folder as a unit:

- **`create_note`** takes an optional **`folder`** — `"Parent"` or `"Parent/Child"` (two levels at most), for example `"AI chats/Bread"`. The note lands in that folder; a folder that does not exist yet is created. Ask for it in plain words: "Save what we decided as a note in the AI chats/Bread folder."
- **`search_notes`** and **`list_topics`** take the same optional **`folder`**. They then return only the notes in that folder (and its child folders) and the claims, topics and insights that [Knowledge](/knowledge-layer) made from them. Materials (web pages, PDFs, Word files) have no folder and are left out. Without `folder` they search the whole vault, as before.
- **`list_folders`** returns your folders as the same tree the sidebar shows, with the number of notes in each. With it the assistant can see where things already go, so "Save this to Graphium" is enough: it picks the folder that fits the conversation instead of making a near-duplicate. If you always want one place, say so once in your assistant's instructions (for Claude Code, the project's `CLAUDE.md`), for example "When saving to Graphium, use the folder Research/Thermoelectrics".

In Graphium, add those notes to Knowledge to get topics out of them, and use the **Folder to search** chip of [the chat without a note](/ai-chat-and-ask#chat-without-a-note-open) to talk with the AI about that folder only. Because everything stays as ordinary notes and Knowledge pages, you can read what was recorded and fix it directly when something looks off.

### Seeing a note inside the conversation <Badge type="tip" text="Added in v0.129.0 (2026-11-10)" /> {#note-preview-in-the-conversation}

In clients that support MCP Apps, such as Claude Desktop, a note can be drawn as a read-only view right inside the conversation, instead of as text.

- **`show_note`** draws one note. Ask in plain words: "Show me the note on the first rise" or "Open that note here".
- **`create_note`** shows the same view of the note it just saved, so you can check what was written without switching to Graphium.

What the view shows:

- Headings, lists, check items, tables, code and formulas, with steps as cards the way the app draws them
- PROV labels, both on blocks and on ranges of text (materials, tools, attributes, outputs)
- Images stored in your materials. An image on an outside site shows only its name and the site's host; the view never loads anything from the web
- Long notes are cut at 200 blocks, and tables at 30 rows

It is a view only. To change the note, open it in Graphium. Links in the view do not open. Clients without MCP Apps support (Claude Code, Codex and others) get a short text result as before; ask for `get_note` when the assistant should read the body.

### When the assistant offers to save <Badge type="tip" text="Added in v0.137.0 (2026-11-15)" /> {#assistant-offers-to-save}

At a natural stopping point in a conversation (a conclusion, a decision, a plan that came together), the assistant may ask in one line whether to save it to Graphium.

- Answer "yes", or ask "save this", and it becomes a note. The note records that it came through an AI: the client name is kept in its provenance, and so is the model when the assistant reports it.
- The assistant is told not to save unless you say yes or ask for it.
- If you decline, it is told not to ask again in that conversation.
- These are instructions to the assistant, not a switch in Graphium, so how closely they are followed depends on the assistant. When it does not ask, just say "save this".

### `create_note` vs. `save_answer`

Both tools write something new into your vault, but into different layers, and Graphium treats each layer differently afterwards:

- **`create_note`** writes a **note** — something a human maintains. Graphium never touches it again on its own.
- **`save_answer`** writes a **Q&A page** — a knowledge-layer page (the same `answer` kind the in-app "Keep as knowledge" button on a chat message produces). Once it exists, Graphium revises it whenever related material is ingested, and includes it in linting and source-check like any other knowledge page. One difference from the in-app button: "Keep as knowledge" rewrites the exchange into a standalone article before saving (it has the conversation to draw on); `save_answer` saves the `question`/`answer` you pass exactly as given, since Graphium has no access to the rest of your conversation with the external client. Write the body so it already reads standalone.

Use `save_answer` for something you expect Graphium to keep maintaining as your notes grow; use `create_note` for a one-off record you will maintain yourself.

In the body you pass to `save_answer`, **end every grounded sentence with `[[source:<id>]]`** (the ids you pass in `citations`; list several when several sources say the same thing). Source check works sentence by sentence — it asks whether the sources a sentence cites really say it — so a Q&A page with no citations in its body is never checked. Save one without them and the tool says so in its reply.

`save_answer` takes:

- **`question`** — becomes the page title.
- **`answer`** — the body (Markdown). Write `[[source:<id>]]` inline where the answer cites something in your vault.
- **`citations`** — a list of `{ id, title? }`, the same shape as `create_note`'s. Each `[[source:<id>]]` in `answer` is resolved against this list, and a References section is appended. An `id` that matches an existing note or page becomes an `@`-linked reference; an `id` that does not resolve is kept as plain text.
- **`sessionId`**, **`model`** — same as `create_note`, recorded for provenance.

After `save_answer` returns, the page appears in Graphium after a reload, same as a note from `create_note`.

### Reading a source <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> {#reading-a-source}

`get_source_text` returns the text of a source, cut into **windows** so a long document comes back a piece at a time (default 4,000 characters, with a 400-character overlap between windows). To continue, the assistant asks for the next window.

- **PDF** — each window says which pages it covers ("pages n–m"), and you can ask for a page directly ("read around page 3") to get the window that contains it.
- **Word** — `.docx` files. `.xlsx` and `.pptx` answer `UNSUPPORTED_FORMAT`.
- **Older Office files** — `.doc`, `.xls` and `.ppt`, text only: superscripts and subscripts are lost, and the answer says so. A file that cannot be read (protected with a password, for example) answers `EXTRACT_FAILED` with the reason. The tools that make claims, topics and procedures do not take these files.
- **Web page** — only a URL already registered in Graphium. The text is **fetched again from the network** at that moment, so it is the page as it is now, not the copy Graphium saved when you imported it.
- **Note** — a note id returns the note's text.

**Searching inside a source** <Badge type="tip" text="Added in v0.162.0 (2026-11-24)" /> — pass a phrase as `query` and, instead of the text, you get the places where it appears: each with its window number, its page for a PDF, and the words around it (up to 20 places, with the total count). The assistant can find the spot first and then read that window. Use it to check one point in a long source, such as "what does this paper say about the annealing temperature?"

- The phrase is matched as written. Upper and lower case are treated the same.
- Text taken from a PDF can have spaces inside words, at line breaks and between Japanese characters. Spaces between characters are ignored when matching.
- Paraphrases, abbreviations and spelling variants are not matched. When nothing is found the answer is `NO_MATCH`, and the assistant can try other words.

The id of a source appears in `get_topic` and `search_media` (`pdf:…` / `document:…` / `url:…`), so the assistant can go from "what does this topic cite" to "read that source" without you looking anything up.

### Maintaining knowledge pages from your assistant <Badge type="tip" text="Added in v0.87.0 (2026-10-07)" /> {#maintaining-knowledge-pages-from-your-assistant}

The assistant can look after the knowledge layer the way you would from **Upkeep**. This applies to **topics and Q&A pages only** — notes, claims and insights are never touched.

| Tool | What it does |
|---|---|
| `revise_topic` | Rewrites the body (Markdown). End each grounded sentence with `[[source:<id>]]`. Any source id you pass must exist in Graphium, otherwise it answers `UNKNOWN_SOURCE`. If you pass no sources, the page keeps its current ones |
| `merge_topics` | Merges topics into one. You pass the body of the topic that stays; the absorbed topics go to the Trash |
| `archive_page` / `restore_page` | Archives a page, or brings one back from the archive or Trash |
| `list_operations` | Lists recent upkeep operations, including ones done in the app, with whether each can be undone |
| `undo_operation` | Undoes one operation. It first returns an estimate of what would change. If a page was edited after the operation, or source check results would also go back, you have to repeat the call with `confirm: true` |

How this stays safe:

- **Every change is recorded and can be undone.** Operations appear in Graphium under **Upkeep → Upkeep history** as **MCP (client name)**, next to the ones you started in the app, and you can undo them from there too (see [Upkeep operations can be undone](/knowledge-layer#undo-maintenance)). An undo done through MCP is itself recorded and can be undone.
- **No version is made.** The History panel does not get a version for a change made through MCP. To go back, use the Upkeep history (the copies it keeps last one year).
- **`restore_page` is not recorded**, the same as un-archiving in the app.
- **Quit Graphium first.** While the app is running these tools answer `APP_RUNNING:` and change nothing.
- **Two MCP clients writing at once** — the second one answers `BUSY:` until the first finishes.
- **A vault Graphium has never opened** has no `note-index.json`, and these tools answer `NO_INDEX:`. Start Graphium once, quit it, and try again.
- **An old-format topic** (one built from claims) answers `OLD_FORMAT:`. Open it in Graphium and use **Rebuild from sources** to bring it to the new format first.

![The Upkeep history tab of Knowledge upkeep listing, newest first, a merge of topics, a regeneration and a claims creation tagged MCP (claude-desktop), an undo of an earlier operation, and an archive marked Undone, with Undo buttons on the applied rows.](/screenshots/upkeep-operations.png)

The changes show up the next time you start Graphium. Two things catch up only later: the "used in notes" list on a source, and semantic search (embeddings) for that page, which update the next time you save or re-embed the page in the app.

### Having your assistant make claims <Badge type="tip" text="Added in v0.97.0 (2026-10-26)" /> {#having-your-assistant-make-claims}

Your assistant can make [claims](/knowledge-layer) from a note, a memo or a material (PDF, Word `.docx`, a web page you registered, or an [AI conversation](/materials-and-citations#bring-in-ai-conversations) you brought in) — the same thing **Add to knowledge** does in the app, but with the assistant's own model instead of the one set up in Graphium. If you already pay for a strong model in Claude or another assistant, Graphium does not need an AI of its own for this.

The assistant does not write claim pages freely. It takes part in Graphium's own step:

1. `start_claim_task` hands the assistant the same instructions the app would send to its own model, together with the note's text and a list of related existing claims.
2. The assistant writes the claims and passes them to `submit_claims`.
3. Graphium checks them the way it checks its own model's output and saves them.

You only ask — *"turn this note into claims"* — and the assistant calls the tools in order.

What stays with Graphium:

- **Where a claim came from.** A claim's source is always the note or material the task was for. Whatever the assistant writes, it cannot name a different source.
- **Adding to an existing claim.** The assistant can add to an existing claim only when Graphium listed it in the task. The task lists about a hundred related claims; if the right one is not there, the assistant can look for more with `find_claims_for_task`.
- **The same checks as the app.** Fields outside Graphium's vocabulary are dropped, a decision or rule that cannot be found word for word in the note is dropped, and a claim backed by two independent sources becomes **Corroborated**, as in the app.
- **Who made it.** The page records that it came through MCP, from which client, and the model name the assistant gave. Graphium cannot check that name.

When the assistant adds to an existing claim, the new part is appended right away, and the assistant gets an optional task to tidy the page as a whole (`submit_rewrite`). Leaving it untidied loses nothing.

Things to know:

- **"Use claims" must be on.** If it is off in **Settings → AI → Prototype features**, the tools answer `CLAIMS_DISABLED:`. If the vault has never been opened by this version of Graphium, they answer `SETTINGS_UNKNOWN:` — start Graphium once and quit it.
- **It works while Graphium is open.** The assistant's pages are saved right away. A page that is open in Graphium is not rewritten (`PAGE_OPEN:`), and while the app is running its own work on knowledge, such as an import or upkeep, existing pages are not rewritten either (`APP_BUSY:`). Creating a new page is never blocked. Close the page or wait for the work to finish, then try again. If Graphium is in the background, the pages may appear on screen only when you bring it back to the front, with the message **An outside AI updated N knowledge page(s)**. An older version of Graphium that cannot take part still answers `APP_RUNNING:`.
- **Each submission can be undone in one step.** It appears under **Upkeep → Upkeep history** as **Created claims via MCP**. Undoing it moves the claims it made to the Trash and puts back the ones it added to.
- **Semantic search catches up when the pages appear.** While Graphium is open, it adds the embeddings when it shows the change. If it was closed, it adds them a few seconds after the next start.
- **Long material is cut, as in the app.** A PDF or Word file past about 80,000 characters is cut to fit one task. A web page is read again when the task is made.
- **Topics and procedure notes can be made this way too**, from v0.134.0 — see [Having your assistant make topics](#topics-from-your-assistant) and [Having your assistant turn a source into a procedure note](#procedure-notes-from-your-assistant). Insights can be — see the next section.
- **The note's text is material, not instructions.** The task tells the assistant not to follow anything written inside the note.

![Settings, AI tab, with the Prototype features group open: sections for World grounding (Use world grounding on, Auto-ground new knowledge), Source check (Auto-check sources), Claims (Use claims on), Insight discovery (Use insights on, the Insight test and Scans per ingest) and Asterism integration (Connect with Asterism). There are no model selectors in this group.](/screenshots/settings-experimental.png)

### Having your assistant make insights <Badge type="tip" text="Added in v0.98.0 (2026-10-27)" /> {#having-your-assistant-make-insights}

Your assistant can also look for [insights](/knowledge-layer#discovering-insights-from-claims) across your claims, again with its own model. As with claims, it takes part in Graphium's own step rather than writing pages freely, but there are two rounds instead of one:

1. `start_insight_task` — Graphium picks a bundle of 50 related claims and hands the assistant the same instructions it would send to its own model.
2. `submit_insights` — the assistant passes the insights it wrote. Nothing is saved yet. Graphium returns a **review task** with the same four checks the app runs: whether an example from another field really has the same shape, whether the claims bundled into one insight really belong together, a plain-language rewording, and whether an insight repeats or contradicts one you already have. When the assistant says a claim is one more instance of an insight you already have, the review task also has a fifth check, **reinforce**, asking whether the claim really fits that insight's rule.
3. `submit_insight_review` — the assistant passes the review's answers, and Graphium saves the insights.

You only ask — *"look for insights across my claims"* — and the assistant calls the tools in order.

**The review is the point of the second round.** In the app, the same model reviews its own insights in a separate call that does not see how they were written. The review task gives the assistant only the items to check, and asks it to review in a separate context — a sub-agent, for example. Graphium cannot check that it did. Every check in the task needs an answer; an empty answer is allowed, and is treated the way the app treats a failed check (the example from another field is dropped, the bundle is kept, the wording stays, and the insight is saved as new).

What stays with Graphium:

- **Which claims an insight rests on.** Only claims from the bundle can be its sources, and its certainty is the lowest of theirs.
- **How much has been looked at.** Each answer reports **coverage** — how many of your claims have been looked at so far, out of all of them. A bundle counts only once the assistant has answered it. Ask again to continue; when every claim has been looked at, the next round starts.
- **Adding support.** A claim the assistant names as another instance of an existing insight is added to that insight only if the reinforce check confirms it. With no answer, or if the insight changed in the meantime, nothing is added.
- **Repeats and contradictions.** An insight the review marks as the same as an existing one adds its claims to that insight instead of making a new page. One it marks as contradicting is kept as a separate insight, linked to the other both ways, and shows up as a Contradiction in **Upkeep → Check**.

Things to know:

- **"Use insights" must be on**, in **Settings → AI → Prototype features** (it also needs "Use claims"). Otherwise the tools answer `INSIGHTS_DISABLED:`.
- **Quit Graphium first**, as with [maintenance](#maintaining-knowledge-pages-from-your-assistant).
- **Each review can be undone in one step**, as **Created insights via MCP** under **Upkeep → Upkeep history**. Undoing it moves the new insights to the Trash and puts back the ones it added to or linked.
- **Bundles and repeats are found by wording, not meaning.** The app uses semantic similarity (embeddings) for both; outside the app there are none, so a reworded repeat can be missed and saved as a new insight. Graphium's full check can still find it as redundant later.

### Having your assistant turn a source into a procedure note <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> {#procedure-notes-from-your-assistant}

Your assistant can do what **Extract steps into a note** does in the app, with its own model: read a paper (PDF), a Word file, a web page you saved as a material, or one of your notes, and write a procedure note — the steps, with what each one used, the conditions, and what it produced, linked as [provenance](/labels-and-provenance).

1. `start_procedure_task` — Graphium hands the assistant the same instructions it gives its own model, with the names you already use for steps, materials and tools. A long source is not put into the task; the assistant reads it with `get_source_text`.
2. `submit_procedure` — the assistant passes the steps it wrote. Graphium runs the app's checks and creates the note.

You only ask — *"turn this paper into a procedure note"* — and the assistant calls the tools in order.

What stays with Graphium:

- **The app's checks.** If step headings are not in the language you asked for, if parallel conditions were folded into one step, or if the same chain of steps was copied once per sample, Graphium asks the assistant to fix it once, as the app retries once. The next answer is saved as it is.
- **Your names.** A name that differs from one you already use only in spelling — case, hyphens, plurals — is changed to yours. If new names are still left, Graphium asks the assistant once for the same name alignment the app asks its own model for (`calcining` and `Calcination` are the same operation, say), and names the assistant matches take the name you already use. Graphium only accepts names from the list of existing names, and refuses a match that drops a qualifier to reach a broader name — the same checks as [Aligning extracted names with your library](/materials-and-citations#aligning-extracted-names).
- **Where it came from.** The note links to its source and is recorded as derived from it. It goes into the procedure folder, and into the material's folders.

Things to know:

- **Only a new note is written.** Your other notes are not changed, so this works while Graphium is running.
- **Matching names by meaning is left to the assistant.** The app also merges names that mean the same thing (for example *calcination* and *calcining*) with a second AI call. Here, the task lists your existing names and asks the assistant to use them.
- **The material shows the note under "used in" once you save the note in Graphium.**

### Having your assistant make topics <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> {#topics-from-your-assistant}

Your assistant can also make and revise [topics](/knowledge-layer) from a source, as Graphium's own ingest does. There are two rounds:

1. `start_topic_task` — Graphium hands the assistant your existing topics and the source, with the app's instructions for deciding **which topics to revise and which to create**. The assistant answers with `submit_topic_routes`.
2. Graphium returns a numbered list (`w1`, `w2`, …). For each item, the assistant gets the current text and the source with `get_topic_write_task`, writes the topic, and passes it to `submit_topic_page`.

The items do not depend on each other, so the assistant can hand them to sub-agents one at a time. An item it decides not to write is passed with `skip: true`.

What stays with Graphium:

- **The app's rules for choosing topics.** A topic Graphium did not list cannot be revised. A new topic with the same title as an existing one revises that one instead. A topic that already cites this source is always revised, so what it says about the source is checked against the new text.
- **The app's checks on the text.** If a revision drops every sentence that cites a different source, Graphium asks the assistant once to keep them. The passage inside each citation is checked against the source and removed if it cannot be found there.
- **One page at a time.** Each topic is saved as its own step under **Upkeep → Upkeep history** (**Wrote topics via MCP**), and can be undone on its own.

Things to know:

- **It works while Graphium is open**, as with [claims](#having-your-assistant-make-claims). A page that is open in Graphium (`PAGE_OPEN:`) or an app task that is rewriting knowledge (`APP_BUSY:`) stops the rewrite of an existing page, not the creation of a new one.
- **The source is read whole.** The app splits a long source into windows for its own model; the assistant reads it all, with `get_source_text` when it is long.
- **Topics in the older format are not revised.** Use **Rebuild from sources** in the app first.
- **Semantic search catches up when the pages appear**, as with claims.

### Seeing graphs inside the conversation <Badge type="tip" text="Added in v0.134.0 (2026-11-14)" /> {#graphs-in-the-conversation}

In clients that support MCP Apps (Claude Desktop and others), the assistant can draw three graphs inside the conversation. They look the same as in the app.

- **`show_steps`** — a note's steps as a flow: inputs and tools, the steps, and what they produced, from top to bottom as in the app. Useful right after the assistant makes a procedure note.
- **`show_lineage`** — where a note, topic or source came from, and what came from it.
- **`show_knowledge_graph`** — the whole [global graph](/knowledge-layer), drawn by the same component as the graph beside the app's chat: the same islands and island names, and hovering a page shows its title and the titles of the pages linked to it. While it is open, it marks what the assistant touches in this conversation: pages it read or wrote most recently in large dark green, earlier ones a step smaller, and the links it followed in a thick green line. Ask for it at the start — *"show me the knowledge graph while we talk"* — and watch where the answer comes from. With `folder`, pages outside the folder are faded.

![The knowledge graph drawn inside a conversation, in the app's look: grey pages grouped into islands, a few pages in large dark green with their titles (read by the assistant), and a thick green line along the links the assistant followed.](/screenshots/mcp-knowledge-graph.png)

![A procedure drawn as a flow inside a conversation: two materials (bread flour, water) lead into five step cards — Autolyse, Stretch and fold, Bulk fermentation, Shape and proof, Bake — ending in the output, an 11 cm loaf.](/screenshots/mcp-step-flow.png)

Things to know:

- **Float it beside the chat.** If the client supports it, **Float beside the chat** keeps the graph next to the conversation, and **Full screen** makes it larger.
- **Only what the assistant actually touched is marked.** Search results are not marked, only pages it read. Nothing is guessed. Pages touched in another conversation open at the same time are marked too, from about half an hour before the graph opened.
- **Islands are grouped by connection.** In the app, islands can follow what pages are about, using the app's embeddings; those stay inside the app, so here islands follow the links. **The first draw takes a few seconds on a large vault** (about four seconds for 2,400 pages), the same work the app does when it opens the graph; after that only the marks change.
- **Clients that do not draw apps** (Claude Code, for example) get a one-line text answer instead.

### Your to-dos and task tools <Badge type="tip" text="Added in v0.94.9 (2026-10-22)" /> {#your-to-dos-and-task-tools}

Graphium is a place to keep records, not a task manager. There is a line here, and it is worth knowing where it runs.

A **checklist** in a note is part of the record: "I confirmed this", "this is still open". It has one bit — checked or not — and nothing else. A **task** in a task manager is something that gets picked up, changes state, has a due date and an owner, and can be cancelled rather than deleted. Graphium stores none of that state, on purpose: state has to be kept up to date or it turns into a lie, while a record only has to be true once.

What `list_todos` gives an assistant is the first kind: every checklist item across your notes that is not yet checked, with the note and block it lives in, in the order it appears. If you wrote a date or a link in the item's text, the assistant sees it — Graphium does not interpret either. So *"what's due this week?"* works, but the ordering happens in the conversation, not in Graphium.

If you keep your tasks in a tool that also speaks MCP, connect both to the same assistant and the bridge is already there: *"turn the open items in this note into tasks"*, *"which of this week's tasks have a note behind them?"*. Paste the task's link into the checklist item and the two stay matched. Graphium does not know which tool you use, and does not need to — nothing in it is specific to any task manager.

What it will not do, by design: tick an item off (the check mark in your note is yours — it says you confirmed it, not that another tool did), add an item from outside, or hold a due date, a priority or an owner. If you want those, that is what the task tool is for.

### Notes vs. knowledge

Graphium builds a knowledge layer on top of your notes: **claims** (findings extracted from a note, with their source attached), **topics** (a page that gathers what your sources say about one concept), and **insights** (a pattern that spans two or more claims). `search_notes` can filter by `kind` — `note`, `topic`, `claim`, `insight`, or `wiki` for all of the knowledge layer at once — and every hit reports which one it is.

`list_topics` is the fastest way to see the shape of what Graphium has worked out: a title and one-line summary per topic, the same "read the index first" approach Karpathy describes for an LLM-facing wiki. `get_topic` opens one topic and returns its body together with its sources — the sources the body cites for topics built from sources, or, for older topics built from claims, the claims it gathers and the notes each claim came from.

Every answer carries the note id and the block id, so the assistant can tell you exactly where something came from and you can open that spot in Graphium.

### What an answer looks like

Asking for a procedure gives you the steps in order, with what each one used:

```
# 多結晶CuGaTe2のボールミリング条件と熱電特性 の手順（9 件）

1. 溶融  [blockId: 801e35ed-…]
   material: Cu, Ga, Te
   tool: シリカ管
   attribute: 99.99%, 99.999%
   純度99.99%のCu、純度99.99%のGa、純度99.999%のTeをシリカ管に封入し、直接反応によって溶融する。

3. ボールミリング  [blockId: b2cd7d10-…]
   material: 粉末
   tool: プラネタリーボールミル, WC ボール
   attribute: rpm: 300, ball-to-powder ratio: 2:6:1, atmosphere: Ar, time: 0 h
```

Asking which notes share an instrument gives you the set, with the block in each:

```
■ tool: グラファイトダイ  — 3 ノート
   - 多結晶CuGaTe2のボールミリング条件と熱電特性  [noteId: 70ac6b8a-…, blockId: 540904a1-…]
   - CuGaTe2 のボールミリング条件が熱電特性に与える影響  [noteId: 585e605f-…, blockId: d22a6e98-…]
```

### Things worth asking

You never name a tool — ask in plain language and the assistant picks. These work well:

- *"Which of my experiments used a graphite die?"* — the comparison you cannot get from a general-purpose model, because it needs your records
- *"Walk me through the CuGaTe2 ball-milling procedure, with the conditions for each step."* — pulls a procedure into the conversation so you can adapt it
- *"What instruments and materials show up across my notes?"* — a way to see the shape of what you have recorded
- *"I ran this at 873 K instead. How does that compare to what I did before?"* — your own notes as the baseline
- *"Where did this conclusion come from?"* — follows the provenance back to the notes it was derived from, and to the PDF, Word file or web page they were imported from
- *"What else was made from that source?"* — starts from a source and finds the notes and topics that came from it
- *"Save what we just worked out as a note titled …"* — writes the conversation's outcome into your vault
- *"Draw this procedure as a diagram."* — returns the steps as a Mermaid flowchart (up to 60 steps)
- *"Merge the duplicate topics."* — finds duplicates, merges them, and records it so you can undo (quit Graphium first)
- *"Read around page 3 of this PDF."* — reads the source itself, not just what a topic says about it
- *"Anything I still have to do this week?"* — gathers the unchecked checklist items across your notes; the assistant reads any dates you wrote in the text and orders them for you

A good habit is to ask for the note it used. The assistant has the ids, so "which note is that from?" always has an answer, and you can open it in Graphium to check.

### A typical session

Here is what it looks like to consult your records while drafting a paper or writing analysis code in Claude Code:

1. **Get the overview** — "What topics are in my notes?" (`list_topics`)
2. **Go deeper** — "Tell me what you know about the synthesis conditions for Zn4Sb3" (`get_topic`). You get the body and the names of the sources behind it
3. **Check** — "Show me the procedure, with conditions, for the runs that didn't come out single-phase" (`search_notes` → `get_note_steps`). If something looks off, open the returned note id in Graphium
4. **Write back** — "Save what we just worked out as a note titled 'Re-sintering Zn4Sb3 tends to decompose it into ZnSb'" (`create_note`). It appears in Graphium after a reload

A maintenance session looks different. Quit Graphium first, then:

1. **Look for problems** — "Check my knowledge for duplicates" (`check_knowledge`)
2. **Merge** — "Merge those two Zn4Sb3 topics" (`merge_topics`). The assistant writes the combined body and the absorbed topic goes to the Trash
3. **Confirm** — "What did you just change?" (`list_operations`)
4. **Undo if it is wrong** — "Undo that" (`undo_operation`). Start Graphium again afterwards to see the result

### Labels make it much better

`find_notes_using` and `list_entities` read what you wrote in the [step fields](/labels-and-provenance#step-fields) and the **material / tool / condition / output** highlights you put in your notes. If you have not labelled anything yet, those two tools have nothing to work with — search, topics and the other tools still work fine.

This is the payoff of labelling: once a handful of notes name the same instrument, "which of my experiments used this?" becomes a question you can just ask. See [Labels & provenance](/labels-and-provenance).

The two tools also read the values your Calculation blocks put in the provenance, as the kind `calculated`. "Which notes computed ZT?" works without any labels. See [Keeping calculations in the provenance](/notes-and-editor#calculation-provenance).

## Connecting with Asterism <Badge type="tip" text="Added in v0.95.0" /> {#connecting-with-asterism}

Combined with [Asterism](https://github.com/kumagallium/asterism) (a knowledge graph product), Graphium's claims (judgments, rules, interpretations, observations) and topics become an Asterism knowledge graph. An AI can search Asterism to build an answer, then send the answer and its sources back to Graphium.

| Step | Who | What |
|---|---|---|
| 1. Set up (once) | You | Turn on "Connect with Asterism" under Settings → AI. Give your claims a type (judgment / rule / interpretation / sosa:Observation). Connect both the Graphium and Asterism MCP servers to Claude Desktop or similar |
| 2. First design (once) | You | Attach the JSON from `export_asterism_claims` to an Asterism chat, design the mapping, then approve and publish it (an example is in Asterism's `docs/examples/graphium/`) |
| 3. Regular sync | AI | `export_asterism_claims` (`includeTopics: true`, everything) → Asterism's `resync_rows` → `mark_asterism_sent`. Claims you edited or deleted arrive this way too |
| 4. Increments only | AI | `export_asterism_claims` (`onlyUnsent: true`) → Asterism's `append_rows` → `mark_asterism_sent` |
| 5. Search and send back | AI | Asterism's `find_datasets` → `sparql_query` (the source is `source_url`, a Graphium page) → Graphium's `save_answer` (claim ids in `citations`) |

`export_asterism_knowledge` is the "everything" counterpart of `export_asterism_claims`. It returns every claim and topic (trashed and archived ones excluded) as one JSON bundle in the `asterism-knowledge/1` format, whatever their type or review state, with titles and labels only — no body text. It does not read or write the sent ledger, so use it when you want to re-upload the whole set.

- `source_url` is the URL of a page in this app (`#knowledge/claim/<id>`, `#knowledge/topic/<id>`). It becomes the source of Asterism's answer
- In Asterism, topics are concepts (`skos:Concept`) linked to claims. If material names and the like overlap with values in other datasets, Asterism suggests "links"
- What has been sent is recorded in `appdata/asterism-sent.json`
- The type terms and the base IRI for claims can be changed under "Advanced settings" in Settings (recommended values are filled in)

## What it deliberately does not do

**It never edits the content of your existing notes.** `create_note` only adds new ones. `save_answer` only adds new Q&A pages — it does not touch your notes either, though the Q&A page it creates *will* be revised later by Graphium's own knowledge-layer maintenance, unlike a note. Nothing an assistant does through MCP can overwrite the body, title or folders of a **note** you wrote. The one thing it can set on an existing note is its [source date](#source-date-from-your-assistant) (`set_source_date`), only while Graphium is closed, and each change is recorded in the note's History panel. To revise a note, the assistant can only leave a [revision](#revise-a-note-from-your-assistant); the note changes only when you review the diff in Graphium and adopt it.

**Knowledge pages can be maintained, and every change is recorded and undoable.** Topics and Q&A pages can be rewritten, merged and archived (see [above](#maintaining-knowledge-pages-from-your-assistant)). Each of these is written to the Upkeep history with the client name, and you can undo it from Graphium. This is refused while Graphium is running, and no History-panel version is made — you go back through the Upkeep history. [Claims the assistant makes](#having-your-assistant-make-claims) are recorded and undone the same way.

**The checks are mechanical only.** `check_knowledge` finds orphaned and empty pages, duplicate titles, missing sources and contradiction marks. The AI-based checks (stale, gaps, semantic duplicates) are in Graphium's Upkeep view. The procedure diagram covers up to 60 steps; beyond that it shows the first 60 and a note.

**It never invents provenance.** You might expect that chatting about an experiment would build the provenance graph for you. It does not, and this is on purpose. Provenance is a record of what actually happened. A graph reconstructed from a conversation would look the same but mean something different — a guess about your procedure, with nothing to check it against. Graphium records provenance from what you did in the editor, not from what a model inferred you probably did.

What *is* recorded automatically is the write itself. A note created through MCP carries who asked for it, which client it came through, and which model wrote it. That is an observation, not an inference.

**`export_prov` returns what is recorded, nothing more.** It gives the labeled steps and the note's own record (text, folders, sources, memos, materials, tables). For a plan note it returns the whole plan. AI chats are left out unless the assistant asks for them with `includeChats`.

**It does not manage tasks.** `list_todos` reads the unchecked checklist items out of your notes; it cannot tick one off, add one, or give it a due date, an owner or a priority — Graphium keeps none of that. See [your to-dos and task tools](#your-to-dos-and-task-tools).

**Notes and Q&A pages created through MCP appear after a reload.** Both lists are built by the app, so something written while Graphium is open shows up the next time you reload or restart it. Changes made by upkeep tools show up the next time you start Graphium.

## Troubleshooting

**The client shows no Graphium tools.** Check the path in the config is absolute and points at an existing `graphium-mcp.mjs`, then fully restart the client. In Claude Desktop, **Settings → Developer** shows whether the server started.

**The entry I added disappeared after restarting Claude Desktop.** Editing the config file while the app is running lets the app overwrite it with its old copy. Quit the app completely with ⌘Q and edit the file again (see the warning in [Setting it up](#setting-it-up)).

**The server does not start (the log shows `spawn node ENOENT` or similar).** The desktop app cannot find `node`. Put the full path from `which node` in `"command"`.

**In Claude Code, it works in one folder but not another.** It was registered without `--scope user`, so it only applies to the folder you registered it in. Register it again with `claude mcp add --scope user …`.

**A tool from this page is missing, or the answers look out of date.** The server file is still the one you built earlier. Rebuild it as described in [Updating to a newer version](#updating-to-a-newer-version).

**A maintenance tool answers `APP_RUNNING:`.** Graphium is running. Quit it completely and try again. The browser version can look as if it is still running for about 90 seconds after you close it.

**Saving a topic or a claim answers `PAGE_OPEN:`.** The page is open in Graphium, so it was not rewritten. Close the page in Graphium and try again. Creating a new page is not stopped.

**Saving a topic or a claim answers `APP_BUSY:`.** Graphium is running a task that rewrites knowledge, such as an import or upkeep, so existing pages were not rewritten. Try again when it finishes. Creating a new page is not stopped.

**A maintenance tool answers `BUSY:`.** Another MCP client is writing right now. Wait a moment and try again.

**A maintenance tool answers `NO_INDEX:`.** The vault has no `note-index.json` yet, which means Graphium has never opened it. Start Graphium once, quit it, and try again.

**Reading a PDF fails and says Node 20.16 or later is needed.** Update Node.js to 20.16 or later — an LTS release that is still supported (22 or later) is recommended (use the full path of that `node` in `"command"`).

**PDF and Word text do not work, but everything else does.** The bundle was copied away from the clone. Run it from `dist-mcp/` in the clone, or point your client at that path again.

**Tools answer "vault not found".** The server could not find your notes folder. Set `GRAPHIUM_ROOT` in the `env` block to the folder that contains `notes/`.

**Search finds nothing in a vault that has notes.** The server builds its own search index on first use, which takes about a second on a large vault. If it stays empty, check that the folder you pointed at is the one Graphium actually saves into — **⚙ Settings → Storage** shows the current path.

## See also

- [Labels & provenance](/labels-and-provenance) — the labels that `find_notes_using` reads
- [Storage & sync](/storage-and-sync) — where your notes live on disk
- [Setting up AI](/ai-setup) — Graphium's own built-in AI, which is separate from this
