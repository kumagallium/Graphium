# Can a model on your own server turn a long source into topics faster? <Badge type="info" text="Measured 2026-12-27 · v0.232 development build" />

**What I wanted to know.** To turn a long source into topics, Graphium splits it into windows and, for each window, rewrites the pages of the topics it touches. A model running on your own computer or a lab server writes slowly, so this rewriting takes a long time. I built another way, which extracts the facts of each window once and arranges them afterwards, and compared the two.

**Short answer.** With the two models I tried, extracting recovered more of the source and had no failed writes. The large gain in speed came from having the model answer without thinking first (its reasoning turned off). With thinking on, it took about as long as before.

Based on this, extracting is now the default for models on your own server. Cloud models keep the earlier way.

## The two ways

| | Rewriting (earlier) | Extracting |
|---|---|---|
| What the AI writes for each window | The whole page of every topic it touches | Sentences stating facts, and the numbers of the source sentences behind them |
| The cited passage | Copied from the source by the AI | Taken from the source by Graphium, using the numbers |
| Arranging the sentences | The AI rewrites the page | The AI returns only numbers and headings, and Graphium arranges the lines |

## How I measured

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

## Results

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

## What I learned

- **Cited passages no longer get garbled, but the wrong one can be pointed at.** When the AI answers with numbers only, the passage stays exactly as it is in the source. It can still give the number of a different sentence. For the English source, 4 of 40 sentences had a citation that did not support them, against 0 with rewriting.
- **Most of the difference in speed was thinking.** With thinking on, the 12B model spent several times as much on thinking as on the answer.
- **Too much thinking cuts the answer short.** The 12B model sometimes used up everything it was allowed to write on thinking alone. At first Graphium accepted the cut-off answer as it was. For the first window in Japanese, only 25% was recovered, and nothing was reported as failed. Now, when the first answer is cut off, it is not accepted, and the model is asked again without thinking. Measured again with thinking on after this fix, every window reached at least 67%. The totals were 82% in Japanese, about the same as before the fix, and 92% in English, down from 98%.

- **Even without thinking, a model can repeat the same numbers without stopping.** In the third Japanese run, two of the calls that arrange sentences kept writing until the limit. Each took about 4 minutes, and the whole run took 819 seconds. A reply with only numbers and headings is short, so it is now cut at 4,096 tokens.

## What I decided

- Models on your own server extract when they read a source for the first time.
- Only `gemma-4-31B` and `gemma-4-12B`, which I measured, answer without thinking from the start. Other models are asked again without thinking only when their answer is cut off. The check looks for these letters in the model name, so a name spelled another way, such as `gemma4:12b`, does not match.
- There is no setting for thinking. Which is better differs by model, and you cannot tell without measuring.

## Limits

- Two sources, and one run for most conditions. Even with the 12B model not thinking, the Japanese result ranged from 90% to 97% between runs.
- Citations can point at the wrong sentence. Check important numbers and causes with [source check](/ai-grounding#source-check-does-the-source-actually-say-it).
- The gain is smaller when you already have many topics. When the 31B model added a source to existing topics on the same subject, 25 to 30 of the 80 added lines repeated what was already there. I have not measured this with the 12B model.
- I tried only two gemma models. I do not know whether other families behave the same way.
- Readability is still weak. The grader gave the 12B pages written without thinking 2.5 out of 5. The central page grows long and similar sentences pile up.
- Outside the 40 graded sentences, the 12B pages written without thinking held one serious error in each language. In the English source's pages, a sentence said the opposite of the source.
- I have not yet run a source of about 100 pages from start to end this way.
