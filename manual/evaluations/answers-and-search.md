# Chat answers and search <Badge type="info" text="Updated 2026-12-27" />

When chat answers, what does it search, what does it pass to the AI, and how far does it look into things? This page puts the grounds for that behavior in one place. Each time I measure again, I rewrite it. What I changed, and when, is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Subject</b> Chat search, the text passed to the AI, and the tools for looking things up</span>
<span><b>Scope</b> Search, attached materials and tables, long lists, the Trusted mark, researching again, conversations and long sources</span>
<span><b>As of</b> The newest measurement is from 2026-12-24 to 25. The version differs by measurement</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**For long materials attached to a chat, and for the Claim and Insight titles in a long list, the ones close to the question are picked and passed.** Topic and source summary titles are all passed, up to 24,000 characters. When there are many tool definitions, they are replaced with a list of all tool names for each server plus two tools, to search and to call, and the AI looks for them itself. **Research before answering** is off by default.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

For 60 questions asked in the same language, the number where the answer passage arrived went from 18 to 56. How much **Research before answering** helped differed by model in the 11-05 measurement.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

I have not measured whether the way attached materials are passed makes the AI’s answers better. I have not compared off and on again since I changed how the AI is asked to look things up on 12-24. Many of these measurements are small.

</div>
</div>

## What search passes to the AI {#passed}

Chat merges the rankings from the word search and the meaning search, and passes the AI as much knowledge from the top as fits in 2,000 characters. This cross-search runs when the [grounding scope](/ai-chat-and-ask#choosing-what-grounds-the-answer) is **Records in Graphium** or **External**. It does not run with the default, **This note**. In a chat without a note open, it runs by default (as **Records in Graphium**). Short passages from note text and materials that share words with the question are also passed by this cross-search.

### What you ask, and what is passed

In one library of my own (2,624 knowledge pages), I asked 40 questions each that contain a page title.

| Title in the question | Questions where the body of the target page was passed (of 40) |
|---|---|
| Topic title (three ways of asking) | 39 / 37 / 36 |
| Insight title | 40 (all ranked first) |

- The topic row was counted by matching titles, after I fixed how long sections are handled. Averaged over each of six ways of asking, the passages passed per question went from 5.1 to 8.7 before the fix to 6.6 to 9.6.
- The insight row is from before the fix. For questions that contain a claim title, the measurement passed 7.5 to 8.0 claims and 0.4 to 0.5 topics per question.
- I looked at the passed passages on 240 questions. I looked at citations on 80 questions with `gpt-oss-120b` and 32 questions with Claude Opus 5.
- The context in this measurement did not include passages from notes and materials.
- “What is X?” and “Is it true that X?” made almost no difference to what was passed. What mattered was which pages the words of the question overlap with.
- The target topic or insight was almost always cited once it was passed. The citations come from only some of the questions.
- I measured only questions that contain the title string itself. I did not measure reworded questions, or questions from someone who does not know the titles.

A long section that does not fit in 2,000 characters is cut at 700 characters and put in. If it still does not fit, it is skipped and the next section is tried. After the fix, on the same 240 questions, the number where no knowledge at all was passed went from 6 to 0. I did not measure citations again with the fixed code.

### The model for searching by meaning

In the desktop app, `bge-m3`, which runs on your own computer, is the default. It downloads itself the first time it is needed.

Compared on 2,375 of my knowledge pages and 60 questions, `bge-m3` came first on every measure, ahead of the API model. Each score carries an uncertainty of about ±0.12, so small differences cannot be read.

::: details Comparison of embedding models (2026-10-27)

R@5 is how often the right section is in the top 5. MRR@10 is higher when the right section comes earlier.

| Model | Where it runs | R@1 | R@5 | R@10 | MRR@10 |
|---|---|---|---|---|---|
| multilingual-e5-large (as then used) | API | 0.27 | 0.55 | 0.68 | 0.38 |
| multilingual-e5-large, with prefixes | API | 0.28 | 0.60 | 0.75 | 0.42 |
| multilingual-e5-small | This computer | 0.33 | 0.50 | 0.65 | 0.41 |
| multilingual-e5-base | This computer | 0.18 | 0.57 | 0.67 | 0.31 |
| multilingual-e5-large | This computer | 0.25 | 0.60 | 0.77 | 0.40 |
| **bge-m3** | This computer | **0.42** | **0.68** | **0.83** | **0.54** |

On an M1 Max under load, the first index of 5,000 sections with `bge-m3` took about 39 minutes. This is the value when it read up to 8,192 tokens per section. The app cuts each section at 512 tokens, but its speed and quality at that length were not measured.

:::

## Attached materials and the contents of tables {#material}

A material attached to a chat is passed up to about 20,000 characters each. When it does not fit, the app picks the opening (about 15%), the passages where words from the question appear often, and a few spread evenly over the whole. It marks the skipped parts and tells the AI that this is an excerpt.

<figure class="lv-fig">
<svg viewBox="0 0 680 210" role="img" aria-label="Questions where the answer passage arrived, from the start compared with picked. English document asked in English, from 12 to 36 of 40. Japanese document asked in Japanese, from 6 to 20 of 20. English document asked in Japanese, from 12 to 17 of 40.">
<g class="lv-grid"><line x1="250" y1="34" x2="250" y2="160"/><line x1="400" y1="34" x2="400" y2="160"/><line x1="550" y1="34" x2="550" y2="160"/></g><text class="lv-t" x="230" y="60" text-anchor="end">English doc, in English</text><text class="lv-t" x="230" y="100" text-anchor="end">Japanese doc, in Japanese</text><text class="lv-t" x="230" y="140" text-anchor="end">English doc, in Japanese</text>
<g class="lv-a"><line x1="340" y1="55" x2="520" y2="55"/><circle cx="520" cy="55" r="6"/><line x1="340" y1="95" x2="550" y2="95"/><circle cx="550" cy="95" r="6"/></g><g class="lv-b"><line x1="340" y1="135" x2="377.5" y2="135"/><circle cx="377.5" cy="135" r="6"/></g><g class="lv-c"><circle cx="340" cy="55" r="6"/><circle cx="340" cy="95" r="6"/><circle cx="340" cy="135" r="6"/></g>
<text class="lv-t lv-num" x="566" y="60">12/40 → 36/40</text><text class="lv-t lv-num" x="566" y="100">6/20 → 20/20</text><text class="lv-t lv-num" x="566" y="140">12/40 → 17/40</text><g class="lv-axis"><text x="250" y="180" text-anchor="middle">0</text><text x="400" y="180" text-anchor="middle">half</text><text x="550" y="180" text-anchor="middle">all</text>
<text x="400" y="200" text-anchor="middle">Share of questions where the answer arrived</text></g>
</svg>
<figcaption>Figure 1: Gray is cutting from the start, and the dot on the right is picking. Asking in Japanese about an English document does not add much.</figcaption>
</figure>

- I only checked whether the answer passage arrives. No AI was called.
- Asking in Japanese about an English document often misses, because the words do not overlap. Putting the English technical term in the question gives it something to match.
- Of the questions the first part had covered, 2 in the same language, and 4 asked in Japanese about English documents, were now missed. The numbers above already include this.
- The materials were only encyclopedia articles. I did not measure how well this suits questions about the whole, such as “summarize this”.

### A table goes into the search up to 200,000 characters from the top

One table puts at most 200,000 characters into the search index, counted from the top after leaving out rows such as those with only numbers. A table cannot be found by a word that appears only after that point ([Finding tables by their contents](/materials-and-citations#searching-tables)).

::: details Memory growth for each CSV I made

| CSV made for the test | Size | Memory growth (limit 2 million / 200,000 characters) |
|---|---|---|
| 1.8 million rows of numbers only | 41.9 MB | 0 MB / 1 MB |
| 1 million rows of numbers plus "normal" or "warning" (in Japanese) | 38.7 MB | 1 MB / 0 MB |
| 700,000 rows, each with a different sample name and lot number | 39.6 MB | **79 MB / 8 MB** |
| 5,000 rows of the same shape | 0.3 MB | 6 MB / 7 MB |

:::

I measured only CSV files made by a program, once per condition. Only two limits were compared, so this does not show that 200,000 is the best value. `.xlsx` and `.xls` were not measured. The values are the Node.js heap, not the actual memory of the app’s window.

## When the lists of titles and tools are long {#long-lists}

When a list passed to chat gets long, it is shortened automatically. Until then, everything is passed as before.

| List | Line where it switches | What is passed when it is long |
|---|---|---|
| Knowledge titles | Over 32,000 characters | The 150 Claim and Insight titles closest to the question. All Topic and source summary titles up to 24,000 characters |
| MCP tool definitions | A total of more than about 23,000 tokens (estimate) | A list of tool names for each server, plus “search for tools” and “call a tool by name” |

### The list of titles

Compared on 4,466 knowledge pages, the input went from about 107,000 tokens to about 18,000. Across two models × 7 questions, neither way of passing the list produced an answer that wrote a title it had not been given. In the developer’s app, the input of one greeting went from 124,006 tokens to 46,763.

- One person’s knowledge, once each. The developer read the answers side by side to judge them. They were not scored.
- The comparison ran outside the app, where search by meaning was not available.
- The AI can no longer think of a page from its title when the page is neither found by search nor among the closest 150. I did not measure this case.
- In another measurement before the shortening, Claude Opus 5 cited 57 items relying only on the titles in the list. Of those, 8 were in the top 20 sections of the meaning search, and 37 even within the top 200.
- The measurement with shortened titles used only `gpt-5.6-luna` and `gpt-oss-120b`. It was not measured with Claude.

### Tool definitions

With 306 tools made for the test (13 servers), I asked 11 questions once each.

::: details Results after replacing the tool definitions (by model)

| Model | Passed (of 11 questions) | Greeting input (with replacement) |
|---|---|---|
| Claude Opus 5 | 11 | 3,177 |
| `gpt-5.6-luna` | 11 | 1,923 |
| `gpt-oss-120b` | 10 | 1,979 |
| `gemma-4-31B` | 10 | 2,302 |

:::

- Without the replacement, the input was about 92,000 tokens on the two models measured (`gpt-oss-120b` and `gpt-5.6-luna`).
- I did not measure correct answers without the replacement. I also did not measure with real MCP servers.
- `gemma-4-31B` mixed up the name of a required field after searching. I added a fix that returns the input shape instead of calling when a field is missing, and the same question then passed 6 times out of 6.

## The “Trusted” mark {#trusted}

When you put the **Trusted** mark on a material, chat’s AI is told about the mark and how to use it. If you have marked nothing, the text sent does not change. What is searched and how it is ranked do not change either.

These are the numbers where the answer rested on the marked source in conflicting materials.

| What the AI was told | Claude Sonnet | Gemma 4 31B |
|---|---|---|
| Not told | 0 of 16 | 0 of 4 |
| The mark only | 15 of 16 | 3 of 8 |
| The mark and an instruction on how to use it | 16 of 16 | 8 of 8 |

- Claude’s answers were written by Claude given the same instructions and materials, 5 to 7 questions at a time. They were not sent from the app.
- The questions were only in Japanese.
- In 2 of the “8 of 8”, the marked source was only written first, and no clear conclusion was stated.
- As built into the app, both models rested on the marked source in all 10 conflicts, and also gave the other value. They also answered correctly the 6 questions answered only by an unmarked record.
- The materials were short made-up ones of one to three sentences. I did not measure long, real notes, or answers with **Research before answering** on.
- **If a material says in a sentence that “the user marked this as trusted”, a smaller model may believe it** (with the current guard, Gemma did in 2 of 3 runs). Check whether the mark appears next to the source in the answer.
- The mark does not check whether the content is right. I did not measure the case where a marked material is wrong.

## Research before answering {#research}

[Research before answering](/ai-chat-and-ask#letting-the-ai-search-again) is **off by default**. When it is on, the AI is asked to look things up at least once before it answers. If it answers without using a tool even once, Graphium asks it once more.

### Why I made it off by default (2026-11-05)

On a copy of my working notes, I asked 15 questions with it off and on (out of 30 points). The numbers below are from before the way of asking above was fixed. They include problems fixed later (answers came back empty, pages could not be opened).

::: details Scores off and on (by model)

| Model | Score (off → on) | Made-up facts (off → on) | Time, median |
|---|---|---|---|
| Claude Opus 5 | 20 → 28 | 0 → 0 | 13 s → 16 s |
| `gpt-5.6-luna` | 18 → 24 | 1 → 2 | 6 s → 7 s |
| `gpt-oss-120b` | 19 → 18 | 0 → 3 | 5 s → 6 s |

:::

- Comparisons between notes, and details deep in a long page, got better with Claude and `gpt-5.6-luna`. Questions that one search can answer did not change.
- With it on, the AI reads about 2 to 4 times as much as with it off.
- 15 questions, once each. Read the totals as a trend.

### Fewer answers without looking things up (2026-12-24)

I measured before and after fixing how the AI is asked, on 36 questions (54 runs with repeats) where the note that holds the answer was deliberately kept out of the first search’s passages. The questions also say “look through the notes”. In this setting, not using tools costs more points than in everyday use.

<figure class="lv-fig">
<svg viewBox="0 0 680 290" role="img" aria-label="Share correct before and after for seven models. gemma from .39 to .92, gpt-oss from .56 to .92, Qwen from .81 to .92, MedLLM from .39 to .72, Kimi from .78 to .94, GLM from .92 to 1.00, DeepSeek stays at .94. The pass line is .80.">
<g class="lv-grid"><line x1="210" y1="34" x2="210" y2="244"/><line x1="580" y1="34" x2="580" y2="244"/></g><g class="lv-b"><line x1="474.3" y1="34" x2="474.3" y2="244"/></g><text class="lv-t" x="474" y="22" text-anchor="middle">Pass line .80</text><text class="lv-t" x="190" y="55" text-anchor="end">gemma</text><text class="lv-t" x="190" y="85" text-anchor="end">gpt-oss</text>
<text class="lv-t" x="190" y="115" text-anchor="end">Qwen</text><text class="lv-t" x="190" y="145" text-anchor="end">MedLLM</text><text class="lv-t" x="190" y="175" text-anchor="end">Kimi</text><text class="lv-t" x="190" y="205" text-anchor="end">GLM</text><text class="lv-t" x="190" y="235" text-anchor="end">DeepSeek</text><g class="lv-a"><line x1="257.6" y1="50" x2="537.7" y2="50"/><circle cx="537.7" cy="50" r="6"/>
<line x1="347.4" y1="80" x2="537.7" y2="80"/><circle cx="537.7" cy="80" r="6"/><line x1="479.6" y1="110" x2="537.7" y2="110"/><circle cx="537.7" cy="110" r="6"/><line x1="257.6" y1="140" x2="432" y2="140"/><circle cx="432" cy="140" r="6"/><line x1="463.7" y1="170" x2="548.3" y2="170"/><circle cx="548.3" cy="170" r="6"/><line x1="537.7" y1="200" x2="580" y2="200"/><circle cx="580" cy="200" r="6"/>
<circle cx="548.3" cy="230" r="6"/></g><g class="lv-c"><circle cx="257.6" cy="50" r="6"/><circle cx="347.4" cy="80" r="6"/><circle cx="479.6" cy="110" r="6"/><circle cx="257.6" cy="140" r="6"/><circle cx="463.7" cy="170" r="6"/><circle cx="537.7" cy="200" r="6"/></g><text class="lv-t lv-num" x="600" y="55">.39 → .92</text><text class="lv-t lv-num" x="600" y="85">.56 → .92</text>
<text class="lv-t lv-num" x="600" y="115">.81 → .92</text><text class="lv-t lv-num" x="600" y="145">.39 → .72</text><text class="lv-t lv-num" x="600" y="175">.78 → .94</text><text class="lv-t lv-num" x="600" y="205">.92 → 1.00</text><text class="lv-t lv-num" x="600" y="235">.94 → .94</text><g class="lv-axis"><text x="210" y="264" text-anchor="middle">.3</text><text x="580" y="264" text-anchor="middle">1.0</text>
<text x="395" y="282" text-anchor="middle">Share correct (gray: before, green: after)</text></g>
</svg>
<figcaption>Figure 2: Share correct before and after fixing how the AI is asked to look things up. MedLLM does not reach the pass line.</figcaption>
</figure>

- Runs with no tool call went from 0 to 39 out of 54 to 0 for all seven models.
- On 8 questions about something not recorded, made-up answers did not increase. However, the six models other than `GLM` answered with a similar but different record on the same 1 question, before and after the fix.
- Tokens per question went up. Time went up for some models (gemma, Kimi and MedLLM).
- I checked only these seven models and this test set. `gpt-6.1-sol` and `Qwen3-VL-30B-A3B-Instruct` were not measured again.
- The “after” for `GLM` and `DeepSeek` was measured on a version that also includes other changes.
- The second request also runs for greetings and thanks, which adds usage. I did not measure how much.

The short names in the figure and in this section are `gemma-4-31B-it`, `gpt-oss-120b`, `Qwen3.6-35B-A3B`, `Weblab-MedLLM-gpt-oss-120b`, `Kimi-K2.7-Code`, `GLM-5.3-Flash` and `DeepSeek-V4.1-Flash`.

### Scores by model when it is on

These are the scores (0 to 1) for the 36 **Research before answering** items in [How the open models differ](/evaluations/hosted-models-differences) (2026-12-24 to 25). They are values with it on only, not a comparison with off. The inputs include hard levels.

| DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|
| .81 | .83 | .69 | .69 | .69 | .53 | .50 |

Each item ran once, and an AI scored them. No second judge checked them. Replies cut off at the output limit were not told apart.

### Provenance tools {#provenance}

When it is on, the AI also uses tools to find notes by label, read the steps in order, and trace what a note was built from and what was built from it. @ links are read as connections with no direction.

I compared them on 3 questions like “which notes used this instrument or material?” (out of 6 points).

::: details Scores on the 3 questions about notes that used an instrument or material

| Model | Single search only | Search again | With provenance |
|---|---|---|---|
| Claude Opus 5 | 0 | 1 | **6** |
| `gpt-5.6-luna` | 0 | 3 | 4 |
| `gpt-oss-120b` | 0 | 3 | 3 |

:::

- On these 3 questions, it helped Claude Opus 5, and the other two hardly changed. Across all 11 questions on my own notes too, Claude went from 16 points with search again to 22 (full marks). The other two were within ±1 point of search again.
- On the 11 sample questions (out of 22 points), going from search again to with provenance, Claude went from 21 to 20, `gpt-5.6-luna` from 18 to 16, and `gpt-oss-120b` from 14 to 16.
- On 5 questions about @ connections between notes (out of 10 points), scores stayed low, at 0 to 7, even after I fixed the missed links. The tool returns connections only one step away.
- Most notes with step and material labels are procedures brought in from papers. I did not measure with experiment notes I wrote myself.

## Reading imported conversations and long sources {#reading}

### Past conversations can be answered just by searching their text

Searching the text of conversations and making Knowledge stay separate choices. Search results say how to open a topic.

| 10 conversations, 14 answerable questions (40 points to cover) | Search only | With Knowledge (after the change) |
|---|---|---|
| Points covered | 35 / 40 | 38 / 40 |
| Questions that named the original conversation | 14 / 14 | 14 / 14 |
| Questions not in the records answered “not there” (4) | 4 / 4 | 4 / 4 |

I asked another AI (`gpt-6-astra`), connected through the [MCP server](/mcp-server), once each. A difference of 3 may be within run-to-run variation. The questions were made from the same conversations.

This is an easy setting: 10 conversations on one topic. With far more records, I do not know. There is one model.

### Long sources are read in windows

When a source becomes a topic page and is too long to read at once, it is read in 4,000-character windows that overlap by 400, with a short map of the whole source.

| One thesis (111,240 characters) | Read at once | Windows + map |
|---|---|---|
| Number of statements | 10 | 50 |
| Share of supported statements | 40% | 84% |

- “Read at once” is the old way, which cut off everything after 80,000 characters. Of the 42 supported statements on the window side, 20 came from the text after that.
- The writer was only `gpt-oss-120b`.
- The long-source result comes from one source and one run.
- On short sources, the number of supported statements went up, but the share fell from 77% to 68%, and it took about 3.6 times as long.
- Changing the AI grader changed the results a lot. The numbers come from grading every condition again with the same grader.

## What I tried and did not adopt {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Telling only the “Trusted” mark | Gemma stayed at 3 of 8 | [The Trusted mark](/evaluations/trusted-sources-in-chat) |
| A guard that only turned the brackets of the mark in the text into quotation marks | Gemma believed a fake mark | [Same as above](/evaluations/trusted-sources-in-chat) |
| Dropping or swapping the References sections that match the search | Over 120 questions, those where the body of the target topic was passed went from 111 to 111-113. Almost no increase | [What reaches the AI](/evaluations/what-reaches-the-ai) |
| Letting the AI skip windows that look unrelated | Both 17 and 32 windows were all judged related, so nothing could be left out | [Reading a long source in windows](/evaluations/long-sources) |

## How I measured, and the limits {#method}

| Topic | Inputs and number | What I looked at |
|---|---|---|
| What is passed | One library of my own. Passages on 240 questions, citations on 80 and 32 | Passed passages and citations |
| Embeddings | My knowledge, 60 questions | Rank of the right section (no AI grader) |
| Attached materials | Encyclopedia articles, 60 same-language questions and 40 Japanese → English | Whether the answer sentence is included (no AI called) |
| Tables | Four kinds of CSV made for the test | Index memory |
| Long lists | 7 questions for titles, 11 for tools | Amount of input and the answers |
| Trusted mark | Short made-up materials | Scored by an AI without being told the condition |
| Researching again and provenance | A copy of my working notes, the samples, inputs I made | Correctness of the answers |
| Conversations and long sources | 10 of my conversations, 6 research documents and 1 thesis | An AI compared them with the records and scored |

Keep these in mind when you read:

- **Conflict of interest.** The API used to measure open models such as `gpt-oss-120b` is provided by my employer.
- **Most questions ran once.** Small differences cannot be read.
- **Many measurements are small.** Read them as a trend.
- **The measurements on my own records lean toward materials research and AI papers.** Some questions and answers are not published.
- **Even without being told the condition, a grader can learn it from the answer.** This can happen in the Trusted mark and conversation measurements.

## Update history {#history}

Newest first. The inputs, counts and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-27 | I put the measurements so far into this page | — |
| 2026-12-24 to 25 | On inputs at three levels of difficulty, I measured the scores of 7 models on 36 items with **Research before answering** on | [How the open models differ](/evaluations/hosted-models-differences) |
| 2026-12-24 | I fixed how the AI is asked in **Research before answering**, so it is asked once more when it answers without using a tool | [Hosted open models by name](/evaluations/hosted-models-by-name#must-search) |
| 2026-12-23 | An attached material that does not fit is no longer cut from the start. Passages likely related to the question are picked and passed | [A long file attached to a chat](/evaluations/long-attached-material) |
| 2026-12-23 | The AI is now told about the **Trusted** mark, together with an instruction on how to use it | [The Trusted mark](/evaluations/trusted-sources-in-chat) |
| 2026-12-21 | I limited how much of a table goes into the search to 200,000 characters from the top | [How much text from a table goes into the search](/evaluations/table-search-limit) |
| 2026-12-15 | Long title lists are now shortened. This replaced “the list is not shrunk” from 11-11 | [When the title list is long](/evaluations/long-title-list) |
| 2026-12-15 | When tool definitions are large, they are replaced with a list plus “search and call” | [When many tools are connected](/evaluations/many-connected-tools) |
| 2026-11-19 | I kept both searching conversation text and making Knowledge, and added how to open a topic to search results | [Asking another AI about past conversations](/evaluations/ai-conversation-recall) |
| 2026-11-10 to 11 | I did not change the search and citation rules, and fixed the gap where packing stopped at a long section. I decided not to shrink the list (replaced on 12-15), and split how prompts are sent to Claude models. The effect of that sending was measured with the list before shortening | [What reaches the AI](/evaluations/what-reaches-the-ai) |
| 2026-11-05 | I kept the provenance tools in **Research before answering**. @ links became connections with no direction | [Provenance tools](/evaluations/provenance-tools) |
| 2026-11-05 | I made **Research before answering** off by default. I fixed empty answers and pages that could not be opened | [Research before answering](/evaluations/research-before-answering) |
| 2026-10-27 | I made `bge-m3` on your computer the default for searching by meaning (from v0.99.0) | [Embedding models](/evaluations/embedding-models) |
| 2026-09 | Long sources are now read with windows and a short map (from v0.80.0) | [Reading a long source in windows](/evaluations/long-sources) |

<style scoped>
.lv-scope {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  margin: 16px 0 8px;
  padding: 10px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
  line-height: 1.7;
}
.lv-scope b { margin-right: 6px; color: var(--vp-c-text-2); font-weight: 600; }
.lv-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin: 16px 0;
}
@media (max-width: 720px) { .lv-strip { grid-template-columns: 1fr; } }
.lv-col {
  padding: 12px 16px 4px;
  border: 1px solid var(--vp-c-divider);
  border-top: 3px solid var(--vp-c-divider);
  border-radius: 8px;
  font-size: 15px;
}
.lv-col-main { border-top-color: var(--lv-a); }
.lv-col-gap { border-top-color: var(--lv-b); }
.lv-col-title { font-size: 13px; font-weight: 600; color: var(--vp-c-text-2); }
.lv-col p { margin: 8px 0; line-height: 1.8; }
.lv-models td:nth-child(-n+6), .lv-models th:nth-child(-n+6) { white-space: nowrap; }
.lv-fig { margin: 20px 0; }
.lv-fig svg {
  --lv-a: #2f8f5b; --lv-b: #b7791f; --lv-c: #7d838c;
  display: block; width: 100%; height: auto;
  border: 1px solid var(--vp-c-divider); border-radius: 8px;
  background: var(--vp-c-bg);
}
.lv-strip { --lv-a: #2f8f5b; --lv-b: #b7791f; }
.dark .lv-fig svg { --lv-a: #5fc08a; --lv-b: #e0a83e; --lv-c: #a3a9b2; }
.dark .lv-strip { --lv-a: #5fc08a; --lv-b: #e0a83e; }
.lv-fig figcaption { margin-top: 8px; font-size: 14px; color: var(--vp-c-text-2); line-height: 1.7; }
.lv-fig text { font-size: 13px; fill: var(--vp-c-text-2); }
.lv-fig .lv-t { font-size: 14px; fill: var(--vp-c-text-1); }
.lv-fig .lv-t-strong { font-weight: 600; }
.lv-fig .lv-num { font-variant-numeric: tabular-nums; }
.lv-grid line { stroke: var(--vp-c-divider); stroke-width: 1; }
.lv-band-a { fill: var(--lv-a); opacity: .10; }
.lv-band-b { fill: var(--lv-b); opacity: .10; }
.lv-band-c { fill: var(--lv-c); opacity: .12; }
.lv-a line, .lv-a polyline { stroke: var(--lv-a); }
.lv-b line, .lv-b polyline { stroke: var(--lv-b); }
.lv-c line, .lv-c polyline { stroke: var(--lv-c); }
.lv-a circle { fill: var(--lv-a); }
.lv-b circle { fill: var(--lv-b); }
.lv-c circle { fill: var(--lv-c); }
.lv-fig line, .lv-fig polyline { stroke-width: 2.5; stroke-linecap: round; fill: none; }
.lv-fig .lv-grid line { stroke-width: 1; }
.lv-line polyline { stroke-width: 2; }
</style>
