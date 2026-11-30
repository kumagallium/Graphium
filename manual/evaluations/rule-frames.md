# Rule frames keep both a condition and a consequence <Badge type="info" text="Measured 2026-11-30 · v0.174" />

**Question.** How accurately is the "rule frame" (condition → consequence) attached to a claim extracted? If I fix the extraction instruction and the checks, does it get better?

**Short answer.** Yes, to a degree. After the fix, rule frames that were both correctly typed and correctly filled rose from 24% to 44% of what came out (gpt-oss-120b, two runs combined). On a made-up set with known answers, every rule it picked up was filled correctly (7 and 7 of 9, up from 6 and 4). Even with a stronger model, only 5 of 10 passed all three points, so errors remain.

## How I measured it

- **Why.** I took 17 rule frames attached to claims in my own notes and judged them on three points: the type fits, the fields are assigned correctly, and it expresses the center of the claim. Only 5 met all three. Many had an empty condition or consequence.
- **Path.** I used the route that re-attaches a structure to existing claims, and ran the same claims through the code before and after the fix.
- **Set 1: made-up, with answers.** 4 notes (bread, measuring materials, running an app, compost) and 24 claims. 9 are rules; 15 are not (definitions, specs, properties of one thing, single observations, decisions, settings). Graded mechanically.
- **Set 2: claims made from my own notes.** 85 claims. Claude Sonnet judged the resulting rule frames on the three points, with before and after hidden.
- **Models.** gpt-oss-120b (2 runs per condition). After the fix only, claude-opus-5 once.

## Results

Set 1 (9 rules, count per run).

| Condition | Picked up as a rule | Of those, fields correct | Non-rule made into a rule |
|---|---|---|---|
| Before / gpt-oss-120b | 7, 7 | 6, 4 | 1, 0 |
| After / gpt-oss-120b | 7, 7 | 7, 7 | 0, 0 |
| After / claude-opus-5 | 9 | 9 | 0 |

Set 2 (judgment of the rule frames that came out, two runs combined).

| Condition | Came out | All three fit | Partly fit | Wrong type |
|---|---|---|---|---|
| Before / gpt-oss-120b | 25 | 6 (24%) | 18 | 1 |
| After / gpt-oss-120b | 27 | 12 (44%) | 11 | 4 |
| After / claude-opus-5 (1 run) | 10 | 5 (50%) | 5 | 0 |

- Of the 25 before the fix, 11 had an empty condition or consequence.
- Quotes thrown out by the check against the source (judgment and observation frames included, per run): 162 and 140 down to 78 and 96 with gpt-oss-120b. 13 with claude-opus-5.

## What I read from it

- **One-sided rules are gone.**
- **Wrongly typed frames went from 1 to 4.** These took a question, a concern, a decision or a procedure as a rule. The counts are too small to call it an increase, but it did not get better.
- **The remaining errors**, in the judge's notes, are a wrongly chosen or missing comparison word, taking the rule's subject itself as the condition, and a limit such as "only" being dropped.
- **Even with the stronger model, 5 of 10 passed all three points.** That is a single run. My guess is that a qualitative rule written in prose does not fit easily into a form made for comparing numbers, but I have not checked it.
- **The direction of a change cannot be matched against text**, so, as before, the user is expected to check it.
- **The fix went in three steps.** With only "both sides required" and "what is not a rule", correctly filled rules on Set 1 stayed at 6 and 4. The model built the rules correctly but took the quote from the claim's title, so the check threw them out. Adding "take the quote from the source" and ignoring commas in the check brought Set 1 to 8 and 9. On Set 2, though, only 4 of 22 (18%) passed all three points, no better than before. Dropping same-item rules, removing a size comparison with no value, and the guidance on comparison words were added on top; that is the "after" row in the tables above. I did not separate which change helped on Set 2.

## What I decided

- **Check:** keep only rules with at least one item on both condition and consequence.
- **Check:** do not keep a rule whose consequence items are all the same as condition items (the same item on both sides cannot be lined up as condition → consequence).
- **Check:** ignore commas when matching a quote. Claim titles are often rephrased without commas, and one comma was discarding correct rules.
- **Check:** for a size comparison with no value, remove only the comparison.
- **Instruction:** I listed what is not a rule (definitions, descriptions of a feature or spec, a property of one thing, decisions), with examples. The condition is "what was changed, the operation added, or the threshold crossed". I wrote how to choose comparison words. When re-attaching a structure to an existing claim, the quote is taken from the source, not from the claim's title or body.
- **Not adopted:** a field for the property of one thing. Almost none of the errors left after the fix had that shape.
- **When it went in:** the four checks and the instruction change went in with this measurement, in the same change. Rule frames already saved with one side only are not rewritten.

## Limits

- One judge, one run. Before and after were judged in separate rounds.
- Run-to-run spread is large (one run of my own notes gave anywhere from 6 to 21 rule frames). 10 of the 12 after the fix came from the first run.
- My notes are mostly development conversation, with few experiment records. Notes with numbers and units may give different results.
- The made-up set was built by the person who wrote the instruction. Its subjects differ from the examples in the instruction.
