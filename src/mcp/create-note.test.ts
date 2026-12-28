// create-note.ts の citations 引数の回帰テスト。
// ユーザーの実 vault には触らず、mkdtempSync で作った一時ディレクトリに書き込む。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createNote, buildNoteDocument } from "./create-note";
import { markdownToBlocks } from "./markdown-to-blocks";
import { MAX_IMAGES_PER_CALL, markdownWithImagesToBlocks } from "./material-image-blocks";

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
      expect(blocks.map((b: any) => b.type)).toEqual(["heading", "paragraph", "mcpApp", "heading", "paragraph", "mcpApp", "heading", "paragraph"]);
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

  describe("素材の画像（行だけの ![説明](material:<id>)）", () => {
    const noteFiles = () => readdirSync(join(dir, "notes"));
    const blocksOf = (body: string, extra: Partial<Parameters<typeof createNote>[0]> = {}): any[] =>
      JSON.parse(readFileSync(createNote({ title: "図", body, ...extra }, dir).filePath, "utf8")).pages[0].blocks;
    /** id とは無関係に、種類と中身だけを比べる */
    const shape = (blocks: any[]) => blocks.map((b) => [b.type, b.props, b.content]);

    beforeEach(() => {
      for (const d of ["notes", "media", "appdata"]) mkdirSync(join(dir, d), { recursive: true });
      writeFileSync(join(dir, "media", "fig1.png"), "x");
      writeFileSync(join(dir, "media", "fig1.meta.json"), JSON.stringify({ id: "fig1", name: "構成図.png", mimeType: "image/png" }));
      writeFileSync(join(dir, "media", "doc1.pdf"), "%PDF-1.4");
      writeFileSync(join(dir, "media", "doc1.meta.json"), JSON.stringify({ id: "doc1", name: "資料.pdf", mimeType: "application/pdf" }));
    });

    it("書いた位置に画像ブロックが入り、説明は caption になる", () => {
      const blocks = blocksOf("## 結論\n\n![全体像](material:fig1)\n\n図の後ろ。");
      expect(blocks.map((b) => b.type)).toEqual(["heading", "image", "paragraph"]);
      expect(blocks[1].props).toMatchObject({ url: "file-media://fig1", name: "構成図.png", caption: "全体像", showPreview: true });
    });

    it("パネルと一緒に使え、枚数の上限はパネルの前後を合わせて数える", () => {
      const panel = { server: "s", tool: "t", resourceUri: "ui://s/v.html" };
      const img = "![a](material:fig1)";
      expect(blocksOf(`${img}\n\n<!-- panel:0 -->\n\n${img}`, { panels: [panel] }).map((b) => b.type)).toEqual(["image", "mcpApp", "image"]);
      const half = Array(MAX_IMAGES_PER_CALL / 2).fill(img).join("\n");
      const before = noteFiles().length;
      expect(() => blocksOf(`${half}\n<!-- panel:0 -->\n${half}\n${img}`, { panels: [panel] })).toThrow("画像が多すぎます");
      expect(noteFiles()).toHaveLength(before);
    });

    it.each([
      ["無い素材", "![a](material:nope)", "見つかりません"],
      ["画像でない素材", "![a](material:doc1)", "画像ではありません"],
      ["区切り文字を含む id", "![a](material:../notes/n1)", "素材 id が正しくありません"],
      ["題を付けた書き方", '![a](material:fig1 "題")', "素材 id が正しくありません"],
      ["ファイル名の形の id", "![a](material:fig1.png)", "素材 id が正しくありません"],
    ])("%s は、ノートを作らずに断る", (_label, body, message) => {
      expect(() => createNote({ title: "x", body }, dir)).toThrow(message);
      expect(noteFiles()).toHaveLength(0);
    });

    it("アーカイブした旧形式（拡張子なし）の素材は、id の大文字小文字を変えても使えない", () => {
      writeFileSync(join(dir, "media", "old1"), "x");
      writeFileSync(join(dir, "media", "old1.meta.json"), JSON.stringify({ id: "old1", name: "旧.png", mimeType: "image/png" }));
      writeFileSync(
        join(dir, "appdata", "media-index.json"),
        JSON.stringify({ media: [{ fileId: "old1", name: "旧.png", mimeType: "image/png", archivedAt: "2026-12-01T00:00:00Z" }] }),
      );
      expect(() => createNote({ title: "x", body: "![a](material:old1)" }, dir)).toThrow("アーカイブされています");
      expect(() => createNote({ title: "x", body: "![a](material:OLD1)" }, dir)).toThrow("見つかりません");
    });

    it("アーカイブした素材は、ノートを作らずに断る", () => {
      writeFileSync(
        join(dir, "appdata", "media-index.json"),
        JSON.stringify({ media: [{ fileId: "fig1", name: "構成図.png", mimeType: "image/png", archivedAt: "2026-12-01T00:00:00Z" }] }),
      );
      expect(() => createNote({ title: "x", body: "![a](material:fig1)" }, dir)).toThrow("アーカイブされています");
      expect(noteFiles()).toHaveLength(0);
    });

    it("ゴミ箱の素材は、無い素材と同じ文面で断る", () => {
      const at = "2026-12-01T00:00:00Z";
      writeFileSync(
        join(dir, "appdata", "media-index.json"),
        JSON.stringify({ media: [{ fileId: "fig1", name: "構成図.png", mimeType: "image/png", archivedAt: at, deletedAt: at }] }),
      );
      expect(() => createNote({ title: "x", body: "![a](material:fig1)" }, dir)).toThrow("見つかりません");
    });

    it("説明の角括弧と <> で囲んだ書き方も画像になり、1 行に 2 つある行は文字のまま残す", () => {
      expect(blocksOf("![図[1]](material:fig1)")[0].props).toMatchObject({ url: "file-media://fig1", caption: "図[1]" });
      expect(blocksOf("![a](<material:fig1>)")[0].type).toBe("image");
      expect(blocksOf("![a](material:fig1) と ![b](material:fig1)").map((b) => b.type)).toEqual(["paragraph"]);
    });

    it("長い空白があっても、画像の行の読み取りで止まらない", () => {
      const started = performance.now();
      const out = markdownWithImagesToBlocks(
        `![a](${" ".repeat(200_000)}x\n![](${" ".repeat(200_000)}x`, () => { throw new Error("呼ばれない"); }, "body", () => [], { images: 0 },
      );
      expect(out).toEqual([]);
      expect(performance.now() - started).toBeLessThan(1000);
    });

    it("コードの囲みの中の記法は、文字のまま残す", () => {
      const blocks = blocksOf("```md\n![a](material:fig1)\n```");
      expect(blocks.map((b) => b.type)).toEqual(["codeBlock"]);
    });

    it("外の URL の画像は、断らず画像にもせず、これまでと同じ変換になる", () => {
      const body = "前。\n\n![x](https://example.com/x.png)\n\n後。";
      expect(shape(blocksOf(body))).toEqual(shape(markdownToBlocks(body)));
      // 素材の画像と混ざっていても同じ
      const mixed = blocksOf("![x](https://example.com/x.png)\n\n![a](material:fig1)");
      expect(mixed.filter((b) => b.type === "image").map((b) => b.props.url)).toEqual(["file-media://fig1"]);
      expect(shape(mixed.slice(0, 1))).toEqual(shape(markdownToBlocks("![x](https://example.com/x.png)")));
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
        (b: any) => b.type === "paragraph" && b.content[0]?.text === "[1] " && b.content[1]?.text === "@既存ノート",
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
        (b: any) => b.type === "paragraph" && b.content[0]?.text === "[1] " && b.content[1]?.text === "見出しタイトル",
      );
      expect(bullet).toBeTruthy();
      // リンクではないので @ プレフィックスは付かない
      expect(page.blocks.some((b: any) => b.content?.some((c: any) => c.text === "@見出しタイトル"))).toBe(false);
      expect(page.knowledgeLinks).toEqual([]);
    });

    it("title 未指定・ノートも存在しない場合は id をそのまま文字として残す", () => {
      const doc = buildNoteDocument({ title: "t", body: "b", citations: [{ id: "missing-id" }] }, dir);
      const page = (doc.pages as any[])[0];
      const bullet = page.blocks.find(
        (b: any) => b.type === "paragraph" && b.content[0]?.text === "[1] " && b.content[1]?.text === "missing-id",
      );
      expect(bullet).toBeTruthy();
    });

    it("本文の [[cite:N]] を番号にし、外のページはリンクの行にする", () => {
      const doc = buildNoteDocument(
        {
          title: "t",
          body: "温度は 28 ℃ がよい[[cite:2]]。時間は 60 分[[cite:1]][[cite:2]]。",
          citations: [{ title: "紙のメモ" }, { url: "https://example.com/dough", title: "生地の温度" }],
        },
        dir,
      );
      const blocks = (doc.pages as any[])[0].blocks;
      const text = (b: any) => b.content.map((c: any) => c.text ?? c.content.map((x: any) => x.text).join("")).join("");
      expect(blocks.map(text)).toEqual([
        "温度は 28 ℃ がよい[2]。時間は 60 分[1][2]。",
        "References",
        "[1] 紙のメモ",
        "[2] 生地の温度",
      ]);
      expect(blocks[3].content[1]).toMatchObject({ type: "link", href: "https://example.com/dough" });
    });

    it("題の無い出典でも、見えない文字を一覧とアドレスに入れない", () => {
      const doc = buildNoteDocument({ title: "t", body: "b", citations: [{ id: "\u202Eevil\u200B" }, { url: "https://example.com/\u202Ea" }] }, dir);
      expect(JSON.stringify(doc.pages)).not.toMatch(/[\u202E\u200B]/);
    });

    it("無い番号・http 以外のアドレス・中身の無い出典は、ノートを作らずに断る", () => {
      const build = (body: string, citations: any[]) => () => buildNoteDocument({ title: "t", body, citations }, dir);
      expect(build("a[[cite:2]]", [{ title: "x" }])).toThrow(/2 番目/);
      expect(build("a", [{ url: "javascript:alert(1)", title: "x" }])).toThrow(/http/);
      expect(build("a", [{}])).toThrow(/どれか/);
    });

    it("citations が空なら References 見出しを作らない", () => {
      const doc = buildNoteDocument({ title: "t", body: "b" }, dir);
      const page = (doc.pages as any[])[0];
      expect(page.blocks.some((b: any) => b.type === "heading")).toBe(false);
    });
  });
});

describe("create-note の題", () => {
  it("改行を含む題は 1 行にして保存し、空白だけの題は断る", () => {
    const dir = mkdtempSync(join(tmpdir(), "graphium-mcp-title-"));
    try {
      const result = createNote({ title: "前半\r\n\t後半\u2028末尾", body: "本文" }, dir);
      expect(result.title).toBe("前半 後半 末尾");
      expect(JSON.parse(readFileSync(result.filePath, "utf8")).title).toBe("前半 後半 末尾");
      expect(() => createNote({ title: " \n\u2029 ", body: "本文" }, dir)).toThrow("title is required");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
