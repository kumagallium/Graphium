# Building knowledge (topics, claims, insights) <Badge type="info" text="Updated 2026-12-28" />

How does Graphium build topics, claims and insights from the sources you ingest, and how does it keep them in order? This page puts the evidence behind that behavior in one place. Each time I measure again, I rewrite this page. What I changed, and when, is in the [update history](#history).

<div class="lv-scope">
<span><b>Covers</b> Creating and merging topics, claims and insights, checks, world grounding, term marks</span>
<span><b>Scope</b> Made-up inputs, published papers, public encyclopedia articles, my own library</span>
<span><b>As of</b> Measured 2026-11-10 to 12-28 (the latest is 12-28, v0.234)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**Topics are made, and claims and insights are off by default.** Grouping pages by thing joins the bodies without using AI. With a model on your own server, the facts are extracted from a source once and made into topics.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

On questions about what a paper says, the difference between claims and passages of the text could not be told from chance. When the AI merged pages in v0.129, before I changed the merge instructions, source marks fell to about 30% in the 27-page group.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

I have not measured whether claims and insights help a person reading back. Most measurements ran once, and are results for one model or one library.

</div>
</div>

## Making and revising topics {#topics}

### New topics are named after the thing itself

Only when a source is ingested, new topics are named after the thing itself, not as "X's Y". Tidying up existing topics (the first step of **Tidy up for me**) keeps the old rule.

| State measured (`gpt-oss-120b`, 2026-11-10) | Old rule | New rule |
|---|---|---|
| No existing topics. Titles containing "of" or "in" in the "X's Y" sense | 19 (9%) | 0 (0%) |
| A list of titles after [Group pages by thing](/knowledge-layer#group-pages-by-thing). Runs that created "X's Y" titles | 2 of 9 runs | 0 of 9 runs |

- When the existing list had many "X's Y" pages, 6 runs could not say whether the new rule helped or not.
- The difference between the old and new rules on the grouped list (2 of 9 runs and 0 of 9) is also small at this number of runs. The list was computed; it is not a library that was actually grouped.
- I measured only how titles are chosen. I did not measure the page text.
- Existing "X's Y" pages are not changed on their own.

### A revision keeps the source passage

When a topic or Q&A page is revised, the AI copies, inside each citation, the passage of the source that the sentence restates, word for word. Before the page is saved, each passage is checked against the source text, and one that is not found is kept with a mark.

- With `gpt-oss-120b` and the final instructions, 72 of 73 passages (99%) were found in the source.
- Output tokens went up to 1.5 to 1.8 times. So source summaries and the first write of a Q&A page from a chat answer don't ask for passages.
- Asking for passages did not consistently reduce the number of points. Run 3 alone had fewer with passages (83 without, 71 with), so a small loss can't be ruled out.
- Whether a passage is the right evidence for its sentence was not measured directly. The share of sentences whose numbers also appear in the passage was 74% to 93%.
- What I measured is 6 sources, 12 chains and 3 runs, with one model.
- Press the `@source` after a sentence and a PDF opens at that passage.

### With a model on your own server, facts are extracted once {#own-server}

**What I wanted to know.** To turn a long source into topics, Graphium splits it into windows and, for each window, rewrites the pages of the topics it touches. A model running on your own computer or a lab server writes slowly, so this rewriting takes a long time. I built another way, which extracts the facts of each window once and arranges them afterwards, and compared the two.

**Short answer.** With the two models I tried, extracting recovered more of the source and had no failed writes. The large gain in speed came from having the model answer without thinking first (its reasoning turned off). With thinking on, it took about as long as before.

#### The two ways

| | Rewriting (earlier) | Extracting |
|---|---|---|
| What the AI writes for each window | The whole page of every topic it touches | Sentences stating facts, and the numbers of the source sentences behind them |
| The cited passage | Copied from the source by the AI | Taken from the source by Graphium, using the numbers |
| Arranging the sentences | The AI rewrites the page | The AI returns only numbers and headings, and Graphium arranges the lines |

#### How I measured

| | |
|---|---|
| Server | One NVIDIA RTX A6000 (48 GB) with llama.cpp. 32,768 tokens of context per call, 2 calls at a time, up to 16,384 tokens written per call |
| Models | `gemma-4-31B-it` and `gemma-4-12B-it`, both at 4 bits |
| Sources | Two public encyclopedia articles (lithium-ion batteries in Japanese, solar cells in English), the first 16,000 characters of each, which makes five windows |
| Starting point | No existing topics |
| Language of the pages | Japanese, for both sources. I have not measured pages written in English |
| Source recovered | The share of the source's sentences that some page cites |
| Correctness | For the 12B model, 40 sentences from each condition, checked against the source by an AI grader (Claude Sonnet) that did not know how they were made |
| Runs | One each, except the 12B model without thinking: five in Japanese and three in English |

#### Results

`gemma-4-31B-it` (2026-12-24):

| Way | Time (Japanese / English) | Source recovered (Japanese / English) |
|---|---|---|
| Rewriting, thinking on | 4,979 s / 2,772 s | 70% / 88% |
| **Extracting, thinking off** | **608 s / 260 s** | **98% / 99%** |

`gemma-4-12B-it` (2026-12-27):

| Way | Time (Japanese / English) | Source recovered (Japanese / English) | Failed writes | Serious errors (of 40) | Citation does not support the sentence (of 40) |
|---|---|---|---|---|---|
| Rewriting, thinking on | 4,210 s / 2,659 s | 57% / 80% | 3 / 4 | 0 / 1 | 1 / 0 |
| Extracting, thinking on | 4,446 s / 2,241 s | 83% / 98% | 0 / 0 | 0 / 2 | 0 / 2 |
| **Extracting, thinking off** (first run) | **526 s / 146 s** | **97% / 98%** | 0 / 0 | 0 / 0 | 1 / 4 |
| **Extracting, thinking off** (second run) | **286 s / 119 s** | **90% / 98%** | 0 / 0 | Not graded | Not graded |
| **Extracting, thinking off** (third run) | **819 s / 128 s** | **90% / 98%** | 0 / 0 | Not graded | Not graded |
| **Extracting, thinking off** (after capping the arranging replies, Japanese only, two runs) | **363 s and 340 s / –** | **95% and 93% / –** | 0 / – | Not graded | Not graded |

When the 12B model rewrote pages, 15 of 235 cited passages (Japanese) and 10 of 132 (English) were not found in the source. When it extracted, 0 or 1 were not found in every run.

#### What I learned

- **Cited passages no longer get garbled, but the wrong one can be pointed at.** When the AI answers with numbers only, the passage stays exactly as it is in the source. It can still give the number of a different sentence. For the English source, 4 of 40 sentences had a citation that did not support them, against 0 with rewriting.
- **Most of the difference in speed was thinking.** With thinking on, the 12B model spent several times as much on thinking as on the answer.
- **Too much thinking cuts the answer short.** The 12B model sometimes used up everything it was allowed to write on thinking alone. At first Graphium accepted the cut-off answer as it was. For the first window in Japanese, only 25% was recovered, and nothing was reported as failed. Now, when the first answer is cut off, it is not accepted, and the model is asked again without thinking. Measured again with thinking on after this fix, every window reached at least 67%. The totals were 82% in Japanese, about the same as before the fix, and 92% in English, down from 98%.

- **Even without thinking, a model can repeat the same numbers without stopping.** In the third Japanese run, two of the calls that arrange sentences kept writing until the limit. Each took about 4 minutes, and the whole run took 819 seconds. A reply with only numbers and headings is short, so it is now cut at 4,096 tokens.

#### What I decided

- Models on your own server extract when they read a source for the first time.
- Only `gemma-4-31B` and `gemma-4-12B`, which I measured, answer without thinking from the start. Other models are asked again without thinking only when their answer is cut off. The check looks for these letters in the model name, so a name spelled another way, such as `gemma4:12b`, does not match.
- There is no setting for thinking. Which is better differs by model, and you cannot tell without measuring.

#### Limits

- Two sources, and one run for most conditions. Even with the 12B model not thinking, the Japanese result ranged from 90% to 97% between runs.
- Citations can point at the wrong sentence. Check important numbers and causes with [source check](/ai-grounding#source-check-does-the-source-actually-say-it).
- The gain is smaller when you already have many topics. When the 31B model added a source to existing topics on the same subject, 25 to 30 of the 80 added lines repeated what was already there. I have not measured this with the 12B model.
- I tried only two gemma models. I do not know whether other families behave the same way.
- Readability is still weak. The grader gave the 12B pages written without thinking 2.5 out of 5. The central page grows long and similar sentences pile up.
- Outside the 40 graded sentences, the 12B pages written without thinking held one serious error in each language. In the English source's pages, a sentence said the opposite of the source.
- I have not yet run a source of about 100 pages from start to end this way.

## Merging topics {#merge}

There are two ways to put pages together. "Merging topics", which brings the same content together, is written by the AI. [Group pages by thing](/knowledge-layer#group-pages-by-thing) uses no AI.

### Merging topics: convert to one unit before comparing

The AI converts to one unit before comparing, writes the same content as one sentence, and keeps both citations. Values for different conditions or samples stay as separate points (from v0.234.7).

<figure class="lv-fig">
<svg viewBox="0 0 680 230" role="img" aria-label="Scores for merging topics. After the instructions changed, overall rose from .59 to .80, the easy level from .73 to .96, the hard level from .67 to .86, and the hardest level from .36 to .58.">
<g class="lv-grid">
<line x1="200" y1="36" x2="200" y2="186"/><line x1="280" y1="36" x2="280" y2="186"/><line x1="360" y1="36" x2="360" y2="186"/><line x1="440" y1="36" x2="440" y2="186"/><line x1="520" y1="36" x2="520" y2="186"/><line x1="600" y1="36" x2="600" y2="186"/>
</g>
<g class="lv-axis">
<text x="200" y="206" text-anchor="middle">0</text><text x="280" y="206" text-anchor="middle">.2</text><text x="360" y="206" text-anchor="middle">.4</text><text x="440" y="206" text-anchor="middle">.6</text><text x="520" y="206" text-anchor="middle">.8</text><text x="600" y="206" text-anchor="middle">1.0</text><text x="200" y="22">Gray: before  Green: after</text>
</g>
<text class="lv-t lv-t-strong" x="20" y="60">Overall</text><text class="lv-t" x="20" y="96">Easy level</text><text class="lv-t" x="20" y="132">Hard level</text><text class="lv-t" x="20" y="168">Hardest level</text>
<g class="lv-c"><line x1="436" y1="56" x2="520" y2="56"/><line x1="492" y1="92" x2="584" y2="92"/><line x1="468" y1="128" x2="544" y2="128"/><line x1="344" y1="164" x2="432" y2="164"/>
<circle cx="436" cy="56" r="6"/><circle cx="492" cy="92" r="6"/><circle cx="468" cy="128" r="6"/><circle cx="344" cy="164" r="6"/></g>
<g class="lv-a"><circle cx="520" cy="56" r="6"/><circle cx="584" cy="92" r="6"/><circle cx="544" cy="128" r="6"/><circle cx="432" cy="164" r="6"/></g>
<text class="lv-t lv-num" x="424" y="61" text-anchor="end">.59</text><text class="lv-t lv-num" x="532" y="61">.80</text><text class="lv-t lv-num" x="480" y="97" text-anchor="end">.73</text><text class="lv-t lv-num" x="596" y="97">.96</text><text class="lv-t lv-num" x="456" y="133" text-anchor="end">.67</text><text class="lv-t lv-num" x="556" y="133">.86</text><text class="lv-t lv-num" x="332" y="169" text-anchor="end">.36</text><text class="lv-t lv-num" x="444" y="169">.58</text>
</svg>
<figcaption>Figure 1: Scores for merging topics (mean of 24 newly made items × 6 models, 2026-12-26). The score multiplies three shares: key points found, supported sentences, and original facts kept.</figcaption>
</figure>

| Measure (6 models) | Before | After |
|---|---|---|
| Score | .59 | .80 |
| Share of wrong sentences | .09 | .02 |
| Share of original facts kept | .96 | .97 |

- The inputs are different from the ones I used while changing the instructions, but they were made the same way. On everyday topics, the improvement may be smaller.
- Both the inputs and the judge are Claude, and no person scored anything. Each item ran once.
- `gemma-4-31B-it` went up from .68 to .77, but its interval includes 0, so I cannot say for sure that there is a difference.
- At the hardest level before the change, all 8 of `Kimi`'s merges timed out. Counting only pairs where both came back (`Kimi` has no such pair at this level), the difference at this level was .44 → .61.
- In a merge, a copied passage is kept only if it was on one of the pages before the merge.
- Scores by model are in [the record from then](/evaluations/summary-and-merge-prompts). The table in [Choosing a model](/evaluations/choosing-a-model) shows values measured again on different inputs with 7 models (the merge average went from .53 to .76).

### Group pages by thing: join the bodies without AI

The kept page's body comes first, and each absorbed page's body follows as a `## Y` section. Headings inside are moved down so they sit under the section.

::: details Comparison on the 27-page group (source marks: 204 before, 60 after the AI merge, 204 after joining)

| 27-page group (v0.129, before I changed the instructions, `gpt-oss-120b`, 2026-11-10) | Before | AI merge | Join |
|---|---|---|---|
| Characters | 22,325 | 5,863 | 22,688 |
| Source marks | 204 | 60 | 204 |
| Kinds of numbers with units remaining in the same notation | 54 | 22 | 54 |
| Original lines kept word for word | 229 | 34 | 229 |

:::

- With the AI merge, source marks and numbers fell to about half in the 6-page group too. The 4-page group changed little: source marks only went from 5 to 4.
- What I measured is 3 groups from one library, one run each, with one model.
- No person judged whether what disappeared was repetition or information that was needed.
- The AI merge was measured before I changed the instructions. I have not made this comparison with the changed instructions.
- The 27-page group was merged in 5 turns of 6 pages. The effect of rewriting several times over may be included.
- I did not measure what the AI's revision does to a joined page when a source is ingested into it later.
- I did not measure how readable a joined page is. 27 pages joined come to about 23,000 characters.

## Claims and insights: turn them on if you want them {#claims}

**Claims and insights are off by default.** They are turned off once for people who already used them, too. Existing pages are hidden, not deleted, and come back when you turn them on in [Settings](/settings). The chapters on claims and insights below describe the behavior for people who turn them on.

I found no result where making claims and insights in advance did better than searching and reading the original text (2026-12-16 to 17; the model answering was Claude Sonnet).

| Kind of question (all material given is 2,000 characters) | Passages of the text / abstracts | Claims | Insights |
|---|---|---|---|
| Four-choice questions on what 24 published papers say (87 questions) | Passages 90% | 92% | — |
| Two-choice questions on finding the tendency in 576 made-up abstracts (96 questions) | (Abstracts 72%) | 78% | 50% |

I think a large part of why insights were low on the tendency questions (50%, against 78% for claims) is that the names saying what a rule was about had been dropped. With instructions changed to keep the names, the score was 64%.

<figure class="lv-fig">
<svg viewBox="0 0 680 252" role="img" aria-label="Times the odd points hidden in records were noticed. Anomaly in one record: 14 of 16 with raw records, 10 with claims and with claims and insights. Relation across records: 10 with raw records, 0 with claims and with claims and insights.">
<g class="lv-grid">
<line x1="240" y1="34" x2="240" y2="220"/><line x1="328" y1="34" x2="328" y2="220"/><line x1="416" y1="34" x2="416" y2="220"/><line x1="504" y1="34" x2="504" y2="220"/><line x1="592" y1="34" x2="592" y2="220"/>
</g>
<g class="lv-axis">
<text x="240" y="240" text-anchor="middle">0</text><text x="328" y="240" text-anchor="middle">4</text><text x="416" y="240" text-anchor="middle">8</text><text x="504" y="240" text-anchor="middle">12</text><text x="592" y="240" text-anchor="middle">16 times</text>
</g>
<text class="lv-t lv-t-strong" x="20" y="26">Anomaly in one record</text><text class="lv-t lv-t-strong" x="20" y="134">Relation across records</text>
<g class="lv-c"><line x1="240" y1="52" x2="548" y2="52"/><circle cx="548" cy="52" r="6"/><line x1="240" y1="160" x2="460" y2="160"/><circle cx="460" cy="160" r="6"/></g>
<g class="lv-b"><line x1="240" y1="78" x2="460" y2="78"/><circle cx="460" cy="78" r="6"/><line x1="240" y1="104" x2="460" y2="104"/><circle cx="460" cy="104" r="6"/><circle cx="240" cy="186" r="6"/><circle cx="240" cy="212" r="6"/></g>
<text class="lv-t" x="228" y="57" text-anchor="end">Raw records</text><text class="lv-t" x="228" y="83" text-anchor="end">Claims</text><text class="lv-t" x="228" y="109" text-anchor="end">Claims and insights</text><text class="lv-t" x="228" y="165" text-anchor="end">Raw records</text><text class="lv-t" x="228" y="191" text-anchor="end">Claims</text><text class="lv-t" x="228" y="217" text-anchor="end">Claims and insights</text><text class="lv-t lv-num" x="560" y="57">14 times</text><text class="lv-t lv-num" x="472" y="83">10 times</text><text class="lv-t lv-num" x="472" y="109">10 times</text><text class="lv-t lv-num" x="472" y="165">10 times</text><text class="lv-t lv-num" x="252" y="191">0 times</text><text class="lv-t lv-num" x="252" y="217">0 times</text>
</svg>
<figcaption>Figure 2: How many times the odd points hidden in made-up experiment records were noticed (2 kinds × 8 points, two runs per condition). In total, raw records reached 75%, and both claims alone and claims plus insights 31%.</figcaption>
</figure>

- Questions, answers, claims and grading came from nearly the same model.
- A claim writes out the point. Values and conditions with little to do with the purpose tend to be dropped, and a dropped value cannot be seen by reading the claims alone.
- The insight in Figure 2 was nearly the same single one in all 8 experiments. It is a weak test of insights.
- The raw records were few enough to read all at once. The hidden odd points may stand out more than in real records.
- When you turn them on, watch for errors in claims. Of 205 claims made from 27 PDFs in my own library, I estimated that 19% (range 13 to 26%) had a problem that would give a wrong number or condition if used as they were. This comes from checking 91 against the original text, and nearly all were made with `gpt-oss-120b`. Of 48 claims Claude Sonnet made from published papers, it was 1. The sources differ, so this is not a difference between models alone.
- This does not show that insights have no value. When records are picked by closeness, insights were almost never picked, and the effect of adding insights was not measured by the correctness of answers.
- I looked only at the AI's answers. How quickly a person can look back, or how well they remember, was not measured.
- Topics are built directly from the source, not from claims, so they are made as before.
- Chat still searches the hidden claims and insights. I have not yet measured how answers change without them.

### Adding claims from other sources to existing insights

In insight building, the AI names the existing insight. Only claims that pass a separate call's check are added, and if the check cannot be obtained, nothing is added. Closeness of wording is not used as an entry.

| Replay that rebuilt insights from nothing (`gpt-5.6-terra`, 2026-11-11) | Before | After |
|---|---|---|
| Insights spanning 2 or more sources | 26 (13%) | 68 (35%) |
| Claims used by insights | 314 (21%) | 660 (44%) |

- Sampling the added claims and grading them, 1 of 122 pairs was wrong. The AI graded them, reading each once.
- The check is strict. Of 58 pairs it rejected, the grader called 37 right.
- Adding does not rewrite the insight's body or its "Source Claims" list. Regenerating updates them.
- The replay follows the MCP way (bundles and the entry use closeness of characters), and I did not run it on the app's bundles. I have not checked it from the app's screens either.

## How claims are written {#claim-writing}

This is the behavior for people who turn claims and insights on.

Claims go as far as splitting them apart and making them readable without the note. The body writes the point in the first sentence, then the note's record. A single trial is written in a way that shows it is a single trial. Generalizing across situations is the job of insights. The rule for writing claims is not applied to memos (scribbled notes).

With this instruction, `gpt-5.6-luna` went from 4 to 10 of 20 outputs passing every criterion, and claims stretching beyond the note fell from 20% to 3%. With `gpt-oss-120b` the improvement was small: passing outputs went from 2 to 3 (20 made-up cooking notes, 2026-11-11).

::: details The current instruction tried on 4 models (2026-11-12, one run each)

The current instruction is the version with one added sentence that asks to name the situation.

| Model | All criteria (of 20) | Statements not in the note (per claim) | Stretched beyond the note |
|---|---|---|---|
| `gpt-5.6-luna` | 12 | 0.00 | 1% |
| `gpt-oss-120b` | 2 | 0.10 | 21% |
| `Kimi-K2.7-Code` | 1 | 0.14 | 19% |
| `gemma-4-31B-it` | 1 | 0.05 | 37% |

- The gap on all criteria depends heavily on the "scope" criterion. Without "scope", the counts are 13, 5, 5 and 12 in the same order.
- Two notes timed out with `Kimi-K2.7-Code`.

:::

- Passing the claims to insight building to check (one run each), whether one trial was written as "doing X brings out Y" (the "scope" criterion) did not show up in the quality of the insights.
- A clear difference appeared when the model that writes the insights was changed. From the same `gemma-4-31B-it` claims, insights that added a reason or mechanism the note does not state were 27% when `gemma-4-31B-it` wrote them and 11% when `gpt-5.6-luna` did.
- On the other hand, empty generalities were fewer with `gemma-4-31B-it` (5% against 14%), and both had the same 4 outputs passing every criterion.
- This check passed only the claims of one note, and the graders were one kind of model. The wording comparison is between sets of claims written by different models, not one where only the wording changes.

### When the source is an AI conversation

Only when the source is a conversation with an AI, one section is added to the claim instructions. It says to pick up the user's own lines first, and to use the AI's lines to recover what the user was responding to. Of the AI's replies, only the one just before each of the user's lines goes into the source; a long one is cut to its first 200 and last 300 characters.

| 2 conversations combined (2026-11-18) | Before adding | After adding |
|---|---|---|
| Claims grounded only in the user's own words | 18 (69%) | 29 (85%) |
| Lines with a judgment picked up | 24 / 39 | 31 / 39 |
| AI content written as the user's | 5 | 2 |

- Each combination was run once, and run-to-run variation is large. Read the differences as rough guides.
- The one conversation with a single user line gave 0 claims in all 6 combinations.
- Both the drafting and judging agents were Claude Sonnet, which is not the same as the AI settings inside the app.

## Claim structure (rules and observations) {#structure}

This is the behavior for people who turn claims and insights on.

### A rule needs both a condition and a consequence

Only rules with at least one item on both the condition and the consequence are kept. A rule whose consequence items are all the same as condition items is not kept.

| Set measured | Model | Share passing all three points: before → after |
|---|---|---|
| Claims from my own notes (mostly development conversation) | `gpt-oss-120b` | 24% → 44% |
| Claims from my own experiment records (one field) | `gpt-oss-120b` | 27% → 25% |
| Same as above (first run only) | `claude-opus-5` | 75% → 50% |

- On the made-up set with known answers, the fields of every rule `gpt-oss-120b` picked up were correct (7 and 7 of 9).
- On my own experiment records the rate did not rise, and with `claude-opus-5` the rules that came out fell from 16 and 11 to 8 and 8.
- Some correct rules were among those lost. Of the 7 in the first run that stopped being rules, the judge had seen 5 as correct rules.
- On the set from my own notes (24% → 44%), before and after were judged in separate rounds.
- Even with a stronger model, 5 of 10 passed all three points after the fix on the notes set (one run). The direction of a change cannot be matched against text, so the user is expected to check it.

### An observation keeps its conditions

The frame for a single observation has an optional "conditions" field. It goes through the same checks as the result (the quote is in the source, and the value and unit are inside the quote). A relation seen in one experiment becomes an observation with conditions, not a rule.

::: details Judgment by model (contents correct: 4 with `gpt-oss-120b`, 34 with `GPT-6.2-Sol`)

| 40 judged per model (2026-11-30) | `gpt-oss-120b` | `GPT-6.2-Sol` |
|---|---|---|
| Is a condition | 38 | 37 |
| Contents correct | 4 | 34 |
| Expresses the center of the claim | 30 | 37 |
| All three | 2 | 28 |

:::

- It worked as a place for conditions. The contents of the field split sharply by model.
- With `gpt-oss-120b`, the item name often became the value itself.
- In the version before the instruction to enter values, `gpt-oss-120b` had 26 frames with correct contents (4 after adding it) and 11 passing all three points. However, temperature or time often dropped out along with its value.
- These are results from experiment records of one field, with one judge, one run. They are a rough guide, not a settled result.

## Checks and world grounding {#checks}

### A Full check's "gap" is checked against existing topic titles

A **Gap** that the **Full (AI analysis)** check reports (a subject that has no page of its own) is checked against the titles of all topics before it is shown. If the check fails, or the list of titles does not fit in about 72,000 tokens, nothing is removed and the gap is shown as it is.

- Subjects that the check before the change named as "has no page" came up 9 times in total, and in 6 of those a topic about that very subject already existed.
- When the added check was run on the 6 gaps that came out, it dropped 4 and kept 2, with the same verdicts all 3 times.
- The 4 examples I built were also kept or dropped as expected all 3 times.
- The extra input is about 1.5% of the input of one Full check.
- One model, `gpt-oss-120b`, and one knowledge base, my own (2026-11-28). Which gaps "should be dropped" was also decided by me from the titles.

### World grounding asks again without search results when it cannot decide

World grounding is a prototype feature. It is off for first-time users and on for people who already used it.

[World grounding](/ai-grounding) looks up Wikipedia and OpenAlex and judges the claim. Only when the search results cannot settle it, the AI is asked again without them, and if that gives a verdict, the chip says "judged from the AI's own knowledge".

| `gemma-4-31B-it`, 40 general-knowledge claims (2 runs each, 2026-12-17) | Before | After |
|---|---|---|
| Correct | 19, 19 | 37, 37 |
| Called a false claim true | 0, 0 | 1, 1 |
| 12 made-up claims called "established" or "supported" (1 run) | 0 | 0 |

- The main reason correct answers were low before the fix was off-topic search results. Without search results, correct answers were 38 to 39.
- Asking again actually came into play on only 7 of the 12 made-up claims.
- Only general knowledge, in Japanese. On specialist claims or recent findings, a verdict from the AI's own knowledge alone may be wrong more often. I have not measured that.
- Off-topic papers still come back.

## Marks on terms in your notes {#term-marks}

<Badge type="info" text="Measured 2026-12-28 · v0.234" />

[Term marks](/notes-and-editor#term-marks) underline a word in a note when it matches the title of a topic. Hover over it to see a short explanation.

**What I wanted to know.** I treated topic titles, and the names of labels in the text, as a glossary. How often do they appear in my notes? How often is a match useful?

### How I measured

| | |
|---|---|
| Library | My own, read only: 668 notes, 1,497 topics, 273 label names |
| Matching | By text only, with no AI. The same rule that links topics by their titles |
| Counting | One pair per note and word. For a label, the note that has the label is left out |
| Judging | 60 random pairs of each kind, with about 40 characters before and after. Another model (Claude Sonnet) sorted them into A (useful), B (the word matches but is not useful) and C (wrong match) |

The mark in the app follows a slightly different rule. It does not remove spaces inside a word, and it does not match a katakana word inside a longer one. I did not measure again with the app's rule.

### Results

| | Topic titles | Label names |
|---|---|---|
| Words usable for matching | 1,462 | 238 |
| Words that matched at least once | 275 (19%) | 60 (25%) |
| Notes with a match | 413 of 668 (62%) | 144 of 668 (22%) |
| Pairs | 1,405 | 256 |

| 60 pairs judged | A | B | C | Share of A |
|---|---|---|---|---|
| Topic titles | 33 | 24 | 3 | 55% |
| Topic titles, without 2 words that appear in many notes (41 pairs) | 26 | 12 | 3 | 63% |
| Label names | 16 | 38 | 6 | 27% |
| Label names, without words that are only numbers (26 pairs) | 16 | 8 | 2 | 62% |

- 2 words appeared in more than 10% of the notes (187 and 181 notes). Without them, topics give 1,037 pairs in 341 notes.
- Of the topic pairs, 172 (12%) were already among the sources of that topic.
- Wrong matches were few: 5% for topics and 10% for labels. Most misses were B.
- I had set a mark beforehand: 8 in 10 matches useful. It was not reached.

### What I decided

- Add the marks as a prototype, **off by default**.
- Mark topic titles only. Label names are not marked.
- Mark the same word once per note, at its first place.
- Use no AI. The note is not changed, and nothing is added to its history.

Words that appear in many notes were less useful. I have not added a filter for them.

### Limits

- One judging model, and a short context. It put unsure cases in B.
- 60 pairs of each kind. The samples lean toward a few words, and the shares move with that.
- 6 label samples had no context because of a fault in my script. They are counted as B.
- One person's library, mixing development and research records.
- I did not measure whether the marks reveal links that search does not find.

## What I tried and did not adopt {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Having the AI merge the bodies when grouping pages by thing | In the 27-page group, 22 of 54 kinds of numbers with units remained in the same notation | [Merging pages by thing](/evaluations/merging-pages-by-thing) |
| Using the "name it after the thing itself" rule when tidying up existing topics | Many titles had no page to merge into, so it could not be used | [Topic granularity](/evaluations/topic-granularity) |
| Adding a count of supporting pages to a gap, and a "make a topic" button on a gap | Almost no gap was left that would have been worth making a topic for | [Gaps in the Full check](/evaluations/lint-gap-coverage) |
| Also using a "weak" verdict from the second call | 7 of 12 made-up claims moved from "cannot judge" to "weak", erasing the hint that a claim may not be known | [World grounding and search results](/evaluations/world-check-search-results) |
| The first version of the claim instructions (adds a scope rule and writes a single trial as something that happened) | Copies rose from 5% to 24% with `gpt-5.6-luna` | [Claims within the note](/evaluations/claim-scope) |
| Having the model supply a quantity name not in the source, marked as inferred | With the stronger model it was hardly needed, so I am not adding it now | [Observation conditions](/evaluations/observation-conditions) |
| Adding a field for the property of one thing to the rule frame | Almost none of the errors left after the fix had that shape | [Rule frames](/evaluations/rule-frames) |
| Shortening the excerpt of the AI's replies in a conversation | No readable difference in how many of the user's points were picked up, and fewer lines could still be understood | [Claims from AI conversations](/evaluations/ai-conversation-claims) |
| Using closeness of wording as the entry for comparing claims with existing insights | In the 12-bundle test, 0 of 10 candidates got through | [Reinforcing existing insights](/evaluations/insight-reinforcement) |
| Marking the names of labels as terms too | 16 of 60 matches (27%) were useful. Many were values such as numbers | [Section on this page](#term-marks) |

## How I measured, and the limits {#method}

| | |
|---|---|
| Comparison | In most cases, the same input was run before and after the fix (or under each condition) and compared |
| Inputs | Made-up material such as notes and paper abstracts, published papers, and my own library and notes |
| Scoring | Items counted by program, and AI judges. Some measurements were graded with the condition hidden |
| Runs | Many measurements ran each item once, or 1 to 3 runs per condition |

Keep these in mind when you read:

- **Conflict of interest.** In the measurements that used open models such as `gpt-oss-120b` through an API, the provider of that API is my employer.
- **Much of the scoring is by AI.** These are not values confirmed by human scoring.
- **Results swing from run to run.** Small differences mean little.
- **Models and versions differ.** The date and model differ by chapter, so numbers cannot be compared across chapters.
- **Some results come from my own library.** Other fields or libraries may differ.

## Update history {#history}

Newest first. The inputs, counts and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-30 | The source check now matches quotes broken by PDF line breaks, and uses the stored passage as evidence that the source says so | [Source passages behind sentences](/evaluations/sentence-passages) |
| 2026-12-28 | I added marks on topic titles in notes as a prototype, off by default | [Section on this page](#term-marks) |
| 2026-12-27 | For models on your own server, extracting the facts once is now the default. `gemma-4-31B` and `gemma-4-12B` answer without thinking | [Section on this page](#own-server) |
| 2026-12-27 | I put the 12 measurements so far on this page | — |
| 2026-12-26 | I changed the instructions for merging topics (v0.234.7). The score went from .59 to .80 (6 models) | [Asking for summaries and merges](/evaluations/summary-and-merge-prompts) |
| 2026-12-17 | I turned claims and insights off by default | [The value of claims and insights](/evaluations/claims-and-insights-value) |
| 2026-12-17 | I added asking again without search results to world grounding. I withdrew the earlier advice that another model fits better if you lean on world grounding | [World grounding and search results](/evaluations/world-check-search-results) |
| 2026-11-30 | I added an optional "conditions" field to the observation frame | [Observation conditions](/evaluations/observation-conditions) |
| 2026-11-30 | Rule frames are kept only when they have both a condition and a consequence. The point left over then, that the conditions in experiment records do not go into the structure, was followed up the same day in the observation conditions | [Rule frames](/evaluations/rule-frames) |
| 2026-11-28 | A Full check's "gap" is now checked against existing topic titles | [Gaps in the Full check](/evaluations/lint-gap-coverage) |
| 2026-11-18 | I decided to add one section to the claim instructions when the source is an AI conversation | [Claims from AI conversations](/evaluations/ai-conversation-claims) |
| 2026-11-14 | Topic and Q&A revisions now copy the source passage. At first a passage that was not found was removed; from the next release it is kept with a mark | [Source passages behind sentences](/evaluations/sentence-passages) |
| 2026-11-11 to 12 | Claims are now written in the form "point, then record", within what the note supports. In the model guide in Settings at the time, open large models were marked conditional for the Standard tier | [Claims within the note](/evaluations/claim-scope) |
| 2026-11-11 | The AI now names the existing insight, and claims that pass the check are added | [Reinforcing existing insights](/evaluations/insight-reinforcement) |
| 2026-11-10 | Grouping pages by thing now joins the bodies without using AI | [Merging pages by thing](/evaluations/merging-pages-by-thing) |
| 2026-11-10 | New topics created during ingestion are now named after the thing itself. "Organize topics" in Settings was retired afterwards, and **Tidy up for me** took over | [Topic granularity](/evaluations/topic-granularity) |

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
