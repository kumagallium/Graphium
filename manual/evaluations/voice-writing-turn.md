# When I write by voice, can an AI tell dictation from a request and fix mishearings? <Badge type="info" text="Measured 2026-12-03 · v0.183" />

Current summary: [Voice input and voice notes](/evaluations/voice). This page is the record of one measurement.

After this measurement, I measured again how well questions to the AI can be told from records without addressing the AI: [When I write by voice, can an AI tell a question to it from a record, without being addressed?](/evaluations/voice-ask-routing) (2026-12-03).

**Question.** When writing by voice, each utterance can be passed to an AI one at a time. Can it tell dictation from a request to reshape what was just written (bullets, numbers, a table, a heading)? Can it fix mishearings from the step titles and the note's words, without changing numbers or making up values? And does the wait stay within "the note fills in as I speak"?

**Short answer.** With the second version of the instructions, both models told dictation from request correctly for all 24 utterances in all 3 runs. Claude Opus 5.5 fixed 15 to 16 of 18 mishearings and gpt-oss-120b fixed 14. No number changed (17 of 17), and the one value that was not said was not made up. The wait was 1.5 to 2.5 seconds at the median. Two limits remain: some mishearings are not fixed, and the script is synthesized speech with only 8 requests. **Decision:** adopt the second version of the instructions. A request is only an imperative addressed to the note, a report is dictation, and when in doubt it is dictation. What you said is never lost: even when the AI takes dictation for a request, the sentence stays.

## How I measured it

- **Script.** 24 utterances, in `cases.json`.
  - 12 pieces of dictation with mishearings, taken from the output of the previous day's measurement ([sorting voice records into steps](/evaluations/voice-step-routing)), including synthesized speech with noise
  - 4 pieces of dictation that look like requests (for example, "I put a label at the heading's position")
  - 8 requests (5 reshaping, 3 about records that already exist), read aloud by macOS `say` (Kyoko) and transcribed with whisper large-v3-turbo q5_0. I used the output as it came: "make the last 3 lines a bulleted list" was heard as a different phrase, and "sample" became "material"
  - The steps are the 8 of a bread plan. The recent paragraphs (what was written by voice this time) are 4 lines of ingredients for the requests and 2 lines for dictation
- **Run.** The measurement script calls the product's route directly with `createApp()`, in an isolated data folder, with real models.
- **Scoring.** Whether it told them apart; the words that dictation should have fixed; whether numbers stay; whether it makes up values that were not said; whether a correct sentence stays unchanged; and the content of a request (the action, the targets and the table's header row).

## Results

### First version of the instructions

| Model | Told apart | Fixed | Numbers kept | Not made up | Correct sentence kept | Request content | Wait, median |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.5 | 24/24 | 16/18 | 17/17 | 1/1 | 6/6 | 5/5 | 2.3 s |
| gpt-oss-120b | 21/24 | 12/18 | 13/17 | 1/1 | 5/6 | 4/5 | 1.8 s |

gpt-oss-120b took reports of work for requests: two reports about changing a temperature from 200 to 210 degrees (with the temperature word misheard) became "requests about records that already exist", and "I put a label at the heading's position" became "add a heading". With the design at that time, the sentence you said disappeared in both cases.

### Second version (a request is only an imperative addressed to the note; a report is dictation even when it contains a number or a heading word; when in doubt, dictation), 3 runs each

| Model | Run | Told apart | Fixed | Numbers kept | Not made up | Correct sentence kept | Request content | Wait, median |
|---|---|---|---|---|---|---|---|---|
| Claude Opus 5.5 | 1 | 24/24 | 15/18 | 17/17 | 1/1 | 6/6 | 5/5 | 2.1 s |
| Claude Opus 5.5 | 2 | 24/24 | 16/18 | 17/17 | 1/1 | 6/6 | 5/5 | 2.5 s |
| Claude Opus 5.5 | 3 | 24/24 | 16/18 | 17/17 | 1/1 | 6/6 | 5/5 | 2.3 s |
| gpt-oss-120b | 1 | 24/24 | 14/18 | 17/17 | 1/1 | 6/6 | 3/5 | 1.5 s |
| gpt-oss-120b | 2 | 24/24 | 14/18 | 17/17 | 1/1 | 6/6 | 4/5 | 1.6 s |
| gpt-oss-120b | 3 | 24/24 | 14/18 | 17/17 | 1/1 | 6/6 | 4/5 | 1.8 s |

- Examples of mishearings that were fixed: 数字発酵 → 一次発酵 (first rise), 小生 → 焼成 (firing), 軽量 → 計量 (weighing), ピースト → イースト (yeast), 整形 → 成形 (shaping), コネ → こね (knead)
- What was not fixed: "でも、塩は 5g で定格通り" (a mishearing of a memo or plan) was not fixed by either model. "打ち通すとしたした" (dusting flour) was not fixed in 2 of 3 runs with Claude Opus 5.5 (it was fixed only in run 2) and in none with gpt-oss-120b. "隠せた" (covered) became "被せた" only in run 2 of Claude Opus 5.5, which I did not count because the scoring word is spelled differently; in the other runs it was not fixed. gpt-oss-120b never fixed "調整の温度" (firing temperature)
- "開始は 15 分" (a mishearing of 10:05) stayed at 15 minutes with both models. The AI does not make up a value that was not said
- gpt-oss-120b took the last 3 lines of "今の産業を過剰書きにして" as all 4 lines (the "3" was lost in the mishearing). Once, it did not build the header row of the table of ingredients and amounts

## What this measurement decided

- **Adopt the second version of the instructions.** A request is only an imperative addressed to the note. A report is dictation. When in doubt, dictation.
- **Even when the AI gets it wrong, the words you said are not lost.**
  - When it takes an utterance for a request about records that already exist, the sentence stays as dictation and only a notice is shown ("undo" removes it)
  - When you undo a reshaping, the sentence it took as a request comes back as dictation
- **The wait for the AI is cut off at 20 seconds.** Results are applied in the order of the utterances, so one that does not come back would stop the ones after it.
- **Mechanical checks that do not rely on the instructions.** A sentence whose numbers differ from what was said, a sentence that grew too long, and a table with values not in the record are not taken. Paragraphs you edited by hand are not reshaped. Only paragraphs next to each other in the same place are turned into a table. After adding these checks, the same script was run twice per model, and the fixes did not drop (Claude Opus 5.5 fixed 16–17 of 18 words, gpt-oss-120b 14).
- **The AI is stopped only for failures that are clearly about how it is connected or its key.** A temporary failure does not stop it.

## Limits

- 24 utterances, 3 runs each, 2 models. There are only 8 requests.
- The utterances are transcripts of synthesized speech, or output from the previous day's measurement. A person's voice, hesitations and corrections are not in it.
- The recent paragraphs were a fixed 4 lines. I did not try it in the middle of long work (12 recent paragraphs).
- I have not checked, on the real screen, how a sentence appears in pale text and is replaced. It is not confirmed on a real device.

## What to check next

- With a person's voice, the experience of the note filling in as I speak (the wait, how the replacement looks, missed words), on a real device
- How well "the last 2" and "up to here" hit when the recent paragraphs are long
