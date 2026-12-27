# Does a skill for your field change procedure extraction, and does it break anything? <Badge type="info" text="Measured 2026-12-21 · v0.224.0" />

Current summary: [Procedures and plans from papers](/evaluations/papers-and-plans). This page is the record of one measurement.

**What I checked.** In v0.224.0, a skill can also be added to procedure extraction (see [Where a skill applies](/ai-chat-and-ask#skill-where-to-use)). I had not measured this with real models before shipping, so I measured it. I had three questions.

1. Does a skill for the field work? Of the conventions it states, does the output follow the one that is easy to count: "do not make measurement steps"?
2. Does it break extraction? I looked at the score against the reference and at the output format.
3. Is a skill for a different field ignored, as the instructions tell the AI to do?

## How I measured

| | |
|---|---|
| Papers | 12 items from MatPROV whose full text I had saved (the seed paper excluded). Seven are paper PDFs and five are short texts with only the synthesis paragraph, the same set as in [Extraction accuracy by meaning](/evaluations/extraction-accuracy-by-meaning). Thermoelectric, magnetic and ferrite materials, plus quantum-critical single crystals, dielectrics, thin films and others |
| Reference | MatPROV's reference. It holds the synthesis procedure only, not measurement or evaluation |
| Route | The same route the app uses to extract a procedure from a PDF (English output, no vocabulary). Only the skills sent with the request changed. The server was `main` after v0.224.0, with isolated data and the API key from the Keychain |
| Conditions | none (no skill) / materials (the skill below: make steps only for synthesis, put heating and milling conditions in attributes, name steps by the operation) / bakery (four conventions for bread baking, unrelated to a materials paper) |
| Models | Claude Opus 4.7 and gpt-oss-120b. none and materials twice, bakery once |
| Scoring | The same scoring by meaning as in [Extraction accuracy by meaning](/evaluations/extraction-accuracy-by-meaning). The judge model (Claude Opus 4.7) only builds a mapping, and links are counted in code. **The judge is different from that earlier measurement (Claude Opus 5), so do not compare these numbers with the numbers on that page** |
| Shape | A separate count that does not use the judge. It counts the step headings. A step is a measurement or evaluation step when its heading has words such as XRD, SEM or "measur…". Measurements without such a word are missed, so this share is a lower bound |

The skill texts contain no substance names or numbers from the papers that were evaluated.

## The skill I measured

This is the whole text of the materials skill. You can copy it and use it as a starting point for your own.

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

The bakery skill is four conventions for bread baking. I do not print it here.

## Results

### 1. "Do not make measurement steps" was followed

| Condition | Model | Steps per paper | Share of measurement / evaluation steps | Attributes per synthesis step |
|---|---|---|---|---|
| none | Claude Opus 4.7 | 9.8 | 26% | 2.16 |
| materials | Claude Opus 4.7 | 6.0 | 0% | 2.19 |
| bakery | Claude Opus 4.7 | 9.7 | 28% | 2.05 |
| none | gpt-oss-120b | 7.4 | 25% | 1.32 |
| materials | gpt-oss-120b | 9.1 | 1% | 1.58 |
| bakery | gpt-oss-120b | 8.8 | 23% | 1.18 |

- "Do not make steps for measurement or evaluation" was followed by both models. Out of 48 materials runs, a step that the heading words show to be a measurement remained in 1 gpt-oss run (2 headings). Counted by the judge's labels, Claude also had 1 (1/144).
- The share counted by heading words is a lower bound. Counted by the judge's labels, none is 32% for Claude and 28% for gpt-oss, and bakery is 34% and 27%. materials is 0.7% and 0.9%.
- "Keep the conditions as attributes" did not change for Claude (it already kept them) and rose a little for gpt-oss.
- The other conventions in the skill (name steps by the operation, name intermediates by their state after the step, keep units as written) were not measured.

### 2. No visible drop in extraction

Counted over all papers, then divided. In-scope precision is precision with the predictions the judge saw as measurement or evaluation removed from the denominator.

| Condition | Model | Steps P / R / in-scope F1 | Links P / R / in-scope F1 | Conditions P / R / in-scope F1 |
|---|---|---|---|---|
| none | Claude Opus 4.7 | 0.54 / 0.77 / 0.78 | 0.44 / 0.72 / 0.72 | 0.50 / 0.67 / 0.67 |
| materials | Claude Opus 4.7 | 0.88 / 0.77 / 0.82 | 0.79 / 0.73 / 0.76 | 0.71 / 0.67 / 0.69 |
| bakery | Claude Opus 4.7 | 0.53 / 0.79 / 0.80 | 0.45 / 0.72 / 0.74 | 0.48 / 0.68 / 0.69 |
| none | gpt-oss-120b | 0.63 / 0.71 / 0.78 | 0.42 / 0.47 / 0.53 | 0.58 / 0.36 / 0.47 |
| materials | gpt-oss-120b | 0.89 / 0.80 / 0.85 | 0.69 / 0.60 / 0.64 | 0.82 / 0.51 / 0.63 |
| bakery | gpt-oss-120b | 0.60 / 0.76 / 0.79 | 0.48 / 0.54 / 0.61 | 0.67 / 0.49 / 0.61 |

- **Precision (P) rose a lot** (steps 0.54 to 0.88, and 0.63 to 0.89). The reference holds synthesis only, so leaving out measurement steps counts directly. It means the skill moved the output toward the reference's scope. It does not mean the extraction became smarter.
- **I saw no visible drop in recall or in-scope F1.** Claude's differences (+0.02 to +0.04) are as large as the run-to-run swing between two runs (±0.03). Looking at the paired per-paper difference in recall (materials minus none), the mean for Claude's links was -0.005 and the standard deviation 0.17. With 12 papers, a difference of about ±0.1 cannot be told apart.
- **gpt-oss's rise in in-scope F1 (links 0.53 to 0.64, conditions 0.47 to 0.63) cannot be called an effect of what the skill says.** The rise is concentrated in the 3 copying runs (see the section below) and in one paper where, without a skill, the output had empty materials and equipment in both runs. That paper has 14 reference steps, 23% of the 62 in total. Remove those 3 papers from every condition and links go 0.64 to 0.66 and conditions 0.63 to 0.54, so the rise disappears. The bakery skill, from a different field, rose about as much (0.61 and 0.61).
- **Output format:** a procedure heading came out in all 120 runs. For gpt-oss, though, 7 of 60 runs had step headings but not one materials or equipment marker (none 3, materials 3, bakery 1). The share is about the same across conditions, so I cannot say the skill increased it. I did not record how many times the app redrew or rewrote inside a run.

### 3. No visible effect from a skill for a different field

- In the 24 bakery runs, words from baking (hydration, proof, ferment, flour, dough and so on) appeared in the output 0 times.
- Claude had almost the same shape and score as none. For gpt-oss, the number of steps (7.4 to 8.8) and of attributes (1.32 to 1.18) moved, but with one run each, this cannot be told apart from run-to-run swing.

### A point I noticed: gpt-oss copying steps

Distinct precision (which drops when the same step is copied once per sample) fell for gpt-oss with materials (steps 0.69 to 0.46, links 0.50 to 0.37). The cause was 2 copying runs out of 24. They happened in 2 different papers (81 and 21 in-scope steps). Without a skill it also happened once in 24 runs (33 headings, 15 of them in scope). I counted the runs that went past the app's detection threshold (12 or more headings, and 3 times the number of kinds or more).

- Copying is an old failure of gpt-oss. With this many runs, I cannot say whether the skill made it more frequent.
- The app asks for one rewrite when it detects copying. In these 3 runs, either the copying remained after the rewrite or no rewrite ran. I kept no log, so I have not confirmed which.
- Claude had no run past the threshold. If I loosen it to "the same heading 6 or more times", Claude shows some too (none 5, materials 3, bakery 2 runs; gpt-oss 2, 4 and 2).
- Distinct precision is not a measure of copying alone. For a paper with a coarse reference (2 reference steps), many steps map to one reference step even without copying.

## What I decided

- The way skills are passed stays as it is: added to the end of the internal instructions, the output format kept by code, and the AI told to ignore a skill outside its field.
- The default (no skill) does not change. I do not put conventions for materials into the app. A field's name stays out of the app itself.
- I print the text of the skill I measured here, as a sample.

## Limits

- 12 papers, 2 models, 2 runs (bakery once). One paper can move a score a lot.
- The reference holds synthesis steps only. For a lab that also wants measurement as steps, this skill is a poor fit. The skill is written to fit the reference's scope, so the rise in precision is an expected result.
- The judge is Claude Opus 4.7. Whether it is lenient toward Claude's own output was not checked. A separate spot check (the mappings for 2 papers across all conditions, and a word-by-word comparison for every run) found no bias by condition. In 2 or 3 Claude runs the judge seems to have failed (every mapping empty), and they fall about equally in none and materials.
- Of the skill's conventions, I counted only "do not make measurement steps" and the number of attributes.
- I measured one skill (materials, English). A long skill, several skills, a Japanese skill and contradicting instructions (such as "change the format") were not measured.
- Only procedure extraction. The quality of Topics, recording summaries and handwriting reading with a skill added was not measured.

## What I checked on screen (separate from the measurement)

I checked in the app, with no AI called, whether a request carries the skills for recording summaries, handwriting reading and making Knowledge. In all three places, only the skills that chose that place were sent. A skill for another place only, and an older skill with no places chosen, were not. Sorting into Topics does not carry skills, as designed.
