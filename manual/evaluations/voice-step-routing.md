# If I say where each record goes while I work, can an AI sort it into the right steps afterwards? <Badge type="info" text="Measured 2026-12-02 · v0.183" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

**Question.** Some work leaves no hand free, such as work with gloves on. Suppose I only record by voice while I work, and sort the transcript into the steps of the plan afterwards. Does that hold up? If the voice says "Step 3, ...", "To the firing step, ..." or "Next", can the records still land in the right steps despite mishearings and noise? Is an AI needed for the sorting, or do rules alone do it?

**Short answer.** It looks workable. With an 8-step bread plan and 17 records, Claude (Sonnet and Opus 5.5) put all 17 in the right step in 5 of 6 recordings, and 16 in the other. gpt-oss-120b got 15 to 16, and Haiku, measured on 2 recordings, got 17 and 15. Simple rules alone (an exact title match, "Step N", "next") got 10 to 14 of 17. What is left to worry about is the content, more than the step: with strong noise a number is heard as a different value ("10:05" became "15 minutes"), and you cannot tell from the text alone. **Decision:** sort with an AI, not with rules. The checking list offers a button to listen again and the text as heard. A row the AI could not decide is not added until a step is chosen. Things that are not records (cues, self-talk) are left out, but can be put back.

## How I measured it

| | |
|---|---|
| Plan | An 8-step bread plan, with two similar names ("first rise" and "second rise") |
| Script | The script has 24 utterances (the transcripts split into 24 to 25 lines, because some recordings got a closing "thank you" added). 17 records (3 naming a step by number, 4 by title, 8 naming nothing, 1 adding to an earlier step, 1 with an instruction that cannot be decided), 6 cues to move on, 1 piece of self-talk |
| Speech | Read aloud by two of macOS's Japanese voices (`say`, Kyoko and Reed) with 1.5 seconds of silence between utterances, as one recording each. **This is synthesized speech, not a person.** I also made versions with pink noise mixed in at 10 dB and 0 dB signal-to-noise (the voice level was measured with the silence included, so the ratio is a rough guide) |
| Transcription | `whisper-cli` (whisper.cpp) with the large-v3-turbo q5_0 that Graphium uses, language Japanese. Without a hint, and with one (the step titles plus "memo" and "next", space-separated) |
| Sorting (first measurement) | rule: rules only ("Step N", an exact title match, "next"). sonnet / haiku: Claude Code subagents given the instructions and one transcript only (the answer key was not shown). sonnet ran 6 conditions with the hint, haiku 2 |
| Sorting (product route) | The same 6 transcripts (with the hint) sent through Graphium's `POST /api/meeting/route-steps` with real models. The instructions were rewritten in English with examples of Japanese cues |
| Scoring | Each of the 17 scripted records is paired with the output item that shares the most characters, and I count whether the step is right. "Numbers and words" counts how many of the 20 numbers and words in the script remain in that item |

## Results

The first measurement. Step matches (of 17).

| Recording | rule | sonnet | haiku | Numbers and words (sonnet's items, of 20) |
|---|---|---|---|---|
| Kyoko, no noise | 11 | 17 | 17 | 20 |
| Kyoko, SN 10 dB | 11 | 17 | — | 20 |
| Kyoko, SN 0 dB | 10 | 17 | — | 18 |
| Reed, no noise | 11 | 17 | — | 20 |
| Reed, SN 10 dB | 10 | 17 | — | 18 |
| Reed, SN 0 dB | 14 | 16 | 15 | 17 |

The rule figures are for the transcripts with the hint. Without it they were 10 to 13, no different.

- The number of cues, self-talk and boilerplate the transcription invented (a closing "thank you", a repeated line of self-talk) that stayed as records was 0 with the AI and 1 to 3 with rules.
- For the instruction that cannot be decided ("to the rise step"), the AI chose "no step" in every condition.

The re-measurement through the product's route (same day). Step matches (of 17).

| Recording | Claude Opus 5.5 | gpt-oss-120b |
|---|---|---|
| Kyoko, no noise | 17 | 16 |
| Kyoko, SN 10 dB | 17 | 16 |
| Kyoko, SN 0 dB | 17 | 16 |
| Reed, no noise | 17 | 16 |
| Reed, SN 10 dB | 17 | 15 |
| Reed, SN 0 dB | 16 | 15 |

- Things that are not records but stayed as records: 0 for both. Records that went missing: 0.
- Claude Opus 5.5's one miss was a mishearing of "knead" as "stop", and it chose **no step**. It did not put the record in a wrong step.
- gpt-oss-120b put the undecidable instruction ("to the rise step") into the current step in 3 of 6 recordings, and put the rows where "firing" was misheard as other words into the previous step in 3 recordings. A weaker model has a harder time keeping to "no step".
- One run took 13 to 17 seconds for a recording from the 24-utterance script.

### Examples of mishearings

The script is Japanese, so the words below are shown in English with the Japanese in parentheses where the sound matters.

| Script | Transcript | Effect |
|---|---|---|
| "To the first rise" (一次発酵のところに) | 数字発酵 / かずじ発酵 / 一時発酵 | rule misses it. The AI put it in 3 from the content and what came before and after |
| "The firing temperature" (焼成の温度を) | 小生の / 調整の / 小声の | Claude Sonnet and Opus 5.5 put it in 7. Haiku (on one noisy recording) and gpt-oss-120b (on 3 recordings) put it in the previous step (6) |
| "Moving on to the second rise" (二次発酵に移ります) | 2次発酵に移ります | rule missed the cue because of the different notation, and every later "no step named" record shifted (4 of 8) |
| "Adding to the kneading step" (こねるところに追記) | 止めるところについき (Reed, 0 dB) | sonnet put it in 8 (wrong). haiku chose "no step" |
| "Start at 10:05" (開始は 10 時 5 分) | 開始は 15 分 (Reed, 0 dB) | The step is right, the value is not |
| "Divide into 6 pieces" (6 個に分割) | ロットに分割 / ロッドに分割 | Same |
| "Knead for 15 minutes" (こね時間は 15 分) | 時間は 10 度分 (Reed, 0 dB) | Same |

## What I learned

- **Saying where each record goes makes the sorting workable, as far as I can tell.** Even with mishearings, there are only 8 candidates, so the AI could work out the step from the content.
- **Simple rules are not enough.** What I measured were simple rules (an exact title match, "Step N", "next"). They broke on misheard names and on notation (二次 / 2次), and missing one cue shifted everything after it. A notation difference could be fixed by normalizing the text, but a mishearing (一次発酵 → 数字発酵, 焼成 → 小生) cannot be caught by rules.
- **What is left to worry about is the content, more than the step.** With strong noise a number becomes a different value (10:05 → 15 minutes), and the text alone does not show it. I need to be able to replay each item's audio, and a step where a person checks after the work.
- **When a mishearing turns a title into another word, the AI can put the record in a different step.** When "knead" became "stop", sonnet put it in 8. An instruction to decide nothing when unsure did not prevent it.

## What this measurement decided

- **Sort with an AI, not with simple rules.** Simple rules got 10 to 14 of 17 because of mishearings and notation differences, and missing one cue shifted everything after it.
- **The checking list offers replay and the text as heard.** A misheard number cannot be noticed from the text, so each row has a time button that plays from the utterance, and the text as heard is shown under the text to add.
- **A row the AI could not decide is not added until a step is chosen.** The list can stop only the rows the model answered "no step" for. gpt-oss-120b put the undecidable instruction into the current step in 3 of 6 recordings. That is why the list is built so that you see every row before anything goes in.
- **What is not a record (cues, self-talk) is left out, but can be put back.** The left-out items are gathered under the list, and **Add** puts one back.

## Limits

- Two synthesized voices, one script and one run per condition. A difference of 1 or 2 is within the noise.
- No real voices, hesitations, corrections, long silences or machines running at the same time. The noise is pink noise, not the sound of a real workplace.
- The audio did not go through a phone microphone or compression (AAC / Opus). I used whisper-cli as it is, not the app's transcription (which has silence splitting and protection against invented text).
- The subject is bread making. Words whose sound and spelling do not line up well, such as chemical formulas and instrument names, are not in it (another measurement, [Hints for voice input](/evaluations/voice-input-hints), shows that these are weak).
- In the first measurement the sorter was Claude (Sonnet / Haiku) as subagents. Through the product's route I measured Claude Opus 5.5 and gpt-oss-120b; I have not measured the other models people connect.
- Recordings over 10 minutes, plans with dozens of steps, and filling in table cells were not tried.

## What to check next

- Record a person's voice on a phone and score the same way on a transcript that went through the app's path (phone → inbox → transcription)
- How well steps named by title are matched in a plan full of technical terms (an experiment protocol)
- Ways to reduce misheard numbers (a fixed way of saying them, such as "temperature, two-one-zero", and reading them back), and ways to make them noticeable (replaying the audio)
