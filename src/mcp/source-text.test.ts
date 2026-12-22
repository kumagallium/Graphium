// source-text.ts（get_source_text の本体）の回帰テスト。
// 一時 vault に最小の PDF / docx を置き、ページの対応・窓の送り・断る文を確かめる。

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetMediaIndexCache } from "./sources";
import { getSourceText, resetSourceTextCache, resolveFullSourceText, searchSourceText } from "./source-text";
import { buildMinimalDocx, buildMinimalPdf } from "./test-support";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const LEGACY_FIXTURES = join(__dirname, "../test-support/legacy-office");

describe("getSourceText", () => {
  let root: string;

  function writeMediaIndex(media: object[]) {
    mkdirSync(join(root, "appdata"), { recursive: true });
    writeFileSync(join(root, "appdata", "media-index.json"), JSON.stringify({ version: 1, media }));
    resetMediaIndexCache();
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-source-text-"));
    mkdirSync(join(root, "notes"), { recursive: true });
    mkdirSync(join(root, "media"), { recursive: true });
    resetSourceTextCache();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("sourceId に .. や区切りを含められない（vault の外の .json の有無を探らせない）", async () => {
    writeFileSync(join(root, "..", "graphium-outside-probe.json"), "{}");
    try {
      const probe = await getSourceText({ sourceId: "../../graphium-outside-probe" }, root);
      const missing = await getSourceText({ sourceId: "../../graphium-outside-missing" }, root);
      // 存在する・しないで応答が変わらない（どちらも同じ断り）
      expect(probe).toBe(missing.replace("graphium-outside-missing", "graphium-outside-probe"));
      expect(probe.startsWith("UNKNOWN_SOURCE")).toBe(true);
      expect((await getSourceText({ sourceId: "a/b" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
      expect((await getSourceText({ sourceId: "a\\b" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
    } finally {
      rmSync(join(root, "..", "graphium-outside-probe.json"), { force: true });
    }
  });

  it("PDF はページ番号つきで返し、page 指定でそのページを含む窓を選ぶ", async () => {
    writeFileSync(join(root, "media", "pdf1.pdf"), buildMinimalPdf(["Alpha first page", "Beta second page", "Gamma third page"]));
    writeMediaIndex([{ fileId: "pdf1", name: "論文.pdf", type: "pdf", mimeType: "application/pdf", url: "", uploadedAt: "", usedIn: [] }]);

    const out = await getSourceText({ sourceId: "pdf:pdf1" }, root);
    expect(out).toContain("Alpha first page");
    expect(out).toContain("Gamma third page");
    expect(out).toContain("全 3 ページ");
    expect(out).toContain("ページ 1〜3");

    const page3 = await getSourceText({ sourceId: "pdf:pdf1", page: 3 }, root);
    expect(page3).toContain("Gamma third page");

    const tooFar = await getSourceText({ sourceId: "pdf:pdf1", page: 4 }, root);
    expect(tooFar.startsWith("OUT_OF_RANGE")).toBe(true);
  });

  it("長い PDF は page 指定で、そのページの先頭を含む窓に飛ぶ", async () => {
    const long = (label: string) => `${label} ` + "word ".repeat(300).trim();
    writeFileSync(join(root, "media", "pdf2.pdf"), buildMinimalPdf([long("P1"), long("P2"), long("P3"), long("P4")]));
    writeMediaIndex([{ fileId: "pdf2", name: "長い.pdf", type: "pdf", mimeType: "application/pdf", url: "", uploadedAt: "", usedIn: [] }]);

    const first = await getSourceText({ sourceId: "pdf:pdf2", windowChars: 1000 }, root);
    expect(first).toContain("次の窓: window: 1");
    const p4 = await getSourceText({ sourceId: "pdf:pdf2", page: 4, windowChars: 1000 }, root);
    expect(p4).toContain("P4 word");
    expect(p4).not.toContain("今の窓: 0（");
    expect(p4).toMatch(/ページ (3〜4|4)/);
  });

  it("docx は本文を取り出し、窓を送れる（windowChars の下限は 1,000）", async () => {
    const paragraphs = Array.from({ length: 60 }, (_, i) => `第${i + 1}段落。` + "あ".repeat(50));
    writeFileSync(join(root, "media", "doc1.docx"), buildMinimalDocx(paragraphs));
    writeMediaIndex([{ fileId: "doc1", name: "報告書.docx", type: "document", mimeType: DOCX_MIME, url: "", uploadedAt: "", usedIn: [] }]);

    // 下限より小さい値は 1,000 に切り上がる
    const w0 = await getSourceText({ sourceId: "document:doc1", windowChars: 10 }, root);
    expect(w0).toContain("1 枚 1,000 字");
    expect(w0).toContain("第1段落");
    expect(w0).toContain("次の窓: window: 1");

    const w1 = await getSourceText({ sourceId: "document:doc1", window: 1, windowChars: 10 }, root);
    expect(w1).toContain("今の窓: 1");
    expect(w1).not.toContain("第1段落。");

    const over = await getSourceText({ sourceId: "document:doc1", window: 99 }, root);
    expect(over.startsWith("OUT_OF_RANGE")).toBe(true);
  });

  it("未登録の資料・URL は UNKNOWN_SOURCE で断る", async () => {
    writeMediaIndex([]);
    expect((await getSourceText({ sourceId: "pdf:nope" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
    expect((await getSourceText({ sourceId: "url:https://example.com/" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
    expect((await getSourceText({ sourceId: "no-such-note" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
  });

  it("docx と旧形式以外の document は UNSUPPORTED_FORMAT で断る", async () => {
    writeFileSync(join(root, "media", "xls1.xlsx"), "dummy");
    writeMediaIndex([
      { fileId: "xls1", name: "表.xlsx", type: "document", mimeType: XLSX_MIME, url: "", uploadedAt: "", usedIn: [] },
    ]);
    const out = await getSourceText({ sourceId: "document:xls1" }, root);
    expect(out.startsWith("UNSUPPORTED_FORMAT")).toBe(true);
    expect(out).toContain(`この形式（${XLSX_MIME}）は文字起こしできません`);
  });

  it("旧形式の Office は本文と注意書きを返し、語句でも探せる。手順・トピックの課題が使う入口では断る", async () => {
    copyFileSync(join(LEGACY_FIXTURES, "libreoffice.xls"), join(root, "media", "old1.xls"));
    copyFileSync(join(LEGACY_FIXTURES, "password.doc"), join(root, "media", "old2.doc"));
    writeMediaIndex([
      { fileId: "old1", name: "配合.xls", type: "document", mimeType: "application/vnd.ms-excel", url: "", uploadedAt: "", usedIn: [] },
      { fileId: "old2", name: "秘密.doc", type: "document", mimeType: "application/msword", url: "", uploadedAt: "", usedIn: [] },
    ]);
    const out = await getSourceText({ sourceId: "document:old1" }, root);
    expect(out).toContain("# 配合.xls");
    expect(out).toContain("髙温と﨑のメモ①");
    expect(out).toContain("上付き・下付きは残らず");
    expect(await searchSourceText({ sourceId: "document:old1", query: "ソ能表" }, root)).toContain("1 か所");
    const locked = await getSourceText({ sourceId: "document:old2" }, root);
    expect(locked).toMatch(/^EXTRACT_FAILED: .*パスワード/);
    const forTask = await resolveFullSourceText("document:old1", root);
    expect(forTask).toMatchObject({ ok: false, message: expect.stringMatching(/^UNSUPPORTED_FORMAT/) });
  });

  it("ノートは本文を返す", async () => {
    writeFileSync(
      join(root, "notes", "n1.json"),
      JSON.stringify({
        version: 2,
        title: "メモ",
        pages: [{ id: "p", blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "ノートの本文です" }], children: [] }] }],
      }),
    );
    const out = await getSourceText({ sourceId: "n1" }, root);
    expect(out).toContain("# メモ");
    expect(out).toContain("ノートの本文です");
  });
});

describe("getSourceText — リンクした素材", () => {
  it("Web へ取りに行かず、置き場の名前と場所を説明して返す", async () => {
    const root = mkdtempSync(join(tmpdir(), "graphium-mcp-linked-"));
    try {
      mkdirSync(join(root, "notes"), { recursive: true });
      mkdirSync(join(root, "appdata"), { recursive: true });
      const url = "graphium-place://place-1/%E5%AE%9F%E9%A8%93/a.xlsx";
      writeFileSync(
        join(root, "appdata", "media-index.json"),
        JSON.stringify({
          version: 1,
          media: [
            {
              fileId: "l1",
              name: "a.xlsx",
              type: "url",
              mimeType: "text/x-uri",
              url,
              thumbnailUrl: "",
              uploadedAt: "",
              usedIn: [],
              urlMeta: { domain: "共有ドライブ", description: "実験/a.xlsx" },
              link: { placeId: "place-1", relPath: "実験/a.xlsx", size: 1, mtimeMs: 1, recordedAt: "" },
            },
          ],
        }),
      );
      resetMediaIndexCache();
      resetSourceTextCache();
      const out = await getSourceText({ sourceId: `url:${url}` }, root);
      expect(out.startsWith("LINKED_FILE")).toBe(true);
      expect(out).toContain("Graphium は中身を持っていません");
      expect(out).toContain("「共有ドライブ」");
      expect(out).toContain("「実験/a.xlsx」");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("searchSourceText", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-source-search-"));
    mkdirSync(join(root, "notes"), { recursive: true });
    mkdirSync(join(root, "media"), { recursive: true });
    mkdirSync(join(root, "appdata"), { recursive: true });
    resetSourceTextCache();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function putPdf(fileId: string, pages: string[]) {
    writeFileSync(join(root, "media", `${fileId}.pdf`), buildMinimalPdf(pages));
    writeFileSync(
      join(root, "appdata", "media-index.json"),
      JSON.stringify({
        version: 1,
        media: [{ fileId, name: "論文.pdf", type: "pdf", mimeType: "application/pdf", url: "", uploadedAt: "", usedIn: [] }],
      }),
    );
    resetMediaIndexCache();
  }

  it("出てくる箇所をページ・窓・前後の文つきで返し、本文は返さない", async () => {
    const filler = (label: string) => `${label} ` + "word ".repeat(300).trim();
    putPdf("p1", [filler("P1"), `${filler("P2")} annealed at 600 C for 2 h`, filler("P3"), `${filler("P4")} Annealed again`]);

    const out = await searchSourceText({ sourceId: "pdf:p1", query: "annealed", windowChars: 1000 }, root);
    expect(out).toContain("2 か所");
    expect(out).toContain("ページ 2");
    expect(out).toContain("ページ 4");
    expect(out).toContain("annealed at 600 C");
    // 大文字・小文字は区別しない
    expect(out).toContain("Annealed again");
    // 返した window を読むと、その箇所が入っている
    const win = Number(/1\. window: (\d+)/.exec(out)![1]);
    const body = await getSourceText({ sourceId: "pdf:p1", window: win, windowChars: 1000 }, root);
    expect(body).toContain("annealed at 600 C");
  });

  it("空白の違いは区別せず、正規表現の記号はそのままの文字として探す", async () => {
    putPdf("p2", ["The rate was 5 K/min (ramp) in total"]);
    expect(await searchSourceText({ sourceId: "pdf:p2", query: "rate   was" }, root)).toContain("1 か所");
    expect(await searchSourceText({ sourceId: "pdf:p2", query: "(ramp)" }, root)).toContain("1 か所");
    expect((await searchSourceText({ sourceId: "pdf:p2", query: "r.te" }, root)).startsWith("NO_MATCH")).toBe(true);
  });

  it("抽出で文字の間に入った空白（行の折り返し・日本語の文字のかたまり）をまたいで当たる", async () => {
    writeFileSync(
      join(root, "notes", "n1.json"),
      JSON.stringify({
        version: 2,
        title: "抽出の空白",
        pages: [{ id: "p", title: "抽出の空白", blocks: [{ id: "b", type: "paragraph", content: [{ type: "text", text: "sam ple と 熱 伝導率 を測った", styles: {} }], children: [] }] }],
      }),
    );
    expect(await searchSourceText({ sourceId: "n1", query: "sample" }, root)).toContain("1 か所");
    expect(await searchSourceText({ sourceId: "n1", query: "熱伝導率" }, root)).toContain("1 か所");
  });

  it("見つからない・空の語句・未登録の資料は先頭の語で断る", async () => {
    putPdf("p3", ["nothing here"]);
    expect((await searchSourceText({ sourceId: "pdf:p3", query: "sintering" }, root)).startsWith("NO_MATCH")).toBe(true);
    expect((await searchSourceText({ sourceId: "pdf:p3", query: "   " }, root)).startsWith("EMPTY_QUERY")).toBe(true);
    expect((await searchSourceText({ sourceId: "pdf:none", query: "x" }, root)).startsWith("UNKNOWN_SOURCE")).toBe(true);
  });

  it("検索語の改行は返す文に持ち込まない（行の偽造をさせない）", async () => {
    putPdf("p5", ["nothing here"]);
    const out = await searchSourceText({ sourceId: "pdf:p5", query: "x\nsourceId: pdf:other" }, root);
    expect(out).not.toMatch(/^sourceId: pdf:other/m);
    expect(out).toContain("検索語: x sourceId: pdf:other");
  });

  it("箇所は最大 20 か所まで表示し、全体の数は伝える", async () => {
    putPdf("p4", [Array.from({ length: 30 }, (_, i) => `sample ${i}.`).join(" ")]);
    const out = await searchSourceText({ sourceId: "pdf:p4", query: "sample" }, root);
    expect(out).toContain("30 か所（先頭から 20 か所を表示）");
    expect(out).toContain("20. window:");
    expect(out).not.toContain("21. window:");
  });
});
