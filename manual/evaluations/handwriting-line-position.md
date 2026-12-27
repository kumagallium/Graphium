# Can an AI point to where each transcribed line is on the photo? <Badge type="info" text="Measured 2026-12-21 · v0.224" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

A later measurement: I measured six open models again after fixing the app. See "Where each transcribed line is" in [Hosted open models by name](/evaluations/hosted-models-by-name#fixed-line-position) (2026-12-24).

**Question.** Graphium transcribes a photo of a handwritten page and shows the text next to the photo. A reader of the blog asked whether clicking a `[?]` (a word the AI could not read) jumps to that spot on the photo. It did not: you had to look for it. Can the AI that transcribed the page also say where each line is, and does asking for it make the transcription worse?

**Short answer.** It can, if it is asked separately. When positions were asked for in the same request, the transcription itself got worse: one model broke up tables and margin notes, and the other two each lost something small. Asked in a second request, Claude Opus 5.5 pointed at the right line for all 168 lines. Claude Opus 4.7 and gemma-4-31B were often one line off, but the right line was still inside an enlarged strip 15% of the photo's height for about 90% of the lines or more. **The writing is in handwriting-style fonts, not real handwriting; on real pages the results are worse (see the correction added on 2026-12-23).** **Decision:** the text is shown first, the positions are asked for in the background, and the enlarged strip under the photo is tall enough to show the neighboring lines.

## How it was measured

| | |
|---|---|
| Pages | Five pages I made: a list in English, a list in Japanese, a dense log of 28 lines, a page with notes in the right margin, and a page with a small table. 14 words on the photos are scribbles that cannot be read |
| Photos | Each page as two photo-like images: nearly straight, and tilted by 5 degrees with a wide border. 10 images, 168 lines. The true position of each line is known because the pages were generated |
| Models | Claude Opus 5.5, Claude Opus 4.7, gemma-4-31B (through a hosted service) |
| Right line | The vertical center of the answered box is closer to the true line than to the line above or below |
| In the strip | A strip 15% of the photo's height, centered on the answer, contains the whole true line |

## Results

### Asking in the same request as the transcription (1 run each, in values from 0 to 1000)

| Model | Right line | What happened to the transcription |
|---|---|---|
| Claude Opus 5.5 | 164 of 168 | One line was dropped |
| Claude Opus 4.7 | 0 of 168 | Two of the 14 unreadable words lost their `[?]` |
| gemma-4-31B | 92 of 168 | Table cells were split into separate lines, and margin notes were mixed into the body (12 lines) |

### Asking separately (1 run with a test script, 1 run with the finished feature)

The two runs differ slightly in the wording of the request and in how the lines are passed.

| Model | Right line: script | Right line: feature | In the strip: script | In the strip: feature |
|---|---|---|---|---|
| Claude Opus 5.5 | 168 of 168 | 168 | 168 | 168 |
| Claude Opus 4.7 | 141 of 168 | 97 | 164 | 155 |
| gemma-4-31B | 79 of 168 | 79 | 151 | 155 |

- **The unit matters.** Asked separately, Claude Opus 4.7 still got 0 lines right when asked for values from 0 to 1000, so its 0 in the first table comes from the unit, not from asking in the same request. In the same way, gemma-4-31B got 0 when asked for pixels. Claude models are now asked in pixels and the others in values from 0 to 1000.
- The answers of gemma-4-31B were further off in the lower half of the page than in the upper half.
- The separate request took 15 to 33 seconds in the median, and 6 to 51 seconds for single pages, with several running at a time on a busy computer.

### Correcting the answers against the photo (added 2026-12-23)

A reader expected the frame to drift most on a slanted or crowded page. That was right: on the page of 28 lines tilted by 5 degrees, the strip contained the line for only 19 (Claude Opus 4.7) and 15 (gemma-4-31B) of the 28. The models tend to space the lines evenly, so the error grows toward the bottom.

Graphium now looks for the rows of ink in the photo, estimates how many rows the answers have drifted, and moves them back. No extra request is sent. I applied this to the answers saved above, and to new answers for photos of my own notebook: 7 pages of real handwriting by one person, with grid lines, sketches and crossed-out words. On the real pages the text was fixed to the transcription by Claude Opus 5.5. A line was scored only when a separate text recognizer (macOS Vision) had read it clearly enough to tell where it is, which left 122 lines.

| Model | Font samples (168): right line | Real pages (122): right line | Real pages (122): in the strip |
|---|---|---|---|
| Claude Opus 5.5 | 168 → 168 | 110 → 111 | 120 → 121 |
| Claude Opus 4.7 | 97 → 168 | 38 → 64 | 103 → 104 |
| gemma-4-31B | 79 → 168 | 11 → 29 | 46 → 62 |

- **Samples in fonts were not enough to judge this.** An earlier version that matched lines to rows one by one also got 168 of 168 on the font samples, but on the real pages it moved correct answers of Claude Opus 5.5 to wrong lines (110 → 89). It was not adopted.
- **On real handwriting the model still matters most.** With gemma-4-31B, about half of the lines are still outside the strip.
- **Columns with sparse rows are left alone.** In v0.230.0, a column with only about three widely spaced rows, such as a column of dates, could get frames about half a page tall (1 of the 7 pages). Such columns now keep the AI's answer. The table shows the values after this fix.

### Tilting the frame with the line (added 2026-12-23)

The frame was a level rectangle, so on a tilted photo the ends of a long line fell outside it. Graphium now finds the tilt of the lines in the photo and turns the frame by it. For the font samples the true tilt is known from how the photos were made. For the real pages, the two ends of 48 lines were read by eye from the photos (by Claude) and used as the truth.

| | Level frame: tilt error (median) | Tilted frame: tilt error (median, largest) |
|---|---|---|
| Font samples (168 lines) | 3.0° | 0.2°, 1.1° |
| Real pages (48 lines) | 1.6° | 0.4°, 3.1° |

- On the real pages, the tilt was within 1° for 21 of the 48 lines with the level frame, and for 38 with the tilted one.
- In a photo of an open notebook, the lines at the top and at the bottom can tilt in opposite directions, so the tilt is allowed to change from the top of the page to the bottom.

## Decisions

- **Positions are asked for in a second request, after the text is shown.** The transcription stays exactly as it was. The cost is one more request to the AI per page.
- **Any line can be looked up, not only `[?]`.** A word that was misread with confidence has no mark.
- **The enlarged strip shows the neighboring lines**, because the position is approximate.
- **The answers are corrected against the rows of ink in the photo** (added 2026-12-23). If no rows are found, the AI's answer is used as it is.
- **An answer outside the photo is thrown away**, and if no position comes back, nothing is marked on the photo. Moving from one `[?]` to the next still works.

## Limits

- Most of this page was measured on handwriting-style fonts. The real handwriting is 7 pages by one person, only the lines the text recognizer could read were scored, and the weights of the correction and the way the tilt is found were chosen on the same pages, so other handwriting may do worse.
- Ten images, and each condition was run only once. Claude Opus 4.7 differs by 44 lines between the script and the feature, and I did not check whether that comes from the wording or from chance.
- Only these three models were measured.
