# Chat & Ask (⌘K / Ctrl+K)

Once [AI is set up](/ai-setup), Graphium gives you two ways to talk to a model without leaving your work: a chat panel that knows what note (or block) you are looking at, and the Composer — a `⌘K` (`Ctrl+K` on Windows/Linux) palette that combines note search with one-shot AI questions. This page covers both, plus how answers cite sources, how to reuse an answer, and how to steer the AI with skills.

::: info Which model answers
Chat and the Composer answer with the **Chat model** if you picked one in the **Chat** group under Settings → **AI**. Left empty, they use the **Base model** under **Model assignment**. See [AI setup](/ai-setup).
:::

## The AI chat panel

Open the **Chat** tab in the right-side panel of a note (the robot icon). The tab appears once an AI model is registered. Type a question and press `⌘Enter` (`Ctrl+Enter` on Windows/Linux) to send; a **Stop** button cancels an in-flight answer.

![AI chat panel next to a note](/screenshots/chat.png)

<Badge type="tip" text="Added in v0.84.0 (2026-09-30)" /> The panel is about 30% of the window width (320 to 480 px); drag its left edge to widen it for a long answer, and double-click the edge to reset. Graphium remembers the width you chose.

By default the chat can see the note you have open. To focus it on a specific part of the note instead, start the chat from the editor:

| Starting point | What the conversation is about |
|---|---|
| **Chat** tab | The whole current note |
| Drag handle (⠿) → **Ask AI** | That block — for a heading or a step block, everything under it is included as one unit |
| Select multiple blocks → **Ask AI about selection** | Exactly the blocks you selected |
| Select text → **Ask AI about selection** in the floating toolbar | The selected text |

Whichever starting point you use, the note you have open is passed as background as well. A quoted sentence that leans on the lines before it — a pronoun, an abbreviation, "under these conditions" — is still understood. The answer stays on the quoted part; the rest of the note is there only for context. It is re-read on every message, so edits you make mid-conversation are picked up. <Badge type="tip" text="Added in v0.29.0 (2026-08-05)" />

When a chat starts from blocks or a selection, the passed content stays visible at the top of the panel under **Quote**, so you always know what the conversation is about.

## Questions about the notes you cite {#verb-buttons}

On a note that cites claims or insights, the chat panel shows six one-click questions while it is still empty, under the heading **Ask the AI about N citations**. They are not shown on a note with no citations, once the conversation has started, or when you ask about selected text. Mentioning another note with @ does not count as a citation. Each one starts a new chat about the cited set, with the cited claims and insights passed to the AI as context; a chat you already had is kept in the chat list.

| Group | Buttons |
|---|---|
| Examine the cited set | **Find contradictions** · **Point out gaps** · **Next validation** |
| Broaden the direction | **Alternative approach** · **Counterexample** · **Analogies nearby** |

![The note's chat panel before the first message: under the heading "Ask the AI about 1 citations", three filled buttons (Find contradictions, Point out gaps, Next validation) and three outlined ones (Alternative approach, Counterexample, Analogies nearby)](/screenshots/chat-verbs.png)

These are the questions that get sharper as your citation set grows — a single LLM prompt can't check *your* claims against each other, but this can.

## Referencing notes and materials with @

Type `@` in the chat input to search your notes, knowledge pages and materials and attach one as context — the input hints at this with "(@ to reference notes and materials)". The materials offered are PDFs, Word, Excel and PowerPoint files, tables (CSV and the like) and web pages. This works in a note's chat panel and in [Chat without a note open](#chat-without-a-note-open).

In a note's chat panel, attached items appear as chips above the input and are sent with your next message. In a chat without a note open, they sit under the conversation's title and are sent with every question in that conversation until you click **×** on one. They are still there when you open the conversation again.

If the attached note was created from a PDF, web page, or Word document, Graphium prioritizes what you distilled from it — your memos and derived knowledge — and falls back to the original text, so the AI answers from your reading rather than a cold document.

Materials have their own chats too: open a material in full view and use **Ask AI** in its right panel to chat about that PDF, Word, Excel or PowerPoint file, or web page directly. Only the text is passed to the AI, not the figures inside the file, and for a long document [up to about 20,000 characters are picked to fit your question](#adding-files-to-a-chat). If the text cannot be read, for example because the file has a password, the AI is told so and can say why. These conversations are saved per material and are there when you come back.

When a reply takes a while, the elapsed time appears next to **Thinking...**. You can stop it with the stop button.

![A PDF open in full view, with a question and its answer in the Ask AI panel on the right](/screenshots/material-ask-ai.png)

### Adding files to a chat <Badge type="tip" text="Added in v0.226.3 (2026-12-22)" /> {#attaching-files-to-a-chat}

![A chat without a note open. A chip for a Word material sits under the title, and typing @ in the input lists a material](/screenshots/chat-attach-files.png)

A PDF, Word, Excel or PowerPoint file, or a table (CSV and the like), that is not in Graphium yet can be added straight from the chat.

- Click the **Add files** button at the left of the line under the input and choose the file.
- Drop the file onto the input.

The file first goes into your [materials](/materials-and-citations). While that happens, **Adding** shows above the input. When it is done, the file becomes the same chip you get from `@`. If a file with the same content is already in your materials, it is not added twice.

- Only the text is passed to the AI, not the figures inside the file.
- Up to about 20,000 characters are passed per document. <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> When it does not fit, the opening and the passages that look related to your question are picked for the question you send. Words in the same language as the document are easier to match ([what I measured](/evaluations/long-attached-material)).
- If the text cannot be read, for example because the file has a password, the AI is told so and can say why.
- Video, audio and folders dropped onto the input are not added to the chat. The [intake](/materials-and-citations) screen opens for them, as before.
- While you are [asking how to use Graphium](#asking-how-to-use-graphium), files and `@` are off, so that your own records are not mixed into a question about the app.

## Adding images to a message <Badge type="tip" text="Added in v0.111.0 (2026-11-03)" /> {#adding-images-to-a-message}

![A conversation in which the user sent a photo of a loaf's crumb and a recipe card, with the AI's answer below it, and one more photo waiting in the input](/screenshots/chat-images.png)

To ask about a photo, a screenshot or a page you took a picture of, add the image to your message. Use the **Add files** button at the left of the line under the input, paste an image with `⌘V` (`Ctrl+V`), or drop image files onto the input. This works in a note's chat panel and in [Chat without a note open](#chat-without-a-note-open). One message can carry up to 4 images; click **×** on a thumbnail to take one off before you send.

- Each image is shrunk on your device before it is sent (the long edge to 1568 px, as a JPEG). Location and other details a camera stores in a photo are dropped.
- The image is saved with the conversation, not as a material, so it does not appear in the materials gallery. Click a picture in a sent message to see it larger. If the image is not stored on the device you are using, a placeholder is shown in its place.
- When you edit and resend a message, or regenerate its answer, its images are sent again. Later messages in the same conversation send the earlier images as well — the 8 most recent.
- If the AI model you use cannot see images, a line above the input says so: **This AI can't see images. The text in them will be read on this device and sent instead.** Graphium reads the text in each image on your device ([OCR](/materials-and-citations#reading-text-from-images-ocr)) and sends that text. A photo with no text in it then reaches the AI only as a note that no text could be read.
- An image that an answer links from another site is not loaded on its own. The answer shows a small box with the site it would come from and a **Load image** button, and the picture is fetched only when you press it. Loading it tells that site your IP address. An image in an answer never sends a request to another site until you press the button.

Models treated as able to see images: Anthropic, Google, GitHub Copilot, OpenAI (except gpt-3.5, o1-mini, o3-mini and gpt-oss), and OpenAI-compatible servers (LM Studio, Ollama and the like) whose model name marks a vision model — for example one containing `vl`, `vision`, `llava`, `pixtral`, `gemma-3` or `llama-4`.

## Speaking instead of typing <Badge type="tip" text="Added in v0.156.0 (2026-11-23)" /> {#speaking-instead-of-typing}

In the desktop app, a microphone button sits at the right of the `⌘K` box and next to the image button in both chat inputs (the panel beside a note and the chat without a note). Press it, say what you are looking for, and stop talking: recording ends by itself after about 1.5 seconds of silence, or press the button again. The words are typed into the input — nothing is sent or run until you press `Enter`, so you can fix a misheard word first. `Esc` while recording throws the recording away.

- In `⌘K`, short phrases work best ("bread salt ratio"): the search lists notes that contain every word you said. A whole sentence is better asked through the **Ask AI** row in the same box.
- Speech is turned into text on your computer with the same model as [voice notes](/voice-notes#settings), using its **Language** and **Frequent terms** settings. Graphium also hands the model the chemical formulas and acronyms that appear most in your note titles and headings (`NaCl`, `HPLC`, `XRD` …), so they are more likely to come out spelled the way you write them. Japanese technical words are not picked up this way: if a word keeps coming out in hiragana (はっこう for 発酵), add it to **Frequent terms**. See [the measurement](/evaluations/voice-input-hints). If no model is downloaded yet, pressing the button says so before recording starts, and you can download it right there with **Download** (or press **Open settings**).
- One recording is up to 30 seconds. Neither the audio nor the text is saved anywhere; you decide whether to send what ends up in the input.
- If you see **No speech was heard** or **Microphone access is not allowed**, check that Graphium may use the microphone (macOS: System Settings → Privacy & Security → Microphone). For the second message, **Open settings** takes you there.
- The web version has no button: the browser's speech recognition sends the audio to an outside service.

## Choosing what grounds the answer <Badge type="tip" text="Added in v0.16.8 (2026-07-02)" />

The **Grounding** chip next to the input controls what evidence the AI draws on. The same chip appears in the Composer.

| Scope | Behavior |
|---|---|
| **External** | "Search the web and ground the answer in external sources — for investigating something new" |
| **Records in Graphium** | "Everything you cited, plus a cross-search of your notes, materials and knowledge — for ideation" |
| **This note** | In the chat beside a note: "Only what this note cites, without a cross-search — for accurate writing and citations"<br>From `⌘K` and in chats without a note open: "Answers from the attached notes and materials only — nothing else is searched" |

**This note** is the default: answers stay pinned to what you explicitly cited, which is what you want while writing.

What the cross-search in **Records in Graphium** (and **External**) reads: your knowledge pages first, and a few short passages from your own notes and assets — image text read by OCR, URL excerpts, PDF and Word text, [older Office files](/materials-and-citations#older-office-files), [CSV and Excel tables](/materials-and-citations#searching-tables) — that share words with your question. Those passages come from a full-text index kept on this device (see [Settings → Storage](/settings), inside the collapsed **Advanced** group); no embedding model is needed, and it works offline. The AI is told which passages are raw material rather than distilled knowledge, so it can say so when an answer rests on a note rather than on a knowledge page. Which type of knowledge page the cross-search brings depends on which pages the words of your question overlap with. In my measurement, a question with a topic's name in it brought that topic, and a sentence stating one fact brought claims ([what I measured](/evaluations/what-reaches-the-ai)). Whole notes still enter a conversation the way they always have: cite them with `@`. <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" /> On desktop, if a shared folder is configured, its entries are cross-searched the same way unless you turn that off in [Settings → Sharing](/storage-and-sync#shared-entries-in-search-and-ai-chat). <Badge type="tip" text="Added in v0.52.0 (2026-09-03)" />

### Choosing what AI may reference <Badge type="tip" text="Added in v0.230.0 (2026-12-23)" /> {#choosing-what-ai-may-reference}

When you bring in a large set of past files, AI is handed a published paper and a half-finished record in the same way. A mark on a folder, note or material changes how AI treats it.

| Mark | What it does |
|---|---|
| **Trusted** | Tells chat to rest its answer on this source when sources disagree, and shows a mark next to it. It does not change what is searched or how it is ranked |
| No mark (default) | Handed to AI as usual. Once you mark something as trusted, an answer that rests only on unmarked sources may say so |
| **Don't reference** | The source is not handed to AI. It stays in your lists and your own search |

You can set a mark in two places:

- **Folders**: right-click a folder in the sidebar and choose under **How AI uses this**. It also applies to the folders, notes and materials inside, unless a folder inside has its own mark. Choose the same mark again to clear it.
- **Notes and materials**: select one or more in a list and choose **More → How AI uses these…**.

![The folder right-click menu, with Trusted and Don't reference under How AI uses this, each with a line saying what it does](/screenshots/source-trust-folder-menu.png)

**Trusted** applies to chat <Badge type="tip" text="Added in v0.232.0 (2026-12-23)" /> (except the chat beside a material, which looks only at that material). When a trusted source and an unmarked one give different values, chat is told to lead with the trusted one and report the other as a difference. No mark means "not judged yet", so unmarked sources are still used, and a record that only exists in an unmarked note is still found. The mark does not check whether a source is right, and how closely the AI follows it depends on the model ([what I measured](/evaluations/trusted-sources-in-chat)).

The mark stays on the source itself. Knowledge made from a trusted source is not treated as trusted, and the mark is not used when making knowledge or by [assistants connected over MCP](/mcp-server).

**Don't reference** applies to chat, making knowledge, reading materials with AI, and [assistants connected over MCP](/mcp-server). While anything is left out, the chat input shows the count. A copy of a left-out note or material that you put in the [shared folder](/storage-and-sync) is also kept from your AI while the original is still on your device, except for copies you put there as a proposal or a template. Your AI also does not pick up copies of notes or materials that are in the trash when it searches; if you open such a copy and ask about it, it is sent, the same as a note opened from the trash. The copy stays in the folder, so other people and their AI can still read it.

![The chat input, showing how many items marked Don't reference were left out](/screenshots/source-trust-chat-count.png)

When marks overlap:

- A mark on a note or material wins over a folder's mark.
- When a file is in several folders whose marks disagree, **Don't reference** wins.
- A material also follows the marks on the folders of the notes that use it.
- A mark on a note alone does not apply to the materials in it. A meeting recording is a material too, so its transcript is still handed to AI. To leave the materials out as well, mark them too, or mark a folder the note is in.
- When **Don't reference** applies to one [version of a material](/materials-and-citations#material-versions), its other versions are left out too.
- A folder that **Don't reference** applies to can't be deleted until you clear the mark.

::: warning Knowledge, notes and chats you already have
Knowledge made only from sources marked **Don't reference** is left out with them. A page made together with other sources stays, and may still carry sentences from the marked one. Text you wrote in another note is still handed over as it is, and so are the results of calculation and Python blocks that use the source.

A translation, procedure or duplicate you made from the source before marking it is a note of its own. To leave it out, mark that note too.

When you duplicate a note that **Don't reference** applies to, keep an answer from its chat with **Derive as note**, or [turn the calculations of such an Excel file into a note](/materials-and-citations#excel-calculations-to-a-note), the new note gets a **Don't reference** mark of its own. The mark stays on the new note even if you later clear it on the original or its folder.

Notes made this way with an earlier version of Graphium may not have this mark. If you still have any, mark them too. A template saved from the note, and notes made from that template, do not get the mark either.

Materials taken out of a source (figures from a PDF, tables from an Excel file, photos from a video, a PDF made from those photos) are materials of their own. A mark on the source itself does not carry over to them, and a folder mark applies only if they are in that folder. To leave them out, mark them too.

A chat that started before you set the mark still sends the passages quoted in it and the answers the AI already gave, along with your next question. To keep the marked source out, start a new chat. If you mark the note a chat belongs to, that chat can no longer be sent.
:::

### Letting the AI research before answering <Badge type="tip" text="Added in v0.93.0 (2026-10-21)" /> {#letting-the-ai-search-again}

The cross-search above runs once, with your question, before the AI starts. If you turn on **Research before answering** in [Settings](/settings) → AI → **Chat** (off by default), chat replies use the **Chat model** if you picked one, otherwise the **Base model** from Model assignment (stronger models gain more from it), and the AI also gets read-only tools in **Records in Graphium** and **External** chats, and in chats without a note open. Two of them look things up by words and meaning:

- **Search again** — the same search as the first one (same index, same ranking), but with words the AI picks. It helps when your wording and the note's wording differ.
- **Read a whole page** — opens a note or knowledge page that came up in a search, up to 6,000 characters, when a short passage leaves out the conditions or numbers.

<Badge type="tip" text="Added in v0.116.0 (2026-11-04)" /> The other four follow the structure you recorded — the steps, the [labels](/notes-and-editor) on materials, tools, conditions and outputs, and the links between notes:

- **Find notes that used something** — the notes where you labeled a given material, tool, condition or output (for example an atmosphere such as `Ar`, or an instrument). Short names match as whole words, so `Ar` doesn't match "parameter".
- **Read the steps** — a note's steps in order, each with the materials, tools, conditions and outputs labeled in it.
- **Trace the lineage** — what a note was built from (earlier notes, samples, the PDF or web page it came from) and what was built from it. Notes linked only with an `@` mention come back as connections with no direction, so the AI judges which came first from the notes themselves instead of reading the link as "built from".
- **List the labels** — which materials, tools, conditions and outputs are labeled across your notes, for when the AI doesn't know which name to look for.

These answer questions a word search handles poorly, such as "which runs used this furnace, and at what temperature?" — the AI finds the runs by the label, then reads their steps. What the AI finds this way is numbered and cited the same way as the first search, so the [numbers in the answer](#checking-the-sources) open the same pages; when a note shares its title with a knowledge page (a summary is titled like the note it summarizes), it is listed as "… (note)" and opens the note. The AI is asked to search with the tools at least once before it answers, and to stop at about five calls per question. If it answers without using a tool at all, Graphium asks it once more to search first and then answer, even after a message that needs no lookup such as a greeting ([what I measured](/evaluations/hosted-models-by-name#must-search)). So replies take longer and use more of your AI quota. Chats set to **This note** never get the tools — they stay limited to what you cited or attached.

<Badge type="tip" text="Added in v0.116.0 (2026-11-04)" /> While the AI works, the "Thinking…" line lists each lookup as it finishes ("Looked for a material, tool, or condition: Ar — 2 found"). Under the answer, **How the AI looked it up** keeps the same list, collapsed, so you can check later which notes the answer rests on.

Things to know before turning it on:

- **It is slower and costs more.** Every tool call is one more round trip to the model, with the whole conversation sent again, so a question that uses two tools can take two to three times as long.
- **How well it works depends on the model.** Capable models use the tools well; smaller models, or models that call tools through plain text (such as gpt-oss on some endpoints), may repeat the same search or stop searching too early.
- **The same question can take a different path.** Which words the AI searches with can change from one try to the next, so answers vary a little more than with the single search.
- **It doesn't make a search exhaustive.** With about five calls per question, "list every note that…" questions still won't reach everything. The structural tools only see what you labeled and linked — an unlabeled mention of a material is left to the word search.
- **Keep Graphium open while it answers.** The tools run in the app itself, so if you close it mid-answer, the remaining searches are skipped after 30 seconds and the AI answers from what it already has.

How much it helps, and with which models, is measured in [Research before answering: does it help?](/evaluations/research-before-answering). How the tools that follow structure handle step and lineage questions is in [Provenance tools: do they answer step and lineage questions?](/evaluations/provenance-tools).

## Checking what an answer cites <Badge type="tip" text="Added in v0.234.13 (2026-12-27)" /> {#checking-the-sources}

When an answer cites your notes, materials or Knowledge, a small number such as [1] follows the sentence. The same numbers are listed under **Records used** at the end of the answer. A record cited twice keeps one number.

![Left: a note opened beside the chat, scrolled to its Result section, with one bullet highlighted in orange. Right: the chat answer with the pointer on [1]; a small window shows the note's title, the text given to the AI with the same sentence marked, and Open this place](/screenshots/chat-citation.png)

- **Rest the pointer on a number** to read the text that was given to the AI. The line closest to the sentence you are checking is marked. On a touch screen, tap the number.
- **Click a number** to open the record. A note or a Knowledge page opens at the side, scrolls to that text and highlights it for a moment. A material opens in the material peek, from its beginning. On a touch screen, tap **Open this place** or **Open** in the small window.
- **From the keyboard**, move to a number with `Tab` to see the small window, press `Enter` to open the record, and `Esc` to close the window.

What you see is the text that was *given* to the AI. Graphium does not know which line the AI relied on. The marked line is only the one that shares the most words with the sentence, so read it before you trust it.

If you edited the note after the answer, the small window still shows the text as it was given. When that text is no longer in the note, the note opens from the top with **The text given to the AI wasn't found here. It may have been edited since.**

Conversations from before this feature also get numbers and the list, but they hold no record of the text. Their numbers open the record from the top.

The text given to the AI is kept with the answer in your own chat. It is removed when you share a note together with its chat, because it can come from notes you have not shared.

## Web search in chat <Badge type="tip" text="Added in v0.16.6 (2026-06-30)" />

Choosing **External** forces a web search. To give Graphium one, register a search MCP server (such as Tavily) in Settings → **Connections**, inside the **Connect external tools (MCP)** group.

Pages found on the web are listed at the end of the answer under **🌐 Web sources**. Your own records are cited with numbers; see [Checking what an answer cites](#checking-the-sources).

::: warning When no web search is configured
If you select **External** without a search MCP server, a dismissable banner appears above the input: "No web search is set up — External will answer without live web results. Add a search MCP server (e.g. Tavily)," with an **Open settings** shortcut. The question still runs — the answer just cannot include live web results.
:::

## Panels from connected servers in chat <Badge type="tip" text="Added in v0.181.0 (2026-12-02)" /> {#panels-from-connected-servers}

Some MCP servers return a tool's result as a panel you can work with (an MCP Apps panel). A server that draws chemical structures, for example, lets you switch between the skeletal formula, a 3D model and a data sheet. When the AI uses such a tool, the panel appears under the answer.

![A panel with the structure of caffeine under a chat answer](/screenshots/chat-mcp-app-panel.png)

To use one, register an MCP server that has panels in Settings → **Connections**, under **Connect external tools (MCP)**, and ask in the chat. If the AI answers without using the tool, mentioning the server by name helps.

- **Panels come back when you reopen the chat.** The tool's input and result are kept with the conversation and handed to the panel again; the tool is not called again. A result larger than 512 KB is not kept, so that panel does not come back
- **Panels fit the chat.** Graphium tells the panel how tall the visible chat is, so a panel that honours it fits on one screen
- **Tools used from a panel ask first, too.** A tool that may change something asks the same way as when the AI uses it (not for servers set to "Don't ask again", nor for read-only tools). Tools that take a URL and tools that changed since last time ask either way ([Tools that send to a URL, and tools that changed](/ai-setup#url-and-changed-tools))
- **When a panel wants to read a file or other resource from its server, it asks too.** You see which panel (tool name) wants to read where, in full and exactly as requested (characters other than plain letters, digits and symbols are shown as \u{…}). Reading the panel's own parts does not ask. Another range of the same source (differing only in the trailing start and length) is not asked again. A source you refused is not asked about again while that panel stays open. When a panel wants to see the server's list, it asks once for that panel. A panel asks at most 3 times; after that it is stopped without asking. A panel can read only its own server's resources, up to 20 MB at a time
- **When a panel wants to open a link, you only see the URL.** It opens in your browser when you press **Open**
- **When a panel wants to write in the chat, a box appears under it.** "This panel wants to write this in the chat" shows the full text; check it and press **Put in input**. It only goes into the input box — sending is up to you. If the panel has something selected (a pinned group, for example), that is added as a visible "(Panel state: …)" line
- **Some panels can open larger.** A panel that supports a full-screen view shows an **Open larger** button at its top right. It then fills the window, and **Back to normal size** in the bar at the top returns it. A panel can also ask to open larger when you use it. Graphium accepts that request only while the panel has focus, that is, after you touched it
- **When a panel tries to save a file, Graphium asks below the panel.** You see the file's name, type and size, and it is saved only when you press **Save**. A panel can save only content it holds itself (Graphium does not fetch a linked file for it). The limit is 5 files and 50 MB in one request
- **A panel that asks for something Graphium does not support yet says so.** Camera, microphone, location, embedding outside pages, a floating window and calling the AI from the panel are not supported. When a panel asks for one of these, one line below the panel tells you. Only that part does not work
- **Panels work like an ordinary web page.** A map panel can draw its globe, and a PDF panel remembers the page you were reading, because each server's panels get a storage area of their own that is kept between sessions. The remembered things stay apart from your notes and from other servers' panels. If a panel stays blank or a different state sticks, **Clear panel storage** under that server in Settings → **AI** → **MCP Servers** erases what its panels remember (open panels of that server reload). If the erasing cannot finish, the panels can no longer see it, but the disk space may not be freed. On the macOS desktop app, what a panel remembers is forgotten when the app is closed
- **You can turn the own-place frame off.** Settings → **Connections** → **MCP Servers** has **Open panels in their own place** (on by default). Turn it off to open every panel in the restricted frame as before. Even when it is off, **Clear panel storage** and removing a server briefly open the panel service so the data is really erased, then close it again. If the service cannot be opened, Settings says it could not clear. If the own-place frame cannot be used, the panel opens in the restricted frame and one line under it says why
- **When a panel's declaration is only partly used, one line under it says so.** If a server asks to reach an address Graphium never allows (a local or private address, an overly broad group of sites, a malformed one), that address is skipped and the line "Some declared addresses aren't used" appears with the reason
- **Copying works only in panels whose server says they copy**
- **You can keep a panel in a note** <Badge type="tip" text="Added in v0.182.0 (2026-12-02)" /> — press **Keep panel in note** under it and it becomes a block in a note. See [Custom blocks](/notes-and-editor#tool-panels)

::: tip When a panel does not show
- Panels also open in the **Windows desktop app** (through v0.201.x, a one-line note appeared instead)
- In the **web version** (Graphium in a browser), panels do not show, because there is no background service to connect to MCP servers
- If you see "Couldn't load the panel", check in Settings that the server is turned on
- If a panel kept in a note was saved under a connection name you don't have, the block asks which connection to open it with. See [When the connection has a different name](/notes-and-editor#panel-connection-name)
:::

::: details How far a panel can reach
A panel runs in a frame kept apart from the app, at a web address of its own that is different for each server (`http://<random>.localhost`, served only inside your computer). It cannot touch the app's screen, your stored data or other servers. If that address cannot be used (for example the app is open from another computer, or the Windows desktop app), the panel quietly opens in a stricter frame with no storage instead; you do nothing. Loading and sending are limited to the places its server declared (nowhere, if it declared none), although a few channels such as WebRTC are outside what the browser's limits can stop. If a panel tries to move itself to another page, it is closed. See [Security](/security) for details.
:::

## When many tools are connected <Badge type="tip" text="Added in v0.220.4 (2026-12-15)" /> {#many-connected-tools}

Until now, Graphium sent the AI the full definition (name, description and input shape) of every tool on the MCP servers connected to the chat. With many tools, the definitions alone can make the input large enough that the model cannot take it. Only when the definitions add up to a large amount does the AI look for the tools it needs and use them. You set nothing.

- **It switches when the definitions add up to more than about 23,000 tokens.** Past that, Graphium sends a short list of tool names for each server, plus two tools, one to search for tools and one to call a tool by name, instead of the definitions. The AI picks likely tools from the list, receives their input shape, and then calls them
- **When the total is small, nothing changes.** With up to a few dozen tools, every definition is sent as before
- **Confirmations and displays stay the same.** The approval prompt shows the real tool name and the values passed. The display of a used tool and its panel work as before
- **Graphium's own tools (finding and reading notes, for example) are always passed as they are**
- **There is a trade-off.** On a question that needs a tool, the AI takes about one more round trip to search. Smaller models sometimes mix up the names of input fields after searching. If a required field is missing, the tool is not called; Graphium returns the input shape to the AI so it can try again

Tools whose names contain dots, spaces, Japanese characters and the like also work. The AI provider rejects the whole conversation if even one tool name has a character other than letters, digits, `_` and `-`. So Graphium rewrites the name only when it passes it to the AI (for example, `studio.open` becomes `studio_open`). The screen and the approval prompt show the original name.

How far this worked with each model is in [With 300 tools connected, can the AI still reach the one it needs?](/evaluations/many-connected-tools).

## Diagrams and HTML in answers {#diagrams-and-html-in-answers}

### Diagrams <Badge type="tip" text="Added in v0.186.0 (2026-12-03)" /> {#diagrams-in-answers}

When an answer contains a diagram written in Mermaid (AIs often write steps and relations this way), the chat shows the figure instead of the code once the answer has finished. You can also ask for one, for example "Draw this procedure as a Mermaid flowchart"; whether the AI answers in Mermaid depends on the model.

- **Show code** shows the Mermaid text; **Show diagram** goes back to the figure
- **Keep diagram in note** puts it into the note as a [Diagram block](/notes-and-editor#diagrams). In a chat with no note open, a new note is created for it
- If the text cannot be drawn, "Could not draw the diagram, so the code is shown."

### HTML screens <Badge type="tip" text="Added in v0.188.0 (2026-12-03)" /> {#html-in-answers}

When an answer contains an ```` ```html ```` block, it is folded into a one-line card (the name, and **View code** to open the code). While the answer is still being written, the card says "Writing the HTML…". Under the card is a **Run and view** button. Nothing runs until you press the button; then the screen works inside the answer.

- After running it, **Keep in note** puts it at the end of the note (in a note's chat), and **Keep in a new note** creates a note for it (in a chat with no note open). It becomes an [HTML preview block](/notes-and-editor#html-preview), and runs again only when you press **Run and view** there
- HTML with a name tag is a custom block. If you asked from a custom block, it comes back into that block as a draft ([Asking AI to make one](/notes-and-editor#ask-ai-for-a-custom-block)). If you asked in the chat directly, the one just written runs on its own, and you keep it as a custom block. Reopening an old conversation does not run anything by itself
- **Insert into note** (when it goes in as blocks, not as text added to a paragraph), **Replace** and **Derive as note** turn a complete HTML block in the answer into a block instead of leaving it as code
- The screen gets none of your data and cannot load from outside. Ask for a screen that works on its own, with what it needs written into the page
- Not available in the web version unless you run Graphium's server yourself (see [HTML preview](/notes-and-editor#html-preview))

## Editing, regenerating, and forking <Badge type="tip" text="Added in v0.16.10 (2026-07-03)" />

Conversations are editable, not append-only:

| Action | Where | What it does |
|---|---|---|
| **Edit and resend** | Pencil icon under your own message | Rewrite the message and press **Resend**. As the note warns, "Resending replaces the conversation after this message." Attached notes are re-attached automatically. |
| **Regenerate** | Circular-arrow icon under an AI reply | Asks the model to answer the same question again. |
| **New chat from here** | Fork icon under an AI reply | Starts a new chat carrying the conversation up to that reply, leaving the original intact. Forked chats show a **Forked** badge in the history list. |

## Chat without a note open <Badge type="tip" text="Added in v0.81.0 (2026-09-18)" />

The **Chat** tab of the left nav — next to **Notes**, **Knowledge** and **Materials** — holds conversations that are not about any particular note. It lists your chats; pick one (or **+ New chat**) and the content area becomes the conversation, the way ChatGPT or Claude lays one out. The header reads **← Back** and **Chat**, and **← Back** returns you to the note screen. While a conversation is open in a narrow window, only the button back to the chat list is shown. Opening the chat screen switches the left nav to the **Chat** tab. The [graph](#seeing-what-the-ai-read-and-used) sits beside the conversation; in a narrow window it shrinks to fit. <Badge type="tip" text="Added in v0.95.7 (2026-10-26)" />

![The Chat screen: the Chat tab of the left nav lists conversations grouped by date, the conversation is in the middle with its answer and sources, and the graph on the right lights the pages the answer read and used, with pages outside the chosen folder faded](/screenshots/chat-beside-graph.png)

The chat list starts with **+ New chat**, then your past conversations grouped by when they were last updated — **Today**, **Yesterday**, **Previous 7 days**, **Older**. Each row shows the title the AI writes once the first exchange is done; until then it shows the first question. Hovering a row reveals a rename button (pencil) and a delete button (on touch devices they are always visible). Click the pencil, or double-click the row, to rename the chat in place (Enter to confirm, Esc to cancel); a name you give is never replaced by the AI's title. <Badge type="tip" text="Added in v0.167.0 (2026-11-25)" /> Delete asks for confirmation. When the left nav is collapsed, or on a narrow window, the list moves into the chat screen itself; on a narrow window the list and the conversation take turns, with a back button to return.

With nothing selected the right side is a **new chat**: a prompt reading "Ask something to get started" with the input and the **Grounding** chip in the middle of the screen. Your first message creates the conversation, adds it to the list, and moves the input to the bottom, where it stays for the rest of the exchange. `⌘K` and **Ask in chat** on a "Worth investigating" row in [Upkeep's Upkeep tab](/knowledge-layer#log-and-upkeep) start a new conversation on this screen the same way, with the question already sent.

It normally cross-searches your notes and Knowledge. The **Grounding** chip next to the input offers: **Records in Graphium** (the default — your notes and Knowledge), **External** (the same, plus a forced web search; see [Web search in chat](#web-search-in-chat) for what External needs and the banner you see without it), and **How to** (answers from Graphium's manual instead of your records; see [Asking how to use Graphium](#asking-how-to-use-graphium)). **This note** appears only in a conversation with an attached note or material: just the attached items are passed, and nothing else is searched. The AI can only suggest changes to the attached notes. If none of the attached items can be read, the question is not sent and you are told (on regenerate or edit and rerun, the conversation is left as it was). It is not offered when the only attachment is an empty note. The **Search folder** chip is hidden and the folder choice is not applied (it is kept). Remove them all with × and it goes back to **Records in Graphium**. The scope you pick stays with that conversation — later messages use it, it is selected again when you reopen the chat, and a fork inherits it. A question sent from `⌘K` keeps the scope chosen on the Composer.

<Badge type="tip" text="Added in v0.110.0 (2026-11-02)" /> To the left of it, the **Folder to search** chip narrows *where* the search looks. It starts at **All folders**. Click it and pick one of your [folders](/notes-and-editor#folders); the AI then sees only the notes in that folder (and its child folders) and the claims, topics and insights that [Knowledge](/knowledge-layer) made from them — nothing outside the folder, not even its titles. A topic that also draws on a note outside the folder still counts. Materials (web pages, PDFs, Word files) have no folder, so they are left out while a folder is chosen, and so is the [shared folder](/storage-and-sync). A material you [added yourself](#attaching-files-to-a-chat) is still passed. Click **×** on the chip to go back to **All folders**. Like the scope, the folder stays with the conversation. This is handy when you keep the records of your AI conversations in one folder — saved there by an assistant through [MCP](/mcp-server#create-note-folder) — and want to talk only about those.

Conversations support **edit and resend**, **regenerate response**, and **new chat from here** (forking), with the same look and controls as the note chat panel. Forking is the one difference: instead of adding to the same note's history, it adds a new conversation to the list. What is still missing: **Make Knowledge** (the claims/insights picker), and replacing text in a note. Inserting works when exactly one note is attached to the conversation: press **Insert into note** under an answer, and that note opens with the answer added at its end (undo with `⌘Z`, `Ctrl+Z` on Windows). The button is not shown with no note or two or more, or for a knowledge page or a note in the trash or archive. To keep the answer as its own page, use **Keep as knowledge**.

A conversation is saved the moment you send a message, not when the answer comes back — so if the AI request fails, the question stays in the list and you can reopen it later. While waiting for a reply the panel shows "Thinking..." with a **Stop** button that only cancels the conversation you are looking at; other conversations keep running if you switch away. Deleting the conversation you have open returns you to a new chat.

Conversations live on this device, in app data — never mixed into a note file, so they do not travel with a note if you export or share it.

### Seeing what the AI read and used {#seeing-what-the-ai-read-and-used}

The chat screen shows your [Global Graph](/labels-and-provenance#graph-views-beyond-one-note) beside the conversation, so you can see where the AI went for each answer. The button at the right end of the header shows or hides it, and Graphium remembers your choice. Until you choose, it starts hidden. The graph itself does not move while you talk; only the pages the AI touches change. Only those pages show their titles — hover over any other point to see its title.

| What you see | What it means |
|---|---|
| Dark green, large | A page the latest answer cited |
| Mid green | A page an earlier answer in this conversation cited |
| Pale green with a rim | A page the AI read — in the context it was given, or with its tools when it [searches again](#letting-the-ai-search-again) — but did not cite |
| Green line | A link between two pages the AI touched — how its sources connect. Claims that came from the same record are joined through that record, even though the AI didn't open it; its title stays visible |
| Thick dark green line | A link the AI actually followed with its provenance tools when it [searches again](#letting-the-ai-search-again) (for example from a record to the record it was built from); the header counts them (**Links followed**) |
| Grey | A page the AI did not touch |

While you wait for an answer, each page lights up once as the AI reads it, and the header counts them ("Reading 8"). When the answer arrives, a line between two pages the AI touched — both read or cited — turns green and stays, so you can see how the sources connect (for example a claim and the record it came from). Sparks run once along those green lines, starting from the cited pages, then stop; nothing lights up elsewhere. The links are easiest to see when you zoom in around the lit pages. The header then shows **Pages read** and **Used in this answer**, plus **Web sources** for an External answer.

Summaries and materials such as audio have no point of their own on the graph. When the AI reads or cites one, the graph shows it on the note or source it came from, and the header counts these as **Shown via source**. Anything with no such page is counted as **Not on graph**.

The graph also shows the scope you set. The header names it (for example *Records in Graphium · Folder "Spring batch"*), and when a **Folder to search** is chosen, pages outside it fade. Pages you attached with `@` get a purple ring. If the latest answer ever read or cited a page outside the folder it was asked in, that page gets a red dashed ring and the header counts it — this should not happen, so it tells you the scope was not kept. The colours stay when you reopen the conversation, because each answer keeps the list of pages it read. Clicking a page opens it in the side peek without leaving the chat.

| | Note chat panel | Chat without a note |
|---|---|---|
| What it is about | The note (or block) you have open | Nothing in particular — its own topic |
| Insert / replace into a note | Yes | Insert only (with exactly one note attached) |
| `@` attachments and added files | Yes (sent with the next message) | Yes (kept with the conversation, sent every time) |
| **Grounding** chip | External / Records in Graphium / This note | External / Records in Graphium / How to, plus This note when a note or material is attached |
| **Folder to search** chip | No | Yes |
| Edit / regenerate / fork | Yes | Yes (forking adds a new conversation to the list) |
| **Make Knowledge** (claims/insights picker) | Yes | No (**Keep as knowledge** is available) |
| What **Stop** cancels | That conversation | Only the conversation you are looking at (others keep running if you switch away) |

Use the note chat panel while you are writing and want the AI to see (or write into) that note. Use the sidebar chat when the question is not about any one note — general questions, working things out, or checking something across everything you have written.

`⌘K` is another way in: press it from anywhere, including with a note open, and choose **Ask AI: "..."** (or `⌘Enter`) to start one of these note-independent conversations without leaving where you are. See [The Composer](#the-composer-k) below.

## When the AI can't answer <Badge type="tip" text="Added in v0.224.3 (2026-12-21)" /> {#when-the-ai-cant-answer}

If a chat fails, Graphium does not stop at the error. A short line above the input says why: **Couldn't reach the AI**, **The AI usage limit was reached**, **The AI rejected the credentials**, or **No AI is set up yet**.

When no AI is set up, a question sent from the chat without a note stays in the conversation, and this notice appears below it. The settings window does not open by itself. After you set up AI and come back, the notice offers **Send again** for that question.

Records that match the same words appear below, up to three. Select one to read it in the side peek without leaving the chat. Finding records never uses the AI.

**Details** comes next, closed by default. It holds the error text the server returned, for working out the cause.

Under it sits one button:

- **Open AI settings** when no AI is set up or the credentials were rejected. It takes you to the AI tab.
- **Send again** for everything else. It sends the same question once more. Your message is not repeated in the conversation.

A chat beside a note fails the same way, except that it shows no list of records.

## Asking how to use Graphium <Badge type="tip" text="Added in v0.158.0 (2026-11-24)" /> {#asking-how-to-use-graphium}

You can ask in chat whether Graphium can do something, or where a feature is. The answer comes from this manual, which ships inside the app.

There are two ways in:

- Click the question-mark icon (**Ask how to**) in the icon row at the bottom of the left nav
- In the desktop app, choose **Help → Ask How to Use Graphium** from the menu

Both open a new chat with **Grounding** set to **How to**. Three example questions sit under the input, and clicking one sends it as is. Below them, **Open the manual** and a few links by what you want to do (write notes, bring in materials, record steps, set up AI, capture from your phone) open this manual in your browser, without using AI. You can also switch an ongoing chat to **How to** with the **Grounding** chip.

![A new chat opened from Ask how to: How to is selected on the Grounding chip at the bottom of the input box, and three example questions sit below it, each sent as is when clicked](/screenshots/chat-how-to.png)

While **How to** is selected:

- Your notes, Knowledge and materials are not read, so your own records do not mix into answers about the app. If you switch to **How to** partway through a chat, the earlier exchange is still sent to the AI
- The answer first says whether Graphium can do it, then how. It links the manual sections it was based on
- When the manual does not describe something, the answer says so instead of claiming the feature exists
- Connected MCP tools (such as Notion) and web search are not used

The manual is inside the app, so finding the sections needs no network. Writing the answer still needs an [AI connection](/ai-setup), like any other chat. If you click **Ask how to** before setting one up, this manual opens in your browser instead. In the desktop app, **Help → User Manual** opens it at any time.

## Chats stay with the note — and keep running <Badge type="tip" text="Added in v0.17.1 (2026-07-06)" />

Each note keeps its own chat history, saved with the note. In the panel header, **Chat history** lists past conversations (with message counts), **+ New chat** starts a fresh one, and **Clear chat** discards the current one.

Switching notes does not kill a running answer. The request keeps going in the background, the result is written back to the correct note's chat, and when you return to that note the **Chat** tab reopens on the conversation.

## Asking about a shared note <Badge type="tip" text="Added in v0.59.0 (2026-09-07)" /> {#asking-about-a-shared-note}

Entries in the shared folder can be discussed the same way, without forking them first. Open one in full view (double-click its row, or **Open in full view** in the detail panel) and pick **Ask AI** from the right-hand rail. The tab is there once an AI model is set up, and for entries that have something to read — not for files shared as materials, or for comments.

![Asking about a shared note from the Ask AI rail of the full view](/screenshots/shared-note-ask-ai.png)

Three things are worth knowing about it:

- **Click a paragraph to ask about that paragraph.** While **Ask AI** is the open tab, clicking a paragraph in the body starts a new conversation quoting it, instead of marking it as the place for a comment. Close the tab, or switch back to **Comments**, and paragraph clicks go back to picking a comment target.
- **The conversation stays on your side.** Questions and answers are saved on your own device, never in the shared folder — the person who shared the entry does not see that you asked, or what you asked. Nothing is written into provenance either, so the buttons under an answer — **Insert into note**, **Derive as note**, **Make Knowledge**, **Keep as knowledge** — are not offered here; it is someone else's material you are reading, not your own note you are writing. To keep something from the conversation, use **Add to Knowledge** in the panel header (the book icon, which appears once the conversation has a message): it hands the whole conversation to your own [Knowledge layer](/knowledge-layer) and reports what it wrote in a toast.
- **The shared text is what grounds the answer.** The entry's content travels with every question (long entries are cut off, with a line saying so), so the model answers from what is actually shared rather than from the title. Whether the answer may also draw on *other* shared entries follows the search setting described in [Storage & sync](/storage-and-sync#shared-entries-in-search-and-ai-chat); your own notes and Knowledge are reached the usual way, by choosing **Records in Graphium** or **External** as the grounding scope.

One limitation to keep in mind: leaving the page cancels an answer still being written. Unlike a note's chat, this conversation does not keep running in the background — wait for the reply before you navigate away.

## Using an answer

Every AI reply has action buttons underneath:

| Button | What it does |
|---|---|
| **Insert into note** | Inserts the answer into the note as blocks |
| **Replace in note** | Replaces the source blocks with the answer (shown when the chat was started from specific blocks) |
| **Derive as note** | Creates a new note from the question and answer, with provenance linking back to the source note, and opens it in the side peek |
| **Make Knowledge** | Extracts knowledge candidates from the answer (below) |
| **Keep as knowledge** | Saves the whole answer as-is, as a Q&A page in the Knowledge layer (below) |
| Clipboard icon (**Make an experiment plan**) | At the end of the row, after regenerate and fork. Turns the next experiment the answer proposes into a plan note with a table of conditions, and one operation note per row (below) |

**Insert into note**, **Replace in note** and **Derive as note** first align the names the answer labels (steps, materials, tools, outputs, parameters) with the names already in your notes, so they meet the same nodes in the provenance graph. See [Aligning extracted names with your library](/materials-and-citations#aligning-extracted-names).

In **Insert into note** and **Replace in note**, the sources quoted in the answer become `@` links that open the note, material or knowledge page. When two or more records share a title and Graphium cannot tell which one is meant, the quote stays as text. After **Insert into note**, the screen moves to the start of the inserted text and colors it briefly.

![The note's right-hand Chat panel showing one green user question with its edit pencil and one AI answer about 70% versus 75% hydration with the numbers [1] to [3] in the text, followed by a "Records used" list of the three records and the buttons Insert into note, Derive as note, Keep as knowledge and Make Knowledge, then the regenerate, fork and make-an-experiment-plan icons, beside the note body.](/screenshots/chat-answer.png)

### Extracting knowledge from a chat <Badge type="tip" text="Added in v0.16.8 (2026-07-02)" />

**Make Knowledge** turns a good answer into entries in your [Knowledge layer](/knowledge-layer) — without saving anything you didn't choose. Graphium shows "Extracting claims…", then "Generating insights…", and presents a picker titled **Knowledge candidates (select to save)**. Each candidate carries a **Claims** or **Insights** badge; use **Select all** / **Clear**, then **Save selected (n)** — or **Cancel** to keep nothing. Only the candidates you pick become knowledge pages.

### Keeping a whole Q&A

If the answer already reads well as a self-contained explanation — not something to break into separate claims — press **Keep as knowledge** instead. Graphium calls the AI once more first, handing over the conversation so far to rewrite the exchange into a [Q&A page](/knowledge-layer#the-kinds) that reads standalone — filling in what a context-dependent reply left implicit and rewriting the title away from the phrasing of your request — with any citation the answer showed carried over to the rewritten sentences. There's no preview to edit first; if the rewrite fails or strips out every citation the original had, Graphium falls back to saving the message text unedited, titled with the question you asked. Once saved, the button becomes a confirmation with an **Open** link to the new page, and from then on the page is upkept like a Topic — revised when a source updates or contradicts the answer, checked, and source-checked. See [Knowledge layer](/knowledge-layer#keeping-a-whole-qa) for details.

### Making an experiment plan from an answer <Badge type="tip" text="Added in v0.122.0 (2026-11-06)" /> {#making-an-experiment-plan}

Once you have asked the AI what to try next after reading the procedures of the papers you brought in, the answer can become the plan. Press the clipboard icon (**Make an experiment plan**) at the end of the buttons under the answer and Graphium makes two kinds of notes and opens the plan note.

- **A plan note** (filed in **Procedures** with its operation notes) with background, a **Items & Conditions** table, the common procedure and the expected outcome. Each row of the table is one sample, and the columns after the first are the parameters you vary (for example the substitution x and the calcination temperature). Notes the answer cited are linked with @ under the background.
- **One operation note per row** holding the common procedure with that row's values. Its materials, tools and conditions are already in the [step fields](/labels-and-provenance#step-fields), and the first column of the table links to it. They also appear in the plan note's **Operations** tab.

![The buttons under a chat answer: Make an experiment plan, Keep as knowledge, regenerate and fork.](/screenshots/chat-make-plan.png)

![The Items & Conditions table of a plan note made from a chat answer: the first column links each row to its operation note (for example BaFe12O19 800 °C / 4 h), and the other columns are the varied calcination temperature and hold time.](/screenshots/plan-note-from-chat.png)

The procedure goes through the same extraction and [name alignment](/materials-and-citations#aligning-extracted-names) as **Extract steps into a note** does for papers, so names it can tell are the same line up with your paper notes. In the provenance graph, the materials and instruments of the papers connect to the operation notes.

::: tip
Turn on **Research before answering** (above) and ask something like "compare the procedures of these papers and suggest which conditions to vary next". The AI follows the procedures in your paper notes before it answers. Then press **Make an experiment plan**.
:::

This usually calls the AI four times: to build the plan, to extract the procedure, to align names, and to check where the plan comes from (below; a retry after broken output can add one). When the answer gives only a range, values are chosen evenly inside it. The values are the AI's proposal: check and edit them in the table before you run the experiment.

#### Where this plan comes from <Badge type="tip" text="Added in v0.123.2 (2026-11-06)" /> {#where-the-plan-comes-from}

Whether a plan is a good idea is for you to judge, but you can see what it rests on. After the notes are made, the AI compares each condition, material, instrument and step of the plan with the notes the answer cited and the chat answer, and adds a **Where this plan comes from** section at the end of the plan note.

The section opens with what was compared and the conclusion, one sentence each ("Nothing differs from them, and every item is written in at least one of them." or "Items to check before you run the experiment: N."). The items follow in these groups; a group with nothing in it is left out.

| Group | What it holds |
|---|---|
| **Differs from a note or the chat answer** | A note or the answer gives a different value or choice for the same thing (for example 950 °C in the paper but 1500 °C in the plan). The note and its value are shown |
| **Not written anywhere: filled in by AI while building the plan** | In neither the notes nor the answer |
| **Not in the notes: newly decided in the chat answer** | New ideas land here; this is not an error |
| **Written in the notes it builds on** | Grouped by note with an @ link, items underneath. The link opens the paper's note |

Check the first two before you run the experiment. If the check fails, the plan is left as it is. How well it catches mistakes is recorded in [Checking where a plan comes from](/evaluations/plan-grounding-check).

## Asking the chat to edit a note or skill <Badge type="tip" text="Added in v0.173.0 (2026-11-26)" /> {#asking-the-chat-to-edit}

Ask in chat, for example "fix this condition to match the table" or "make the citation style in this skill consistent", and the AI suggests edits. It works in the chat beside a note and in the chat without a note open.

- The AI does not change anything on its own. Under its reply, a card shows how many edits it suggests and why
- **See in the note** opens the note and lays the edits over its text: what goes away is struck through, what comes in is underlined. <Badge type="tip" text="Added in v0.234.14 (2026-12-27)" /> The note itself stays as it is until you apply
- Press ✓ to apply an edit or × to skip it. The bar at the top moves between edits with the arrows, and has **Apply all** and **Skip all**
- You can keep writing while the edits are shown. If you also changed a paragraph the AI wanted to change, both versions appear; choose **Keep mine** or **Use AI's version**. **Apply all** leaves those out
- **List them here** on the card shows the same edits in the chat, with **Apply** and **Skip** for each
- After applying, **Undo** (or ⌘Z / Ctrl+Z in the note) brings the old text back. **Undo** works as long as nobody has edited the text since. Undo is not available after the app is reopened; use the version history then
- If you apply from the list and the text changed after the edit was suggested, the card says it can't be applied and nothing is written, so an old suggestion never overwrites what you wrote later
- A note that is open changes in place, including one open in a side peek or another window. A note or skill that is not open is saved to its file. Either way, the history records it as an AI edit
- Click the title on the card to open the note in a side peek, or the skill full screen

![Edits suggested by AI laid over a note: in one line the old temperature and time are struck through with the new ones underlined beside them, below it an added line, a line to delete, and a paragraph the writer also changed with Keep mine and Use AI's version. Each edit has ✓ and × on the right, and a bar at the top reads AI edit 1 of 4 with arrows, Skip all and Apply all](/screenshots/chat-edits-in-note.png)

What can be edited:

| Target | Editable |
|---|---|
| Your notes ("this note" in the chat beside a note, otherwise by title) | Yes. In a chat limited to a folder, only that folder's notes |
| Skills you made ("skill: title") | Yes |
| AI-made knowledge (topics, answers, summaries) | No |
| Built-in skills (such as the knowledge schema) | No |
| Other people's notes in a shared folder | No |
| Blocks with links, @ mentions, math, and the like; tables and images | Can't be rewritten or deleted; you can add after them |
| Charts | Their look and the columns each series plots can be changed (see "Asking for a chart look" below); they can't be rewritten or deleted as text |
| Calculations | Their formulas can be rewritten (see "Asking for a calculation" below); they can't be rewritten or deleted as text |
| Python | A new block can be added (see "Asking for Python" below). To rewrite the code of a block already in the note, use the block's **Ask AI** |

### Asking for a chart look <Badge type="tip" text="Added in v0.185.0 (2026-12-03)" /> {#asking-for-a-chart-look}

Ask the chat something like "use the err column for error bars and reverse the x axis" or "connect the points in table order and keep the axes to the same scale", and the AI suggests a new look for the chart. You can shape a figure in words instead of looking for the setting.

- A **Chart style** card appears under the answer. It draws the chart as it will look after **Apply**, and lists what changes, such as "X axis Reverse direction: Off → On"
  ![A Chart style card under an answer: the chart drawn with its new axis names and wide aspect, the chart type buttons and the X and Y columns below it, then the list of axis name, aspect ratio and connect-by changes, and under "Which columns are plotted changes" the error column becoming height_sd_mm, with Skip and Apply buttons](/screenshots/chat-chart-style-card.png)

- <Badge type="tip" text="Added in v0.208.0 (2026-12-08)" /> Before you apply, you can switch the chart type (**Line**, **Scatter**, **Bar**, **Histogram**, **Box plot**) and the X and Y columns of each series below the chart; it redraws at once and **Apply** uses your choice. Finer changes — axes, legend, colors — are made in the note's chart after you apply it

- When the columns a series plots (X, Y or error) change, they are listed separately under "Which columns are plotted changes", because that changes what the figure means
- **Apply**, **Skip** and **Undo** work as for text edits, and a suggestion is not applied if the chart changed after it was made
- Series names and colors stay as they are

The AI can change only what a [figure type](/notes-and-editor#chart-figure-types) can set (kind, axis names, ranges, reversed and log axes, equal axis scales, how lines are drawn, the legend, panels, a second Y axis on the right, stacked bars, fitted lines, marks and so on), the columns each series plots, and the chart's [annotations](/notes-and-editor#the-time-series-table-and-charts). Ask "label the peak at 26.6 with (111) and point an arrow at it" and the AI reads the position from the table and suggests the label and arrow; the card lists what is added or removed ("Annotations: 3 → 5"). <Badge type="tip" text="Added in v0.218.0 (2026-12-11)" /> Suggested annotations replace the chart's current ones, so check the list before you apply. The same works when you ask for a [new chart](#asking-for-a-new-chart). It can't add or remove series, switch a series to another table, or change other notes. Columns are chosen from the table the series already reads.

What the AI receives is the chart's settings and the column names of the tables it reads. In the chat beside a note, the note's text (tables included) is sent as before.

<Badge type="tip" text="Added in v0.191.0 (2026-12-04)" /> You can ask for "a fitted line" or "a line at the upper limit of 7.5". When the marks change, the card lists them before and after; a fitted line shows as a series change, such as "Fitted line: Off → On".

<Badge type="tip" text="Added in v0.197.0 (2026-12-06)" /> You can also ask for a [box plot](/notes-and-editor#the-time-series-table-and-charts), such as "a box plot of loaf height by flour" — for a chart already in the note, or as a [new chart](#asking-for-a-new-chart). The column that splits the boxes shows on the card as **Group**, among the columns the series plots.

If you ask for a figure Graphium can't draw yet (a heatmap, or points colored or sized by a value), the AI says so briefly and suggests nothing.

### Asking for a new chart <Badge type="tip" text="Added in v0.189.0 (2026-12-03)" /> {#asking-for-a-new-chart}

If a note has a table, you can ask the chat for a figure even when there is no chart yet ("draw a figure of this measurement"). The AI suggests adding a chart that reads the tables in the note.

- A **New chart** card appears under the answer. It draws the chart as it will look in the note, and shows where it goes and what differs from the default look. <Badge type="tip" text="Added in v0.208.0 (2026-12-08)" /> As on the Chart style card, you can switch the chart type and the X and Y columns of each series below the chart before you apply
  ![A New chart card under an answer: the chart itself (oven temperature as a curve in the upper panel, steam as thin vertical lines in the lower panel), the chart type buttons and the X and Y columns of each table below it, the place (right after the table of series 1), then the settings that differ from the default, with Skip and Apply buttons](/screenshots/chat-new-chart-card.png)

- Press **Apply** and the chart is added to the note, right after one of the tables it reads or after the paragraph named on the card. **Undo** removes it
- Series can come from different tables. A measured curve in the upper panel and a peak list from another table as thin vertical lines in the lower panel can be one suggestion
  ![The chart after Apply: the oven temperature as a curve in the upper panel, and three bursts of steam from another table as thin vertical lines in the lower panel, on one time axis](/screenshots/chart-curve-and-lines.png)

- A chart can only read tables and data tables in the same note. It can't be made from tables in other notes or from data that is not in a table
- The AI does not set series names, colors or a caption. Add them in the settings panel afterwards

What the AI receives is the tables' names and column names. In the chat beside a note, the note's text (tables included) is sent as before.

The AI can't add a series to a chart that already exists. If you ask for more data, it suggests a new chart.

### Asking for a calculation <Badge type="tip" text="Added in v0.211.0 (2026-12-08)" /> {#asking-for-a-calculation}

If a note has tables, you can ask the chat to work numbers out from them ("convert the thermal diffusivity to thermal conductivity, fit it against temperature and bring it onto the ZEM temperatures, then calculate ZT"). The AI suggests a [Calculation](/notes-and-editor#calculations) block that reads the tables by name.

- A **New calculation** card appears under the answer. It shows where the block goes, its name and the formulas as written
- Before suggesting, the AI calculates the formulas once with the note's current tables. If a line can't be calculated (a misspelled column name, units that don't match), the AI fixes it first
- Press **Apply** and the Calculation block is added to the note and shows its results right away. Change a value in a table and the results follow. **Undo** removes it
- You can also ask for new formulas in a Calculation block that is already in the note ("make the fit cubic"). The card shows the old and the new formulas. If you changed the formulas after the suggestion was made, it is not applied
- When a table already holds the values the calculation should produce (such as a [note made from an Excel file](/materials-and-citations#excel-calculations-to-a-note)), the AI checks them row by row before suggesting. The card says **Matches the values in the table: 8 of 8 columns**, the matching columns are listed under **Writes back to**, and the block writes them back when you apply it. If some rows cannot match because of the data itself (a value typed over a formula, for example), the reason is shown on the card. A column with rows that hold a value although their inputs are empty is not written back (writing would erase those values)
- The AI is asked to put values you didn't give (a density, a heat capacity) on named lines with a placeholder and to say so in the answer. Replace those lines in the block after you apply

What the AI receives is the tables' names and column names. In the chat beside a note, the note's text (tables included) is sent as before.

If you run the same calculation again and again, keep the tables and the Calculation block as a [template](/notes-and-editor#reusing-a-calculation-table).


### Asking for Python <Badge type="tip" text="Added in v0.227.0 (2026-12-22)" /> {#asking-for-python}

For work a Calculation block's formulas can't do (making a new table from tables, checking many rows at once, building a report table from input tables), ask the chat ("make a table of the plan summed by category"). The AI suggests a [Python](/notes-and-editor#python) block that reads and writes the note's tables by name.

- An **Add Python** card appears under the answer. It shows where the block goes, the tables named in the code, the number of lines, and the code as written
- Press **Apply** and the Python block is added to the note. **Adding it does not run it.** Read the code, then press **Run**. The first time it writes to a table or column, you are asked first ([how it stays safe](/notes-and-editor#python-safety))
- New tables are made when the code [writes a whole table](/notes-and-editor#python-tables). The card's table list also shows names that are not tables yet. It only lists tables whose names are written out in the code, so check the code for which tables it reads and writes
- For formulas over a table's columns or unit conversions, the AI suggests a [Calculation](#asking-for-a-calculation) instead

You can also have a template made from an empty note. Ask "add an input table for the budget and Python that sums it by category", and the card lists the input table and instructions to add, followed by the Python block.

## The Composer (⌘K / Ctrl+K) {#the-composer-k}

Press `⌘K` (`Ctrl+K` on Windows/Linux) to open the Composer — one input for both "find a note" and "ask the AI". The AI half needs a registered AI model; the search half does not. `Esc` closes it. The **Search** button at the top of the left nav opens the same Composer.

The box looks like a search box: a magnifying glass on the left and the placeholder **Find a note or an asset...**. Searching never uses the AI. Only the **Ask AI** row after the results, or `⌘Enter`, sends your words to it. Right after it opens, you see the input and your recent notes and Knowledge pages — no hints, suggestions or buttons.

Both halves are live everywhere — not only while editing a note. Open `⌘K` from the note list, the materials gallery, the Knowledge hub, or with nothing open at all, and you can still search *and* ask the AI a fresh question. The search-only form still appears when no AI model is registered at all <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" /> — the search half needs no AI, so `⌘K` still opens.

### Finding notes

As you type, matching notes appear instantly, searched by title, headings, labels, and author — and by the words in the note body, through the same on-device full-text index the AI chat uses <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" />. A body match shows an excerpt around the matched words under the title, so you can tell why a note is listed before opening it. Title and heading matches rank above body-only matches. Two filter tokens narrow the list:

| Token | Filters by |
|---|---|
| `#label` | Notes containing that label |
| `@author` | Notes by that author |

Your own notes and the AI's Knowledge pages (Topics, Claims, Summaries, and so on) are listed separately, under **Notes** and **Knowledge**, so a busy Knowledge layer never pushes your own notes off the list. <Badge type="tip" text="Added in v0.98.1 (2026-10-27)" /> Each section shows its top matches — 8 notes, 5 Knowledge pages, 4 memos, 4 shared entries, 4 assets — and ends with **Show N more** when there are more; choose it (with the mouse, or `↑`/`↓` and `Enter`) to expand that section in place, up to 50; if there are still more, a line under it suggests adding words to narrow the search. With an empty input you get **Recent notes** and **Recent Knowledge**. Press `Enter` to open the highlighted note. A small hint at the right end of the highlighted row says what the keys do: **↵ open alongside · ⇧↵ go there** while you are editing a note, **↵ open** otherwise.

When you open a note from a result, it scrolls to the first block that contains your words and outlines it for a moment. If the words aren't in the body, the note opens at the top.

<Badge type="tip" text="Added in v0.102.0 (2026-10-29)" /> While you are editing a note, choosing a note or Knowledge row — a click or `Enter` — opens it in the side peek next to the note you are writing, so you can look at two notes side by side without linking them. If a peek is already open, its note is replaced. Nothing is recorded as a link, so the provenance graph is unchanged. To move to the note instead, use **Open full screen**, the button at the right end of the row, or press `⇧Enter` (`Shift+Enter`). The row of the note you are editing, and every row when no note is being edited (the notes list, for example), still open full screen.

![The Composer opened from a note: the highlighted row opens alongside on Enter, and the button at the right end of each row opens it full screen](/screenshots/composer-open-alongside.png)

### Finding memos <Badge type="tip" text="Added in v0.129.5 (2026-11-10)" /> {#finding-memos}

[Memos](/mobile#the-memo-gallery) are searched too, and listed under **Memos**, between Knowledge and shared entries. A memo matches when every word you type appears somewhere in its text — in any order, even across line breaks — or when its folder name matches. A memo containing your words exactly as typed ranks above one where they are scattered. Memos have no title, so each row shows a line of the memo itself, starting a little before the first match, with the matched words highlighted.

Selecting one opens the memo in the same peek you get from a memo source elsewhere: next to the note while you are editing one, or in the list's side peek otherwise. Memos you have archived or moved to the trash are not listed. Memos already inserted into a note are still listed, since the memo itself is still in your memo list.

For a memo attached to a material or a note, the original is listed under the memo's text. If the memo quotes a sentence from a material, that sentence is shown too, so a memo you rewrote as your own question still tells you what prompted it. The sentence is not repeated when the memo already contains it.

The words on the right say where it opens:

| Original | What opens |
|---|---|
| PDF, with a quoted sentence | **Open at the quoted text**. The sentence is marked |
| PDF, with only a page | That page |
| Web page or Word file | **Open from the top** |
| Note | **Open the note**, from its top, even when the memo is attached to a paragraph |

If the original material or note cannot be found, the memo says so and there is nothing to press. The quoted sentence stays.

![A memo opened next to a note. Under your own question are the quoted sentence and the PDF it came from, with its page and "Open at the quoted text"](/screenshots/memo-peek-origin.png)

Like assets, memos stay out of the empty-input view and out of `#label` / `@author` queries.

### Finding assets <Badge type="tip" text="Added in v0.35.0 (2026-08-13)" /> {#finding-images}

Assets are searched alongside the notes and listed under **Assets**. Images you have [read with OCR](/materials-and-citations#reading-text-from-images-ocr) match on their file name and on the words read out of them; PDFs, URLs, documents and data files match on their name and on their text (the text of a PDF or Word file, the slides of a PowerPoint file, the text of [older Office files](/materials-and-citations#older-office-files), the words in [CSV and Excel tables](/materials-and-citations#searching-tables), the excerpt and description of a URL) through the same full-text index <Badge type="tip" text="Added in v0.39.0 (2026-08-17)" />. Each row carries a thumbnail — or a type icon for non-images — and an excerpt around the match, so two similar screenshots, or two papers, are told apart before you open either.

Selecting one opens the materials gallery on that asset's tab, with the asset in the side peek — rather than jumping to a note. <Badge type="tip" text="Added in v0.102.0 (2026-10-29)" /> While you are editing a note, it opens in the side peek next to the note instead — the same peek you get by clicking an `@` mention of the asset — and **Open in materials gallery**, the button at the right end of the row, or `⇧Enter` (`Shift+Enter`) takes you to the gallery. One asset can be used by several notes, or by none, and the peek lists the notes that use it.

Assets stay out of the empty-input view and out of `#label` / `@author` queries; both of those are about finding notes.

![The Composer listing an image of an oven panel under Assets, found by the word "setpoint" read from inside it](/screenshots/composer-image-search.png)

### Asking the AI

The last row of results is always **Ask AI: "your text"** — select it, or press `⌘Enter` to send your input straight to the AI regardless of what is highlighted. The answer opens full-screen, as a new conversation of its own — not the open note's chat panel, even if you had a note open when you asked. If you asked from a note's screen, that note is attached above the conversation as a citation chip, which you can remove with its × (skill pages are not attached); while attached, its content is handed to the AI as context. The Composer has the same **Grounding** chip and web-search warning as the chat panel. Once you have typed something, the chip sits just under the **Ask AI** row, right-aligned and without a label, with **External**, **Records in Graphium** and **This note** to choose from. Pick what the AI should draw on before you send. **This note** appears only while a note is open (not an empty one, or one marked **Don't reference**; an empty note is still attached, so you can insert the answer into it), and is then the default: only the attached note is passed, and your other notes and Knowledge are not searched. With no note open, the default is **Records in Graphium**.

## Skills: saved prompt templates

A skill is a reusable instruction document — for example a writing-voice guide or a domain glossary — that Graphium can add to the AI's instructions. In the app they are called **AI rules (skills)**. Open **Settings → AI** and press **Open** on the **AI rules (skills)** row to see the list (the row appears once an AI model is registered). Graphium ships with built-in system skills, which cannot be deleted but can be edited and restored with **Reset to default**.

At the top of the list, a short note says what a skill is for, and **Start from an example** offers three: **Keep units and significant figures consistent**, **Keep technical terms consistent** and **Answer briefly, conclusion first**. Pressing one opens the New Skill dialog with the title, description, **Where to use** and body already filled in; nothing is saved until you press **Create**. Once you have a skill of your own, the three are folded into one **Start from an example** button. The built-in skills are a starting point too: rewrite them as you like.

Each skill's **Edit** dialog controls:

| Setting | Effect |
|---|---|
| Description | Shown as a label in the list ("not sent to the AI — the AI reads the prompt body") |
| **Language** | **All languages** / **Japanese** / **English** — "Applied only when the generation language matches." |
| **Where to use** | Check the places where the skill applies: **Chat**, **Knowledge**, **Procedure extraction**, **Recording summary**, **Handwriting reading**. The list and the banner on an open skill show the places you picked |

Skills are ordinary documents: click one to edit its prompt body like any note.

![The New Skill dialog for a bakery skill: title, description, language, and Where to use with only Procedure extraction checked](/screenshots/skill-where-to-use.png)

### Where a skill applies <Badge type="tip" text="Added in v0.224.0 (2026-12-21)" /> {#skill-where-to-use}

In the places you check, the skill's text is **added to the end** of the instructions Graphium sends to the AI. It does not replace Graphium's own instructions.

| Place | What the skill reaches |
|---|---|
| **Chat** | AI chat |
| **Knowledge** | Rewriting and merging Topics, summaries of materials, rewriting Answers (Q&A), and extracting Claims (from notes, and from PDF, Word, URL and AI conversations) |
| **Procedure extraction** | Making a procedure note from a URL, PDF or Word file, and the steps part of an experiment plan made from a chat answer |
| **Recording summary** | The summary of a recording, and making it again. Not applied when hiding names and contacts is on for that recording, so a skill cannot undo the hiding |
| **Handwriting reading** | Reading paper annotations, and transcribing a handwritten page |

What does not change:

- **The output format.** The JSON shape, the kinds of labels and the way citations are written stay as Graphium defines them. If a skill asks for another format, that part is ignored.
- **Judging steps.** Skills do not reach duplicate checks, source checks, upkeep checks, sorting into Topics, translation, or cleaning up transcripts. Their defaults were set by measuring, so they are not open.
- **When no skill applies**, the instructions are the same as before.

A skill written for one field may meet a material from another. Graphium tells the AI to ignore a skill when the material is outside the field the skill describes. This is an instruction, not a guarantee.

A procedure note or experiment plan made with skills keeps their titles (the stored field is `generatedBy.skills`). A shared copy of the note does not carry these titles. Claude and other tools that use Graphium through MCP get the same skills when they extract procedures or write Topics.

For example, a baking team might write a skill for **Procedure extraction** and **Knowledge** like this:

```
Always keep the baking temperature and time as step conditions.
Name the operations "mix", "proof", "shape", "bake" and "cool".
Write flour as a material, and its protein content as an attribute.
```

Then a recipe PDF gives steps that carry the temperature and time, and a Topic about proofing uses the same terms.

**Skills made before this setting existed.** They keep their old reach until you choose the places again: chat, plus extracting Claims from notes, adding to an existing page, and regenerating. This includes the two built-in voice skills. The list shows **Chat** and **Knowledge** for them. Newer places, such as writing Topics, do not reach them until you open the skill and save the places once. A skill you make now applies exactly where you check.

I measured a skill for procedure extraction on materials papers. The result and the skill text I used are in [Skills in procedure extraction](/evaluations/skills-in-procedure-extraction).

The built-in **Knowledge Schema** is not one of these: Graphium always supplies its saved body as a separate instruction when an assistant helps with Knowledge, or when Topics, Answers, and Claims are generated. The first saved default follows the UI language at creation time and does not change when you later switch the UI. To replace it deliberately, open the Schema and use the confirmed **Switch to Japanese** or **Switch to English** action; the previous body stays recoverable in History. It defines structure, citations, revision, and upkeep rather than writing voice; it can be edited and reset like a system skill, but cannot be deleted. <Badge type="tip" text="Added in v0.81.1 (2026-09-18)" />
