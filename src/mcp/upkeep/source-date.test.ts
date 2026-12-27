import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INDEX_SCHEMA_VERSION } from "../../features/navigation/index-file";
import { resetSearchIndex } from "../search";
import { setSourceDate } from "./source-date";
import { listOperations, undoOperation } from "./tools";

const ctx = { getClientName: () => "test-client" };
let root: string;
const p = (...s: string[]) => join(root, ...s);
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const noteOf = (id: string) => readJson(p("notes", `${id}.json`));
const entryOf = (id: string) =>
  readJson(p("appdata", "note-index.json")).notes.find((n: { noteId: string }) => n.noteId === id);

const CREATED = "2026-11-22T01:00:00.000Z";

function humanNote(title: string, extra: Record<string, unknown> = {}) {
  return {
    version: 2,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "本文", styles: {} }], children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "human",
    noteContexts: ["公開情報/論文"],
    createdAt: CREATED,
    modifiedAt: CREATED,
    ...extra,
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "set-source-date-"));
  for (const d of ["notes", "wiki", "appdata"]) mkdirSync(p(d), { recursive: true });
  writeFileSync(p("notes", "paper.json"), JSON.stringify(humanNote("2012 年の論文")));
  writeFileSync(p("notes", "blog.json"), JSON.stringify(humanNote("ブログ", { sourceDate: "2026-11" })));
  writeFileSync(p("wiki", "t1.json"), JSON.stringify({ ...humanNote("トピック"), source: "ai", wikiMeta: { kind: "topic" } }));
  writeFileSync(
    p("appdata", "note-index.json"),
    JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: CREATED, notes: [] }),
  );
  resetSearchIndex();
});
afterEach(() => {
  resetSearchIndex();
  rmSync(root, { recursive: true, force: true });
});

describe("set_source_date", () => {
  it("大文字小文字の違う ID でも、索引の項目は実際のファイル名の 1 件だけになる", async () => {
    await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2011" }] }, ctx, root);
    await setSourceDate({ items: [{ noteId: "PAPER", sourceDate: "2012" }] }, ctx, root);
    const ids = readJson(p("appdata", "note-index.json")).notes.map((n: { noteId: string }) => n.noteId);
    expect(ids).toEqual(["paper"]);
    expect(noteOf("paper").sourceDate).toBe("2012");
    // 同じノートを 2 通りの表記で同時に渡すと、重複として断る
    const out = await setSourceDate(
      { items: [{ noteId: "paper", sourceDate: "2013" }, { noteId: "Paper", sourceDate: "2014" }] },
      ctx,
      root,
    );
    expect(out).toContain("2 回");
    expect(noteOf("paper").sourceDate).toBe("2012");
  });

  it("資料の日付だけを書き、作成日時・本文・フォルダは変えず、索引と編集の記録に残す", async () => {
    const reply = await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2012年3月" }] }, ctx, root);
    expect(reply).toContain("1 件のノートに資料の日付を付けました");
    expect(reply).toContain("前 なし → 2012-03");

    const doc = noteOf("paper");
    expect(doc.sourceDate).toBe("2012-03");
    expect(doc.createdAt).toBe(CREATED);
    expect(doc.noteContexts).toEqual(["公開情報/論文"]);
    expect(doc.pages[0].blocks[0].content[0].text).toBe("本文");
    // 更新日時は変えない（まとめて付けても一覧の更新順を崩さない）
    expect(doc.modifiedAt).toBe(CREATED);

    const acts = Object.values(doc.documentProvenance.activities) as { type: string }[];
    expect(acts.map((a) => a.type)).toContain("source_date_set");
    const agents = Object.values(doc.documentProvenance.agents) as { label: string; type: string }[];
    expect(agents.some((a) => a.label === "graphium-mcp (test-client)" && a.type === "ai")).toBe(true);

    expect(entryOf("paper")?.sourceDate).toBe("2012-03");
  });

  it("null で外せる・同じ値なら何もしない", async () => {
    expect(await setSourceDate({ items: [{ noteId: "blog", sourceDate: "2026-11" }] }, ctx, root)).toContain(
      "変える必要のあるノートはありませんでした",
    );
    const reply = await setSourceDate({ items: [{ noteId: "blog", sourceDate: null }] }, ctx, root);
    expect(reply).toContain("前 2026-11 → なし（外した）");
    expect(noteOf("blog").sourceDate).toBeUndefined();
  });

  it("1 件でも読めない日付・無いノート・ナレッジのページがあれば、どれも書かない", async () => {
    const reply = await setSourceDate(
      {
        items: [
          { noteId: "paper", sourceDate: "2012" },
          { noteId: "blog", sourceDate: "そのうち" },
          { noteId: "t1", sourceDate: "2020" },
          { noteId: "nope", sourceDate: "2020" },
        ],
      },
      ctx,
      root,
    );
    expect(reply).toMatch(/^INVALID_ARGUMENT/);
    expect(reply).toContain("そのうち");
    expect(reply).toContain("t1");
    expect(reply).toContain("nope");
    expect(noteOf("paper").sourceDate).toBeUndefined();
    expect(noteOf("blog").sourceDate).toBe("2026-11");
  });

  it("日付の種類を付け、省略なら保ち、日付を外すと種類も外れる", async () => {
    await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2012-03", sourceDateKind: "published" }] }, ctx, root);
    expect(noteOf("paper").sourceDateKind).toBe("published");
    expect(entryOf("paper")?.sourceDateKind).toBe("published");
    await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2012-03-15" }] }, ctx, root);
    expect(noteOf("paper").sourceDateKind).toBe("published");
    await setSourceDate({ items: [{ noteId: "paper", sourceDate: null }] }, ctx, root);
    expect(noteOf("paper").sourceDate).toBeUndefined();
    expect(noteOf("paper").sourceDateKind).toBeUndefined();
  });

  it("付け直しを繰り返しても編集の記録は続けて増えない", async () => {
    for (const d of ["2012", "2013", "2012", "2013"]) {
      await setSourceDate({ items: [{ noteId: "paper", sourceDate: d }] }, ctx, root);
    }
    const acts = noteOf("paper").documentProvenance.activities as { type: string }[];
    expect(acts.filter((a) => a.type === "source_date_set")).toHaveLength(1);
    expect(noteOf("paper").sourceDate).toBe("2013");
  });

  it("形の壊れたノートは、先に確かめる段で弾き、ほかのノートも書かない", async () => {
    writeFileSync(p("notes", "broken.json"), JSON.stringify({ title: "pages が無い" }));
    const reply = await setSourceDate(
      { items: [{ noteId: "paper", sourceDate: "2012" }, { noteId: "broken", sourceDate: "2012" }] },
      ctx,
      root,
    );
    expect(reply).toMatch(/^INVALID_ARGUMENT/);
    expect(noteOf("paper").sourceDate).toBeUndefined();
  });

  it("Graphium の起動中は断る", async () => {
    writeFileSync(p("appdata", "app-heartbeat.json"), JSON.stringify({ via: "web", at: new Date().toISOString() }));
    const reply = await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2012" }] }, ctx, root);
    expect(reply).toMatch(/^APP_RUNNING/);
    expect(noteOf("paper").sourceDate).toBeUndefined();
  });
});

const idsOf = (reply: string) => ({
  runId: reply.match(/runId: (\S+)/)?.[1] ?? "",
  operationId: reply.match(/operationId: (source_date)/)?.[1] ?? "",
});

describe("set_source_date の取り消し", () => {
  it("消して付け直しても、記録をたどって元の値（未設定を含む）に戻せる", async () => {
    const first = await setSourceDate(
      { items: [{ noteId: "blog", sourceDate: null }, { noteId: "paper", sourceDate: "2012", sourceDateKind: "published" }] },
      ctx,
      root,
    );
    const second = await setSourceDate({ items: [{ noteId: "blog", sourceDate: "1999" }] }, ctx, root);
    expect(await listOperations({}, ctx, root)).toContain("資料の日付の変更 2 件 — 適用中");

    expect(await undoOperation(idsOf(second), ctx, root)).toContain("取り消しました");
    expect(noteOf("blog").sourceDate).toBeUndefined();
    expect(await undoOperation(idsOf(first), ctx, root)).toContain("取り消しました");
    expect(noteOf("blog").sourceDate).toBe("2026-11");
    expect(noteOf("paper").sourceDate).toBeUndefined();
    expect(noteOf("paper").sourceDateKind).toBeUndefined();
    expect(entryOf("blog")?.sourceDate).toBe("2026-11");
  });

  it("書き換えを何度重ねても、最初の記録から元の値に戻せる", async () => {
    const first = await setSourceDate({ items: [{ noteId: "blog", sourceDate: "1990" }] }, ctx, root);
    for (let i = 0; i < 205; i++) {
      await setSourceDate({ items: [{ noteId: "blog", sourceDate: i % 2 ? "1998" : "1999" }] }, ctx, root);
    }
    // ノートを指定した一覧には、件数の上限の外でも最初の記録が載る
    expect(await listOperations({ pageId: "blog" }, ctx, root)).toContain(idsOf(first).runId);
    expect(await undoOperation({ ...idsOf(first), confirm: true }, ctx, root)).toContain("取り消しました");
    expect(noteOf("blog").sourceDate).toBe("2026-11");
  }, 30_000);

  it("あとで変わっていれば確認を求め、取り消しも取り消せる", async () => {
    const first = await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2012" }] }, ctx, root);
    await setSourceDate({ items: [{ noteId: "paper", sourceDate: "2015" }] }, ctx, root);
    expect(await undoOperation(idsOf(first), ctx, root)).toContain("confirm: true");
    expect(noteOf("paper").sourceDate).toBe("2015");
    const undone = await undoOperation({ ...idsOf(first), confirm: true }, ctx, root);
    expect(noteOf("paper").sourceDate).toBeUndefined();
    await undoOperation(idsOf(undone.slice(undone.indexOf("取り消しの runId")).replace(/取り消しの/g, "")), ctx, root);
    expect(noteOf("paper").sourceDate).toBe("2015");
  });
});
