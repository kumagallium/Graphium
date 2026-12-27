# Can the wording tell what an amount or a time belongs to? <Badge type="info" text="Measured 2026-12-25 · v0.233" />

Current summary: [Procedures and plans from papers](/evaluations/papers-and-plans). This page is the record of one measurement.

**Question.** Take "Mix 5 g TiO2 and 12 g BaCO3 in a mortar for 30 min" and label the values as **Parameter**. Until now a value was attached to the nearest item. In Japanese word order, 12 g sits right next to the mortar, so it was recorded as a value of the mortar. If we look at the wording, can each value go to the right item?

**Short answer.** It removes most of the errors. On 60 sentences not seen before, with 131 values, the values attached to a wrong item fell from 60 to 3, and the correct ones rose from 71 to 100. The other 28 were not attached to an item and went to the step's conditions. **What we decided:** new labels are placed by wording, and go to the conditions when the wording is unclear. Putting the cursor on a value shows what it belongs to and lets you change it.

## Method

| | |
|---|---|
| Sentences | Two sets of 60 short sentences in the style of lab and kitchen records (40 Japanese and 20 English in each). 148 and 131 labeled values |
| How they were made | Another AI (Claude) that did not know the rules wrote the sentences together with the right answers. They are not sentences from real notes |
| Order | The first set was scored once, then the rules were revised. The revised rules were scored once on the second set, which had not been looked at |
| Compared | The previous way (the nearest item in the paragraph) and the wording rules |
| Scoring | For each value: attached to the right place, attached to a wrong item, or put in the conditions when it belonged to an item |

For values that belong to several items ("mixed at 98:2"), all the right items were listed, and putting the value in the conditions was counted as "went to the conditions". Attaching it to only one of them was counted as "wrong item" (3 values in each set with the nearest-item way).

## Results

| Set | Way | Right | Wrong item | Went to the conditions |
|---|---|---|---|---|
| First (148 values) | Nearest item | 86 | 62 | 0 |
| First (148 values) | Wording, before revision | 113 | 2 | 33 |
| **Second (131 values)** | Nearest item | 71 | 60 | 0 |
| **Second (131 values)** | Wording, after revision | 100 | 3 | 28 |

Scoring the first set again with the revised rules gives 135 right, but the rules were revised by looking at that set, so we do not use that number as a guide.

The 28 values that went to the conditions were mostly of these kinds:

- Values that belong to several items ("LiOH and Co3O4, Li/Co = 1.05")
- Values named by a property the rules do not know (sugar content, sheet resistance, surface area)
- Sentences with many other words between the item and the value

## How to read this

- **What fell is the "attached to the wrong thing" error.** A value on a wrong item is hard to notice when you read back, and it stays in the graph
- **In exchange, more values go to the conditions.** A value you wanted under what you used appears under the step's **Conditions**. It is in plain sight, and you can click the value to change it

## What we decided

- **New labels are placed by wording.** Temperature, time, rotation speed and pressure are conditions. Amounts such as "5 g of A" belong to A
- **When unclear, a value goes to the conditions.** A mistake there is easier to notice than one on a nearby item
- **Labels you already have do not change.** Rewriting them would silently change graphs you have already read
- **We do not keep adding rules to fit these sentences.** The rest is left to changing it by hand

## Limits

- The sentences were written by an AI. With the way real notes are written, the shares will differ.
- The same AI wrote both sets, so their wording may be alike.
- Each set was scored once. The numbers are too small to compare languages or fields.
- Languages other than Japanese and English were not measured. Korean has only basic rules, and their accuracy has not been checked.
