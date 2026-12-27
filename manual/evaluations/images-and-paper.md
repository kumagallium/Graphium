# Photos, paper and text recognition <Badge type="info" text="Updated 2026-12-27" />

How are text and positions read from photos, scans, writing on paper and videos? This page puts the grounds for that behavior in one place. Each time I measure again, I rewrite it, and what I changed is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Covers</b> Text recognition on the device, AI models that can read images, picking pages out of a video</span>
<span><b>Scope</b> Photos, scanned PDFs, writing on printed paper, videos of turning pages</span>
<span><b>As of</b> Measured 2026-11-18 to 12-25 (the latest is 12-25, v0.233)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**Writing on paper, handwritten pages and photos from videos are shown in a form a person can check.** Writing on paper is checked in a list before it is added, and handwritten lines are compared in an enlarged strip of the photo. Photos from a video are shown in a list before they go into your materials.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

The AI still missed notes, put some on the wrong target and misread some numbers. In handwriting, the text recognition on the device (PP-OCR) got as far as dates and numbers and could not read sentences. Both are results within the samples I measured.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

Every measurement of real handwriting used one person's writing, and only a small number of items. Writing on diagrams and in table cells was measured only with handwriting-style fonts. Windows was not measured.

</div>
</div>

## Text recognition (reading without AI) {#ocr}

The desktop app reads images with PP-OCRv6 small (since v0.142.0). The text it reads is used for search without a step where a person checks it. Until the model is fetched, on failure and in the browser version, tesseract.js does the reading. On macOS, the reading from the OS's own text recognition is also kept, for finding only.

The table shows the share of 160 phrases that were found. Only what I could read with confidence went into the answer key, so it leans toward phrases that are easy to read. Measured on 7 photos of real handwriting (one person). The key is a draft I made with an AI's help, and the notebook's owner has not checked it yet.

| Reading used for finding (engines as built into the app) | All | Dates | Japanese phrases | Numbers and units |
|---|---|---|---|---|
| PP-OCRv6 small alone | 44 % | 90 % | 16 % | 71 % |
| OS text recognition alone | 72 % | 93 % | 76 % | 48 % |
| Either of the two | 82 % | 97 % | 80 % | 79 % |

- The text shown, copied, exported and given to an AI stays the PP-OCR reading. The OS reading goes only into search.
- Windows has no second reading.
- tesseract.js, which was replaced, picked up none of the same 160 phrases.
- On 16 synthetic images, the character error rate of PP-OCRv6 small (Japanese) was 0.004 on photo-like images and 0.007 on tables. tesseract.js had 0.537 and 0.821. The synthetic data is easier than real photos.
- Vertical writing is read from the right column. The character error rate on one synthetic vertical-writing image went from 0.780 to 0.049.

### Labels inside figures {#figure-labels}

Figure areas are not skipped. Every line PP-OCR reads with enough confidence goes into the search index.

::: details See the scores by condition

| Condition | Labels | PP-OCR found the place | PP-OCR read | Vision read | Either (search on macOS) |
|---|---|---|---|---|---|
| Real handwritten figures | 10 | 9 | 3 | 6 | 7 |
| Labels on mixed pages | 10 | 10 | 3 | 8 | 8 |
| Printed figures, clean | 27 | 27 | 26 | 25 | 27 |
| Printed figures, photo-like | 27 | 27 | 26 | 25 | 27 |

:::

- Across the 8 images, it found the place of 73 of the 74 labels. What handwriting lacks is recognition of the characters, not finding the place.
- The handwriting is one person's, 2 figures. The positions and texts of the answer key are my draft, and the notebook's owner has not confirmed them yet.
- The table shows the values before the fix. Sideways text written from bottom to top (such as the name of a graph's y axis) was not read.
- Now a tall, narrow crop is also read turned 180°, and the reading with the higher confidence is kept. Labels on the printed figures went to 54/54.

## Scanned PDFs {#scanned}

A PDF with no text layer is read by text recognition, page by page as images. A two-column page is read column by column. When reading with Tesseract, if the first page that yields text is almost all English, it is read as English only. The text read is used for intake without a step where a person checks it.

<figure class="lv-fig">
<svg viewBox="0 0 680 270" role="img" aria-label="Word error rate, formulas aside. Whole page: paper A 66%, B 65%. By column: 21% and 14%. By column, English only: 14% and 5%.">
<g class="lv-grid"><line x1="240" y1="30" x2="240" y2="220"/><line x1="350" y1="30" x2="350" y2="220"/><line x1="460" y1="30" x2="460" y2="220"/><line x1="570" y1="30" x2="570" y2="220"/></g><text class="lv-t" x="225" y="65" text-anchor="end">Whole page, Japanese + English</text><text class="lv-t" x="225" y="127" text-anchor="end">By column, Japanese + English</text><text class="lv-t lv-t-strong" x="225" y="189" text-anchor="end">By column, English only</text><g class="lv-c"><line x1="240" y1="50" x2="603" y2="50"/><circle cx="603" cy="50" r="5"/><text class="lv-t lv-num" x="614" y="55">A 66%</text><line x1="240" y1="72" x2="597.5" y2="72"/><circle cx="597.5" cy="72" r="5"/><text class="lv-t lv-num" x="614" y="77">B 65%</text></g><g class="lv-b"><line x1="240" y1="112" x2="355.5" y2="112"/><circle cx="355.5" cy="112" r="5"/><text class="lv-t lv-num" x="368" y="117">A 21%</text><line x1="240" y1="134" x2="317" y2="134"/><circle cx="317" cy="134" r="5"/><text class="lv-t lv-num" x="330" y="139">B 14%</text></g><g class="lv-a"><line x1="240" y1="174" x2="317" y2="174"/><circle cx="317" cy="174" r="5"/><text class="lv-t lv-num" x="330" y="179">A 14%</text><line x1="240" y1="196" x2="267.5" y2="196"/><circle cx="267.5" cy="196" r="5"/><text class="lv-t lv-num" x="280" y="201">B 5%</text></g><g class="lv-axis"><text x="240" y="240" text-anchor="middle">0%</text><text x="350" y="240" text-anchor="middle">20%</text><text x="460" y="240" text-anchor="middle">40%</text><text x="570" y="240" text-anchor="middle">60%</text><text x="405" y="260" text-anchor="middle">Word error rate (formulas etc. aside; left is better)</text></g>
</svg>
<figcaption>Figure 1: Two English papers (A and B) read at 144 dpi. What matters most is reading column by column.</figcaption>
</figure>

- Counting all words, including those with digits, the word error rate by column with English only was 16% for A and 9% for B.
- Most of the remaining errors are subscript digits in chemical formulas.
- The resolution stays at 144 dpi. The combination of 216 dpi and English only was not measured.
- Both samples are two-column 600 dpi black-and-white scans from the same journal. Japanese papers, one-column and three-column papers were not measured.
- What I measured is Tesseract, the same as the browser version. The desktop app's PP-OCR was not measured. PP-OCR takes no language, so reading as English only does not apply to it.

## Handwritten pages (the AI's transcription and where each line is) {#handwriting}

For a photo of a handwritten page, the transcribed text is shown first. The position of each line is asked for in a second call, corrected to the rows of writing in the photo, and then the frame is shown (the correction is in since v0.230.0). The enlarged strip under the photo also shows the neighboring lines.

**Positions are not asked for in the same request as the transcription.** On 5 pages in handwriting-style fonts (1 run each), asking in the same request broke up tables and margin notes with gemma-4-31B, and the two Claude models also lost something small. Asked separately, the transcription does not change. The cost is one more call per page.

### Handwriting-style fonts and real handwriting {#real-handwriting}

<figure class="lv-fig">
<svg viewBox="0 0 680 270" role="img" aria-label="Lines pointed at correctly. Handwriting-style fonts, 168 lines: all three models 168 after the correction. Real handwriting, 122 lines: Claude Opus 5.5 111, Claude Opus 4.7 64, gemma-4-31B 29.">
<g class="lv-grid"><line x1="150" y1="50" x2="150" y2="222"/><line x1="350" y1="50" x2="350" y2="222"/><line x1="430" y1="50" x2="430" y2="222"/><line x1="610" y1="50" x2="610" y2="222"/></g><text class="lv-t lv-t-strong" x="250" y="30" text-anchor="middle">Handwriting-style fonts (168 lines)</text><text class="lv-t lv-t-strong" x="520" y="30" text-anchor="middle">Real handwriting (122 lines)</text><text class="lv-t" x="136" y="85" text-anchor="end">Opus 5.5</text><text class="lv-t" x="136" y="145" text-anchor="end">Opus 4.7</text><text class="lv-t" x="136" y="205" text-anchor="end">gemma</text><g class="lv-c"><line x1="150" y1="70" x2="350" y2="70"/><circle cx="350" cy="70" r="4"/><text class="lv-t lv-num" x="360" y="73">168</text><line x1="150" y1="130" x2="265.5" y2="130"/><circle cx="265.5" cy="130" r="4"/><text class="lv-t lv-num" x="276" y="133">97</text><line x1="150" y1="190" x2="244" y2="190"/><circle cx="244" cy="190" r="4"/><text class="lv-t lv-num" x="254" y="193">79</text><line x1="430" y1="70" x2="592.3" y2="70"/><circle cx="592.3" cy="70" r="4"/><text class="lv-t lv-num" x="604" y="73">110</text><line x1="430" y1="130" x2="486" y2="130"/><circle cx="486" cy="130" r="4"/><text class="lv-t lv-num" x="496" y="133">38</text><line x1="430" y1="190" x2="446.2" y2="190"/><circle cx="446.2" cy="190" r="4"/><text class="lv-t lv-num" x="456" y="193">11</text></g><g class="lv-a"><line x1="150" y1="92" x2="350" y2="92"/><circle cx="350" cy="92" r="4"/><text class="lv-t lv-num" x="360" y="99">168</text><line x1="150" y1="152" x2="350" y2="152"/><circle cx="350" cy="152" r="4"/><text class="lv-t lv-num" x="360" y="159">168</text><line x1="150" y1="212" x2="350" y2="212"/><circle cx="350" cy="212" r="4"/><text class="lv-t lv-num" x="360" y="219">168</text><line x1="430" y1="92" x2="593.8" y2="92"/><circle cx="593.8" cy="92" r="4"/><text class="lv-t lv-num" x="604" y="99">111</text><line x1="430" y1="152" x2="524.4" y2="152"/><circle cx="524.4" cy="152" r="4"/><text class="lv-t lv-num" x="536" y="159">64</text><line x1="430" y1="212" x2="472.8" y2="212"/><circle cx="472.8" cy="212" r="4"/><text class="lv-t lv-num" x="484" y="219">29</text></g><g class="lv-c"><circle cx="246" cy="248" r="5"/></g><text class="lv-t" x="258" y="253">Before</text><g class="lv-a"><circle cx="356" cy="248" r="5"/></g><text class="lv-t" x="368" y="253">After</text>
</svg>
<figcaption>Figure 2: Number of lines pointed at correctly (12-23). The vertical line on the right of each panel is all the lines. Even with the same correction, a large difference between models remains on real handwriting.</figcaption>
</figure>

- The real handwriting is 7 pages by one person. The text was fixed to the transcription by Claude Opus 5.5. Only the 122 lines that a separate text recognizer read clearly were scored.
- The number of lines where the right line was inside a strip 15% of the photo's height, after the correction, was 121 for Claude Opus 5.5, 104 for Claude Opus 4.7 and 62 for gemma-4-31B.
- The weights of the correction and the way the tilt is found were also chosen on the same pages. Other handwriting may do worse.
- A column with only about three widely spaced rows is not corrected, and the AI's answer is used as it is.
- The frame is turned with the tilt of the line. On 48 lines of real handwriting, the tilt error was within 1° for 21 lines with a level frame and 38 with a tilted one.

### Results with six open models {#public-models}

On 2026-12-24 I fixed five problems and measured again (the fixes are in since v0.232.7). All six were above the pass line (.80) for the share of lines pointed at correctly. **These results have the following limits.** The samples are 36 pages in handwriting-style fonts, and real handwriting was not measured. The conditions for reading tables and pixel answers again were decided while looking at these 36 pages.

The sample pages have writing only in about the upper half. In [a measurement on other samples](/evaluations/hosted-models-differences), even evenly spaced frames that ignore the photo sometimes got a high score once they went through this correction.

::: details See the scores by model

Each cell is the share of lines pointed at correctly / the share pointed at another line (limit .10). One run per model, and only the vertical position was scored.

| Model | The app before the fixes | After the fixes |
|---|---|---|
| `Qwen3-VL-30B-A3B-Instruct` | .09 / .20 | .97 / .03 |
| `gemma-4-31B-it` | .92 / .06 | .95 / .04 |
| `Qwen3.6-35B-A3B` | .84 / .06 | .87 / .09 |
| `GLM-5.3-Flash` | .98 / .02 | 1.00 / .00 |
| `DeepSeek-V4.1-Flash` | .90 / .06 | .98 / .02 |
| `Kimi-K2.7-Code` | .81 / .19 | .94 / .05 |

- Only `Qwen3.6` had the lower end of its 95% interval below the pass line (.77).
- The 1.00 for `GLM` comes from widening the condition for reading again after measuring, and scoring the same answers again. The last run gave .98 / .02.
- The same model moves from run to run.

:::

The differences in transcription between the open models are in [Choosing a model](/evaluations/choosing-a-model).

## Putting writing on paper back {#paper}

No numbers or QR marks are added to the printout. The AI reads the photo and proposes where each note goes, based on where it was written. [You check the list before adding](/labels-and-provenance#paper-notes).

| Where you wrote | Where it goes |
|---|---|
| Beside a line of the body | Just below the nearest line (the top margin goes to the top of the body, the bottom margin to the end) |
| An empty cell in a table | The same cell |
| Beside a box or arrow of the step diagram | A memo on that step, or on that arrow |
| Beside a box or arrow of the Operations graph | A memo on that operation's note, or on that arrow |

- The original text is not rewritten. A struck-through correction is added as a paragraph such as "Correction: 170 → 176" just below the line.
- A missed note does not appear in the list. The whole photo is always shown.
- The differences between open models are in the **Handwriting on a printed plan** row (handwriting-style fonts) of [Choosing a model](/evaluations/choosing-a-model#by-task).

### Lines of the body {#paper-lines}

Whether the target is found without marks was checked with 27 notes in handwriting-style fonts. The target was right for 27 with Claude Opus 5.5 and 23 with Claude Opus 4.7. How well the line is hit was measured on 13 notes of real handwriting (one person, 2 photos, 2 runs per model), on paper where each step has only one paragraph of body.

| Model | Found | All numbers match | Hit the target line |
|---|---|---|---|
| Claude Opus 5.5 | 13 of 13 | All | 13 of 13 |
| Claude Opus 4.7 | 13 of 13 | All | 11 of 13 |
| gemma-4-31B | 13 of 13 | All | 10 of 13 |

- The misses were notes with an arrow, and 1 struck-through correction.
- Of 14 notes with an arrow (the handwriting-style font sample and the real handwriting together, totaled over 2 runs), the number that went to the line the arrow pointed at was 0 with gemma-4-31B, 8 with Claude Opus 5.5 and 6 with Claude Opus 4.7.

### Table cells {#paper-cells}

The row and column are checked by both number and name. **The samples are in handwriting-style fonts.**

::: details See the scores by model

| Model | Number only: right cell | Number only: another cell | Also checked by name: right cell | Also checked by name: another cell |
|---|---|---|---|---|
| Claude Opus 5.5 | 36 of 36 | 0 | 18 of 18 (1 run) | 0 |
| Claude Opus 4.7 | 35 of 36 | 1 | 36 of 36 | 0 |
| gemma-4-31B | 26 of 36 | 6 | 34 of 36 | 0 |

:::

- There are 9 notes with distinct values, counted as 36 over 2 ways of writing × 2 runs.
- There are 2 tables, and their row names do not overlap. In a table with repeated row names, or one with no names, the number alone decides.
- A cell with a printed value, a protected column and a column that calculation writes to are not filled; a paragraph just below the table is added instead. A table with merged cells, or one over 60 rows or 12 columns, also gets a paragraph below the table.

### Step diagram and Operations graph {#paper-graphs}

A note with connected steps prints the step diagram on one page with room around it. A plan note with connected operations prints the Operations graph. **Both were measured with handwriting-style fonts. Real handwriting was not measured.**

| Model | Step diagram: boxes | Step diagram: arrows | Operations graph: boxes | Operations graph: arrows |
|---|---|---|---|---|
| Claude Opus 5.5 | 40 of 40 | 32 of 32 | 36 of 36 | 30 of 32 |
| Claude Opus 4.7 | 40 of 40 | 32 of 32 | 36 of 36 | 32 of 32 |
| gemma-4-31B | 40 of 40 | 12 of 32 | 32 of 36 | 24 of 32 |

- On the step diagram, 18 of gemma-4-31B's 32 notes beside arrows went to a nearby step. On the Operations graph, the 4 notes beside boxes that `gemma-4-31B` did not get were missed, not misplaced.
- In the checking list, every row can be re-aimed at any step or any arrow. The target the AI read is marked **(as read)**.
- A row without an operation note, and the like, becomes a memo on the plan note's table.
- The samples are 2 step diagrams and 2 plan notes. Crowded diagrams were not measured.

## Photos from a video {#video}

A video of turning pages is looked at one frame every 0.2 seconds, and moments with little movement and no hand are chosen. There is no fast playback. No AI is used, and the photos picked up are shown in a list before they go into your materials.

| What was measured (one lab notebook, 25 spreads, a 3 min 18 s video in 4K) | Result |
|---|---|
| Spreads picked up (final version; 3 runs in the browser version, 1 in the desktop app on a Mac) | 25 in every run |
| Columns whose mean agreed with the transcribed mean: 4K photos | 25 of 34 |
| The same: photos from the video shrunk to 960×540 | 14 of 34 |

- **The manual asks you to film in 4K.** Of the 14 columns whose mean agreed in the shrunken photos, 12 had different numbers from the 4K reading. Checking the sum alone does not find such errors.
- Some misreadings remain even in 4K. The photos are not read by an AI unless you press **Turn into text with AI**. However, if **Also turn added images into text with AI** in the settings (off by default) is on, they are sent to the AI.
- The reading used Claude Opus 5.5, once each, and only 10 pages with many numbers. The photos used for the reading were taken out with a test script, before the feature was built.
- The thresholds for picking up pages were set with this video and a shrunken video of the same notebook.
- On pages where ruled lines overlap and there is little writing, different spreads come close to "same as before".
- When the same picture keeps coming, and when there is no answer for 10 seconds, the video is reopened.
- I have not measured the final version on the computer at its busiest.
- This is one notebook, one person's handwriting and one video. I have not checked Chrome, Edge, Firefox or Windows.

## Tried and not adopted {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Reading a whole page with text recognition without splitting it into columns | On two two-column papers, 6 to 7 words in 10 did not match | [Scanned papers](/evaluations/scanned-paper-ocr) |
| Having the positions of lines answered in the same request as the transcription | The transcription got worse | [Line positions](/evaluations/handwriting-line-position) |
| A first version that corrected positions by matching text lines to rows one by one | All lines were right on the font samples. On real handwriting, it moved correct answers of Claude Opus 5.5 to other lines (110 → 89) | [Line positions](/evaluations/handwriting-line-position) |
| Having paper table cells answered only by row and column number | A row shifted down by one and a value went into another item | [Where you wrote, and table cells](/evaluations/paper-notes-placement) |
| Picking video scenes while mixing in fast playback | Some runs stopped or ended at 11 to 21 of the 25 spreads. It was not faster either | [Pages from a video](/evaluations/notebook-video-pages) |
| Using a general small model (gemma3:4b) for text recognition | It made up words and numbers that were not written | [OCR engines](/evaluations/ocr-engines) |

## How I measured, and the limits {#method}

| Area | Inputs | Scoring |
|---|---|---|
| Text recognition | 16 synthetic images, 7 photos of real handwriting (160 phrases), 8 images of figure labels | Character error rate for synthetic images. For handwriting and labels, found when edit distance ÷ length is 0.2 or below |
| Scanned PDFs | 4 body paragraphs from two English papers (298 words in all) | Word error rate against my transcription |
| Line positions | Pages in handwriting-style fonts, and 7 pages of real handwriting | Whether the center of the answered box is closest to the right line. For the 36 pages of the open models, right when the center of the true line is inside the box and at least half overlaps vertically |
| Writing on paper | Photos of printouts with handwriting-style fonts laid over them. For body lines, also 13 notes of real handwriting | Whether the target is right |
| Video | A video of one lab notebook | Number of spreads picked up, and checking the means |

Keep these in mind when you read:

- **Conflict of interest.** The API used to measure the open models is provided by my employer.
- **Results on handwriting-style fonts are not results on real handwriting.** They are tidier than real characters. For line positions, some models dropped a lot on real handwriting. The lines right after the correction, out of 122, were 111 for Claude Opus 5.5, 64 for Claude Opus 4.7 and 29 for gemma-4-31B.
- **The counts are small.** Most conditions were measured once or twice, and other handwriting or ways of taking photos may give different results.
- **Some things printed from the desktop app were not checked.** This applies to the three measurements of writing on paper.
- **AI was used in some of the answer keys and checks of misreadings.** The answer key for handwritten phrases, the comparison of misreadings in the video, and reading the tilt of lines in photos.

## Update history {#history}

Newest first. The inputs, counts and detailed results are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-27 | I put the measurements so far together on this page | — |
| 2026-12-25 | I decided that photos are taken from a video one frame at a time, without fast playback, and that you are asked to film in 4K | [Taking notebook pages from a video](/evaluations/notebook-video-pages) |
| 2026-12-24 | I fixed five problems with line positions, and six open models went above the pass line. On 36 pages in handwriting-style fonts (writing only down to about the upper half), the conditions for reading tables and pixel answers again were decided while looking at these pages | [Where each transcribed line is](/evaluations/hosted-models-by-name#fixed-line-position) |
| 2026-12-23 | I corrected line positions to the rows of writing in the photo and turned frames with the tilt of the lines. I also measured on real handwriting | [Line positions (added later)](/evaluations/handwriting-line-position) |
| 2026-12-22 | I made scanned PDFs be read column by column, and as English only when almost all English | [Scanned older papers](/evaluations/scanned-paper-ocr) |
| 2026-12-21 | I decided that line positions are asked for in a call separate from the transcription | [Where each transcribed line is](/evaluations/handwriting-line-position) |
| 2026-12-19 | I confirmed that labels inside figures are not skipped. I fixed it to read sideways text | [Labels inside figures](/evaluations/ocr-figure-labels) |
| 2026-12-05 | I decided that a plan note prints the Operations graph, and writing on it becomes memos on operations and arrows | [Writing on the Operations graph](/evaluations/paper-plan-graph-notes) |
| 2026-12-05 | I decided that a note with connected steps prints the step diagram, and writing on it becomes memos | [Writing on the step diagram](/evaluations/paper-diagram-notes) |
| 2026-12-04 | I decided that writing on paper goes just below the nearest line and into empty cells. No marks are added | [Where you wrote, and table cells](/evaluations/paper-notes-placement) |
| 2026-11-18 | I compared OCR engines. Later, v0.142.0 moved the desktop app to PP-OCRv6 small. The OS reading on macOS has been used for search since v0.145.0 | [Comparing OCR engines](/evaluations/ocr-engines) |

<style scoped>
.lv-scope {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  margin: 16px 0 8px;
  padding: 10px 14px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
  line-height: 1.7;
}
.lv-scope b { margin-right: 6px; color: var(--vp-c-text-2); font-weight: 600; }
.lv-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin: 16px 0;
}
@media (max-width: 720px) { .lv-strip { grid-template-columns: 1fr; } }
.lv-col {
  padding: 12px 16px 4px;
  border: 1px solid var(--vp-c-divider);
  border-top: 3px solid var(--vp-c-divider);
  border-radius: 8px;
  font-size: 15px;
}
.lv-col-main { border-top-color: var(--lv-a); }
.lv-col-gap { border-top-color: var(--lv-b); }
.lv-col-title { font-size: 13px; font-weight: 600; color: var(--vp-c-text-2); }
.lv-col p { margin: 8px 0; line-height: 1.8; }
.lv-models td:nth-child(-n+6), .lv-models th:nth-child(-n+6) { white-space: nowrap; }
.lv-fig { margin: 20px 0; }
.lv-fig svg {
  --lv-a: #2f8f5b; --lv-b: #b7791f; --lv-c: #7d838c;
  display: block; width: 100%; height: auto;
  border: 1px solid var(--vp-c-divider); border-radius: 8px;
  background: var(--vp-c-bg);
}
.lv-strip { --lv-a: #2f8f5b; --lv-b: #b7791f; }
.dark .lv-fig svg { --lv-a: #5fc08a; --lv-b: #e0a83e; --lv-c: #a3a9b2; }
.dark .lv-strip { --lv-a: #5fc08a; --lv-b: #e0a83e; }
.lv-fig figcaption { margin-top: 8px; font-size: 14px; color: var(--vp-c-text-2); line-height: 1.7; }
.lv-fig text { font-size: 13px; fill: var(--vp-c-text-2); }
.lv-fig .lv-t { font-size: 14px; fill: var(--vp-c-text-1); }
.lv-fig .lv-t-strong { font-weight: 600; }
.lv-fig .lv-num { font-variant-numeric: tabular-nums; }
.lv-grid line { stroke: var(--vp-c-divider); stroke-width: 1; }
.lv-band-a { fill: var(--lv-a); opacity: .10; }
.lv-band-b { fill: var(--lv-b); opacity: .10; }
.lv-band-c { fill: var(--lv-c); opacity: .12; }
.lv-a line, .lv-a polyline { stroke: var(--lv-a); }
.lv-b line, .lv-b polyline { stroke: var(--lv-b); }
.lv-c line, .lv-c polyline { stroke: var(--lv-c); }
.lv-a circle { fill: var(--lv-a); }
.lv-b circle { fill: var(--lv-b); }
.lv-c circle { fill: var(--lv-c); }
.lv-fig line, .lv-fig polyline { stroke-width: 2.5; stroke-linecap: round; fill: none; }
.lv-fig .lv-grid line { stroke-width: 1; }
.lv-line polyline { stroke-width: 2; }
</style>
