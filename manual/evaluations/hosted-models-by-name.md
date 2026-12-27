# Hosted open models, measured one by one: which features work? <Badge type="info" text="Measured 2026-12-23 · v0.229.0" />

Current summary: [Choosing a model](/evaluations/choosing-a-model). This page is the record of one measurement.

A later measurement: I measured seven open models again with harder inputs that show how they differ. See [How the open models differ](/evaluations/hosted-models-differences) (2026-12-24 to 27).

**What I wanted to know.** The **Model guide** in Settings sorts models into four sizes. But models of the same size do not give the same results. So I measured 11 open models available through an API, one by one, on 32 tasks from the app's AI features.

**In short.**

- **Size alone was not enough to choose by.** The 31B `gemma-4-31B-it` reached the pass line on 28 of the 29 tasks without images. The 120B `gpt-oss-120b` did on 23.
- **Long meetings separated the models in a different way from short inputs.** `Kimi-K2.7-Code`, `GLM-5.3-Flash` and `DeepSeek-V4.1-Flash` scored high on short inputs. On an 18,000-character meeting, they almost never finished. I [fixed this later](#fixed-after) for `GLM` and `DeepSeek`.
- **Three of the 11 did not reach the pass line on any task.** Adapting the connection to them changed almost nothing.

Because of this, I changed open large models from "not a good fit" to "with limits" for voice notes in the **Model guide**.

## How I measured

| | |
|---|---|
| Version | main, shortly after v0.229.0. I called the server directly, not through the app's screens |
| Models | 11 open models (through a cloud API), and `gpt-6.1-sol` as a reference to compare with |
| Inputs | Made-up documents in the style of research notes, written with AI. Most are a few hundred to a few thousand characters. 24-84 items per task. Handwriting is images made with handwriting-style fonts. Voice inputs are transcripts with mishearings planted in them |
| Scoring | One main metric per task, compared by program with answers decided beforehand |
| Pass line | Set for each task before measuring |
| Failures | Timeouts (10 minutes) and broken formats count as 0. A timeout was retried once, and two in a row count as 0. I also retried rate limits and connection failures on my side |

The marks come from comparing the mean score and its 95% interval with the pass line.

| Mark | Meaning |
|---|---|
| ◎ | The lower end of the interval is on or above the pass line |
| ○ | The mean is on or above the line, but the lower end is not |
| △ | The mean is below the line, but the upper end is on or above it |
| × | Even the upper end is below the line |

When harmful errors, such as made-up content, went over a set share, I lowered the mark by one step.

## Results

The numbers are mean scores from 0 to 1. Higher is better.

Column names are shortened: sol = `gpt-6.1-sol` (the reference), gemma = `gemma-4-31B-it`, Q3.6 = `Qwen3.6-35B-A3B`, Q3-VL = `Qwen3-VL-30B-A3B-Instruct`, oss = `gpt-oss-120b`, MedLLM = `Weblab-MedLLM-gpt-oss-120b`, Kimi = `Kimi-K2.7-Code`, GLM = `GLM-5.3-Flash`, DS = `DeepSeek-V4.1-Flash`. — means the model cannot read images.

| Tier | Task (items, pass line) | sol | gemma | Q3.6 | Q3-VL | oss | MedLLM | Kimi | GLM | DS |
|---|---|---|---|---|---|---|---|---|---|---|
| <span class="tier tier-light">Light</span> | Question about a note (80, .90) | ◎ 1.00 | ◎ .96 | ◎ .99 | × .00 | ◎ .99 | ◎ 1.00 | ◎ 1.00 | ◎ 1.00 | ◎ 1.00 |
| <span class="tier tier-light">Light</span> | Editing a note from chat (48, .70) | ◎ .90 | ○ .77 | ◎ .83 | × .00 | ○ .77 | × .50 | ◎ .94 | ◎ .98 | ◎ .96 |
| <span class="tier tier-light">Light</span> | Source check (48, .85) | ◎ .99 | ◎ .99 | ◎ .99 | ◎ .93 | ◎ .96 | ◎ .97 | ◎ .98 | ○ .90 | ◎ .98 |
| <span class="tier tier-light">Light</span> | Lint (24, .80) | ◎ .99 | ◎ .99 | ◎ .95 | × .73 | △ .83 | × .77 | ◎ .95 | ◎ .99 | ◎ 1.00 |
| <span class="tier tier-light">Light</span> | Topic routing (48, .85) | ◎ .95 | ○ .89 | ◎ .93 | × .56 | △ .79 | △ .84 | ◎ .94 | ◎ .98 | ◎ .92 |
| <span class="tier tier-light">Light</span> | Merging topics (32, .85) | ◎ .94 | ◎ .97 | ◎ .98 | △ .84 | ○ .88 | ○ .91 | ◎ .93 | ◎ .99 | ◎ .94 |
| <span class="tier tier-light">Light</span> | Note titles (40, .80) | ◎ 1.00 | ◎ .95 | ◎ .95 | △ .78 | ○ .90 | ◎ .93 | ◎ 1.00 | ◎ 1.00 | ◎ .97 |
| <span class="tier tier-light">Light</span> | World grounding ¹ (40, .85) | ○ .95 | ◎ .97 | ◎ .97 | ○ .93 | ◎ .97 | ○ .95 | △ .82 | ◎ .97 | ○ .93 |
| <span class="tier tier-light">Light</span> | Writing an answer up as a page (40, .80) | ◎ .97 | ◎ .90 | ◎ .91 | × .51 | × .67 | × .64 | ◎ .92 | ◎ .94 | ◎ .93 |
| <span class="tier tier-light">Light</span> | Filling in a tool’s form (40, .80) | ◎ 1.00 | ○ .93 | △ .85 | △ .82 | △ .90 | △ .88 | ◎ .93 | ◎ 1.00 | ◎ 1.00 |
| <span class="tier tier-light">Light</span> | Finding an MCP server by description (40, .80) | ○ .90 | ◎ .95 | × .23 | ○ .90 | ○ .90 | ○ .85 | ◎ .97 | ◎ .95 | ◎ .97 |
| <span class="tier tier-standard">Standard</span> | Surveying a long source (24, .70) | ◎ .99 | ◎ .95 | ◎ .92 | △ .66 | ◎ .87 | ◎ .85 | ◎ .95 | ◎ .99 | ◎ .99 |
| <span class="tier tier-standard">Standard</span> | Revising a topic (40, .85) | ◎ .98 | ◎ .98 | ○ .94 | ○ .88 | ◎ .99 | ◎ .98 | ◎ .99 | ◎ .99 | ◎ .99 |
| <span class="tier tier-standard">Standard</span> | Tidying topics (24, .80) | ◎ .99 | ◎ .95 | ◎ .94 | △ .77 | ◎ .89 | ◎ .88 | ◎ .95 | ◎ .99 | ◎ .98 |
| <span class="tier tier-standard">Standard</span> | Noting conflicting sources (32, .85) | ◎ 1.00 | ◎ 1.00 | ○ .96 | × .70 | ◎ 1.00 | ○ .92 | ◎ 1.00 | ◎ 1.00 | ◎ 1.00 |
| <span class="tier tier-standard">Standard</span> | Assigning topic types (24, .90) | ○ 1.00 | ◎ .99 | ◎ .99 | ◎ .97 | ◎ .99 | ◎ .96 | ◎ 1.00 | ◎ 1.00 | ○ 1.00 |
| <span class="tier tier-standard">Standard</span> | Procedure extraction (50, .70) | ◎ .94 | ◎ .97 | ◎ .90 | ◎ .84 | ◎ .90 | ◎ .93 | ◎ .96 | ○ .73 | ◎ .97 |
| <span class="tier tier-advanced">Advanced</span> | Translation (50, .85) | ◎ 1.00 | ◎ 1.00 | ◎ .98 | ◎ .94 | ◎ .99 | ◎ .98 | ◎ 1.00 | ◎ 1.00 | ○ .92 |
| <span class="tier tier-advanced">Advanced</span> | Glossary for translation (40, .70) | ◎ .97 | ◎ .98 | ◎ .88 | × .59 | ○ .81 | ◎ .84 | ○ .79 | ◎ .86 | × .68 |
| <span class="tier tier-advanced">Advanced</span> | Matching names (40, .75) | ◎ 1.00 | ◎ .88 | ◎ .98 | △ .75 | ◎ .94 | ◎ .94 | ◎ .95 | ◎ .98 | ◎ .99 |
| <span class="tier tier-advanced">Advanced</span> | Plan from an answer (36, .80) | ◎ 1.00 | ◎ 1.00 | ◎ .95 | ○ .92 | × .79 | △ .85 | ◎ 1.00 | ◎ .94 | ◎ 1.00 |
| <span class="tier tier-advanced">Advanced</span> | Checking a plan’s grounds (40, .75) | ◎ 1.00 | ◎ .98 | ◎ .90 | × .53 | ◎ .89 | ◎ .89 | ◎ .99 | ◎ .98 | ◎ .99 |
| <span class="tier tier-advanced">Advanced</span> | Research before answering ¹ (36, .80) | ○ .92 | × .39 | × .75 | × .00 | × .61 | × .42 | × .78 | ○ .92 | ○ .97 |
| <span class="tier tier-advanced">Advanced</span> | Transcribing a handwritten page (40, .85) | ◎ .98 | ○ .90 | ○ .89 | ◎ .96 | — | — | ◎ .97 | ◎ .97 | ○ .93 |
| <span class="tier tier-advanced">Advanced</span> | Handwriting on a printed plan (47, .80) | ◎ .98 | ◎ .88 | ○ .83 | △ .73 | — | — | ◎ .99 | ◎ .98 | ◎ .99 |
| <span class="tier tier-advanced">Advanced</span> | Locating each line in the photo (36, .80) | ◎ 1.00 | × .54 | × .48 | × .07 | — | — | × .14 | △ .86 | × .61 |
| Voice | Clean up (36, .75) | ◎ 1.00 | ◎ .98 | ◎ .87 | ◎ .82 | ◎ .88 | ◎ .86 | ◎ .99 | ◎ .99 | ◎ .98 |
| Voice | Summary (32, .75) | ◎ .99 | ◎ .97 | ◎ .99 | ◎ .90 | ◎ .89 | ◎ .86 | ◎ 1.00 | ◎ .97 | ◎ .99 |
| Voice | Merging summaries (40, .80) | ◎ .96 | ◎ .99 | ◎ .94 | × .22 | ◎ .90 | ◎ .90 | ◎ .94 | ◎ .99 | ◎ .98 |
| Voice | Writing by voice (84, .85) | ◎ .99 | ◎ .99 | ○ .92 | × .76 | ◎ .95 | ○ .92 | ◎ .98 | ◎ .99 | ◎ .99 |
| Voice | Related memos (30, .65) | ◎ .98 | ◎ .97 | ◎ .83 | ○ .74 | ○ .72 | ◎ .78 | ◎ .95 | ◎ 1.00 | ◎ .99 |
| Voice | Routing speech to steps (32, .90) | ○ 1.00 | ◎ .99 | ◎ .99 | ◎ .96 | ◎ .97 | ◎ .97 | ◎ 1.00 | ◎ .99 | ◎ 1.00 |

¹ Off by default.

I later fixed "Research before answering" and "Locating each line in the photo". The table above has the scores from before. The scores after are in [Research before answering](#must-search) and [locating lines](#fixed-line-position).

Tasks marked ◎ or ○: sol 32 / 32, gemma 30 / 32, Q3.6 28 / 32, Q3-VL 13 / 32, oss 23 / 29, MedLLM 22 / 29, Kimi 29 / 32, GLM 31 / 32, DS 30 / 32.

Three models are not in the table: `llm-jp-3.1-8x13b-instruct4`, `Phi-4-mini-instruct` and `Qwen3-0.6B`. They got × on every task measured.

**Some zeros come from how Graphium connects.** Graphium always sends tools with a chat message. `Qwen3-VL-30B-A3B-Instruct` and the three models not in the table do not accept tools, so they returned errors on the chat tasks. I adapted the connection and measured them again.

- `Qwen3-VL` reached ○ .94 on questions about a note. Editing a note from chat (× .13) and Research before answering (× .17) stayed below the line.
- `llm-jp-3.1` did not follow instructions in the system field, which is where Graphium writes them. When I moved the instructions, note titles reached ○ .80. Its other tasks stayed at ×.
- `Phi-4-mini-instruct` and `Qwen3-0.6B` stayed at × even so.

## What happened with long inputs

The scores above are for short inputs. I also ran three long inputs per task and counted only whether a complete reply came back. I did not score whether the content was right.

<!-- eval-counts -->

| Input | gemma | Q3.6 | Q3-VL | oss | MedLLM | Kimi | GLM | DS |
|---|---|---|---|---|---|---|---|---|
| Clean up, one chunk (4,500 characters) | 3 / 3 | 2 / 3 | 3 / 3 | 2 / 3 | 3 / 3 | 0 / 3 | 0 / 3 | 0 / 3 |
| Meeting summary (18,000 characters) | 3 / 3 | 3 / 3 | 1 / 3 | 3 / 3 | 3 / 3 | 0 / 3 | 0 / 3 | 1 / 3 |
| Procedure extraction (30,000-character document) | 3 / 3 | 3 / 3 | 2 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 0 / 3 | 3 / 3 |
| Plan (answer of about 2,400 characters) | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 2 / 3 | 0 / 3 | 3 / 3 |
| Surveying a source (50,000 characters) | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 |
| Translation (3,000 characters) | 3 / 3 | 2 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 | 3 / 3 |

The cell colors mean: all came back (green), only some came back (yellow), none came back (red).

Most of the runs that did not finish hit the limit on reply length or the 10-minute timeout. In others, the reply came back in a broken form that could not be used. When a reply ended exactly at the length limit, I took it as cut off and counted it as not finished.

## Tokens used each time

Mean input / output. Output includes the thinking before the answer. Rows that state a length use values from three inputs of that length (for the plan note, only the first call has that length). The other rows are means for short inputs, so longer text uses more.

Making claims and automatic source checks, both off by default, are not included. "Adding to Knowledge" in [AI usage and free tiers](/ai-usage-limits) includes them, so it shows more calls than this table.

| What you do | Calls | gemma | oss | Q3.6 | DS |
|---|---|---|---|---|---|
| Short question about a short note | 1 | 9,700 / 4 | 9,100 / 120 | 10,100 / 170 | 10,200 / 58 |
| Asking for an explanation of a 3,000-character note | 1 | 11,800 / 710 | 11,200 / 2,100 | 12,300 / 1,700 | 12,200 / 3,600 |
| Editing a short note from chat | 1 | 33,000 / 190 | 26,800 / 380 | 29,200 / 430 | 32,600 / 460 |
| Research before answering, one question ² | 1 | 15,600 / 20 | 28,600 / 400 | 30,200 / 510 | 31,900 / 360 |
| Topics from a 4,000-character source (3 topics revised) | 4 | 25,000 / 1,900 | 25,000 / 4,800 | 25,000 / 19,600 | 23,400 / 5,500 |
| Topics from a 50,000-character paper (14 sections, 3 topics each) | 57 | 387,200 / 26,800 | 383,800 / 67,900 | 387,500 / 276,600 | 359,800 / 79,800 |
| Procedure note from a 30,000-character document | 2 | 39,100 / 3,400 | 37,200 / 5,200 | 38,300 / 12,700 | 38,200 / 17,300 |
| Plan note from a 2,400-character answer | 4 | 38,200 / 6,700 | 34,500 / 14,100 | 38,100 / 35,700 | 37,600 / 24,300 |
| Clean up and summary of a meeting (18,000 characters) | 5 | 51,000 / 27,700 | 52,200 / 71,100 | 50,100 / 107,700 | often no reply |
| Translating 10 pages (30,000 characters) | 11 | 24,800 / 10,900 | 24,300 / 40,300 | 25,200 / 75,700 | 23,600 / 34,100 |
| One handwritten page | 2 | 1,300 / 310 | — | 6,600 / 4,900 | 2,800 / 5,100 |
| Writing by voice, 10 utterances | 10 | 17,500 / 140 | 18,800 / 2,200 | 17,400 / 8,300 | 17,800 / 940 |
| One source check | 1 | 2,400 / 340 | 2,700 / 990 | 2,300 / 3,200 | 2,500 / 540 |
| One lint of a small knowledge base | 1 | 4,400 / 790 | 4,500 / 2,900 | 4,400 / 5,600 | 4,600 / 5,700 |

² Off by default. gemma uses little here because it answered most questions without searching. Its score was × .39.

## What I decided

| Where | Before | After | Why |
|---|---|---|---|
| Voice notes in the **Model guide**, open large | Not a good fit | With limits | All five models in this class (oss, MedLLM, Kimi, GLM, DS) reached the line on Clean up, Summary and the other voice tasks on short inputs. On long meetings, oss and MedLLM finished almost every time, and the other three almost never did |
| The **What we measured** link in Settings | The measurement by size | This page | Size alone was not enough to choose by |
| The starting value of **Reads images** | Off for four models | On | `Kimi-K2.7-Code`, `Qwen3.6-35B-A3B`, `GLM-5.3-Flash` and `DeepSeek-V4.1-Flash` could read images of handwriting-style text |

- The rest of the guide stays the same. I did not measure models running on a computer this time.
- Voice notes were "not a good fit" because, in the [first measurement](/evaluations/model-tiers-by-feature), models replaced or added words. In the [next one](/evaluations/open-models-by-feature), few of the planted mishearings were corrected. This time, the five models in this class corrected .79-.99 of them, and changed .00-.02 of what should have stayed the same. The inputs are different, so the scores cannot be compared directly.

## What I changed afterwards: no more three tiers in Settings {#settings-by-feature}

After this measurement I changed how models are chosen in Settings → **AI** (2026-12-24).

| | Before | After |
|---|---|---|
| What you choose by | Three tiers of difficulty (light, standard, advanced) | One **Base model**, plus a field under each feature heading (Chat, Voice notes, Knowledge, From your documents) |
| When a field is empty | The model of the tier below | Always the base model |

- The reason is the table above. Some models were strong across tiers, and others differed task by task inside one tier, so choosing by tier did not match the results. The [cloud and local model measurement](/evaluations/cloud-and-local-models-by-feature) showed the same.
- The per-tier **Model guide** is gone. The guide on the voice note field stays.
- The current fields, and how earlier settings carry over, are on the [Settings page](/settings#model-by-feature).

## Fixed after this measurement {#fixed-after}

**`GLM-5.3-Flash` and `DeepSeek-V4.1-Flash` now finish cleaning up and summarizing long meetings (2026-12-24).** They were using up the whole output limit (32,000 tokens on this API) just thinking before the answer.

I changed three things.

- **Less thinking.** Graphium asks these two models for it, only for Clean up and Summary. `DeepSeek` answers without thinking, and `GLM` thinks less.
- **Split replies are read.** `DeepSeek` sometimes returns a clean copy in two pieces. Before, Graphium could not read it and threw it away.
- **A part that is cut off is retried in two halves.** This is for Clean up, with any model (parts under 20 utterances are not split). Before, the same amount was sent again.

<!-- eval-counts -->

| Long input | GLM before | GLM after | DS before | DS after |
|---|---|---|---|---|
| Clean up (4,500 characters, 3 inputs) | 0 / 3 | 9 / 9 | 0 / 3 | 9 / 9 |
| Meeting summary (18,000 characters, 3 inputs) | 0 / 3 | 3 / 3 | 1 / 3 | 3 / 3 |

For Clean up, "before" sent the text in one call. "After" sent it in two calls, as the app does, three times per input. Sent in one call, `GLM` was still cut off in 3 of 15 runs after the change.

I also compared the quality on short inputs.

| Short input | GLM before → after | DS before → after |
|---|---|---|
| Clean up score (36 items) | .99 → .94 | .98 → .98 |
| Summary score (32 items) | .97 → .99 | .99 → .99 |
| Clean up time (median) | 21 s → 3 s | 11 s → 2 s |
| Summary time (median) | 85 s → 13 s | 46 s → 10 s |

- `GLM` went down a little on Clean up. One of its 36 replies could not be read and scored 0. In three others it changed something that should stay the same, such as a number or a negation (the rate went from .00 to .02).
- In one of 32 summaries, `GLM` listed a withdrawn idea as a decision or to-do. Before, there were none.
- All scores stay above the pass line (.75).
- In one of its nine long runs of Clean up, `GLM` left out 10 of the 120 utterances. I did not check whether they were filler or were missed.
- **Combining the parts of a long summary still uses full thinking.** Without thinking, `DeepSeek` sometimes failed to merge items that overlap (.98 → .90).
- **`Kimi-K2.7-Code` is not fixed.** Asking it to think less changed little for Clean up. The API stops a call after about 5 minutes, so this model does not suit long meetings.
- The scores and token counts in the tables above are from before the fix.

### Research before answering now answers without a tool less often (2026-12-24) {#must-search}

When the snippets from the first search did not hold the answer, some models answered "not recorded" without searching. `gemma-4-31B-it` used no tool in 39 of the 54 runs I measured. One cause was how Graphium asked the AI. It said "first consider whether the first search is enough, and use the tools only when it is not".

I changed two things.

- **The request is different.** The AI is asked to search with the tools at least once before it answers, and not to say "not recorded" before it has searched.
- **When the AI answers without using a tool, Graphium asks it once more.** It is asked to search and then answer again. If it still uses no tool, that answer is returned as it is. A model that used any tool at least once is not asked again.

I ran the same 36 questions (54 runs with repeats) with the same scoring, before and after the fix. **In this test set, the note that holds the answer is kept out of the first search's snippets on purpose, and every question says "look through the notes".** So not using the tools costs more points here than in everyday use.

<!-- eval-counts -->

| Model | Correct, before → after | Runs with no tool call (of 54), before → after | Verdict, before → after |
|---|---|---|---|
| `gemma-4-31B-it` | .39 → .92 | 39 → 0 | × → △ |
| `gpt-oss-120b` | .56 → .92 | 20 → 0 | × → △ |
| `Qwen3.6-35B-A3B` | .81 → .92 | 8 → 0 | △ → △ |
| `Weblab-MedLLM-gpt-oss-120b` | .39 → .72 | 30 → 0 | × → × |
| `Kimi-K2.7-Code` | .78 → .94 | 9 → 0 | × → ○ |
| `GLM-5.3-Flash` | .92 → 1.00 | 4 → 0 | ○ → ◎ |
| `DeepSeek-V4.1-Flash` | .94 → .94 | 0 → 0 | ○ → ○ |

- **`GLM-5.3-Flash` and `DeepSeek-V4.1-Flash`, which passed in the first measurement, did not get worse.** `DeepSeek` already used a tool every time, and none of its 36 answers changed between right and wrong. These two were measured on the version that includes the later changes from the review.
- I confirmed zero runs without a tool only for these seven models and this test set. Connections that call tools in another way (such as tools called through plain text) were not measured.
- "Before" was measured again on the same day. It differs a little from the results table above (.39, .61, .75, .42, .78), and the mark for `Qwen3.6` differs too (× in the table above). `GLM` and `DeepSeek` had .92 and .97 in the table above.
- **Made-up answers did not increase.** In one of the 8 questions about something that is not recorded, six models (all but `GLM`) answered with a similar but different record. It is the same question and the same answer before and after. `GLM` had none, before or after. The rate (.13; .14 for `MedLLM`, which lost one question to a provider error) is above the limit set in advance (.10), so the verdict is lowered one step for these six.
- **`Weblab-MedLLM-gpt-oss-120b` is still below the pass line (.80).** It now uses the tools (1.8 → 6.0 calls per question on average), but its score was .72. In 3 of 54 runs the provider returned an error and no answer, which counts as 0 (2 before).
- **Tokens went up, and time went up for most models.** For the first five models, tokens per question rose from 15,000-29,000 to 30,000-41,000 on average. For `GLM` and `DeepSeek` they went from 30,000-33,000 to 33,000-35,000, and time did not go up. Median time went from 3.7 s to 8.1 s for `gemma`, 10.2 s to 17.4 s for `Kimi`, and 9.9 s to 18.5 s for `MedLLM`. `gpt-oss-120b` went from 5.5 s to 5.6 s, and `Qwen3.6` from 7.5 s to 5.9 s.
- There are 252 pairs of question and model (36 questions × 7 models, without repeats). 60 pairs got better and 3 got worse. Of the 3, one was a provider error, one was a miscount, and in one the model answered "not recorded" for records it had listed correctly before.
- For the first five models, with the changed request, the model still answered without a tool at first in about 44 of 270 runs (106 before the fix). In those runs it used a tool after Graphium asked again.
- Graphium also asks again after a message that needs no lookup (a greeting or thanks). That adds usage. I did not measure it.
- **`gpt-6.1-sol` and `Qwen3-VL-30B-A3B-Instruct` were not measured again.** `gpt-6.1-sol` passed in the first measurement. The request changed, so I have not yet checked that it did not get worse.
- The "Research before answering" row in the results table above, and the row for one such answer in the token table, are from before the fix.

### Where each transcribed line is {#fixed-line-position}

**All six models I measured are now above the pass line (.80) for the position of transcribed lines (measured 2026-12-24; the fixes ship in v0.232.7).** The scores for "Where each transcribed line is" in the results table above are for the AI's answers as they came back. Since v0.230.0, the app [corrects the answers against the rows of ink in the photo](/evaluations/handwriting-line-position) before it shows the frames. Scored after this correction, the share of lines pointed at correctly was above the line for five of the six even before the fixes (one of them, `Kimi`, was over the limit for pointing at another line). I fixed five things that were left.

- **`Qwen3-VL-30B-A3B-Instruct` is asked for positions in another form.** In the form used for the other models, it mixed up the order of the four numbers.
- **Replies in a form that was not asked for are read.** Before, Graphium threw the whole reply away. From a reply that breaks partway, it keeps the lines it can read.
- **When a reply from `Qwen3.6-35B-A3B` is cut off, Graphium asks again without thinking.** The model sometimes used up the output limit just thinking. Asking without thinking from the start lowered the score on six other pages (.82 → .69), so this is done only after a cut-off. It applies to cloud connections only.
- **A page answered in photo pixels is read again.** For 1 to 5 of the 36 pages, `GLM-5.3-Flash` answered in pixels of the photo, not in the unit it was asked for. Graphium reads the answer as pixels when almost all frames then touch ink and no more than half do as answered.
- **On a page with a table, frames are no longer moved off their lines.** The correction against the photo was moving frames to other lines on table rows (1 of the 36 pages).

The pages and the scoring are the same 36 pages as in the results above. Each cell is the share of lines pointed at correctly / the share pointed at another line (limit .10).

| Model | Table above (answers as they came back) | The app before the fixes | After the fixes |
|---|---|---|---|
| `Qwen3-VL-30B-A3B-Instruct` | .07 / .14 | .09 / .20 | .97 / .03 |
| `gemma-4-31B-it` | .54 / .39 | .92 / .06 | .95 / .04 |
| `Qwen3.6-35B-A3B` | .48 / .15 | .84 / .06 | .87 / .09 |
| `GLM-5.3-Flash` | .86 / .12 | .98 / .02 | 1.00 / .00 |
| `DeepSeek-V4.1-Flash` | .61 / .23 | .90 / .06 | .98 / .02 |
| `Kimi-K2.7-Code` | .14 / .80 | .81 / .19 | .94 / .05 |

- "The app before the fixes" and "After the fixes" are both from runs I made this time, one run per model. Replies that could not be read: 3 for `Qwen3.6` and 1 for `DeepSeek` before the fixes, and none after.
- The frames shown in the app were scored by applying the same calculation outside the app's screens. The scoring looks at the vertical position only.
- Only `Qwen3.6` has the lower end of its 95% interval below the pass line (.77). By the marks above it is ○, and the other five are ◎.
- **The same model moves from run to run.** Under the same conditions before the fixes, `Qwen3.6` scored .65 in one run and .84 in another (9 and 3 replies that could not be read). Of the .81 → .94 for `Kimi`, the fixes explain .05 to .07 when the same answers are compared.
- **The 1.00 for `GLM` comes from a condition I widened after measuring.** In the final run, one of the five pages answered in pixels was not read again, and the score was .98 / .02. Some of its frames happened to touch the ink of other lines. I widened the condition and scored the same answers again, which gave 1.00 / .00. The scores of the other models and of the earlier runs did not change.
- I could not run `gpt-6.1-sol`, the reference, again. With the new correction applied to its earlier answers, it stays at 1.00 / .00.
- **The pages use handwriting-style fonts, not real handwriting.** I chose the conditions for tables and for reading pixels while looking at these 36 pages. I have not measured real handwriting. In the [earlier measurement](/evaluations/handwriting-line-position), `gemma-4-31B` scored much lower on real handwriting.
- **The pages have writing in about the upper half only.** When a page with writing down to the bottom is answered in pixels, lines fall outside the photo. Before, those lines were thrown away. Now, when two or more lines fall outside and every line fits in the photo's pixels, the whole page is read as pixels. I checked this with tests only, not with a model.
- The **Model guide** in Settings is not changed yet.

## Limits

- **Conflict of interest.** The API I used for this measurement is provided by my employer.
- **Scores run high on inputs I made myself.** On public data (SciFact), source checks scored .75-.84, lower than the .90-.99 in the table (the eight models in it).
- **I did not measure real handwriting.** The images use handwriting-style fonts, so expect more misreadings with real handwriting.
- **I did not start from recordings.** The voice tasks start from transcripts I made.
- AI checked the correct answers and the scoring. No person has checked them. The inputs, answers and scoring were also made with AI.
- I corrected the scoring once after seeing results, then scored every model again. That changed 16 marks, and 15 of them went up.
- The marks depend on where the pass line is. Moving it up or down by .05 changes about one in five marks in the table.
- The reference is from the same model family as the model used to check the answers, so it may have an advantage.
- There are only three long inputs per task. Timeouts were also affected by the load on my computer and by running things in parallel. Read those counts as a tendency.
- These are results from one day of one API. Models can change without notice.
