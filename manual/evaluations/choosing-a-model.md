# Choosing a model <Badge type="info" text="Updated 2026-12-28" />

What happens when you run Graphium’s AI features on a given model? This page puts my measurements so far in one place. Each time I measure again, I rewrite the conclusion and the tables here. What I changed, and when, is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Models</b> Seven open models available through an API</span>
<span><b>Scope</b> 34 tasks from the app’s AI features, at three levels of difficulty</span>
<span><b>As of</b> Measured 2026-12-24 to 27 (v0.234.3, part on v0.234.5; part of the landmark on v0.234.10)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**Size does not tell you which model to choose.** On average, the seven fell into three groups. How large the difference is depends on the task. To choose, look at the rows for the tasks you use in the [table of 34 tasks](#all-tasks).

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

The 31B `gemma` was above the 120B `gpt-oss`. The gap between the upper and lower groups was small on easy inputs and large on hard ones.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

The scores show whether a task was done correctly. I have not measured how readable the results are, or how satisfying they are to use. I have not measured real recordings or handwriting either. No person scored anything. The order of the three in the upper group is not settled.

</div>
</div>

<figure class="lv-fig">
<svg viewBox="0 0 680 356" role="img" aria-label="Average rank and 95% interval of seven models. The upper group is DeepSeek, GLM and Kimi, the middle group is gemma and Qwen, and the lower group is gpt-oss and MedLLM.">
<rect class="lv-band-a" x="8" y="46" width="664" height="96" rx="6"/>
<rect class="lv-band-b" x="8" y="146" width="664" height="66" rx="6"/>
<rect class="lv-band-c" x="8" y="216" width="664" height="66" rx="6"/>
<g class="lv-grid">
<line x1="170" y1="40" x2="170" y2="290"/><line x1="250" y1="40" x2="250" y2="290"/><line x1="330" y1="40" x2="330" y2="290"/><line x1="410" y1="40" x2="410" y2="290"/><line x1="490" y1="40" x2="490" y2="290"/><line x1="570" y1="40" x2="570" y2="290"/><line x1="650" y1="40" x2="650" y2="290"/>
</g>
<text class="lv-t lv-t-strong" x="20" y="68">Upper</text>
<text class="lv-t lv-t-strong" x="20" y="168">Middle</text>
<text class="lv-t lv-t-strong" x="20" y="238">Lower</text>
<g class="lv-a">
<text class="lv-t" x="152" y="68" text-anchor="end">DeepSeek</text><line x1="210" y1="64" x2="266" y2="64"/><circle cx="238" cy="64" r="6"/><text class="lv-t lv-num" x="276" y="68">1.85</text>
<text class="lv-t" x="152" y="98" text-anchor="end">GLM</text><line x1="234" y1="94" x2="298" y2="94"/><circle cx="265" cy="94" r="6"/><text class="lv-t lv-num" x="308" y="98">2.19</text>
<text class="lv-t" x="152" y="128" text-anchor="end">Kimi</text><line x1="282" y1="124" x2="330" y2="124"/><circle cx="307" cy="124" r="6"/><text class="lv-t lv-num" x="340" y="128">2.71</text>
</g>
<g class="lv-b">
<text class="lv-t" x="152" y="172" text-anchor="end">gemma</text><line x1="386" y1="168" x2="458" y2="168"/><circle cx="420" cy="168" r="6"/><text class="lv-t lv-num" x="468" y="172">4.13</text>
<text class="lv-t" x="152" y="202" text-anchor="end">Qwen</text><line x1="426" y1="198" x2="490" y2="198"/><circle cx="462" cy="198" r="6"/><text class="lv-t lv-num" x="500" y="202">4.65</text>
</g>
<g class="lv-c">
<text class="lv-t" x="152" y="242" text-anchor="end">gpt-oss</text><line x1="562" y1="238" x2="602" y2="238"/><circle cx="579" cy="238" r="6"/><text class="lv-t lv-num" x="612" y="242">6.11</text>
<text class="lv-t" x="152" y="272" text-anchor="end">MedLLM</text><line x1="570" y1="268" x2="618" y2="268"/><circle cx="598" cy="268" r="6"/><text class="lv-t lv-num" x="628" y="272">6.35</text>
</g>
<g class="lv-axis">
<text x="170" y="310" text-anchor="middle">1</text><text x="250" y="310" text-anchor="middle">2</text><text x="330" y="310" text-anchor="middle">3</text><text x="410" y="310" text-anchor="middle">4</text><text x="490" y="310" text-anchor="middle">5</text><text x="570" y="310" text-anchor="middle">6</text><text x="650" y="310" text-anchor="middle">7</text>
<text x="410" y="338" text-anchor="middle">Average rank (left is better)</text>
</g>
</svg>
<figcaption>Figure 1: Average rank over the 31 tasks without images. The dot is the mean, and the line is the 95% interval. The order of the three in the upper group changes with the fixes to the app and with how I count, so it is not settled.</figcaption>
</figure>

In the tables and figures, I shorten the model names. DeepSeek is `DeepSeek-V4.1-Flash`, GLM is `GLM-5.3-Flash`, Kimi is `Kimi-K2.7-Code`, gemma is `gemma-4-31B-it`, Qwen is `Qwen3.6-35B-A3B`, gpt-oss is `gpt-oss-120b`, and MedLLM is `Weblab-MedLLM-gpt-oss-120b`.

## Model by model {#models}

Scores run from 0 to 1, and higher is better. Speed is the median seconds per item. It changes with how busy the API is.

<div class="lv-models">

| Model | Group | Average rank | Hardest level | Speed | Images | What to watch for |
|---|---|---|---|---|---|---|
| DeepSeek | Upper | 1.85 | .93 | 22 s | ○ | Clean up of a meeting is .66, below gemma (.79) |
| GLM | Upper | 2.19 | .85 | 45 s | ○ | Lint takes 253 seconds per item |
| Kimi | Upper | 2.71 | .88 | 42 s | ○ | Meeting summaries can time out (2 of 18) |
| gemma | Middle | 4.13 | .72 | 10 s | ○ | Lint is .66. In world grounding, it supported 6 of the 12 false claims |
| Qwen | Middle | 4.65 | .71 | 26 s | ○ | Question about a note is .61, and Clean up is .49 |
| gpt-oss | Lower | 6.11 | .57 | 11 s | — | In lint, it raised 14.8 false alarms per run on average |
| MedLLM | Lower | 6.35 | .53 | 22 s | — | Editing a note from chat is .62 |

</div>

“Hardest level” is the average score at that level. ○ under Images marks a model that can read images. That column and the speed come from the tasks of the second half (21 tasks for the score and 24 for the speed. For gpt-oss and MedLLM, the speed covers the 21 tasks without images).

### The differences grow on harder inputs {#by-difficulty}

<figure class="lv-fig">
<svg viewBox="0 0 680 290" role="img" aria-label="Average score by level of difficulty. At the easy level the scores sit between .83 and .97, and at the hardest level they spread from .53 to .93.">
<g class="lv-grid">
<line x1="150" y1="40" x2="540" y2="40"/><line x1="150" y1="84" x2="540" y2="84"/><line x1="150" y1="128" x2="540" y2="128"/><line x1="150" y1="172" x2="540" y2="172"/><line x1="150" y1="216" x2="540" y2="216"/><line x1="150" y1="260" x2="540" y2="260"/>
</g>
<g class="lv-axis">
<text x="140" y="44" text-anchor="end">1.0</text><text x="140" y="88" text-anchor="end">.9</text><text x="140" y="132" text-anchor="end">.8</text><text x="140" y="176" text-anchor="end">.7</text><text x="140" y="220" text-anchor="end">.6</text><text x="140" y="264" text-anchor="end">.5</text>
<text x="170" y="22" text-anchor="middle">Easy</text><text x="350" y="22" text-anchor="middle">Hard</text><text x="530" y="22" text-anchor="middle">Hardest</text>
</g>
<g class="lv-a lv-line">
<polyline points="170,62 350,57.6 530,70.8"/><circle cx="170" cy="62" r="4"/><circle cx="350" cy="57.6" r="4"/><circle cx="530" cy="70.8" r="4"/>
<polyline points="170,53.2 350,75.2 530,106"/><circle cx="170" cy="53.2" r="4"/><circle cx="350" cy="75.2" r="4"/><circle cx="530" cy="106" r="4"/>
<polyline points="170,62 350,70.8 530,92.8"/><circle cx="350" cy="70.8" r="4"/><circle cx="530" cy="92.8" r="4"/>
<text class="lv-t" x="546" y="72">DeepSeek .93</text><text class="lv-t" x="546" y="94">Kimi .88</text><text class="lv-t" x="546" y="113">GLM .85</text>
</g>
<g class="lv-b lv-line">
<polyline points="170,70.8 350,119.2 530,163.2"/><circle cx="170" cy="70.8" r="4"/><circle cx="350" cy="119.2" r="4"/><circle cx="530" cy="163.2" r="4"/>
<polyline points="170,88.4 350,114.8 530,167.6"/><circle cx="170" cy="88.4" r="4"/><circle cx="350" cy="114.8" r="4"/><circle cx="530" cy="167.6" r="4"/>
<text class="lv-t" x="546" y="160">gemma .72</text><text class="lv-t" x="546" y="179">Qwen .71</text>
</g>
<g class="lv-c lv-line">
<polyline points="170,110.4 350,189.6 530,229.2"/><circle cx="170" cy="110.4" r="4"/><circle cx="350" cy="189.6" r="4"/><circle cx="530" cy="229.2" r="4"/>
<polyline points="170,114.8 350,189.6 530,246.8"/><circle cx="170" cy="114.8" r="4"/><circle cx="530" cy="246.8" r="4"/>
<text class="lv-t" x="546" y="233">gpt-oss .57</text><text class="lv-t" x="546" y="252">MedLLM .53</text>
</g>
</svg>
<figcaption>Figure 2: Average score by level of difficulty (the 21 tasks of the second half). At the easy level the scores sit between .83 and .97, and at the hardest level they spread from .53 to .93.</figcaption>
</figure>

“Hardest” means inputs of the sizes the app really receives. I adjusted the difficulty so that differences would show, so in everyday use they may be smaller.

### Look at quality and speed separately {#speed}

<figure class="lv-fig">
<svg viewBox="0 0 680 350" role="img" aria-label="Scatter plot of speed and average rank. gemma takes 10 seconds and ranks in the middle, DeepSeek takes 22 seconds and ranks near the top, and GLM and Kimi take over 40 seconds and rank near the top.">
<g class="lv-grid">
<line x1="120" y1="40" x2="620" y2="40"/><line x1="120" y1="80" x2="620" y2="80"/><line x1="120" y1="120" x2="620" y2="120"/><line x1="120" y1="160" x2="620" y2="160"/><line x1="120" y1="200" x2="620" y2="200"/><line x1="120" y1="240" x2="620" y2="240"/><line x1="120" y1="280" x2="620" y2="280"/>
<line x1="120" y1="40" x2="120" y2="280"/>
</g>
<g class="lv-axis">
<text x="108" y="44" text-anchor="end">1</text><text x="108" y="84" text-anchor="end">2</text><text x="108" y="124" text-anchor="end">3</text><text x="108" y="164" text-anchor="end">4</text><text x="108" y="204" text-anchor="end">5</text><text x="108" y="244" text-anchor="end">6</text><text x="108" y="284" text-anchor="end">7</text>
<text x="120" y="302" text-anchor="middle">0</text><text x="220" y="302" text-anchor="middle">10</text><text x="320" y="302" text-anchor="middle">20</text><text x="420" y="302" text-anchor="middle">30</text><text x="520" y="302" text-anchor="middle">40</text><text x="620" y="302" text-anchor="middle">50</text>
<text x="370" y="330" text-anchor="middle">Seconds per item (median; left is faster)</text>
<text x="20" y="24">Average rank (up is better)</text>
</g>
<g class="lv-a"><circle cx="340" cy="75" r="7"/><text class="lv-t" x="353" y="80">DeepSeek</text><circle cx="570" cy="86" r="7"/><text class="lv-t" x="583" y="91">GLM</text><circle cx="540" cy="107" r="7"/><text class="lv-t" x="494" y="112">Kimi</text></g>
<g class="lv-b"><circle cx="220" cy="177" r="7"/><text class="lv-t" x="233" y="174">gemma</text><circle cx="380" cy="183" r="7"/><text class="lv-t" x="393" y="188">Qwen</text></g>
<g class="lv-c"><circle cx="230" cy="242" r="7"/><text class="lv-t" x="243" y="238">gpt-oss</text><circle cx="340" cy="250" r="7"/><text class="lv-t" x="353" y="255">MedLLM</text></g>
</svg>
<figcaption>Figure 3: Speed and average rank (tasks of the second half). gemma is in the middle group but was on the fast side, at 10 seconds. The seconds for gpt-oss and MedLLM cover the 21 tasks without images. GLM and Kimi are in the upper group but take about four times as long as gemma.</figcaption>
</figure>

On slow tasks, the gap is wider still. Lint took 21 seconds with gemma, 253 with GLM and 256 with Kimi.

## Choose by task {#by-task}

On some tasks the models differ a lot, and on others only a little. The number in parentheses is the score gap between first and last place.

| | Tasks | What the measurement says |
|---|---|---|
| **Large differences** | Lint (.64), note titles (.54), merging topics (.54), related memos (.51), checking a plan’s grounds (.51), procedure extraction (.50), meeting summary (.47), Clean up of a meeting (.46), noting conflicting sources (.44) | On lint, related memos and checking a plan’s grounds, the upper group scored clearly higher |
| **Small differences** | Assigning topic types (.08), writing by voice (.09), transcribing a handwritten page (.11), finding an MCP server by description (.12), filling in a tool’s form (.13), routing speech to steps (.14) | The differences came out small. That does not mean there are none |
| **Hard for every model** | Summaries of long, complex meetings | At the hardest level, even the highest model scored .55. Errors and gaps remain |
| **Needs images** | Transcribing handwriting, handwriting on a printed plan, locating each line in the photo | Only the five that can read images. These do not run on gpt-oss or MedLLM |

- **The three groups describe the average.** On three tasks alone (checking a plan’s grounds, world grounding, and the glossary for translation), these groups do not hold.
- **For Clean up of a meeting, the upper group is not all high.** Kimi (.81) and gemma (.79) scored high, above DeepSeek (.66) and GLM (.64). GLM’s .64 becomes .71 if I replace the 4 items that hit the output limit.
- **Translation shows almost no difference.** The six models other than MedLLM were .95 or higher.
- Note titles were scored only as right or wrong, so the scores are coarse.

### Scores for all 34 tasks {#all-tasks}

Scores are averages from 0 to 1, and a failure counts as 0. The number in parentheses is the number of items. ¹ marks a task measured in the first half (12-24 to 25), ² a feature that is off by default, and ³ a task measured again after I changed the instructions to the AI. ⁴ is the landmark, `claude-opus-5-6`, run on about one item in three with the difficulty levels kept even (6 to 12 items per task), and is not ranked (see [the gap to the landmark](#landmark)). “Summary” means the meeting summary. The colors are score bands: two greens for .90 or higher and .80 or higher, yellow for .60 or higher, and red below that. They are not pass or fail.

**The scores show whether a task was done correctly.** For tasks that answer with a value, I compared the answer with the correct one. For tasks that write text, the judging looked at whether the key points are there and whether anything wrong was written. I did not measure how readable the results are, or how satisfying they are to use.

<div class="lv-all">

<!-- eval-scores -->

| Task (items) | DeepSeek | GLM | Kimi | gemma | Qwen | gpt-oss | MedLLM | Opus 5.6 ⁴<br>(landmark) |
|---|---|---|---|---|---|---|---|---|
| **Chat** | | | | | | | | |
| Question about a note ¹ (36) | 1.00 | .94 | .89 | .75 | .61 | .64 | .64 | 1.00 |
| Explaining the history or reason in a note ¹ (18) | .84 | .88 | .78 | .69 | .63 | .47 | .45 | 1.00 |
| Research before answering ¹ ² (36) | .81 | .83 | .69 | .69 | .69 | .53 | .50 | 1.00 |
| Editing a note from chat (24) | .99 | .99 | .96 | .89 | .83 | .95 | .62 | 1.00 |
| Writing an answer up as a page (24) | .98 | .99 | .96 | .98 | .93 | .68 | .67 | .99 |
| **Voice notes** | | | | | | | | |
| Clean up ¹ (36) | .66 | .64 | .81 | .79 | .49 | .35 | .37 | .99 |
| Summary ¹ ³ (18) | .71 | .73 | .69 | .64 | .52 | .33 | .26 | 1.00 |
| Merging summaries (24) | .92 | .73 | .87 | .70 | .58 | .60 | .61 | 1.00 |
| Writing by voice (24) | .95 | .97 | .94 | .91 | .91 | .89 | .88 | .99 |
| Routing speech to steps (24) | .99 | 1.00 | .98 | .97 | .91 | .85 | .89 | 1.00 |
| Related memos (24) | .91 | .91 | .87 | .80 | .67 | .40 | .52 | 1.00 |
| **Knowledge** | | | | | | | | |
| Writing a topic page from a source ¹ (18) | .75 | .88 | .88 | .76 | .71 | .64 | .54 | 1.00 |
| Revising a topic (24) | .95 | .89 | .95 | .87 | .67 | .61 | .60 | 1.00 |
| Merging topics ³ (24) | .98 | .90 | .91 | .83 | .72 | .54 | .44 | 1.00 |
| Noting conflicting sources (24) | .98 | .88 | .86 | .83 | .72 | .54 | .66 | .99 |
| Surveying a long source (24) | .93 | .92 | .94 | .89 | .74 | .58 | .54 | 1.00 |
| Assigning topic types (24) | .98 | .97 | .96 | .95 | .93 | .90 | .90 | 1.00 |
| **From your documents** | | | | | | | | |
| Translation ¹ (36) | 1.00 | .99 | .99 | .99 | .98 | .95 | .86 | .99 |
| Glossary for translation (24) | .82 | .84 | .78 | .92 | .83 | .71 | .72 | .90 |
| Procedure extraction ¹ (36) | .94 | .90 | .85 | .76 | .61 | .44 | .48 | 1.00 |
| Plan from an answer ¹ (18) | .87 | .72 | .72 | .75 | .66 | .55 | .61 | 1.00 |
| Checking a plan’s grounds (24) | 1.00 | .98 | .95 | .81 | .81 | .51 | .49 | 1.00 |
| Matching names (24) | .99 | 1.00 | .98 | .78 | .95 | .90 | .87 | 1.00 |
| **Always on the base model** | | | | | | | | |
| Source check ¹ (36) | .97 | .91 | .89 | .84 | .94 | .80 | .74 | 1.00 |
| Lint (24) | .99 | .90 | .95 | .66 | .76 | .37 | .35 | 1.00 |
| Topic routing (24) | .98 | .98 | .95 | .81 | .77 | .68 | .70 | .99 |
| Tidying topics (24) | .99 | .99 | .97 | .96 | .93 | .84 | .82 | 1.00 |
| Note titles (24) | .75 | .46 | .58 | .38 | .50 | .25 | .21 | .67 |
| World grounding ² (24) | .92 | 1.00 | .96 | .62 | .96 | .92 | .96 | .78 |
| Filling in a tool’s form (24) | .99 | .99 | .98 | .94 | .94 | .90 | .87 | 1.00 |
| Finding an MCP server by description (24) | .92 | .88 | .98 | .86 | .97 | .90 | .90 | 1.00 |
| **Tasks that read images (the five that can read images)** | | | | | | | | |
| Transcribing a handwritten page (24) | .97 | .98 | 1.00 | .89 | .99 | — | — | 1.00 |
| Handwriting on a printed plan (24) | .82 | .86 | .86 | .64 | .74 | — | — | .96 |
| Locating each line in the photo (24) | .95 | .96 | .86 | .91 | .82 | — | — | 1.00 |

</div>


## A frontier model as a landmark {#landmark}

Where do the open models' scores sit? To see that, I ran `claude-opus-5-6` on the same 34 tasks, on about one item in three with the difficulty levels kept even (6 to 12 items per task, 312 in all). **It is not part of the ranking or the groups.** It is offered and priced differently, and the inputs were written and judged by the same AI family as the landmark, Claude. The score for each task is in the rightmost column of [Scores for all 34 tasks](#all-tasks) above.

<figure class="lv-fig">
<svg viewBox="0 0 680 330" role="img" aria-label="Average score on the same items for Opus 5.6 and the seven open models. Opus 5.6 is .98, the top group .89 to .92, the middle group .78 to .81, the bottom group .63 to .66.">
<g class="lv-grid">
<line x1="170" y1="30" x2="170" y2="270"/><line x1="266" y1="30" x2="266" y2="270"/><line x1="362" y1="30" x2="362" y2="270"/><line x1="458" y1="30" x2="458" y2="270"/><line x1="554" y1="30" x2="554" y2="270"/><line x1="650" y1="30" x2="650" y2="270"/>
</g>
<g class="lv-m"><text class="lv-t lv-t-strong" x="152" y="52" text-anchor="end">Opus 5.6</text><circle cx="628" cy="48" r="6"/><text class="lv-t lv-num" x="598" y="52" text-anchor="end">.98</text></g>
<g class="lv-a">
<text class="lv-t" x="152" y="82" text-anchor="end">DeepSeek</text><circle cx="574" cy="78" r="6"/><text class="lv-t lv-num" x="588" y="82">.92</text>
<text class="lv-t" x="152" y="112" text-anchor="end">GLM</text><circle cx="553" cy="108" r="6"/><text class="lv-t lv-num" x="567" y="112">.90</text>
<text class="lv-t" x="152" y="142" text-anchor="end">Kimi</text><circle cx="547" cy="138" r="6"/><text class="lv-t lv-num" x="561" y="142">.89</text>
</g>
<g class="lv-b">
<text class="lv-t" x="152" y="172" text-anchor="end">gemma</text><circle cx="470" cy="168" r="6"/><text class="lv-t lv-num" x="484" y="172">.81</text>
<text class="lv-t" x="152" y="202" text-anchor="end">Qwen</text><circle cx="442" cy="198" r="6"/><text class="lv-t lv-num" x="456" y="202">.78</text>
</g>
<g class="lv-c">
<text class="lv-t" x="152" y="232" text-anchor="end">gpt-oss</text><circle cx="327" cy="228" r="6"/><text class="lv-t lv-num" x="341" y="232">.66</text>
<text class="lv-t" x="152" y="262" text-anchor="end">MedLLM</text><circle cx="292" cy="258" r="6"/><text class="lv-t lv-num" x="306" y="262">.63</text>
</g>
<g class="lv-axis">
<text x="170" y="290" text-anchor="middle">.50</text><text x="266" y="290" text-anchor="middle">.60</text><text x="362" y="290" text-anchor="middle">.70</text><text x="458" y="290" text-anchor="middle">.80</text><text x="554" y="290" text-anchor="middle">.90</text><text x="650" y="290" text-anchor="middle">1.00</text>
<text x="410" y="316" text-anchor="middle">Average score on the same items (further right is better)</text>
</g>
</svg>
<figcaption>Figure 4: The average on the same items over the 31 tasks without images. Opus 5.6 is a landmark and is not ranked.</figcaption>
</figure>

| Model | Average on the same items (31 tasks, images excluded) | Tasks at or above Opus 5.6 (same items) | Tasks .10 or more below Opus 5.6 (same items) |
|---|---|---|---|
| Opus 5.6 (landmark) | .98 | — | — |
| DeepSeek | .92 | 6 | 7 |
| GLM | .90 | 6 | 8 |
| Kimi | .89 | 3 | 12 |
| gemma | .81 | 2 | 21 |
| Qwen | .78 | 2 | 19 |
| gpt-oss | .66 | 1 | 27 |
| MedLLM | .63 | 2 | 27 |

- **On 30 of the 34 tasks, the value in the table for Opus 5.6 is .99 or higher.** These inputs are easy for Opus 5.6, so those 30 tasks cannot show differences between models stronger than it.
- **The gap to the top group depends on the task.** DeepSeek was level with or above Opus 5.6 on 6 of the 31 tasks. It was .10 or more below on seven: the meeting clean copy (.33), meeting summaries (.28), writing a topic page from a source (.22), explaining the background and reasons in a note (.19), researching before answering (.17), related memos (.11) and an experiment plan from an answer (.10). These gaps compare the same items. The open models' scores in the table above are over all items, so subtracting them gives slightly different numbers.
- **"Hard for every model" is about the open models.** At the hardest level of meeting summaries, the best open model scored .55 (six items). Opus 5.6 caught every key point on both of the two items it ran at that level (the best open model on those two scored .60). Unsupported or contradicting sentences were 4 of the 224 sentences in the two. With only two items, this is a rough guide.
- **Opus 5.6 also lost points.** Titles scored .67 (all three items at the hardest level were wrong), the check against general knowledge .78, and the translation term list .90. One item of the general-knowledge check came back empty, and did so again on three more runs. The claim was about sterilizing food, and I believe the model declined to answer, but the stop reason was not recorded.
- **On the three image tasks**, notes written on a printed plan scored .96 (the best open model on the same items was .87) and the other two scored 1.00.

Things to keep in mind when reading:

- **Claude wrote the inputs and judged the written tasks.** The scores may favor Opus 5.6. On the 19 machine-scored tasks alone (images excluded), Opus 5.6 scored .96 and DeepSeek .93. On the 12 tasks the judge scored, they were 1.00 and .91, a wider gap. Machine scoring removes only the judge's bias; the bias from who wrote the inputs remains. When another company's AI also scored the six later writing tasks (54 items), its scores were only .01 lower on average; only presenting conflicting sources came out .10 lower. The six earlier judged tasks were not checked by a second judge.
- **About one item in three.** With 6 to 12 items per task, small differences on one task cannot be claimed.
- **There are two run dates.** The first nine tasks are from the run on 12-24. Meeting summaries and the later 24 tasks ran on 12-27 with v0.234.10. That is not the build the open models ran on, and I have not checked whether the difference changes the scores.

## The same model on a machine of your own {#on-your-own-machine}

gemma, in the middle group, can also run on a machine of your own, so the AI features work without your notes leaving that machine. Does the quality change? I put a 4-bit version on one lab GPU workstation (one GPU, 48 GB) and ran the same items as the [landmark](#landmark), about one in three: 31 tasks and 285 items, leaving out the three image tasks. **It is not part of the ranking or the groups.** The conditions differ: a reduced version, a setting that reads about 32 thousand tokens at once, and a single machine. The model also seems to have been thinking before answering on the workstation only (see "Things to keep in mind" below).

The colors are the same score bands as in the [table of 34 tasks](#all-tasks).

<!-- eval-scores -->

| | gemma on the workstation | gemma over the API | DeepSeek | GLM | Kimi | Qwen | gpt-oss | MedLLM |
|---|---|---|---|---|---|---|---|---|
| Average on the same items (31 tasks) | .85 | .81 | .92 | .90 | .89 | .78 | .66 | .63 |

- **The scores were at the same level as the same model over the API.** Going by the values in the table, it matched or exceeded the API value on 23 of the 31 tasks. With 6 to 12 items per task, though, that is not enough to say the workstation is better.
- **It took about ten times as long.** The median was 112 seconds per item, against 11 seconds for the same items on the same model over the API. The workstation ran one item at a time. The longest item that came back took about 21 minutes.
- **273 of the 285 items came back with a reply.** The 12 that did not are all in the four tasks below. Over the API, the same model returned all 285.
- **I did not run the three image tasks.** This machine's setup could not read images.

Four tasks scored lower by .10 or more. Items with no reply are counted as 0. For three of them, comparing only the items that came back, the workstation matched or exceeded the API value. The meeting summary is the exception: on the four items that came back, it is still lower than the API by about .2.

| Task | Workstation | API | Items with no reply |
|---|---|---|---|
| Clean up (meeting record) | .52 | .77 | 5 of 12. The reply was cut off at the length limit |
| Meeting summary | .36 | .55 | 2 of 6. Same reason, at the longest level |
| Checking a plan’s grounds | .59 | .79 | 3 of 9. The input did not fit in what the model reads at once, at the hardest level |
| Revising a topic | .76 | .87 | 2 of 9. One was cut off, and one came back in a broken format |

::: details Scores for all 31 tasks (the workstation, and the API value on the same items)

The colors are the same score bands as in the [table of 34 tasks](#all-tasks).

<div class="lv-all">

<!-- eval-scores -->

| Task | gemma on the workstation | gemma over the API (same items) |
|---|---|---|
| Question about a note | .92 | .92 |
| Explaining the history or reason in a note | .72 | .74 |
| Research before answering | .92 | .67 |
| Editing a note from chat | .98 | .86 |
| Writing an answer up as a page | .98 | .97 |
| Clean up | .52 | .77 |
| Summary | .36 | .55 |
| Merging summaries | .77 | .77 |
| Writing by voice | .96 | .92 |
| Routing speech to steps | .98 | .96 |
| Related memos | .94 | .80 |
| Writing a topic page from a source | .86 | .81 |
| Revising a topic | .76 | .87 |
| Merging topics | .92 | .76 |
| Noting conflicting sources | .93 | .82 |
| Surveying a long source | .89 | .88 |
| Assigning topic types | .94 | .94 |
| Translation | .98 | .99 |
| Glossary for translation | .91 | .91 |
| Procedure extraction | .72 | .81 |
| Plan from an answer | 1.00 | .65 |
| Checking a plan’s grounds | .59 | .79 |
| Matching names | .99 | .81 |
| Source check | .98 | .84 |
| Lint | .88 | .56 |
| Topic routing | .91 | .86 |
| Tidying topics | .95 | .97 |
| Note titles | .44 | .44 |
| World grounding | .78 | .67 |
| Filling in a tool’s form | .97 | .91 |
| Finding an MCP server by description | 1.00 | .97 |

</div>

:::

Things to keep in mind when reading:

- **Thinking seems to differ between the two.** The workstation's replies used about four times as many output tokens at the median (3,952 against 895). The gap is there even where the visible answers are about the same length, and the notice on the cut-off items said the limit was reached while the model was still thinking. I have not checked the setting on the machine. The 10 tasks where the workstation scored higher by .10 or more, the longer times, and the cut-off replies could all come from this difference.
- **There are 6 to 12 items per task.** Small differences between tasks cannot be claimed.
- **The dates and versions differ.** The API values come from runs on 12-24 to 27.
- **The effects of the reduction, of thinking, and of where it runs cannot be separated**, because I did not change them one at a time.
- **This is one machine and one model.** It says nothing about a PC without a GPU, or about smaller models.
- **The machine is shared.** Times may be longer in the hours that overlapped with daytime use.

### How much GPU memory it takes {#gpu-memory}

With the model that produced the scores above (the 4-bit version of `gemma-4-31B-it`, a 17.7 GB file), I changed how many requests it takes at once and how much it can read at a time, and read the GPU memory in use (2026-12-28). The only GPU I measured has 48 GB. The right column is a guide calculated from the memory in use.

| Requests at once | Reads at a time | Memory in use | GPU it fits (calculated) |
|---|---|---|---|
| 1 | about 16,000 tokens | 21.2 GB (21,668 MiB) | 24 GB |
| 1 | about 32,000 tokens | 22.5 GB (23,012 MiB) | 24 GB (small margin) |
| 2 | about 32,000 tokens | 27.3 GB (27,976 MiB) | 32 GB or more |
| 4 | about 32,000 tokens | about 37 GB | 48 GB |

- **With one request at a time, it fits a 24 GB GPU by calculation.** I have not checked this on an actual 24 GB or 32 GB GPU.
- **The margin is small.** The memory you can actually use on a 24 GB GPU differs by product. At about 24,500 MiB, about 1.5 GB is left. Before buying, check how much that GPU lets you use. If the same GPU also drives a display, it may not fit. The part that reads images was not loaded. Loading it adds to these numbers.
- **With one request at a time, overlapping requests wait in line.** I have not run the app end to end with that setting. When I measured the scores above, the machine was set to take up to two requests at once and about 32,000 tokens at a time (I sent one at a time).
- **I did not measure scores with half the reading size.** More items with long inputs will probably not fit.
- **Speed depends on the GPU and on how many requests run at once.** On the GPU I measured, one request alone ran at about 34 tokens per second in every setting. In a record from another machine of the same type (2026-12-23), each request was slower when several ran at once (about 30 tokens per second with two, about 24 with four).
- **The row for four requests is a value from 2026-12-23 on another machine of the same type.**

#### With a smaller model {#smaller-model}

This part alone is about a different model. I also sent the same 285 items to a model small enough for a 12 GB GPU (the 4-bit version of `gemma-4-12B-it`, a 7.2 GB file) on the same machine (2026-12-28 to 29). The memory is what it added while the 31B model stayed loaded.

| Requests at once | Reads at a time | Memory in use (added) | GPU it fits (calculated) |
|---|---|---|---|
| 1 | about 16,000 tokens | 8.7 GB (8,958 MiB) | 12 GB |
| 1 | about 32,000 tokens | 9.1 GB (9,278 MiB) | 12 GB |
| 2 | about 32,000 tokens | 10.5 GB (10,754 MiB) | 12 GB (small margin) |

By calculation the memory fits in 12 GB, but the scores did not reach the 31B model. I measured it with thinking on and with thinking off. The 12B model was set to take two requests at once and about 32,000 tokens at a time, and I sent two at a time (one at a time for 31B). The 31B model stayed loaded on the same GPU, so read the times as a rough guide.

| | 12B, thinking on | 12B, thinking off | 31B (measured above) |
|---|---|---|---|
| Mean over 31 tasks | .61 | .55 | .85 |
| Items that did not come back | 67 of 285 | 21 of 285 | 12 of 285 |
| Tasks at .80 or higher | 10 | 5 | 22 |
| Time per item (median) | 127 s | 17 s | 112 s |

- **With thinking on, nearly 1 in 4 items do not come back.** Of the 67, 52 hit the output limit while still thinking. Not one item came back for the clean up or for merging summaries.
- **With thinking off, items come back but scores drop.** Scores fell by more than .05 on 21 tasks and rose on 6. The ones that rose are tasks where many items did not come back with thinking on (translation went from .38 to .95).
- **Even picking the better setting for each task, the mean is .69.** On these 31 tasks, neither setting replaces the 31B model.
- **Translation scored .95 with thinking off.** It is usable if you limit the tasks and the setting.
- **Not checked**: an actual 12 GB GPU, a cap on how much it thinks, and the 8-bit version. The app used for the measurement was the version from around v0.234.9.

The earlier measurement (2026-11-20) is in [gemma on one lab GPU](/evaluations/workstation-gemma). The inputs differ, so the scores cannot be compared.

## How to choose in Settings {#in-settings}

In Settings → **AI**, you choose one **Base model**, and pick another under a heading only for the features you want to change. The fields, and what runs on each, are on the [Settings page](/settings#model-by-feature).

| Heading | What the measurement says about its tasks |
|---|---|
| **Base model** | Lint (gap .64) and topic routing (gap .30) always run on this model |
| **Chat** | On questions about a note, the upper group scored .89-1.00 and the others .61-.75 |
| **Voice notes** | Writing by voice and routing speech to steps differ little. Clean up and summaries differ a lot, and some models in the upper group are low on Clean up |
| **Knowledge** | On merging, revising and noting conflicting sources, the upper group scored .86-.98 and the lower group .44-.66 |
| **From your documents** | Translation differs little. Procedure extraction and checking a plan’s grounds differ a lot |

Before, the AI’s work was split into three tiers (light, standard, advanced), and you chose a model for each tier. Measuring showed that some models were strong across tiers and others differed task by task inside one tier, so I dropped the tiers on 2026-12-24.

## Models not covered here {#others}

| Model | What I know | Measured |
|---|---|---|
| `Qwen3-VL-30B-A3B-Instruct` | Before adapting the connection, 13 of 32 tasks reached the pass line. It does not accept tools in chat. After adapting, questions about a note reached the line | 2026-12-23 |
| `llm-jp-3.1-8x13b-instruct4`, `Phi-4-mini-instruct`, `Qwen3-0.6B` | They did not reach the pass line on almost any task. After adapting the connection, only note titles reached it for `llm-jp-3.1` | 2026-12-23 |
| The 4-bit version of `gemma-4-31B-it` on a lab workstation (one GPU) | About the same results as gemma through an API. Long tasks take more than 4 minutes per call | 2026-11-20 |
| ~30B models running on a computer | The two I measured were close to the reference point on only 3 and 4 of the 6 light work tasks | 2026-11-14 |
| Small models on your own computer | Only 1-2 of 9 outputs were good enough to show as they were. Not the default AI | 2026-10-20 |

This table includes older measurements. The inputs and scoring differ from those for the seven above, so the scores cannot be compared directly.

## How I measured, and the limits {#method}

| | |
|---|---|
| Inputs | Records of a made-up laboratory (notes, meetings, handwriting-style images and so on). No real notes |
| Difficulty | Three levels: easy, hard, and hardest (the sizes the app really receives) |
| Scoring | By program where a program can compare. For the writing tasks, an AI judge given answers decided beforehand |
| Failures | Broken formats, replies cut off at the output limit, and timeouts count as 0. The wait was 30 minutes, as in the app |
| Checking the judge | I checked it with examples that had errors planted in them. An AI from another company also scored 72 items of the second half, and the two agreed on .98 of the points and .92 of whether there was an error. The scores of the 6 tasks in the first half, and of the 2 tasks I measured again, were not checked by a second judge |

Keep these in mind when you read:

- **Conflict of interest.** The API I used to measure the seven open models is provided by my employer.
- **Each item ran once.** Small differences on one task mean little.
- **The scores after the fixes include reruns.** The fix helps only replies that were cut off, so models that think before answering gain more.
- **The scores do not guarantee readability or ease of use.** What was scored is whether the answer matches the correct one, whether the key points are there, and whether anything wrong was written. I did not look at how well the text is written, or at how satisfying it is in real use.
- **The inputs and the main judge are both AI.** No person scored anything.
- **I did not measure real handwriting or recordings.** The handwriting is images made with handwriting-style fonts, and the voice tasks start from transcripts.
- **For the open models, these are results from a few days of one API.** Models can change without notice.

::: details Rough token counts per use (measured 2026-12-23)

Mean input / output. Output includes the thinking before the answer. These values are from before the later fixes (such as the retry that asks for less thinking).

| What you do | Calls | gemma | gpt-oss | Qwen | DeepSeek |
|---|---|---|---|---|---|
| Short question about a short note | 1 | 9,700 / 4 | 9,100 / 120 | 10,100 / 170 | 10,200 / 58 |
| Asking for an explanation of a 3,000-character note | 1 | 11,800 / 710 | 11,200 / 2,100 | 12,300 / 1,700 | 12,200 / 3,600 |
| Editing a short note from chat | 1 | 33,000 / 190 | 26,800 / 380 | 29,200 / 430 | 32,600 / 460 |
| Topics from a 4,000-character source (3 topics revised) | 4 | 25,000 / 1,900 | 25,000 / 4,800 | 25,000 / 19,600 | 23,400 / 5,500 |
| Procedure note from a 30,000-character document | 2 | 39,100 / 3,400 | 37,200 / 5,200 | 38,300 / 12,700 | 38,200 / 17,300 |
| Plan note from a 2,400-character answer | 4 | 38,200 / 6,700 | 34,500 / 14,100 | 38,100 / 35,700 | 37,600 / 24,300 |
| Translating 10 pages (30,000 characters) | 11 | 24,800 / 10,900 | 24,300 / 40,300 | 25,200 / 75,700 | 23,600 / 34,100 |
| Writing by voice, 10 utterances | 10 | 17,500 / 140 | 18,800 / 2,200 | 17,400 / 8,300 | 17,800 / 940 |
| One source check | 1 | 2,400 / 340 | 2,700 / 990 | 2,300 / 3,200 | 2,500 / 540 |

All rows are in the [original record](/evaluations/hosted-models-by-name#tokens-used-each-time).

:::

## Update history {#history}

Newest first. The inputs, counts and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-29 | I sent the same items to a model small enough for a 12 GB GPU (`gemma-4-12B-it`). The memory fits by calculation, but the mean is .61 (thinking on) and .55 (thinking off), short of the 31B model's .85. | [With a smaller model](#smaller-model) |
| 2026-12-28 | I added the GPU memory the model uses on a machine of your own (22.5 GB with one request at a time; the only GPU measured has 48 GB). | [How much GPU memory it takes](#gpu-memory) |
| 2026-12-28 | I added what the scores mean: they show whether a task was done correctly, and readability and ease of use were not measured. The conclusion now says to look at the rows for the tasks you use. | [How I measured, and the limits](#method) |
| 2026-12-28 | I ran gemma, from the middle group, on one lab GPU workstation over the same items (31 tasks, 285 items). Its average on the same items is .85, the same level as the same model over the API (.81). It took about ten times as long, and 12 items had no reply, all in four tasks. Thinking seems to differ between the two. It is not part of the ranking. I also colored the table of 34 tasks by score band. | [On a machine of your own](#on-your-own-machine) |
| 2026-12-27 | I ran `claude-opus-5-6` on the same 34 tasks as a landmark (about one item in three). On 30 of the 34, its value in the table is .99 or higher. The gap to the top group differs by task. It is not part of the ranking or the groups | [The gap to the landmark](#landmark) |
| 2026-12-27 | I measured meeting summaries and topic merges again with the new instructions. The average of the seven models went from .47 to .56 and from .53 to .76. The grouping did not change | [The two tasks I replaced](/evaluations/hosted-models-differences#remeasured), [the change in how I ask](/evaluations/summary-and-merge-prompts) |
| 2026-12-24 to 26 | I measured again on 34 tasks at three levels of difficulty. The seven that had all passed fell into three groups. I fixed three problems in the app along the way, and GLM’s rank went up | [How the open models differ](/evaluations/hosted-models-differences) |
| 2026-12-24 | I replaced the three tiers in Settings (light, standard, advanced) with a base model and a field per feature. I fixed “Research before answering” and the position of transcribed lines | [No more three tiers in Settings](/evaluations/hosted-models-by-name#settings-by-feature) |
| 2026-12-23 | I compared 11 models on 32 tasks with a pass line. Size alone was not enough to choose by. In the guide for voice notes, open large models went from “not a good fit” to “with limits” | [Hosted open models by name](/evaluations/hosted-models-by-name) |
| 2026-11-20 | I kept the 4-bit version of `gemma-4-31B-it` as the model on the lab workstation | [gemma on a lab workstation](/evaluations/workstation-gemma) |
| 2026-11-14 | I measured ~30B models on a computer. The differences showed up between checking work and writing work, not between tiers by difficulty | [Cloud and local models by feature](/evaluations/cloud-and-local-models-by-feature) |
| 2026-11-12 | I marked open large models “with limits” for the advanced work tier | [Open models by feature](/evaluations/open-models-by-feature) |
| 2026-11-11 | I marked open large models “with limits” for the standard tier | [Claims within the note](/evaluations/claim-scope) |
| 2026-11-07 | I split the AI’s work into three tiers, with a model chosen per tier (dropped on 12-24) | [Model size by feature](/evaluations/model-tiers-by-feature) |
| 2026-10-20 | I decided not to make a small model on your own computer the default AI | [A local model as the default](/evaluations/local-models-as-default) |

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
.lv-m circle { fill: var(--vp-c-text-1); }
.lv-all table { font-variant-numeric: tabular-nums; }
.lv-all td:nth-child(n+2), .lv-all th:nth-child(n+2) { text-align: right; white-space: nowrap; }
.lv-all th, .lv-all td { padding: 6px 7px; font-size: 14px; }
.lv-all td:first-child { min-width: 11em; }
.lv-all td:last-child, .lv-all th:last-child { border-left: 2px solid var(--vp-c-divider); font-weight: 600; }
.lv-all tr:has(td:first-child > strong:only-child) td { background: var(--vp-c-bg-soft); }
.vp-doc .lv-all td[class^='eval-'] { text-align: right; }
.lv-fig line, .lv-fig polyline { stroke-width: 2.5; stroke-linecap: round; fill: none; }
.lv-fig .lv-grid line { stroke-width: 1; }
.lv-line polyline { stroke-width: 2; }
</style>
