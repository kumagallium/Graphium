# Speed, memory and large data <Badge type="info" text="Updated 2026-12-27" />

This page puts together why Graphium became heavy and how I fixed it, and how I set the limits for handling large data. Each time I measure again, I rewrite the conclusion and the tables here. What I changed, and when, is in the [update history](#history) at the bottom.

<div class="lv-scope">
<span><b>Covers</b> The full-text index, on-device embeddings, and importing and searching data tables</span>
<span><b>Scope</b> The desktop app and the web version. Synthetic data and one real vault. The search limit was measured in Node.js</span>
<span><b>As of</b> The newest measurement is from 2026-12-21 (v0.225)</span>
</div>

## The conclusion for now {#now}

<div class="lv-strip">
<div class="lv-col lv-col-main">
<div class="lv-col-title">Conclusion</div>

**I fixed the causes of the heaviness and set a limit for each place.** Data tables get no row limit. At most 200,000 characters per table go into the search, counted from the top after leaving rows out.

</div>
<div class="lv-col">
<div class="lv-col-title">Why</div>

The causes of the embedding and table freeze problems were the version of the embedding engine and code that processed every row in one go. For the index, the way it was restored was the strongest suspect. In measurements after the fixes, memory and freeze times were smaller. I checked embeddings by running synthetic texts in a loop.

</div>
<div class="lv-col lv-col-gap">
<div class="lv-col-title">What I do not know yet</div>

I have not measured the memory of the index or the embeddings on Windows. I have not measured memory after heavy use either. I have not measured the search limit with files from a real lab.

</div>
</div>

| What happened | Cause | What I changed |
|---|---|---|
| About 20 minutes after launch, the process that draws the window was using about 5 GB | How the full-text index was restored (the strongest suspect) | Changed the storage format of the index to a packed one |
| With **Tidy up for me**, the main process grew to 11–12 GB (as reported from the Mac where it happened) | The runtime bundled with the on-device embedding engine | Pinned the library version and pass 8 texts per batch |
| Dropping a 230,000-row CSV froze the screen for up to about 16 seconds (web version, development server, synthetic CSV) | All rows were processed in one go | Split the import and display work into small slices |

## Restoring the full-text index at startup {#search-index}

The index is now stored packed into typed arrays, and the final shape is built directly from it. A snapshot in the old format is read once the old way and written back. PDF text is not extracted again.

With the library's storage format, a large amount of throwaway allocation was made while restoring. In the replay, that part did not come back even after the index was dropped.

<figure class="lv-fig">
<svg viewBox="0 0 680 310" role="img" aria-label="Process memory in the replay. Before, it grew to 3,823 MB on restore and was 4,570 MB after 200 searches. After, 688 MB and 1,376 MB.">
<g class="lv-a"><line x1="150" y1="20" x2="178" y2="20"/></g><text class="lv-t" x="186" y="25">After (packed format)</text><g class="lv-c"><line x1="370" y1="20" x2="398" y2="20"/></g><text class="lv-t" x="406" y="25">Before (library format)</text><g class="lv-grid">
<line x1="90" y1="50" x2="640" y2="50"/><line x1="90" y1="94" x2="640" y2="94"/><line x1="90" y1="138" x2="640" y2="138"/><line x1="90" y1="182" x2="640" y2="182"/><line x1="90" y1="226" x2="640" y2="226"/><line x1="90" y1="270" x2="640" y2="270"/></g><g class="lv-axis">
<text x="80" y="54" text-anchor="end">5,000</text><text x="80" y="98" text-anchor="end">4,000</text><text x="80" y="142" text-anchor="end">3,000</text><text x="80" y="186" text-anchor="end">2,000</text><text x="80" y="230" text-anchor="end">1,000</text><text x="80" y="274" text-anchor="end">0 MB</text>
<text x="150" y="296" text-anchor="middle">Stored form read</text><text x="290" y="296" text-anchor="middle">Restored</text><text x="430" y="296" text-anchor="middle">After 3 saves</text><text x="570" y="296" text-anchor="middle">After 200 searches</text></g><g class="lv-c lv-line">
<polyline points="150,242.1 290,101.8 430,95.8 570,68.9"/><circle cx="150" cy="242.1" r="4"/><circle cx="290" cy="101.8" r="4"/><circle cx="430" cy="95.8" r="4"/><circle cx="570" cy="68.9" r="4"/></g><g class="lv-a lv-line">
<polyline points="150,261.4 290,239.7 430,232.1 570,209.5"/><circle cx="150" cy="261.4" r="4"/><circle cx="290" cy="239.7" r="4"/><circle cx="430" cy="232.1" r="4"/><circle cx="570" cy="209.5" r="4"/></g>
<text class="lv-t lv-num" x="140" y="242" text-anchor="end">633</text><text class="lv-t lv-num" x="290" y="90" text-anchor="middle">3,823</text><text class="lv-t lv-num" x="430" y="84" text-anchor="middle">3,960</text><text class="lv-t lv-num" x="570" y="62" text-anchor="middle">4,570</text>
<text class="lv-t lv-num" x="140" y="266" text-anchor="end">195</text><text class="lv-t lv-num" x="290" y="261" text-anchor="middle">688</text><text class="lv-t lv-num" x="430" y="254" text-anchor="middle">862</text><text class="lv-t lv-num" x="570" y="200" text-anchor="middle">1,376</text>
</svg>
<figcaption>Figure 1: Process memory in the replay (MB). The JavaScriptCore shell on an M1 Max Mac read 39,358 passages built from a real vault. One run per condition. PDF text is an approximation taken with <code>pdftotext</code>. The shell returned almost no freed memory to the OS, so the values show how far memory grew. The real app may come down from there.</figcaption>
</figure>

The live heap after the restore was 487 MB before and 518 MB after. The weight was not in the index itself but in how it was restored.

I also checked the real app on the same vault (about 2,700 knowledge pages and 627 PDFs). These are readings of the process that draws the window, taken from outside on an M1 Max Mac. Before is the released v0.129.8, and after is a debug build of the fix branch.

| | Before (v0.129.8) | After, first launch (rewrites) | After, second launch |
|---|---|---|---|
| From one minute after launch | 5.0–5.6 GB (from 22 minutes) | 5.0–6.4 GB (from 5 minutes) | 1.0–2.6 GB |
| Recorded peak | 7.1 GB | 6.4 GB | 4.6 GB |

Keep these in mind:

- Before is about 20 minutes of ordinary use, and after is just 6 minutes left idle after launch. The app was not used the same way.
- The first launch after updating goes through the old restore, so it weighed the same as before.
- Even on the second launch, memory rose to 4.2 GB at 35 seconds and then came down. I did not break it down.
- The real app before the fix had 3.6 GB of small blocks. How much of that was unreturned was not checked directly.
- Reading every embedding each time you search by meaning (87 MB), and rewriting the whole index whenever it changes, were not changed in this measurement.

## On-device embeddings {#embedding}

`fastembed` is now pinned to 5.13.0 (ONNX Runtime 1.23.2) and embeds 8 texts at a time. No setting changes on your side.

The next table shows the results of embedding 32 synthetic texts of about 3,000 characters (512 tokens each) with the default `bge-m3`. I checked this with a debug build on an M1 Max Mac, by running synthetic texts in a loop.

| Version | Texts per batch | Result |
|---|---|---|
| `fastembed` 7.5 (ONNX Runtime 1.31, before) | 32 | Not finished after 40 s. Large allocations at 39 GB and still growing |
| `fastembed` 5.13 (ONNX Runtime 1.23) | 32 | 6.5 s. Large allocations peak at 3.2 GB |
| `fastembed` 5.13 (ONNX Runtime 1.23) | 8 (adopted) | 6.5 s. Large allocations peak at 1.4 GB |

What changed between the two builds is the bundled runtime. The model files, the tokenizer settings and the calls are the same.

- With the 600 MB model loaded, the whole process was about 2.4 GB.
- The peak stays after inference. The app unloads the model 10 minutes after its last use, so expect about 2.4 GB until then. The 10 minutes is the app's rule, not something measured here.
- The text used for the load is synthetic, chosen to hit the cut. The table is a worst case for a 32-section page, not an average.
- The memory the web view uses while re-reading PDF sources during tidy-up (2–4 GB on a knowledge base of about 2,300 pages) is a separate matter. It was not changed in this measurement.

## Importing and showing large data tables {#large-tables}

Data tables get no row limit. For a file over 20,000 rows, the import screen converts only the first 2,000 rows. Converting all rows happens in slices when the data table displays it.

<figure class="lv-fig">
<svg viewBox="0 0 680 290" role="img" aria-label="Longest freeze in the web version. Until the import screen opens, it went from 16.3–17.1 seconds to 0.50–0.55 seconds, and the other three steps also got shorter.">
<g class="lv-c"><circle cx="216" cy="18" r="5"/></g><text class="lv-t" x="228" y="23">Old</text><g class="lv-a"><circle cx="276" cy="18" r="5"/></g><text class="lv-t" x="288" y="23">New</text><g class="lv-grid"><line x1="210" y1="36" x2="210" y2="244"/><line x1="310" y1="36" x2="310" y2="244"/><line x1="410" y1="36" x2="410" y2="244"/><line x1="510" y1="36" x2="510" y2="244"/><line x1="610" y1="36" x2="610" y2="244"/>
</g><g class="lv-axis"><text x="210" y="262" text-anchor="middle">0</text><text x="310" y="262" text-anchor="middle">5</text><text x="410" y="262" text-anchor="middle">10</text><text x="510" y="262" text-anchor="middle">15</text><text x="610" y="262" text-anchor="middle">20</text><text x="410" y="282" text-anchor="middle">Longest single freeze (s)</text></g><text class="lv-t" x="196" y="64" text-anchor="end">Import screen opens</text>
<text class="lv-t" x="196" y="116" text-anchor="end">Confirm to table shown</text><text class="lv-t" x="196" y="168" text-anchor="end">Typing 31 characters</text><text class="lv-t" x="196" y="220" text-anchor="end">Reopen to table shown</text><g class="lv-c"><line x1="536" y1="50" x2="552" y2="50"/><circle cx="536" cy="50" r="5"/><circle cx="552" cy="50" r="5"/><text class="lv-t lv-num" x="560" y="40" text-anchor="middle">16.3–17.1</text>
<line x1="246" y1="102" x2="248" y2="102"/><circle cx="246" cy="102" r="5"/><circle cx="248" cy="102" r="5"/><text class="lv-t lv-num" x="260" y="92" text-anchor="middle">1.8–1.9</text><line x1="240" y1="154" x2="242" y2="154"/><circle cx="240" cy="154" r="5"/><circle cx="242" cy="154" r="5"/><text class="lv-t lv-num" x="260" y="144" text-anchor="middle">1.5–1.6</text>
<line x1="362" y1="206" x2="364" y2="206"/><circle cx="362" cy="206" r="5"/><circle cx="364" cy="206" r="5"/><text class="lv-t lv-num" x="360" y="196" text-anchor="middle">7.6–7.7</text></g><g class="lv-a"><circle cx="220" cy="70" r="5"/><circle cx="221" cy="70" r="5"/><text class="lv-t lv-num" x="233" y="75">0.50–0.55</text>
<circle cx="211.2" cy="122" r="5"/><circle cx="214" cy="122" r="5"/><text class="lv-t lv-num" x="226" y="127">0.06–0.20</text><circle cx="210.6" cy="174" r="5"/><text class="lv-t lv-num" x="223" y="179">0.03 or less</text><circle cx="213" cy="226" r="5"/><circle cx="214.4" cy="226" r="5"/><text class="lv-t lv-num" x="226" y="231">0.15–0.22</text></g>
</svg>
<figcaption>Figure 2: Longest single freeze (seconds). A synthetic CSV (230,000 rows × 16 columns, 188 MB) in the web version (development server, headless Chromium). The ranges are over 2 runs before the fix and 5 after.</figcaption>
</figure>

The freezes got shorter, but the time from confirming to the table appearing got longer, from 2.3–2.6 seconds to 4.1–4.3 seconds. The time until the import screen opens went from 16.7–17.6 seconds to about 0.8 seconds.

### Desktop app {#desktop}

I ran the same synthetic data once through a build that had every fix and was built with the same optimisation as a release. The machine was an M1 Max Mac. The desktop app before the fixes was not measured.

From confirming until the data table appeared took 6.1 seconds, and the longest freeze was 1.0 second.

::: details See the time for each step

| Step | Time taken | Longest single freeze |
|---|---|---|
| Dropping the file until the import screen opens | 0.7 s | 0.5 s |
| Confirming until the data table appears | 6.1 s | 1.0 s |
| Typing 31 characters in the body | — | 0.01 s |
| Reloading until the data table appears | 6.0 s | 1.1 s |

:::

- The memory of the process that draws the window peaked at 3.2 GB during the import and was 2.1 GB after reopening.
- Confirming and reopening were slower than in the web version because, at the time of the measurement, an asset was passed as a base64 string of the whole file. The screen stalled during decoding and encoding. I later changed how saving hands data over (v0.232.0) and how large files are read, but I have not measured again.

### Filtering, charts and previews {#large-views}

- **Bringing in only part of a file.** With the [Filter section](/notes-and-editor#bringing-in-part-of-a-file) of v0.144.0 and the same synthetic data, it took 3.6 seconds from opening the section until every row and column had been read, with a longest freeze of 0.09 seconds (web version, development server, headless Chromium, one run; not checked in the desktop app). While the section stays closed, the whole file is not read. It is read when the section is collapsed with conditions or chosen columns still set, and when a filtered table is imported again.
- **Charts.** A series with more than 4,000 points is thinned for drawing only. With a 4-column version of the same synthetic data, confirming until the chart is drawn went from 45.3–50.0 seconds to 1.2 seconds. Stacking and normalisation are computed from every point.
- **Asset preview.** It renders the first 1,000 rows and 200 columns and states the number of rows and columns of the whole table. Sorting works on all rows.
- The chart and preview numbers come from a different measurement than the desktop app table above. The record does not state the measurement environment.

Keep these in mind:

- Freeze times are mainly from one shape, 230,000 rows × 16 columns. Tables with more columns and larger files were not measured.
- Scrolling and sorting the data table were not measured.
- Both the file's text and the converted rows are kept in memory.
- The delimiter and end row are inferred from the first 5,000 lines and the end of the file. This can be wrong for a file whose preamble is longer than 5,000 lines, among others. Both can be corrected by hand.
- When a data table has a computed column added, the columns are read again on every edit.
- The path where a chart reads a large asset directly converts all rows in one go.
- Assets over 128 MB are not checked for duplicates.

## How much of a table goes into the search {#table-search}

At most 200,000 characters of one table go into the search, counted from the top after leaving rows out. That is about 6,000 rows of 30 characters. The sheets of an `.xlsx` and the older `.xls` use the same limit. The app reads the contents of files smaller than 40 MB (about 41.94 million bytes).

Rows that hold only numbers are left out. When rows repeat the same words and only the numbers differ, only the first one is kept.

The next table shows the results of running CSVs made by a program through Node.js (one run per condition).

| CSV made | Size | Memory growth (limit of 2 million / 200,000 characters) |
|---|---|---|
| 1.8 million rows of numbers only | 41.9 MB | 0 MB / 1 MB |
| 1 million rows of numbers plus "normal" or "warning" (in Japanese) | 38.7 MB | 1 MB / 0 MB |
| 700,000 rows, each with a different sample name and lot number | 39.6 MB | **79 MB / 8 MB** |
| 5,000 rows of the same shape | 0.3 MB | 6 MB / 7 MB |

The limit only matters for large tables where the words keep changing from row to row. The 5,000-row table fit in full under 200,000 characters.

- A table cannot be found by a word that appears only after the limit. What goes into the search is described in [Finding tables by their contents](/materials-and-citations#searching-tables).
- Memory growth is what stays after indexing. Memory used for a moment while reading was not measured.
- Only CSV was measured. The memory needed to open an `.xlsx` or `.xls` was not measured.
- Only two limits were compared. This does not show that 200,000 is the best value.
- These are values for one table at a time. A workbook with many sheets adds more. A vault with hundreds of large tables was not measured.

## What I tried and did not adopt {#not-adopted}

| What I tried | What I found | The record from then |
|---|---|---|
| Indexing up to 2 million characters of one table | With one made-up CSV of about 40 MB, memory grew by 79 MB | [How much of a table to index](/evaluations/table-search-limit) |
| For embeddings, using one inference thread, disabling KleidiAI, disabling pre-packing, disabling memory patterns | With ONNX Runtime 1.31, none of them changed the result (each added on top of an arena-off run) | [Memory while tidying up](/evaluations/embedding-memory) |
| Checking file reads over the native bridge as a candidate cause | Reading a 10 MB file 180 times left the main process between 170 and 260 MB. It was not the cause | [Memory while tidying up](/evaluations/embedding-memory) |
| Using `scheduler.yield` to hand control back between slices | No rendered frames appeared during the conversion (about 1.6 seconds). I switched to `MessageChannel` | [Large data tables](/evaluations/large-data-tables) |

## How I measured, and the limits {#method}

| | |
|---|---|
| Machine | Apple M1 Max, 64 GB Mac. The machine was not recorded for the measurements of charts, previews, filtering and the search limit |
| Data | One real vault for the index. Synthetic data for embeddings, data tables and the search limit |
| Freeze time | The lateness of a 10 ms timer. I looked at the longest single delay (data tables in the web version) |
| Runs | One per condition for the index replay and embeddings. Data tables: 2 before and 5 after in the web version, 1 in the desktop app |

Keep these in mind when you read:

- **Every measurement with a recorded machine used an M1 Max, 64 GB Mac.** I do not know the values on other hardware.
- **The index and embeddings were not measured on Windows.** The index was not measured in the web version (Chrome) either.
- **Synthetic data differs from real files.**
- **The kind of memory differs between measurements.** There are values for the whole process, large allocations and heap. They cannot be compared directly.
- **The memory for the search limit is the Node.js heap.** It is not the actual memory of the app's window. In the index measurement, the live size differed by about two times between engines.

## Update history {#history}

Newest first. The conditions and detailed results of each round are in the linked record.

| Date | What changed | The record from then |
|---|---|---|
| 2026-12-27 | I put the four measurements so far together on this page | — |
| 2026-12-21 | I set the amount of a table that goes into the search to 200,000 characters per table | [How much of a table to index](/evaluations/table-search-limit) |
| 2026-11-18 | I split the import and display of large data tables into small slices, and decided not to add a row limit. Later I fixed charts and previews, and also measured the desktop app and filtering (v0.144.0) | [Large data tables](/evaluations/large-data-tables) |
| 2026-11-11 | I changed the storage format of the full-text index to one packed into typed arrays | [Memory of the search index](/evaluations/search-index-memory) |
| 2026-11-05 | I pinned the embedding engine to `fastembed` 5.13.0 and made it pass 8 texts per batch | [Memory while tidying up](/evaluations/embedding-memory) |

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
