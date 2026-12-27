// vault.ts のパス解決とファイル読み取りの回帰テスト。
// ユーザーの実 vault には触らず、mkdtempSync で作った一時ディレクトリに fixture を組んで検証する。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  resolveGraphiumRoot,
  readNoteIndex,
  activeNotes,
  readNote,
  readNoteRaw,
  scanUnlistedDocuments,
  vaultFileCounts,
} from "./vault";
import { noteToMarkdown } from "./note-text";
import type { GraphiumIndex, NoteIndexEntry } from "../features/navigation/index-file";

function makeEntry(overrides: Partial<NoteIndexEntry> = {}): NoteIndexEntry {
  return {
    noteId: "note-1",
    title: "テストノート",
    modifiedAt: "2026-08-01T00:00:00.000Z",
    createdAt: "2026-08-01T00:00:00.000Z",
    headings: [],
    labels: [],
    outgoingLinks: [],
    ...overrides,
  };
}

describe("vault", () => {
  let dir: string;
  const originalRoot = process.env.GRAPHIUM_ROOT;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "graphium-mcp-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    // GRAPHIUM_ROOT を書き換えたテストの後始末（実 vault を汚さないため必須）
    if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
    else process.env.GRAPHIUM_ROOT = originalRoot;
  });

  describe("resolveGraphiumRoot", () => {
    it("GRAPHIUM_ROOT が設定されていればそれを使う", () => {
      process.env.GRAPHIUM_ROOT = dir;
      expect(resolveGraphiumRoot()).toBe(dir);
    });
  });

  describe("readNoteIndex", () => {
    it("存在しないファイルなら null を返す", () => {
      expect(readNoteIndex(dir)).toBeNull();
    });

    it("壊れた JSON なら null を返す", () => {
      const appdata = join(dir, "appdata");
      mkdirSync(appdata, { recursive: true });
      writeFileSync(join(appdata, "note-index.json"), "{ not valid json", "utf8");
      expect(readNoteIndex(dir)).toBeNull();
    });

    it("正しい note-index.json を読める", () => {
      const appdata = join(dir, "appdata");
      mkdirSync(appdata, { recursive: true });
      const index: GraphiumIndex = {
        version: 1,
        updatedAt: "2026-08-01T00:00:00.000Z",
        notes: [makeEntry()],
      };
      writeFileSync(join(appdata, "note-index.json"), JSON.stringify(index), "utf8");
      const parsed = readNoteIndex(dir);
      expect(parsed?.notes).toHaveLength(1);
      expect(parsed?.notes[0].noteId).toBe("note-1");
    });
  });

  describe("activeNotes", () => {
    it("deletedAt / archivedAt / source:skill のエントリを除外する", () => {
      const index: GraphiumIndex = {
        version: 1,
        updatedAt: "2026-08-01T00:00:00.000Z",
        notes: [
          makeEntry({ noteId: "n-active" }),
          makeEntry({ noteId: "n-deleted", deletedAt: "2026-08-01T00:00:00.000Z" }),
          makeEntry({ noteId: "n-archived", archivedAt: "2026-08-01T00:00:00.000Z" }),
          makeEntry({ noteId: "n-skill", source: "skill" }),
        ],
      };
      const active = activeNotes(index);
      expect(active.map((n) => n.noteId)).toEqual(["n-active"]);
    });
  });

  describe("readNote", () => {
    it("区切り文字や「..」を含む ID ではファイルを開かない（vault の外・外部資料 ID）", () => {
      const appdata = join(dir, "appdata");
      mkdirSync(appdata, { recursive: true });
      writeFileSync(join(appdata, "secret.json"), JSON.stringify({ version: 6, title: "外", pages: [] }), "utf8");
      mkdirSync(join(dir, "notes"), { recursive: true });

      expect(readNote("../appdata/secret", dir)).toBeNull();
      expect(readNote("url:https://example.com/a", dir)).toBeNull();
      expect(readNote("..", dir)).toBeNull();
    });

    it("notes/ に無ければ wiki/ を見る", () => {
      const wikiDirPath = join(dir, "wiki");
      mkdirSync(wikiDirPath, { recursive: true });
      const doc = { version: 6, title: "Wiki note", pages: [] };
      writeFileSync(join(wikiDirPath, "note-1.json"), JSON.stringify(doc), "utf8");

      const result = readNote("note-1", dir);
      expect(result?.title).toBe("Wiki note");
    });

    it("notes/ にあればそちらを優先する", () => {
      const notesDirPath = join(dir, "notes");
      const wikiDirPath = join(dir, "wiki");
      mkdirSync(notesDirPath, { recursive: true });
      mkdirSync(wikiDirPath, { recursive: true });
      writeFileSync(
        join(notesDirPath, "note-1.json"),
        JSON.stringify({ version: 6, title: "Notes note", pages: [] }),
        "utf8",
      );
      writeFileSync(
        join(wikiDirPath, "note-1.json"),
        JSON.stringify({ version: 6, title: "Wiki note", pages: [] }),
        "utf8",
      );

      const result = readNote("note-1", dir);
      expect(result?.title).toBe("Notes note");
    });

    it("どちらにも無ければ null を返す", () => {
      expect(readNote("missing", dir)).toBeNull();
    });

    it("オブジェクトでない JSON はノートとして読まない", () => {
      const notesDirPath = join(dir, "notes");
      mkdirSync(notesDirPath, { recursive: true });
      for (const [id, body] of [["text", "abc"], ["nothing", null], ["list", [{ title: "x", pages: [] }]], ["number", 5]] as const) {
        writeFileSync(join(notesDirPath, `${id}.json`), JSON.stringify(body), "utf8");
        expect(readNote(id, dir)).toBeNull();
        expect(readNoteRaw(id, dir)).toBeNull();
      }
    });

    it("ページの並びが無いもの（題と種類だけの最小の形）は、ページ 0 枚のノートとして読む", () => {
      const notesDirPath = join(dir, "notes");
      mkdirSync(notesDirPath, { recursive: true });
      for (const [id, body] of [
        ["no-pages", { title: "x", wikiMeta: { kind: "claim" } }],
        ["num-pages", { title: "x", wikiMeta: { kind: "claim" }, pages: 5 }],
        ["text-pages", { title: "x", wikiMeta: { kind: "claim" }, pages: "abc" }],
      ] as const) {
        writeFileSync(join(notesDirPath, `${id}.json`), JSON.stringify(body), "utf8");
        // 題や種類はそのまま読め、ページを辿っても例外にならない
        expect(readNote(id, dir)).toEqual({ title: "x", wikiMeta: { kind: "claim" }, pages: [] });
        expect(readNoteRaw(id, dir)).toEqual({ title: "x", wikiMeta: { kind: "claim" }, pages: [] });
      }
    });

    it("型の違う値が入ったノートは、本文を辿れる形に整えて返す", () => {
      const notesDirPath = join(dir, "notes");
      mkdirSync(notesDirPath, { recursive: true });
      const doc = {
        version: 6,
        title: 5,
        pages: [
          null,
          {
            blocks: [
              null,
              "text",
              { id: 7, type: "paragraph", props: "x", content: { toString: 1 }, children: 3 },
              { id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: 5 }, null] } },
              { id: "ok", type: "paragraph", props: {}, content: [{ type: "text", text: "本文", styles: {} }], children: [] },
            ] as unknown[],
          },
        ],
      };
      writeFileSync(join(notesDirPath, "odd.json"), JSON.stringify(doc), "utf8");

      const result = readNote("odd", dir)!;
      expect(result.title).toBe("");
      expect(result.pages).toHaveLength(1);
      const blocks = result.pages[0].blocks as any[];
      expect(blocks.map((b) => typeof b)).toEqual(["object", "object", "object"]);
      expect(blocks[0]).toMatchObject({ id: "", type: "paragraph", props: {}, children: [] });
      expect(blocks[2]).toEqual(doc.pages[1]!.blocks[4]);
      // 辿る読み手が投げない
      expect(() => noteToMarkdown(result)).not.toThrow();
      expect(noteToMarkdown(result)).toContain("本文");
    });

    it("形の合っているノートは、読んだままの中身で返す", () => {
      const notesDirPath = join(dir, "notes");
      mkdirSync(notesDirPath, { recursive: true });
      const doc = {
        version: 6,
        title: "ふつう",
        pages: [{ id: "p", title: "", blocks: [{ id: "a", type: "paragraph", props: { textAlignment: "left" }, content: [{ type: "text", text: "x", styles: {} }], children: [] }] }],
      };
      writeFileSync(join(notesDirPath, "plain.json"), JSON.stringify(doc), "utf8");
      expect(readNote("plain", dir)).toEqual(doc);
    });
  });

  describe("scanUnlistedDocuments", () => {
    it("note-index に載っていない notes/ と wiki/ の *.json を拾い、種別はドキュメントから取る", () => {
      const notesDirPath = join(dir, "notes");
      const wikiDirPath = join(dir, "wiki");
      mkdirSync(notesDirPath, { recursive: true });
      mkdirSync(wikiDirPath, { recursive: true });
      const write = (path: string, doc: unknown) => writeFileSync(path, JSON.stringify(doc), "utf8");
      write(join(notesDirPath, "n-new.json"), { version: 6, title: "新しいノート", pages: [], source: "human" });
      write(join(notesDirPath, "n-listed.json"), { version: 6, title: "載っているノート", pages: [], source: "human" });
      write(join(notesDirPath, "n-skill.json"), { version: 6, title: "Skill", pages: [], source: "skill" });
      writeFileSync(join(notesDirPath, "memo.txt"), "JSON ではないファイル", "utf8");
      write(join(wikiDirPath, "w-new.json"), {
        version: 6,
        title: "新しい回答",
        pages: [],
        source: "ai",
        wikiMeta: { kind: "answer" },
      });

      const entries = scanUnlistedDocuments(new Set(["n-listed"]), dir);

      expect(entries.map((e) => [e.noteId, e.title, e.source, e.wikiKind])).toEqual([
        ["n-new", "新しいノート", "human", undefined],
        ["w-new", "新しい回答", "ai", "answer"],
      ]);
    });
  });

  describe("vaultFileCounts", () => {
    it("notes/ と wiki/ 直下の *.json だけを数える（サブフォルダ・非 JSON は数えない）", () => {
      const notesDirPath = join(dir, "notes");
      const wikiDirPath = join(dir, "wiki");
      mkdirSync(notesDirPath, { recursive: true });
      mkdirSync(wikiDirPath, { recursive: true });
      mkdirSync(join(notesDirPath, "sub"), { recursive: true });
      writeFileSync(join(notesDirPath, "n1.json"), "{}", "utf8");
      writeFileSync(join(notesDirPath, "n2.json"), "{}", "utf8");
      writeFileSync(join(notesDirPath, "memo.txt"), "JSON ではない", "utf8");
      writeFileSync(join(notesDirPath, "sub", "n3.json"), "{}", "utf8"); // 直下ではないので数えない
      writeFileSync(join(wikiDirPath, "w1.json"), "{}", "utf8");

      expect(vaultFileCounts(dir)).toEqual({ notes: 2, wiki: 1 });
    });

    it("フォルダが無ければ 0 件として扱い、例外を投げない", () => {
      expect(() => vaultFileCounts(dir)).not.toThrow();
      expect(vaultFileCounts(dir)).toEqual({ notes: 0, wiki: 0 });
    });

    it("*.json という名前のディレクトリはファイルとして数えない", () => {
      const notesDirPath = join(dir, "notes");
      mkdirSync(join(notesDirPath, "evil.json"), { recursive: true }); // 手違いで作られたフォルダ想定
      writeFileSync(join(notesDirPath, "n1.json"), "{}", "utf8");

      expect(vaultFileCounts(dir)).toEqual({ notes: 1, wiki: 0 });
    });
  });
});

describe("scanUnlistedDocuments: フォルダの一覧が拒否されたとき", () => {
  it("一覧（scandir）が拒否されても例外にせず、索引だけで答える", () => {
    // root で走るとフォルダの権限を無視して読めてしまうので、その場合は確かめられない
    if (process.getuid?.() === 0) return;
    const dir = mkdtempSync(join(tmpdir(), "eperm-"));
    const notes = join(dir, "notes");
    mkdirSync(notes);
    writeFileSync(join(notes, "a.json"), JSON.stringify({ title: "A", pages: [] }));
    chmodSync(notes, 0o000);
    try {
      expect(scanUnlistedDocuments(new Set(), dir)).toEqual([]);
    } finally {
      chmodSync(notes, 0o755);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
