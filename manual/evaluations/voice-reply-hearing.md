# Are short reply words heard correctly when I write by voice? <Badge type="info" text="Measured 2026-12-03 · v0.189" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**Question.** When a suggestion is on the card, I reply by voice in Japanese with a short word such as 反映して ("apply it"). On a real device, 反映してください was heard as 反礼してください and did not count as a reply. What happens in the transcription step, and does the hint given to it make a difference?

**Short answer.** With the hint that was being given (number-only step titles such as "Step 1 Step 2 Step 3"), 17 of 56 recordings were heard correctly. With no hint it was 33, and with titles that are not numbers it was 35. Over the 8 recordings with no hint and with titles that are not numbers, 採用して, 適用して, 確定して and やめて were heard 8 of 8. 入れて was heard 2 of 8 and 反映して 4 of 8. **Decision:** number-only titles are no longer given as hints, a sentence that only repeats step titles is dropped, 適用して, 確定して and それで決定 are added as replies, the notice now says 採用して, and mishearings of 反映して are accepted as a reply. This was measured with synthesized speech only, not with a person's voice.

## How I measured it

- **Recordings.** 14 candidate reply words × 4 synthesized voices (Kyoko, Reed, Flo and Grandpa from macOS) = 56 recordings. I added 0.4 seconds of silence before and after, and mixed in a little pink noise. No sound was played aloud.
- **Transcription.** The same model as the app (whisper large-v3-turbo q5_0), in Japanese, with the hint given to it changed in 3 ways.
  - **Number-only titles:** "Step 1 Step 2 Step 3" (the form the app gave, as in the note on the real device)
  - **No hint**
  - **Titles that are not numbers:** five step names such as "measure, knead, first rise, shape, bake"
- **Scoring.** Correct if it equals the script once punctuation and spaces are removed. The app also ignores spaces when it matches a reply.

## Results

| Hint | Heard correctly (of 56) |
|---|---|
| Number-only titles | 17 |
| No hint | 33 |
| Titles that are not numbers | 35 |

- With number-only titles, more than 30 recordings came back as a sentence that only repeated the hint, such as "Step 2 Step 2 Step 2". What was said was gone. With titles that are not numbers, 5 recordings of "put the suggestion in" and "drop the suggestion" came back in the same form ("bake bake bake").
- Word by word (8 recordings each, with no hint and with non-number titles):
  - 採用して, 適用して, 確定して, それで決定 and やめて: 8 of 8
  - それでお願いします: 4 of 4 with no hint. With non-number titles a space came between words, which still counts because the app ignores spaces
  - 入れて: 2 of 8 (heard as ゆえて or ゆうて)
  - 反映して: 4 of 8 (heard as 判例して, 反例して, 反撃して or 反眠して)
  - 入れないで: 2 of 8, 却下: 5 of 8, 見送り: 4 of 8
- I stopped one other measurement partway (25 runs). Adding the reply words to the hint did not help: 反映してください was still heard as 判例してください.

## What this measurement decided

- **Number-only step titles ("Step 2", "Step 3") are not given to the transcription as hints.**
- **A sentence that only repeats step titles two or more times is dropped.** It is not written as a sentence and not taken as a signal. What you said does not go in, so say it again.
- **Reply words.** 適用して, 確定して and それで決定 are added. The notice now says 採用して instead of 入れて.
- **Mishearings of 反映して** that appear only in the reply position (such as 判例して and 反礼して) are accepted as a reply.

## Limits

- 4 synthesized voices, 1 recording each. The noise was one kind at one strength. I did not measure with a person's voice.
- I used the transcription program on its own, not the app's transcription with its silence splitting.
- That 入れて is hard to hear may be a quirk of synthesized speech. I did not check it with a person's voice.
