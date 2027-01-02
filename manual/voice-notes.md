# Voice notes <Badge type="tip" text="Added in v0.91.0 (2026-10-20)" /> {#voice-notes}

A meeting is full of decisions that nobody wrote down. A **voice note** records a meeting — or just your own voice — on your computer, turns it into text there, and lets you walk from a decision in the summary back to the sentence someone actually said.

- **No bot joins the call.** Graphium records what your computer plays and what your microphone hears, so it works the same for Zoom, Teams, Gather, or a browser tab.
- **Audio never leaves your computer.** Recording and transcription both run locally; the only network use is the one-time download of the speech model, which Graphium starts for you. See [the FAQ](/faq) for the numbers behind this.
- **It is a block in a note.** The transcript sits in your note like any other block, so you can write around it, summarize it, and link to it.

::: info Desktop app only
Voice notes need the [desktop app](/desktop-app). In the browser and on a phone, a voice note block shows **Recording isn't available on this device** or **Can't be read on this device** — the note itself still opens, and the block comes back to life when you open it on the desktop.
:::

## Starting a voice note {#starting}

There are two ways in.

| Where | What happens |
|---|---|
| **+ Note ▾** → **Voice note** | Creates a new note titled "Voice note …" with the voice note block at the top. The note goes into the **Voice notes** folder, so it doesn't land in Unfiled (you can change its folders afterwards) <Badge type="tip" text="Added in v0.129.15 (2026-11-12)" /> |
| `/audio` in any note | Inserts the block at your cursor (the slash menu entry reads **Audio (transcribe at this spot)**) |

![The menu behind the arrow of + Note: Blank note, Voice note, From a template…](/screenshots/new-note-menu.png)

Either way, the block is placed **ready, not recording**. It shows a **Voice note** header with **Start recording**, and nothing is captured until you press that button. A ready block can wait in a note for as long as you like — start it when the meeting does.

## Recording {#recording}

Before the first sentence, the block shows what you are agreeing to:

- **By starting, you confirm that all participants have agreed to being recorded and transcribed.** Tell people. Graphium records the call quietly; asking is your job.
- **Also record the other side (for online meetings)** is on by default. Turn it off to record only your own voice — the block then says **Only your own voice will be turned into text**, which suits dictating thoughts or an in-person chat.
- **Headphones keep the other side's voice out of your microphone.** Use them for online meetings. Without headphones, the speakers' sound reaches the microphone too and the same words are transcribed twice.

![A voice note block before recording: the Voice note header with Take notes, the consent line, the checked option to also record the other side, the headphones hint, and a Start recording button.](/screenshots/voice-note-ready.png)

Press **Start recording** and the header changes to **Recording** with a running timer. Press **Stop** when you are done, either on the block or at the top of the left sidebar. While recording, the sidebar shows the elapsed time, the two levels (**Others** and **Me**) and **Stop** in place of the logo, so you can stop from any screen; when the sidebar is collapsed, they appear in the narrow strip. <Badge type="tip" text="Added in v0.177.2 (2026-12-01)" /> Once you stop, the recording is saved to your **Audio** materials ("Meeting …", a `.wav` file) and the block fills in the rest. A recording also stops and saves itself at the three-hour limit, and when you close the window.

A recording takes about 230 MB an hour. When the disk you save to drops below 2 GB of free space, Graphium tells you while recording and shows a warning mark in place of the levels. Recording continues even if the disk fills up: up to about 33 minutes of sound is held until it can be written, and the rest is saved once there is space. Anything beyond that becomes silence, and Graphium tells you how long it was when you stop. If it says part of the recording isn't saved yet, free up space before quitting Graphium.

![A voice note block while recording, with a red dot, Recording, the elapsed time 00:00:30, a Take notes button and a red Stop button above four lines of Others and Me conversation, and below it the top of the left sidebar, where the logo is replaced by a red dot, 00:30, two level meters and a Stop button.](/screenshots/voice-note-recording.png)

### Permissions {#permissions}

| Platform | What the first recording asks for |
|---|---|
| **macOS** | **Screen recording permission** to hear the other side (System Settings → Privacy & Security → **Screen & System Audio Recording** → allow Graphium), and **microphone** access for your voice |
| **Windows** | Microphone access, if Windows asks |

Recording the other side on macOS needs **macOS 12.3 or later** (the system feature it uses arrived then). On macOS 11 or 12.0–12.2, Graphium still runs and can record your own voice — turn off **Also record the other side (for online meetings)** before you start.

On macOS, if the permission is missing Graphium says **Screen recording permission is needed** and offers **Open Settings**. After you allow it, **restart Graphium** (the **Restart** button in the same message) — macOS only applies the permission to a freshly started app.

If the microphone cannot be used, Graphium keeps recording the other side, and when you stop it says which side is missing — for example **Recording saved to Assets (your voice isn't included)**.

## Taking notes during the meeting <Badge type="tip" text="Added in v0.96.0 (2026-10-26)" /> {#notes}

**Take notes** in the block's header creates a notes page named after this voice note ("Notes for …"), puts an @ link to it right below the block, and opens it in the side peek. You can write in it while the block keeps showing what is said. Press the button again — it now reads **Open notes** — to reopen the same page.

**Clean up** and **Summarize** read this notes page first, then what you wrote around the block in this note, as hints for what the meeting is about and which words are likely (up to 2,000 characters in all). Only the notes page made with this button is read; other pages you @ link are not. Notes pages are ordinary notes, so they also show up in search and in **Add to Knowledge**.

## The transcript block {#transcript-block}

![A finished voice note block with the Summary tab open: Take notes, Play and Write out in the header, the Hide names and contact details checkbox, the Transcript, Clean copy and Summary tabs, then an Overview, What was discussed with two topics and their points, and Decisions, To-dos and Open questions, with a time on each point and item](/screenshots/voice-note-block.png)

While you record, lines appear in the block with a delay of about **20 seconds**: Graphium transcribes the audio in windows as they fill, cutting each one at a pause in the conversation, and finishes the rest after you stop. The header shows **Transcribing · N utterances** while it works and when it is done a block with tabs returns to the **Voice note** heading (a block without tabs, for example when no AI model is set up, settles to **Transcript**).

- **Others / Me.** Each line starts with its time and **Others** (the people on the other side) or **Me** (your microphone). The two sides are kept apart from the start, so the labels are not a guess.
- **Play, and click a time.** **Play** plays the recording. Once the recording can be played, each time is a small button with a ▶ mark — in the Transcript, Clean copy and Summary tabs alike — and clicking it plays from that line (**Play from this line**). The audio loads the first time you press play. Playback mixes both sides to the center.
- **Fold / Open, Show all.** A long transcript shows the most recent 20 lines; **Show all (N more)** reveals the rest and **Fold** hides the block's body.
- **Three tabs, one block.** <Badge type="tip" text="Added in v0.92.0 (2026-10-20)" /> A finished block has **Transcript**, **Clean copy** and **Summary**. All three stay inside the block: speech recognition is good but not perfect, so nothing it wrote lands in your note until you choose to add it.
- **Clean copy.** **Clean up** asks your AI model to remove the ums and ahs, fix words the speech model misheard (using the conversation and your **Frequent terms**), and break the text into short paragraphs. It is labeled **Tidied by AI. Check what was actually said under Transcript** — the **Transcript** tab keeps what was heard, untouched — and lists the words it changed (**Words the AI corrected: …**), so a wrong correction is easy to spot. **Clean up again** redoes it.
- **Take notes in the note.** <Badge type="tip" text="Added in v0.92.0 (2026-10-20)" /> Write the agenda or memos in the note around the block, as you normally would. The clean copy uses them to tell what the meeting is about and which words are likely, and the summary uses them to judge what mattered (every summary item still points to what was said). A line of agenda before the meeting is often enough to turn a misheard word into the right one; how well this works also depends on the AI model.
- **Write out.** First pick what — **Transcript (original)**, **Clean copy** or **Summary** — then where it goes. **To this note** adds it below the block as ordinary paragraphs you can edit — this is where you fix the last misheard words — after whatever you added before. **To a new note** puts it in a minutes page ("Minutes of …") instead, so this note keeps only your notes and the block: the first time creates the page with an @ link back to this note and puts an @ link to it below the block, and later ones are added to the end of the same page (it then reads **To the minutes note**). **Markdown (.md)** or **Text (.txt)** saves just that part as a file. A file leaves Graphium, so it carries no provenance; with names hidden, it holds the hidden text only. Press → to open the second level from the keyboard and ← to go back.
- **Without an AI model.** If no AI model is set up, the block shows only the transcript, and **Write out** adds it. A clean copy or summary you made earlier stays readable in its tab.
- **Blocks from v0.91.** A block you expanded with **Expand to paragraphs** in v0.91 keeps its short header (**Expanded (N utterances)**) and **Show original**.
- **If it stops partway.** **Transcription stopped partway** means it did not finish. What was transcribed is kept and can be cleaned up, summarized and written out. Open the recording in your [materials](/materials-and-citations) and use **Transcribe** to run it again. The earlier result stays until the new run finishes, and lines from parts where the audio wasn't saved are kept. When the audio is shorter than the recording, the block shows how far it is saved.

![The Write out menu open on a voice note block: the first level lists Transcript (original), Clean copy and Summary with Clean copy highlighted, and the second level lists To this note, To a new note, Markdown (.md) and Text (.txt).](/screenshots/voice-note-write-out.png)

The words themselves live with the recording in your materials, not inside the note file, so a long meeting does not make the note heavy. Sharing the note does not send the recording or its transcript. To pass on what was said, use **Write out** to put the transcript or the clean copy into the note before you share it.

## Summary and provenance {#summary}

In the **Summary** tab, **Summarize** asks your AI model for what mattered. It works from the clean copy when there is one — clean up first, so misheard words stay out of the summary — and from the transcript otherwise:

- **Overview** — two or three sentences on what the conversation was about and where it ended up.
- **What was discussed** — the conversation topic by topic, in the order it happened, with a few points under each saying what was actually said. This is where explanations, questions and discussion that led to no decision go, so the summary still tells you what a meeting was about when nothing was decided. The model is asked for at most one topic per six minutes of talk (between 2 and 12), so a long meeting is not cut into fragments.
- **Decisions**, **To-dos** (with **Owner** and **Due** when the conversation named them), and **Open questions**, each as a short bullet.
- **Every point and item shows the times it came from.** Click a time to play the recording from that line and check the AI against what was said.

Press **Summarize again** to redo it. To put it in your note, choose **Write out** → **Summary**: it arrives under a **Summary** heading with the line **Summarized by AI. The time at the end of each item marks where it was said in the recording**, and each item ends with its source times, after the owner and due date of a to-do. Adding it again replaces the summary you added before; if you edited that one by hand, Graphium asks first (**You've edited the previous summary. Replace it?**). A long meeting (more than about 1,200 utterances or 50,000 characters) is summarized in parts, then the overlapping items are combined into one list and the overview is rewritten for the whole meeting; the topics of each part are kept as they are, in order. The AI is asked to replace a decision or owner that changed in a later part, but the earlier one sometimes stays ([what I measured](/evaluations/summary-and-merge-prompts)). While it runs you see **Summarizing… 1 / 3**. Each item still keeps the times it was said.

A summary made before this layout has only the three lists. Press **Summarize again** to get the overview and the topics. How long the summary is depends on what the model is asked for much more than on the model: asked only for decisions, to-dos and open questions, a stronger model returned no more than a smaller one for the same 56-minute recording. A stronger model does cover the later parts of a long recording more evenly and puts more of the reasons into each point. The measurement is in [Is a short voice-note summary the model's fault, or the request's?](/evaluations/voice-note-summary-shape).

If the reply for a part is cut off, Graphium retries that part once in two halves. If a half still cannot be cleaned up — a local model can get stuck repeating itself — the clean copy keeps the original utterances of that half in grey and says which times they cover; with names hidden, that half is left out instead. **Clean up again** retries it.

**Copy** in the **Clean copy** and **Summary** tabs copies the whole text in the same form as **Write out** — the hidden text when names are hidden.

The clean copy and the summary need an AI model; set one up in [Setting up AI](/ai-setup). They use the base model unless you pick another in [Models and settings](#settings). They send the text, never the audio, to that model. The summary is written in the language Graphium is displayed in, even if the meeting was mixed; the clean copy keeps each line in the language it was spoken. Transcription itself needs no AI model and no account. Like the transcript, the clean copy and the summary are saved with the recording, not in the note.

What you add to the note is recorded as [provenance](/labels-and-provenance): **added paragraph or summary item → voice note block → transcription → recording**. In the [PROV-JSON-LD export](/labels-and-provenance#exporting-prov-json-ld) you can follow it end to end. The transcription step is a system step, so it does not appear in the Step panel as if you had written it.

## Hiding names and contact details <Badge type="tip" text="Added in v0.94.0 (2026-10-21)" /> {#hiding}

Tick **Hide names and contact details** above the tabs of a voice note block when a meeting should not leave your trusted model with names in it — for example, when you want a frontier model to pick out topics from the note later.

| Placeholder | What it replaces |
|---|---|
| **[name]** | People's names — the speakers and anyone mentioned |
| **[organization]** | Companies, schools, clients and other organizations |
| **[contact]** | Email addresses, phone numbers and postal addresses |
| **[number]** | Account, membership, employee and other personal ID numbers |
| **[redacted]** | The words in **Always hide these words** ([Models and settings](#settings)) |

- **Clean up** and **Summarize** ask the model to replace these details, and Graphium then replaces your **Always hide these words**, email addresses and phone numbers itself, in case the model missed one. The Japanese interface uses ［人名］, ［組織名］, ［連絡先］, ［番号］ and ［伏せ字］.
- **Write out** then offers only a clean copy and a summary made with hiding on. The **Transcript** is not offered, and a clean copy or summary made before you ticked the box shows **Made before hiding** until you run it again.
- Features that read the note — **Add to Knowledge**, AI chat — see only what you added to the note. **Title with AI** also lets the model set under **AI model for voice records** read the summary made with hiding on, when the note has almost no text. AI chat no longer receives the block's utterances either. An assistant connected over MCP also gets the summary made with hiding on, even before you write it out ([details](/mcp-server#voice-note-summaries)).
- The full transcript stays with the recording on this computer, so the **Transcript** tab still shows what was heard.

![The Clean copy tab of a voice note block with Hide names and contact details ticked, showing name, contact and organization placeholders in the text, and a Possibly unmasked names: Baker line with an Add to always-hide words button.](/screenshots/voice-note-hide-names.png)

::: warning What hiding cannot do
- **The model that cleans up and summarizes still reads everything.** Hiding happens in that step, so pick a model you can trust with the raw text in **AI model for voice records** — for example, one run by your organization.
- **A model can miss a name.** Read the clean copy before you add it, and put the names that matter in **Always hide these words**. When a word just before an honorific (さん, 様, 先生 and the like, or Mr. / Dr. in English) is left in the hidden text, the tab lists it under **Names that may not be hidden**; **Add to always-hide words** adds them and hides them in the clean copy and the summary without asking the AI again. Common words such as 皆さん or お客様 are not listed.
- **It hides who, not what.** Unpublished results, compositions, amounts and ideas you have not filed yet stay in the text — hiding them would leave nothing for the topics. For such a meeting, protect the content by the model instead: use a model you trust for **Add to Knowledge** too (the knowledge model, or the base model when that is empty; [Settings](/settings)).
- **What you already added to the note stays as it is.** Ticking the box does not change paragraphs added earlier.
- A misheard name cannot be corrected, because it is hidden instead.
:::

## Audio from your phone or a recorder <Badge type="tip" text="Added in v0.137.0 (2026-11-15)" /> {#other-audio}

Audio that is not a meeting recording can be transcribed too, for example a voice memo sent from your phone (.m4a, .weba) or a .wav file from a recorder. Open the audio in your [materials](/materials-and-citations) and press **Transcribe**.

- **Audio from the phone inbox is transcribed by itself** in the desktop app, right after you import it, once the model is ready. See [Mobile capture](/mobile#sending-captures-to-your-desktop).
- **Audio from the inbox is processed one file at a time.** While a file is being processed, its button is disabled and reads **Transcribing…**. **This audio is being processed right now.** appears only if you press the button when that same file is already being processed.
- **Up to 2 hours, and 500 MB for the original file.** A longer one says **This audio is over 2 hours long. Audio up to 2 hours can be transcribed.** A file that is too large says **This audio is too large to transcribe.** The audio itself is kept either way.
- **No speaker labels.** A meeting recording separates **Me** and **Others**; this audio is not split by speaker.

## Write by voice <Badge type="tip" text="Added in v0.188.0 (2026-12-03)" /> {#write-by-voice}

Write a note without the mouse or keyboard: the note fills in as you speak. Each time you finish a sentence, what Graphium heard goes in as a paragraph at the cursor. Use it when your hands are busy, for example while wearing gloves.

::: info Desktop app and iPad app
It works in the [desktop app](/desktop-app) and the iPad app. It works without an AI model: your voice is turned into text on your device, with the same transcription model as voice notes. With an AI model connected, it can also fix mishearings and reshape what you wrote ([below](#write-by-voice-ai)). It is not available while a voice note is recording.
:::

### Starting and stopping

- **Start.** Open the circle at the bottom right of the note and press the microphone (**Write by voice**), or press `⌘⇧D` (`Ctrl+Shift+D` on Windows). If the transcription model isn't on this computer yet, Graphium says so before it starts listening, and you can download it right there with **Download**; press the microphone again when it's ready.
- **While it is on.** The top of the left sidebar shows the same display as while a voice note records: a red dot, the elapsed time, the level and **Done**. Just above the circle at the bottom right, **Listening** and **Say "next", "undo" or "done" to control it** stay on screen until you finish. If your voice is not coming through, it changes to **Not picking up your voice. Speak closer to the device**.
- **Stop.** Any one of these: open the circle at the bottom right and press the microphone (now a red square), press **Done**, press `⌘⇧D`, or say "done".

### Where it is written

- It goes in after the paragraph where the cursor is. If the cursor is in an empty paragraph, it goes there.
- Click somewhere else with the mouse and it keeps writing from there.
- No time is added to the text. The note's [edit history](/data-structure#edit-history) records the paragraph as written by voice, with the time you spoke it (shown as **By voice: 3** on that revision).

### Cues you can say

An utterance is a cue only when the whole utterance is that cue. "Next" in the middle of a sentence is written as text. Variations in Japanese, such as 取り消す or 取り消してください, are accepted too.

| What you say | What happens |
|---|---|
| "Next", "next step" (次に進んで) | Moves to the end of the next step |
| "Step 3" | Moves to the third step. "Step 3, the room is 26 degrees" moves there, then writes |
| 「ステップ 3 に室温は 26 度と入力」 (Japanese) | The same: moves to the third step and writes only the quoted words, without the closing "…と入力" (enter), "…と書いて" (write) |
| "To the firing step, ..." | Moves to the step whose title matches exactly, then writes. If it is misheard, it is written as text |
| "Undo" (取り消し, 取り消す, 元に戻して) | Removes the last thing written. After an AI reshaping, see [below](#write-by-voice-ai) |
| 全部取り消して (undo all) | Removes everything written by voice in this session |
| 最後へ, ノートの末尾に移動して (to the end) | Moves to the end of the note |
| "Done" (終わり, 終わりにします) | Ends writing by voice |

- The Japanese cues (such as 次へ, ステップ 3, 取り消し, 終わり) work too.
- In a note with no steps, "next" and "step 3" are written as text.
- When the language in the voice notes settings is **Auto**, writing by voice listens in the app's language (Japanese or English), because short utterances are easy to misdetect.

### Fixing mishearings and reshaping with AI {#write-by-voice-ai}

When an AI model is connected and the switch is on, each sentence goes in right away as pale text, and the AI replaces it with a version that has the mishearings fixed. The switch is on by default. Without an AI model, or with the switch off, writing by voice works as described above: what was heard goes in as it is.

- **Mishearings.** The AI fixes a word only when the step titles and the note's words make it clear. It does not change numbers and units, and it does not make up a value that was not said.
- **Cues in other words.** A cue that does not match the wording in the table above ("go on to the next step", "put 180 degrees for 20 minutes in the second one") is carried out as a cue when the AI recognizes it, and the sentence is removed. What is written at the step you moved to is only words taken as they are from what you said. Recognition differs by model. When the AI does not recognize it, the sentence is written as text. The wording in the table above is the sure way.
- **Only what you wrote this time.** The AI replaces only paragraphs written by voice in this session. A paragraph you fixed by hand is not replaced, and neither are paragraphs that were already in the note.
- **Reshaping by voice.** You can ask for a change to what you just wrote. It applies only to paragraphs written by voice this time.

| What you say | What happens |
|---|---|
| "Make the last 3 lines a bulleted list" | The paragraphs become bullet items |
| "Make the last 2 a numbered list" | The paragraphs become numbered items |
| "Make this a table" / "Make the last 4 lines a table of ingredients and amounts" | The paragraphs are replaced by a table, with a header row |
| "Add a heading, preparing the sample" | A heading goes in before the paragraphs it refers to, or at the cursor |

- **Changing records that already exist.** A request such as "Change step 2's temperature to 210 degrees" does not change the note by voice. When an AI model is connected, Graphium sends what you said to the note's chat as it was said, without the address, and shows **Sent to the chat as a request to the AI. If it was meant as a record, say "undo" to put it back in the note**. See [Talking to the AI](#ask-ai-by-voice). Only when there is nowhere to send it does Graphium show **Finished records are not changed by voice. What you said was kept as text (say "undo" to remove it). To change records, start with "AI, …"**, and what you said stays in the note as a sentence.
- **Undo.** Saying "undo" after a reshaping puts the original paragraphs back, and the words that were taken as a request come back as a sentence. If it really was a request, say "undo" once more to remove that sentence.
- **What is sent.** What you said, the paragraphs written by voice this time, and the step titles go to the same model as clean-up and summaries (**AI model for voice records**), along with the words used as hints. What it takes for a question or a request to the AI is also sent to the chat's AI model together with the note text, as described in [the section below](#ask-ai-by-voice). To turn it off, go to [Settings](/settings) → **AI** → **Voice notes** and turn off **When writing by voice, let AI fix mishearings and shape the text as asked**. The switch can't be used until an AI model is connected (**Available once you connect an AI model**).
- **If the AI does not answer.** If there is no answer in 20 seconds, the sentence stays as it was heard. If the AI cannot be used because of how it is connected or its key, Graphium does not call it again until you next start writing by voice.
- **What I measured.** With a script of 24 utterances in synthesized speech, the AI told dictation from a request correctly every time, and the wait was 1.5 to 2.5 seconds at the median. The conditions and limits are in the [record of the measurement](/evaluations/voice-writing-turn).

### Talking to the AI <Badge type="tip" text="Added in v0.190.0 (2026-12-03)" /> {#ask-ai-by-voice}

With an AI model connected, a question or request to the AI is not written into the note. It is sent to that note's chat, exactly as if you had typed it there. You do not need to address the AI. When the AI that checks each utterance (the same switch as above) takes an utterance for a question or request to the AI, or for a request about a record that already exists, it goes to the chat as you said it. The AI's rewritten version is not sent. Addressing the AI ("Hey AI, …") remains as a sure shortcut: it does not wait for the AI's judgment. The answer appears in the chat on the right. It is not read aloud.

| What you say | What happens |
|---|---|
| "What should I do next?" | Sent to the chat as you said it, and the answer appears there |
| "Change step 2's temperature to 210 degrees" | Sent to the chat as you said it. The AI suggests a change, and a card appears |
| "Hey AI, change step 2's temperature to 210 degrees" | The same, sent straight away because of the address |
| "Ask AI: what should I check when the rise is slow?" | The answer appears in the chat |
| "Apply it" / "Apply" / "Accept" | The suggestion on the card goes into the note. Short words such as "OK" do not apply it. Japanese reply words (採用して, 適用して, 確定して, 入れて, 反映して, それでお願いします) work too |
| "Discard" / "Reject" / "Decline" | The suggestion is not applied |

- **Without the address, connected tools are not used.** For words sent without the address, the AI does not use the tools you connected in Settings (MCP, such as web search). Speech from people nearby or from something playing can be sent too, and this keeps those words from running tools that reach outside. The AI can still read your notes and suggest changes. To let it use connected tools as well, start with "Hey AI, …".
- **If it was taken for a request by mistake.** A faint line, **Sent to the chat: “…”**, stays where the paragraph was. Press **Put back in the note**, or say "undo", and what you said returns to that place. What was already sent to the chat does not come back. If it was meant as a request, you can leave the line alone; × removes only the line. It stays after you finish writing by voice and goes away when you close the note. It is only on the screen: it is not saved in the note and does not appear in prints, exports or shared copies.
- **When it is not sent.** While the previous answer is still pending, when the chat cannot take it, or when you had edited that paragraph by hand, the sentence is not sent and stays in the note.
- **What I measured.** Whether the AI can tell a question to it from a record without being addressed is in [the record of the measurement](/evaluations/voice-ask-routing). How I reduced records being sent to the chat is in [another record](/evaluations/voice-ask-mistakes).
- **Some models send a question-shaped murmur.** In the measurement, gpt-oss-120b took murmurs shaped like questions, such as "I wonder if I can undo it", for a question to the AI and sent them to the chat. That is why "undo" puts it back. The conditions and limits are in the [record of the measurement](/evaluations/voice-ask-routing).
- **The reply to a suggestion is not judged by the AI.** "Apply it" and "Discard" work only as the fixed phrases in the table above.
- **Short replies are easy to mishear.** In Japanese, short replies can be misheard when turned into text (for example 入れて becomes ゆえて, 反映して becomes 判例して). In a measurement with synthesized speech, 採用して, 適用して, 確定して and やめて were heard well, so the notice uses 採用して. Mishearings of 反映して (such as 判例して and 反礼して) are accepted as a reply too. I did not measure with a person's voice. The conditions and limits are in the [record of the measurement](/evaluations/voice-reply-hearing).
- **How to address it.** In English: "Hey AI, …", "OK AI, …", "Ask AI to …", "Ask the AI: …". In Japanese: 「AI に、…」「AI にお願い、…」「AI に質問です。…」「AI に相談。…」. A short pause after the address helps the transcription put the comma in. Sentences such as "AI models are improving" or "AI, however, is unreliable" are written as text.
- **A suggestion waits for your reply.** When the AI suggests a change, Graphium shows **The AI suggested a change. Say "apply it" or "discard"**. Pressing the buttons on the card does the same. Before applying, Graphium compares the suggestion with the note as it is now; a change whose paragraph was edited after the suggestion is not applied.
- **"Apply" works for 3 minutes.** Once 3 minutes have passed since the suggestion, or you address the AI again, "apply" is written as text, and Graphium shows **There is no suggestion to answer by voice (it timed out, or you asked something else). Use the button on the card. What you said was kept as text (say "undo" to remove it)**. These words are not sent to the chat. This keeps an old suggestion from going in unnoticed. The buttons on the card keep working.
- **Only suggestions for the note you are writing.** Suggestions for other notes or skills are not applied by voice; use the card.
- **Only the suggestion you can see.** After you switch the chat to another conversation, "apply" does nothing. Go back to the conversation that shows the card, or press its button.
- **Undo.** Saying "undo" right after "apply" reverts the suggestion. If the note was changed after applying, it is not reverted. What was sent to the AI is not taken back by "undo"; stop it in the chat.
- **While waiting.** Listening does not stop, so you can keep dictating. If you address the AI again before the previous answer arrives, what you said stays in the note as text. The same happens when the chat is already writing another answer.
- **Without an AI model, or with the switch off.** Nothing is sent to the chat by judgment, and a sentence without the address is written as text as before. "Hey AI, …" is written as text like anything else.
- **What is sent.** The same as typing in the chat: what you said and the text of the open note go to the AI model. See [AI chat](/ai-chat-and-ask).
- **What it cannot do.** The AI answers in text, not by voice. If the address itself is misheard, the sentence is written as text; say "undo" and try again.

### Limits of writing by voice

- Text appears a few seconds after you finish speaking and the room goes quiet. While it turns your speech into text it is not listening, so if you keep talking you may be missed.
- You can speak for up to 30 seconds at a time. Past that, it cuts there.
- With a short or noisy utterance, the transcription can return a sentence made only of a repeated step title (such as "Step 2 Step 2 Step 2"). Graphium drops that sentence: it is not written and not taken as a signal. What you said does not go in, so say it again.
- The sound is not kept, so you cannot listen again later. If you want to, record a voice note and use **Add from a recording…**.
- A misheard number is not fixed by the AI. It does not make up a value that was not said, but a value that was misheard stays as it was. Check the screen, and if it is wrong, say "undo" and say it again. Without an AI model, or with the switch off, a misheard word goes in as it is too.
- With the AI on, the text is tidied a little after it goes in: 1.5 to 2.5 seconds at the median in the measurement. If the AI does not answer in 20 seconds, the sentence stays as it was heard.

### Choosing between this and Add from a recording…

- To write on the spot while looking at the screen, use **Write by voice**.
- For work where you cannot look at the screen (recording on a phone), record first and use **Add from a recording…**. It is the next section.

## Sorting a voice recording into steps <Badge type="tip" text="Added in v0.188.0 (2026-12-03)" /> {#route-to-steps}

When your hands are busy, you can record by voice instead of writing. Afterwards, an AI decides which step each utterance belongs to. Once you have checked the result, the records go in as paragraphs at the end of each step's body.

::: info Desktop app only
This needs the [desktop app](/desktop-app) and a connected AI model. Open the circle at the bottom right of the note and press **Add from a recording…**, next to the microphone (**Write by voice**). The button appears only when an AI model is connected. It also works in a note with no steps (a step block); see [Notes without steps](#route-no-steps). It does not appear for knowledge pages, skills, or notes you have moved to the archive or Trash. It is not available in the browser or on a phone alone.
:::

### How it goes

1. While you work, record by voice. Audio imported from your phone and a voice-note recording both work. The recording has to be a **transcribed audio material**
2. Open the circle at the bottom right of the note and press **Add from a recording…**. A screen titled **Sort a voice recording** opens
3. Choose the recording
4. The AI decides the step for each utterance
5. Check the result in the list
6. Press **Add to note**. Each record goes in as a paragraph at the end of its step's body

### Saying where it goes

Speak like this in the recording.

| What you say | Where it goes |
|---|---|
| "Step 3, ..." | The step you name by number |
| "To the firing step, ..." | The step you name by title |
| "Next", "next step", "moving on to the second rise" | A cue to move to the next step. It is not kept as a record |
| Nothing | The current step |
| "Adding to the earlier weighing step, ..." | The earlier step. The current step does not move |

If you print the plan and carry it with you, you can read the numbers and names off it as you speak.

The recording is read as starting at step 1. If you start recording partway through the plan, say a number or title first, such as "Step 4, ...".

### Checking in the list

The AI's sorting is a proposal. Nothing reaches the body until you have checked it. Each row shows:

- **A time button.** Press it to play from that utterance (**Play from here**)
- **The text to add.** You can edit it
- **The text as heard.** It appears under it as **Heard: ...**
- **Where to add.** A step, or **End of the note**
- **Leave out**

A row the AI could not decide changes colour. **Add to note** stays disabled until you choose where it goes or leave it out. What the AI left out, such as cues and self-talk, is gathered at the bottom (**n cues and self-talk will be left out**). Press **Add** to put one back as a record. A row put back keeps the text as heard, and you choose where it goes yourself.

No time is added to the paragraphs. The note's [edit history](/data-structure#edit-history) records them as written from a recording, with the material and the position in the recording. For a recording made as a voice note in the app, it also records the actual time you spoke, worked out from the start time in the material's name. For a recording whose start time is unknown, such as phone audio, or one whose material you have renamed, only the position in the recording is kept.

### Notes without steps {#route-no-steps}

In a note with no steps, the AI does not sort anything. The utterances are listed in time order, exactly as heard, and every one is set to **End of the note**. Leave out the rows you do not want, then press **Add to note**: the rest go in as paragraphs at the end of the note.

In a note with steps, you can also choose **End of the note** for any row. The AI never picks it.

### The model it uses

The same setting as clean-up and summaries for voice notes. Choose it under **AI model for voice records** in [Models and settings](#settings). The transcript of the recording and the titles of the steps are sent to that model. The setting that [hides names and contact details](#hiding) does not apply to this feature.

### What I measured

I read a script of 24 utterances for an 8-step bread plan in synthesized speech, and measured again with the same recordings after building the feature. The step was right for 16 to 17 of 17 records with Claude Opus 5.5 and 15 to 16 with gpt-oss-120b. Sorting by simple rules alone got 10 to 14 of 17. The conditions and limits are in the [record of the measurement](/evaluations/voice-step-routing).

## Models and settings {#settings}

![Settings → AI → Voice notes: model, language, frequent terms, transcribe while recording, the AI switches, AI model for voice records, always-hide words](/screenshots/voice-note-settings.png)

Open [Settings](/settings) → **AI** → **Voice notes** (desktop app only); click the heading to open it.

| Setting | What it does |
|---|---|
| **Model** | **High accuracy, recommended (large-v3-turbo)** — 574 MB, the most accurate, and the default. **small** (488 MB, lighter, for low-spec computers) and **base** (148 MB, the lightest) trade accuracy for speed. Each one has **Download**, **Cancel** while downloading, and **Delete** once downloaded. |
| **Language** | **Auto**, **Japanese**, or **English**. If you know the meeting's language, fix it — it is more reliable than Auto. |
| **Frequent terms (hints for transcription)** | Comma-separated terms, up to 200 characters — product names, people, jargon. The model hears them more reliably. The note's title is used as a hint too, so name your voice note after the topic. |
| **Transcribe while recording** | On by default. Off means no lines appear during the meeting; after you stop, run **Transcribe** from the recording's material preview. |
| **When writing by voice, let AI fix mishearings and shape the text as asked** | On by default. Needs an AI model; until one is connected it shows **Available once you connect an AI model**. See [Fixing mishearings and reshaping with AI](#write-by-voice-ai). |
| **AI model for voice records** | Shown once an AI model is registered. **Same as the base model** by default. Used for Clean up, Summarize, Write by voice (when it uses AI), sorting a voice recording, Let AI also find related memos (when on), and titling a note from its recording summary. Pick a stronger model here if the clean copy leaves mishearings in — transcription itself never uses it. Reading [handwritten notes](/labels-and-provenance#paper-notes) uses the translation, procedure and plan model, not this one. |
| **Use AI for Clean up and Summarize** | Shown once an AI model is registered. On by default. Turn it off and the Clean up and Summarize entry points are hidden, and AI for related memos does not run. Clean-ups and summaries you made stay. |
| **Always hide these words** | Shown with the AI model. Comma-separated words, up to 300 characters — names of people, clients or projects. In a voice note that [hides names and contact details](#hiding), they always become **[redacted]**, even if the model misses them. |

The model is downloaded once and kept on your computer. Graphium starts the download by itself (about 574 MB for the default model) at three moments:

- when you start a recording, only if **Transcribe while recording** is on (**Starting a recording will download the transcription model (about 574 MB). This recording can be transcribed once the download finishes.**),
- when you press **Transcribe** on a recording, and
- when audio arrives from your phone in the [mobile inbox](/mobile#sending-captures-to-your-desktop) and you import it.

While it downloads, the recording is still made, and it can be transcribed once the download finishes. To stop a download, press **Cancel** under **Voice notes** in Settings. If you cancel a download or **Delete** the model there, Graphium does not download it again on its own; press **Transcribe** or **Download** when you want it back. If the download that starts with a recording fails, you see **The transcription model could not be downloaded. Recording continues as usual. You can download it in Settings under "Voice notes"**. Graphium tries the automatic download only once per launch. After a failure it does not try again by itself during the same launch; press **Transcribe**, or **Download** in Settings, to try again.

## Limits to know about {#limits}

- **Mixed languages.** Auto detects Japanese or English for each stretch of speech. A sentence that switches language in the middle can lose the minority-language words. Fix the language in Settings when you can.
- **Homophones and names.** The model chooses between words that sound alike by context, so technical terms and names can come out wrong. Add them to **Frequent terms**, let **Clean up** fix what the conversation makes clear, and correct the rest after **Write out**.
- **Without headphones, the other side is heard twice** — once from the call and once through your microphone.
- **Two sides only.** Everyone on the call is **Others**. Graphium does not tell individual remote speakers apart.
- **Windows runs on the CPU.** Transcription on Windows is slower, so the text can trail further behind than 20 seconds. Nothing is skipped — Graphium transcribes what has piled up together.
- **Quiet or silent stretches.** Silence is skipped on purpose so the speech model does not invent text over it; very quiet speech can be skipped with it.
- **Writing by voice lands a few seconds after you finish speaking.** Keep talking and you may be missed, and you can speak for up to 30 seconds at a time. The sound is not kept, so check a misheard word on screen and fix it with "undo". With the AI on, a misheard number is not fixed (a value that was not said is not made up, but a misheard one stays), and the tidied text arrives a little later, or stays as heard if the AI does not answer in 20 seconds.
- **Sorting a voice recording: watch the content more than the step.** With strong noise, a number can be heard as a different value. You cannot tell from the text alone, so replay it with the time button. Table cells are not filled in; the text goes in as a sentence. A weaker model may guess at an instruction it cannot decide.
- **Sorting is not available in the browser or on a phone alone.** "Hide names and contact details" does not apply to this feature either.

These are deliberate choices rather than bugs; the thresholds are listed in [the FAQ](/faq) (search for "Meeting transcription").
