# Is a short voice-note summary the model's fault, or the request's? <Badge type="info" text="Measured 2026-11-30 · v0.174" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**Question.** The summary of a 56-minute voice note came out with only 11 items. Is the model not capable enough, or is it the way the model is asked?

**Short answer.** It is the request. Asked only for decisions, to-dos and open questions, even the stronger model returned 13 items, and neither model brought out what was explained or answered in the talk. Adding an overview and a per-topic summary fixed that, but asking for the number of topics in a sentence let the smaller model split the recording into 21 topics. **Decision:** the summary now has an overview and "what was said" (a summary per topic). The number of topics is not asked for in a sentence. It is passed as an upper limit worked out from the length of the recording: one topic per 6 minutes, between 2 and 12. The request also says not to reword names, numbers and units, not to write about the recording itself, and not to return to a topic already covered. A difference between the models remains, as described below. See [Voice notes](/voice-notes#summary) for how it works.

## How I measured it

| | |
|---|---|
| Input | One real voice note: 56 minutes, 1,033 utterances, 16,504 characters, with no clean copy. The input is not published |
| Route | A copy of the app's server on isolated data, sending the transcript once to the summarize call (temperature 0) |
| Models | `gpt-oss-120b` and `claude-opus-5-5` |
| Requests | Three ways of asking, each model once (6 runs in all) |

The three ways of asking:

- **old:** the version before this change. Only decisions, to-dos and open questions are extracted.
- **new:** adds an overview and a summary per topic. The number of topics is asked for in a sentence: "one per 5 to 10 minutes".
- **new2:** new, plus an upper limit on the number of topics (one per 6 minutes, 2 to 12; 10 for this recording) and three rules: do not return to a topic already covered, do not reword numbers or names, do not write about the recording itself. This is the form that went into the app.

## Results

| Request | Model | Topics | Points | Decisions | To-dos | Open questions | Output tokens | Seconds |
|---|---|---|---|---|---|---|---|---|
| old | gpt-oss-120b | — | — | 1 | 5 | 7 | 2,329 | 13 |
| old | claude-opus-5-5 | — | — | 0 | 4 | 9 | 1,647 | 15 |
| new | gpt-oss-120b | 21 | 43 | 3 | 4 | 5 | 4,954 | 29 |
| new | claude-opus-5-5 | 9 | 31 | 0 | 2 | 5 | 4,148 | 37 |
| new2 | gpt-oss-120b | 10 | 25 | 3 | 2 | 4 | 3,763 | 19 |
| new2 | claude-opus-5-5 | 10 | 35 | 0 | 3 | 5 | 4,730 | 40 |

## What I learned

- **The shortness came from the request.** With old, even the stronger model gave 13 items, and what was explained or answered in the talk did not appear with either model.
- **A sentence asking for a number of topics was not enough for the smaller model.** With new, `gpt-oss-120b` split the recording into 21 topics. It wrote the same topic twice, made up a length for the recording, and read a number as a different unit. With new2 it kept to 10 topics, and none of these three showed up. Each was measured once, so I cannot say they no longer happen.
- **Differences between the models remain.** Even with new2, `gpt-oss-120b` left out two topics from the later part of the recording and its points are shorter. `claude-opus-5-5` covered the whole recording, and its points include reasons and numbers. For decisions it went the other way: `gpt-oss-120b` tended to write an explanation as "agreed", while `claude-opus-5-5` gave none.

## Fixed afterwards

- On another recording (88 minutes, summarized from the clean copy), `gemma-4-31B` gave only the overview and the three lists; **What was discussed** was empty. The model had written eight topics, but it returned each point as a sentence with its sources inside the text ("sentence [u10, u11]"), and the reader threw all of them away.
- The reader now accepts that form. On the same recording, 0 topics became 7 to 8 topics with 21 to 23 points (two runs). A point with no sources, in the text or in `sources`, is still dropped.
- On the first recording, `gemma-4-31B` gave 8 topics and 21 points in all three runs, close to `gpt-oss-120b` (10 topics, 25 to 27 points).

## Limits

- One voice note, each condition once. How often the output breaks as JSON, what happens when a long meeting is split into parts, and a recording made from a clean copy were not measured.
- Correctness was checked by reading only. There was no scoring.
