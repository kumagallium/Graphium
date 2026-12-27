# How much text from one table should go into the search? <Badge type="info" text="Measured 2026-12-21 · v0.225" />

Current summary: [Chat answers and search](/evaluations/answers-and-search) and [Speed, memory and large data](/evaluations/speed-and-memory). This page is the record of one measurement.

**Question.** CSV files and Excel sheets can now be found by the words inside them. Measurement files can run to millions of rows. How much does memory grow if one table may put a lot of text into the search index, and where should the limit be?

**Short answer.** Only a large table whose text keeps changing from row to row made it grow clearly. With a CSV of about 40 MB where every row has a different sample name, memory grew by about 80 MB with a limit of 2 million characters, and by about 8 MB with 200,000. **What I decided:** at most 200,000 characters per table, counted from the top after leaving rows out. That is about 6,000 rows of 30 characters.

## How I measured it

| | |
|---|---|
| Input | Four kinds of CSV made by a program (table below). No real measurement files were used |
| Steps | The same functions as the app: take out the text → split it into passages → put it into the full-text index |
| Compared | A limit of 2 million characters and a limit of 200,000 |
| Recorded | The Node.js heap before and after indexing, each read after garbage collection |
| Runs | One per condition |

In both conditions, rows that hold only numbers are left out, and when rows repeat the same words and only the numbers differ, the first one is kept. Text joined to a number, such as "sample1" and "sample2", counts as different words.

## Results

| CSV | Size | Characters indexed (2 million / 200,000) | Memory growth (2 million / 200,000) |
|---|---|---|---|
| 1.8 million rows of numbers only | 41.9 MB | 19 / 19 | 0 MB / 1 MB |
| 1 million rows of numbers plus "normal" or "warning" (in Japanese) | 38.7 MB | 83 / 83 | 1 MB / 0 MB |
| 700,000 rows, each with a different sample name and lot number | 39.6 MB | 1,999,999 / 200,000 | **79 MB / 8 MB** |
| 5,000 rows of the same shape | 0.3 MB | 161,810 / 161,810 | 6 MB / 7 MB |

MB here means one million bytes. The app reads the contents of files smaller than 40 MB (about 41.94 million bytes), so the first three are close to the largest files it reads.

Taking the text out of the three files of about 40 MB took 0.2 to 4.2 seconds. The Mac was busy with other work, so these times say nothing about the limit.

## What I learned

- **The variety of words matters more than the size.** Even at about 40 MB, a table of numbers, or one that repeats the same words, added almost nothing to the index.
- **The limit only matters for large tables where the words keep changing from row to row.** The 5,000-row table fit in full under 200,000 characters.

## What I decided

- At most 200,000 characters are indexed per table, counted from the top after leaving rows out. The sheets of an `.xlsx` and the older `.xls` use the same limit.
- A table cannot be found by a word that appears only after that point. What goes into the search is described in [Finding tables by their contents](/materials-and-citations#searching-tables).

## Limits

- Only CSV was measured. Opening an `.xlsx` or `.xls` and taking out its text uses memory of its own, which was not measured.
- This is what stays after indexing. Memory used for a moment while reading was not measured.
- Made-up data only. Files from a real lab were not measured.
- Only two limits were compared. This does not show that 200,000 is the best value.
- This is the Node.js heap, not the memory of the app's window (the web view). In [an earlier measurement](/evaluations/search-index-memory), the live size of the same index differed by about two times between engines.
- These are values for one table at a time. In an `.xlsx` the limit applies to each sheet, so a workbook with many sheets adds more. A vault with hundreds of large tables was not measured.
