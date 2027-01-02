# Getting started

Ten minutes, one running example. By the end you'll have a real note, a memo caught on the fly, a link between two notes, a version you can always come back to, and a feel for where the deeper layers live. We'll use a bread-baking trial — swap in your own experiment, essay, or study session as you go.

## 1. Open Graphium

No account, no sign-up. Pick whichever fits:

- **Try it in your browser** — [kumagallium.github.io/Graphium/app](https://kumagallium.github.io/Graphium/app/). Notes live in this browser's storage, so treat it as a way to kick the tires.
- **Desktop app** — for durable files on disk and the AI features. See [Desktop app](/desktop-app) and [Storage & sync](/storage-and-sync). On the welcome screen the first time, press **Change…** to choose the folder your notes are saved in.
- **Look at example notes** — [Example notes](/examples) opens seven notes you can make in Graphium, one at a time, each in a sample of its own.
- **Look at a sample notebook** — [kumagallium.github.io/Graphium/app/?demo=bread-en](https://kumagallium.github.io/Graphium/app/?demo=bread-en). Twelve bread-baking notes come preloaded, together with the topics, claims and insights an AI actually built from them and a few recorded chats. A small card at the bottom right walks you through three stops: a record, the topic the AI built from the records, and a recorded chat. No AI connection is needed. The sample lives in its own storage, so anything you add there stays out of your own notes; the bar at the top takes you back with **Go to my notes**.
- **Look at a sample lab notebook** — [kumagallium.github.io/Graphium/app/?demo=thermo-en](https://kumagallium.github.io/Graphium/app/?demo=thermo-en). The same kind of sample, built from twelve notes of a made-up thermoelectric materials study: solid-state synthesis, XRD and Seebeck measurements, including a run that did not reproduce. It works the same way as the bread-baking sample above and needs no AI connection.

![The sample notebook — the walkthrough card and a recorded chat](/screenshots/sample-walkthrough.png)

Prefer to watch first? This one-minute video (no sound) shows the same flow end to end: a folder of records goes in, topics emerge, and an AI answers from those records.

<!-- The video is served by the app, not the manual, so it only plays on the published site (/Graphium/demo/). -->
<video controls preload="none" playsinline :poster="'/Graphium/landing/hero.png'" :src="'/Graphium/demo/graphium-demo-en.mp4'" aria-label="One-minute demo of Graphium" style="width:100%;border-radius:8px;border:1px solid var(--vp-c-divider)"></video>

Everything in steps 2–5 works in the plain browser version.

## 2. Write your first note

Click **+ Note**, give it a title, and write what you know going in — the plan, the amounts, a stray hunch:

```
Bread dough trial #3

Trying a longer ferment than trial #2.
Bread flour 300 g / water 200 g / dry yeast 3 g / salt 5 g
Hunch: the crumb was dense last time because the proof was too short.
```

![Your first note — a title and a few plain lines is all it takes](/screenshots/first-note.png)

That's a complete Graphium note. It's a regular block editor — headings, lists, tables, images, formulas are all one `/` away — and it saves as you type (`⌘S` works too, `Ctrl+S` on Windows/Linux). No labels, no structure, no ceremony required.

Not sure what to write? An empty note shows a few [example notes](/examples#in-the-app) you can open beside it.

## 3. Catch a thought without opening a note

Two hours later the oven timer rings and you think *"crumb looks better when the ferment runs 45 min"* — but you're in the middle of something else. Press `⌘⇧M` (`Ctrl+Shift+M`), type it, hit `⌘Enter`. Done.

![The quick memo dialog — capture first, file never](/screenshots/quick-memo.png)

The memo lands in **Memos** (at the top of the sidebar's **Notes** tab), out of your way, until you want it: insert it into a note with `/memo`, or leave it as raw material. On your phone the same capture-first idea goes further — photos, voice, links — see [Mobile capture](/mobile).

## 4. Link it to what you already know

Back in the note, type `@` and start typing another note's name — pick it, and the two notes are linked. The menu also offers your memos, materials, AI-generated knowledge, and a **Create a new note…** escape hatch, so a link is never more than a few keystrokes away.

![The @ menu linking to other notes and knowledge](/screenshots/at-mention.png)

Renaming a note updates every link to it, so nothing rots. Each link feeds the note's neighborhood graph (the icon on the right), and the network gets more useful the more you toss in.

## 5. Change your mind safely

Ready to rewrite the recipe for trial #4? Press `⌘⇧S` first (`⌘⌥S` if your system takes it). That pins the current state as a version in the **History** panel, where every save is already recorded — including who made it, you or an AI. Open a pinned version read-only any time, or **Fork from here** to branch a new note off a past state and explore in a different direction.

![The history panel with a pinned version and the revision list](/screenshots/history.png)

Delete boldly, too: notes go to **Trash & Archive**, not oblivion. The details are in [History and versions](/notes-and-editor#history-and-versions).

## Going further — three doors

The basics above are the whole obligation. Behind them are three optional doors — open the ones that match how you work.

### Make your process visible with steps <Badge type="tip" text="Added in v0.23.0 (2026-07-28)" />

When a note describes something you *did*, steps turn prose into a traceable record:

1. Type `/` and choose **Step** (under **Advanced**). A step block is a container for text, tables, and images; split steps by one piece of work you would repeat to reproduce the result (weigh, mix, bake). Name it `Mix` and move the ingredient line inside. While a step has no text yet, a faint line prompts you to write.
2. In the **Steps** panel that opens on the right, press **Add step** and add `Ferment`, then `Bake`. Under each step title, write its ingredients and tools with **+ Material or tool**, its conditions with **+ Condition**, and its results with **+ Output** (see [step fields](/labels-and-provenance#step-fields)). You can also click **Next step** → **Create new** in a step's header. Graphium links the order for you (the **Prev step** chip rewires it; branches are fine, only cycles are blocked).
3. Optionally, you can also select a word inside a step and give it a label from the toolbar's second row: **Material** (`⌘⇧I`), **Tool** (`⌘⇧E`), **Condition** (`⌘⇧P`), **Output** (`⌘⇧O`).

![Two linked steps, Mix and Ferment. Under each numbered title are the Used, Conditions and Made fields, and the text follows below them](/screenshots/step-block.png)

You can write anything inside a step, including the purpose or what you noticed. Only what you label (what you used, amounts, conditions, results) goes into the graph; plain sentences stay as reading. To keep an observation apart from the body, you can attach a memo to the step ([block-anchored memos](/materials-and-citations#block-anchored-memos)).

There is no generate button — the **Steps** panel redraws as you edit. Steps become nodes, labels hang off them, and shared items flow between linked steps. You wrote a recipe; you got a traceable record of the run, exportable as standard **PROV-JSON-LD**.

![Editor with labels and the provenance graph that builds as you write](/screenshots/editor-with-graph_en.png)

Label as much or as little as you like — **the graph only shows the parts you chose to mark.** The full story is in [Labels & provenance](/labels-and-provenance).

### Write with AI beside you *(needs AI)*

Register a model once — bring keys for Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint ([Setting up AI](/ai-setup)). Then the chat panel discusses the note you're in, and `⌘K` (`Ctrl+K`) opens the Composer: type to jump to a note, or press `⌘Enter` to ask the AI with your own notes as context. Answers cite the notes they drew on, so you can check them. See [Chat & Ask](/ai-chat-and-ask).

### Turn notes into knowledge *(needs AI)*

Choose **Add to Knowledge** in a note's `⋯` menu and Graphium distills it into short, editable pages — **Summaries**, **Claims**, and **Insights** — each citing the notes it came from. An **In Knowledge** chip then appears in the note's header (click it to open the pages), and the results live in the sidebar's **Knowledge** tab. As your notes evolve, regenerate the pages; knowledge follows your notes, not the other way around. See [Knowledge layer](/knowledge-layer), and [World grounding](/ai-grounding) for checking claims against outside knowledge.

![The In Knowledge chip in the note header, next to the link icon and the ⋯ button](/screenshots/add-to-knowledge-chip.png)

## Where this project stands {#where-this-project-stands}

Graphium is a personal open-source project, not a finished product. It is built to find out three things:

- Can records that have gone to sleep be turned back into something you can search?
- Can what you wrote yourself, and what an AI handed you, both be kept in a form you can trace back to its source?
- Can your team, and AI, read and use that same record?

**What you can count on**

- In the desktop app, each note is one JSON file and each material stays in its original format, on your computer. The browser version keeps notes inside the browser, so export them to take them elsewhere. See [Storage & sync](/storage-and-sync).
- A newer version of the app reads notes saved by an earlier one. The reverse is not promised: an older app may open a newer note as read-only.
- Security fixes ship in the latest version. In the desktop app, the update notice says when an update includes one. See [Security](/security).

**What is not promised**

- That features will keep being added. Items marked "planned" or "on the roadmap" are intentions, not promises.
- Individual support, or a reply by a set time.
- How long development will continue.

What was measured and decided is kept in [Evaluations](/evaluations/).

## Where to go next

- **Put everything in** — [Materials & citations](/materials-and-citations): PDFs, web pages, Word files, images. Search finds it all again — even text inside photos.
- **Start from a scaffold** — type `/` and choose **Template** for a ready-made **Plan Template** or **Operation Template**; the Operation Template doubles as a worked example of labeled steps.
- **The editor in depth** — [Notes & editor](/notes-and-editor): blocks, formulas, callouts, templates, search.
- **Capture from your phone** — [Mobile capture](/mobile).
- **How your notes are protected** — [Security](/security).
- **The thinking behind it** — [CONCEPT.md](https://github.com/kumagallium/Graphium/blob/main/docs/CONCEPT.md) on GitHub.

Write as much, or as little, as you need. The deeper layers are there when you want them, and out of the way when you don't.
