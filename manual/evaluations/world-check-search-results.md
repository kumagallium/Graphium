# Do search results help world grounding? <Badge type="info" text="Measured 2026-12-17 · v0.221.7" />

Current summary: [Building knowledge](/evaluations/knowledge). This page is the record of one measurement.

**Question.** [World grounding](/ai-grounding) looks up Wikipedia and OpenAlex (a search over papers) and passes the results to the AI, which then judges the claim. In [an earlier measurement](/evaluations/workstation-gemma), the 4-bit `gemma-4-31B-it` on a lab workstation kept its quality on most tasks, but world grounding fell to .40. Through an API it was .72. I had not separated whether the 4-bit weights or the search results caused it.

**Short answer.** It was mainly the search results. Given the search results, gemma through an API also got only 19 of 40 right. Without them it got 38 to 39. After reading off-topic results, the AI says it cannot judge even things it knows. So Graphium now asks again without the search results, only when those results could not settle the claim.

## How I measured it

| | |
|---|---|
| Claims | 40 general-knowledge claims in Japanese (cooking, food science, basic chemistry and so on): 20 true ones, and 20 false ones made by changing a single point. The same set as the earlier measurement |
| Claims nobody knows | 12 made-up claims (an invented wheat variety, numbers with no basis). These show whether the AI calls something known when it is not |
| Search results | Fetched once and saved. Every condition got the same ones. The search found nothing for 2 of the 40 claims with both sources, and for 15 with Wikipedia only. Those were judged from the model's own knowledge |
| Model | `gemma-4-31B-it` through an API. The 40 claims ran twice per condition, the 12 once |
| Version | The comparison of search results used the v0.129 code, the same as the earlier measurement. Asking again was measured on a development build after v0.221.7, with the fix. The judging prompts are the same in both |
| Correct | "Established" or "supported" for a true claim, "counter-evidence" for a false one. "Weak" and "cannot judge" do not count |

## Results

**Changing the search results (before the fix, of 40)**

| Search results passed in | Correct | Cannot judge | Called a false claim true |
|---|---|---|---|
| Wikipedia and OpenAlex (the normal behavior) | 19, 19 | 19, 19 | 0, 0 |
| Wikipedia only | 28, 29 | 8, 7 | 1, 1 |
| None (the model's own knowledge) | 38, 39 | 1, 0 | 1, 1 |

**Asking again (with Wikipedia and OpenAlex passed in)**

| | Before | After |
|---|---|---|
| Correct, of 40 | 19, 19 | 37, 37 |
| Called a false claim true | 0, 0 | 1, 1 |
| Made-up claims called established or supported, of 12 | 0 | 0 |
| Made-up claims left as "cannot judge", of 12 | 9 | 9 |

## What I found

- **With search results passed in, gemma through an API dropped about as far as the 4-bit version.** On 37 of 40 claims it gave the same verdict as the workstation had.
- **Off-topic papers were the problem.** OpenAlex gets the Japanese claim sentence as it is. A search about sugar caramelizing returned a paper on loanwords.
- **In the earlier API measurement, the OpenAlex search had probably failed.** The "Wikipedia only" scores are close to the earlier ones. I kept no record of failed searches, so this is a guess.
- **I decided not to use a "weak" verdict from the second call.** In the first version, 7 of the 12 made-up claims moved from "cannot judge" to "weak". The reason given was that no literature was found, which means the same thing. It would erase the hint that a claim may not be known yet, so those stay as no match.

## Decision

- Graphium asks again without the search results only when those results could not settle the claim. If that gives a verdict, the chip says "judged from the AI's own knowledge".
- I withdraw the earlier advice that another model fits better if you lean on world grounding.

## Limits

- Only general knowledge, in Japanese. On specialist claims or recent findings, a verdict from the AI's own knowledge may be wrong more often. I have not measured that.
- After the fix, I measured only gemma.
- The made-up claims are 12, run once. Asking again actually came into play on 7 of them. I cannot say the AI never calls an unknown claim known.
- I did not finish measuring the 4-bit version on the same search results. I cannot say the 4-bit weights have no effect.
- I did not change how the search query is built. Off-topic papers still come back.
