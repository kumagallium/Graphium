# When I write on the printed plan's Operations graph, can an AI tell which operation or arrow each note is beside? <Badge type="info" text="Measured 2026-12-05 · v0.195" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**Question.** A plan note lists its operations in a table, and the **Operations** tab draws them as a graph: one box per operation (row), arrows from the **Input from** column. If I print that graph, take it into the lab and write next to a box or an arrow, can an AI reading a photo tell which operation or which arrow the note belongs to? If so, the note can go back as a memo on that operation's note, or on that arrow. This follows the [measurement on the step diagram](/evaluations/paper-diagram-notes).

**Short answer.** On samples I made, yes for boxes with Claude, and mostly for arrows. Notes beside an operation's box went to the right operation 36 of 36 times with Claude Opus 5.5 and Claude Opus 4.7, and 32 of 36 with gemma-4-31B (the other 4 were missed, not misplaced). Notes beside an arrow went to the right arrow 32 of 32 with Opus 4.7, 30 of 32 with Opus 5.5 and 24 of 32 with gemma-4-31B. No note on a body line was taken for a note on the graph. **The writing is a handwriting-style font, not real handwriting.** **Decision:** a plan note prints its Operations graph, a note beside a box is proposed as a memo on that operation's note, and a note beside an arrow as a memo on that arrow. Every row can be re-aimed before adding.

## How I measured it

| | |
|---|---|
| Plans | Two plan notes printed from Graphium. (1) 7 operations, one of them without an operation note, with a merge (Preheat and Second rise both lead to Bake). (2) 6 operations, with a branch and a merge |
| Writing | Handwriting-style fonts laid over the real print output (the body page and the Operations page), then turned into photo-like images (keystone, about 2 to 3.5 degrees of rotation, a shadow on one side, light blur, JPEG). Two layouts: smaller with a slight tilt, or larger with a stronger tilt and a different color mix, with two arrow notes on the other side of their arrow. 8 photos in all |
| Notes | 12 for plan (1) and 10 for plan (2), per layout: 9 beside or inside a box (in total over both plans), 8 beside an arrow (2 written away from the arrow and pointing at it with a line), 2 beside body lines, 3 in margins |
| Reading | Graphium's `POST /api/paper-notes/read`, with the body outline, the list of operation boxes and the list of arrows between them. Claude Opus 5.5, Claude Opus 4.7 and gemma-4-31B (through a hosted service), twice each, so 88 notes per model |
| Scoring | Each written note is paired with the output item that shares the most characters. A box note is right when it names that operation and no arrow. An arrow note is right when it names that pair of operations |

## Results

| Model | Notes found | Beside a box → that operation | Beside an arrow → that arrow | Given to an operation instead | No target | Body lines | Margins |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.5 | 88 of 88 | 36 of 36 | 30 of 32 | 2 | 0 | 8 of 8 | 12 of 12 |
| Claude Opus 4.7 | 88 of 88 | 36 of 36 | 32 of 32 | 0 | 0 | 8 of 8 | 12 of 12 |
| gemma-4-31B | 82 of 88 | 32 of 36 | 24 of 32 | 6 | 2 | 8 of 8 | 10 of 12 |

- Opus 5.5's 2 misses were the same note in the same layout: "20 min ahead" beside the arrow from Preheat to Bake, written just under another note that sat below the Preheat box. It gave the note to Preheat.
- gemma-4-31B missed 6 notes: the note below the Preheat box (4 times) and a note in the top margin (2 times). Of its 8 arrow misses, 6 went to an operation at one end of the arrow and 2 had no target. None went to another arrow.
- Numbers: Claude read all 60 numbers in the notes it found correctly. gemma-4-31B read 50 of 54 (38 as 32, 11.2 as 1.2).
- One photo took 1.5 to 18 seconds. The input was about 6,400 tokens with Claude and about 2,200 with gemma-4-31B.

### What went wrong on the way

- **Two rounds were thrown away.** In the first, notes beside the boxes at the paper's left and right edges ran off the paper. In the second, the plan note had been changed by a check I ran through the app (a note added to its body), so one note appeared twice on the printout. I fixed both and measured again; the table above is the third round.

## What I learned

- **Operation boxes behave like step boxes.** Every model found the box a note was next to, when it found the note.
- **A note squeezed between a box and an arrow can go either way.** The only Claude misses were a note written just under another note below a box, next to an arrow. The checking list lets you move it to the arrow.
- **A missed note does not show in the list.** gemma-4-31B missed one note below a box every time it appeared in that place. Comparing the list with the photo cannot be skipped.

## What this measurement decided

- **A plan note with connected operations prints its Operations graph**, one page, with room to write. It is chosen before the step diagram.
- **A note beside an operation's box becomes a memo on that operation's note.** A row without an operation note, or whose note is trashed, archived, not found or not an ordinary note, falls back to a memo on the plan's table. A note beside an arrow becomes a memo on that arrow, the same memo you can write by clicking a line in the **Operations** tab.
- **The checking list stays, and memos can be re-aimed** at any operation or any arrow before adding, because a note between a box and an arrow can be read either way.
- **Operation boxes show a count of the memos on their note**, so what came back from paper is visible on the graph.

## Limits

- The writing is a handwriting-style font. Real handwriting has not been measured.
- Two plan notes only. Crowded graphs, graphs with several tables (bands), and operations that share a name were not measured.
- Saving was checked through the app with two photos only, one per plan (Claude Opus 5.5). With the first: 9 memos went to the operation notes, the plan's table and the arrows, one note went into the body as a paragraph, and the blocks already in the plan did not change. With the second: 8 memos.
- Writing beside an operation's output box was not measured: the sample operation notes had no outputs, so no output boxes were printed. Output boxes appear on the printout only when the app has built its operation index (opening the **Operations** tab does it).
- The desktop app was not checked with a printed page.
