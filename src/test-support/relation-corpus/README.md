# relation-corpus

A synthetic corpus of Graphium documents (made-up bread/curry notes, no real names or data) and golden
snapshots of every "relation reader": the code that pulls note-to-note, note-to-asset and knowledge links out
of saved documents (PROV export, note index, asset usage, lineage, graphs, MCP tools, sharing, seals).

## Purpose

Before merging the readers into one, pin what each one outputs today. Any change in output, even an
unintended one in a corner case, fails a test. Odd current output is pinned as-is, not fixed.

- `*.ts` here: the corpus (`corpus.ts` builds documents, note index, media index, memos).
- `golden/*.test.ts`: one test file per reader; `golden/__golden__/<reader>/<name>.json`: the snapshots
  (one file per reader and document). `golden/app-inputs.ts` mirrors how app call sites build reader arguments
  (with `file:line` of the original); update it when a call site changes.

## Verify

```
CI=true pnpm vitest run src/test-support
```

`CI=true` makes a missing snapshot an error instead of silently writing it. Each test file also ends with a check
that the files in `__golden__/<reader>/` equal the files the tests write (before and after the run), so a deleted
or orphaned snapshot fails even without `CI=true`.

## When you change output on purpose

1. Run `pnpm vitest run src/test-support -u`.
2. Read the whole diff (`git diff -- src/test-support`): every changed snapshot must be explained by your change.
3. Adding a new snapshot or reader: the file check fails once (files did not exist before the run); run again.
4. Clock, locale, app version and temp paths are normalized (`golden/golden-helpers.ts`); output order is kept as produced.
