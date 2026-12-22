// 望ましいソース一覧の導出テスト
// - ノート: ゴミ箱・アーカイブ・skill を除外し、ai エントリは wiki 扱い
// - 素材: 画像は OCR あり、URL は抜粋/説明あり、PDF は全部。アーカイブ除外
// - fingerprint はテキストが変われば変わる

import { LEGACY_OFFICE_TEXT_VERSION } from "../../lib/legacy-office";
import { describe, expect, it } from "vitest";
import type { NoteIndexEntry } from "../navigation/index-file";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { SharedEntry } from "../../lib/storage/shared";
import { desiredAssetSources, desiredNoteSources, desiredSharedSources, fnv1a, DATA_TEXT_VERSION } from "./sources";

const note = (over: Partial<NoteIndexEntry>): NoteIndexEntry =>
  ({ noteId: "n", title: "t", modifiedAt: "2026-01-01", headings: [], labels: [], outgoingLinks: [], ...over }) as NoteIndexEntry;
const media = (over: Partial<MediaIndexEntry>): MediaIndexEntry =>
  ({ fileId: "f", name: "file", type: "image", mimeType: "image/png", url: "u", uploadedAt: "2026-01-01", usedIn: [], ...over }) as MediaIndexEntry;

describe("desiredAssetSources の文字起こし", () => {
  const items = [
    media({ fileId: "a1", type: "audio", mimeType: "audio/wav", uploadedAt: "U1" }),
    media({ fileId: "v1", type: "video", mimeType: "video/mp4", uploadedAt: "U2" }),
    media({ fileId: "a2", type: "audio", mimeType: "audio/wav", archivedAt: "x" }),
  ];

  it("transcriptEpoch を渡すと audio・video が transcript の印で載り、アーカイブ済みは載らない", () => {
    const { desired, plans } = desiredAssetSources(items, { transcriptEpoch: () => 3 });
    expect(desired.map((d) => `${d.sourceId}:${d.fingerprint}`)).toEqual(["a1:transcript:U1:3", "v1:transcript:U2:3"]);
    expect(plans.get("a1")).toEqual({ mode: "transcript" });
    expect(plans.get("v1")).toEqual({ mode: "transcript" });
    expect(plans.has("a2")).toBe(false);
  });

  it("渡さないと載らない", () => {
    expect(desiredAssetSources(items).desired).toEqual([]);
  });

  it("epoch が変わると、その素材の印だけ変わる", () => {
    const f = (e: number) =>
      desiredAssetSources(items, { transcriptEpoch: (id) => (id === "a1" ? e : 0) }).desired.map((d) => d.fingerprint);
    const [a1x, v1x] = f(1);
    const [a1y, v1y] = f(2);
    expect(a1x).not.toBe(a1y);
    expect(v1x).toBe(v1y);
  });
});

describe("desiredAssetSources の AI との会話", () => {
  const conversation = (over: Partial<MediaIndexEntry> = {}) =>
    media({
      fileId: "conv-claude-code-s1",
      name: "全粒粉の配合",
      type: "conversation",
      mimeType: "text/plain",
      conversation: {
        provider: "claude-code",
        sessionId: "s1",
        workdir: "/Users/example/bakery-notes",
        startedAt: "2026-10-05T00:00:00.000Z",
        endedAt: "2026-10-06T00:00:00.000Z",
        ownTurns: 2,
        ownChars: 40,
        bodyChars: 300,
        importedAt: "2026-11-01T00:00:00.000Z",
      },
      ...over,
    });

  it("会話は本文を読む計画で載り、アーカイブ済みは載らない", () => {
    const { desired, plans, names } = desiredAssetSources([conversation(), conversation({ fileId: "conv-claude-code-s2", archivedAt: "x" })]);
    expect(desired.map((d) => d.sourceId)).toEqual(["conv-claude-code-s1"]);
    expect(plans.get("conv-claude-code-s1")).toEqual({ mode: "conversation" });
    expect(names.get("conv-claude-code-s1")).toBe("全粒粉の配合");
  });

  it("題か本文が変わると印が変わり、同じなら変わらない", () => {
    const fp = (e: MediaIndexEntry) => desiredAssetSources([e]).desired[0].fingerprint;
    const base = conversation();
    expect(fp(conversation())).toBe(fp(base));
    expect(fp(conversation({ name: "別の題" }))).not.toBe(fp(base));
    expect(fp(conversation({ conversation: { ...base.conversation!, bodyChars: 301 } }))).not.toBe(fp(base));
  });
});

describe("desiredNoteSources", () => {
  it("ゴミ箱・アーカイブ・skill を除外し、ai は wiki になる", () => {
    const out = desiredNoteSources([
      note({ noteId: "a" }),
      note({ noteId: "b", deletedAt: "x" }),
      note({ noteId: "c", archivedAt: "x" }),
      note({ noteId: "d", source: "skill" }),
      note({ noteId: "e", source: "ai" }),
    ]);
    expect(out.map((d) => `${d.kind}:${d.sourceId}`)).toEqual(["note:a", "wiki:e"]);
  });
  it("fingerprint は modifiedAt とタイトルで変わる", () => {
    const [a] = desiredNoteSources([note({ noteId: "a", modifiedAt: "1", title: "x" })]);
    const [b] = desiredNoteSources([note({ noteId: "a", modifiedAt: "2", title: "x" })]);
    const [c] = desiredNoteSources([note({ noteId: "a", modifiedAt: "1", title: "y" })]);
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.fingerprint).not.toBe(c.fingerprint);
  });
});

describe("desiredAssetSources", () => {
  it("画像は OCR あり、URL は抜粋/説明あり、PDF は全部。アーカイブは除外", () => {
    const { desired, plans, names } = desiredAssetSources([
      media({ fileId: "img1", ocrText: "温度 300K" }),
      media({ fileId: "img2" }),
      media({ fileId: "img3", ocrText: "x", archivedAt: "a" }),
      media({ fileId: "url1", type: "url", name: "example.com", urlMeta: { domain: "example.com", excerpt: "本文抜粋", description: "説明" } }),
      media({ fileId: "url2", type: "url", urlMeta: { domain: "example.com" } }),
      media({ fileId: "pdf1", type: "pdf", name: "paper.pdf", uploadedAt: "2026-02-02" }),
      media({ fileId: "vid", type: "video" }),
    ]);
    expect(desired.map((d) => d.sourceId)).toEqual(["img1", "url1", "pdf1"]);
    expect(plans.get("img1")).toEqual({ mode: "inline", text: "温度 300K" });
    expect(plans.get("url1")).toEqual({ mode: "inline", text: "本文抜粋\n\n説明" });
    expect(plans.get("pdf1")).toEqual({ mode: "pdf" });
    expect(names.get("pdf1")).toBe("paper.pdf");
    expect(desired.find((d) => d.sourceId === "pdf1")?.fingerprint).toBe("pdf:2026-02-02");
  });
  it("画像の別の読み（macOS の Vision）は検索用に plan へ載り、印が変わる。無ければ従来と同じ", () => {
    const { desired, plans } = desiredAssetSources([
      media({ fileId: "a", ocrText: "温度" }),
      media({ fileId: "b", ocrText: "温度", ocrAltText: "焼結温度" }),
      media({ fileId: "c", ocrAltText: "手書きだけ" }),
      // 画像以外の ocrAltText は使わない
      media({ fileId: "d", type: "document", name: "x.pptx", ocrText: "slide", ocrAltText: "無視" }),
    ]);
    expect(plans.get("a")).toEqual({ mode: "inline", text: "温度" });
    expect(plans.get("b")).toEqual({ mode: "inline", text: "温度", altText: "焼結温度" });
    expect(plans.get("c")).toEqual({ mode: "inline", text: "", altText: "手書きだけ" });
    expect(plans.get("d")).toEqual({ mode: "inline", text: "slide" });
    const fp = (id: string) => desired.find((x) => x.sourceId === id)?.fingerprint;
    expect(fp("a")).toBe(`ocr:${fnv1a("温度")}`);
    expect(fp("b")).not.toBe(fp("a"));
  });
  it("document（pptx のスライド文字）は OCR ありのものだけ索引に載る", () => {
    const { desired, plans } = desiredAssetSources([
      media({ fileId: "doc1", type: "document", name: "slides.pptx", ocrText: "--- slide 1 ---\nこんにちは" }),
      media({ fileId: "doc2", type: "document", name: "sheet.xlsx" }),
    ]);
    expect(desired.map((d) => d.sourceId)).toEqual(["doc1"]);
    expect(plans.get("doc1")).toEqual({ mode: "inline", text: "--- slide 1 ---\nこんにちは" });
  });
  it("Word（.docx）は ocrText が無くても docx モードで載る。ocrText ありは inline・アーカイブ除外", () => {
    const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const { desired, plans, names } = desiredAssetSources([
      media({ fileId: "w1", type: "document", name: "report.docx", mimeType: DOCX, uploadedAt: "2026-03-03" }),
      media({ fileId: "w3", type: "document", name: "x.docx", mimeType: DOCX, ocrText: "抽出済み" }),
      media({ fileId: "w4", type: "document", name: "gone.docx", mimeType: DOCX, archivedAt: "a" }),
    ]);
    expect(desired.map((d) => d.sourceId)).toEqual(["w1", "w3"]);
    expect(plans.get("w1")).toEqual({ mode: "docx" });
    expect(plans.get("w3")).toEqual({ mode: "inline", text: "抽出済み" });
    expect(names.get("w1")).toBe("report.docx");
    expect(desired.find((d) => d.sourceId === "w1")?.fingerprint).toBe("docx:2026-03-03");
  });
  it("旧形式の Office（.doc / .xls / .ppt）は legacyOffice モードで載り、印に読み方の版が入る。アーカイブは除外", () => {
    const { desired, plans, names } = desiredAssetSources([
      media({ fileId: "o1", type: "document", name: "old.doc", mimeType: "application/msword", uploadedAt: "2026-03-03" }),
      media({ fileId: "o2", type: "document", name: "old.xls", mimeType: "application/vnd.ms-excel" }),
      media({ fileId: "o3", type: "document", name: "old.ppt", mimeType: "application/vnd.ms-powerpoint" }),
      media({ fileId: "o4", type: "document", name: "gone.xls", mimeType: "application/vnd.ms-excel", archivedAt: "a" }),
    ]);
    expect(desired.map((d) => d.sourceId)).toEqual(["o1", "o2", "o3"]);
    expect(plans.get("o2")).toEqual({ mode: "legacyOffice" });
    expect(names.get("o3")).toBe("old.ppt");
    expect(desired[0].fingerprint).toBe(`legacy-office:${LEGACY_OFFICE_TEXT_VERSION}:2026-03-03`);
  });
  it("データ素材は data モードで載る。アーカイブと、リンクした素材（url）は載らない", () => {
    const { desired, plans } = desiredAssetSources([
      media({ fileId: "d1", type: "data", name: "測定.csv", mimeType: "text/csv", uploadedAt: "2026-03-03" }),
      media({ fileId: "d2", type: "data", name: "old.csv", mimeType: "text/csv", archivedAt: "a" }),
      media({ fileId: "l1", type: "url", name: "巨大.csv", url: "graphium-place://p/巨大.csv" }),
    ]);
    expect(desired).toEqual([{ kind: "asset", sourceId: "d1", fingerprint: `data:${DATA_TEXT_VERSION}:2026-03-03` }]);
    expect(plans.get("d1")).toEqual({ mode: "data" });
  });
  it(".xlsx は、シートの CSV が素材に無いときだけ本体を読む（二重に載せない）", () => {
    const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const book = (fileId: string) => media({ fileId, type: "document", name: `${fileId}.xlsx`, mimeType: XLSX });
    const sheet = (fileId: string, from: string, archivedAt?: string) =>
      media({ fileId, type: "data", name: "a / S.csv", mimeType: "text/csv", derivedFromAssets: [from], archivedAt });
    const { desired, plans } = desiredAssetSources([book("b1"), sheet("s1", "b1"), book("b2"), book("b3"), sheet("s3", "b3", "a")]);
    expect(desired.map((d) => d.sourceId)).toEqual(["s1", "b2", "b3"]);
    expect(plans.get("b2")).toEqual({ mode: "xlsx" });
  });
  it("includeDocx=false で Word を外せる", () => {
    const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const { desired } = desiredAssetSources([media({ fileId: "w1", type: "document", mimeType: DOCX })], { includeDocx: false });
    expect(desired).toEqual([]);
  });
  it("includePdf=false で PDF を外せる", () => {
    const { desired } = desiredAssetSources([media({ fileId: "pdf1", type: "pdf" })], { includePdf: false });
    expect(desired).toEqual([]);
  });
  it("fnv1a はテキストが変われば変わる", () => {
    expect(fnv1a("abc")).not.toBe(fnv1a("abd"));
    expect(fnv1a("abc")).toBe(fnv1a("abc"));
    expect(fnv1a("")).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("desiredSharedSources", () => {
  const shared = (over: Partial<SharedEntry>): SharedEntry =>
    ({
      id: "s1",
      type: "note",
      author: { name: "Ada", email: "a@b.co" },
      created_at: "2026-01-01",
      updated_at: "2026-01-02",
      hash: "sha256:1",
      prov: { derived_from: [] },
      ...over,
    }) as SharedEntry;

  it("note / knowledge / reference / data-manifest が対象。template・report は外す", () => {
    const out = desiredSharedSources([
      shared({ id: "n", type: "note" }),
      shared({ id: "k", type: "knowledge" }),
      shared({ id: "r", type: "reference" }),
      shared({ id: "d", type: "data-manifest" }),
      shared({ id: "t", type: "template" }),
      shared({ id: "p", type: "report" }),
    ]);
    expect(out.map((d) => d.sourceId)).toEqual(["n", "k", "r", "d"]);
    expect(out.every((d) => d.kind === "shared")).toBe(true);
  });

  it("fingerprint は hash と type（hash が変われば索引し直す）", () => {
    const [a] = desiredSharedSources([shared({ hash: "sha256:1", type: "note" })]);
    const [b] = desiredSharedSources([shared({ hash: "sha256:2", type: "note" })]);
    const [c] = desiredSharedSources([shared({ hash: "sha256:1", type: "knowledge" })]);
    expect(a.fingerprint).toBe("sha256:1|note");
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.fingerprint).not.toBe(c.fingerprint);
  });

  it("空一覧は空（スイッチ OFF / ルート未設定のときの掃除に使う）", () => {
    expect(desiredSharedSources([])).toEqual([]);
  });

  describe("文字起こしがまだ無いと分かっている素材", () => {
    it("transcriptEpoch が null を返した録音は載せない（ほかの素材は載る）", () => {
      const media = [
        { fileId: "a1", name: "a.m4a", type: "audio", uploadedAt: "2026-11-17T00:00:00.000Z" },
        { fileId: "a2", name: "b.m4a", type: "audio", uploadedAt: "2026-11-17T00:00:00.000Z" },
      ] as unknown as Parameters<typeof desiredAssetSources>[0];
      const { desired, plans } = desiredAssetSources(media, { transcriptEpoch: (id) => (id === "a1" ? null : 2) });
      expect(desired.map((d) => d.sourceId)).toEqual(["a2"]);
      expect(desired[0].fingerprint).toBe("transcript:2026-11-17T00:00:00.000Z:2");
      expect(plans.has("a1")).toBe(false);
    });
  });
});

describe("desiredAssetSources - スキャン PDF の OCR 文字", () => {
  it("ocrText のある PDF は、その文字を索引に載せる（文字の層が無く抽出しても空のため）", () => {
    const { desired, plans } = desiredAssetSources([
      media({ fileId: "scan", type: "pdf", name: "old.pdf", ocrText: "熱電変換の古い論文" }),
      media({ fileId: "born", type: "pdf", name: "new.pdf" }),
    ]);
    expect(plans.get("scan")).toEqual({ mode: "inline", text: "熱電変換の古い論文" });
    expect(plans.get("born")).toEqual({ mode: "pdf" });
    expect(desired.find((d) => d.sourceId === "scan")?.fingerprint).toMatch(/^pdf-ocr:/);
  });
});
