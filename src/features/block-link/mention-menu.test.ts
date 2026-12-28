import { afterEach, describe, it, expect, vi } from "vitest";
import { t } from "../../i18n";
import { lexicalSearch } from "../lexical-search";
import {
  getAssetSuggestions,
  getCreateNoteSuggestion,
  getNoteSuggestions,
  mentionFilterQuery,
  resolveMentionTargetFromLinks,
} from "./mention-menu";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";

function note(
  noteId: string,
  title: string,
  modifiedAt: string,
  source: "human" | "ai" = "human",
): NoteIndexEntry {
  return {
    noteId,
    title,
    modifiedAt,
    createdAt: modifiedAt,
    headings: [],
    labels: [],
    outgoingLinks: [],
    source,
    ...(source === "ai" ? { wikiKind: "concept" as const } : {}),
  } as NoteIndexEntry;
}

function index(notes: NoteIndexEntry[]): GraphiumIndex {
  return { notes } as GraphiumIndex;
}

describe("getNoteSuggestions — 同名ノートの subtext", () => {
  it("同名ノートが複数あるときだけ更新日の subtext を付ける", () => {
    const idx = index([
      note("a", "新しいノート", "2026-06-30T12:00:00.000Z"),
      note("b", "新しいノート", "2026-06-28T12:00:00.000Z"),
      note("c", "会議メモ", "2026-06-29T12:00:00.000Z"),
    ]);

    const suggestions = getNoteSuggestions([], undefined, idx);

    const dups = suggestions.filter((s) => s.label === "新しいノート");
    expect(dups).toHaveLength(2);
    for (const s of dups) {
      expect(s.subtext).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    }

    const unique = suggestions.find((s) => s.label === "会議メモ");
    expect(unique?.subtext).toBeUndefined();
  });

  it("一意なタイトルには subtext を付けない", () => {
    const idx = index([
      note("a", "アイデア", "2026-06-30T12:00:00.000Z"),
      note("b", "実験計画", "2026-06-28T12:00:00.000Z"),
    ]);
    const suggestions = getNoteSuggestions([], undefined, idx);
    expect(suggestions.every((s) => s.subtext === undefined)).toBe(true);
  });

  it("files フォールバック経路でも同名を検出して subtext を付ける", () => {
    const files = [
      { id: "f1", name: "下書き.graphium.json", modifiedTime: "2026-06-30T12:00:00.000Z" },
      { id: "f2", name: "下書き.graphium.json", modifiedTime: "2026-06-20T12:00:00.000Z" },
      { id: "f3", name: "本番.graphium.json", modifiedTime: "2026-06-25T12:00:00.000Z" },
    ] as any;

    const suggestions = getNoteSuggestions(files, undefined, null);
    const dups = suggestions.filter((s) => s.label === "下書き");
    expect(dups).toHaveLength(2);
    expect(dups.every((s) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s.subtext ?? ""))).toBe(true);
    expect(suggestions.find((s) => s.label === "本番")?.subtext).toBeUndefined();
  });
});

describe("getNoteSuggestions — 打った文字で全ノートから絞る", () => {
  // 新しい順の 25 件より古いノート（2026-01）を 1 件、その後に新しいノートを 30 件
  const old = note("old", "焼成条件の検討", "2026-01-05T09:00:00.000Z");
  const recent = Array.from({ length: 30 }, (_, i) =>
    note(`n${i}`, `日誌 ${i}`, `2026-09-${String((i % 28) + 1).padStart(2, "0")}T09:00:00.000Z`),
  );
  const idx = index([old, ...recent]);

  it("入力が無ければ従来どおり新しい順の 25 件", () => {
    const ids = getNoteSuggestions([], undefined, idx).map((s) => s.id);
    expect(ids).toHaveLength(25);
    expect(ids).not.toContain("old");
  });

  it("上位 25 件に入らない古いノートも、題名の一部を打てば出る", () => {
    const suggestions = getNoteSuggestions([], undefined, idx, "焼成");
    expect(suggestions.map((s) => s.id)).toEqual(["old"]);
  });

  it("既存ノートと同じ題を打ったとき「新規ノートに」を出さない（同名ノートを作らせない）", () => {
    const base = getNoteSuggestions([], undefined, idx, "焼成条件の検討");
    expect(getCreateNoteSuggestion("焼成条件の検討", base)).toBeNull();
  });

  it("Knowledge は題でも種類の名前（画面の言葉・以前の英語）でも当たる", () => {
    const withWiki = index([...recent, note("w1", "粒径と密度", "2026-01-01T00:00:00.000Z", "ai")]);
    expect(getNoteSuggestions([], undefined, withWiki, "粒径").map((s) => s.id)).toEqual(["w1"]);
    expect(getNoteSuggestions([], undefined, withWiki, "concept").map((s) => s.id)).toEqual(["w1"]);
    const topic = { ...note("w2", "発酵", "2026-01-01T00:00:00.000Z", "ai"), wikiKind: "topic" } as any;
    expect(getNoteSuggestions([], undefined, index([topic]), t("knowledge.kind.topic")).map((s) => s.id)).toEqual(["w2"]);
  });

  it("Knowledge の種類は badge に分け、本文に入る名前には入れない", () => {
    const topic = { ...note("w2", "発酵", "2026-01-01T00:00:00.000Z", "ai"), wikiKind: "topic" } as any;
    const [s] = getNoteSuggestions([], undefined, index([topic]), "発酵");
    expect(s).toMatchObject({ label: "🤖 発酵", badge: t("knowledge.kind.topic") });
    const [human] = getNoteSuggestions([], undefined, index([note("n1", "発酵", "2026-01-01T00:00:00.000Z")]), "発酵");
    expect(human.badge).toBeUndefined();
  });

  it("1 つのブロックに Knowledge が 2 つあっても、押したほうに届く（今の形・以前の形）", () => {
    const wiki = index([note("w1", "塩", "2026-01-01T00:00:00.000Z", "ai"), note("w2", "発酵", "2026-01-01T00:00:00.000Z", "ai")]);
    const links = ["w1", "w2"].map((targetNoteId) => ({ sourceBlockId: "b", targetNoteId }));
    for (const text of ["🤖 発酵", "🤖 Topic: 発酵"]) {
      expect(resolveMentionTargetFromLinks("b", text, links, wiki)).toEqual({ noteId: "w2", isWiki: true });
    }
  });

  it("大文字・小文字を区別しない", () => {
    const en = index([note("e1", "XRD Analysis", "2026-01-01T00:00:00.000Z")]);
    expect(getNoteSuggestions([], undefined, en, "xrd").map((s) => s.id)).toEqual(["e1"]);
  });
});

describe("getAssetSuggestions — 打った文字で全素材から絞る", () => {
  const asset = (fileId: string, name: string, uploadedAt: string, noteContexts?: string[]) => ({
    fileId,
    name,
    type: "data",
    uploadedAt,
    url: `media-server://${fileId}`,
    ...(noteContexts ? { noteContexts } : {}),
  });
  // 古い素材 1 件と、新しい素材 20 件
  const media = [
    asset("old", "calibration.csv", "2025-12-01T00:00:00.000Z"),
    ...Array.from({ length: 20 }, (_, i) => asset(`m${i}`, `run-${i}.txt`, `2026-09-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`)),
  ];

  it("入力が無ければ従来どおり新しい順の 15 件", () => {
    const ids = getAssetSuggestions({ media } as any).map((s) => s.id);
    expect(ids).toHaveLength(15);
    expect(ids).not.toContain("old");
  });

  it("上位 15 件に入らない古い素材も、名前の一部を打てば出る", () => {
    expect(getAssetSuggestions({ media } as any, "calib").map((s) => s.id)).toEqual(["old"]);
  });

  it("取り込み元のフォルダ名でも絞れ、BlockNote が照合できるよう aliases に載せる", () => {
    const foldered = [
      asset("s1", "XRD.txt", "2026-09-01T00:00:00.000Z", ["2020/S1"]),
      asset("s2", "XRD.txt", "2026-09-01T00:00:00.000Z", ["2020/S2"]),
    ];
    const hits = getAssetSuggestions({ media: foldered } as any, "S2");
    expect(hits.map((s) => s.id)).toEqual(["s2"]);
    expect(hits[0].aliases).toEqual(["2020/S2"]);
  });

  it("macOS の NFD のファイル名も、打った文字（NFC）で当たり、表示名は NFC にそろう", () => {
    const nfd = [asset("j1", "データ.txt".normalize("NFD"), "2025-01-01T00:00:00.000Z")];
    const hits = getAssetSuggestions({ media: nfd } as any, "データ");
    expect(hits.map((s) => s.id)).toEqual(["j1"]);
    expect(hits[0].label).toBe("🧾 データ.txt".normalize("NFC"));
  });
});

describe("getAssetSuggestions", () => {
  const media = (over: Partial<{ fileId: string; name: string; type: string; uploadedAt: string }>) => ({
    fileId: "f1",
    name: "a.pdf",
    type: "pdf",
    uploadedAt: "2026-08-01T00:00:00.000Z",
    url: "media-server://f1",
    ...over,
  });

  it("pdf / document / data / image を候補にし、それ以外は含めない", () => {
    const idx = {
      media: [
        media({ fileId: "p1", name: "論文.pdf", type: "pdf" }),
        media({ fileId: "d1", name: "報告.docx", type: "document" }),
        media({ fileId: "c1", name: "測定.csv", type: "data" }),
        media({ fileId: "i1", name: "写真.png", type: "image" }),
        media({ fileId: "v1", name: "動画.mp4", type: "video" }),
      ],
    } as any;
    const suggestions = getAssetSuggestions(idx);
    expect(suggestions.map((s) => s.id).sort()).toEqual(["c1", "d1", "i1", "p1"]);
  });

  it("画像素材は 🖼 のラベルで assetType を持つ（選ぶとインライン画像として埋まる）", () => {
    const idx = { media: [media({ fileId: "i1", name: "写真.png", type: "image" })] } as any;
    const sug = getAssetSuggestions(idx)[0];
    expect(sug.label).toBe("🖼 写真.png");
    expect(sug.assetType).toBe("image");
  });

  it("データ素材は 🧾、それ以外は 📄 のラベルで、assetType を持つ", () => {
    const idx = {
      media: [
        media({ fileId: "p1", name: "論文.pdf", type: "pdf" }),
        media({ fileId: "c1", name: "測定.csv", type: "data" }),
      ],
    } as any;
    const suggestions = getAssetSuggestions(idx);
    const pdf = suggestions.find((s) => s.id === "p1")!;
    const data = suggestions.find((s) => s.id === "c1")!;
    expect(pdf.label).toBe("📄 論文.pdf");
    expect(pdf.assetType).toBe("pdf");
    expect(data.label).toBe("🧾 測定.csv");
    expect(data.assetType).toBe("data");
  });

  it("同名の素材が並ぶときだけ、2 行目に取り込み元のフォルダ（無ければ登録日時）を添える", () => {
    // 試料ごとのフォルダから取り込んだ同名の測定ファイル
    const idx = {
      media: [
        { ...media({ fileId: "x1", name: "XRD.txt", type: "data" }), noteContexts: ["2020/S1"] },
        { ...media({ fileId: "x2", name: "XRD.txt", type: "data" }), noteContexts: ["2020/S2"] },
        media({ fileId: "x3", name: "XRD.txt", type: "data", uploadedAt: "2026-09-01T09:05:00" }),
        media({ fileId: "u1", name: "一意.csv", type: "data" }),
      ],
    } as any;
    const byId = new Map(getAssetSuggestions(idx).map((s) => [s.id, s]));
    expect(byId.get("x1")!.subtext).toBe("2020/S1");
    expect(byId.get("x2")!.subtext).toBe("2020/S2");
    expect(byId.get("x3")!.subtext).toBe("2026-09-01 09:05");
    expect(byId.get("u1")!.subtext).toBeUndefined();
  });
});

describe("resolveMentionTargetFromLinks（素材メンションの照合）", () => {
  const noteEntry = (noteId: string, title: string) =>
    ({ noteId, title, modifiedAt: "t", createdAt: "t", headings: [], labels: [], outgoingLinks: [] }) as any;
  const idx = { version: 1, updatedAt: "t", notes: [noteEntry("n1", "実験ノート")] } as any;
  // 同一ブロックにノートメンションと素材メンションが両方ある状態
  const links = [
    { sourceBlockId: "b1", targetNoteId: "n1", type: "reference" },
    { sourceBlockId: "b1", targetNoteId: "data:f9", type: "reference" },
  ];
  const resolveAssetIds = (name: string) => (name === "測定.csv" ? ["data:f9"] : []);

  it("素材名のメンションは、先頭候補ではなく外部ソース ID のリンクに解決する", () => {
    const r = resolveMentionTargetFromLinks("b1", "測定.csv", links, idx, resolveAssetIds);
    expect(r).toEqual({ noteId: "data:f9", isWiki: false });
  });

  it("ノート名のメンションは従来どおりタイトル一致で解決する", () => {
    const r = resolveMentionTargetFromLinks("b1", "実験ノート", links, idx, resolveAssetIds);
    expect(r).toEqual({ noteId: "n1", isWiki: false });
  });

  it("素材名だがリンク記録が無いブロックでは null（呼び出し側の逆引きに委ねる）", () => {
    const onlyNote = [{ sourceBlockId: "b1", targetNoteId: "n1", type: "reference" }];
    const r = resolveMentionTargetFromLinks("b1", "測定.csv", onlyNote, idx, resolveAssetIds);
    expect(r).toBeNull();
  });

  it("素材名でもノート名でもないときは従来の先頭候補フォールバック", () => {
    const r = resolveMentionTargetFromLinks("b1", "改名済みノート", links, idx, resolveAssetIds);
    expect(r).toEqual({ noteId: "n1", isWiki: false });
  });

  describe("ラベルが別のノートのタイトルそのもの", () => {
    const withSample = {
      ...idx,
      notes: [...idx.notes, noteEntry("n2", "Sample 1")],
    };

    it("表のセルでは同じ表の先頭候補へ倒さず null（呼び出し側のタイトル逆引きへ）", () => {
      // インデックステーブルの行ノート（@Sample 1）は、表ブロックのリンクに記録されて
      // いないことがある。先頭候補（同じ表の @素材 のリンク）へ倒すと素材が開いてしまう
      const tableLinks = [{ sourceBlockId: "tbl", targetNoteId: "data:f9", type: "reference" }];
      const r = resolveMentionTargetFromLinks("tbl", "Sample 1", tableLinks, withSample, resolveAssetIds, {
        inTableCell: true,
      });
      expect(r).toBeNull();
    });

    it("表の外（References の「Source: @ラベル」など）は従来どおり記録したリンクを採る", () => {
      const sourceLinks = [{ sourceBlockId: "ref", targetNoteId: "url:https://example.com", type: "reference" }];
      const r = resolveMentionTargetFromLinks("ref", "Sample 1", sourceLinks, withSample, resolveAssetIds);
      expect(r).toEqual({ noteId: "url:https://example.com", isWiki: false });
    });
  });

  it("同名の素材が複数あっても、このブロックに記録したリンクの素材に解決する", () => {
    // 装置の出力は同名の別ファイルが普通にある（試料ごとの data.txt 等）。
    // 名前から 1 件に決め打ちすると、別の試料のファイルが開いてしまう
    const sameName = (name: string) => (name === "data.txt" ? ["data:f1", "data:f2"] : []);
    const blockLinks = [
      { sourceBlockId: "b2", targetNoteId: "n1", type: "reference" },
      { sourceBlockId: "b2", targetNoteId: "data:f2", type: "reference" },
    ];
    const r = resolveMentionTargetFromLinks("b2", "data.txt", blockLinks, idx, sameName);
    expect(r).toEqual({ noteId: "data:f2", isWiki: false });
  });
});

describe("mentionFilterQuery — IME の変換中は確定済みの部分だけで絞る", () => {
  it("変換していないときは query をそのまま使う", () => {
    expect(mentionFilterQuery("研究", false, "")).toBe("研究");
  });

  it("@ の直後に変換を始めたら、読み（けんきゅう）では絞らない", () => {
    expect(mentionFilterQuery("けんきゅう", true, "")).toBe("");
    expect(mentionFilterQuery("k", true, "")).toBe("");
  });

  it("確定済みの語の後ろで変換中なら、確定済みの語で絞る", () => {
    expect(mentionFilterQuery("研究の", true, "研究")).toBe("研究");
  });

  it("確定済みの部分と前方一致しないときは絞らない", () => {
    expect(mentionFilterQuery("けん", true, "研究")).toBe("");
  });
});

describe("getNoteSuggestions — 語の AND 照合と当たり方の段", () => {
  const withHeadings = (n: NoteIndexEntry, headings: string[]): NoteIndexEntry =>
    ({ ...n, headings: headings.map((text, i) => ({ blockId: `h${i}`, text, level: 2 })) }) as NoteIndexEntry;

  it("語順が違っても、全部の語が題名に含まれれば当たる", () => {
    const idx = index([note("a", "測定 XRD", "2026-06-30T00:00:00.000Z"), note("b", "会議メモ", "2026-06-29T00:00:00.000Z")]);
    expect(getNoteSuggestions([], undefined, idx, "XRD 測定").map((s) => s.id)).toEqual(["a"]);
    // 全角空白区切りでも同じ
    expect(getNoteSuggestions([], undefined, idx, "XRD　測定").map((s) => s.id)).toEqual(["a"]);
  });

  it("語が 1 つでも含まれなければ当たらない", () => {
    const idx = index([note("a", "測定 XRD", "2026-06-30T00:00:00.000Z")]);
    expect(getNoteSuggestions([], undefined, idx, "XRD 会議")).toEqual([]);
  });

  it("見出しで当たった候補は subtext に理由が出て、題名一致より後ろに並ぶ", () => {
    const idx = index([
      withHeadings(note("h", "試料メモ", "2026-07-30T00:00:00.000Z"), ["焼成条件"]),
      note("t", "焼成の記録", "2026-06-01T00:00:00.000Z"),
    ]);
    const res = getNoteSuggestions([], undefined, idx, "焼成");
    expect(res.map((s) => s.id)).toEqual(["t", "h"]);
    expect(res[0].subtext).toBeUndefined();
    expect(res[1].subtext).toContain("焼成条件");
    expect(res.every((s) => s.prefiltered)).toBe(true);
  });

  it("題名の語と見出しの語に分かれて当たってもよい", () => {
    const idx = index([withHeadings(note("h", "試料メモ", "2026-07-30T00:00:00.000Z"), ["焼成条件"])]);
    expect(getNoteSuggestions([], undefined, idx, "試料 焼成").map((s) => s.id)).toEqual(["h"]);
  });

  it("本文ヒットは段 2 として最後に並び、subtext に抜粋が出る", () => {
    const idx = index([
      note("body", "無関係な題", "2026-08-30T00:00:00.000Z"),
      note("title", "昇温の記録", "2026-06-01T00:00:00.000Z"),
    ]);
    const bodyHits = new Map([["body", { snippet: { text: "昇温速度を 5 K/min にした" } }]]);
    const res = getNoteSuggestions([], undefined, idx, "昇温", { bodyHits: { note: bodyHits } });
    expect(res.map((s) => s.id)).toEqual(["title", "body"]);
    expect(res[1].subtext).toContain("昇温速度を 5 K/min にした");
  });

  it("入力が 1 文字のときは本文を引かない", () => {
    const idx = index([note("body", "無関係な題", "2026-08-30T00:00:00.000Z")]);
    const bodyHits = new Map([["body", { snippet: { text: "あ" } }]]);
    expect(getNoteSuggestions([], undefined, idx, "あ", { bodyHits: { note: bodyHits } })).toEqual([]);
  });

  it("同名ノートの区別用 subtext の後ろに理由を続ける", () => {
    const idx = index([
      withHeadings(note("a", "メモ", "2026-06-30T12:00:00.000Z"), ["XRD 結果"]),
      withHeadings(note("b", "メモ", "2026-06-28T12:00:00.000Z"), ["XRD 準備"]),
    ]);
    const res = getNoteSuggestions([], undefined, idx, "xrd メモ");
    expect(res.map((s) => s.id)).toEqual(["a", "b"]);
    expect(res[0].subtext).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · .*XRD 結果/);
  });
});

describe("getAssetSuggestions — 語の AND 照合", () => {
  it("名前とフォルダ名に語が分かれても、語順に関わらず当たる", () => {
    const media = [
      { fileId: "s1", name: "XRD.txt", type: "data", uploadedAt: "2026-09-01T00:00:00.000Z", url: "x", noteContexts: ["2020/S1"] },
      { fileId: "s2", name: "XRD.txt", type: "data", uploadedAt: "2026-09-02T00:00:00.000Z", url: "x", noteContexts: ["2020/S2"] },
    ];
    expect(getAssetSuggestions({ media } as any, "s1 xrd").map((s) => s.id)).toEqual(["s1"]);
    expect(getAssetSuggestions({ media } as any, "xrd 会議")).toEqual([]);
  });
});

describe("getAssetSuggestions — 本文ヒットの扱い", () => {
  const media = [
    { fileId: "named", name: "ゼーベック測定.pdf", type: "pdf", uploadedAt: "2026-09-01T00:00:00.000Z", url: "x" },
    { fileId: "word", name: "20150430.docx", type: "document", uploadedAt: "2026-09-02T00:00:00.000Z", url: "x" },
    { fileId: "video", name: "clip.mp4", type: "video", uploadedAt: "2026-09-03T00:00:00.000Z", url: "x" },
    { fileId: "old", name: "old.pdf", type: "pdf", uploadedAt: "2026-09-04T00:00:00.000Z", url: "x", archivedAt: "2026-09-05T00:00:00.000Z" },
  ];
  const hit = (text: string) => ({ snippet: { text } });

  it("名前で当たらない素材も本文で当たれば、名前の一致の後ろに理由付きで出る", () => {
    const bodyHits = new Map([
      ["named", hit("名前でも当たる")],
      ["word", hit("図1にこれまでに行なったゼーベック係数に関する実験結果")],
    ]);
    const out = getAssetSuggestions({ media } as any, "ゼーベック", { bodyHits });
    expect(out.map((s) => s.id)).toEqual(["named", "word"]);
    expect(out[0].subtext).toBeUndefined();
    expect(out[1].subtext).toMatch(/ゼーベック係数/);
    expect(out[1].prefiltered).toBe(true);
  });

  it("@ で引用できない種類とアーカイブ済みは、本文で当たっても出さない", () => {
    const bodyHits = new Map([
      ["video", hit("ゼーベック")],
      ["old", hit("ゼーベック")],
    ]);
    expect(getAssetSuggestions({ media } as any, "係数", { bodyHits }).map((s) => s.id)).toEqual([]);
  });

  it("1 文字では本文を引かない", () => {
    const bodyHits = new Map([["word", hit("ゼーベック")]]);
    expect(getAssetSuggestions({ media } as any, "係", { bodyHits }).map((s) => s.id)).toEqual([]);
  });
});

describe("getNoteSuggestions — 本文ヒットの扱い", () => {
  afterEach(() => vi.restoreAllMocks());

  it("段 0/1 で拾い済みのノートを除いてから本文上位 8 件を数える", () => {
    const notes = [
      ...["t1", "t2", "t3"].map((id) => note(id, `qzx ${id}`, "2026-09-01T00:00:00.000Z")),
      ...Array.from({ length: 12 }, (_, i) =>
        note(`b${i}`, `無関係 ${i}`, `2026-08-${String(10 + i).padStart(2, "0")}T00:00:00.000Z`),
      ),
    ];
    // 本文ヒットは題名一致の 3 件が先頭（スコア上位）、そのあとに本文だけのノート
    const ids = ["t1", "t2", "t3", ...Array.from({ length: 12 }, (_, i) => `b${i}`)];
    const bodyHits = new Map(ids.map((id) => [id, { snippet: { text: `抜粋 ${id}` } }]));
    const res = getNoteSuggestions([], "b0", index(notes), "qzx", { bodyHits: { note: bodyHits } });
    // b0 は現在のノートなので除外 → b1..b8 の 8 件 + 題名一致 3 件
    expect(res).toHaveLength(3 + 8);
    expect(res.filter((s) => s.id.startsWith("b")).map((s) => s.id).sort()).toEqual(
      ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"],
    );
  });

  it("本文検索は同じ (クエリ, 索引) では引き直さず、結果も同じ", () => {
    const idx = index([
      note("body", "無関係な題", "2026-08-30T00:00:00.000Z"),
      note("title", "cachealpha の記録", "2026-06-01T00:00:00.000Z"),
    ]);
    vi.spyOn(lexicalSearch, "isReady").mockReturnValue(true);
    const search = vi.spyOn(lexicalSearch, "search").mockReturnValue([
      { kind: "note", sourceId: "body", title: "無関係な題", score: 1, text: "cachealpha の本文", terms: ["cachealpha"] },
    ] as any);
    const first = getNoteSuggestions([], undefined, idx, "cachealpha");
    const callsAfterFirst = search.mock.calls.length;
    const second = getNoteSuggestions([], undefined, idx, "cachealpha");
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(search.mock.calls.length).toBe(callsAfterFirst);
    expect(second).toEqual(first);
    expect(first.map((s) => s.id)).toEqual(["title", "body"]);
  });

  it("本文は全語一致（minTermMatches = 語数）で引く", () => {
    const idx = index([note("body", "無関係な題", "2026-08-30T00:00:00.000Z")]);
    vi.spyOn(lexicalSearch, "isReady").mockReturnValue(true);
    const search = vi.spyOn(lexicalSearch, "search").mockReturnValue([] as any);
    getNoteSuggestions([], undefined, idx, "andalpha andbeta");
    expect(search).toHaveBeenCalled();
    expect(search.mock.calls[0][1]).toMatchObject({ minTermMatches: 2 });
  });
});
