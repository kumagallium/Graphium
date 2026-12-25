// 「参照しない」の印（trust.ts）が、MCP の道具から見て資料を「無いもの」にすることの回帰テスト。
//
// 観点: 検索・一覧に出ない / ID を直接指定しても読めない（存在しない ID と同じ応答）/
// 出典・来歴に題や本文が出ない / 印のファイルが壊れていれば資料を返さない /
// 印が無ければ今まで通り / 印を書き換えれば次の呼び出しで効く。

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { GraphiumIndex, NoteIndexEntry } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerClaimTools } from "./claim-tools";
import { listFolders } from "./folders";
import { traceLineage } from "./lineage";
import { listMedia, getMediaFile } from "./media-tools";
import { searchMedia, resetMediaSearchIndex } from "./media-search";
import { allEntries, resetSearchIndex, searchNotes } from "./search";
import { describeSource, readMediaIndex, resetMediaIndexCache } from "./sources";
import { findMediaFile, getSourceText, resetSourceTextCache } from "./source-text";
import { getTopicDetail, listTopics } from "./topics";
import { isMediaExcluded, isNoteExcluded, isSourceIdExcluded, resetTrustCache, TrustFileUnreadableError } from "./trust";
import { registerTools } from "./tools";
import { registerUpkeepTools } from "./upkeep/tools";
import { readNote, readNoteIndex } from "./vault";

const EXCLUDED_NOTE_TITLE = "秘密フォルダの実験記録";
const OWN_EXCLUDED_TITLE = "個別に外したノート";
const EXCLUDED_PDF_NAME = "機密の測定レポート.pdf";

function entry(over: Partial<NoteIndexEntry>): NoteIndexEntry {
  return {
    noteId: "x",
    title: "題",
    modifiedAt: "2026-09-01T00:00:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    headings: [],
    labels: [],
    outgoingLinks: [],
    source: "human",
    ...over,
  };
}

function para(id: string, text: string) {
  return { id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

function doc(over: Partial<GraphiumDocument> & { text?: string }): GraphiumDocument {
  const { text, ...rest } = over;
  return {
    version: 6,
    title: "ドキュメント",
    pages: [{ id: "p1", title: "page", blocks: text ? [para("b1", text)] : [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-09-01T00:00:00.000Z",
    modifiedAt: "2026-09-01T00:00:00.000Z",
    ...rest,
  } as GraphiumDocument;
}

function wikiMeta(kind: string, derivedFromNotes: string[], derivedFromClaims: string[] = []) {
  return {
    kind,
    derivedFromNotes,
    derivedFromClaims,
    derivedFromChats: [],
    generatedAt: "2026-09-01T00:00:00.000Z",
    generatedBy: { model: "test", version: "1" },
  } as unknown as GraphiumDocument["wikiMeta"];
}

describe("「参照しない」の印と MCP", () => {
  let root: string;
  let prevRoot: string | undefined;

  function trustPath() {
    return join(root, "appdata", "ai-trust.json");
  }

  /** 印のファイルを書く。更新時刻が必ず変わるよう、書くたびに時刻を進める */
  let tick = 1_800_000_000;
  function writeTrust(body: unknown) {
    writeFileSync(trustPath(), typeof body === "string" ? body : JSON.stringify(body));
    tick += 10;
    utimesSync(trustPath(), tick, tick);
  }

  const MARKS = {
    version: 1,
    folders: { 秘密: "excluded" },
    notes: { "n-own": "excluded" },
    media: { "m-ex": "excluded" },
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-trust-"));
    prevRoot = process.env.GRAPHIUM_ROOT;
    process.env.GRAPHIUM_ROOT = root;
    for (const d of ["notes", "wiki", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });

    const docs: Record<string, GraphiumDocument> = {
      "n-keep": doc({ title: "公開してよい実験記録", text: "ゼニゴケの培養条件を記録した。" }),
      "n-ex": doc({ title: EXCLUDED_NOTE_TITLE, text: "ゼニゴケの未発表データ。", noteContexts: ["秘密"] }),
      "n-own": doc({ title: OWN_EXCLUDED_TITLE, text: "ゼニゴケの個別メモ。" }),
      // 元の一部だけ外れたトピック
      "t-part": doc({
        title: "ゼニゴケ培養のトピック",
        source: "ai",
        // References に、外した資料の題が残っている
        text: `培養条件のまとめ。@${EXCLUDED_NOTE_TITLE} @${EXCLUDED_PDF_NAME.replace(".pdf", "")} @公開してよい実験記録`,
        wikiMeta: wikiMeta("topic", ["n-keep", "n-ex", "pdf:m-ex", "pdf:m-ok"]),
      }),
      // 元がすべて外れた知見
      "c-all": doc({
        title: "未発表データから得た知見",
        source: "ai",
        text: "ゼニゴケの未発表の知見。",
        wikiMeta: wikiMeta("claim", ["n-ex", "pdf:m-ex"]),
      }),
    };
    for (const [id, d] of Object.entries(docs)) {
      writeFileSync(join(d.source === "ai" ? join(root, "wiki") : join(root, "notes"), `${id}.json`), JSON.stringify(d));
    }
    const index: GraphiumIndex = {
      version: 1,
      updatedAt: "2026-09-01T00:00:00.000Z",
      notes: [
        entry({ noteId: "n-keep", title: docs["n-keep"].title }),
        entry({ noteId: "n-ex", title: EXCLUDED_NOTE_TITLE, noteContexts: ["秘密"] }),
        entry({ noteId: "n-own", title: OWN_EXCLUDED_TITLE }),
        entry({
          noteId: "t-part",
          title: "ゼニゴケ培養のトピック",
          source: "ai",
          wikiKind: "topic",
          derivedFromNotes: ["n-keep", "n-ex", "pdf:m-ex", "pdf:m-ok"],
        }),
        entry({
          noteId: "c-all",
          title: "未発表データから得た知見",
          source: "ai",
          wikiKind: "claim",
          derivedFromNotes: ["n-ex", "pdf:m-ex"],
        }),
      ],
    } as GraphiumIndex;
    writeFileSync(join(root, "appdata", "note-index.json"), JSON.stringify(index));

    const m = (fileId: string, name: string, usedIn: object[]) => ({
      fileId,
      name,
      type: "pdf",
      url: "",
      thumbnailUrl: "",
      uploadedAt: "2026-10-01T00:00:00Z",
      usedIn,
      mimeType: "application/pdf",
      ocrText: "",
    });
    writeFileSync(
      join(root, "appdata", "media-index.json"),
      JSON.stringify({
        version: 1,
        media: [
          // 外れたフォルダのノートが使っている素材（印は素材自身にも付ける）
          m("m-ex", EXCLUDED_PDF_NAME, [{ noteId: "n-ex", noteTitle: EXCLUDED_NOTE_TITLE, blockId: "b1" }]),
          // 公開してよい素材。個別に外したノートも使っている（素材は外れない・使っている先の題は出さない）
          m("m-ok", "公開してよいレポート.pdf", [
            { noteId: "n-keep", noteTitle: "公開してよい実験記録", blockId: "b1" },
            { noteId: "n-own", noteTitle: OWN_EXCLUDED_TITLE, blockId: "b2" },
          ]),
        ],
      }),
    );
    for (const id of ["m-ex", "m-ok"]) {
      writeFileSync(join(root, "media", `${id}.pdf`), "%PDF-1.4 dummy");
      writeFileSync(join(root, "media", `${id}.meta.json`), JSON.stringify({ id, name: `${id}.pdf`, mimeType: "application/pdf" }));
    }
    writeFileSync(join(root, "appdata", "folders.json"), JSON.stringify({ version: 1, folders: ["秘密/空の子", "公開"] }));

    resetAll();
  });

  afterEach(() => {
    if (prevRoot === undefined) delete process.env.GRAPHIUM_ROOT;
    else process.env.GRAPHIUM_ROOT = prevRoot;
    rmSync(root, { recursive: true, force: true });
    resetAll();
  });

  it("残った混在ページの本文からは、外した資料の「@題」だけが落ちる", () => {
    expect(getTopicDetail("t-part", root)?.body).toContain(EXCLUDED_NOTE_TITLE);
    writeTrust(MARKS);
    const body = getTopicDetail("t-part", root)?.body ?? "";
    expect(body).toContain("培養条件のまとめ。");
    expect(body).toContain("@公開してよい実験記録");
    expect(body).not.toContain(EXCLUDED_NOTE_TITLE);
    expect(body).not.toContain("機密の測定レポート");
    // 題で検索しても、混在ページの本文経由では当たらない
    expect(JSON.stringify(searchNotes(EXCLUDED_NOTE_TITLE, {}, root))).not.toContain(EXCLUDED_NOTE_TITLE);
  });

  function resetAll() {
    resetTrustCache();
    resetSearchIndex();
    resetMediaIndexCache();
    resetMediaSearchIndex();
    resetSourceTextCache();
  }

  it("印のファイルが無いときは今まで通り（何も外れない）", () => {
    expect(searchNotes("ゼニゴケ", { limit: 20 }, root).map((h) => h.noteId).sort()).toEqual(
      ["c-all", "n-keep", "n-ex", "n-own", "t-part"].sort(),
    );
    expect(readNote("n-ex", root)?.title).toBe(EXCLUDED_NOTE_TITLE);
    expect(readMediaIndex(root).has("m-ex")).toBe(true);
  });

  it("フォルダを「参照しない」にすると、検索・一覧に出ず、ID を指定しても読めない", async () => {
    writeTrust(MARKS);
    const ids = searchNotes("ゼニゴケ", { limit: 20 }, root).map((h) => h.noteId);
    expect(ids).not.toContain("n-ex");
    expect(ids).not.toContain("n-own"); // ノート個別の印
    expect(ids).not.toContain("c-all"); // 元がすべて外れた知見
    expect(ids).toContain("n-keep");
    expect(ids).toContain("t-part"); // 元の一部だけ外れたトピックは残る
    expect(allEntries(root).map((e) => e.noteId)).not.toContain("n-ex");
    expect(readNoteIndex(root)?.notes.map((n) => n.noteId)).not.toContain("n-ex");

    // get_note / get_note_steps / show_* / export_prov などの入口: 存在しない ID と同じ（null）
    expect(readNote("n-ex", root)).toBeNull();
    expect(readNote("n-own", root)).toBeNull();
    expect(readNote("c-all", root)).toBeNull();
    expect(readNote("no-such-note", root)).toBeNull();
    expect(readNote("n-keep", root)?.title).toBe("公開してよい実験記録");

    // get_source_text: 存在しない ID と同じコード・同じ形の応答
    const hidden = await getSourceText({ sourceId: "n-ex" }, root);
    const missing = await getSourceText({ sourceId: "no-such-note" }, root);
    expect(hidden.replace("n-ex", "ID")).toBe(missing.replace("no-such-note", "ID"));
    expect(hidden).not.toContain("ゼニゴケの未発表データ");

    // 来歴: 外れたノートを起点にできない（readNote が null）一方、残ったトピックの上流に題が出ない
    const lineage = JSON.stringify(traceLineage("t-part", { direction: "upstream", depth: 3 }, root));
    expect(lineage).not.toContain(EXCLUDED_NOTE_TITLE);
    expect(lineage).not.toContain(EXCLUDED_PDF_NAME);

    // 空のフォルダの定義にも、外れたフォルダの名前を出さない
    const folderNames = JSON.stringify(listFolders(root));
    expect(folderNames).not.toContain("秘密");
    expect(folderNames).toContain("公開");
  });

  it("素材を「参照しない」にすると、list / search / get_media_file に出ない", async () => {
    writeTrust(MARKS);
    expect(listMedia({}, root).items.map((i) => i.id)).toEqual(["m-ok"]);
    const hits = searchMedia("レポート", {}, root);
    expect(hits.map((h) => h.id)).toEqual(["pdf:m-ok"]);
    // 使っているノートの欄にも、外れたノートの題を出さない
    expect(JSON.stringify(hits)).not.toContain(OWN_EXCLUDED_TITLE);
    expect(JSON.stringify(hits)).toContain("公開してよい実験記録");

    await expect(getMediaFile({ id: "m-ex" }, root)).rejects.toThrow("素材が見つかりません: m-ex");
    await expect(getMediaFile({ id: "m-nothing" }, root)).rejects.toThrow("素材が見つかりません: m-nothing");
    expect((await getMediaFile({ id: "m-ok" }, root)).id).toBe("m-ok");

    // 素材の本文: 実体のファイルがあっても、存在しない資料と同じ応答
    const hidden = await getSourceText({ sourceId: "pdf:m-ex" }, root);
    const missing = await getSourceText({ sourceId: "pdf:m-nothing" }, root);
    expect(hidden.replace("m-ex", "ID")).toBe(missing.replace("m-nothing", "ID"));
  });

  it("外した素材の新しい版も、印が付いていなくても出ない（アプリの一覧では 1 つの素材に見えるため）", async () => {
    const path = join(root, "appdata", "media-index.json");
    const index = JSON.parse(readFileSync(path, "utf8")) as { media: Record<string, unknown>[] };
    const next = { ...index.media[0], fileId: "m-ex2", name: "測定レポートの新しい版.pdf", usedIn: [], revisionOf: "m-ex" };
    writeFileSync(path, JSON.stringify({ ...index, media: [...index.media, next] }));
    writeFileSync(join(root, "media", "m-ex2.pdf"), "%PDF-1.4 dummy");
    writeFileSync(join(root, "media", "m-ex2.meta.json"), JSON.stringify({ id: "m-ex2", name: "m-ex2.pdf", mimeType: "application/pdf" }));
    resetAll();
    expect(listMedia({}, root).items.map((i) => i.id)).toContain("m-ex2");

    writeTrust(MARKS);
    expect(isMediaExcluded("m-ex2", root)).toBe(true);
    expect(listMedia({}, root).items.map((i) => i.id)).toEqual(["m-ok"]);
    expect(searchMedia("レポート", {}, root).map((h) => h.id)).toEqual(["pdf:m-ok"]);
    await expect(getMediaFile({ id: "m-ex2" }, root)).rejects.toThrow("素材が見つかりません: m-ex2");
  });

  // 道具が受け取る ID はそのままファイル名になる。大文字小文字を区別しないファイルシステム
  //（macOS・Windows）では表記を変えた ID でも同じファイルが開き、実体探しは拡張子付きの名前も通す。
  // 印の照合が完全一致だけだと、外した資料が読めてしまう（push 前の点検で見つかった穴の回帰テスト）
  it("ID の表記を変えても（大文字・拡張子付き）、外した資料は読めない", async () => {
    writeTrust(MARKS);
    for (const id of ["N-EX", "N-OWN", "C-ALL", "N-Own"]) {
      expect(readNote(id, root), id).toBeNull();
      expect(isNoteExcluded(id, root), id).toBe(true);
    }
    for (const id of ["m-ex.pdf", "M-EX", "M-EX.PDF", "m-ex.meta.json", "m-ex.txt"]) {
      expect(isMediaExcluded(id, root), id).toBe(true);
      await expect(getMediaFile({ id, inline: true }, root), id).rejects.toThrow();
    }
    for (const sourceId of ["pdf:m-ex.pdf", "pdf:M-EX", "document:m-ex", "PDF:m-ex.pdf"]) {
      expect(isSourceIdExcluded(sourceId, root), sourceId).toBe(true);
      const text = await getSourceText({ sourceId }, root);
      expect(text, sourceId).not.toContain("%PDF");
      expect(findMediaFile(sourceId.slice(sourceId.indexOf(":") + 1), root), sourceId).toBeNull();
    }
    // 外れていないものは、今まで通り読める（当てすぎていない）
    expect(isMediaExcluded("m-ok", root)).toBe(false);
    expect(isMediaExcluded("m-ok.pdf", root)).toBe(false);
    expect(isMediaExcluded("m-e", root)).toBe(false);
    expect(isSourceIdExcluded("url:https://example.com/m-ex.pdf", root)).toBe(false);
    expect(findMediaFile("m-ok", root)).not.toBeNull();
    expect(isNoteExcluded("N-KEEP", root)).toBe(false);
  });

  it("残ったトピックの出典一覧に、外れた資料の題が出ない", () => {
    writeTrust(MARKS);
    const detail = getTopicDetail("t-part", root);
    expect(detail).not.toBeNull();
    const dump = JSON.stringify(detail);
    expect(dump).not.toContain(EXCLUDED_NOTE_TITLE);
    expect(dump).not.toContain(EXCLUDED_PDF_NAME);
    // 外れていない出典は題つきで残る
    expect(detail!.sources.some((s) => s.title === "公開してよいレポート.pdf")).toBe(true);
    expect(detail!.sources.some((s) => s.id === "n-keep" && s.title === "公開してよい実験記録")).toBe(true);

    expect(describeSource("pdf:m-ex", root).title).not.toContain("機密");
    // 元がすべて外れた知見は、トピックの一覧にも ID 指定にも出ない
    expect(listTopics({}, root).items.map((t) => t.topicId)).toEqual(["t-part"]);
    expect(getTopicDetail("c-all", root)).toBeNull();
  });

  /** 登録した道具を、MCP のクライアントから呼ぶ。返り値は本文 */
  async function callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const server = new McpServer({ name: "test", version: "0" });
    registerTools(server);
    registerUpkeepTools(server);
    registerClaimTools(server);
    const client = new Client({ name: "test", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const res = await client.callTool({ name, arguments: args });
      return (res.content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    } finally {
      await client.close();
    }
  }

  it("list_operations / undo_operation に、外したページの題と操作を出さない", async () => {
    writeTrust({ ...MARKS, notes: { ...MARKS.notes, "t-ex": "excluded" } });
    const runId = (day: string, hex: string) =>
      `maint-run-202612${day}T000000Z-${hex.repeat(8)}-${hex.repeat(4)}-4${hex.repeat(3)}-8${hex.repeat(3)}-${hex.repeat(12)}`;
    const writeRun = (id: string, day: string, op: object) =>
      writeFileSync(
        join(root, "appdata", `${id}.json`),
        JSON.stringify({
          formatVersion: 1,
          id,
          startedAt: `2026-12-${day}T00:00:00.000Z`,
          trigger: "manual",
          actor: { kind: "app" },
          operations: [{ id: "op1", startedAt: `2026-12-${day}T00:00:00.000Z`, related: [], pages: [], flags: [], status: "applied", ...op }],
        }),
      );
    const older = runId("01", "a");
    const newer = runId("02", "b");
    writeRun(older, "01", {
      kind: "regenerate",
      subject: { wikiId: "t-part", title: "見えるトピック" },
      pages: [{ wikiId: "t-part", title: "見えるトピック", copyKey: `maint-copy-${older.slice("maint-run-".length)}-1` }],
    });
    writeRun(newer, "02", {
      kind: "merge_topics",
      subject: { wikiId: "t-ex", title: "外したトピックの題" },
      related: [{ wikiId: "t-part", title: "見えるトピック", role: "absorbed" }],
      flags: [{ wikiId: "t-part", flag: "archivedAt", before: null, after: "2026-12-02T00:00:00.000Z" }],
    });

    for (const args of [{}, { pageId: "t-part" }]) {
      const listed = await callTool("list_operations", args);
      // 隠れた操作があることも言わない
      expect(listed).not.toContain("先に取り消す操作");
      expect(listed).not.toContain("この一覧に出ない");
      expect(listed).not.toContain("外したトピックの題");
      expect(listed).not.toContain(newer);
    }
    const refused = await callTool("undo_operation", { runId: older, operationId: "op1" });
    expect(refused).toContain("BLOCKED: この操作はいまは取り消せません");
    expect(refused).not.toContain("この一覧に出ない");
    expect(refused).not.toContain("先に取り消して");
    expect(refused).not.toContain("外したトピックの題");
    expect(refused).not.toContain(newer);
  });

  it("別の表記の ID（ſ や K）でも get_note で読めない", async () => {
    writeFileSync(join(root, "notes", "n-sk.json"), JSON.stringify(doc({ title: "外した別表記のノート", text: "伏せる本文。" })));
    writeTrust({ ...MARKS, notes: { "n-sk": "excluded" } });
    for (const id of ["n-sk", "n-\u017fk", "n-s\u212a"]) {
      expect(isNoteExcluded(id, root), id).toBe(true);
      const text = await callTool("get_note", { noteId: id });
      expect(text, id).not.toContain("外した別表記のノート");
      expect(text, id).not.toContain("伏せる本文");
    }
  });

  it("外した出典と、存在しない出典の表示は同じ形になる", async () => {
    writeTrust(MARKS);
    for (const prefix of ["pdf", "document", "conversation", "data", "image"]) {
      const hidden = describeSource(`${prefix}:m-ex`, root);
      const missing = describeSource(`${prefix}:m-zz`, root);
      expect(JSON.stringify(hidden).split("m-ex").join("ID"), prefix).toBe(JSON.stringify(missing).split("m-zz").join("ID"));
    }
    expect(describeSource("n-ex", root)).toEqual({ id: "n-ex", kind: "unknown", title: "n-ex" });
    const note = await callTool("get_note", { noteId: "t-part" });
    // 外した出典は、名前も ID も出さない
    expect(note).not.toContain("m-ex");
    expect(note).not.toContain("参照しない");
    expect(note).not.toContain(EXCLUDED_PDF_NAME);
  });

  it("外したノート・素材に付いたメモは、どの道具からも出ない", async () => {
    const memo = (id: string, over: object) => ({ id, text: `${id} の本文`, createdAt: "2026-09-01T00:00:00.000Z", ...over });
    writeFileSync(
      join(root, "appdata", "captures.json"),
      JSON.stringify({
        version: 1,
        updatedAt: "2026-09-01T00:00:00.000Z",
        captures: [
          memo("memo-on-excluded", { sourceNote: { fileId: "n-own" } }),
          memo("memo-from-excluded-pdf", { sourceNote: { fileId: "n-keep" }, sourceAsset: { fileId: "m-ex", type: "pdf" } }),
          memo("memo-ok", { sourceNote: { fileId: "n-keep" } }),
          memo("memo-paper-excluded", { sourceNote: { fileId: "n-keep" }, generatedBy: { activity: "paper-read", sourceFileId: "m-ex" } }),
        ],
      }),
    );
    writeFileSync(join(root, "appdata", "feature-flags.json"), JSON.stringify({ claims: true, insights: false }));
    writeTrust(MARKS);
    const missing = await callTool("start_claim_task", { noteId: "memo:no-such-memo" });
    expect(missing).toContain("NOT_FOUND");
    for (const id of ["memo-on-excluded", "memo-from-excluded-pdf", "memo-paper-excluded"]) {
      const text = await callTool("start_claim_task", { noteId: `memo:${id}` });
      expect(text.split(id).join("ID"), id).toBe(missing.split("no-such-memo").join("ID"));
    }
    // 外していないメモは見つかる（この vault にはスキーマが無いので、読めたあとの NO_SCHEMA で止まる）
    expect(await callTool("start_claim_task", { noteId: "memo:memo-ok" })).toContain("NO_SCHEMA");
    const note = await callTool("get_note", { noteId: "n-keep" });
    expect(note).toContain("memo-ok の本文");
    expect(note).not.toContain("memo-from-excluded-pdf の本文");
    expect(note).not.toContain("memo-paper-excluded の本文");
  });

  it("「参照しない」のフォルダに入れたメモは出ず、外れたメモだけが元のページも出ない", async () => {
    const memo = (id: string, over: object) => ({ id, text: `${id} の本文`, createdAt: "2026-09-01T00:00:00.000Z", ...over });
    writeFileSync(
      join(root, "appdata", "captures.json"),
      JSON.stringify({
        version: 1,
        updatedAt: "2026-09-01T00:00:00.000Z",
        captures: [memo("memo-in-folder", { noteContexts: ["秘密"] }), memo("memo-free", {})],
      }),
    );
    writeFileSync(join(root, "appdata", "feature-flags.json"), JSON.stringify({ claims: true, insights: false }));
    const page = (from: string[]) =>
      JSON.stringify(doc({ title: "メモから得た知見", source: "ai", text: "本文。", wikiMeta: wikiMeta("claim", from) }));
    writeFileSync(join(root, "wiki", "c-memo.json"), page(["memo:memo-in-folder"]));
    writeFileSync(join(root, "wiki", "c-memo-mixed.json"), page(["memo:memo-in-folder", "memo:memo-free"]));
    writeTrust(MARKS);
    expect(readNote("c-memo", root)).toBeNull();
    expect(readNote("c-memo-mixed", root)).not.toBeNull();
    expect(isSourceIdExcluded("memo:memo-in-folder", root)).toBe(true);
    expect(await callTool("start_claim_task", { noteId: "memo:memo-in-folder" })).toContain("NOT_FOUND");
    expect(await callTool("start_claim_task", { noteId: "memo:memo-free" })).toContain("NO_SCHEMA");
  });

  it("印のファイルが壊れた JSON のときは、エラーになり資料を返さない", () => {
    writeTrust("{ これは壊れた JSON");
    expect(() => readNote("n-keep", root)).toThrow(TrustFileUnreadableError);
    expect(() => readNoteIndex(root)).toThrow(TrustFileUnreadableError);
    expect(() => searchNotes("ゼニゴケ", {}, root)).toThrow(TrustFileUnreadableError);
    expect(() => readMediaIndex(root)).toThrow(TrustFileUnreadableError);
    expect(() => listMedia({}, root)).toThrow(TrustFileUnreadableError);
  });

  it("印を書き換えると（更新時刻が変わると）、次の呼び出しで効く", () => {
    // まず印なし: 検索の索引も作っておく
    expect(searchNotes("ゼニゴケ", { limit: 20 }, root).map((h) => h.noteId)).toContain("n-ex");
    expect(readNote("n-ex", root)).not.toBeNull();

    writeTrust(MARKS);
    expect(searchNotes("ゼニゴケ", { limit: 20 }, root).map((h) => h.noteId)).not.toContain("n-ex");
    expect(readNote("n-ex", root)).toBeNull();

    // 外す → 印を空にすれば戻る
    writeTrust({ version: 1, folders: {}, notes: {}, media: {} });
    expect(searchNotes("ゼニゴケ", { limit: 20 }, root).map((h) => h.noteId)).toContain("n-ex");
    expect(readNote("n-ex", root)).not.toBeNull();
  });
});
