# How well does text recognition read scanned older papers? <Badge type="info" text="Measured 2026-12-22 · v0.226" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**The question.** A user told us that adding older papers made intake fail. A PDF made by scanning paper has no text layer, so intake got no text at all. Once pages are read as images with text recognition (OCR), how much of the body text comes out right?

**In short.** Reading a whole page as it is got 6 to 7 words in 10 wrong, because the lines of the left and right columns of a two-column page were joined into one. Finding the white band between the columns and reading each column on its own cut the errors to about 2 in 10. Reading an English paper as English only brought the errors in the body text, formulas aside, down to 5–14%. Most of what is left is subscript digits in chemical formulas. From this we added reading column by column, and picking the language from the first page.

## How we measured

| | |
|---|---|
| Samples | Two English papers lent by a user (paper A, 2 pages; paper B, 7 pages). Both two-column, scanned at 600 dpi black and white. Their text layers were empty (no characters at all) |
| Reading | The app's steps reproduced in Node: render the page (144 dpi and 216 dpi), cut it with the app's own column splitting (`planPageRegions`), and read it with Tesseract (tesseract.js 7, the language data bundled with the app). Pages were rendered with pdftoppm rather than the app's pdf.js, so the pixels are not identical |
| Conditions | Whole page or column by column. Japanese + English (the app's default) or English only |
| Reference | Four body paragraphs (two per paper, 298 words in all), transcribed by us from the page images |
| Scoring | Word error rate (insertions, deletions and substitutions ÷ reference words), with each reference paragraph free to match anywhere in the text read. Also given without words containing digits (formulas, numbers). A word split by a line-end hyphen that comes out joined counts as an error, so the values are a little strict |

The papers' titles, authors and text are not shown here.

## Results

Word error rate (lower is better).

| Condition | A, all words | A, formulas aside | B, all words | B, formulas aside |
|---|---|---|---|---|
| Whole page, Japanese + English, 144 dpi | 66% | 66% | 66% | 65% |
| Whole page, Japanese + English, 216 dpi | 67% | 67% | 64% | 61% |
| Whole page, English only, 144 dpi | — | — | 63% | 62% |
| By column, Japanese + English, 144 dpi | 26% | 21% | 18% | 14% |
| By column, Japanese + English, 216 dpi | 24% | 20% | 10% | 3% |
| **By column, English only, 144 dpi (what the app does now)** | **16%** | **14%** | **9%** | **5%** |

## What we learned

- **The column layout mattered most.** Text recognition engines lay a page out one line at a time from the top. On a two-column page, the lines at the same height in the left and right columns are joined and stop reading as sentences. Neither a higher resolution nor English only helped while the page was read whole: more than 6 words in 10 were still wrong.
- **Reading an English paper as Japanese + English puts Japanese characters into italics and formulas.** "(R,R)" came out as "( 丸 , 丸 )" and "n=0—2" as "ヵ ー0 一 2". English only removed this.
- **We kept 144 dpi.** With Japanese + English by column, 216 dpi took paper B from 14% to 3% (formulas aside) but left paper A almost unchanged (21% to 20%). English only at 216 dpi was not measured. Reading as English only helped both papers clearly, so that is what went in. 216 dpi has about 2.25 times the pixels.
- **Most remaining errors are subscript digits in chemical formulas**, such as "[Ru(bpy)3]2+" read as "[Ru(bpy)s]2*". The words of the sentences come out nearly right.

## Limits

- Two papers, both English, both two-column from the same journal. Japanese papers and one- or three-column papers were not measured.
- We measured Tesseract, as in the browser version. The desktop app's on-device model (PP-OCR) was not measured. PP-OCR takes no language, so reading as English only does not apply to it. PP-OCR also lays a page out one line at a time, so we expect reading by column to help it too, but that was not measured.
- The "what the app does now" row was read with English forced. We checked on the first-page reading that the app's own check also picks English only for both papers (3.2% and 1.7% Japanese characters, against a 5% threshold). Paper A is fairly close to the threshold.
- The reference is our own transcription of four body paragraphs. Figures, tables and formula lines were not scored.
- The gutter is found from pixels only. Pages where a figure crosses the gutter, or where the two columns differ in width, were not tried.

## What we changed afterwards

- The page is now cut top to bottom into bands after finding the white band between the columns: a full-width band is read as it is, a two-column band as the left column, then the right. The gutter is searched for between 35% and 65% of the page width, and the page counts as two-column only when at least 4 in 10 inked rows avoid it.
- When the first page that yields text has at least 200 Latin letters and fewer than 5% Japanese characters, that page is read again as English only, and so are the remaining pages (with Tesseract only). When the first page has too few letters, such as a figure-only page, reading stays Japanese + English.
