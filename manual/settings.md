# Settings

Every preference in Graphium lives in one modal: click the gear icon (**Settings**) in the icon row at the bottom of the sidebar. The modal has eight tabs — **Display & Language**, **Storage**, **Sharing**, **AI**, **Connections**, **Grounding data**, **Usage**, and **About** — arranged in setup order, so a first-time setup reads top to bottom and left to right. This page is a map of every tab; the deep-dive pages linked from each section explain the workflows in full.

Settings are saved and applied as soon as you change them; there is no **Save** button. Fields you type into are saved when you leave the field or press Enter (and when you close the window). Forms with their own button — adding or editing a model, the server token, adding an MCP server — are applied only when you press that button; closing without pressing it discards what you typed. If a typed value can't be saved, the window stays open once and shows why; close it again to leave without saving. Close it with the **×** at the top right or Esc.

![Settings modal open on the AI tab](/screenshots/settings-ai-tab.png)

::: info Platform availability
Some groups only appear on certain platforms: folder pickers, sharing, mobile inbox receiving, and update checks need [the desktop app](/desktop-app). Each table below notes these cases.
:::

## Display & Language

How Graphium looks and reads.

| Group | What it does |
|---|---|
| **Language** | Switch the UI between **English**, **日本語** (Japanese) and **한국어** (Korean) <Badge type="tip" text="Korean added in v0.119.0 (2026-11-05)" />. AI-written text (knowledge pages, summaries, meeting notes, chat replies) follows this language too <Badge type="tip" text="Korean AI output added in v0.120.0 (2026-11-05)" />. |
| **Reading font** | Set Latin and Japanese fonts independently — the Latin font applies to alphanumerics, the Japanese font to kana and kanji. |
| **Zoom** <Badge type="tip" text="Added in v0.84.0 (2026-09-30)" /> | Make the whole window smaller or larger. In the [desktop app](/desktop-app) you pick a level from 50% to 150% and it applies immediately (Graphium remembers it); in the browser this row just points you to your browser's own zoom. |
| **Show steps in the side panel when a note has steps** | On by default. Opening a note that has steps shows the Steps panel on the right (not on a phone, where you open it from the Steps icon in the bottom bar). When you close the panel that opened by itself, this turns off and the panel stays closed from then on; turn it back on here. See [Labels & provenance](/labels-and-provenance). |
| **Mark known terms in notes** <Badge type="tip" text="Added in v0.234.23 (2026-12-28)" /> | A prototype, marked **Prototype**. Off by default. When on, a topic title that appears in a note gets a thin dotted underline; hover to see a short description. No AI is used, and your note content is not changed. Terms you excluded with **Don't mark this term** are listed under **Details**: bring them back one at a time with the × on each, or all at once with **Mark them all again**. See [Marks on known terms](/notes-and-editor#term-marks). |
| **Memo from any app** <Badge type="tip" text="Added in v0.178.0 (2026-12-02)" /> | Desktop app on macOS and Windows. Opens a small memo window with your own shortcut, even while using another app. Off by default. It takes effect at once. See [Memo from any app](/mobile#memo-from-any-app). |
| **Start new notes on A4 width** <Badge type="tip" text="Added in v0.85.1 (2026-10-01)" /> | When on, a new note you start yourself opens on [A4 width](/notes-and-editor#a4-width). It covers blank notes (the sidebar's new note, a new note inside a folder, and a note created from an @ mention), notes from a template, imported notes (Word, Markdown, URL, PDF), notes made from a row of a plan table, and notes an outside AI creates through [MCP](/mcp-server). A template that sets its own width keeps it. Derived notes follow their source note, notes forked from a share follow the person who shared them, and existing notes never change. Off by default, and shown only on a desktop-sized window. |
| **Also switch existing notes to A4** / **Switch all A4 notes back to standard** <Badge type="tip" text="Added in v0.85.1 (2026-10-01)" /> | Two buttons right below the setting above, shown only on a desktop-sized window. Each asks for confirmation, then rewrites the width of your notes one by one while showing progress (for example 120 / 300 notes) with a **Stop** button; press the button again to continue from where it stopped. Only the note width is rewritten: the modified date shown in the list, its order, the history and everything else in the note stay as they are. Notes set to full width and notes in the trash are left as they are (archived notes are included). Notes that are open are updated on the spot. The first button switches notes that are not on A4 to A4; the second removes A4 from every A4 note and returns it to the standard width. |
| **Provenance label names** | Rename the provenance labels shown throughout the app; see [Labels & provenance](/labels-and-provenance). |

Latin font options: **Default (Inter)**, **Atkinson Next + Inter numerals (dyslexia-friendly)**, **Atkinson Next only (digits with slashed 0)**, and **Lexend (reading-speed optimized / NASA study)**. Japanese font options: **Default (OS system font)**, **Zen Kaku Gothic New (relaxed body gothic)**, and **BIZ UDPGothic (Japanese UD gothic)**.

**Reading colors** <Badge type="tip" text="Added in v0.34.0 (2026-08-13)" /> sits next to the fonts: "Choose a preset for text and paper colors." The presets are **Default (soft green paper)**, **High contrast (darker text)** — body-text contrast goes from about 14:1 to 18:1 — and **White paper (pure white page)**, which removes the green tint from the page.

![The Display & Language tab from the top: Language (English, 日本語, 한국어), Zoom with its shortcuts, Show steps in the side panel, Note width (Start new notes on A4 width and the two switch-all buttons), and Reading font](/screenshots/settings-display-tab.png)

Under **Provenance label names** — a collapsed group by default; press **Details** next to a heading to expand any long description — five labels are renameable — the defaults are **Step**, **Material**, **Tool**, **Condition**, and **Output** — and each row shows its underlying PROV-DM role (`prov:Activity`, `prov:used`, `prov:Entity`, `prov:wasGeneratedBy`). Leave a field empty to use the default; **Reset to defaults** clears all custom names at once.

### Dark theme <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> {#dark-theme}

**Brightness**, in the **Display & Language** tab, sets whether Graphium is light or dark.

- **Light**: the default. Updating Graphium does not change how it looks.
- **Match my device**: follows your computer or phone, including when it switches at night.
- **Dark**: light text on a dark page.

The screen changes as soon as you choose, and the choice is saved.

Some things stay light on purpose:

- **Charts, diagrams and handwriting** stay on white paper, so their colors look the same as when you made them.
- **Printing and exports** always use the light colors, whichever you choose here.

![A sample note in the dark theme: the sidebar, the note text and a table are light on a dark page](/screenshots/dark-theme-note.png)

## Storage

Where your notes live and how they move between devices. Full details in [Storage & sync](/storage-and-sync). The top two groups are open by default; the rest sit inside two collapsed groups you expand as needed. Sharing with other people has its own tab, [right below](#sharing).

| Group | What it does |
|---|---|
| **Graphium save folder** | Desktop only — change the folder where everything Graphium creates (notes, images, knowledge) is stored (point it at a Dropbox/Drive/OneDrive folder to sync without OAuth). |
| **Linked folders** | Desktop only — register the folders (an organization's synced folder, a lab NAS) whose files you want to link without copying them; Graphium keeps only where each file is. See [Linked folders](#data-places) below. |
| **Export and backup** | Download all notes as Markdown files, or a raw-data JSON backup covering every note, knowledge, and skill document. |
| **Advanced** | A collapsed group holding **Search index** <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" /> — the on-device full-text index over note bodies, knowledge pages, and asset text (image OCR, URL excerpts, PDF and Word text) that `⌘K` (`Ctrl+K` on Windows/Linux) search and the AI chat's cross-search use. It shows how many sources and passages are indexed, and **Rebuild index** clears and rebuilds it if results ever look wrong. **Browse contents** opens the index itself: **Passages** lists every indexed source — open one to see the passages it was cut into and the exact terms each passage was indexed under (how a Japanese sentence was segmented) — and typing a word runs a test search; **Vocabulary** lists every term in the index with the number of passages containing it, filterable. It never writes to your notes. |

::: warning
Changing **Graphium save folder** does not move existing notes automatically — copy the old folder's contents into the new one first, then restart Graphium.
:::

### Linked folders <Badge type="tip" text="Added in v0.146.0 (2026-11-18)" /> {#data-places}

Desktop app only. A linked folder is a folder you register so that files inside it can be [linked without copying](/materials-and-citations#linked-files). Graphium keeps only where each file is and does not copy it; it reads the contents only when you open them. It is separate from the **Graphium save folder**, where your notes and images are saved.

![Two linked folders as rows. "Whole bakery" (/Volumes/Bakery/Shared) has a green dot. "Sourdough team" (/Volumes/Bakery/Sourdough) has an orange dot and is opened to show that the folder can't be reached right now, with its folder location. Register a folder sits below.](/screenshots/settings-data-places.png)

- **Register a folder** opens your computer's folder picker. Pick the folder that holds the files — the synced folder, the NAS share. Graphium labels it with the folder's name.
- Each registered folder is a row with its name, its state (**Reachable** or **Can't reach it right now**) and a **Show details** button that shows the folder's location. The row's menu has **Rename** and **Unregister**. Renaming changes the name shown on the linked files that belong to the folder.
- **Unregister** removes the folder from this device. The linked files stay in Graphium and the original files are not touched; until you register the folder again, the links show **Not registered on this device**. Registering the same folder again reconnects them.
- When Graphium can write to the folder, it leaves a small `.graphium-place.json` file in it, so the same folder registered on another computer is recognized as the same folder. If it can't write there, the row says the folder is **Used on this device only**.
- These folders can't be registered: a drive or the top of a file system, your home folder (or a folder above it), and Graphium's own data and settings folders (or anything inside or above them). Pick a narrower folder instead.
- The list of linked folders is kept on each device, so register a folder on every computer where you want to open its files.

## Sharing <Badge type="tip" text="Added in v0.122.0 (2026-11-06)" /> {#sharing}

Who you are to your teammates and where you share. Desktop only. Full details in [Storage & sync](/storage-and-sync#sharing-notes-with-your-team). Everything that used to sit inside a collapsed group on the Storage tab is laid out here directly, with nothing to expand.

| Group | What it does |
|---|---|
| **Your name** | Display name and email, used as the author on shared notes and provenance entries. |
| **Shared folder** | Pick the **Location** — a folder your team can all reach, e.g. a lab NAS or a synced folder — where published notes go. The media bytes of shared notes go into a `_blobs` folder Graphium creates inside it; **Large files folder (images, PDFs, etc.)** in the row's details can point them elsewhere. Each folder is one row with its state, name, location, and how much it holds; click the row for its details, and **Check connection** there runs a round-trip check on the folder. **Add a shared folder** registers more — one per audience, such as the whole organization and a single team — each with its own name and large files folder; the first is the default for new shares ([details](/storage-and-sync#several-shared-folders)). Each folder can also keep readable copies of your shared notes ([details](/storage-and-sync#readable-copies)). |
| **Include the shared folder in ⌘K and AI chat** | A switch, on by default once a shared folder is set. Entries in the shared folder show up in `⌘K` (`Ctrl+K` on Windows/Linux) search and in the AI chat's cross-search. Turn it off to keep both scoped to your own notes. |
| **Include AI chats and edit history when sharing** | A switch, off by default. When on, the AI chats and the edit history of a note travel with it each time you share. |

## AI

Everything AI-related, ordered as a setup flow: a status banner first, then register models, then optional extras, then the settings you touch less often. Every top-level heading opens and closes when you press it, and a closed one shows its current settings on one line underneath. Only **Model assignment** starts open (the browser remembers what you open or close). Full walkthrough in [AI setup](/ai-setup).

| Group | What it does |
|---|---|
| Status banner | **AI is ready** (shows the model in use) or **AI is not set up yet**, depending on whether any model is registered yet. While none is, the [one question](/ai-setup#first-question) right below it is the way in. |
| **Registered Models** | Add and manage models — Anthropic, OpenAI, Google Gemini, OpenAI-compatible endpoints, a ChatGPT plan, or a GitHub Copilot subscription — with optional per-model pricing. Once at least one model is registered, the list is collapsed to a one-line list of names; click the heading to open it. |
| **Model assignment** | Right below the model list and open from the start. It holds the **Base model** and the **Embedding model** (with a **Test embedding** check). Every AI feature runs on the base model; to change it for one feature, pick a model under that feature's heading ([Models by feature](#model-by-feature)). Closed, it shows one line: **All: (model name)** when everything is the same, or **Base: (model name) / Knowledge: (model name)** for the ones that differ. Under the **Embedding model** is a **Re-embed {count} Knowledge page(s)** button, for when AI-chat citation search stops finding your knowledge. When the embedding index was not built with the selected model, a notice appears beside it. |
| **Embedding on this computer** <Badge type="tip" text="Added in v0.99.0 (2026-10-27)" /> | Desktop app only. **Embedding model** can run on your own computer: leave it empty and it defaults to **bge-m3** (unless you already built embeddings through an API model — then that model stays), or pick **On this computer → bge-m3 (recommended)** or **multilingual-e5-small (lighter)** yourself. The model is downloaded once (587 MB / 136 MB) — automatically the first time the default is needed, or with the **Download** button — and until it is ready, matching text is used instead. Text never leaves the machine, and searching by meaning works with any AI provider, including Anthropic and Copilot. |
| **Chat** | Settings for AI chat, right below the model assignment. Closed, it shows the current **Chat model** and **Research before answering** on one line: |
| &nbsp;&nbsp;**Chat model** <Badge type="tip" text="Added in v0.129.8 (2026-11-10)" /> | Picks the model for chat answers. The chat beside a note, the chat without a note, Ask and Compose in `⌘K` (`Ctrl+K` on Windows/Linux), and the rewrite when you keep an answer as a page all use it. Answers while **Research before answering** is on also come from the model you pick here. Left empty (**Same as the base model (model name)**), the base model answers. Chat and note titles always use the base model. A smart model suits conversations where you think something through or compare options. |
| &nbsp;&nbsp;**Research before answering** <Badge type="tip" text="Added in v0.93.0 (2026-10-21)" /> | Off by default. When on, in chats grounded with **Records in Graphium** or **External** (and in chats without a note open), the AI can search your notes, topics, claims and materials again with different words, read a whole page when a passage isn't enough, and follow what you recorded — the notes that used a material or tool, a note's steps, and its lineage <Badge type="tip" text="Added in v0.116.0 (2026-11-04)" />. Replies take longer and use more of your AI quota; it only reads. While it is on, chat replies use the chat model if you picked one, otherwise the base model. See [Letting the AI research before answering](/ai-chat-and-ask#letting-the-ai-search-again). |
| **Voice notes** | Desktop app only, below the model assignment and Chat, and shown even before any model is registered (transcription runs on this computer). The speech model, language, frequent terms, **Transcribe while recording**, **Use AI for Clean up and Summarize**, and the **AI model for voice records**; see [Voice notes](/voice-notes#settings). |
| **Model for reading text in images** <Badge type="tip" text="Added in v0.145.0 (2026-11-18)" /> | Desktop app only, right below **Voice notes** and shown even before any model is registered (reading text in images uses no AI). **Read with an on-device model** (on by default) reads images with the on-device model; turn it off and Graphium reads with Tesseract only and does not download the model. The row shows whether the model is downloaded (about 31 MB) and has **Download**, **Cancel** and **Delete** buttons; see [Reading text from images](/materials-and-citations). |
| **Knowledge** | Settings for ingest and upkeep: |
| &nbsp;&nbsp;**Use knowledge building** | On by default. Turn it off and knowledge building and organizing topics are hidden. |
| &nbsp;&nbsp;**Knowledge model** | Used for knowledge building (writing topic pages from what you ingest, revising, overviews, merging, updating related pages) and topic-type tagging. Left empty, it is the base model. |
| &nbsp;&nbsp;**Write a summary page per source** <Badge type="tip" text="Added in v0.89.14 (2026-10-20)" /> | Off by default for everyone. When on, ingesting a PDF or URL also writes one [Summary](/knowledge-layer) page for that document — one extra AI call per source. Summaries follow the same rules as Topics (every sentence cites its source) and can be source-checked; re-ingesting the same document rewrites its existing Summary. Notes and Word files never get one. |
| &nbsp;&nbsp;**Use AI analysis in automatic checks** <Badge type="tip" text="Added in v0.79.0 (2026-09-18)" /> | Switches the checks that run on their own (right after ingest, and every 24h at startup) from a mechanical-only Quick check to a Full (AI analysis) check — off by default, so the AI is only called automatically once you turn this on. Turning it on doesn't make the automatic checks fix anything — fixes happen only when you press **Tidy up for me** or pick them yourself. See [Log and Upkeep](/knowledge-layer#log-and-upkeep). |
| **From your documents** | Settings for translation, procedure extraction and planning: |
| &nbsp;&nbsp;**Use translation, procedure extraction and planning** | On by default. Turn it off and translation, procedure extraction and planning are hidden. |
| &nbsp;&nbsp;**Translation, procedure and plan model** | Used for translating PDFs and web pages, extracting procedures, drafting experiment plans and more. Left empty, it is the base model. |
| **Prototype features** <Badge type="tip" text="Added in v0.92.0 (2026-10-20)" /> | A collapsed group at the very bottom. When any of them is on, the collapsed line names it (for example **On: world grounding, claims, insights**). It holds: |
| &nbsp;&nbsp;**Use world grounding** <Badge type="tip" text="Added in v0.75.0 (2026-09-16)" /> | Master switch for world grounding — off the first time you use Graphium, on if you've used it before. Turning it off hides grounding buttons and columns everywhere; results already saved on notes are kept. |
| &nbsp;&nbsp;**World grounding** | Turn on **Auto-ground new knowledge** (grounding itself always runs on the **Base model**, with no separate selector); see [World grounding](/ai-grounding). |
| &nbsp;&nbsp;**Auto-check sources** | In its own **Source check** section, right after **World grounding**: turn on to check new or updated Claims and Topics against their sources one at a time in the background (off by default); see [Automatic source check](/ai-grounding#automatic-source-check). |
| &nbsp;&nbsp;**Use claims** <Badge type="tip" text="Added in v0.78.0 (2026-09-17)" /> | Master switch for claims — off by default. If you used claims in an earlier version, turn it on again here. Topics (built directly from your sources) are always on; claims are a Graphium-specific extension that takes every proposition a note or document carries (such as "X happens when Y"), one proposition per claim, written without experiment-specific details so it still makes sense in another context. Turning claims off skips claim extraction on ingest (the topic stage still runs); claims already created are hidden from the sidebar, lists, graphs and ⌘K results, but not deleted — turn this back on to see them again. Chat still searches the hidden claims and insights. Turning claims off also turns insights off, since insights are built from claims. |
| &nbsp;&nbsp;**Use insights** <Badge type="tip" text="Added in v0.75.0 (2026-09-16)" /> | Master switch for insights — off by default, and disabled while **Use claims** is off. Turning it off hides insights from the sidebar, lists and graphs; insights already created are kept. |
| &nbsp;&nbsp;**Insight discovery** <Badge type="tip" text="Added in v0.45.0 (2026-08-25)" /> | An **Insight test** that tries that model on bundled claims (insights run on the **Translation, procedure and plan model**, or the base model when empty), then **Insight searches per ingest (max)** — how many LLM calls Insight scanning may spend each time a note is added to Knowledge (default 3; 0 skips scanning at ingest). See [Knowledge layer](/knowledge-layer). |
| &nbsp;&nbsp;**Connect with Asterism** | Hands claims to Asterism (a knowledge graph) so it can find observations that break a rule. The export is in the claim list, so turn on **Use claims** too. Off by default. |

![Settings, AI tab, with the Prototype features group open: sections for World grounding (Use world grounding on, Auto-ground new knowledge), Source check (Auto-check sources), Claims (Use claims on), Insight discovery (Use insights on, the Insight test and Scans per ingest) and Asterism integration (Connect with Asterism). There are no model selectors in this group.](/screenshots/settings-experimental.png)

### Models by feature {#model-by-feature}

Choose one **Base model**, and pick another only for the features you want to change, under each feature's heading. Any field left empty runs on the base model; the empty choice reads **Same as the base model (model name)**.

| Heading | Field | What runs on it |
|---|---|---|
| **Model assignment** | **Base model** | The default for every AI feature. Lint (AI analysis), source checks, topic merging and routing, chat and note titles (except titles made from a recording summary), and world grounding always use it |
| **Chat** | **Chat model** | Chat answers, the rewrite when you keep an answer as a page, and answers with **Research before answering** |
| **Voice notes** | **AI model for voice records** | Clean up, Summarize, shaping in Write by voice, sorting into steps, AI for related memos, and titles made from a recording summary |
| **Knowledge** | **Knowledge model** | Knowledge building (writing topic pages from what you ingest, revising, overviews, merging, updating related pages) and topic-type tagging |
| **From your documents** | **Translation, procedure and plan model** | Translating PDFs and web pages, extracting and name-aligning procedures from URLs, PDFs and Word files, experiment plans from answers and checking what they rest on, reading handwritten notes, and insights (prototype) |

You can turn off features you don't use ([Turning features on or off](/ai-setup#turning-a-tier-on-or-off)):

- **Use knowledge building** (under Knowledge)
- **Use translation, procedure extraction and planning** (under From your documents)
- **Use AI for Clean up and Summarize** (under Voice notes)

Settings from the earlier three tiers (light, standard, advanced) are moved to the new fields once, the first time they are loaded, so that each feature keeps the model it was using as far as possible. If you had advanced work turned off, **Use AI for Clean up and Summarize**, **Let AI also find related memos**, **Research before answering** and insights come up off, so that nothing that was hidden starts running. Four things behave differently:

- If you had different models for standard and advanced work, procedure extraction moves to the **Translation, procedure and plan model** (the earlier advanced work model).
- If you had only advanced work turned off, the switch carries over as on so that translation and procedure extraction keep working, and the entry point for plans becomes visible too. The **Translation, procedure and plan model** then holds the standard model that translation was using; reading handwriting on paper and aligning procedure labels move from the earlier advanced model to it.
- If you had **Research before answering** on, the **Chat model** empty, and an advanced work model chosen, that model becomes the **Chat model** (to keep the model that researched answers used). Ordinary answers also move from the base model to it. To go back to the base model, clear the **Chat model**.
- If you had no separate model for clean-up and summaries and an advanced work model chosen, that model goes into **AI model for voice records**. Nothing changes in behavior, but changing the **Translation, procedure and plan model** later no longer changes it.

In the browser version, where there is no backend, this tab shows an upgrade notice instead. MCP servers come in two types — **Local** (launched and managed by Graphium; desktop app only) and **Remote** (connects to an already-running server by URL).

::: tip
Adding a web-search MCP server (e.g. Tavily) lets External grounding search the live web with any model — see [AI chat and Ask](/ai-chat-and-ask).
:::

## Connections <Badge type="tip" text="Added in v0.222.3 (2026-12-18)" /> {#connections}

Where Graphium meets your phone, and tools and assistants outside it. All the groups work without any AI model registered: a [custom block](/notes-and-editor#tool-panels) can call a connected tool on its own, and assistants outside Graphium use their own models. The tab is always shown; it only asks you to start the backend when Graphium cannot reach it.

![Settings modal open on the Connections tab: Send from your phone or browser is collapsed at the top, the Connect external tools (MCP) group is open with an Add MCP server button, and Use your notes from other AI assistants is collapsed below it](/screenshots/settings-connections-tab.png)

| Group | What it does |
|---|---|
| **Send from your phone or browser** | A collapsed group holding the ways into this Graphium from your own phone and browser: **Send from your phone** <Badge type="tip" text="Added in v0.23.1 (2026-07-29)" /> (the desktop half of phone capture: a QR code that opens Graphium on your phone, the **Inbox folder** picker for the synced folder that receives captures, and the **Keep processed files in `_imported/`** option — see [Mobile capture](/mobile)) and **Web clip** (the pairing code for the Chrome extension that clips what you read into Graphium, with **Copy** and **Make a new code** — see [Web clip](/web-clip)). |
| **Connect external tools (MCP)** | A group, open from the start, holding **MCP Servers** <Badge type="tip" text="Added in v0.13.6 (2026-06-04)" /> — connect external tool servers directly: pick a checked tool (such as Tavily) or search the official MCP Registry and paste a key, or use **Advanced setup** to **Paste JSON** from a server's README, configure one by hand with **Manual**, or pull candidates **From registry** ([details](/ai-setup#mcp-servers)). The collapsed line shows how many servers you have. |
| **Use your notes from other AI assistants** | A group, collapsed by default, below the MCP group. Desktop app only. It registers Graphium with Claude Desktop, Claude Code or Codex in one step (**Register**, later **Register again**), so you can ask them to search your notes or save to them. See [From the desktop app](/mcp-server#register-from-the-app). |

## Grounding data

A browser for the knowledge base that [world grounding](/ai-grounding) checks against. It starts empty and grows on its own: whenever a check misses the KB, the model's judgment is cached here and reused, so checks get faster and cheaper over time.

| Group | What it does |
|---|---|
| Entry list | Search and filter all KB entries; each shows a **bundled** badge (curated, bundled) or **AI** badge (cached from a model judgment). |
| Per-entry delete | Remove a single cached entry; seed entries cannot be deleted from the UI. |
| **Clear sedimented entries** | Bulk-remove all model-cached entries while keeping the bundled seed set. |

## Knowledge upkeep has moved

There is no Knowledge tab in Settings any more. The editable **Knowledge Schema** lives in the **AI rules (skills)** list (**Settings → AI**) ([details](/knowledge-layer)). The maintenance jobs moved to the **Upkeep** view of the [Knowledge layer](/knowledge-layer):

| What | Where it is now |
|---|---|
| **Build Topics from Sources**, **Link Claims to Topics**, **Assign topic types**, **Discover Insights** | **Upkeep** view → **Fill in what is missing ({count})** ([details](/knowledge-layer#fill-in-what-is-missing)) |
| **Bulk regenerate Knowledge** | **Upkeep** view → the folded **Rebuild everything** at the bottom ([details](/knowledge-layer#bulk-regeneration-and-re-embedding)) |
| **Re-embed all Knowledge** | The [AI](#ai) tab, next to the **Embedding model** (see **Model assignment**) |
| **Organize topics** | Retired. **Tidy up for me** in the Upkeep view does the same job, and the duplicate merge in the check covers the rest |
| **Connection Status** and **Restart backend** | The top of the [About](#about) tab |

## Usage

<Badge type="tip" text="Added in v0.12.0 (2026-05-28)" />

The **AI Usage** dashboard: token consumption per AI feature, so you always know what your setup costs.

| Group | What it does |
|---|---|
| Time range | Switch the **Tokens over time** chart between **Day**, **Month**, and **Year** granularity. |
| Totals | **Total tokens** and **Estimated cost**, computed from the per-model pricing you set on the [AI](#ai) tab. |
| **By feature** | Per-feature breakdown of which parts of Graphium consumed the tokens. |
| Currency | Display costs in USD or JPY with an editable **1 USD = ¥** exchange rate. |
| **Recalculate cost** | Recomputes the last 90 days of cost with the current per-model pricing. |

![The Usage tab of the Settings dialog with Month selected, showing Total tokens, Estimated cost, a Tokens over time bar chart by month whose bars vary in height, the By feature breakdown with a cost for every feature, the USD/JPY toggle with a 1 USD = ¥ rate, and a Recalculate cost button.](/screenshots/settings-usage-tab.png)

Subscription models are flagged separately — **Subscription (no per-token cost)** — since they don't bill per token. Usage tracking needs the desktop app.

## About

The app's identity card.

| Group | What it does |
|---|---|
| **Connection Status** | At the top of the tab. Shows one line, "Connected", when all is well; otherwise says what is wrong (open **Details** for the breakdown). There is also a **Restart backend** button on the desktop app for when it cannot connect. |
| **About this app** | Shows the app name and **Version**. **Release Notes**, next to the version number, shows what changed. |
| **Updates** | Desktop only — Graphium checks automatically on launch and every 24 hours, and installs what it finds the next time you open the app (turn off **Update the next time Graphium opens** to update with a button instead). **Check for updates** runs a check on demand — when a new version is found you can install it right there; see [Updating](/desktop-app#updating). |
| **Send feedback** | **Open the form** opens a Google Form in your browser, with only your Graphium version and OS filled in. A single line is fine: what gets in your way, what you'd like to have, what you enjoy. The app sends nothing by itself, and the contents of your notes are never included; you decide on the form whether to submit. Please don't write personal information there. If you need a reply, open a [GitHub issue](https://github.com/kumagallium/Graphium/issues) instead (it is public). The **Feedback** button (megaphone) at the bottom right of the left sidebar and, on the desktop app, **Help → Send Feedback…** do the same. |

In the browser version, the **Updates** group simply notes that update checks are only available in the desktop app.
