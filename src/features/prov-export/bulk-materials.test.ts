// @vitest-environment jsdom
// PROV-JSON-LD の一括書き出しの素材つき（bulk-materials.ts と buildProvZipFiles の materials）のテスト

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { buildProvZipFiles, PROV_ZIP_INDEX } from "./bulk-export";
import { collectMaterialFiles, MATERIAL_MAX_BYTES, materialExtension, type MaterialReader } from "./bulk-materials";

const media = (fileId: string, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  fileId,
  name: `${fileId}.bin`,
  type: "other",
  mimeType: "",
  url: `file-media://${fileId}`,
  thumbnailUrl: "",
  uploadedAt: "2026-12-01T00:00:00.000Z",
  usedIn: [],
  ...extra,
});

function note(title: string, cited: string[]): GraphiumDocument {
  return {
    version: 6,
    title,
    citedAssetFileIds: cited,
    pages: [{ id: "p", blocks: [], labels: {}, provLinks: [] }],
  } as unknown as GraphiumDocument;
}

const mediaIndex: MediaIndexEntry[] = [
  media("img1", { name: "photo.jpg", type: "image", mimeType: "image/jpeg", ocrText: "14年5月13日", ocrAltText: "別の読み" }),
  media("pdf1", { name: "paper.pdf", type: "pdf", mimeType: "application/pdf" }),
  media("rec1", { name: "voice.m4a", type: "audio", mimeType: "audio/mp4" }),
  media("url1", { name: "Sourdough", type: "url", url: "https://example.com/a" }),
  media("lnk1", {
    name: "big.csv", type: "data", mimeType: "text/csv",
    link: { placeId: "place1", relPath: "runs/big.csv", size: 10, mtimeMs: 0, recordedAt: "2026-12-01T00:00:00.000Z" },
  }),
  media("gone", { name: "gone.png", type: "image", mimeType: "image/png" }),
];

const docs: Record<string, GraphiumDocument> = {
  a: note("ノート A", ["img1", "pdf1", "url1"]),
  b: note("ノート B", ["img1", "rec1", "lnk1", "gone"]),
};

function reader(): MaterialReader & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async readBytes(entry) {
      reads.push(entry.fileId);
      if (entry.fileId === "gone") return undefined;
      return new TextEncoder().encode(`bytes of ${entry.fileId}`);
    },
    async readText(entry) {
      return entry.fileId === "rec1" ? "録音の文字起こし" : null;
    },
  };
}

const load = async (id: string) => {
  const d = docs[id];
  if (!d) throw new Error("missing");
  return d;
};

describe("buildProvZipFiles with materials", () => {
  it("素材なしでは materials/ を作らず、素材も読まない", async () => {
    const r = reader();
    const out = await buildProvZipFiles(["a", "b"], load, { noteIndex: null, mediaIndex });
    expect([...out.files.keys()].some((p) => p.startsWith("materials/"))).toBe(false);
    expect(out.binaries.size).toBe(0);
    expect(r.reads).toEqual([]);
  });

  it("ノートが使う素材の実体と読み取った文字を入れ、2 つのノートで使う素材は 1 つにまとめる", async () => {
    const r = reader();
    const out = await buildProvZipFiles(["a", "b"], load, { noteIndex: null, mediaIndex }, new Date(), {
      materials: r,
    });
    expect([...out.binaries.keys()].sort()).toEqual([
      "materials/img1.jpg",
      "materials/pdf1.pdf",
      "materials/rec1.m4a",
    ]);
    // img1 は 2 つのノートで使われているが、読むのは 1 回
    expect(r.reads.filter((id) => id === "img1")).toHaveLength(1);
    // リンクした素材と URL は読まない
    expect(r.reads).not.toContain("lnk1");
    expect(r.reads).not.toContain("url1");
    // 画像は OCR の読み（表示用）だけ。検索用の別の読みは出さない
    expect(out.files.get("materials/img1.extracted.txt")).toBe("14年5月13日");
    expect(out.files.get("materials/rec1.extracted.txt")).toBe("録音の文字起こし");
    expect([...out.files.values()].join("\n")).not.toContain("別の読み");
    expect(out.materials).toBe(3);
    // リンクした素材と読めなかった素材（URL は数えない）
    expect(out.skippedMaterials).toBe(2);
  });

  it("index.jsonld の素材の行は、各ノートの .jsonld の素材 Entity と同じ @id で、ファイルと使っているノートを指す", async () => {
    const out = await buildProvZipFiles(["a", "b"], load, { noteIndex: null, mediaIndex }, new Date(), {
      materials: reader(),
    });
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const byId = new Map<string, Record<string, unknown>>(
      index["@graph"].map((n: Record<string, unknown>) => [n["@id"], n]),
    );
    const img = byId.get("graphium:image/img1")!;
    expect(img["graphium:file"]).toBe("materials/img1.jpg");
    expect(img["graphium:textFile"]).toBe("materials/img1.extracted.txt");
    expect((img["graphium:usedInNote"] as { "@id": string }[]).map((r) => r["@id"]).sort()).toEqual([
      "graphium:note/a",
      "graphium:note/b",
    ]);
    expect(byId.get("graphium:url/https%3A%2F%2Fexample.com%2Fa")?.["graphium:notIncluded"]).toBe("url");
    expect(byId.get("graphium:data/lnk1")?.["graphium:notIncluded"]).toBe("linked");
    expect(byId.get("graphium:image/gone")?.["graphium:notIncluded"]).toBe("not-read");

    // ノート A の .jsonld に、同じ @id の素材 Entity が出ている
    const noteA = out.files.get([...out.files.keys()].find((p) => p.startsWith("notes/") && p.includes("A"))!)!;
    expect(noteA).toContain('"graphium:image/img1"');
    expect(noteA).toContain('"graphium:pdf/pdf1"');
  });

  it("全体の上限に達したら、残りの素材は読まずに too-large にする", async () => {
    const big: MaterialReader = {
      async readBytes(_entry, maxBytes) {
        // 上限ちょうどの大きさを返す（実体は小さくてよい: 長さだけを見る）
        return { length: Math.min(maxBytes, MATERIAL_MAX_BYTES) } as unknown as Uint8Array;
      },
    };
    const many = Array.from({ length: 5 }, (_, i) => media(`m${i}`, { name: `m${i}.pdf`, type: "pdf" }));
    const docsMany: Record<string, GraphiumDocument> = { n: note("たくさん", many.map((m) => m.fileId)) };
    const out = await buildProvZipFiles(["n"], async (id) => docsMany[id], { noteIndex: null, mediaIndex: many }, new Date(), {
      materials: big,
    });
    // 100 MB × 3 = 300 MB で全体の上限
    expect(out.binaries.size).toBe(3);
    expect(out.skippedMaterials).toBe(2);
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const reasons = index["@graph"]
      .filter((n: Record<string, unknown>) => n["graphium:notIncluded"])
      .map((n: Record<string, unknown>) => n["graphium:notIncluded"]);
    expect(reasons).toEqual(["too-large", "too-large"]);
  });
});

it("素材そのものが .txt でも、読み取った文字のファイルと名前がぶつからない", async () => {
  const txt = [media("t1", { name: "log.txt", type: "data", mimeType: "text/plain", ocrText: "読み" })];
  const docsTxt: Record<string, GraphiumDocument> = { n: note("テキスト", ["t1"]) };
  const out = await buildProvZipFiles(["n"], async (id) => docsTxt[id], { noteIndex: null, mediaIndex: txt }, new Date(), {
    materials: { async readBytes() { return new TextEncoder().encode("本体"); } },
  });
  expect([...out.binaries.keys()]).toEqual(["materials/t1.txt"]);
  expect(out.files.get("materials/t1.extracted.txt")).toBe("読み");
});

describe("materialExtension", () => {
  it("元の名前の拡張子を使い、無ければ MIME から決める", () => {
    expect(materialExtension({ name: "Photo.JPG", mimeType: "image/jpeg" })).toBe("jpg");
    expect(materialExtension({ name: "録音", mimeType: "audio/mp4" })).toBe("m4a");
    expect(materialExtension({ name: "noext", mimeType: "application/x-unknown" })).toBe("bin");
  });
});

// ── Markdown と、来歴を入れないとき ──

describe("buildProvZipFiles with Markdown", () => {
  const toMarkdown = async (_doc: GraphiumDocument, title: string) =>
    `# ${title}\n\n![photo](file-media://img1) ![pdf](file-media://pdf1) ![gone](file-media://gone)\n`;

  it(".md と .jsonld は同じ名前で並び、ZIP に入れた素材のリンクは ZIP の中を指す", async () => {
    const out = await buildProvZipFiles(["a", "b"], load, { noteIndex: null, mediaIndex }, new Date(), {
      materials: reader(),
      markdown: toMarkdown,
    });
    const keys = [...out.files.keys()].filter((p) => p.startsWith("notes/")).sort();
    expect(keys).toEqual(["notes/ノート A.jsonld", "notes/ノート A.md", "notes/ノート B.jsonld", "notes/ノート B.md"]);
    const md = out.files.get("notes/ノート B.md")!;
    expect(md).toContain("![photo](../materials/img1.jpg)");
    // 読めなかった素材は元の URL のまま
    expect(md).toContain("![gone](file-media://gone)");
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const b = index["@graph"].find((n: Record<string, unknown>) => n["@id"] === "graphium:note/b");
    expect(b["graphium:markdownFile"]).toBe("notes/ノート B.md");
    expect(b["graphium:file"]).toBe("notes/ノート B.jsonld");
  });

  it("素材を入れないときは、リンクを書き換えない", async () => {
    const out = await buildProvZipFiles(["a"], load, { noteIndex: null, mediaIndex }, new Date(), { markdown: toMarkdown });
    expect(out.files.get("notes/ノート A.md")).toContain("![photo](file-media://img1)");
  });

  it("来歴を入れないときは .jsonld も索引の graphium:file も作らない", async () => {
    const out = await buildProvZipFiles(["a"], load, { noteIndex: null, mediaIndex }, new Date(), {
      prov: false,
      markdown: toMarkdown,
    });
    expect([...out.files.keys()].sort()).toEqual(["index.jsonld", "notes/ノート A.md"]);
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const a = index["@graph"].find((n: Record<string, unknown>) => n["@id"] === "graphium:note/a");
    expect(a["graphium:file"]).toBeUndefined();
    expect(a["graphium:markdownFile"]).toBe("notes/ノート A.md");
  });

  it("Markdown にできなかったノートは失敗に数え、来歴は書き出す", async () => {
    const out = await buildProvZipFiles(["a"], load, { noteIndex: null, mediaIndex }, new Date(), {
      markdown: async () => {
        throw new Error("x");
      },
    });
    expect(out.exported).toBe(1);
    expect(out.failed).toBe(1);
    expect(out.files.has("notes/ノート A.jsonld")).toBe(true);
  });

  it("進み具合をノート・素材の順に知らせる", async () => {
    const seen: string[] = [];
    await buildProvZipFiles(["a", "b"], load, { noteIndex: null, mediaIndex }, new Date(), {
      materials: reader(),
      onProgress: (p) => seen.push(`${p.phase}:${p.done}/${p.total}`),
    });
    expect(seen[0]).toBe("notes:0/2");
    expect(seen).toContain("notes:2/2");
    expect(seen[seen.length - 1]).toBe("materials:6/6");
  });
});

describe("rewriteMaterialLinks", () => {
  it("括弧・空白を符号化して、リンクが途中で閉じないようにする", async () => {
    const { rewriteMaterialLinks } = await import("./bulk-export");
    expect(rewriteMaterialLinks("![a](media-server://x)", new Map([["x", "materials/a (1).png"]]))).toBe(
      "![a](../materials/a%20%281%29.png)",
    );
  });
});

// ── place（書き出し先へ直接置く。フォルダへの書き出し用）──

describe("綴じた PDF のページの文字", () => {
  const book = media("book", { type: "pdf", mimeType: "application/pdf", ocrText: "[p. 1]\n一", ocrTextBy: "m", booklet: { pages: 200 } });
  const run = (readText: MaterialReader["readText"]) =>
    collectMaterialFiles(new Map([["book", { entry: book, noteIds: new Set(["a"]) }]]), { ...reader(), readText });

  it("索引の写しでなく、全ページを書き出す", async () => {
    const out = await run(async () => "[p. 1]\n一\n\n[p. 200]\n二百");
    expect(out.texts.get("materials/book.extracted.txt")).toContain("二百");
  });
  it("全ページを読めないときは、索引の写しを書き出す", async () => {
    const out = await run(async () => { throw new Error("io"); });
    expect(out.texts.get("materials/book.extracted.txt")).toBe("[p. 1]\n一");
  });
});

describe("collectMaterialFiles with place", () => {
  const pdfs = Array.from({ length: 5 }, (_, i) => media(`m${i}`, { name: `m${i}.pdf`, type: "pdf" }));
  const docsPlace: Record<string, GraphiumDocument> = { n: note("置く", pdfs.map((m) => m.fileId)) };
  const run = (materials: MaterialReader) =>
    buildProvZipFiles(["n"], async (id) => docsPlace[id], { noteIndex: null, mediaIndex: pdfs }, new Date(), { materials });

  it("上限を超える合計でも全部置き、binaries は空で、row.file は place が返した名前になる", async () => {
    let readBytesCalls = 0;
    const out = await run({
      async readBytes() {
        readBytesCalls++;
        return undefined;
      },
      // 1 件 200 MB（これまでの 1 件の上限 100 MB を超える）
      async place(entry, base) {
        return { file: `materials/${base}.placed`, bytes: 200 * 1024 * 1024 + entry.fileId.length };
      },
    });
    expect(readBytesCalls).toBe(0);
    expect(out.binaries.size).toBe(0);
    expect(out.materials).toBe(5);
    expect(out.skippedMaterials).toBe(0);
    expect(out.placedBytes).toBe(5 * (200 * 1024 * 1024 + 2));
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const files = index["@graph"].map((n: Record<string, unknown>) => n["graphium:file"]).filter((f: string) => f?.startsWith("materials/")).sort();
    expect(files).toEqual(["m0", "m1", "m2", "m3", "m4"].map((b) => `materials/${b}.placed`));
  });

  it("置けなかった素材は not-read で、入れた数に数えない", async () => {
    const out = await run({
      async readBytes() {
        return undefined;
      },
      async place(entry, base) {
        return entry.fileId === "m2" ? undefined : { file: `materials/${base}.pdf`, bytes: 1 };
      },
    });
    expect(out.materials).toBe(4);
    expect(out.skippedMaterials).toBe(1);
    const index = JSON.parse(out.files.get(PROV_ZIP_INDEX)!);
    const m2 = index["@graph"].find((n: Record<string, unknown>) => n["graphium:fileId"] === "m2");
    expect(m2["graphium:notIncluded"]).toBe("not-read");
  });

  it("place が例外を投げても not-read にして続ける", async () => {
    const out = await run({
      async readBytes() {
        return undefined;
      },
      async place() {
        throw new Error("boom");
      },
    });
    expect(out.materials).toBe(0);
    expect(out.skippedMaterials).toBe(5);
  });

  it("Markdown の素材リンクは place が返した名前を指す", async () => {
    const out = await buildProvZipFiles(["n"], async (id) => docsPlace[id], { noteIndex: null, mediaIndex: pdfs }, new Date(), {
      materials: {
        async readBytes() {
          return undefined;
        },
        async place(_e, base) {
          return { file: `materials/${base}.pdf`, bytes: 1 };
        },
      },
      markdown: async () => "![x](file-media://m0)",
    });
    expect([...out.files.values()].some((v) => v.includes("../materials/m0.pdf"))).toBe(true);
  });

  it("place が無いときは今までどおり（binaries に入り、placedBytes は 0）", async () => {
    const out = await run(reader());
    expect(out.placedBytes).toBe(0);
    expect(out.binaries.size).toBe(5);
    expect(out.materials).toBe(5);
  });
});

describe("rewriteMaterialLinks の media: 形", () => {
  const paths = new Map([["f_1-a", "materials/図 (1).png"]]);
  const linked = "../materials/%E5%9B%B3%20%281%29.png";

  it("画像記法の行き先を相対リンクにする（名前の角括弧・表の中も）", async () => {
    const { rewriteMaterialLinks } = await import("./bulk-export");
    expect(rewriteMaterialLinks("| ![a\\]b](media:f_1-a) |", paths)).toBe(`| ![a\\]b](${linked}) |`);
    expect(rewriteMaterialLinks("![](media:f_1-a)![x](media:f_1-a)", paths)).toBe(`![](${linked})![x](${linked})`);
  });

  it("本文に書いた media: の文字と、入れていない素材は変えない", async () => {
    const { rewriteMaterialLinks } = await import("./bulk-export");
    for (const s of ["media:f_1-a と書く", "[a](media:f_1-a)", "![a](media:other)", "\\!\\[a\\](media:f_1-a)"]) {
      expect(rewriteMaterialLinks(s, paths)).toBe(s);
    }
  });

  it("文中画像を書き出した Markdown がそのまま置き換わる", async () => {
    const { rewriteMaterialLinks } = await import("./bulk-export");
    const { blocksToMarkdown } = await import("../markdown-export/blocks-to-markdown");
    const { BlockNoteEditor } = await import("@blocknote/core");
    const markdown = await blocksToMarkdown(
      BlockNoteEditor.create(),
      [{ type: "paragraph", props: {}, children: [], content: [{ type: "inlineImage", props: { fileId: "f_1-a", name: "x_y.png" } }] }],
      { forExport: true },
    );
    expect(rewriteMaterialLinks(markdown, paths)).toContain(`](${linked})`);
  });
});
