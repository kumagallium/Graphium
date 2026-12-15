# With 300 tools connected, can the AI still reach the one it needs? <Badge type="info" text="Measured 2026-12-15 · development build after v0.220.3" />

**Question.** Until now, Graphium sent the AI the full definition (name, description and input shape) of every tool on the MCP servers connected to the chat. What started this: with many servers connected (312 tools), a plain "hello" made the input about 200,000 tokens, and a model with a context of about 130,000 tokens could not take it. When the definitions add up to a large amount, Graphium can send, instead, a short list of tool names for each server plus two tools, one to search for tools and one to call a tool by name. Can the AI still reach the tool it needs?

**Short answer.** When I stopped sending every definition and sent the list plus search and call instead, the input for a greeting went from about 92,000 tokens to 2,000-3,000, and four models passed 10 to 11 of 11 questions.

## How I measured it

| | |
|---|---|
| Tools | 306 tools I made for the test (13 servers). What they return is fixed; they are not real MCP servers. With every definition sent, one greeting is about 92,000 input tokens (by the provider's count) |
| Version | A development build from 2026-12-15 (the one after v0.220.3) |
| Tasks | 11 questions in Japanese, once each. 9 need a tool (a weather forecast, a crystal structure, the SMILES of a compound, a paper search, adding an appointment, a translation, listing issues, an exchange rate, and opening a tool whose name has a dot) and 2 do not (a greeting and an addition) |
| Pass condition | For a question that needs a tool: call the right tool with the required fields and return the answer. For one that does not: answer without calling any tool |
| Models | Claude Opus 5, GitHub Copilot `gpt-5.6-luna`, `gpt-oss-120b` (an open model used through an OpenAI-compatible API) and `gemma-4-31B` (also an open model used through an API) |

## Results

| Model | Passed (of 11) | Greeting input (with replacement) | Input for questions that use a tool (median) |
|---|---|---|---|
| Claude Opus 5 | 11 | 3,177 | about 17,000 |
| GitHub Copilot `gpt-5.6-luna` | 11 | 1,923 | about 10,700 |
| `gpt-oss-120b` | 10 | 1,979 | about 10,200 |
| `gemma-4-31B` | 10 | 2,302 | about 12,000 |

The two that failed:

- `gpt-oss-120b`: for "look up the SMILES of aspirin", it answered from its own knowledge without using a tool (the SMILES it gave was correct)
- `gemma-4-31B`: when calling the tool whose name has a dot, it wrote the required field `id` as `name`. After I added a fix, "if a required field is missing, don't call the tool; return the input shape", I ran the same question 6 times and it passed 6 times (2 of 4 before the fix)

On the 2 questions that need no tool, all four models (8 runs in total) called no tool.

**Compared with no replacement (every definition sent)**

- The greeting input was 92,207 with `gpt-oss-120b` and 92,158 with Copilot `gpt-5.6-luna`
- For the question that opens the tool whose name has a dot, Copilot used 369,365 without replacement and 38,063 with it

## What I learned

- **The input for questions that need no tool, such as a greeting, dropped a lot.** About 92,000 tokens became 2,000-3,000
- **For questions that need a tool, the models reached the right tool on most of them (the 2 misses are above).** The input is about 10,000-17,000 tokens at the median. That is the search round trip and the call round trip added together, and it stays below one round trip with every definition sent (about 92,000)
- **Smaller models sometimes mix up the names of input fields after searching.** `gemma-4-31B` is an example. With the fix that returns the input shape instead of calling when a required field is missing, the same question passed 6 times out of 6
- **Tools whose names contain a dot are passed in a usable form.** The AI provider rejects the whole conversation if even one name has a character other than letters, digits, `_` and `-`. So the name is rewritten only when it is passed to the AI (`studio.open` becomes `studio_open`). The screen and the approval prompt show the original name

## What I decided

Replace only when the definitions add up to a large amount (about 23,000 tokens or more). Below that, every definition is sent as before. The switch is automatic.

## Limits

- The tools were made for the test and return fixed content. I did not measure with real MCP servers
- Each question was asked once. I did not look at the spread
- I did not measure how many of the 11 questions are answered correctly without replacement. Only the amount of input was compared
- `Kimi-K2.6` was answered with "not available" by its provider, so I could not measure it
- I did not measure Gemini
