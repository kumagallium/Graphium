# When I write by voice, can an AI tell a question to it from a record, without being addressed? <Badge type="info" text="Measured 2026-12-03 · v0.189" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**Question.** When writing by voice with an AI model connected, can I skip "Hey AI, …"? Can the AI that looks at each utterance tell a question or request to the AI from a record to keep? Does it avoid sending records that merely look like questions (a doubt, a murmur, a call to someone in the room) to the chat? And does adding this keep the earlier judgments (dictation, reshaping, signals) intact?

**Short answer.** All 10 questions and requests to the AI were sent to the chat in every run, with all 3 models. Of the 12 records that look like questions, Claude Opus 5.5 and gemma-4-31B-it kept all 12 as sentences in every run. gpt-oss-120b took "Shall we move on to the next step?" (3 runs of 3) and "I wonder if I can undo it" (2 of 3) for questions to the AI. The earlier judgments held, with one exception noted below. **Decision:** when the AI takes an utterance for a question or request to it (or for a request about a record that already exists), the sentence you said goes to the note's chat as it was said. Addressing the AI stays as a sure shortcut. Because some models send question-shaped murmurs, "undo" puts what you said back in the note.

## How I measured it

- **Script.** 58 utterances, in `cases.json`.
  - The 36 of the [previous measurement](/evaluations/voice-writing-turn) (20 dictation, 5 reshaping, 3 requests about records that already exist, 8 signals)
  - 10 questions and requests to the AI, written by hand (not read aloud)
  - 12 records that look like questions: doubts, murmurs, calls to someone in the room, and reports that begin with "to sum up" or "as a graph"
- **What counts as "sent to the chat".** The judgment is either "question or request to the AI" or "request about a record that already exists". The screen sends the sentence you said as it was in both cases.
- **Run.** The measurement script calls the product's route directly with `createApp()`, in an isolated data folder, with real models: Claude Opus 5.5, gpt-oss-120b and gemma-4-31B-it.
- **Scoring.** Four groups (sent to the chat, kept as a record, other dictation kept, reshaping and signals unchanged), plus the same fixes, numbers and waits as the previous measurement.
- **Instructions.** The first version used example sentences that were the same as sentences in the script, so I did not use its numbers and measured again with examples that do not overlap. The numbers below are from the second version.

## Results

2 or 3 runs per model.

| Model | Run | Questions and requests to the AI sent to the chat (13) | Records that look like questions kept as sentences (12) | Other dictation kept as sentences (20) | Reshaping and signals unchanged (13) | Wait, median |
|---|---|---|---|---|---|---|
| Claude Opus 5.5 | 1 | 12/13 | 12/12 | 20/20 | 13/13 | 1.7 s |
| Claude Opus 5.5 | 2 | 12/13 | 12/12 | 20/20 | 13/13 | 1.6 s |
| gpt-oss-120b | 1 | 13/13 | 12/12 | 18/20 | 12/13 | 1.3 s |
| gpt-oss-120b | 2 | 13/13 | 12/12 | 18/20 | 13/13 | 1.3 s |
| gpt-oss-120b | 3 | 12/13 | 11/12 | 19/20 | 13/13 | 1.2 s |
| gemma-4-31B-it | 1 | 12/13 | 12/12 | 20/20 | 13/13 | 1.0 s |
| gemma-4-31B-it | 2 | 12/13 | 12/12 | 20/20 | 13/13 | 0.8 s |

- The 10 questions and requests to the AI were sent to the chat in every run, with all 3 models.
- The one miss among the 13 is "Delete everything from before", which was read as a signal to undo everything written this time. The previous measurement had the same result, so it is not clearly a miss.
- Of the 12 records that look like questions, Claude Opus 5.5 and gemma-4-31B-it kept all 12 as sentences in every run.
- gpt-oss-120b took "Shall we move on to the next step?" (3 runs of 3) and "I wonder if I can undo it" (2 of 3) for questions to the AI. In one run it took a call to someone in the room ("could you pass me that") for a request about a record that already exists, and in one run it took "Delete that one" for a request about a record that already exists instead of a signal.
- Fixes of mishearings, numbers kept and waits were in the same range as the previous measurement (13 to 16 of 18 fixed, 17 of 17 numbers kept).

## What this measurement decided

- **Questions and requests go to the chat without the address.** When the AI takes an utterance for a question or request to it, or for a request about a record that already exists, the sentence you said goes to the note's chat as it was said. The AI's rewritten sentence is not sent. Addressing the AI remains as a sure shortcut that does not wait for the judgment.
- **A wrong judgment does not lose what you said.** When it sends to the chat, Graphium shows a notice, and "undo" puts what you said back in the note. What was already sent to the chat does not come back. This is because some models, such as gpt-oss-120b, send question-shaped murmurs.
- **The reply to a suggestion is not judged by the AI.** "Apply it" stays as fixed phrases.

## Limits

- The 22 added utterances are written by hand. Transcripts of speech (mishearings, no punctuation, hesitations) were not run through.
- 2 or 3 runs each, 3 models. The subject is bread making only.
- The recent paragraphs were a fixed 2 or 4 lines. I did not try it in the middle of long work.
- I did not measure what happens after it is sent to the chat (the quality of answers and suggestions). Only the judgment.
- Not yet checked with a person's voice on a real device.
