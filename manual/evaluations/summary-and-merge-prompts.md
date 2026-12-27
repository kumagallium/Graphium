# Do meeting summaries and topic merges improve when I ask for them differently? <Badge type="info" text="Measured 2026-12-26 · v0.234.5" />

Current summary: [Building knowledge](/evaluations/knowledge) and [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**What I checked.** In [the previous measurement](/evaluations/hosted-models-differences), meeting summaries and topic merges scored low with every model ([the scores before the change](/evaluations/hosted-models-differences#remeasured)). When every model scores low, the cause may be how the app asks rather than the model. So I changed the instructions to the AI and compared before and after on newly made inputs.

**In short.**

- **Both improved.** The share of key points found in a meeting went from .49 to .61, and the score for merging topics from .59 to .80 (average of 6 models).
- **The share of wrong sentences stayed the same for meetings and fell for merges.** It stayed at 16% for meetings and went from 9% to 2% for merges.
- **Long, tangled inputs are still hard.** At the hardest level, meeting summaries find only about 4 in 10 key points even after the change.
- **Both changes are in v0.234.7.**

## What I changed

Reading the low-scoring outputs, I saw many models make the same mistakes.

| Task | Common mistake | Change to the instructions |
|---|---|---|
| Meeting summary | Keeping the earlier value when it was changed later. Not turning an indirect phrase such as "the lower of the two" into the actual value. Leaving out who does it, by when, or a reported result | The AI first writes short working notes, only for matters that changed or were said indirectly (they are not shown on screen). It then writes only the final value, person and date. When a long meeting is summarized in parts, a later correction replaces the earlier item. I also asked it to include every reported result, to name the sample or document each item is about, not to list past work or ideas that were only considered as decisions or to-dos, and to give only a name or speaker as the owner |
| Merging topics | Keeping the same content as separate sentences, or as a conflict, when only the wording or unit differs, such as "1.5 hours" and "90 minutes" | Convert to one unit before comparing. If they are the same, write one sentence and keep both citations. Values for different conditions or samples stay as separate points |

## How I measured

| | |
|---|---|
| Version | main shortly after v0.234.5, before and after the change to the instructions. I called the server directly, without the app's screens |
| Models | 6 open models (through a cloud API) |
| Inputs | Meeting transcripts and topic pages from a fictional lab, in Japanese. I made 48 new items, separate from the ones I looked at while changing the instructions (2 tasks × 3 levels of difficulty × 8 items) |
| Runs | 48 items × 6 models × before and after, 576 in all. Each item ran once. Before and after ran at the same time |
| Scoring | A judge (`Claude Sonnet`, high effort) scored against correct answers decided beforehand. It was not told which version or which model wrote the output. The share of original facts kept was counted by a program |
| Meeting score | The share of the correct key points that were found. When a long meeting was split, corrections that cross a split were left out |
| Merge score | The share of key points found, times the share of supported sentences, times the share of original facts kept |
| Failures | A timeout was retried once. Those that still did not return, and replies cut off at the output limit, count as 0. The share of wrong sentences uses only the outputs that came back |
| Intervals | 95% intervals from resampling the items |

I set the conditions for adopting a change before seeing the results: the interval of the difference is above 0, the share of wrong sentences does not rise by more than .02, no model falls by more than .05, and for merges, the share of original facts kept does not fall by more than .02.

## Results

Both tasks met every condition.

| | Meeting summary, before → after | Merge, before → after |
|---|---|---|
| **Overall** | .49 → .61 (+.13, interval .08 to .17) | .59 → .80 (+.22, interval .18 to .26) |
| Easy level | .87 → .91 | .73 → .96 |
| Hard level | .31 → .50 | .67 → .86 |
| Hardest level | .27 → .43 | .36 → .58 |
| Share of wrong sentences | .16 → .16 | .09 → .02 |
| Share of original facts kept | — | .96 → .97 |

Scores by model:

| Model | Meeting summary, before → after | Merge, before → after |
|---|---|---|
| `DeepSeek-V4.1-Flash` | .50 → .71 | .66 → .99 |
| `GLM-5.3-Flash` | .59 → .80 | .76 → .88 |
| `Kimi-K2.7-Code` | .56 → .72 | .45 → .80 |
| `gemma-4-31B-it` | .52 → .62 | .68 → .77 |
| `Qwen3.6-35B-A3B` | .43 → .50 | .48 → .78 |
| `gpt-oss-120b` | .32 → .32 | .48 → .59 |

- **`gpt-oss-120b` did not change on meeting summaries.**
- `gemma-4-31B-it` went up on merges, but its interval includes 0, so I cannot say for sure that it improved.
- **`Kimi` timed out less often.** Timeouts went from 5 to 2 of 24 meetings, and from 8 to 4 of 24 merges. How busy the service is also affects timeouts. Before the change, all 8 merges at the hardest level timed out. Counting only pairs where both came back, that level went from .44 to .61. After the change, one `gpt-oss` reply was cut off at the output limit.
- In meetings, reported measurement results improved most (.39 → .69). Decisions, to-dos and open questions each went up by .07 to .11.
- Corrections that cross a split in a long meeting are not in the scores above. Looked at separately, the share written with the final value went from .59 to .74 (8 meetings). About 1 in 4 still keeps the earlier value or is missing.
- Leaving out timeouts and cut-off replies, the difference was still +.12 for meetings and +.20 for merges.
- The time taken went up or down depending on the model. For meetings, `DeepSeek` went from 61 to 40 seconds and `Qwen` from 92 to 107 seconds (medians).

## What I decided

- Graphium switches to the changed instructions for meeting summaries and topic merges.
- **I also fixed a bug found while measuring.** `gemma` sometimes put one extra closing bracket in its reply, and the whole summary could not be read. Graphium now reads such replies. Only the changed version had this fix, so the difference for meetings includes its effect.

## Limits

- **Conflict of interest.** The API I used for this measurement is provided by my employer.
- **The inputs and the judge both come from Claude, and no person scored anything.** I tested the judge in [the previous measurement](/evaluations/hosted-models-differences) with examples that had gaps and errors put in on purpose. Those errors were easy to see, so the test may be lenient. I did not test it again on these outputs.
- **Scored by a program, errors in meetings went up slightly.** The number of items that contradict the correct answers, capped and scaled to 0-1, went from .62 to .66. The share of wrong sentences seen by the judge did not go up. I cannot say that contradictions decreased. For corrections that cross a split, the program's score also stayed at .21, which does not agree with the judge's .59 → .74.
- **The new inputs were made the same way as the ones I used while changing the instructions.** The content is different, but the patterns of wording are shared. On everyday meetings and topics, the improvement may be smaller.
- **Each item ran once.** I did not measure how much a result changes when the same item runs again. Small differences for one model mean little.
- I set the difficulty so that differences between models would show. Scores on everyday meetings may be higher.
- The meetings are text written in the form of a transcript, not real recordings. I measured with Japanese inputs only.
