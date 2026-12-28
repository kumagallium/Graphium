# Evaluations

Before I change how Graphium's AI works, or decide what is on by default, I measure it. This section keeps those measurements: what I wanted to know, how I measured it, what came out, and what I decided.

## Where to look

| What you want to know | Where to look |
|---|---|
| What reasons lie behind the current settings and behavior | [What Graphium does now, and why](#what-graphium-does-now-and-why) (by feature) |
| Why a feature is missing or off by default | [Tried and not adopted](#tried-and-not-adopted) |
| What was measured, and when | [By date](#by-date) |

What goes here are the measurements that decided the app's defaults or behavior. Measurements with the same purpose go on one page, which I rewrite each time I measure again. There are seven such pages, one per area, linked at the top of each section below. The page for each single measurement is kept as a record.

## What Graphium does now, and why

### Answers and search

This area is now on one page: [Chat answers and search](/evaluations/answers-and-search). Each time I measure again, I rewrite the conclusion and the tables on that page.

::: details Records by measurement (12)

| What it does now | What it rests on | Measurement |
|---|---|---|
| When a material attached to a chat does not fit in about 20,000 characters, the opening and the passages that look related to the question are picked | For 60 same-language questions, the answer passage reached the AI for 56 instead of 18. Asking in Japanese about English documents went from 12 to 17 of 40 | [A long attached file](/evaluations/long-attached-material) (2026-12-23) |
| Chat tells the AI about the **Trusted** mark, together with an instruction on how to use it (v0.232.0) | When sources disagreed, Gemma 4 31B rested its answer on the marked one in 3 of 8 cases with the mark alone, and 8 of 8 with the instruction. Questions answered only by an unmarked record were still answered correctly | [The Trusted mark](/evaluations/trusted-sources-in-chat) (2026-12-23) |
| At most 200,000 characters of one table (CSV, TSV, Excel) go into the search, counted from the top after leaving out rows of numbers (v0.225.1) | Measured with CSV only. With a made-up file of about 40 MB where every row has a different sample name, memory grew by 79 MB with a limit of 2 million characters and by 8 MB with 200,000. Tables of numbers added almost nothing either way | [How much of a table to index](/evaluations/table-search-limit) (2026-12-21) |
| In the desktop app, `bge-m3` on your computer is the default embedding model for finding by meaning (v0.99.0) | I compared how often each model finds the right passage | [Embedding models](/evaluations/embedding-models) (2026-10-27) |
| When **Research before answering** is on, the AI is asked to search at least once before it answers. If it answers without using a tool, it is asked once more | Measured with questions whose answer is not in the first search. For seven models, runs with no tool call went from 0-39 of 54 to 0, and the share of correct answers went from .39-.94 to .72-1.00. Made-up answers did not increase | [Hosted models by name](/evaluations/hosted-models-by-name#must-search) (2026-12-24) |
| **Research before answering** is off by default | The result split by model. With Claude Opus 5 the score rose by 8 points out of 30. With `gpt-oss-120b` the score did not rise and made-up facts increased | [Research before answering](/evaluations/research-before-answering) (2026-11-05) |
| The provenance tools stay inside "Research before answering". @ links are read as connections without direction (v0.120.2) | I checked whether they can answer questions about steps and lineage | [Provenance tools](/evaluations/provenance-tools) (2026-11-05) |
| Only when the tool definitions add up to a large amount (more than about 23,000 tokens), they are replaced by a list plus search and call tools | A greeting went from about 92,000 to about 1,900-3,200 input tokens, and four models passed 10 to 11 of 11 questions | [Many connected tools](/evaluations/many-connected-tools) (2026-12-15) |
| Only when the list of knowledge titles is longer than 32,000 characters, Claim and Insight titles are cut to the 150 closest to the question (Topic and source summary titles are all kept up to 24,000 characters; v0.220.8) | On 4,466 pages the input went from about 107,000 to about 18,000 tokens, and across two models and seven questions no answer named a title that was not given | [A long title list](/evaluations/long-title-list) (2026-12-15) |
| The search and citation rules are unchanged. A gap where packing stopped at a long section is fixed | For questions with a topic's title in them, the topic's body reached the AI in 32 to 36 of 40 questions, and the form of the question made little difference (only questions that contain a title were measured). A targeted topic or insight was nearly always cited once it arrived | [What reaches the AI](/evaluations/what-reaches-the-ai) (2026-11-10) |
| Searching conversation text and making Knowledge stay as separate choices. Search results now say how to open a topic | I asked another AI about past conversations and checked its answers | [Asking another AI about past conversations](/evaluations/ai-conversation-recall) (2026-11-19) |
| Long sources are read in overlapping windows, with a map of the whole (v0.80.0) | I split long sources into windows and had them read | [Reading a long source in windows](/evaluations/long-sources) (2026-09) |

:::

### Knowledge (claims, insights, topics)

This area is now on one page: [Building knowledge](/evaluations/knowledge). Each time I measure again, I rewrite the conclusion and the tables on that page.

::: details Records by measurement (14)

| What it does now | What it rests on | Measurement |
|---|---|---|
| Marks on words in a note that match a topic title are a prototype, off by default. No AI is used, and label names are not marked | Of 60 matches each, 33 (55%) were useful for topic titles and 16 (27%) for label names | [Term marks](/evaluations/knowledge#term-marks) (2026-12-28) |
| Models on your own server read a new source by extracting the facts of each window once. `gemma-4-31B` and `gemma-4-12B` answer without thinking | On one source each in Japanese and English, the share recovered rose from 57–88% to 90–99%, in an eighth of the time or less. Some citations still do not support their sentence | [Topics with a model on your own server](/evaluations/knowledge#own-server) (2026-12-27) |
| When merging topics, the AI converts values to one unit before comparing, writes the same content once with both citations, and keeps values for different conditions or samples apart (from v0.234.7) | On 24 new items × 6 models, the score went from .59 to .80, and the share of original facts kept went from .96 to .97 | [Asking for summaries and merges](/evaluations/summary-and-merge-prompts) (2026-12-26) |
| World grounding asks again without the search results only when those results could not settle the claim. The chip then says "judged from the AI's own knowledge" | With off-topic search results passed in, correct verdicts on 40 general-knowledge claims fell from 38-39 to 19. Asking again brought it to 37, and none of 12 made-up claims was called known | [World grounding and search results](/evaluations/world-check-search-results) (2026-12-17) |
| Claims and insights are off by default. Existing pages are hidden, not deleted | On questions about what a paper says, no difference showed from searching the text (claims 92%, passages 90%). Of odd points hidden in records, 75% were noticed from the raw records and 31% from claims alone | [The value of claims and insights](/evaluations/claims-and-insights-value) (2026-12-17) |
| A Full check's gap is checked against the titles of existing topics before it is shown. If the check fails, the gap is shown as it is | Subjects the old check named as "has no page" came up 9 times, and in 6 a topic about that very subject already existed. With the check, 4 of 6 gaps were dropped, and of 4 built examples each was kept or dropped as expected | [Gaps in the Full check](/evaluations/lint-gap-coverage) (2026-11-28) |
| A claim's observation frame can carry the conditions it was made under, with the same checks as the result | The field works as a place for conditions: nearly all that went in were real conditions with both models. Whether the contents were right split by model: 4 of 40 judged with `gpt-oss-120b`, 34 of 40 with GPT-6.2-Sol. One field of experiment records | [Observation conditions](/evaluations/observation-conditions) (2026-11-30) |
| A rule frame on a claim is kept only when it has both a condition and a consequence. A frame whose two sides are the same items is not kept either | Frames both correctly typed and correctly filled rose from 24% to 44% of what came out (`gpt-oss-120b`). On a made-up set with known answers, every rule picked up was filled correctly. Even with a stronger model, 5 of 10 passed all three points. On my own experiment records the rate did not rise (27% and 25%), and the stronger model produced fewer rules | [Rule frames](/evaluations/rule-frames) (2026-11-30) |
| Claims go only as far as being split apart and readable without the note. The body gives the point first, then the note's record | With `gpt-5.6-luna`, outputs passing every criterion went from 4 to 10 of 20, and claims stretching beyond the note from 20% to 3%. With `gpt-oss-120b` the improvement was small | [Claims within the note](/evaluations/claim-scope) (2026-11-11) |
| One section is added to the claim instructions, only when the source is an AI conversation | Claims grounded only in the user's own words went from 69% to 85%. Run-to-run variation is large | [Insights from AI conversations](/evaluations/ai-conversation-claims) (2026-11-18) |
| The AI names the existing insight, and only claims that pass a separate call's check are added. Nothing is added if the check cannot be obtained | Closeness of wording is not used as an entry | [Reinforcing existing insights](/evaluations/insight-reinforcement) (2026-11-11) |
| In topic and Q&A revisions, each citation copies the passage of the source that the sentence restates. Before saving, each passage is checked against the source, and a passage that cannot be found is kept with a mark | With `gpt-oss-120b`, 72 of the 73 passages in the final instructions were found in the source. Output tokens grew 1.5 to 1.8 times | [Source passages behind sentences](/evaluations/sentence-passages) (2026-11-14) |
| Merging pages by thing uses no AI: each page's body is joined as a section | In the 27-page group, the AI merge left source marks at about 30% | [Merging pages by thing](/evaluations/merging-pages-by-thing) (2026-11-10) |
| New topics are named after the thing itself, only when a source is ingested | With no existing topics, "X's Y" titles went from 9% to 0% | [Topic granularity](/evaluations/topic-granularity) (2026-11-10) |

:::

### Choosing a model

How to choose a model is now on one page. Each time I measure again, I rewrite the conclusion and the tables on that page. You can reach the earlier measurements from the update history at the bottom of it.

| What it does now | What it rests on | Measurement |
|---|---|---|
| Settings are a base model with overrides per feature. The **What we measured** link opens a page that shows, task by task, how seven open models differ | Measured on 34 tasks at three levels of difficulty. On average over the 31 tasks without images, the models fell into three groups, and the size of the gap depended on the task. A 31B model was above a 120B one | [Choosing a model](/evaluations/choosing-a-model) (updated 2026-12-27) |

### Papers and plans

This area is now on one page: [Procedures and plans from papers](/evaluations/papers-and-plans). Each time I measure again, I rewrite the conclusion and the tables on that page.

::: details Records by measurement (5)

| What it does now | What it rests on | Measurement |
|---|---|---|
| What a value in the text (an amount, a temperature, a time) belongs to is decided by the wording, not by the nearest item, and goes to the step's conditions when unclear. Clicking the value shows what it belongs to and lets you change it (v0.234.0) | On 60 sentences written by an AI and not seen before, with 131 values, values attached to a wrong item fell from 60 to 3. 28 went to the conditions | [What an amount or a time belongs to](/evaluations/value-owner-wording) (2026-12-25) |
| A skill is added to the end of the internal instructions. The output format does not change. A field's conventions are not built into the app | With 12 papers and two models, a materials skill removed measurement steps (26% to 0% with Claude Opus 4.7) and I saw no visible drop in recall or in-scope F1, and a bakery skill had no visible effect (0 baking words in 24 runs). Precision rose only because the output moved toward the reference's scope, and a procedure heading came out in all 120 runs | [Skills in procedure extraction](/evaluations/skills-in-procedure-extraction) (2026-12-21) |
| Plan notes get a "Where this plan comes from" section | Claude and Copilot's `gpt-5.6-luna` caught every planted mistake (a small measurement) | [Checking where a plan comes from](/evaluations/plan-grounding-check) (2026-11-06) |
| Procedure extraction asks the AI to name what is handed from one step to the next | After I scored by meaning instead of exact match, the weak spots turned out to be the links between steps and the conditions | [Extraction accuracy by meaning](/evaluations/extraction-accuracy-by-meaning) (2026-11-06) |
| Name alignment leans toward not merging when unsure. For steps, parameters, materials and outputs, a merge that only drops a qualifier is rejected by rule | I checked how much of a paper's procedure comes out of the PDF and how well the names line up | [Procedures from papers](/evaluations/papers-to-procedures) (2026-11-06) |

:::

### Importing images and data

This area is now on one page: [Photos, paper and text recognition](/evaluations/images-and-paper). Each time I measure again, I rewrite the conclusion and the tables on that page. Large data tables are covered in [Speed, memory and large data](/evaluations/speed-and-memory).

::: details Records by measurement (9)

| What it does now | What it rests on | Measurement |
|---|---|---|
| When photos are taken from a video, it is looked at one frame every 0.2 seconds, with no fast playback. When the same picture keeps coming, the video is reopened. The manual asks you to film in 4K (v0.234.0) | From a 4K video of one notebook, all 25 spreads were picked up. A version that mixed in fast playback sometimes stopped or ended at 11 to 21. With a shrunken video, columns whose mean agreed fell from 25 to 14 of 34 | [Pages from a video of a notebook](/evaluations/notebook-video-pages) (2026-12-25) |
| A scanned PDF is read with text recognition. A two-column page is read column by column, and when the first page is almost all English the rest is read as English only (v0.226.8) | On two two-column English papers, reading whole pages got 6 to 7 words in 10 wrong. By column and English only, errors in the body text, formulas aside, fell to 5–14% | [How well does text recognition read scanned older papers?](/evaluations/scanned-paper-ocr) (2026-12-22) |
| For a photo of a handwritten page, the text is shown first and the place of each line is asked for in a second request. The enlarged strip under the photo also shows the neighboring lines (v0.225.0). The places are then corrected against the rows of ink in the photo (added 2026-12-23) | On samples in handwriting-style fonts, Claude Opus 5.5 pointed at the right line for 168 of 168 lines. Claude Opus 4.7 and gemma-4-31B were often one line off, but the line was inside the strip for about 90% or more | [Can an AI point to where each transcribed line is on the photo?](/evaluations/handwriting-line-position) (2026-12-21) |
| A plan note prints its Operations graph. Writing beside an operation's box is proposed as a memo on that operation's note, and beside an arrow as a memo on that arrow; every row can be re-aimed (v0.195.0) | On samples in a handwriting-style font, box notes went to the right operation 36 of 36 times with Claude Opus 5.5 and 4.7 (32 with gemma-4-31B, the rest missed); arrow notes 32 of 32 with Opus 4.7, 30 with Opus 5.5 and 24 with gemma-4-31B | [When I write on the printed plan's Operations graph, can an AI tell which operation or arrow each note is beside?](/evaluations/paper-plan-graph-notes) (2026-12-05) |
| Writing on the printed step diagram is proposed as a memo on that step or that arrow, not as body text. Every row can be re-aimed at any step or arrow before adding (v0.194.0) | On samples in a handwriting-style font, notes beside a box went to the right step 40 of 40 times with all three models; notes beside an arrow went to the right arrow 32 of 32 with Claude Opus 5.5 and 4.7 and 12 of 32 with gemma-4-31B | [When I write on the printed step diagram, can an AI tell which step or arrow each note is beside?](/evaluations/paper-diagram-notes) (2026-12-05) |
| The photo of a plan with handwriting on it is read, checked, and each note is put just below the line nearest to where it was written. A table takes values only in empty cells, and the row and column are checked by both number and name. Nothing is added to the printout as a mark | With one person's handwriting, 13 notes: all 3 models found every one and misread no number. The target line was hit for 13 with Claude Opus 5.5, 11 with Claude Opus 4.7 and 10 with gemma-4-31B. On a built sample of tables, checking by name as well removed the values that went into another cell | [Can handwriting on a printed plan be put back, from a photo, where it was written and into table cells?](/evaluations/paper-notes-placement) (2026-12-04) |
| The OCR does not skip figure areas: every line PP-OCR finds on the page goes into the search index. A tall, narrow crop is also read turned 180°, so sideways text such as a chart's y-axis title is read (v0.222.8) | PP-OCR found the place of 38 of 39 labels in figures. Handwritten labels were read 3 of 10 with PP-OCR and 7 to 8 of 10 with the OS's reading added. Printed figure labels went to 54 of 54 | [Does OCR skip the labels inside figures?](/evaluations/ocr-figure-labels) (2026-12-19) |
| The desktop app reads images with PP-OCRv6 small (v0.142.0). On macOS, from the release after that, the OS's own reading is kept as well, for finding only | The old OCR found none of 160 handwritten phrases | [OCR engines](/evaluations/ocr-engines) (2026-11-18) |
| Data tables get no row limit | With synthetic data of 230,000 rows, the longest freeze before the import screen opened went from 16.3–17.1 seconds to 0.50–0.55 seconds | [Large data tables](/evaluations/large-data-tables) (2026-11-18) |

:::

### Voice input

This area is now on one page: [Voice input and voice notes](/evaluations/voice). Each time I measure again, I rewrite the conclusion and the tables on that page.

::: details Records by measurement (6)

| What it does now | What it rests on | Measurement |
|---|---|---|
| When writing by voice, short reply words to a suggestion (Japanese) are heard correctly. Step titles made only of numbers are not given to the transcription as hints, and a sentence that only repeats a step title is dropped | In synthesized speech (4 voices, 14 words), the share heard correctly was 17 of 56 with number-only titles as hints, 33 with no hints and 35 with titles that are not numbers. 採用して, 適用して, 確定して and やめて were heard 8 of 8. Not measured with a person's voice | [Are short reply words heard correctly when I write by voice?](/evaluations/voice-reply-hearing) (2026-12-03) |
| When writing by voice, steps addressed to whoever does the work and questions to oneself stay in the note as records. A mark that can put the sentence back stays where a sent sentence was. Speech longer than 30 seconds is not judged and is always written to the note | With gpt-oss-120b, records kept in the note went from 44 to 47 of 48, and questions sent to the chat went from 30 to 27 of 30 | [When I write by voice, can fewer of my records end up in the chat?](/evaluations/voice-ask-mistakes) (2026-12-21) |
| When writing by voice, a question or request to the AI goes to the note's chat as you said it, without addressing the AI. The AI that looks at each utterance judges it, and "undo" puts what you said back in the note | With 3 models, all 10 questions and requests to the AI were sent to the chat in every run. Of 12 records that look like questions, Claude Opus 5.5 and gemma-4-31B-it kept all 12 as sentences, and gpt-oss-120b sent 1 to 2 of them. The wait was 0.8 to 1.7 seconds at the median | [When I write by voice, can an AI tell a question to it from a record, without being addressed?](/evaluations/voice-ask-routing) (2026-12-03) |
| When writing by voice, the AI fixes mishearings and reshapes what was just written (bullets, numbers, a table, a heading). A request to reshape is only an imperative addressed to the note, a report is dictation, and when in doubt it is dictation. The sentence you said is kept even if it is taken for a request | With synthesized speech, both models told dictation from request correctly for 24 of 24 utterances in 3 runs each. Claude Opus 5.5 fixed 15 to 16 of 18 mishearings and gpt-oss-120b fixed 14. No number changed, and the wait was 1.5 to 2.5 seconds at the median | [When I write by voice, can an AI tell dictation from a request and fix mishearings?](/evaluations/voice-writing-turn) (2026-12-03) |
| Voice records are sorted into plan steps by an AI, not by rules. The checking list offers a button to listen again and the text as heard, and a row the AI could not decide is not added until a step is chosen | With synthesized speech, the step was right for 16 to 17 of 17 records with Claude Opus 5.5 and 15 to 16 with gpt-oss-120b; simple rules alone got 10 to 14. With strong noise a number was heard as a different value | [If I say where each record goes while I work, can an AI sort it into the right steps afterwards?](/evaluations/voice-step-routing) (2026-12-02) |
| Voice input passes the Latin-script terms (formulas, acronyms) from note titles and headings as a hint, space-separated, with Frequent terms at the end | With synthesized speech, Latin-script words spelled correctly went from 7 to 15 of 26, the same as giving the exact answers | [Hints for voice input](/evaluations/voice-input-hints) (2026-11-22) |

:::

### Voice notes

This area is now on one page: [Voice input and voice notes](/evaluations/voice). Each time I measure again, I rewrite the conclusion and the tables on that page.

::: details Records by measurement (2)

| What it does now | What it rests on | Measurement |
|---|---|---|
| For a meeting summary, the AI first lists matters that changed or were said indirectly, then writes only the final value, person and date (from v0.234.7) | On 24 new items × 6 models, the share of key points found went from .49 to .61, and the share of wrong sentences stayed at .16 | [Asking for summaries and merges](/evaluations/summary-and-merge-prompts) (2026-12-26) |
| The summary has an overview, a summary per topic, decisions, to-dos and open questions. Topics are capped at one per 6 minutes of recording (2 to 12) | Asked only for decisions, to-dos and open questions, even the stronger model returned 13 items for a 56-minute recording. Asking for the number of topics in a sentence let the smaller model split it into 21 topics | [Short voice-note summaries](/evaluations/voice-note-summary-shape) (2026-11-30) |

:::

### Speed and memory

This area is now on one page: [Speed, memory and large data](/evaluations/speed-and-memory). Each time I measure again, I rewrite the conclusion and the tables on that page.

These are not measurements made to decide a setting. They are records of looking into the cause of a problem.

::: details Records by measurement (2)

| What happened | What I changed | Measurement |
|---|---|---|
| Twenty minutes after launch, the desktop app's window was using 5 GB | The full-text index is now stored packed into typed arrays. In the build with the fix, 1.0–2.6 GB from one minute after launch (excluding the first launch, which rewrites the index; values after long use were not measured) | [Memory of the search index](/evaluations/search-index-memory) (2026-11-11) |
| "Tidy up automatically" made the desktop app use 11 GB | The embedding engine is pinned to `fastembed` 5.13.0 (which bundles ONNX Runtime 1.23) and embeds 8 sections at a time | [Memory while tidying up](/evaluations/embedding-memory) (2026-11-05) |

:::

## Tried and not adopted

I also keep results that did not work out, points I could not settle, and points still not reached. These are pulled out of the measurements above.

| What I tried | What I found | Measurement |
|---|---|---|
| Marking the names of labels as terms in notes | Not adopted. 16 of 60 matches (27%) were useful | [Term marks](/evaluations/knowledge#term-marks) |
| Making a small model on your own computer the default AI | Not the default. Of 9 small-model outputs, only 1 to 2 were good enough to show as they were | [A local model as the default](/evaluations/local-models-as-default) (2026-10-20) |
| Letting the AI merge bodies when merging pages by thing | Not adopted. Of 54 kinds of numbers with units, 22 stayed in the same notation | [Merging pages by thing](/evaluations/merging-pages-by-thing) |
| Using the "name it after the thing itself" rule when tidying up existing topics | It could not be used. Many titles had no page to merge into | [Topic granularity](/evaluations/topic-granularity) |
| Using the same rule in a library with many "X's Y" titles | Undecided. Six runs could not say whether it worked or not. The rule is still used when a source is imported | [Topic granularity](/evaluations/topic-granularity) |
| Adding a count of supporting pages to a gap, and a "make a topic" button on a gap | Not adopted. Almost no gap was left that would have been worth making a topic for | [Gaps in the Full check](/evaluations/lint-gap-coverage) |
| Reading handwritten sentences with OCR of the size that was adopted (PP-OCR, 22 to 180 MB) | Not reached. In handwriting it read dates and numbers but not sentences. The engine itself is adopted. Windows was not measured | [OCR engines](/evaluations/ocr-engines) |
| Checking a plan by hindsight | On hold until the answer key is rebuilt | [Checking where a plan comes from](/evaluations/plan-grounding-check) |
| Picking Japanese hint words for voice input from my notes | Not adopted. Frequent words did not help (8 → 9 of 26), and words that share characters with a misheard word were mostly unrelated. Japanese words are left to Frequent terms | [Hints for voice input](/evaluations/voice-input-hints) |
| Asking for the number of topics in a voice-note summary in a sentence ("one per 5 to 10 minutes") | Not adopted. The smaller model split a 56-minute recording into 21 topics. The count is now passed as an upper limit from the recording's length | [Short voice-note summaries](/evaluations/voice-note-summary-shape) |
| Sorting voice records into plan steps by simple rules (exact match) alone | Not adopted. Mishearings and notation differences left it at 10 to 14 of 17, and missing one cue shifted everything after it | [If I say where each record goes while I work, can an AI sort it into the right steps afterwards?](/evaluations/voice-step-routing) |
| Telling dictation from a request in writing by voice with the first version of the instructions | Not adopted. gpt-oss-120b took reports of work for requests, and with the design at that time the sentence you said disappeared. Told apart: 21 of 24 with the first version, 24 of 24 with the second | [When I write by voice, can an AI tell dictation from a request and fix mishearings?](/evaluations/voice-writing-turn) |
| Giving number-only step titles ("Step 2") to the transcription as hints when writing by voice | Not adopted. 17 of 56 were heard correctly (33 with no hints). More than 30 became a sentence that only repeated the hint, such as "Step 2 Step 2 Step 2", and what was said disappeared | [Are short reply words heard correctly when I write by voice?](/evaluations/voice-reply-hearing) |
| Asking for the place of each line in the same request as the transcription | Not adopted. gemma-4-31B split table cells into separate lines and mixed margin notes into the body, and Claude Opus 5.5 and 4.7 each lost something small (a line, two `[?]` marks) | [Can an AI point to where each transcribed line is on the photo?](/evaluations/handwriting-line-position) |
| Having the AI answer a cell of a paper table by row and column number alone | Not adopted. On a built sample, a row shifted down by one and a value went into another item (6 of 36 with gemma-4-31B, 1 with Claude Opus 4.7). Also reading the item at the left of the cell and the column heading above it, and checking them against the table, removed the values that went into another cell | [Can handwriting on a printed plan be put back, from a photo, where it was written and into table cells?](/evaluations/paper-notes-placement) |
| Indexing up to 2 million characters of one table | Not adopted. One made-up CSV of about 40 MB added 79 MB of memory | [How much of a table to index](/evaluations/table-search-limit) |

## How I measure

| | |
|---|---|
| Compare like with like | The same questions or sources under each condition, back to back |
| Hide the condition | When an AI grades answers, it sees them as A / B without knowing which setting produced which |
| Check against the source | Answers and statements are judged against the original notes and documents, not against what sounds right |
| Date and version | Every page says when it was measured and on which version. Models and Graphium change; when I measure again, I rewrite the summary page and record in its history what changed and when (areas without a summary page yet get a new page) |
| Say the limits | Sets are small (9 tasks to 60 questions). Each page says how much a result can move, and what it was not tested on |

Most of these use my own working notes, so the questions and answers themselves are not published. Each page shows the totals, the method and the limits.

## Why these are public

- **So you can see why a default is what it is.** "Off by default" or "this model by default" is a choice. Here is what it rests on.
- **So I don't forget either.** A result I cannot find again cannot inform the next decision.
- **Graphium is about keeping where things came from.** A product that records provenance should show the evidence behind its own design.

## By date

| Measured | Question | Area |
|---|---|---|
| 2026-12-28 | [How often is a mark on a term in a note useful?](/evaluations/knowledge#term-marks) | Knowledge |
| 2026-12-27 | [Can a model on your own server turn a long source into topics faster?](/evaluations/knowledge#own-server) | Knowledge |
| 2026-12-27 | [Measuring the AI features again, with inputs that separate the open models](/evaluations/hosted-models-differences) | Choosing a model |
| 2026-12-26 | [Do meeting summaries and topic merges improve when I ask for them differently?](/evaluations/summary-and-merge-prompts) | Voice notes, knowledge |
| 2026-12-25 | [Can the wording tell what an amount or a time belongs to?](/evaluations/value-owner-wording) | Papers and plans |
| 2026-12-25 | [Can notebook pages be taken from a video of turning them?](/evaluations/notebook-video-pages) | Importing images and data |
| 2026-12-23 | [Hosted open models, measured one by one: which features work?](/evaluations/hosted-models-by-name) | Choosing a model |
| 2026-12-23 | [Does the answer reach the AI when a long file is attached to a chat?](/evaluations/long-attached-material) | Answers and search |
| 2026-12-23 | [Does telling the AI about the Trusted mark change its answers?](/evaluations/trusted-sources-in-chat) | Answers and search |
| 2026-12-22 | [How well does text recognition read scanned older papers?](/evaluations/scanned-paper-ocr) | Importing images and data |
| 2026-12-21 | [How much text from one table should go into the search?](/evaluations/table-search-limit) | Answers and search |
| 2026-12-21 | [Can an AI point to where each transcribed line is on the photo?](/evaluations/handwriting-line-position) | Importing images and data |
| 2026-12-21 | [When I write by voice, can fewer of my records end up in the chat?](/evaluations/voice-ask-mistakes) | Voice input |
| 2026-12-21 | [Does a skill for your field change procedure extraction, and does it break anything?](/evaluations/skills-in-procedure-extraction) | Papers and plans |
| 2026-12-19 | [Does OCR skip the labels inside figures?](/evaluations/ocr-figure-labels) | Importing images and data |
| 2026-12-17 | [Do search results help world grounding?](/evaluations/world-check-search-results) | Knowledge |
| 2026-12-17 | [Do claims and insights made in advance help later?](/evaluations/claims-and-insights-value) | Knowledge |
| 2026-12-15 | [With thousands of knowledge pages, does shortening the title list change the AI's answers?](/evaluations/long-title-list) | Answers and search |
| 2026-12-15 | [With 300 tools connected, can the AI still reach the one it needs?](/evaluations/many-connected-tools) | Answers and search |
| 2026-12-05 | [When I write on the printed plan's Operations graph, can an AI tell which operation or arrow each note is beside?](/evaluations/paper-plan-graph-notes) | Importing images and data |
| 2026-12-05 | [When I write on the printed step diagram, can an AI tell which step or arrow each note is beside?](/evaluations/paper-diagram-notes) | Importing images and data |
| 2026-12-04 | [Can handwriting on a printed plan be put back, from a photo, where it was written and into table cells?](/evaluations/paper-notes-placement) | Importing images and data |
| 2026-12-03 | [Are short reply words heard correctly when I write by voice?](/evaluations/voice-reply-hearing) | Voice input |
| 2026-12-03 | [When I write by voice, can an AI tell a question to it from a record, without being addressed?](/evaluations/voice-ask-routing) | Voice input |
| 2026-12-03 | [When I write by voice, can an AI tell dictation from a request and fix mishearings?](/evaluations/voice-writing-turn) | Voice input |
| 2026-12-02 | [If I say where each record goes while I work, can an AI sort it into the right steps afterwards?](/evaluations/voice-step-routing) | Voice input |
| 2026-11-30 | [An observation keeps the conditions it was made under](/evaluations/observation-conditions) | Knowledge |
| 2026-11-30 | [Rule frames keep both a condition and a consequence](/evaluations/rule-frames) | Knowledge |
| 2026-11-30 | [Is a short voice-note summary the model's fault, or the request's?](/evaluations/voice-note-summary-shape) | Voice notes |
| 2026-11-28 | [How often is a Full check's "gap" right?](/evaluations/lint-gap-coverage) | Knowledge |
| 2026-11-22 | [Do hints from my own notes help voice input spell technical words?](/evaluations/voice-input-hints) | Voice input |
| 2026-11-20 | [Does gemma on one lab GPU keep the quality measured through an API?](/evaluations/workstation-gemma) | Choosing a model |
| 2026-11-19 | [Asking another AI about past conversations](/evaluations/ai-conversation-recall) | Answers and search |
| 2026-11-18 | [Insights from AI conversations](/evaluations/ai-conversation-claims) | Knowledge |
| 2026-11-18 | [Can a downloaded model read handwriting that the built-in OCR cannot?](/evaluations/ocr-engines) | Importing images and data |
| 2026-11-18 | [How long does the screen freeze when a 230,000-row CSV is imported?](/evaluations/large-data-tables) | Importing images and data |
| 2026-11-14 | [Keeping the source passage behind each topic sentence](/evaluations/sentence-passages) | Knowledge |
| 2026-11-14 | [Adding top cloud models and models on a computer, measured per AI feature](/evaluations/cloud-and-local-models-by-feature) | Choosing a model |
| 2026-11-12 | [How far can open models alone take each AI feature?](/evaluations/open-models-by-feature) | Choosing a model |
| 2026-11-11 | [Should claims generalize, or stay inside what the note supports?](/evaluations/claim-scope) | Knowledge |
| 2026-11-11 | [Do claims from other sources reach the insights that already exist?](/evaluations/insight-reinforcement) | Knowledge |
| 2026-11-11 | [Why the desktop app's window was using 5 GB twenty minutes after launch](/evaluations/search-index-memory) | Speed and memory |
| 2026-11-10 | [Do topics and insights reach the AI's answers?](/evaluations/what-reaches-the-ai) | Answers and search |
| 2026-11-10 | [Merging pages by thing: join, or summarize?](/evaluations/merging-pages-by-thing) | Knowledge |
| 2026-11-10 | [Should topics be named after the thing itself?](/evaluations/topic-granularity) | Knowledge |
| 2026-11-07 | [Which AI feature needs which size of model?](/evaluations/model-tiers-by-feature) | Choosing a model |
| 2026-11-06 | [Does the plan's grounding check catch planted mistakes?](/evaluations/plan-grounding-check) | Papers and plans |
| 2026-11-06 | [Where is procedure extraction weak? Measured again by meaning, and the links fixed](/evaluations/extraction-accuracy-by-meaning) | Papers and plans |
| 2026-11-06 | [How much of a paper's procedure comes out of the PDF, and how well do the names line up?](/evaluations/papers-to-procedures) | Papers and plans |
| 2026-11-05 | [Why the desktop app ate 11 GB while tidying up](/evaluations/embedding-memory) | Speed and memory |
| 2026-11-05 | [Provenance tools: do they answer step and lineage questions?](/evaluations/provenance-tools) | Answers and search |
| 2026-11-05 | [Research before answering: does it help?](/evaluations/research-before-answering) | Answers and search |
| 2026-10-27 | [Which embedding model finds the right passage?](/evaluations/embedding-models) | Answers and search |
| 2026-10-20 | [Can a small model on your own computer be the default AI?](/evaluations/local-models-as-default) | Choosing a model |
| 2026-09 | [Reading a long source in windows](/evaluations/long-sources) | Answers and search |
