# Does the answer reach the AI when a long file is attached to a chat? <Badge type="info" text="Measured 2026-12-23 · development build of v0.231" />

Current summary: [Chat answers and search](/evaluations/answers-and-search). This page is the record of one measurement.

**Question.** Each material attached to a chat is passed to the AI up to about 20,000 characters. Until now that meant the first 20,000, so with a long document such as a thesis, anything written later never reached the AI. I changed it to pick the same 20,000 characters from the passages that look related to the question, and counted how often the passage with the answer was included.

**Short answer.** For 60 questions asked in the language of the document, the answer passage reached the AI for 56 instead of 18. For 40 questions asked in Japanese about English documents, it went from 12 to 17, which is not much better.

## How I measured it

| | |
|---|---|
| Documents | Public encyclopedia articles: two in English (about 60,000 and 64,000 characters), and six Japanese articles joined into one (about 66,000 characters) |
| Questions | Each document was split into five equal parts, with four questions per part, so 20 per document. An AI that was not told how passages are picked wrote them without copying the document's wording. The 40 English questions also have a Japanese version |
| Compared | **From the start**: the first 20,000 characters (as before). **Picked**: the opening (about 15%), then the passages where words from the question appear most, then a few spread evenly over the document |
| Counting | Whether the sentence that holds the answer is fully inside the 20,000 characters. No AI was called |

## Results

| Questions | From the start | Picked |
|---|---|---|
| English document, asked in English | 12 / 40 | **36 / 40** |
| Japanese document, asked in Japanese | 6 / 20 | **20 / 20** |
| English document, asked in Japanese | 12 / 40 | **17 / 40** |

- For the 36 same-language questions whose answer is in the last three fifths of the document, the first 20,000 characters held 0 and the picked passages held 34
- Picking only looks for the words of the question, so it adds no AI calls

## What I decided

A material that does not fit in 20,000 characters is passed as passages picked for the question. A material that fits is passed whole, as before.

- The opening is always included. It holds the title, abstract and contents, which help with any question
- Skipped parts are marked, and the AI is told the full length and that this is an excerpt, so that it does not claim something "is not in the document" when it was only left out

## Limits

- **This only checks whether the answer passage arrives.** I did not measure whether the AI's answers got better
- **Asking in Japanese about an English document often still misses**, because few words overlap. Putting the English technical term in the question gives it something to match
- **Some questions got worse.** Of the questions the first 20,000 characters had covered, picking missed 2 in the same language and 4 asked in Japanese about English documents. The numbers above already include these
- For a question about the whole document, such as "summarize this", 20,000 characters still cover only part of it. I did not measure how well this way of picking suits summaries
- The documents were encyclopedia articles. Papers and much longer documents were not measured
