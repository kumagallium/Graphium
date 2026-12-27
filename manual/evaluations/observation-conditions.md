# An observation keeps the conditions it was made under <Badge type="info" text="Measured 2026-11-30 · v0.174" />

Current summary: [Building knowledge](/evaluations/knowledge). This page is the record of one measurement.

**Question.** Many claims made from experiment records are classed as a single observation (55 to 62 of 71 in [the earlier measurement](/evaluations/rule-frames)). The observation frame held only the thing observed and the result, so the "under this condition, this happened" side was dropped. If I add a condition field to the observation frame, do conditions go in correctly?

**Short answer.** The field works as a place for conditions. With both models, nearly all the conditions that went in really were conditions. Whether the contents of the field were right split sharply by model: with gpt-oss-120b, 4 of 40 judged were right, and with GPT-6.2-Sol, 34 of 40. This is one field of experiment records, so I read it as a rough guide, not a settled result.

## How I measured it

- **Path.** I used the route that re-attaches a structure to existing claims, and ran the same claims through the code before and after the change, two runs each.
- **Set 1: made-up, with answers.** 50 claims (bread, measuring materials, running an app, compost, sintering, battery cycling, yeast culture, adhesive bonding). 21 are rules and 8 are single observations with a condition. Graded mechanically.
- **Set 2: claims made from my own experiment records.** 71 claims that contain a number with a unit.
- **Models.** gpt-oss-120b and GPT-6.2-Sol (a ChatGPT plan).
- **Judgment.** From the Set 2 results that had an observation with conditions, I took 40 per model. Claude Sonnet judged three points: is it really a condition, do the field's contents (item, comparison, value, unit) match the quote, and does it express the center of the claim (what was done, what happened).

## Results

Set 1 (counts per run).

| Condition / model | Rules (of 21): fields also correct | Non-rule made into a rule | Observations (of 8): condition caught |
|---|---|---|---|
| Before / gpt-oss-120b | 19, 20 | 1, 0 | 0, 0 |
| After / gpt-oss-120b | 20, 18 | 0, 0 | 3, 4 |
| Before / GPT-6.2-Sol | 20, 19 | 0, 0 | 0, 0 |
| After / GPT-6.2-Sol | 19, 21 | 0, 0 | 8, 8 |

Set 2, after the change (counts per run, of 71 claims).

| Model | Observations with conditions | Condition items | With a value | Item name is the value itself |
|---|---|---|---|---|
| gpt-oss-120b | 18, 30 | 33, 54 | 26, 50 | 30 of 74 (within the 40 judged) |
| GPT-6.2-Sol | 59, 57 | 145, 136 | 118, 110 | 4, 2 |

Judgment (40 per model).

| Model | Is a condition | Contents correct | Expresses the center | All three |
|---|---|---|---|---|
| gpt-oss-120b | 38 | 4 | 30 | 2 |
| GPT-6.2-Sol | 37 | 34 | 37 | 28 |

## What I read from it

- **It works as a place for conditions.** With both models, most of what went in was really a condition.
- **The contents split by model.** With gpt-oss-120b, the item name often became the value itself, such as "1000℃" or "5 min". The source says "held at 1000℃ for 5 minutes" without naming the quantity, and an item name can only use words from the source. The values and units went in correctly.
- **With GPT-6.2-Sol this shape rarely appeared** (4 and 2 of 145 and 136 condition items). The 30 of 74 for gpt-oss-120b is counted inside the 40 judged frames, so the two are not directly comparable.
- **A repeated error with GPT-6.2-Sol** was putting the start point of a phenomenon (a result) into the condition (3 of 40).
- **In an intermediate version** with no instruction to enter setting values, gpt-oss-120b often entered only "exists" and dropped the temperature or time along with its value (valueless "exists": 17 and 11 over two runs; 6 and 3 after the instruction). That version had more that fit all three points (11 of 40). Frames judged right in their contents were 26 in the intermediate version and 4 after the instruction. My guess is that the item-name errors became visible once values went in, but I have not checked it.

## What I decided

- **Adopted:** an optional "conditions" field on the observation frame. It has the same shape as a rule's condition (item, comparison, value, unit, quote from the source) and goes through the same checks as the result: the quote is in the source, and the value and unit are inside the quote. A condition on the same item as the result is dropped. Whether an observation is kept is still decided by whether it has a result.
- **Instruction:** put in conditions only what the claim says "under this condition". If settings (temperature, time, amount, size) are written, enter the value. A relation seen in one experiment becomes an observation with conditions, not a rule. Where the source omits the quantity's name ("this time 0.4 mm was used"), keep it if the value is inside the quote and the item name appears somewhere in the source. Settings for the whole procedure (equipment, settings not directly tied to the claim) stay in their separate field.
- **Not adopted:** having the model supply a quantity name that is not in the source, marked as inferred. With the stronger model it was hardly needed, so I am not adding it now.

## Limits

- One judge, one run. Different models and versions were judged in separate rounds.
- Set 2 is experiment records from one field.
- Run-to-run spread is large (gpt-oss-120b gave 18 and 30 observations with conditions).
- Before the change there are no conditions, so Set 2 was judged only after.
- The made-up set was built by the person who wrote the instruction. Its subjects differ from the examples in the instruction.
