# With thousands of knowledge pages, does shortening the title list change the AI's answers? <Badge type="info" text="Measured 2026-12-15 · v0.220.8" />

Current summary: [Chat answers and search](/evaluations/answers-and-search). This page is the record of one measurement.

**Question.** AI chat used to receive a list of the titles of every knowledge page on every turn. The list lets the AI see the whole vault and notice pages that search did not bring up. It has one line per page, so it grows as pages are added. What started this: with 4,466 knowledge pages, a message that only said "hello" took about 124,000 input tokens. For a model that accepts about 131,000 tokens, that is just short of failing to send. So I made the list keep only the titles closest to the question when it is long, and checked whether the answers change.

**In one line.** In the comparison outside the app, shortening the title list took the input from about 107,000 tokens to about 18,000. In the developer's app, the input of one greeting went from 124,006 tokens to 46,763. Across two models and seven questions, neither way of passing the list produced an answer that named a title the AI had not been given.

## How it was measured

| | |
|---|---|
| Data | The developer's knowledge: 4,466 pages (3,004 Claims, 1,142 Topics, 200 Insights, 19 source summaries and others). The full title list is 174,286 characters, about 106,000 tokens |
| The two ways | **Full**: the titles of every page. **Shortened**: every Topic and source summary title, and the 150 Claim and Insight titles closest to the question |
| Questions | Seven questions in Japanese, once each. One greeting, one "what subjects are there", three asking for three points with sources about a given Topic, and two asking for five related page titles |
| Models | GitHub Copilot's `gpt-5.6-luna`, and `gpt-oss-120b` (an open model used through an OpenAI-compatible API) |
| Search | The app's own search code, run outside the app. Search by meaning (embeddings) was not available there. Closeness to the question was decided by matching words and by how recently a page was updated. This is a harder condition than the app |

The pages that search selects and passes with their text are the same in both ways. Only the title list differs.

## Results

| Model | Way | Input (range over 7 questions) | Answers naming a title not given | Citations by title (exact title) |
|---|---|---|---|---|
| Copilot `gpt-5.6-luna` | Full | 106,582-107,973 | 0 | 6 (6) |
| Copilot `gpt-5.6-luna` | Shortened | 17,005-18,402 | 0 | 19 (18) |
| `gpt-oss-120b` | Full | 106,620-108,011 | 0 | 3 (3) |
| `gpt-oss-120b` | Shortened | 17,043-18,440 | 0 | 9 (8) |

- To "what subjects are there", both ways returned the same pillars: materials research, provenance management, knowledge graphs, evaluating AI, and so on
- For the questions asking for five related titles, some of the titles differed between the two ways. Every title on both sides was the title of a real page
- The two inexact titles on the shortened side were real page titles written in a shorter form (both in the "what subjects are there" question). No answer invented a page that does not exist

## What this showed

- **Much of the input was the title list.** Of the list's roughly 106,000 tokens, about 90,000 were the titles of the 3,004 Claims
- **In the app, the input of one greeting went from 124,006 tokens to 46,763** (Copilot `gpt-5.6-luna`, a new chat). The remaining 47,000 or so holds, besides the title list, the app's instructions, skills and the list of connected tools
- **Keeping the Topic titles is enough to answer questions about the whole.** The 1,142 Topic titles take about 12,000 tokens
- **With the shorter list, the AI still did not name titles it had not been given.** The list states how many pages it leaves out, and tells the AI not to conclude that a page does not exist because its title is missing

## What was decided

The title list is shortened only when it is longer than 32,000 characters. Below that, every title is passed as before.

- Topic and source summary titles are all listed up to 24,000 characters. Beyond that, only the ones closest to the question
- For Claims and Insights, only the 150 titles closest to the question are listed
- How the passages found by search are passed does not change

## Limits

- One person's knowledge, seven questions, once each. I did not look at variation
- The comparison outside the app put all 4,466 stored pages in the list. The app leaves archived and trashed pages out of the list, so the list inside the app is shorter than this
- Inside the app, only the input of one greeting was measured (one model, once before and once after)
- Measured without search by meaning. Inside the app, closeness in meaning also counts toward the ranking
- The number 150 was not chosen by comparing it with 100 or 200. It was set as an amount that keeps this part to roughly 4,500 tokens
- I judged the quality of the answers by reading them side by side. They were not scored
- The AI can no longer think of a page from its title when the page is neither found by search nor among the closest 150. This case was not measured
- Not measured on knowledge written mainly in English. The same number of characters takes fewer tokens there
