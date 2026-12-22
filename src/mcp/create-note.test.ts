// create-note.ts の citations 引数の回帰テスト。
// ユーザーの実 vault には触らず、mkdtempSync で作った一時ディレクトリに書き込む。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createNote, buildNoteDocument } from "./create-note";

describe("create-note", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "graphium-mcp-create-note-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe("既存の呼び出し（citations なし）", () => {
    it("従来どおりノートを作成できる（noteContexts も付かない）", () => {
      const result = createNote({ title: "タイトル", body: "本文" }, dir);
      expect(result.noteId).toBeTruthy();
      const saved = JSON.parse(readFileSync(result.filePath, "utf8"));
      expect(saved.noteContexts).toBeUndefined();
      expect(saved.pages[0].knowledgeLinks).toEqual([]);
    });
  });

  describe("本文の幅（設定「新しいノートを A4 の幅で始める」の写し）", () => {
    const writeFlags = (flags: unknown) => {
      mkdirSync(join(dir, "appdata"), { recursive: true });
      writeFileSync(join(dir, "appdata", "feature-flags.json"), typeof flags === "string" ? flags : JSON.stringify(flags));
    };
    const paperSizeOfNew = () =>
      JSON.parse(readFileSync(createNote({ title: "題", body: "本文" }, dir).filePath, "utf8")).paperSize;
    // スキルの単体スクリプトも同じ写しを読む（片方だけ直すと幅が食い違う）
    const paperSizeOfSkill = () => {
      const out = execFileSync(process.execPath, [join(__dirname, "../../scripts/claude-code-skill/save-to-graphium/save.mjs")], {
        input: JSON.stringify({ title: "題", body: "本文" }),
        env: { ...process.env, GRAPHIUM_NOTES_DIR: join(dir, "notes") },
        encoding: "utf8",
      });
      return JSON.parse(readFileSync(JSON.parse(out).filePath, "utf8")).paperSize;
    };

    it.each([
      ["ON なら A4", { claims: false, insights: false, newNotesOnA4: true }, "a4"],
      ["OFF なら標準", { claims: false, insights: false, newNotesOnA4: false }, undefined],
      ["古い版の写し（項目なし）なら標準", { claims: true, insights: true }, undefined],
      ["写しが壊れていても標準で作る", "{broken", undefined],
      ["写しが無ければ標準", null, undefined],
    ])("%s", (_name, flags, expected) => {
      if (flags !== null) writeFlags(flags);
      expect(paperSizeOfNew()).toBe(expected);
      expect(paperSizeOfSkill()).toBe(expected);
    });
  });

  describe("panels（MCP Apps のパネル）", () => {
    const panel = {
      server: "chempane",
      tool: "show_molecule",
      resourceUri: "ui://chempane/viewer.html",
      input: { smiles: "CCO" },
      result: { content: [{ type: "text", text: "ethanol" }] },
    };

    it("本文の印の位置にパネルが入り、印の無いものは References の前に入る", () => {
      mkdirSync(join(dir, "notes"), { recursive: true });
      writeFileSync(join(dir, "notes", "ref.json"), JSON.stringify({ title: "参考", pages: [] }));
      const result = createNote(
        {
          title: "エタノールの構造",
          body: "## 分子\n\n見たもの。\n\n<!-- panel:0 -->\n\n## 考え\n\n結び。",
          panels: [panel, { ...panel, tool: "show_spectrum" }],
          citations: [{ id: "ref" }],
        },
        dir,
      );
      const saved = JSON.parse(readFileSync(result.filePath, "utf8"));
      const blocks = saved.pages[0].blocks;
      expect(blocks.map((b: any) => b.type)).toEqual(["heading", "paragraph", "mcpApp", "heading", "paragraph", "mcpApp", "heading", "bulletListItem"]);
      expect(blocks[2].props).toMatchObject({ server: "chempane", tool: "show_molecule", input: '{"smiles":"CCO"}' });
      expect(blocks[5].props.tool).toBe("show_spectrum");
    });

    it("アプリの検査を通らないパネルは、ノートを作らずに断る", () => {
      expect(() =>
        createNote({ title: "x", body: "本文", panels: [{ ...panel, resourceUri: "https://evil.example/" }] }, dir),
      ).toThrow(/ui:\/\//);
      expect(() => createNote({ title: "x", body: "<!-- panel:3 -->", panels: [panel] }, dir)).toThrow(/panel:3/);
    });
  });

  describe("folder", () => {
    it("指定したフォルダが noteContexts に入る（空白と末尾の / は揃える）", () => {
      const result = createNote({ title: "決めたこと", body: "本文", folder: " AI 会話 / Graphium/" }, dir);
      const saved = JSON.parse(readFileSync(result.filePath, "utf8"));
      expect(saved.noteContexts).toEqual(["AI 会話/Graphium"]);
    });

    it("空のフォルダ指定は付けない", () => {
      const result = createNote({ title: "決めたこと", body: "本文", folder: "  " }, dir);
      const saved = JSON.parse(readFileSync(result.filePath, "utf8"));
      expect(saved.noteContexts).toBeUndefined();
    });
  });

  describe("sourceDate", () => {
    it("資料の日付を保存形で入れ、作成日時は書き込んだ時刻のまま", () => {
      const before = Date.now();
      const result = createNote({ title: "論文", body: "本文", sourceDate: "2012年3月" }, dir);
      const saved = JSON.parse(readFileSync(result.filePath, "utf8"));
      expect(saved.sourceDate).toBe("2012-03");
      expect(new Date(saved.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it("日付の種類を入れる・不明な種類は投げる", () => {
      const saved = JSON.parse(
        readFileSync(createNote({ title: "論文", body: "本文", sourceDate: "2012", sourceDateKind: "published" }, dir).filePath, "utf8"),
      );
      expect(saved.sourceDateKind).toBe("published");
      expect(() =>
        createNote({ title: "論文", body: "本文", sourceDate: "2012", sourceDateKind: "x" as never }, dir),
      ).toThrow(/sourceDateKind/);
    });

    it("空なら付けない・読めなければノートを作らずに投げる", () => {
      const saved = JSON.parse(readFileSync(createNote({ title: "メモ", body: "本文", sourceDate: " " }, dir).filePath, "utf8"));
      expect(saved.sourceDate).toBeUndefined();
      expect(() => createNote({ title: "論文", body: "本文", sourceDate: "去年" }, dir)).toThrow(/sourceDate/);
    });
  });

  describe("citations", () => {
    function writeExistingNote(root: string, noteId: string, title: string) {
      const notes = join(root, "notes");
      mkdirSync(notes, { recursive: true });
      writeFileSync(
        join(notes, `${noteId}.json`),
        JSON.stringify({ version: 2, title, pages: [{ id: "main", title, blocks: [] }] }),
        "utf8",
      );
    }

    it("実在する id は @リンク化され knowledgeLinks が付く", () => {
      writeExistingNote(dir, "existing-note", "既存ノート");
      const doc = buildNoteDocument(
        { title: "t", body: "b", citations: [{ id: "existing-note" }] },
        dir,
      );
      const page = (doc.pages as any[])[0];
      const refBullet = page.blocks.find(
        (b: any) => b.type === "bulletListItem" && b.content[0]?.text === "@既存ノート",
      );
      expect(refBullet).toBeTruthy();
      expect(page.knowledgeLinks).toHaveLength(1);
      expect(page.knowledgeLinks[0]).toMatchObject({
        targetNoteId: "existing-note",
        type: "reference",
        layer: "knowledge",
      });
    });

    it("実在しない id はリンクにせず文字のまま残す（落とさない）", () => {
      const doc = buildNoteDocument(
        { title: "t", body: "b", citations: [{ id: "missing-id", title: "見出しタイトル" }] },
        dir,
      );
      const page = (doc.pages as any[])[0];
      const bullet = page.blocks.find(
        (b: any) => b.type === "bulletListItem" && b.content[0]?.text === "見出しタイトル",
      );
      expect(bullet).toBeTruthy();
      // リンクではないので @ プレフィックスは付かない
      expect(page.blocks.some((b: any) => b.content?.[0]?.text === "@見出しタイトル")).toBe(false);
      expect(page.knowledgeLinks).toEqual([]);
    });

    it("title 未指定・ノートも存在しない場合は id をそのまま文字として残す", () => {
      const doc = buildNoteDocument({ title: "t", body: "b", citations: [{ id: "missing-id" }] }, dir);
      const page = (doc.pages as any[])[0];
      const bullet = page.blocks.find(
        (b: any) => b.type === "bulletListItem" && b.content[0]?.text === "missing-id",
      );
      expect(bullet).toBeTruthy();
    });

    it("citations が空なら References 見出しを作らない", () => {
      const doc = buildNoteDocument({ title: "t", body: "b" }, dir);
      const page = (doc.pages as any[])[0];
      expect(page.blocks.some((b: any) => b.type === "heading")).toBe(false);
    });
  });
});
