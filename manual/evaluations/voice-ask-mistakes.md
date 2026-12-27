# When I write by voice, can fewer of my records end up in the chat? <Badge type="info" text="Measured 2026-12-21" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**Question.** When writing by voice with an AI model connected, a sentence meant as a record is sometimes taken for a question to the AI and sent to the chat. Can changing the instructions for that judgment reduce this? Does it start missing real questions?

**Short answer.** It reduces it, but does not remove it. With gpt-oss-120b, on 16 records written after the instructions were final and run 3 times each, records kept in the note went from 44 to 47 of 48. In exchange, questions sent to the chat went from 30 to 27 of 30. **Decision:** use the changed instructions. Because mistakes remain, leave a mark where the sentence was, so it can be put back on the spot.

## How I measured it

- **Script.** Records and questions or requests to the AI, written by hand in Japanese. The subject is materials experiments.
  - Set A: 24 records, 12 questions. Used to see the first mistakes
  - Set B: 20 records, 10 questions. Written after the first change
  - Set C: 16 records, 10 questions. Written after the instructions were final; I did not change them afterwards
- **Records.** Steps addressed to whoever does the work ("write down the value, then please change to the next sample"), questions to oneself ("was this the right order, I wonder"), reports and plans.
- **What counts as "sent to the chat".** The same as in the [previous measurement](/evaluations/voice-ask-routing).
- **Run.** The script calls the product's route directly. gpt-oss-120b ran 3 times per set. Claude Opus 5.5 and gemma-4-31B-it ran once on sets B and C, with the changed instructions only.

## What changed

- A step addressed to whoever does the work is a record, even when it is phrased as a polite request
- A question to oneself, to recall or doubt something, is a record
- A question that seeks an explanation, options, a judgment or a next step is still a question to the AI

## Results

gpt-oss-120b, total of 3 runs per set.

| Set | Records kept in the note (before → after) | Questions sent to the chat (before → after) |
|---|---|---|
| A | 66/72 → 70/72 | 29/36 → 29/36 |
| B | 53/60 → 60/60 | 29/30 → 27/30 |
| C (written after the instructions were final) | 44/48 → 47/48 | 30/30 → 27/30 |

- Before the change, the most common mistake was a step phrased as a polite request, such as "please open the window and air the room".
- After the change, "please take a photo and paste it here" was still sent to the chat in 2 runs of 3.
- Questions that were not sent stayed in the note as sentences, or were taken for a request to reshape paragraphs in the note.
- With the changed instructions, Claude Opus 5.5 and gemma-4-31B-it kept all 36 records and sent all 20 questions.
- I ran the 58 utterances of the previous measurement again, twice, with gpt-oss-120b. Reshaping and signals were unchanged in 26 of 26. "I wonder if I can undo it" and "Shall we move on to the next step?" were sent to the chat both times.

## What this measurement decided

- **Use the changed instructions.** A record disappearing from the note is worse than a question staying as a sentence. When a question stays, addressing the AI ("Hey AI, …") sends it for sure.
- **Leave a mark where the sentence was.** Instructions alone do not remove the mistakes, so a line stays in that place and the sentence can be put back from it.
- **Do not judge speech longer than 30 seconds.** What was said while an iPad's screen was off is always written to the note.

## Limits

- The sentences are written by hand. Transcripts of speech (mishearings, hesitations) were not run through.
- I saw the mistakes in sets A and B while changing the instructions. Only set C shows sentences the instructions had not met, and it is small: 16 records and 10 questions.
- I did not run the earlier instructions on these sets with Claude Opus 5.5 or gemma-4-31B-it, so I cannot say their results come from the change.
- Japanese only (2 questions are in English).
