# Can handwriting on a printed plan be put back, from a photo, where it was written and into table cells? <Badge type="info" text="Measured 2026-12-04 · v0.191" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**Question.** I write by hand on a printed plan and give a photo of the paper to an AI. Can it take out the handwriting without misreading it? Without adding numbers or QR marks to the printout, can it tell which step a note belongs to? Can it put a note just below the line nearest to where it was written, instead of at the end of the step? Can it put a value written in an empty table cell into the same cell, without mixing up the row and the column?

**Short answer.** With 13 notes in one person's handwriting, all 3 models found every one and misread no number. The target line was hit for 13 of 13 with Claude Opus 5.5, 11 with Claude Opus 4.7 and 10 with gemma-4-31B. The misses were mostly notes written with an arrow. I measured table cells on a built sample. When the row and column were answered by number alone, a row sometimes shifted down by one and a value went into another item (6 of 36 with gemma-4-31B). When the item at the left of the cell and the column heading above it were also read from the photo and checked against the table, no value went into another cell with any of the 3 models. **Decided:** do not add marks to the printout. Put a note just below the line nearest to where it was written. In a table, fill only empty cells, and check the row and column by both number and name. In every case, [check the list before adding](/labels-and-provenance#paper-notes).

## How I measured it

- **Paper.** I used a bread-making plan. There are 3 kinds of sample.
  - **Built sample 1 (does the target land without marks).** 3 photos of an 8-step plan with 27 notes laid over it in a handwriting-style font. They include 5 notes that point to another step with an arrow, 6 struck-through corrections and 4 notes about the whole sheet in the margin. In one photo, the step titles are left as default names such as "Step 1"
  - **Real handwriting.** 2 photos, taken with a phone, of an 8-step plan printed from Graphium, with 13 notes written by one person in everyday handwriting. They include 3 struck-through corrections, 2 arrows and 2 notes in the top and bottom margins
  - **Built sample 2 (tables, and choosing between lines).** A plan printed from Graphium with 2 tables and one step that has 2 to 3 lines of body, with 19 notes laid over it in a handwriting-style font, in 4 photos (2 ways of placing the writing × 2 pages). There are 8 entries into empty cells, 1 correction of a printed value inside a cell, 7 notes to the right of or below a line, 1 arrow, 1 strike-through and 1 margin note
- **Photos.** For the built samples, I added tilt, trapezoid distortion, a shadow on one side and blur to bring them closer to photos taken by hand. For the real handwriting, I used the photos as taken, shrunk to the same form as the app uses (JPEG, 2000 px on the long side).
- **Run.** I ran the app's server in an isolated data folder and gave the photos to the same entry point as the product. When I measured place and cell, I also passed the order of the note's body (step titles, the lines inside, and the contents of tables).
- **Scoring.** Whether the note was found. Whether all numbers match. Whether the target step is right. Whether it is just below the target line. For tables, whether both row and column are right, and whether it went into another cell.

## Results

### Without marks, can it tell which step a note belongs to (built sample 1, 27 notes)

| Model | Found | All numbers match | Target right |
|---|---|---|---|
| Claude Opus 5.5 | 27 of 27 | 24 of 24 | 27 of 27 |
| Claude Opus 4.7 | 25 of 27 | 22 of 22 | 23 of 27 |

Claude Opus 4.7 missed 2 notes (1 added in the margin and 1 about the whole sheet). For 1 note that points to another step with an arrow, it chose the step beside where the note was written. For 1 more, a room-temperature note written below a step, it did not decide a target. Even on the paper whose titles were left as default names, Claude Opus 5.5 got every target right.

### Real handwriting (13 notes, 2 runs each)

The first measurement asked only for the step.

| Model | Found | All numbers match | Target step right |
|---|---|---|---|
| Claude Opus 5.5 | 13 of 13 | All | 12 of 13 |
| Claude Opus 4.7 | 13 of 13 | All | 11 of 13 |

- No number was misread. Values with a 1 next to a 7 (176, 27.1, 10:17, 71) were also read
- The target was wrong only for 2 notes with an arrow. In 1 of them, the arrow pointed at a word inside the body, not at another step's title. On the paper it can also be read as the step where it was written. Both models chose the step where it was written
- Claude Opus 5.5 split a 2-line note in the margin into 2 notes. In one run it read "湿度" (humidity) as "温度" (temperature). The character looks like either, and a "Not sure" mark was on it then. Claude Opus 5.5 also often puts this mark on values it read correctly (176, 250.6 and others)

On the same 13 notes, I passed the order of the body and asked for "just below which line".

| Model | Found | All numbers match | Hit the target line | Went into another step |
|---|---|---|---|---|
| Claude Opus 5.5 | 13 of 13 | All | 13 of 13 | 0 |
| Claude Opus 4.7 | 13 of 13 | All | 11 of 13 | 1 |
| gemma-4-31B | 13 of 13 | All | 10 of 13 | 1 |

- The result was the same in both runs
- A note in the top margin went to the top of the body, and a note in the bottom margin went to the end of the body
- The misses were notes with an arrow, and 1 struck-through correction (gemma-4-31B put it just below the title of the same step)
- In this paper, each step has only one paragraph of body. I measured choosing between lines inside a step with the next sample
- I also read built sample 1 with the order of the body, but its line results are not shown. In that sample, notes in the margin are far from the lines and the paper is tilted, so which line is right is ambiguous. Only the count of notes that went into another step is used (next section)

### Table cells, and lines inside a step (built sample 2)

One set has 9 notes inside cells. With 2 ways of writing × 2 runs, that is 36. There are 40 notes outside tables.

When the row and column were answered by **number alone**:

| Model | Found | Right cell | No cell given | Another cell | Target line outside tables |
|---|---|---|---|---|---|
| Claude Opus 5.5 | 76 of 76 | 36 of 36 | 0 | 0 | 40 of 40 |
| Claude Opus 4.7 | 76 of 76 | 35 of 36 | 0 | 1 | 38 of 40 |
| gemma-4-31B | 74 of 76 | 26 of 36 | 2 | 6 | 34 of 40 |

Every one that went into another cell was shifted down by one row. For example, the value for "weight after baking" went into the "height" row. A value goes into another item, so this does more harm than a paragraph that lands in the wrong place.

When **both row and column names were also checked** (the item at the left of the cell and the column heading above it were also read from the photo and checked against the table's contents):

| Model | Found | Right cell | Another cell | Target line outside tables |
|---|---|---|---|---|
| Claude Opus 5.5 (1 run) | 38 of 38 | 18 of 18 | 0 | 20 of 20 |
| Claude Opus 4.7 (2 runs) | 76 of 76 | 36 of 36 | 0 | 39 of 40 |
| gemma-4-31B (2 runs) | 74 of 76 | 34 of 36 | 0 | 34 of 40 |

- No value went into another cell with any of the 3 models. The 1 with Claude Opus 4.7 and the 6 with gemma-4-31B seen with numbers alone were gone
- The remaining 2 for gemma-4-31B are struck-through corrections inside a cell that it missed
- Outside tables, Claude Opus 4.7 missed 1 struck-through correction, and gemma-4-31B missed arrows and strike-throughs

### Reading handwriting and finding the place are different abilities

gemma-4-31B read every character and number of the 13 real notes. Its weak point is arrows. Read with the order of the body, built sample 1 and the real handwriting have 14 notes with an arrow over 2 runs (10 from built sample 1 and 4 from the real handwriting). The notes that went to the line the arrow pointed at were 0 with gemma-4-31B, 8 with Claude Opus 5.5 and 6 with Claude Opus 4.7. In built sample 1, notes that went into another step were 4 to 5 of 27. It also put hardly any marks that show it was unsure of a reading.

## What this measurement decided

- **Do not add marks (numbers, QR) to the printout.** The target landed without them.
- **Put a note just below the line nearest to where it was written.** The top margin is the top of the body, and the bottom margin is the end of the body. A note whose place cannot be decided is shown in the list without one.
- **Do not rewrite the original text.** A struck-through correction is added as a "Correction: 170 → 176" paragraph just below that line.
- **A table takes values only in empty cells.** A correction in a cell with a printed value, a protected column and a column that calculation writes to are not filled; a paragraph with the row and column names is added just below the table. For a table with merged cells, or one over 60 rows or 12 columns, the table's contents are not passed to the AI, so no cell is decided and the note becomes a paragraph just below the table (without row and column names).
- **Check the row and column by both number and name.** When a name is unique in the table, I use the row and column that the name points to.
- **Do not skip the step of checking in a list.** Each model misses notes and gets some places wrong. A missed note does not appear in the list, so the whole photo is always shown. Rows with a number, and parts the AI was not sure about, are marked.

## Fixed afterwards

- An iPhone photo (HEIC) could not be opened in the browser version, and reading failed after it was saved to materials. It is now checked first whether it can be opened, and when it cannot, nothing is saved or sent and you are told.
- When a note was written into a protected column, the editor threw away the whole change, yet "added" was still shown. A protected column is no longer filled, and after adding, the document is read again; what is not in it is counted as not added.
- If a row of a table moved while the list was open, a note could go into another row. Just before adding, the heading row and that row's contents are checked against what they were when the list was made.

## Limits

- The real handwriting is one person, 2 photos and 13 notes. With other handwriting or another way of taking the photo, misreadings can happen.
- Table cells and choosing between lines inside a step were measured only on built samples with a handwriting-style font. It is tidier than real handwriting.
- The cell notes are 9 distinct values, counted as 36 over 2 ways of writing × 2 runs. The errors with numbers alone were in 2 cells of the second table.
- The 2 tables have no overlapping row names. For tables with the same row names, or tables with no names, checking by name does not work and the number alone decides.
- No number was misread, so I cannot say whether the "Not sure" mark catches misreadings.
- There are 3 models, and gemma-4-31B is the only one that is not Claude. I have not checked other connections (Gemini, GPT and others), tilted or dark photos, or the desktop app on a real device.

## What to check next

- A table written in real handwriting (entries into empty cells, and corrections)
- Another person's handwriting, and tilted or dark photos
- A table whose row names overlap
