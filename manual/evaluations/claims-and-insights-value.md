# Do claims and insights made in advance help later? <Badge type="info" text="Measured 2026-12-17 · v0.221" />

Current summary: [Building knowledge](/evaluations/knowledge). This page is the record of one measurement.

**Question.** Claims are the most numerous pages in a knowledge base. If claims, and the insights built from them, are made in advance, do they help an AI answer questions later? Do they help it notice something odd that nobody asked about?

**Short answer.** I found no result where they did better than searching and reading the original text. So claims and insights are now something you turn on if you want them.

- On questions about one fact in a paper, no difference showed between claims and searching the original text (92% and 90%).
- Insights, the way they are made now, scored lower than claims of the same length (50% and 78%).
- Of the odd points I had hidden in records, 75% were noticed from the raw records and 31% from claims alone. In this measurement, adding insights left it at 31%.

## How I measured it

Claude Sonnet answered every question. It also made the claims and insights, with the product's instructions. The questions and their answers came from Claude Sonnet in measurement 1 and from a program in measurement 2. Measurement 3 was graded by Claude Sonnet, and another Claude went over every grade. The comparisons and the decision lines were written down before any answers were produced. Measurements 1 and 2 were run the day before, on 2026-12-16.

| | Material | Questions | Compared |
|---|---|---|---|
| Measurement 1 | Full text of 24 published papers in four fields | 87 four-choice questions about one thing a paper says | Abstracts, passages of the text, claims, claims plus passages, each 2,000 characters |
| Measurement 2 | 576 made-up paper abstracts. One third went against the overall tendency | 96 two-choice questions on which way most samples changed | Abstracts, claims, insights, each 2,000 characters |
| Measurement 3 | Made-up experiment records. 16 odd points were hidden across 8 experiments | Answer the purpose of the experiment, then list anything worth looking into further. Two runs each | The full raw records, claims, claims plus insights |

Measurement 3 had two kinds of odd points, eight of each: an anomaly visible in one record, and a relation visible only when several records are put side by side. Neither the model that made the claims nor the one that answered was told they were there.

## Results

**Measurement 1: asking what a paper says.**

| Given | Correct |
|---|---|
| Nothing | 55% |
| Abstracts | 71% |
| Passages of the text | 90% |
| Claims | 92% |
| Claims and passages | 94% |

The difference between claims and passages could not be told from chance. The difference from abstracts was clear, but about half the questions were chosen to be about things the abstract does not say.

**Measurement 2: finding the tendency in scattered records.**

| Given | Correct |
|---|---|
| Nothing | 58% |
| Abstracts | 72% |
| Claims | 78% |
| Insights | 50% |

Insights were clearly lower than claims. I think a large part of the cause is that the names saying what a rule was about had been dropped when the insights were made. None of these insights stated which way the tendency went. With instructions changed to keep the names, more insights stated it, but the score was 64%.

**Measurement 3: noticing odd points nobody asked about.**

| Given | Anomaly in one record | Relation across records | Total |
|---|---|---|---|
| Raw records | 14 of 16 | 10 of 16 | 75% |
| Claims | 10 | 0 | 31% |
| Claims and insights | 10 | 0 | 31% |

A claim writes out the point of a record. Values and conditions with little to do with the purpose tend to be dropped there, and a dropped value cannot be seen by reading the claims alone.

**Also looked at.** In my own library there were 3,008 claims, 67% of all knowledge pages. Of these, 205 were made from 27 PDFs, and I checked 91 against the original text. An estimated 19% of the 205 (range 13 to 26%) had a problem that would give a wrong number or condition if used as they were. Nearly all were made with `gpt-oss-120b`. This is not a rate for all 3,008. Of 48 claims Claude Sonnet made from published papers, it was 1. The sources differ, so this is not a difference between models alone.

## What I decided

- **Claims and insights are off by default.** They are turned off once for people who already used them, too. Existing pages are hidden, not deleted, and come back when you turn them on in [Settings](/settings).
- **Topics are made as before.** Topics are built directly from the source, not from claims.
- **Chat still searches the hidden claims and insights.** I have not yet measured how answers change without them.

## Limits

- I looked only at the AI's answers. How quickly a person can look back, or how well they remember, was not measured.
- Questions, answers, claims and grading came from nearly the same model. In measurements 1 and 2, each question was answered only once.
- For correctness of answers, the effect of adding insights to claims was not measured: when records are picked by closeness, insights were almost never picked. This does not show that insights have no value.
- The material in measurements 2 and 3 was made up. The hidden odd points may stand out more than in real records, and the raw records in measurement 3 were few enough to read all at once.
- In measurement 3, the insight was nearly the same single one in all 8 experiments. It is a weak test of insights.
- Measurement 1 only has questions that reading one place can answer. I also tried questions that look across many papers, where claims came out lower than passages of the text (75% and 81%). That run did not meet the condition I had set in advance, so I did not use it to decide.
- These are results for 24 papers or a few hundred records. A library built up over years may differ.
