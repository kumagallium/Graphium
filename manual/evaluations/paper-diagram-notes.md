# When I write on the printed step diagram, can an AI tell which step or arrow each note is beside? <Badge type="info" text="Measured 2026-12-05 · v0.194" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**Question.** In a glove box or anywhere else a computer cannot go, I print the plan and write on it by hand. Besides the body, the printout can end with a diagram of the steps: a box per step and arrows between them. If I write next to a box or an arrow, can an AI reading a photo tell which step or which arrow the note belongs to, so that it can go back as a memo on that step or on that arrow?

**Short answer.** On samples I made, yes for boxes with all three models, and yes for arrows with Claude. Notes beside a step's box (or a material box) went to the right step 40 of 40 times with Claude Opus 5.5, Claude Opus 4.7 and gemma-4-31B. Notes beside an arrow went to the right arrow 32 of 32 times with both Claude models, but only 12 of 32 with gemma-4-31B, which mostly reported them as notes on a nearby step. No note on a body line was taken for a note on the diagram. **The writing is a handwriting-style font, not real handwriting.** **Decision:** writing on the diagram is proposed as a memo on the step or on the arrow, not as text in the body. The checking list stays, and every row can be re-aimed at any step or any arrow before adding.

## Before measuring: the old figure could not be written on

The printout used to end with a small provenance graph image. On a 7-step plan with labels, its conditions and "result of" nodes became boxes too, and the text came out about 1 mm tall. On a plan without connections it was a grid of ovals with no arrows. So nothing could be written on it. For notes whose steps are connected, the printout now ends with a one-page diagram with the same structure as the **Steps** panel, with room around the boxes. Notes without connections print as before. This measurement is on the new diagram.

## How I measured it

| | |
|---|---|
| Plans | Two plans printed from Graphium. (1) 7 steps, four material boxes and an output box, with a merge (Preheat and Second rise both lead to Bake). (2) 6 steps without labels, with a branch and a merge |
| Writing | Handwriting-style fonts laid over the real print output (the body page and the diagram page), then turned into photo-like images (keystone, about 2 to 3.5 degrees of rotation, a shadow on one side, light blur, JPEG). Two layouts: smaller and straight, or larger, slanted and on the other side of boxes and arrows. 8 photos in all |
| Notes | 24 per layout: 10 beside or inside a box (2 of them beside a material or output box), 8 beside an arrow (2 written away from the arrow and pointing at it with a line), 3 beside body lines, 3 in margins |
| Reading | Graphium's `POST /api/paper-notes/read`, with the body outline and the list of arrows between steps. Claude Opus 5.5, Claude Opus 4.7 and gemma-4-31B (through a hosted service), twice each, so 96 notes per model |
| Scoring | Each written note is paired with the output item that shares the most characters. A box note is right when it names that step and no arrow. An arrow note is right when it names that pair of steps |

## Results

| Model | Notes found | Beside a box → that step | Beside an arrow → that arrow | Another arrow | Given to a step instead | Body lines | Margins |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.5 | 96 of 96 | 40 of 40 | 32 of 32 | 0 | 0 | 12 of 12 | 12 of 12 |
| Claude Opus 4.7 | 96 of 96 | 40 of 40 | 32 of 32 | 0 | 0 | 12 of 12 | 12 of 12 |
| gemma-4-31B | 96 of 96 | 40 of 40 | 12 of 32 | 2 | 18 | 12 of 12 | 12 of 12 |

- gemma-4-31B gave 18 arrow notes to a nearby step. 5 of the 18 went to a step at neither end of the arrow. They were two notes, both on the plan with two columns of boxes.
- Its 2 "another arrow" answers were next to the merge (a note on 4 → 6 answered as 5 → 6).
- Numbers: Claude read all 72 numbers in the notes correctly. gemma-4-31B read 68 of 72 (38 as 32, 11.2 as 1.2).
- One photo took 2 to 17 seconds. The input was about 6,400 to 6,500 tokens with Claude and about 2,200 to 2,300 with gemma-4-31B.

### Paper without a diagram

The new instructions are added only when the note has a diagram. To check they do no harm, I read the earlier table samples (4 photos: 2 layouts × 2 pages, 19 notes per layout, no diagram on the paper) with and without the list of arrows, twice per model.

| Model | Arrows sent | Notes found | Right cell | Another cell | Right line (outside tables) | Proposed as a memo |
|---|---|---|---|---|---|---|
| Claude Opus 5.5 | no / yes | 76 / 76 of 76 | 36 / 36 of 36 | 0 / 0 | 40 / 40 of 40 | 0 |
| Claude Opus 4.7 | no / yes | 76 / 76 of 76 | 36 / 34 of 36 | 0 / 2 | 39 / 39 of 40 | 0 |
| gemma-4-31B | no / yes | 74 / 72 of 76 | 34 / 32 of 36 | 0 / 0 | 34 / 34 of 40 | 0 |

Claude Opus 4.7 put two values one row down in 1 of the 2 runs with arrows. In 4 more runs each way it was 0 with arrows and 0 without. I take this as run-to-run variation, but I cannot say it is zero.

### What went wrong on the way

- **The first round was thrown away.** On the plan with two columns, notes written beside the boxes at the left and right edges ran off the paper. The number 38 was read as 8 and some notes went missing because of that, not because of the reading. I moved those notes below the boxes and measured again.
- **One model dropped a whole page.** With the first version of the instructions that asked "is this note on the diagram?", Claude Opus 4.7 returned only the margin note for one diagram page and left out the 8 notes on boxes and arrows, in both runs. Adding one sentence, that only the boxes, their titles and the arrows are printed and everything else is handwriting, brought it back to 96 of 96.

## What I learned

- **Boxes are easy, arrows depend on the model.** Every model found the box a note was next to. Arrows were harder for gemma-4-31B, which mostly fell back to the nearest step.
- **A missed note does not show in the list.** The dropped page above shows how quietly that can happen. Comparing the list with the photo cannot be skipped.
- **Notes on the body page were not disturbed.** Body lines and margins stayed right with the diagram rules added.

## What this measurement decided

- **Connected notes print with the step diagram, one page, with room to write.** The old figure could not be written on.
- **Writing on the diagram becomes a memo, not body text.** A note beside a box (or a material box) is proposed as a memo on that step; a note beside an arrow, as a memo on that arrow. These are the same memos you can write from the block menu and from a line in the **Steps** panel.
- **The checking list stays, and memos can be re-aimed.** Because a weaker model gives arrow notes to steps, and a saved memo's target cannot be changed afterwards, every row lists all step memos and all arrow memos, with the one the model read marked **(as read)**.
- **Without a diagram, nothing changes.** The list of arrows is sent only when the printout has the step diagram, and without it the instructions are the same as before.

## Limits

- The writing is a handwriting-style font. Real handwriting on the diagram has not been measured.
- Two diagrams only. Crowded diagrams, diagrams large enough to be shrunk to fit one page, and steps that share a title were not measured.
- The desktop app was not checked with a printed page.
