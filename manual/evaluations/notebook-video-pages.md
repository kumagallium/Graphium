# Can notebook pages be taken from a video of turning them? <Badge type="info" text="Measured 2026-12-25 · v0.233" />

Current summary: [Photos, paper and text recognition](/evaluations/images-and-paper). This page is the record of one measurement.

**The question.** I film a paper notebook while turning it one spread at a time. Can photos of the pages be taken from that video without missing any? And are the photos sharp enough for an AI to read the numbers?

**The short answer.** From a 4K video of one lab notebook (3 min 18 s), all 25 spreads were picked up, with none missing and none repeated. The size of the video matters for reading numbers, though. With the same video shrunk to 960×540, the number of columns whose measured values agreed with the mean fell from 25 to 14 of 34. Even in 4K, some misreadings by the AI remain.

## How I measured

| | |
|---|---|
| Video | One of my lab notebooks, filmed in 4K on a phone while turning the pages. 3 min 18 s, 25 spreads. The shrunken version is the same video after it became 960×540 when attached to a chat |
| Picking up pages | No AI. One frame is looked at every 0.2 seconds, and moments with little movement and no hand are chosen. If the writing looks like the spread before it, it counts as the same spread |
| Reading | Claude Opus 5.5 transcribed 10 pages with many numbers, once from the 4K photos and once from the shrunken ones. These photos were taken out with a test script that works on the same idea, before the feature was built |
| Check | I recalculated the mean of each transcribed column, rounded it to the digits of the transcribed mean, and counted how many agreed. 34 columns in all |

## Results

### Were the pages picked up?

| Condition | Spreads picked up (of 25) |
|---|---|
| **Final version** (one frame at a time; the video is reopened when the same picture keeps coming, or when there is no answer for 10 seconds). 3 runs in the browser version, one of them with the video's answers dropped 4 times on purpose | 25, 25, 25 |
| **Final version**, 1 run in the desktop app on a Mac with the window hidden | 25 |
| An earlier version with no limit on waiting. 2 runs in the browser version on a very busy computer | 25, 25 |
| The same earlier version, 1 run in the desktop app on a Mac | Stopped at 12 and never finished |
| An earlier version that goes one frame at a time without checking for a repeated picture. 2 runs in the browser version on a busy computer | 25, 6 |
| An earlier version that mixes in fast playback, with the computer busy or the window hidden | Some runs got 25, but others ended at 15, 17 and 21, and one stopped at 11 |

- **A run that ended early looked the same as one that reached the end.** Without knowing how many spreads to expect, you would not notice the missing ones.
- With fast playback, frames were skipped while the window was hidden (confirmed for the run that ended at 17; I did not confirm the cause for 15 and 21).
- Even one frame at a time, on a busy computer the browser sometimes answered that it had moved on while it kept showing an old picture (the run that ended at 6).
- Fast playback was not faster. Both took between 1 and 1.5 minutes.

### Could the numbers be read?

| Photos | Columns whose mean agreed with the transcribed mean (of 34) |
|---|---|
| From the 4K video | 25 |
| From the video shrunk to 960×540 | 14 |

- **The shrunken video gave different numbers that still add up.** Of the 14 columns whose mean agreed, 12 had different numbers from the 4K reading. For 9 of those 12, the mean also agreed in the 4K reading. Checking the sum alone does not find such errors.
- In 4K, 9 columns still did not agree. They are a mix of misreadings by the AI, characters that look alike such as 4 and 9, and what may be slips in the notebook's own arithmetic. I did not settle the cause for each column.
- In 4K, some numbers outside the columns were misread too. They did not carry the `[?]` that marks an unreadable word.

## What I decided from this

- **The video is looked at one frame every 0.2 seconds, with no fast playback.** When the same picture keeps coming, the video is reopened and looked at again from where it stopped.
- **The photos are shown in a list before they go into your materials.** You can leave some out and add others.
- **The manual asks you to film in 4K.**
- **The photos are not read by an AI unless you ask.** Because misreadings remain, you decide whether to have them read after seeing the photos. If you have turned on **Also turn added images into text with AI** in the settings (off by default), the photos are sent to the AI like any other image you add.

## Limits

- This is one notebook, one person's handwriting and one video. The thresholds for picking up pages were also set with this video and a shrunken video of the same notebook. Other notebooks, books or ways of filming may give different results.
- When ruled lines fall in exactly the same place and there is little writing, different spreads come close to "same as before". In a sample video I made (6 spreads), every spread after the first was once marked **Same as before?**.
- The reading used one model, once per condition. The comparison of misreadings was done by Claude looking at the photos, for some of the pages only. Japanese sentences were not scored.
- The browser version was measured in WebKit, the engine behind Safari. I have not checked Chrome, Edge or Firefox, or Windows.
- I have not measured the final version on the computer at its busiest.
