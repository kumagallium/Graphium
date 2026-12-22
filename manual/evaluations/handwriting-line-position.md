# Can an AI point to where each transcribed line is on the photo? <Badge type="info" text="Measured 2026-12-21 · v0.224" />

**Question.** Graphium transcribes a photo of a handwritten page and shows the text next to the photo. A reader of the blog asked whether clicking a `[?]` (a word the AI could not read) jumps to that spot on the photo. It did not: you had to look for it. Can the AI that transcribed the page also say where each line is, and does asking for it make the transcription worse?

**Short answer.** It can, if it is asked separately. When positions were asked for in the same request, the transcription itself got worse: one model broke up tables and margin notes, and the other two each lost something small. Asked in a second request, Claude Opus 5.5 pointed at the right line for all 168 lines. Claude Opus 4.7 and gemma-4-31B were often one line off, but the right line was still inside an enlarged strip 15% of the photo's height for about 90% of the lines or more. **The writing is in handwriting-style fonts, not real handwriting.** **Decision:** the text is shown first, the positions are asked for in the background, and the enlarged strip under the photo is tall enough to show the neighboring lines.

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

## Decisions

- **Positions are asked for in a second request, after the text is shown.** The transcription stays exactly as it was. The cost is one more request to the AI per page.
- **Any line can be looked up, not only `[?]`.** A word that was misread with confidence has no mark.
- **The enlarged strip shows the neighboring lines**, because the position is approximate.
- **An answer outside the photo is thrown away**, and if no position comes back, nothing is marked on the photo. Moving from one `[?]` to the next still works.

## Limits

- The pages are typed in handwriting-style fonts. Real handwriting, with crossing lines and uneven spacing, was not measured and may do worse.
- Ten images, and each condition was run only once. Claude Opus 4.7 differs by 44 lines between the script and the feature, and I did not check whether that comes from the wording or from chance.
- Only these three models were measured.
