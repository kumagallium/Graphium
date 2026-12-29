import { describe, it, expect } from "vitest";
import {
  parseQuery,
  searchNotes,
  searchMedia,
  searchShared,
  searchMemos,
  buildMemoSnippet,
  sharedEntryTitle,
  buildOcrSnippet,
  type TextHit,
} from "./search";
import type { CaptureEntry } from "../mobile-capture/capture-store";
import type { NoteIndexEntry } from "../navigation/index-file";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { SharedEntry, SharedEntryType } from "../../lib/storage/shared";

function entry(partial: Partial<NoteIndexEntry> & { noteId: string; title: string }): NoteIndexEntry {
  return {
    noteId: partial.noteId,
    title: partial.title,
    modifiedAt: partial.modifiedAt ?? "2026-04-25T00:00:00.000Z",
    createdAt: partial.createdAt ?? "2026-04-01T00:00:00.000Z",
    headings: partial.headings ?? [],
    labels: partial.labels ?? [],
    outgoingLinks: partial.outgoingLinks ?? [],
    source: partial.source,
    wikiKind: partial.wikiKind,
    author: partial.author,
    model: partial.model,
    noteContexts: partial.noteContexts,
  };
}

describe("parseQuery()", () => {
  it("splits free text from #label and @author tokens", () => {
    const r = parseQuery("XRD #手順 @claude");
    expect(r.text).toBe("XRD");
    expect(r.labelTokens).toEqual(["手順"]);
    expect(r.authorTokens).toEqual(["claude"]);
  });

  it("returns empty arrays when only free text", () => {
    const r = parseQuery("Hello world");
    expect(r.text).toBe("Hello world");
    expect(r.labelTokens).toEqual([]);
    expect(r.authorTokens).toEqual([]);
  });

  it("ignores stand-alone # / @", () => {
    const r = parseQuery("# @ hello");
    expect(r.text).toBe("# @ hello");
    expect(r.labelTokens).toEqual([]);
    expect(r.authorTokens).toEqual([]);
  });
});

describe("searchNotes()", () => {
  const notes: NoteIndexEntry[] = [
    entry({ noteId: "a", title: "XRD analysis standard procedure", modifiedAt: "2026-04-25T00:00:00.000Z", labels: [{ blockId: "1", label: "procedure", preview: "" }] }),
    entry({ noteId: "b", title: "Design notes", modifiedAt: "2026-04-20T00:00:00.000Z" }),
    entry({ noteId: "c", title: "XRD raw log 2026-04", modifiedAt: "2026-04-24T00:00:00.000Z" }),
    entry({ noteId: "d", title: "Claude session", modifiedAt: "2026-04-23T00:00:00.000Z", author: "kumagai", model: "claude-opus-4-7" }),
    entry({ noteId: "e", title: "Wiki page on XRD", modifiedAt: "2026-04-22T00:00:00.000Z", source: "ai", wikiKind: "claim" }),
    entry({ noteId: "f", title: "Misc", modifiedAt: "2026-04-21T00:00:00.000Z",
      headings: [{ blockId: "h1", text: "About XRD measurement", level: 2 }] }),
  ];

  it("returns recent notes for empty query", () => {
    const hits = searchNotes("", notes, { limit: 3 });
    expect(hits).toHaveLength(3);
    expect(hits[0].entry.noteId).toBe("a"); // 2026-04-25 latest
    expect(hits[1].entry.noteId).toBe("c"); // 2026-04-24
    expect(hits[2].entry.noteId).toBe("d"); // 2026-04-23
  });

  it("ranks title-prefix above title-contains", () => {
    const hits = searchNotes("xrd", notes);
    // "XRD analysis..." prefix-matches; others contain
    expect(hits[0].entry.noteId).toBe("a");
    expect(hits.map((h) => h.entry.noteId)).toContain("c");
    expect(hits.map((h) => h.entry.noteId)).toContain("e");
    expect(hits.map((h) => h.entry.noteId)).toContain("f");
  });

  it("supports heading match when title misses", () => {
    const hits = searchNotes("measurement", notes);
    expect(hits.map((h) => h.entry.noteId)).toContain("f");
    expect(hits.find((h) => h.entry.noteId === "f")?.reasons).toContain("heading");
  });

  it("filters by #label using core key", () => {
    const hits = searchNotes("#procedure", notes);
    expect(hits.map((h) => h.entry.noteId)).toEqual(["a"]);
  });

  it("filters by @author / model substring", () => {
    const hits = searchNotes("@claude", notes);
    expect(hits.map((h) => h.entry.noteId)).toEqual(["d"]);
  });

  it("still finds labels by the names shown before they were renamed", () => {
    const notes = [
      entry({ noteId: "m", title: "Flour", labels: [{ blockId: "1", label: "material", preview: "" }] }),
      entry({ noteId: "p", title: "Oven", labels: [{ blockId: "1", label: "attribute", preview: "" }] }),
    ];
    const ids = (q: string) => searchNotes(q, notes).map((h) => h.entry.noteId);
    for (const q of ["#input", "#インプット"]) expect(ids(q)).toEqual(["m"]);
    for (const q of ["#parameter", "#パラメータ"]) expect(ids(q)).toEqual(["p"]);
  });

  it("combines free text + #label", () => {
    const hits = searchNotes("xrd #procedure", notes);
    expect(hits.map((h) => h.entry.noteId)).toEqual(["a"]);
  });

  it("excludes by includeSources option", () => {
    const hits = searchNotes("xrd", notes, { includeSources: ["human"] });
    expect(hits.map((h) => h.entry.noteId)).not.toContain("e");
  });

  it("returns empty when query has no matches", () => {
    const hits = searchNotes("zzz-no-match", notes);
    expect(hits).toEqual([]);
  });

  it("records titleMatches ranges for highlighting", () => {
    const hits = searchNotes("xrd", notes);
    const a = hits.find((h) => h.entry.noteId === "a")!;
    expect(a.titleMatches.length).toBeGreaterThan(0);
    expect(a.titleMatches[0]).toEqual({ start: 0, end: 3 });
  });

  // ── 本文（語彙インデックス）ヒットの注入 ──
  const snippet = (text: string) => ({ text, ranges: [{ start: 0, end: 2 }] });

  it("finds a note by body hit alone and carries the snippet + reason", () => {
    const bodyHits = new Map([["b", { score: 3, snippet: snippet("焼結温度は 800℃") }]]);
    const hits = searchNotes("焼結", notes, { bodyHits });
    expect(hits.map((h) => h.entry.noteId)).toEqual(["b"]);
    expect(hits[0].reasons).toEqual(["body"]);
    expect(hits[0].bodySnippet?.text).toBe("焼結温度は 800℃");
  });

  it("ranks title / heading hits above body-only hits, and adds the snippet to title hits too", () => {
    const bodyHits = new Map([
      ["b", { score: 5, snippet: snippet("body only") }],
      ["a", { score: 1, snippet: snippet("also in body") }],
    ]);
    const hits = searchNotes("xrd", notes, { bodyHits });
    const ids = hits.map((h) => h.entry.noteId);
    // タイトル一致（a, c, e）と見出し一致（f）が本文のみ（b）より上
    expect(ids.indexOf("b")).toBeGreaterThan(ids.indexOf("f"));
    const a = hits.find((h) => h.entry.noteId === "a")!;
    expect(a.reasons).toContain("title-prefix");
    expect(a.reasons).toContain("body");
    expect(a.bodySnippet?.text).toBe("also in body");
  });

  it("body hits still respect #label / @author filters and includeSources", () => {
    const bodyHits = new Map([
      ["b", { score: 3, snippet: snippet("x") }],
      ["e", { score: 3, snippet: snippet("x") }],
    ]);
    // b はラベル無し → #procedure で落ちる。e は ai だが includeSources 既定で許可
    expect(searchNotes("xrd #procedure", notes, { bodyHits }).map((h) => h.entry.noteId)).not.toContain("b");
    expect(searchNotes("zzz", notes, { bodyHits, includeSources: ["human"] }).map((h) => h.entry.noteId)).toEqual(["b"]);
  });

  it("scores body hits relatively — a stronger BM25 score ranks higher", () => {
    const bodyHits = new Map([
      ["b", { score: 1, snippet: snippet("weak") }],
      ["d", { score: 9, snippet: snippet("strong") }],
    ]);
    // 更新日は b(4/20) < d(4/23) だが、スコア差の方が大きい
    expect(searchNotes("zzz", notes, { bodyHits }).map((h) => h.entry.noteId)).toEqual(["d", "b"]);
  });
});

// ── 画像検索 ──

function media(
  partial: Partial<MediaIndexEntry> & { fileId: string; name: string },
): MediaIndexEntry {
  return {
    fileId: partial.fileId,
    name: partial.name,
    type: partial.type ?? "image",
    mimeType: partial.mimeType ?? "image/png",
    url: partial.url ?? `local-media://${partial.fileId}`,
    thumbnailUrl: partial.thumbnailUrl ?? `local-media://${partial.fileId}`,
    uploadedAt: partial.uploadedAt ?? "2026-04-20T00:00:00.000Z",
    usedIn: partial.usedIn ?? [],
    ocrText: partial.ocrText,
    ...(partial.ocrAltText ? { ocrAltText: partial.ocrAltText } : {}),
    archivedAt: partial.archivedAt,
    ...(partial.sourceInfo ? { sourceInfo: partial.sourceInfo } : {}),
  };
}

describe("buildOcrSnippet()", () => {
  it("returns undefined when the needle is absent", () => {
    expect(buildOcrSnippet("焼結温度 800℃", "XRD")).toBeUndefined();
  });

  it("flattens newlines into a single line", () => {
    const snip = buildOcrSnippet("焼結温度\n800℃\tで 2 時間", "800")!;
    expect(snip.text).toBe("焼結温度 800℃ で 2 時間");
    expect(snip.text.slice(snip.start, snip.end)).toBe("800");
  });

  it("adds ellipses on the trimmed sides and keeps the match range accurate", () => {
    const long = `${"あ".repeat(80)}XRD${"い".repeat(80)}`;
    const snip = buildOcrSnippet(long, "XRD")!;
    expect(snip.text.startsWith("…")).toBe(true);
    expect(snip.text.endsWith("…")).toBe(true);
    expect(snip.text.slice(snip.start, snip.end)).toBe("XRD");
  });

  it("omits the leading ellipsis when the match is at the start", () => {
    const snip = buildOcrSnippet("XRD の測定結果", "XRD")!;
    expect(snip.text.startsWith("…")).toBe(false);
    expect(snip.start).toBe(0);
  });
});

describe("searchMedia()", () => {
  const assets: MediaIndexEntry[] = [
    media({ fileId: "img-1", name: "scan-01.png", ocrText: "焼結温度 800℃ で 2 時間 保持" }),
    media({ fileId: "img-2", name: "XRD-pattern.png", ocrText: "2θ = 28.4°" }),
    media({ fileId: "img-3", name: "photo.jpg" }),
    media({ fileId: "pdf-1", name: "焼結の論文.pdf", type: "pdf", mimeType: "application/pdf" }),
    media({
      fileId: "img-old",
      name: "焼結-old.png",
      ocrText: "焼結温度 700℃",
      archivedAt: "2026-04-01T00:00:00.000Z",
    }),
  ];

  it("finds images by the text inside them", () => {
    const hits = searchMedia("焼結温度", assets);
    expect(hits.map((h) => h.entry.fileId)).toEqual(["img-1"]);
    expect(hits[0].reasons).toContain("ocr");
    expect(hits[0].ocrSnippet?.text).toContain("焼結温度");
  });

  it("finds images by the alternative reading (search only) and reports it as an ocr hit", () => {
    const withAlt = [
      media({ fileId: "hand-1", name: "memo.jpg", ocrText: "焼給 800", ocrAltText: "焼結温度を 800℃ に上げた" }),
    ];
    const hits = searchMedia("焼結温度", withAlt);
    expect(hits.map((h) => h.entry.fileId)).toEqual(["hand-1"]);
    expect(hits[0].reasons).toContain("ocr");
    // 当たった理由として抜粋は出るが、表示用の ocrText は変わらない
    expect(hits[0].ocrSnippet?.text).toContain("焼結温度");
    expect(hits[0].entry.ocrText).toBe("焼給 800");
  });

  it("finds PDFs by source info (author + year) when the name does not match", () => {
    const withSource = media({
      fileId: "pdf-src",
      name: "paper-final.pdf",
      type: "pdf",
      mimeType: "application/pdf",
      sourceInfo: { authors: ["Alice Leonard"], year: 2025, venue: "JACS Au" },
    });
    const hits = searchMedia("Leonard 2025", [withSource, ...assets]);
    expect(hits.map((h) => h.entry.fileId)).toEqual(["pdf-src"]);
    expect(hits[0].reasons).toContain("source");
    expect(searchMedia("Leonard 2024", [withSource])).toEqual([]);
  });

  it("does not add the source reason when the name already matches", () => {
    const withSource = media({
      fileId: "pdf-src",
      name: "Leonard-2025.pdf",
      type: "pdf",
      mimeType: "application/pdf",
      sourceInfo: { authors: ["Alice Leonard"], year: 2025 },
    });
    const hits = searchMedia("Leonard", [withSource]);
    expect(hits[0].reasons).not.toContain("source");
  });

  it("finds images by file name", () => {
    const hits = searchMedia("XRD", assets);
    expect(hits.map((h) => h.entry.fileId)).toEqual(["img-2"]);
    expect(hits[0].reasons).toContain("name-prefix");
    expect(hits[0].nameMatches[0]).toEqual({ start: 0, end: 3 });
  });

  it("ranks a file-name hit above an OCR-only hit", () => {
    const nameHit = media({ fileId: "n", name: "焼結.png" });
    const ocrHit = media({ fileId: "o", name: "a.png", ocrText: "焼結温度" });
    const hits = searchMedia("焼結", [ocrHit, nameHit]);
    expect(hits.map((h) => h.entry.fileId)).toEqual(["n", "o"]);
  });

  it("finds non-image assets (PDF / URL / document) by name", () => {
    const hits = searchMedia("焼結", assets);
    expect(hits.map((h) => h.entry.fileId)).toContain("pdf-1");
    expect(hits.find((h) => h.entry.fileId === "pdf-1")?.reasons).toContain("name-prefix");
  });

  it("finds data files (CSV and the sheets of an .xlsx) by name and by indexed text", () => {
    const sheet = media({ fileId: "d", name: "配合表 / 焼成条件.csv", type: "data", mimeType: "text/csv" });
    expect(searchMedia("焼成条件", [sheet]).map((h) => h.entry.fileId)).toEqual(["d"]);
    const assetHits = new Map([["d", { score: 3, snippet: { text: "試料A,異常", ranges: [{ start: 4, end: 6 }] } }]]);
    expect(searchMedia("異常", [sheet], { assetHits })[0].reasons).toContain("text");
  });

  it("leaves video / audio / memo out (name-only types are not worth a row)", () => {
    const hits = searchMedia("焼結", [
      media({ fileId: "v", name: "焼結.mp4", type: "video", mimeType: "video/mp4" }),
      media({ fileId: "m", name: "焼結メモ", type: "memo", mimeType: "text/plain" }),
    ]);
    expect(hits).toEqual([]);
  });

  it("lists a recording or a video when its transcript matched (assetHits), not by name alone", () => {
    const audio = media({ fileId: "a", name: "会議.m4a", type: "audio", mimeType: "audio/mp4" });
    const video = media({ fileId: "v", name: "会議.mp4", type: "video", mimeType: "video/mp4" });
    expect(searchMedia("会議", [audio, video])).toEqual([]);
    const assetHits = new Map([["a", { score: 3, snippet: { text: "…発酵の温度を…", ranges: [{ start: 4, end: 6 }] } }]]);
    const hits = searchMedia("温度", [audio, video], { assetHits });
    expect(hits.map((h) => h.entry.fileId)).toEqual(["a"]);
    expect(hits[0].reasons).toContain("text");
  });

  it("finds assets by indexed text (assetHits) and carries the snippet", () => {
    const assetHits = new Map([
      ["pdf-1", { score: 4, snippet: { text: "…焼結温度 800℃ で…", ranges: [{ start: 1, end: 5 }] } }],
    ]);
    const hits = searchMedia("温度", assets, { assetHits });
    const pdf = hits.find((h) => h.entry.fileId === "pdf-1")!;
    expect(pdf.reasons).toContain("text");
    expect(pdf.textSnippet?.text).toContain("焼結温度");
    // 画像 img-1 は OCR 部分一致（40）、pdf はテキストヒット（25 + 相対 ≤ 10）→ 画像が上
    expect(hits.map((h) => h.entry.fileId).indexOf("img-1")).toBeLessThan(hits.map((h) => h.entry.fileId).indexOf("pdf-1"));
  });

  it("does not surface archived assets even when the index has a hit", () => {
    const assetHits = new Map([["img-old", { score: 4, snippet: { text: "x", ranges: [] } }]]);
    expect(searchMedia("温度", assets, { assetHits }).map((h) => h.entry.fileId)).not.toContain("img-old");
  });

  it("hides archived images", () => {
    const hits = searchMedia("焼結", assets);
    expect(hits.map((h) => h.entry.fileId)).not.toContain("img-old");
  });

  it("returns nothing for an empty query", () => {
    expect(searchMedia("", assets)).toEqual([]);
    expect(searchMedia("   ", assets)).toEqual([]);
  });

  it("returns nothing when the query filters notes by #label or @author", () => {
    expect(searchMedia("焼結 #手順", assets)).toEqual([]);
    expect(searchMedia("焼結 @claude", assets)).toEqual([]);
  });

  it("respects the limit option", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      media({ fileId: `m${i}`, name: `scan-${i}.png`, ocrText: "焼結温度" }),
    );
    expect(searchMedia("焼結", many, { limit: 2 })).toHaveLength(2);
    expect(searchMedia("焼結", many)).toHaveLength(4);
  });

  it("returns empty for a null index", () => {
    expect(searchMedia("焼結", null)).toEqual([]);
  });
});

// ── 共有ライブラリ検索 ──

function shared(
  partial: Partial<SharedEntry> & { id: string; type?: SharedEntryType } & {
    title?: string;
    authorName?: string;
    authorEmail?: string;
  },
): SharedEntry {
  const { title, authorName, authorEmail, id, ...rest } = partial;
  return {
    id,
    type: partial.type ?? "note",
    author: partial.author ?? {
      name: authorName ?? "Tanaka",
      email: authorEmail ?? `${(authorName ?? "Tanaka").toLowerCase()}@example.com`,
    },
    created_at: partial.created_at ?? "2026-04-01T00:00:00.000Z",
    // 直近ボーナス（daysAgoBoost）が乗らない十分昔の日付にして、スコア比較を安定させる
    updated_at: partial.updated_at ?? "2026-04-25T00:00:00.000Z",
    hash: partial.hash ?? `hash-${partial.id}`,
    prov: partial.prov ?? { derived_from: [] },
    ...rest,
    extra: { ...(title !== undefined ? { title } : {}), ...(partial.extra ?? {}) },
  };
}

function textHit(score: number, text: string): TextHit {
  return { score, snippet: { text, ranges: [] } };
}

describe("sharedEntryTitle()", () => {
  it("uses extra.title", () => {
    expect(sharedEntryTitle(shared({ id: "a", title: " 焼結の手順 " }))).toBe("焼結の手順");
  });

  it("falls back to the original file name (assets carry no title)", () => {
    const entry = shared({
      id: "a",
      type: "data-manifest",
      extra: { original_filename: "XRD-pattern.csv" },
    });
    expect(sharedEntryTitle(entry)).toBe("XRD-pattern.csv");
  });
});

describe("searchShared()", () => {
  const entries: SharedEntry[] = [
    shared({ id: "s-note", title: "焼結の手順", authorName: "Tanaka" }),
    shared({ id: "s-knowledge", type: "knowledge", title: "セラミックスの焼結温度", authorName: "Suzuki" }),
    shared({
      id: "s-ref",
      type: "reference",
      title: "Sintering review",
      authorName: "Suzuki",
      extra: { url: "https://example.com/sintering" },
    }),
    shared({ id: "s-other", title: "XRD の測定条件", authorName: "Tanaka" }),
  ];

  it("ranks a title-prefix hit above a title-contains hit", () => {
    const hits = searchShared("焼結", entries);
    expect(hits.map((h) => h.entry.id)).toEqual(["s-note", "s-knowledge"]);
    expect(hits[0].reasons).toContain("title-prefix");
    expect(hits[1].reasons).toContain("title-contains");
  });

  it("records titleMatches ranges for highlighting", () => {
    const [hit] = searchShared("温度", entries);
    expect(hit.entry.id).toBe("s-knowledge");
    expect(hit.titleMatches).toEqual([{ start: 9, end: 11 }]);
  });

  it("filters by @author (display name or email)", () => {
    // 同点なので順序は保証しない（作者フィルタだけのクエリは「誰の共有物か」の一覧）
    expect(searchShared("@suzuki", entries).map((h) => h.entry.id).sort()).toEqual([
      "s-knowledge",
      "s-ref",
    ]);
    expect(searchShared("@example.com", entries)).toHaveLength(4);
  });

  it("combines free text with @author — the filter narrows, the text ranks", () => {
    // searchNotes と同じ扱い: 作者フィルタが効いているときのフリーテキストは
    // 足切りではなく加点（その人の共有物一覧を出しつつ、当たったものを上に出す）
    const hits = searchShared("焼結 @tanaka", entries);
    expect(hits.map((h) => h.entry.id)).toEqual(["s-note", "s-other"]);
    expect(hits[0].reasons).toEqual(expect.arrayContaining(["author", "title-prefix"]));
    expect(hits[1].reasons).toEqual(["author"]);
  });

  it("finds an entry by a body hit alone and carries the snippet + reason", () => {
    const hits = searchShared("焼結", entries, {
      sharedHits: new Map([["s-other", textHit(4, "…焼結体の XRD…")]]),
    });
    const ids = hits.map((h) => h.entry.id);
    expect(ids).toContain("s-other");
    const hit = hits.find((h) => h.entry.id === "s-other")!;
    expect(hit.reasons).toEqual(["body"]);
    expect(hit.bodySnippet?.text).toBe("…焼結体の XRD…");
    // 題名ヒットより下（本文だけのヒットは弱い）
    expect(ids[0]).toBe("s-note");
  });

  it("returns nothing for an empty query", () => {
    expect(searchShared("   ", entries)).toEqual([]);
  });

  it("returns nothing when the query filters notes by #label (shared entries have no labels)", () => {
    expect(searchShared("焼結 #手順", entries)).toEqual([]);
  });

  it("leaves out types that are not indexed (template / report)", () => {
    const withTemplate = [
      ...entries,
      shared({ id: "s-template", type: "template", title: "焼結テンプレート" }),
      shared({ id: "s-report", type: "report", title: "焼結レポート" }),
    ];
    expect(searchShared("焼結", withTemplate).map((h) => h.entry.id)).toEqual([
      "s-note",
      "s-knowledge",
    ]);
  });

  it("leaves out tombstones (unshared entries)", () => {
    const withTombstone = [
      ...entries,
      shared({ id: "s-gone", title: "焼結の下書き", status: "unshared" }),
    ];
    expect(searchShared("焼結", withTombstone).map((h) => h.entry.id)).not.toContain("s-gone");
  });

  it("respects the limit option", () => {
    expect(searchShared("焼結", entries, { limit: 1 })).toHaveLength(1);
  });

  it("returns empty for a missing library", () => {
    expect(searchShared("焼結", null)).toEqual([]);
    expect(searchShared("焼結", [])).toEqual([]);
  });
});

describe("フォルダ名でのヒット（reason: folder）", () => {
  const notes: NoteIndexEntry[] = [
    entry({ noteId: "n1", title: "無題のメモ", noteContexts: ["卒論/焼結"] }),
    entry({ noteId: "n2", title: "焼結の記録", noteContexts: ["共通/装置"] }),
    entry({ noteId: "n3", title: "関係ないノート" }),
  ];

  it("ノート: タイトルに無くてもフォルダ名で当たる", () => {
    const hits = searchNotes("卒論", notes);
    expect(hits.map((h) => h.entry.noteId)).toEqual(["n1"]);
    expect(hits[0].reasons).toContain("folder");
  });

  it("ノート: 大文字小文字を無視する", () => {
    const upper = [entry({ noteId: "n4", title: "x", noteContexts: ["Thesis/Sintering"] })];
    expect(searchNotes("thesis", upper).map((h) => h.entry.noteId)).toEqual(["n4"]);
  });

  it("ノート: タイトル一致にもフォルダ一致にも当たれば両方が理由に残る", () => {
    const hits = searchNotes("焼結", notes);
    const n1 = hits.find((h) => h.entry.noteId === "n1");
    expect(n1?.reasons).toEqual(expect.arrayContaining(["folder"]));
    const n2 = hits.find((h) => h.entry.noteId === "n2");
    expect(n2?.reasons).toContain("title-prefix");
    expect(n2?.reasons).not.toContain("folder");
  });

  const sharedEntries: SharedEntry[] = [
    shared({ id: "s1", title: "無題の共有ノート" }),
    shared({ id: "s2", title: "関係ない共有ノート" }),
  ];
  const noteContextsOf = (e: SharedEntry) => (e.id === "s1" ? ["卒論/焼結"] : []);

  it("共有: noteContextsOf で渡したフォルダ名で当たる", () => {
    const hits = searchShared("卒論", sharedEntries, { noteContextsOf });
    expect(hits.map((h) => h.entry.id)).toEqual(["s1"]);
    expect(hits[0].reasons).toContain("folder");
  });

  it("共有: noteContextsOf を渡さなければフォルダでは当たらない", () => {
    expect(searchShared("卒論", sharedEntries)).toEqual([]);
  });
});

function memo(partial: Partial<CaptureEntry> & { id: string; text: string }): CaptureEntry {
  return {
    createdAt: "2026-04-20T00:00:00.000Z",
    ...partial,
  };
}

describe("searchMemos()", () => {
  const memos: CaptureEntry[] = [
    memo({ id: "m1", text: "発酵は 28 度で 90 分。\n生地がふくらむまで待つ" }),
    memo({ id: "m2", text: "オーブンは 230 度に予熱しておく", noteContexts: ["パン/焼成"] }),
    memo({ id: "m3", text: "発酵の温度を記録する", archivedAt: "2026-04-21T00:00:00.000Z" }),
    memo({ id: "m4", text: "発酵かごを洗う", deletedAt: "2026-04-21T00:00:00.000Z" }),
    memo({ id: "m5", text: "Proofing at 28 C works well" }),
  ];

  it("本文に含まれる語で当たる", () => {
    expect(searchMemos("発酵", memos).map((h) => h.entry.id)).toEqual(["m1"]);
    expect(searchMemos("proofing", memos).map((h) => h.entry.id)).toEqual(["m5"]);
  });

  it("アーカイブ・ゴミ箱のメモは出さない", () => {
    const ids = searchMemos("発酵", memos).map((h) => h.entry.id);
    expect(ids).not.toContain("m3");
    expect(ids).not.toContain("m4");
  });

  it("空白で区切った語がすべて含まれれば当たる（順不同・改行をまたいでよい）", () => {
    expect(searchMemos("待つ 発酵", memos).map((h) => h.entry.id)).toEqual(["m1"]);
    expect(searchMemos("発酵 焼成", memos)).toEqual([]);
  });

  it("フォルダ名でも当たり、理由に folder を残す", () => {
    const [hit] = searchMemos("焼成", memos);
    expect(hit.entry.id).toBe("m2");
    expect(hit.reasons).toEqual(["folder"]);
  });

  it("句がそのまま本文にあるほうを、語がばらばらなものより上にする", () => {
    const list = [
      memo({ id: "a", text: "発酵 する 温度" }),
      memo({ id: "b", text: "発酵温度" }),
    ];
    expect(searchMemos("発酵温度", list).map((h) => h.entry.id)).toEqual(["b"]);
    const both = [
      memo({ id: "scatter", text: "温度 ... 発酵" }),
      memo({ id: "phrase", text: "発酵 温度 の記録" }),
    ];
    expect(searchMemos("発酵 温度", both).map((h) => h.entry.id)).toEqual(["phrase", "scatter"]);
  });

  it("空クエリ・#ラベル・@作者 では何も返さない", () => {
    expect(searchMemos("  ", memos)).toEqual([]);
    expect(searchMemos("発酵 #手順", memos)).toEqual([]);
    expect(searchMemos("@tanaka", memos)).toEqual([]);
  });

  it("limit で切る・入力が無ければ空", () => {
    const many = Array.from({ length: 6 }, (_, i) => memo({ id: `x${i}`, text: `発酵 ${i}` }));
    expect(searchMemos("発酵", many)).toHaveLength(4);
    expect(searchMemos("発酵", many, { limit: 200 })).toHaveLength(6);
    expect(searchMemos("発酵", null)).toEqual([]);
    expect(searchMemos("発酵", [])).toEqual([]);
  });
});

describe("buildMemoSnippet()", () => {
  it("改行を潰し、当たった語をすべて強調する", () => {
    const s = buildMemoSnippet("発酵は 28 度。\n発酵後に成形", ["発酵"]);
    expect(s.text).toBe("発酵は 28 度。 発酵後に成形");
    expect(s.ranges.map((r) => s.text.slice(r.start, r.end))).toEqual(["発酵", "発酵"]);
  });

  it("長い本文は当たった語の少し前から切り出し、前後に … を付ける", () => {
    const text = `${"あ".repeat(100)}発酵${"い".repeat(200)}`;
    const s = buildMemoSnippet(text, ["発酵"]);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.ranges).toHaveLength(1);
    expect(s.text.slice(s.ranges[0].start, s.ranges[0].end)).toBe("発酵");
  });

  it("重なる語の範囲は 1 つにまとめる", () => {
    const s = buildMemoSnippet("発酵温度", ["発酵", "酵温"]);
    expect(s.ranges).toEqual([{ start: 0, end: 3 }]);
  });

  it("語が無ければ先頭を返し、強調しない", () => {
    const s = buildMemoSnippet("オーブンを予熱", ["焼成"]);
    expect(s.text).toBe("オーブンを予熱");
    expect(s.ranges).toEqual([]);
  });
});
