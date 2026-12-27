# Measuring the AI features again, with inputs that separate the open models <Badge type="info" text="Measured 2026-12-24 to 27 · v0.234.3, part on v0.234.5" />

Current summary: [Choosing a model](/evaluations/choosing-a-model). This page is the record of one measurement.

**Updated 2026-12-27.** I changed the instructions to the AI for meeting summaries ("Summary" in the tables below) and for merging topics. I then measured those two tasks again with all seven models and replaced their scores. The average ranks and the averages by level are recalculated too. The other 32 tasks are unchanged. [The two tasks I replaced](#remeasured) shows the earlier values next to the new ones.

**What I wanted to know.** The [measurement before this](/evaluations/hosted-models-by-name) asked whether each task works. Its inputs were easy, and it did not show how the models that passed differ from each other. So I measured seven open models again on 34 tasks, with inputs at three levels of difficulty. For the writing tasks, I also scored the content.

**In short.**

- **On average, the models fell into three groups.** The upper group is `DeepSeek-V4.1-Flash`, `GLM-5.3-Flash` and `Kimi-K2.7-Code`. The middle is `gemma-4-31B-it` and `Qwen3.6-35B-A3B`. The lower is `gpt-oss-120b` and `Weblab-MedLLM-gpt-oss-120b`. The order inside the upper group was not settled.
- **The differences grew on harder inputs.** Over the 21 tasks of the second half, the averages were .83-.97 at the easy level and .53-.93 at the hardest.
- **How much the models differ depends on the task.** On lint, related memos and checking a plan’s grounds, the upper three scored clearly higher. On assigning topic types and routing speech to steps, the differences were small.
- **I found problems in the app while measuring.** With them [fixed](#fixed-while-measuring), `GLM` moved up a lot. The fixes are in v0.234.4.
- **Meeting summaries and topic merges scored higher after I changed the instructions to the AI.** On the same inputs, the average of the seven models went from .47 to .56 and from .53 to .76. The three groups did not change. The new instructions are in v0.234.7.

## How I measured

I measured in two halves: 10 tasks first, then the other 24.

| | |
|---|---|
| Version | First half (2026-12-24 to 25): main, shortly after v0.232.9. Part of it was measured again on a version that retries cut-off replies in more places. Second half (2026-12-25 to 26): main, shortly after v0.234.2 (its AI endpoints are the same as in v0.234.3), with the [fixes below](#fixed-while-measuring). The two tasks marked ³ (2026-12-26 to 27): main, shortly after v0.234.5, with the new instructions that went into v0.234.7. In all of them, I called the server directly, not through the app’s screens |
| Models | Seven open models (through a cloud API). Five of them can read images and took the three image tasks. `Phi-4-mini-instruct` is a low marker, to check that the inputs separate models. In the first half, `Claude Opus 5.6` also ran part of the items as a high marker |
| Inputs | Records of a made-up laboratory (notes, meetings, handwriting-style images and so on) |
| Difficulty | Three levels: easy (the level of the measurement before this), hard, and hardest (the sizes the app really receives) |
| Items | The same number at each level. First half: 36 or 18 per task (288 in all). Second half: 24 per task. Each item ran once |
| Scoring | First half: 4 tasks by program, 6 by an AI judge (`Claude Sonnet`, with a high thinking level). Second half: 18 tasks by program, 6 by the judge (1,062 outputs). The same judge scored the two tasks I measured again. The judge was given answers decided beforehand |
| Failures | Broken formats, replies cut off at the output limit, and timeouts count as 0. The wait was 30 minutes, as in the app. An item that timed out was tried once more |
| Statistics | Per task: 95% intervals from resampling items, and permutation tests on the same items (Holm correction within each task). Intervals for the average rank come from resampling tasks |

I checked the judge in two ways.

- **I showed it examples with gaps and errors planted in them.** In the 84 examples of the second half, it found all 55 missing points and all 38 wrong sentences. In the 210 of the first half, it found every planted error and raised one false alarm.
- **I had an AI from another company (`gpt-6-astra`) score too.** On 72 outputs of the second half, the two agreed on .98 of the points (κ .96) and on .92 of whether there was an error (κ .83). On average, the second judge’s quality score was .01 lower. In the first half, they compared 120 pairs of outputs and agreed on .88 (κ .80).

## Results

In the tables, I shorten the names to DeepSeek, GLM, Kimi, gemma, Qwen, gpt-oss and MedLLM. They stand for `DeepSeek-V4.1-Flash`, `GLM-5.3-Flash`, `Kimi-K2.7-Code`, `gemma-4-31B-it`, `Qwen3.6-35B-A3B`, `gpt-oss-120b` and `Weblab-MedLLM-gpt-oss-120b`, in that order.

### Average rank

I ranked the models from 1 to 7 on each task and took the average. Lower is better. The three image tasks are not included.

| Model | 31 tasks (both halves) | 95% interval | 21 tasks (second half) | 95% interval |
|---|---|---|---|---|
| DeepSeek | 1.85 | 1.5-2.2 | 1.88 | 1.5-2.4 |
| GLM | 2.19 | 1.8-2.6 | 2.14 | 1.7-2.7 |
| Kimi | 2.71 | 2.4-3.0 | 2.67 | 2.3-3.0 |
| gemma | 4.13 | 3.7-4.6 | 4.43 | 3.9-5.0 |
| Qwen | 4.65 | 4.2-5.0 | 4.57 | 4.1-5.0 |
| gpt-oss | 6.11 | 5.9-6.4 | 6.05 | 5.7-6.4 |
| MedLLM | 6.35 | 6.0-6.6 | 6.26 | 5.8-6.7 |

- **The three groups describe the average.** Over the 21 tasks of the second half, they stayed the same when I left out any one task, and when I used only the 15 tasks scored by program.
- **The order inside the upper group is not settled.** It changes with the fixes to the app and with how I count.
- On three tasks alone (checking a plan’s grounds, world grounding, and the glossary for translation), these groups do not hold.

### Average by level of difficulty

Scores run from 0 to 1, and higher is better. The two halves have different inputs, so I show them apart.

**The 21 tasks of the second half**

| Model | Easy | Hard | Hardest |
|---|---|---|---|
| DeepSeek | .95 | .96 | .93 |
| GLM | .97 | .92 | .85 |
| Kimi | .95 | .93 | .88 |
| gemma | .93 | .82 | .72 |
| Qwen | .89 | .83 | .71 |
| gpt-oss | .84 | .66 | .57 |
| MedLLM | .83 | .66 | .53 |

**The 10 tasks of the first half**

| Model | Easy | Hard | Hardest |
|---|---|---|---|
| DeepSeek | .95 | .83 | .78 |
| GLM | .94 | .80 | .78 |
| Kimi | .95 | .81 | .70 |
| gemma | .95 | .74 | .61 |
| Qwen | .91 | .66 | .49 |
| gpt-oss | .83 | .50 | .38 |
| MedLLM | .81 | .47 | .35 |

I adjusted the difficulty so that differences would show. Lint, noting conflicting sources and merging topics already separated the models at the easy level.

### Where the differences are large, and where they are small

These are the gaps between first and last place on tasks of the second half. They can help when you use different models for different features.

| | Task (gap between first and last) |
|---|---|
| Large | Lint (.64), note titles (.54), merging topics (.54), related memos (.51), checking a plan’s grounds (.51), noting conflicting sources (.44) |
| Small | Assigning topic types (.08), writing by voice (.09), transcribing a handwritten page (.11), finding an MCP server by description (.12), filling in a tool’s form (.13), routing speech to steps (.14) |

- **Lint, related memos and checking a plan’s grounds** are where choosing DeepSeek, GLM or Kimi is most likely to make a difference.
- **For cleaning up a meeting**, the upper three are not all high. In the first half, Kimi and gemma scored high, and gemma was above DeepSeek and GLM.
- **Translation** (first half) was .95 or higher for every model except MedLLM, so it showed almost no difference.
- Note titles were scored only as right or wrong, so the scores are coarse. The tests confirmed a difference for 2 of the 21 pairs.
- For surveying a long source, world grounding, finding an MCP server by description, and the glossary for translation, I could not confirm a difference between models with the tests. That does not mean the models are the same.

### Scores by task

Scores are averages from 0 to 1, and a failure counts as 0. The tables follow the headings in Settings.

¹ measured in the first half. ² off by default. ³ measured again after I changed the instructions.

#### Chat

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| Question about a note ¹ (36) | 1.00 | .94 | .89 | .75 | .61 | .64 | .64 |
| Explaining the history or reason in a note ¹ (18) | .84 | .88 | .78 | .69 | .63 | .47 | .45 |
| Research before answering ¹ ² (36) | .81 | .83 | .69 | .69 | .69 | .53 | .50 |
| Editing a note from chat (24) | .99 | .99 | .96 | .89 | .83 | .95 | .62 |
| Writing an answer up as a page (24) | .98 | .99 | .96 | .98 | .93 | .68 | .67 |

#### Voice notes

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| Clean up ¹ (36) | .66 | .64 | .81 | .79 | .49 | .35 | .37 |
| Summary ¹ ³ (18) | .71 | .73 | .69 | .64 | .52 | .33 | .26 |
| Merging summaries (24) | .92 | .73 | .87 | .70 | .58 | .60 | .61 |
| Writing by voice (24) | .95 | .97 | .94 | .91 | .91 | .89 | .88 |
| Routing speech to steps (24) | .99 | 1.00 | .98 | .97 | .91 | .85 | .89 |
| Related memos (24) | .91 | .91 | .87 | .80 | .67 | .40 | .52 |

#### Knowledge

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| Writing a topic page from a source ¹ (18) | .75 | .88 | .88 | .76 | .71 | .64 | .54 |
| Revising a topic (24) | .95 | .89 | .95 | .87 | .67 | .61 | .60 |
| Merging topics ³ (24) | .98 | .90 | .91 | .83 | .72 | .54 | .44 |
| Noting conflicting sources (24) | .98 | .88 | .86 | .83 | .72 | .54 | .66 |
| Surveying a long source (24) | .93 | .92 | .94 | .89 | .74 | .58 | .54 |
| Assigning topic types (24) | .98 | .97 | .96 | .95 | .93 | .90 | .90 |

#### From your documents

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| Translation ¹ (36) | 1.00 | .99 | .99 | .99 | .98 | .95 | .86 |
| Glossary for translation (24) | .82 | .84 | .78 | .92 | .83 | .71 | .72 |
| Procedure extraction ¹ (36) | .94 | .90 | .85 | .76 | .61 | .44 | .48 |
| Plan from an answer ¹ (18) | .87 | .72 | .72 | .75 | .66 | .55 | .61 |
| Checking a plan’s grounds (24) | 1.00 | .98 | .95 | .81 | .81 | .51 | .49 |
| Matching names (24) | .99 | 1.00 | .98 | .78 | .95 | .90 | .87 |

#### Always on the base model

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| Source check ¹ (36) | .97 | .91 | .89 | .84 | .94 | .80 | .74 |
| Lint (24) | .99 | .90 | .95 | .66 | .76 | .37 | .35 |
| Topic routing (24) | .98 | .98 | .95 | .81 | .77 | .68 | .70 |
| Tidying topics (24) | .99 | .99 | .97 | .96 | .93 | .84 | .82 |
| Note titles (24) | .75 | .46 | .58 | .38 | .50 | .25 | .21 |
| World grounding ² (24) | .92 | 1.00 | .96 | .62 | .96 | .92 | .96 |
| Filling in a tool’s form (24) | .99 | .99 | .98 | .94 | .94 | .90 | .87 |
| Finding an MCP server by description (24) | .92 | .88 | .98 | .86 | .97 | .90 | .90 |

#### Tasks that read images

I measured the five models that can read images.

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen |
|---|---|---|---|---|---|
| Transcribing a handwritten page (24) | .97 | .98 | 1.00 | .89 | .99 |
| Handwriting on a printed plan (24) | .82 | .86 | .86 | .64 | .74 |
| Locating each line in the photo (24) | .95 | .96 | .86 | .91 | .82 |

- **I cannot say how GLM, Kimi and DeepSeek rank here.** When I resampled the tasks, the intervals for the ranks overlapped widely.
- **gemma scored lower on reading handwriting on a plan and on transcribing.** On the plan it scored .64, against .82-.86 for the upper three. On transcribing it scored .89, against .97-1.00.
- For locating lines, I could not confirm a difference.

### The two tasks I replaced {#remeasured}

The inputs, the correct answers and the scoring are the same as before. I ran the version with the new instructions to the AI. That version can also read a reply that has one extra closing bracket, which may have helped `gemma` on summaries. Each item ran once.

| Task | | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|---|
| Summary | Earlier instructions | .56 | .55 | .61 | .52 | .45 | .34 | .26 |
| | New instructions | .71 | .73 | .69 | .64 | .52 | .33 | .26 |
| Merging topics | Earlier instructions | .63 | .67 | .57 | .63 | .44 | .42 | .35 |
| | New instructions | .98 | .90 | .91 | .83 | .72 | .54 | .44 |

- **For summaries, gpt-oss and MedLLM hardly changed.** The other five went up.
- **Summaries at the hardest level still score low.** The highest was GLM at .55. gpt-oss scored .03 and MedLLM .05.
- **For merges, all seven went up.** The gap between the models is wider than before.
- Kimi timed out on 2 of the 18 summaries and 1 of the 24 merges. They count as 0. Over the 16 summaries that came back, its score is .78.
- I decided whether the new instructions are better in [a comparison on newly made inputs](/evaluations/summary-and-merge-prompts). I had read outputs for the inputs on this page to find out why the scores were low, before I changed the instructions. The comparison on new inputs is the better guide to how much they help.

### About gemma

- **Overall, it was in the middle.**
- **It had the highest score on the glossary for translation** (.92), though the tests did not confirm the difference.
- **On some tasks it dropped at the hardest level.** Lint was .66 overall and .44 at the hardest level.
- **In world grounding, it supported 6 of the 12 false claims.**

### What is behind the low scores

- On lint, gpt-oss and MedLLM missed problems. They also raised false alarms, 14.8 and 16.9 per run on average. Most were about orphan pages.
- On checking a plan’s grounds, gpt-oss often marked a conflict as "no grounds". It does point something out, but as the wrong kind.

## Speed

The median seconds per item. It changes with how busy the API is. In the first row, gpt-oss and MedLLM cover only the 21 tasks without images.

| Task | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|
| All 24 tasks in the second half | 22 | 45 | 42 | 10 | 26 | 11 | 22 |
| Lint | 109 | 253 | 256 | 21 | 41 | 21 | 34 |
| Merging summaries | 117 | 260 | 125 | 25 | 44 | 30 | 45 |
| Clean up ¹ | 10 | 16 | 259 | 23 | 78 | 30 | 59 |
| Summary ¹ ³ | 93 | 54 | 701 | 40 | 74 | 55 | 267 |
| Procedure extraction ¹ | 148 | 312 | 327 | 77 | 79 | 26 | 44 |

The longest single item in the 24 tasks of the second half took 908 seconds, with Kimi. (My measuring tool ran items that timed out once more. The time of the earlier try is not included.)

Kimi took 701 seconds on summaries because some calls were ended after about 5 minutes and the app tried again. The two tasks I measured again ran on a different day from the other rows, when the API may have been more or less busy. With the earlier instructions, summaries took 278 seconds with Kimi and 65 with MedLLM. I did not separate how much of the increase comes from the new instructions and how much from the API being busy.

## Problems I found and fixed while measuring {#fixed-while-measuring}

When I looked into the low scores, some came from the app, not from the model. These are the three I found in the second half.

| What I found | Fix | Effect |
|---|---|---|
| When a model used up the output limit (32,000 tokens on this API) just thinking, the answer came back empty. Many features did not retry | Retry once, asking for less thinking | 79 of the 81 cut-off items now returned an answer (this does not mean the answer was right). Most were `GLM`, `Qwen` and `DeepSeek` |
| When finding an MCP server by description, making the search words had an output limit of 1,000 tokens | Removed the limit | `Qwen` went from .12 to .97 |
| Filling in a tool’s form stopped after 60 seconds | Raised to 180 seconds | `DeepSeek` went from .94 to .99 |

In 10 lint runs, `GLM` was cut off but the result came back as "0 issues". Nothing on the screen showed that it had failed.

**The scores and ranks above are with these fixes.** They are in v0.234.4. The table below shows the average rank over the 21 tasks of the second half, before and after. I made it before I changed the instructions for summaries and merges, so "After" differs a little from the average ranks above.

| Model | Before | After |
|---|---|---|
| DeepSeek | 2.21 | 1.98 |
| GLM | 2.81 | 2.05 |
| Kimi | 2.33 | 2.76 |
| gemma | 3.86 | 4.33 |
| Qwen | 4.71 | 4.57 |
| gpt-oss | 5.93 | 6.05 |
| MedLLM | 6.14 | 6.26 |

Before the fixes, `GLM` and `gemma` could not be told apart. A rank is a comparison, so a model that gained nothing from the fixes can move down.

**The first half had the same kind of problem.** In procedure extraction, `GLM` failed 24 of 36 items by being cut off. With the retry, none failed. Plans from an answer went from 2 failures in 18 to none. That fix is in v0.233.0.

Some things are not fixed yet.

- Chat with tools does not retry when a reply is cut off.
- Translation returns the part it has when the retry is cut off too.
- The API sometimes ends a single call after about 5 minutes. The app’s own retries may not be enough, and you may have to ask again.

## What I decided

| Where | Decision | Why |
|---|---|---|
| How models are chosen in Settings (a **Base model**, with overrides per feature) | No change | The differences follow the task, not the size. The 31B `gemma` was above the 120B `gpt-oss` |
| The **What we measured** link in Settings | Points to this page (from v0.234.4) | It shows the differences by task |
| The marks in the **Model guide** | No change | This time I set no pass line, so it does not decide whether a model fits. I also did not measure models on a personal computer |
| The note in the guide for voice notes | From "some never return a result" to "errors and gaps grow as a meeting gets longer and more complex" (from v0.234.4) | With the retries, fewer runs fail to return. But at the hardest level, the summary scores were .02-.45 (.03-.55 after I changed the instructions) |

## Limits

- **Conflict of interest.** The API I used for this measurement is provided by my employer.
- **The scores after the fixes include reruns.** For the 81 cut-off items, I kept the first failure as it was and ran only the retry the app would do next. The fix helps only replies that were cut off, so models that think more gain more. For the search words and the tool’s form, I ran every item again with every model.
- Routing speech to steps calls the AI twice per item. In the 5 items I retried, the call that had not been cut off also ran with less thinking.
- **The two halves differ a little in version and date.** So do the two tasks I measured again.
- A second judge did not check the outputs of the two tasks I measured again.
- **Each item ran once.** I did not measure how much a result changes when the same item runs again. Small differences on one task mean little.
- **I adjusted the difficulty so that differences would show.** In everyday use, they may be smaller.
- **The inputs and the main judge both come from Claude.** The second judge covers only 9-10 outputs per model, so a small bias would not show. For noting conflicting sources, κ on whether there was an error was .44.
- **The scores of the six judged tasks in the first half were not checked by a second judge.** The second judge only compared pairs of outputs.
- **No person scored anything.** AI also checked the correct answers and the scoring.
- I tested the judge with errors that are easy to see, so the test may be lenient.
- **The high marker was close to full marks.** `Claude Opus 5.6` scored .99-1.00 in the first half, so these inputs are too easy to measure a model of that level.
- I did not test the differences between levels.
- For research before answering and plans from an answer, the differences between models were small compared with the spread between items.
- At the easy level, the glossary for translation counts everyday words picked from the text as errors, and the upper three scored low there. World grounding also depends on what the search returns that day.
- The 18 timeouts of `Kimi` in the first half came from my measuring tool, which stopped at 10 minutes. I replaced them with reruns that waited 30 minutes, one at a time.
- I did not replace the 5 clean-up items cut off in the first half. For `GLM`, 4 of them return when run again, and its score would go from .64 to .71.
- When a clean-up is cut off, the app splits it in half and tries again. I did not reproduce that here.
- In the three chat tasks with tools in the first half, I cannot tell whether a reply was cut off.
- I fixed a mistake in how three tasks of the first half were totaled, partway through. The judge’s scores had not been going into the main score.
- **I did not measure real handwriting or recordings.** The handwriting is images made with handwriting-style fonts, and the voice tasks start from transcripts.
- For locating lines, I scored the boxes after the app fits them to the photo. Evenly spaced boxes made without looking at the photo also score high after that step.
