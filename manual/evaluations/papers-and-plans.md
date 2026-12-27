# Procedures and plans from papers <Badge type="info" text="Updated 2026-12-27" />

How does Graphium take a procedure out of a paper or document and turn it into a plan note, and what is that based on? This page puts it in one place. Each time I measure again, I rewrite the conclusion and the tables here. What I changed, and when, is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Covers</b> Procedure extraction, what a value belongs to, name alignment, a skill for your field, the plan's grounding check</span>
<span><b>Scope</b> Procedure extraction on materials-synthesis papers. What a value belongs to on short sentences written by an AI. All are small measurements</span>
<span><b>As of</b> Measured 2026-11-06 to 12-25 (the newest on 12-25, v0.233)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**The weak spot was the links and conditions, more than missed operations or materials.** I have the AI name each hand-off, and the wording decides what a value belongs to. A plan gets an added section that compares each item with what it rests on.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

After I changed the instructions, on the papers used to make the fix (7 PDFs), link F1 went from 0.71 to 0.84 for `Claude Opus 5` and from 0.68 to 0.79 for `gpt-5.6-luna`. `gpt-oss-120b` did not change.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

I have not measured the accuracy of extraction with Japanese output. I have not measured what a value belongs to on sentences from real notes. This measurement does not tell whether a plan is a good idea.

</div>
</div>

The scores of each model on procedure extraction and on checking a plan’s grounds are on [Choosing a model](/evaluations/choosing-a-model#by-task).

## What procedure extraction can take out {#extraction}

**Extract steps into a note** has the AI mark, on the step that makes it, a product that a later step uses, with the same name the later step uses. It has a purity or form given only once written after each material. It has a series that changes only the composition put into one procedure.

I compared before and after the fix with a scoring that matches by meaning. The inputs were 7 PDFs of open-access papers and 5 short texts (as a check). The numbers are in-scope F1, where measurement and evaluation steps are removed from the denominator of precision. I think the links were weak mainly because intermediate products had no name.

::: details Before and after for each item, and the share of hand-offs with a name

| Model (7 PDFs, before → after) | Operations | Materials | Instruments | Links | Conditions |
|---|---|---|---|---|---|
| `Claude Opus 5` | 0.88 → 0.88 | 0.93 → 0.92 | 0.82 → 0.93 | 0.71 → 0.84 | 0.67 → 0.71 |
| `gpt-5.6-luna` | 0.93 → 0.87 | 0.95 → 0.90 | 0.75 → 0.83 | 0.68 → 0.79 | 0.59 → 0.69 |
| `gpt-oss-120b` | 0.78 → 0.70 | 0.74 → 0.75 | 0.44 → 0.42 | 0.52 → 0.51 | 0.51 → 0.54 |

| Share of hand-offs with a name | Before (7 PDFs / 5 check texts) | After (all 12) |
|---|---|---|
| `Claude Opus 5` | 40% / 33% | 100% |
| `gpt-5.6-luna` | 4% / 11% | 99% |
| `gpt-oss-120b` | 79% / 96% | 97% |

:::

Some items went down. The main ones are operations (0.93 → 0.87) and materials (0.95 → 0.90) for `gpt-5.6-luna`, operations (0.78 → 0.70) for `gpt-oss-120b`, instruments (0.78 → 0.62) and conditions (0.69 → 0.64) for `gpt-5.6-luna` on the check texts, and materials (0.79 → 0.74) and conditions (0.60 → 0.55) for `gpt-oss-120b` on the check texts.

<figure class="lv-fig">
<svg viewBox="0 0 680 230" role="img" aria-label="Link F1 before and after the fix. Claude Opus 5 went from 0.71 to 0.84, gpt-5.6-luna from 0.68 to 0.79, and gpt-oss-120b from 0.52 to 0.51.">
<g class="lv-grid"><line x1="170" y1="44" x2="170" y2="170"/><line x1="260" y1="44" x2="260" y2="170"/><line x1="350" y1="44" x2="350" y2="170"/><line x1="440" y1="44" x2="440" y2="170"/><line x1="530" y1="44" x2="530" y2="170"/><line x1="620" y1="44" x2="620" y2="170"/></g><g class="lv-c"><circle cx="178" cy="20" r="6"/></g><text x="192" y="25">Before</text><g class="lv-a"><circle cx="268" cy="20" r="6"/></g><text x="282" y="25">After</text><text class="lv-t" x="152" y="71" text-anchor="end">Claude Opus 5</text><g class="lv-c"><line x1="449" y1="66" x2="566" y2="66"/><circle cx="449" cy="66" r="7"/></g><g class="lv-a"><circle cx="566" cy="66" r="7"/></g><text class="lv-t lv-num" x="580" y="71">0.71 → 0.84</text><text class="lv-t" x="152" y="111" text-anchor="end">gpt-5.6-luna</text><g class="lv-c"><line x1="422" y1="106" x2="521" y2="106"/><circle cx="422" cy="106" r="7"/></g><g class="lv-a"><circle cx="521" cy="106" r="7"/></g><text class="lv-t lv-num" x="535" y="111">0.68 → 0.79</text><text class="lv-t" x="152" y="151" text-anchor="end">gpt-oss-120b</text><g class="lv-c"><circle cx="278" cy="146" r="8"/></g><g class="lv-a"><circle cx="269" cy="146" r="5"/></g><text class="lv-t lv-num" x="294" y="151">0.52 → 0.51</text><g class="lv-axis"><text x="170" y="190" text-anchor="middle">0.4</text><text x="260" y="190" text-anchor="middle">0.5</text><text x="350" y="190" text-anchor="middle">0.6</text><text x="440" y="190" text-anchor="middle">0.7</text><text x="530" y="190" text-anchor="middle">0.8</text><text x="620" y="190" text-anchor="middle">0.9</text><text x="395" y="216" text-anchor="middle">In-scope F1 for links (right is better)</text></g>
</svg>
<figcaption>Figure 1: Link F1 (7 PDFs, 2 runs each). Claude and gpt-5.6-luna went up, and gpt-oss-120b did not change.</figcaption>
</figure>

For purity, I counted 18 cases: the 9 purities in the reference of the 7 PDFs, extracted twice each. `Claude Opus 5` went from 9 to 18, `gpt-5.6-luna` from 1 to 11, and `gpt-oss-120b` from 5 to 0.

What to watch for:

- **Measurement and evaluation steps are picked up too.** You want those steps in a note, but precision drops in a scoring whose reference holds synthesis only. If you want synthesis only, you can use [a skill for your field](#skills).
- **The effect of the changed instructions differs by model.** For `gpt-oss-120b`, links did not go up, and it hardly writes purities any more. I have not checked why.
- **A procedure with different compositions may be copied.** When there are 12 or more steps and at least three times as many as distinct headings, the model is asked once to rewrite.
- **I have not checked in the app's screen the graph of a note imported with the new instructions in this measurement.**

## The wording decides what a value belongs to {#value-owner}

When you label an amount, a temperature, a time and so on as **Parameter**, the wording of the sentence, not the nearest item, decides what it belongs to. When the wording is unclear, the value goes to the step's **Conditions**. Temperature, time, rotation speed and pressure are attached to the conditions.

I scored the revised rules once on 60 sentences not seen before, with 131 values.

| Way | Right | Wrong item | Not attached, went to the conditions |
|---|---|---|---|
| Nearest item | 71 | 60 | 0 |
| Wording | 100 | 3 | 28 |

<figure class="lv-fig">
<svg viewBox="0 0 680 270" role="img" aria-label="Where 131 values were attached. The right ones rose from 71 to 100, those on a wrong item fell from 60 to 3, and those not attached to an item and sent to the conditions went from 0 to 28.">
<g class="lv-c"><line x1="176" y1="20" x2="200" y2="20"/></g><text x="210" y="25">Nearest item</text><g class="lv-a"><line x1="356" y1="20" x2="380" y2="20"/></g><text x="390" y="25">Wording</text><text class="lv-t lv-t-strong" x="160" y="74" text-anchor="end">Right</text><g class="lv-c"><line x1="175" y1="60" x2="530" y2="60"/></g><text class="lv-t lv-num" x="542" y="65">71</text><g class="lv-a"><line x1="175" y1="82" x2="675" y2="82"/></g><text class="lv-t lv-num" x="650" y="73">100</text><text class="lv-t lv-t-strong" x="160" y="144" text-anchor="end">Wrong item</text><g class="lv-c"><line x1="175" y1="130" x2="475" y2="130"/></g><text class="lv-t lv-num" x="487" y="135">60</text><g class="lv-a"><line x1="175" y1="152" x2="190" y2="152"/></g><text class="lv-t lv-num" x="202" y="157">3</text><text class="lv-t lv-t-strong" x="160" y="207" text-anchor="end">Went to the</text><text class="lv-t lv-t-strong" x="160" y="225" text-anchor="end">conditions</text><text class="lv-t lv-num" x="175" y="205">0</text><g class="lv-a"><line x1="175" y1="222" x2="315" y2="222"/></g><text class="lv-t lv-num" x="327" y="227">28</text>
</svg>
<figcaption>Figure 2: Where 131 values were attached (the second set, sentences written by an AI). You can click a value that went to the conditions to change what it belongs to.</figcaption>
</figure>

What to watch for:

- **More values go to the conditions.** Most were values that belong to several items, values named by a property the rules do not know, and sentences with many other words between the item and the value.
- **Labels you already have do not change.** Rewriting them would silently change graphs you have already read.
- **I measured Japanese and English.** Korean has only basic wording rules, and their accuracy has not been checked.

For how to use it, see [What a value belongs to](/labels-and-provenance#value-owner).

## Aligning names {#names}

Imported names are [aligned](/materials-and-citations#aligning-extracted-names) with the names in your library. When unsure, it leans toward not merging. For steps, parameters, materials and outputs, a merge that only drops a qualifier is rejected by a fixed rule.

I imported 7 open-access papers one at a time and counted the names that appear in two or more papers. I measured with extraction from before the change to the extraction instructions (v0.120.8). An AI judged whether each merge was correct.

::: details Name alignment counts

| | Shared names (before → after) | Merges | Same thing | Depends | Different things |
|---|---|---|---|---|---|
| Current version, which merges more cautiously | Claude 37 → 41–44, luna 21–22 → 24–25, gpt-oss 13–16 → 16–18 | 72 | 66 | 4 | 2 |

:::

Shared names increased by 10–20%, and 3% of merges were wrong. F1 changed by no more than ±0.03 for any model.

What to watch for:

- **Two cases remained where a generic name was merged into the name of a specific model.** Both were an X-ray diffractometer with no model named. This direction is not blocked yet.
- **The rule does not stop instruments.** That is because dropping a maker or model name to reach the general name is wanted. They are left to the instructions to the AI.
- **I measured only among 7 papers imported in the same round.** How names merge when added to an already large library was not measured.

## Adding a skill for your field {#skills}

You can add a [skill](/ai-chat-and-ask#skill-where-to-use) to procedure extraction. Its text is added to the end of the internal instructions, and the output format does not change. The default is no skill, and I do not put a field's conventions into the app.

On 7 PDFs and 5 short texts (12 in all), I measured a materials skill that says not to make measurement or evaluation into steps. The table shows the share of measurement and evaluation steps. It is a lower bound, counted by the words in the headings.

| Model | No skill | Materials skill | Skill for a different field (bread baking) |
|---|---|---|---|
| `Claude Opus 4.7` | 26% | 0% | 28% |
| `gpt-oss-120b` | 25% | 1% | 23% |

- **Precision went up.** Step precision went from 0.54 to 0.88 for `Claude Opus 4.7` and from 0.63 to 0.89 for `gpt-oss-120b`. This is the result of the output moving toward the reference's scope. It does not mean the extraction became smarter.
- **I saw no visible drop in recall or in-scope F1.** With 12 papers, a difference of about ±0.1 cannot be told apart.
- **The skill for a different field had no visible effect.** In 24 runs of output, words from baking appeared 0 times. The number of steps and of attributes moved for `gpt-oss-120b`, but with one run only, this cannot be told apart from run-to-run swing.

What to watch for:

- **This skill is a poor fit for a lab that also wants measurement as steps.**
- **I measured one materials skill in English.** A long skill, several skills, a Japanese skill and contradicting instructions were not measured.
- **With `gpt-oss-120b`, some runs copied a whole procedure.** This was 2 of 24 runs with the materials skill, and 1 of 24 without a skill. With this many runs, I cannot say whether the skill increased it. I have not checked whether the copying remained after a rewrite or no rewrite ran.
- **With `gpt-oss-120b`, 7 of 60 runs had not one materials or equipment marker. This also happened without a skill (no skill 3, materials skill 3, bread skill 1), so I cannot say the skill increased it.**

::: details The materials skill I measured (you can copy it as a starting point)

```
This vault records inorganic materials synthesis in our lab. Follow these conventions when the source is a materials paper or protocol.

Scope
- Make steps only for sample preparation: from weighing the raw materials to the final sample that is measured (powder, pellet, ingot, film, crystal).
- Do not make steps for characterization or property measurement (diffraction, microscopy, spectroscopy, transport, magnetic or thermal measurements). If the source reports them, leave them out.

Conditions
- For every heating step, record temperature, holding time, atmosphere and heating or cooling rate as attributes when the source states them. Keep the unit exactly as written.
- For every milling, mixing or pressing step, record time, speed, pressure and the medium (for example the solvent or ball material) when stated.
- Record the nominal composition and the purity of each raw material when stated.

Names
- Name a step by the operation alone (for example "Ball milling", "Calcination", "Sintering", "Annealing", "Quenching"), not by the sample.
- Name an intermediate by what it is after the step (for example "calcined powder", "green pellet", "sintered pellet").
```

:::

## Checking what a plan rests on {#grounding}

When you make a plan note, the AI compares the conditions, materials, instruments and steps with the cited notes and the answer. It adds the result as a [Where this plan comes from](/ai-chat-and-ask#where-the-plan-comes-from) section at the end of the note. It does not judge whether the plan is good.

The check [runs on](/settings#model-by-feature) the **Translation, procedure and plan model** field in Settings (the **Base model** when empty).

From 5 plans I made 15 versions with mistakes planted on purpose, and checked them and the 6 original plans once each.

| Checker | Caught, of the 15 planted versions | Items raised on plans with nothing planted | Of those, false alarms |
|---|---|---|---|
| `Claude Opus 5` | 15 | 6 | 0 |
| `gpt-5.6-luna` | 15 | 6 | 0 |
| `gpt-oss-120b` | 13 | 9 | 8 |

- **`gpt-oss-120b` missed 2 of the planted mistakes.** It took the rewritten preheating temperature as "proposed by the answer". On the original plans with nothing planted, it also did not raise most of the filled-in details that the other two raised.
- **The 3 atmosphere changes it caught were labelled as having no source.** `gpt-oss-120b` may not have caught them for the right reason, because there is a case where it had marked the same condition as having no source on an original plan too.
- **An item that is not raised may still have no grounds.** Real mistakes the check did not raise were not counted.
- **Even without planting, there were items with no source.** Whether to stir, the calcination atmosphere and so on were filled in by the AI while building the plan.
- **All 8 false alarms from `gpt-oss-120b` came from a single check.** It missed conditions written in the answer. Compare the items this model raises with the answer.
- **The check takes time.** The median was 25–41 seconds (the longest took 94 seconds).

What to watch for:

- **There are effectively three kinds of planted mistake.** The rewritten temperature and the added material were the same in all 5 plans.
- **A well-grounded plan can still be a poor experiment.**

### Values in the operation note of each row {#row-values}

This is separate from the check. It is how a plan is made. In the operation note of each row, the first row's value itself is found and replaced. Replacing by name would also change the value of another step that is called "temperature" too. The common procedure is written to hold for every row's values.

## Tried and not adopted {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Attaching a value to the nearest item | Of 131 values not seen before, 60 were attached to a wrong item (sentences written by an AI) | [What an amount or a time belongs to](/evaluations/value-owner-wording) |
| Instructions that only added hand-off names | Operations and materials scores dropped on the short check texts. Steps made only for a name, and copied procedures, appeared | [Extraction accuracy by meaning](/evaluations/extraction-accuracy-by-meaning) |
| The first version of name alignment | Shared names increased by 20–60%, but nearly one merge in ten was wrong | [From papers to the next experiment's plan](/evaluations/papers-to-procedures) |
| Checking a plan in hindsight | Whether the models saw the procedure note or only the title and abstract, one of 3 proposals hit 0.90 of the time, so there was no difference. On hold until the answer key is rebuilt | [The plan's grounding check](/evaluations/plan-grounding-check) |

## How I measured, and the limits {#method}

| | |
|---|---|
| Inputs for extraction | Papers from the public dataset [MatPROV](https://huggingface.co/datasets/MatPROV-project/MatPROV). The reference holds the synthesis procedure only. Extraction used 7 CC-BY PDFs and 5 short texts (as a check), 2 runs each. Name alignment used the 7 PDFs. The skill was measured on the same 12 (7 PDFs and 5 short texts; the sample paper excluded) |
| Scoring of extraction | A judge AI makes a mapping between predictions and the reference, and links are counted in code. Output in English |
| Inputs for what a value belongs to | Another AI that did not know the rules wrote the sentences and the right answers. 60 sentences in each set (40 Japanese, 20 English) |
| Inputs for the plan check | 6 plans made by 3 models from 2 answers that used procedure notes of papers |

Keep these in mind when you read:

- **The measurements are small.** One paper can move the extraction numbers a lot.
- **The judge is an AI.** I used `Claude Opus 5` and `Claude Opus 4.7`. Whether it is lenient toward Claude's output was not checked.
- **The judge differs between measurements.** The scores of the skill measurement cannot be compared with those of the before and after measurement.
- **The sentences for what a value belongs to were written by an AI.** With the way real notes are written, the shares will differ.
- **The accuracy of extraction with Japanese output was not measured.** The reference is in English.
- **One of the examples in the instructions (how to write a raw material and its purity) matches the wording of one check text.** It is an older example.
- **There is no untouched check data.** I measured again on the 7 PDFs used to make the fix. The 5 check texts were also used to find side effects of the intermediate versions. The inputs of the skill measurement are also the same as those used to fix the extraction instructions.
- **The same AI wrote both sets of sentences for what a value belongs to.**
- **The scoring of links is an approximation of the app's rules.**
- **In-scope F1 does not show copying.**

## Update history {#history}

Newest first. The inputs, counts and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-27 | I put the five measurements so far together on this page | — |
| 2026-12-25 | What a value belongs to is now decided by the wording instead of the nearest item. When unclear, it goes to the conditions | [What an amount or a time belongs to](/evaluations/value-owner-wording) |
| 2026-12-21 | I measured a skill, now that one can be added to procedure extraction. I changed neither how it is passed nor the default | [Skills for your field in procedure extraction](/evaluations/skills-in-procedure-extraction) |
| 2026-11-06 | I measured the plan's grounding check with planted mistakes. The hindsight check was put on hold | [The plan's grounding check](/evaluations/plan-grounding-check) |
| 2026-11-06 | I measured again with a scoring that matches by meaning. The weak spots turned out to be links and conditions, and I changed the instructions, including hand-off names. This scoring replaced the exact-match F1 | [Extraction accuracy by meaning](/evaluations/extraction-accuracy-by-meaning) |
| 2026-11-06 | I measured extraction with exact matching of names (operation recall 0.6–0.8). I made name alignment lean toward not merging when unsure | [From papers to the next experiment's plan](/evaluations/papers-to-procedures) |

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
