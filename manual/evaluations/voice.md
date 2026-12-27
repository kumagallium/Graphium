# Voice input and voice notes <Badge type="info" text="Updated 2026-12-27" />

Writing by voice, sorting a recording into steps, and summarizing a meeting. This page puts these three behaviors, and why I decided on them, in one place. Each time I measure again, I rewrite this page. What I changed, and when, is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Features</b> Write by voice, hints for voice input, sorting a recording, voice note summaries</span>
<span><b>Scope</b> Recordings in synthesized speech, sentences written by hand, made-up transcripts, and the transcript of one real voice note</span>
<span><b>As of</b> Latest measurement 2026-12-26 (v0.234.5)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**AI tidies what you say, but mistakes remain.** So Graphium keeps the sentence you said, lets you put it back, and lets you check before anything goes in. Meeting summaries got better when I changed how the AI is asked.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

On 16 records written by hand and run 3 times each, records kept in the note went from 44 to 47 of 48 with the changed instructions (`gpt-oss-120b`). In exchange, questions sent to the chat went down from 30 to 27 of 30. The key points found in meeting summaries went from .49 to .61 with the changes to the instructions and to the reading of replies (made-up transcripts, average of 6 models).

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

I have not measured writing by voice, the voice hints or sorting a recording with a person’s voice. The noise of a real workplace is not in them either. Meeting summaries are still weak on long, tangled inputs.

</div>
</div>

Scores for Clean up and summaries by model are in [Choosing a model](/evaluations/choosing-a-model#by-task).

## Write by voice {#writing}

**How it works now.** What you say is turned into text on your computer. With an AI model connected, the AI fixes mishearings and reshapes the text into the form you asked for (bullets, numbers, a table, a heading). How to use it is in [Write by voice](/voice-notes#write-by-voice).

<figure class="lv-fig">
<svg viewBox="0 0 680 328" role="img" aria-label="A spoken sentence is turned into text on the computer, and the AI judges each sentence. Dictation is written with mishearings fixed, a request to reshape changes the form of what you just wrote, and a question or request to the AI, or a request to change existing records, goes to the chat as spoken.">
<rect class="lv-band-c" x="220" y="12" width="240" height="36" rx="6"/>
<rect class="lv-band-c" x="220" y="72" width="240" height="36" rx="6"/>
<rect class="lv-band-c" x="220" y="132" width="240" height="36" rx="6"/>
<rect class="lv-band-a" x="12" y="220" width="208" height="92" rx="6"/>
<rect class="lv-band-a" x="236" y="220" width="208" height="92" rx="6"/>
<rect class="lv-band-b" x="460" y="220" width="208" height="92" rx="6"/>
<g class="lv-c">
<line x1="340" y1="52" x2="340" y2="68"/><line x1="340" y1="112" x2="340" y2="128"/><line x1="340" y1="174" x2="116" y2="214"/><line x1="340" y1="174" x2="340" y2="214"/><line x1="340" y1="174" x2="564" y2="214"/>
</g>
<text class="lv-t" x="340" y="35" text-anchor="middle">One spoken sentence</text>
<text class="lv-t" x="340" y="95" text-anchor="middle">Turned into text on device</text>
<text class="lv-t" x="340" y="155" text-anchor="middle">AI judges each sentence</text>
<text class="lv-t lv-t-strong" x="116" y="248" text-anchor="middle">Dictation</text>
<text class="lv-t" x="116" y="274" text-anchor="middle">Written, mishearings fixed</text>
<text class="lv-t lv-t-strong" x="340" y="248" text-anchor="middle">Request to reshape</text>
<text class="lv-t" x="340" y="274" text-anchor="middle">Reshapes what you wrote</text>
<text class="lv-t lv-t-strong" x="564" y="248" text-anchor="middle">Question/request to AI</text>
<text class="lv-t" x="564" y="274" text-anchor="middle">To the chat, as spoken</text>
<text class="lv-t" x="564" y="298" text-anchor="middle">Edits to records too</text>
</svg>
<figcaption>Figure 1: Where a spoken sentence goes with an AI connected. There are also cues such as “next”. Without an AI connected, what was heard goes in as it is.</figcaption>
</figure>

**The numbers that decided it.** A script of 24 utterances. The utterances are transcripts of synthesized speech, or output from the sorting measurement (synthesized speech). There are 8 requests.

| What I looked at | `Claude Opus 5.5` | `gpt-oss-120b` |
|---|---|---|
| Dictation told apart from requests (all 3 runs) | 24/24 | 24/24 |
| Mishearings fixed (of 18 words; after adding the mechanical checks, 2 runs each) | 16–17 | 14 |
| Numbers that did not change (of 17, all 3 runs) | 17 | 17 |

- No value that was not said was made up (one check, all 3 runs).
- The wait was 1.5 to 2.5 seconds at the median. In the later measurement with 58 utterances, it was 0.8 to 1.7 seconds with 3 models.

**What to watch for.**

- **Mishearings remain.** A misheard time (“10:05” heard as “15 minutes”) stays as it was.
- A request to reshape is only an imperative addressed to the note. A question or request to the AI goes to the chat. A report is dictation, and when in doubt it is dictation.
- A sentence whose numbers changed, and a table with values not in the record, are dropped by mechanical checks that do not rely on the instructions. Paragraphs you edited by hand are not reshaped.
- The wait for the AI is cut off at 20 seconds.

## Telling a question to the AI from a record {#ask}

**How it works now.** A question or request to the AI goes to the note’s chat as you said it, even without addressing it as “Hey AI, …”. A request to change records that already exist, such as “Change step 2’s temperature to 210 degrees”, also goes to the chat. Voice does not change the note directly.

A line stays where the sent sentence was, and you can put what you said back in the note from it. What was already sent to the chat does not come back. Speech longer than 30 seconds from while an iPad’s screen was off is not judged, and is always written to the note.

**The numbers that decided it.** I changed the instructions so that steps phrased as polite requests and questions to oneself count as records. These are results on sentences written by hand, 3 runs each with `gpt-oss-120b`.

| Set of sentences | Records kept in the note (before → after) | Questions sent to the chat (before → after) |
|---|---|---|
| Written after the instructions were final (16 records, 10 questions) | 44/48 → 47/48 | 30/30 → 27/30 |
| Set A, seen while changing them (24 records, 12 questions) | 66/72 → 70/72 | 29/36 → 29/36 |
| Set B, seen while changing them (20 records, 10 questions) | 53/60 → 60/60 | 29/30 → 27/30 |

- With the changed instructions, I ran `Claude Opus 5.5` and `gemma-4-31B-it` once each on set B and the set written after the instructions were final. All 36 records stayed, and all 20 questions were sent. I did not run the earlier instructions on these sets.
- A record disappearing from the note is worse, so I use the changed instructions. When a question stays as a sentence, addressing the AI (“Hey AI, …”) sends it for sure.

**What to watch for.**

- **Mistakes do not go away.** Even after the change, with `gpt-oss-120b`, “please take a photo and paste it here” was sent to the chat in 2 runs of 3.
- Some models send a question-shaped murmur. “I wonder if I can undo it” was sent both times with `gpt-oss-120b`, even with the changed instructions.
- Replies to a suggestion, such as 採用して (“apply it”) and やめて (“stop”), are not judged by the AI. Only the fixed phrases work.

## Hints for transcription and short replies {#hearing}

**How it works now.** Voice input passes the Latin-script terms in note titles and headings to the transcription, ranked by how many notes use them and separated by spaces. The **Frequent terms** setting is added at the end. When writing by voice, step titles that are not numbers are also passed, at the start. Number-only titles (“Step 2”, “Step 3”) are not passed.

### Hints fix chemical formulas and acronyms {#terms}

I ran 24 recordings, read by 2 synthesized voices, through the same transcription engine as the app (large-v3-turbo).

| Hint | Latin-script words (of 26) | Japanese words (of 26) |
|---|---|---|
| None | 7 | 8 |
| Latin-script terms from the notes, space-separated | 15 | 9 |
| The exact expected words (upper bound) | 15 | 18 |

- **Japanese technical words are not fixed.** The words picked by frequency were mostly common ones. Add words that come out in hiragana to **Frequent terms**.
- A chemical formula that appears in only a few notes is not in the hint (the hint holds about 25 terms).
- A hint of Latin-script terms only can make Japanese phrases or katakana words come out in romaji. Counted by eye, this happened in at least 3 of 24 recordings.

### Short reply words {#reply}

While a suggestion card is shown, you reply with a short word such as 採用して (“apply it”). I had 4 synthesized voices read 14 candidate reply words (56 recordings), and transcribed them with different hints.

<figure class="lv-fig">
<svg viewBox="0 0 680 190" role="img" aria-label="Recordings out of 56 that were heard correctly. 17 with number-only titles as hints, 33 with no hint, and 35 with titles that are not numbers.">
<g class="lv-grid">
<line x1="200" y1="24" x2="200" y2="148"/><line x1="300" y1="24" x2="300" y2="148"/><line x1="400" y1="24" x2="400" y2="148"/><line x1="500" y1="24" x2="500" y2="148"/><line x1="600" y1="24" x2="600" y2="148"/>
</g>
<text class="lv-t" x="188" y="49" text-anchor="end">Number-only titles</text>
<text class="lv-t" x="188" y="89" text-anchor="end">No hint</text>
<text class="lv-t" x="188" y="129" text-anchor="end">Non-number titles</text>
<g class="lv-c"><line x1="200" y1="44" x2="321" y2="44"/><circle cx="321" cy="44" r="6"/><text class="lv-t lv-num" x="334" y="49">17</text></g>
<g class="lv-a"><line x1="200" y1="84" x2="436" y2="84"/><circle cx="436" cy="84" r="6"/><text class="lv-t lv-num" x="449" y="89">33</text></g>
<g class="lv-a"><line x1="200" y1="124" x2="450" y2="124"/><circle cx="450" cy="124" r="6"/><text class="lv-t lv-num" x="463" y="129">35</text></g>
<g class="lv-axis">
<text x="200" y="168" text-anchor="middle">0</text><text x="300" y="168" text-anchor="middle">14</text><text x="400" y="168" text-anchor="middle">28</text><text x="500" y="168" text-anchor="middle">42</text><text x="600" y="168" text-anchor="middle">56</text>
</g>
</svg>
<figcaption>Figure 2: Recordings heard correctly (of 56). With number-only titles, more than 30 recordings came back as a sentence that only repeated the hint, and what was said was gone. With titles that are not numbers, the same happened in 5 recordings.</figcaption>
</figure>

::: details See the counts word by word

For each word, over the 8 recordings with no hint and with non-number titles:

| Word | Heard correctly (of 8) |
|---|---|
| 採用して, 適用して, 確定して, それで決定, やめて | 8 |
| 却下 | 5 |
| 反映して, 見送り | 4 |
| 入れて, 入れないで | 2 |

:::

- The notice says 採用して. 適用して, 確定して and それで決定 also count as replies.
- Mishearings of 反映して (such as 判例して) are accepted as a reply.
- A sentence that only repeats step titles two or more times is dropped. It is not written as a sentence and not taken as a signal, so say it again.

## Sorting a voice recording into steps {#route}

**How it works now.** An AI sorts the transcript of your recording into steps, utterance by utterance. You check the list, then press **Add to note**. How to use it is in [Sorting a voice recording into steps](/voice-notes#route-to-steps).

**The numbers that decided it.** I had synthesized speech read a script for an 8-step bread plan with 17 records, and measured from the transcript of the recording. 6 recordings, with no noise and with pink noise mixed in.

| How it was sorted | Step matches (of 17) |
|---|---|
| `Claude Opus 5.5` (product route) | 16–17 |
| `gpt-oss-120b` (product route) | 15–16 |
| Simple rules (exact title match, “Step N”, “next”) | 10–14 |

Simple rules broke on misheard names and on differences in notation (二次 / 2次). Missing one cue shifted everything after it. So an AI does the sorting.

**What to watch for.** Each of these is a reason the checking list is needed.

- **With strong noise, a number becomes a different value.** “10:05” became “15 minutes”. The text alone does not show it, so you can replay with the time button. The text as heard is also shown below.
- A row the AI could not decide cannot be added until you choose a step or **Leave out**.
- `gpt-oss-120b` put the undecidable instruction (“to the rise step”) into the current step in 3 of 6 recordings. Look at every row in the list.
- Cues and self-talk are left out. **Add** puts them back.

## Meeting summaries {#summary}

**How it works now.** Press **Summarize** to get an overview, what was discussed (by topic), decisions, to-dos and open questions. The number of topics is at most one per 6 minutes of recording (2 to 12). The AI is asked not to reword names, numbers and units. For matters that changed partway or were said indirectly, it first writes short working notes, and then writes the final value, owner and due date (from v0.234.7; the working notes are not shown on screen).

### The shortness came from how I asked {#shape}

Measured on the transcript of one real voice note (56 minutes, 16,504 characters), each condition once.

- Asked only for decisions, to-dos and open questions, even `claude-opus-5-5` gave 13 items. Explanations and answers to questions in the talk came out of neither model.
- Adding an overview and a summary per topic fixed it. But when the number of topics was asked for in a sentence, “one per 5 to 10 minutes”, `gpt-oss-120b` split the recording into 21 topics.
- When I worked out an upper limit from the length of the recording, passed it, and added 3 rules, both gave 10 topics.
- After the 11-30 change, differences between the models remained. `gpt-oss-120b` left out two topics from the later part and tended to write an explanation as “agreed”.
- Summarizing another recording (88 minutes, made from the clean copy) with `gemma-4-31B` left the topics empty, so replies with the sources inside the sentence are now read too.

### I changed the instructions so corrections are followed {#corrections}

I ran 24 made-up meeting transcripts through 6 models, before and after the change. An AI did the scoring. The changed side also has a fix that reads replies with one extra closing bracket. The differences below include its effect.

<figure class="lv-fig">
<svg viewBox="0 0 680 230" role="img" aria-label="Share of key points found in meeting summaries. Overall from .49 to .61, easy level from .87 to .91, hard level from .31 to .50, hardest level from .27 to .43.">
<g class="lv-grid">
<line x1="170" y1="24" x2="170" y2="188"/><line x1="282" y1="24" x2="282" y2="188"/><line x1="395" y1="24" x2="395" y2="188"/><line x1="508" y1="24" x2="508" y2="188"/><line x1="620" y1="24" x2="620" y2="188"/>
</g>
<text class="lv-t lv-t-strong" x="156" y="51" text-anchor="end">Overall</text>
<text class="lv-t" x="156" y="91" text-anchor="end">Easy</text>
<text class="lv-t" x="156" y="131" text-anchor="end">Hard</text>
<text class="lv-t" x="156" y="171" text-anchor="end">Hardest</text>
<g class="lv-c"><line x1="391" y1="46" x2="445" y2="46"/><line x1="562" y1="86" x2="580" y2="86"/><line x1="310" y1="126" x2="395" y2="126"/><line x1="292" y1="166" x2="364" y2="166"/><circle cx="391" cy="46" r="6"/><circle cx="562" cy="86" r="6"/><circle cx="310" cy="126" r="6"/><circle cx="292" cy="166" r="6"/></g>
<g class="lv-a"><circle cx="445" cy="46" r="6"/><circle cx="580" cy="86" r="6"/><circle cx="395" cy="126" r="6"/><circle cx="364" cy="166" r="6"/></g>
<text class="lv-t lv-num" x="458" y="51">.49 → .61</text>
<text class="lv-t lv-num" x="593" y="91">.87 → .91</text>
<text class="lv-t lv-num" x="408" y="131">.31 → .50</text>
<text class="lv-t lv-num" x="377" y="171">.27 → .43</text>
<g class="lv-axis">
<text x="170" y="208" text-anchor="middle">0</text><text x="282" y="208" text-anchor="middle">.25</text><text x="395" y="208" text-anchor="middle">.50</text><text x="508" y="208" text-anchor="middle">.75</text><text x="620" y="208" text-anchor="middle">1.0</text>
</g>
</svg>
<figcaption>Figure 3: Share of key points found in meeting summaries. Grey dots are before the change, green dots after.</figcaption>
</figure>

- The overall difference was +.13 (95% interval .08 to .17). The share of wrong sentences stayed at .16.
- Reported measurement results in particular were found more often (.39 → .69).
- `gpt-oss-120b` stayed at .32.
- On [other inputs (7 models)](/evaluations/hosted-models-differences#remeasured), whose outputs I had read before the change, the average share of key points found across the 7 models went from .47 to .56.

**What to watch for.**

- **At the hardest level, even after the change only about 4 in 10 key points are found.**
- When a long meeting was split, the share of corrections crossing a split that were written with the final value went from .59 to .74 (8 meetings). About 1 in 4 still keeps the earlier value or is missing. The program’s score stayed at .21 and did not agree with this value.

::: details See the scores by model, and the counts for the 56-minute recording

Share of key points found (made-up transcripts, 24 items).

| Model | Before → after |
|---|---|
| `DeepSeek-V4.1-Flash` | .50 → .71 |
| `GLM-5.3-Flash` | .59 → .80 |
| `Kimi-K2.7-Code` | .56 → .72 |
| `gemma-4-31B-it` | .52 → .62 |
| `Qwen3.6-35B-A3B` | .43 → .50 |
| `gpt-oss-120b` | .32 → .32 |

`Kimi`’s timeouts went from 5 to 2 of 24. How busy the service is also affects timeouts.

Counts for the 56-minute recording (each condition once).

| How it was asked | Model | Topics | Points | Decisions | To-dos | Open questions |
|---|---|---|---|---|---|---|
| Extraction only | `gpt-oss-120b` | — | — | 1 | 5 | 7 |
| Extraction only | `claude-opus-5-5` | — | — | 0 | 4 | 9 |
| Topic count asked in a sentence | `gpt-oss-120b` | 21 | 43 | 3 | 4 | 5 |
| Topic count asked in a sentence | `claude-opus-5-5` | 9 | 31 | 0 | 2 | 5 |
| Upper limit passed (the form adopted on 11-30) | `gpt-oss-120b` | 10 | 25 | 3 | 2 | 4 |
| Upper limit passed (the form adopted on 11-30) | `claude-opus-5-5` | 10 | 35 | 0 | 3 | 5 |

:::

## What I tried and did not adopt {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Also picking Japanese words from the notes as hints for voice input | Frequent words did not help (8 → 9 of 26 words). Words sharing characters with a misheard word were mostly unrelated | [Hints for voice input](/evaluations/voice-input-hints) |
| Passing number-only step titles to the transcription as hints | 17 of 56 recordings were heard correctly (33 with no hint) | [Hearing short replies](/evaluations/voice-reply-hearing) |
| Adding the reply words to the hint | It did not help in a measurement of 25 runs that I stopped partway | [Hearing short replies](/evaluations/voice-reply-hearing) |
| Telling dictation from requests with the first version of the instructions | `gpt-oss-120b` took reports of work for requests, and with the design at that time the sentence you said disappeared (21 of 24 told apart) | [Dictation and requests](/evaluations/voice-writing-turn) |
| Sorting into steps with simple rules alone | It got only 10 to 14 of 17. Missing one cue shifted everything after it | [Sorting into steps](/evaluations/voice-step-routing) |
| Asking for a rough number of summary topics in a sentence | `gpt-oss-120b` split the 56-minute recording into 21 topics | [Short voice-note summaries](/evaluations/voice-note-summary-shape) |

## How I measured, and the limits {#method}

| What | Measured from | Runs and scoring |
|---|---|---|
| Dictation and requests | Transcripts of synthesized speech, and output of the sorting measurement (24 utterances) | 3 runs each |
| Questions to the AI and records | Sentences written by hand (not run through speech transcription) | 3 runs each with `gpt-oss-120b`, 1 with the other 2 models |
| Latin-script term hints | 24 recordings of synthesized speech (2 voices) | Count whether the expected words appear |
| Short replies | 56 recordings of synthesized speech (4 voices, faint pink noise) | Count whether it equals the script |
| Sorting into steps | Transcripts of 6 recordings of synthesized speech (2 voices) | 1 run per condition. Count step matches |
| Shape of the summary | Transcript of one real voice note | 1 run per condition. Checked by reading, no scoring |
| Changes to the summary instructions | 24 made-up meeting transcripts | 1 run per item. Scored by an AI |

Keep these in mind when you read:

- **Conflict of interest.** The API I used to measure the changed summary instructions is provided by my employer.
- **Writing by voice, hints, short replies and sorting were not measured with a person’s voice.** These measurements also have no hesitations, corrections, long silences or workplace noise. For telling dictation from requests, and for telling questions apart, I had not checked on a real device at the time of measuring.
- **Some measurements did not go through the app’s path.** Sorting used whisper-cli, and short replies used the transcription program as it is. Neither went through a phone microphone or compression.
- **Some conditions were not measured.** For sorting, I did not try scripts with chemical formulas or instrument names, recordings over 10 minutes, or plans with dozens of steps.
- **The counts are small.** A difference of 2 or 3 words in the hint measurement, or 1 or 2 items in the sorting measurement, is within noise.
- **For the changes to the meeting instructions, both the inputs and the judge are Claude, and no person scored anything.** Scored by a program, the value for items that contradict the correct answers went up slightly, from .62 to .66. The share of wrong sentences seen by the judge did not go up. The meeting difference also includes the reading fix.
- **The meeting inputs are not real recordings.** They are Japanese text written in the form of a transcript. They were made the same way as the ones I used while changing the instructions, so the improvement may be smaller on everyday meetings.
- **The hints were built from one person’s notes.** Only large-v3-turbo was measured. The form with **Frequent terms** at the end was not measured.

## Update history {#history}

Newest first. The inputs, counts and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-27 | I put the measurements so far together on this page | — |
| 2026-12-26 | I changed the instructions for meeting summaries (v0.234.7). Key points found went from .49 to .61 | [How I ask for summaries and merges](/evaluations/summary-and-merge-prompts) |
| 2026-12-21 | I changed the instructions so that steps for whoever does the work and questions to oneself count as records. A mark now stays where the sent sentence was (added in v0.224.3) | [Fewer records sent to the chat](/evaluations/voice-ask-mistakes) |
| 2026-12-03 | I added reply words and made the notice say 採用して. Number-only titles are no longer passed as hints (added in v0.190.0) | [Hearing short replies](/evaluations/voice-reply-hearing) |
| 2026-12-03 | Questions and requests to the AI now go to the chat without the address. At this time, all 10 requests and questions to the AI were sent in every run with all 3 models. “Undo” puts them back (added in v0.190.0) | [Telling questions without the address](/evaluations/voice-ask-routing) |
| 2026-12-03 | I adopted the second version of the instructions, and the AI now fixes mishearings and reshapes (added in v0.188.0) | [Dictation and requests](/evaluations/voice-writing-turn) |
| 2026-12-02 | I decided that an AI sorts recordings into steps (added in v0.188.0) | [Sorting into steps](/evaluations/voice-step-routing) |
| 2026-11-30 | I added an overview and a summary per topic, with an upper limit on the number of topics (added in v0.175.1) | [Short voice-note summaries](/evaluations/voice-note-summary-shape) |
| 2026-11-22 | The voice input hints became the Latin-script terms from note titles and headings (added in v0.156.0) | [Hints for voice input](/evaluations/voice-input-hints) |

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
