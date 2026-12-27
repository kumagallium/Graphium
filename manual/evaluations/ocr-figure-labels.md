# Does OCR skip the labels inside figures? <Badge type="info" text="Measured 2026-12-19 · v0.222" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**Question.** A reader of one of my articles asked about a page with a handwritten label in a figure and printed text beside it: do the labels get into the index, or is the figure's area skipped? Does Graphium's OCR read the labels?

**Short answer.** It does not skip figures. Graphium's OCR has no step that finds figure areas and skips them. PP-OCR looks for text over the whole page, and every line it reads with enough confidence goes into the search index. Across the 8 images, it found the place of 73 of the 74 labels. Printed text mixed in did not make the handwritten labels worse: 3 of 10 either way. What limits handwriting is recognition, not detection. With the OS's reading added (macOS), 7 to 8 of 10 are found. Windows has PP-OCR only. Sideways text, such as a chart's y-axis title, was not read; I changed that, and the change is in the next release.

## How I measured it

| | |
|---|---|
| Machine | Apple M1 Max, macOS 27.2 |
| Engines | The app's Rust OCR engine (PP-OCRv6 small, the same settings as the app) and Apple Vision with the app's settings (accurate, ja-JP and en-US, language correction on). I also wrote out the position of every line read |
| Handwritten figures | 2 photos of a lab notebook supplied by a user, with a handwritten figure on each (10 labels) |
| Mixed pages | 2 pages with printed sentences, with a crop of those figures pasted between them (10 labels, 11 lines of body text) |
| Printed figures | 2 kinds I drew myself: a graph with tick numbers, a sideways axis title, a legend and a note; and a diagram of boxes and arrows. One clean and one photo-like (rotation, blur, uneven brightness, noise) of each (27 + 27 labels) |
| Scoring | For each label, I collected the lines whose centre falls inside the answer box and checked whether the label appears there. Edit distance divided by length of 0.2 or below counts as found, the same rule as in the earlier OCR measurement. Because it goes by position, the same digits somewhere else on the page do not count. The app drops lines read with a confidence below 0.5, so "found the place" means a line the app kept lies inside the box |

The notebook's content (words, numbers, material names) is not shown here.

## Results

| | Labels | PP-OCR found the place | PP-OCR read | Vision read | Either (search on macOS) |
|---|---|---|---|---|---|
| Real handwritten figures | 10 | 9 | 3 | 6 | 7 |
| Labels on mixed pages | 10 | 10 | 3 | 8 | 8 |
| Body text on mixed pages | 11 | 11 | 11 | 11 | 11 |
| Printed figures, clean | 27 | 27 | 26 | 25 | 27 |
| Printed figures, photo-like | 27 | 27 | 26 | 25 | 27 |

## What I learned

- **Figure areas are not skipped.** PP-OCR found the place of 73 of the 74 labels across the 8 images. The one it missed was a small handwritten digit.
- **Printed text next to a figure does not make things worse.** Handwritten labels were 3 of 10 on the real figures and 3 of 10 on the mixed pages.
- **For handwriting, recognition is the problem, not detection.** The place was found, but the text was misread: a shape of a simplified Chinese character, katakana read as a different character, a unit character dropped.
- **With Vision added, 7 to 8 of 10.** Windows has PP-OCR only, so it is on the 3 of 10 side.
- **Sideways English was not read by PP-OCR** (the y-axis title of a graph). The engine always reads a tall, narrow crop after turning it counterclockwise, which is the right direction for Japanese vertical writing. Text written from bottom to top was therefore read upside down. I did not add an orientation model.
- **Vision drops some small, separate labels:** a single tick number, a short sideways word, small handwritten numbers.

## Limits

- The handwriting is one person's: 2 figures and 10 labels.
- The mixed pages are pasted together. They are not real printed pages with handwriting added by hand.
- The printed figures are 2 kinds I drew myself. Figures from real papers were not measured.
- The positions and texts of the answer key are my draft, and the notebook's owner has not confirmed them yet.

## What I changed afterwards

- **A tall, narrow crop is now also read turned 180°, and the reading with the higher confidence is kept** (on a tie, the original). Labels on the printed figures went to 54 of 54. On the 23 images of the earlier OCR measurement (16 synthetic ones, including vertical writing, tables and photo-like ones, and 7 handwritten), the output did not change by a single character before and after. Only tall, narrow crops are read more times. This is in the next release.
