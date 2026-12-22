import { describe, it, expect } from "vitest";
import { buildGlobalGraph } from "./graph-builder";
import { filterGlobalGraph } from "./global-graph-view";
import { kindOf } from "./graph-kind";
import { isFocused } from "./global-graph-structure";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";
import type { MediaIndex } from "../asset-browser/media-index";

// NoteIndexEntry の必須フィールドを埋めたうえで partial を上書きするヘルパー
function entry(partial: Partial<NoteIndexEntry> & { noteId: string }): NoteIndexEntry {
  return {
    title: partial.noteId,
    modifiedAt: "",
    createdAt: "",
    headings: [],
    labels: [],
    outgoingLinks: [],
    ...partial,
  } as NoteIndexEntry;
}

function index(notes: NoteIndexEntry[]): GraphiumIndex {
  return { version: 99, updatedAt: "", notes };
}

describe("buildGlobalGraph — インデックス起点の全ノードグラフ", () => {
  it("孤立ノートを含む全エントリをノード化し、ゴミ箱・アーカイブは除外する", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "n1", title: "ノートA" }),
        entry({ noteId: "n2", title: "孤立ノート" }), // エッジ無しでもノードになる
        entry({ noteId: "trashed", deletedAt: "2026-01-01" }),
        entry({ noteId: "archived", archivedAt: "2026-01-01" }),
      ]),
    );
    const ids = g.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(["n1", "n2"]);
    expect(g.nodes.find((n) => n.id === "n2")).toBeDefined(); // 孤立ノートも残る
  });

  it("outgoingLinks の層を relation に対応づける（prov=派生 / knowledge=参照）", () => {
    const g = buildGlobalGraph(
      index([
        entry({
          noteId: "n1",
          outgoingLinks: [
            { targetNoteId: "n2", layer: "prov" },
            { targetNoteId: "n3", layer: "knowledge" },
          ],
        }),
        entry({ noteId: "n2" }),
        entry({ noteId: "n3" }),
      ]),
    );
    const derived = g.edges.find((e) => e.target === "n2");
    const reference = g.edges.find((e) => e.target === "n3");
    expect(derived?.relation).toBe("derived");
    expect(reference?.relation).toBe("reference");
  });

  it("Wiki の derivedFromClaims: 知見 → 話題 / 知見 → 洞察 を派生エッジで結ぶ（v31）", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "c1", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "c2", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "t1", source: "ai", wikiKind: "topic", derivedFromClaims: ["c1", "c2", "ghost"] }),
        entry({ noteId: "a1", source: "ai", wikiKind: "atom", derivedFromClaims: ["c1"] }),
      ]),
    );
    const key = (e: { source: string; target: string }) => `${e.source}->${e.target}`;
    expect(g.edges.map(key).sort()).toEqual(["c1->a1", "c1->t1", "c2->t1"]);
    expect(g.edges.every((e) => e.relation === "derived")).toBe(true);
  });

  it("知見の topicIds: 知見 → トピックを参照の線で結ぶ。保管・ゴミ箱・存在しないトピックには張らない", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "c1", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "c2", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "c-archived", source: "ai", wikiKind: "claim", archivedAt: "2026-01-01" }),
        entry({ noteId: "t1", source: "ai", wikiKind: "topic" }),
        entry({ noteId: "t2", source: "ai", wikiKind: "topic" }),
        entry({ noteId: "t-trashed", source: "ai", wikiKind: "topic", deletedAt: "2026-01-01" }),
        entry({ noteId: "t-archived", source: "ai", wikiKind: "topic", archivedAt: "2026-01-01" }),
      ]),
      null,
      new Map([
        ["c1", { kind: "claim", topicIds: ["t1", "t2", "t-trashed", "ghost"] }],
        ["c2", { kind: "claim", topicIds: ["t1", "t-archived"] }],
        ["c-archived", { kind: "claim", topicIds: ["t1"] }],
      ]),
    );
    const key = (e: { source: string; target: string }) => `${e.source}->${e.target}`;
    expect(g.edges.map(key).sort()).toEqual(["c1->t1", "c1->t2", "c2->t1"]);
    expect(g.edges.every((e) => e.relation === "reference")).toBe(true);
  });

  it("知見の topicIds と旧形式の derivedFromClaims が同じ組を指すときは派生の 1 本に畳む", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "c1", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "t1", source: "ai", wikiKind: "topic", derivedFromClaims: ["c1"] }),
      ]),
      null,
      new Map([["c1", { kind: "claim", topicIds: ["t1"] }]]),
    );
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]).toMatchObject({ source: "c1", target: "t1", relation: "derived" });
  });

  it("wikiMetas を渡さないときは topicIds の線を張らない（索引だけの呼び出し元）", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "c1", source: "ai", wikiKind: "claim" }),
        entry({ noteId: "t1", source: "ai", wikiKind: "topic" }),
      ]),
    );
    expect(g.edges).toHaveLength(0);
  });

  it("存在しない（除外された）ノートへのリンクは捨てる", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "n1", outgoingLinks: [{ targetNoteId: "ghost", layer: "prov" }] }),
      ]),
    );
    expect(g.edges).toHaveLength(0);
  });

  // 問答（answer）はトピックと同じ出典つきページ。topic 導入時の絞り込み（claim / atom / topic）の
  // まま漏れていて、近傍グラフには出るのに全体グラフにだけ出なかった
  it("問答（answer）ページを結晶層のノードとして残し、要約・発想は従来どおり除外する", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "note-1" }),
        entry({ noteId: "qa-1", source: "ai", wikiKind: "answer", derivedFromNotes: ["note-1"] }),
        entry({ noteId: "sum-1", source: "ai", wikiKind: "summary" }),
        entry({ noteId: "syn-1", source: "ai", wikiKind: "synthesis" }),
      ]),
    );
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["note-1", "qa-1"]);
    const qa = g.nodes.find((n) => n.id === "qa-1")!;
    expect(kindOf(qa)).toBe("answer");
    expect(isFocused(qa, "crystal")).toBe(true);
    expect(g.edges.find((e) => e.source === "note-1" && e.target === "qa-1")?.relation).toBe("derived");
    // 結晶層を表示していれば残り、外すと消える（claim / topic と同じ層）
    const crystal = filterGlobalGraph(g, { visibleLayers: new Set(["source", "note", "crystal"]) });
    expect(crystal.nodes.some((n) => n.id === "qa-1")).toBe(true);
    const noCrystal = filterGlobalGraph(g, { visibleLayers: new Set(["source", "note"]) });
    expect(noCrystal.nodes.some((n) => n.id === "qa-1")).toBe(false);
  });

  it("Wiki の derivedFromNotes: 外部ソースは used エッジ＋外部ノード、通常ノートは derived", () => {
    const media: MediaIndex = {
      version: 2,
      updatedAt: "",
      media: [
        { fileId: "pdf-1", name: "論文.pdf", type: "pdf", mimeType: "application/pdf", url: "cdn://pdf-1", thumbnailUrl: "", uploadedAt: "", usedIn: [] },
      ],
    } as unknown as MediaIndex;

    const g = buildGlobalGraph(
      index([
        entry({ noteId: "note-1" }),
        entry({
          noteId: "wiki-1",
          source: "ai",
          wikiKind: "claim",
          derivedFromNotes: ["pdf:pdf-1", "note-1"],
        }),
      ]),
      media,
    );

    // 外部ノード（pdf）が作られ、名前が media から解決される
    const pdfNode = g.nodes.find((n) => n.external === "pdf");
    expect(pdfNode).toBeDefined();
    expect(pdfNode!.title).toBe("論文.pdf");

    // 外部ソース → wiki は used
    const usedEdge = g.edges.find((e) => e.source === "pdf:pdf-1" && e.target === "wiki-1");
    expect(usedEdge?.relation).toBe("used");

    // 通常ノート → wiki は derived
    const derivedEdge = g.edges.find((e) => e.source === "note-1" && e.target === "wiki-1");
    expect(derivedEdge?.relation).toBe("derived");

    // wiki ノードは isWiki / wikiKind を持つ
    const wikiNode = g.nodes.find((n) => n.id === "wiki-1");
    expect(wikiNode?.isWiki).toBe(true);
    expect(wikiNode?.wikiKind).toBe("claim");
  });

  it("同じノードペアの多重エッジは relation 優先度（derived > reference）で 1 本に畳む", () => {
    const g = buildGlobalGraph(
      index([
        // n1 → n2 を派生（prov）で、n2 → n1 を参照（knowledge）で張る＝無向で同一ペア
        entry({ noteId: "n1", outgoingLinks: [{ targetNoteId: "n2", layer: "prov" }] }),
        entry({ noteId: "n2", outgoingLinks: [{ targetNoteId: "n1", layer: "knowledge" }] }),
      ]),
    );
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0].relation).toBe("derived"); // 優先度の高い derived が残る
  });

  it("noteContexts を正規化してノードに載せる（文脈タグ色モード用）", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "n1", noteContexts: ["  eureco ", "Eureco", ""] }),
        entry({ noteId: "n2" }),
      ]),
    );
    // trim + 小文字比較の重複除去（初出の形を保持）
    expect(g.nodes.find((n) => n.id === "n1")?.noteContexts).toEqual(["eureco"]);
    // 未付与は undefined のまま（「未分類」扱い）
    expect(g.nodes.find((n) => n.id === "n2")?.noteContexts).toBeUndefined();
  });
});

describe("filterGlobalGraph — 層・参照・孤立フィルタ", () => {
  // n1—n2 は派生で連結、iso は孤立、c は参照のみで n1 と連結
  const data = buildGlobalGraph(
    index([
      entry({ noteId: "n1", outgoingLinks: [{ targetNoteId: "n2", layer: "prov" }] }),
      entry({ noteId: "n2" }),
      entry({ noteId: "iso" }),
      entry({ noteId: "c", source: "ai", wikiKind: "claim", outgoingLinks: [{ targetNoteId: "n1", layer: "knowledge" }] }),
    ]),
  );
  const all = new Set(["source", "note", "crystal", "synth"] as const);

  it("hideIsolated=true で孤立ノートを除外する", () => {
    const r = filterGlobalGraph(data, { visibleLayers: all, hideIsolated: true });
    expect(r.nodes.map((n) => n.id).sort()).toEqual(["c", "n1", "n2"]);
    expect(r.nodes.find((n) => n.id === "iso")).toBeUndefined();
  });

  it("hideIsolated=false なら孤立ノートも残る", () => {
    const r = filterGlobalGraph(data, { visibleLayers: all, hideIsolated: false });
    expect(r.nodes.find((n) => n.id === "iso")).toBeDefined();
  });

  it("hideReferences=true で参照エッジを落とし、それで孤立化したノードも hideIsolated で消える", () => {
    // c は n1 への参照（knowledge）のみで連結している。参照を隠すと c は孤立する。
    const r = filterGlobalGraph(data, { visibleLayers: all, hideReferences: true, hideIsolated: true });
    expect(r.edges.every((e) => e.relation !== "reference")).toBe(true);
    expect(r.nodes.find((n) => n.id === "c")).toBeUndefined();
  });

  it("層フィルタで crystal を外すと claim ノードが消える", () => {
    const r = filterGlobalGraph(data, { visibleLayers: new Set(["source", "note", "synth"] as const), hideIsolated: false });
    expect(r.nodes.find((n) => n.id === "c")).toBeUndefined();
  });
});

describe("filterGlobalGraph — 文脈タグ絞り込み（contextFilter）", () => {
  // 実験A: expA1 — expA2 が連結、expB1（別タグ）と helper（タグ無し）が expA1 に隣接。
  // claim1（タグ無し知見）は expA2 から派生。far はどこにも繋がらないタグ無しノート。
  const data = buildGlobalGraph(
    index([
      entry({ noteId: "expA1", noteContexts: ["実験A"], outgoingLinks: [{ targetNoteId: "expA2", layer: "prov" }] }),
      entry({ noteId: "expA2", noteContexts: ["実験a"] }), // 表記ゆれ（大小文字）は小文字キーで一致
      entry({ noteId: "expB1", noteContexts: ["実験B"], outgoingLinks: [{ targetNoteId: "expA1", layer: "prov" }] }),
      entry({ noteId: "helper", outgoingLinks: [{ targetNoteId: "expA1", layer: "prov" }] }),
      entry({ noteId: "far" }),
      entry({ noteId: "claim1", source: "ai", wikiKind: "claim", derivedFromNotes: ["expA2"] }),
    ]),
  );
  const all = new Set(["source", "note", "crystal", "synth"] as const);

  it("選択タグのノート＋タグを持たない隣接が残り、別タグの隣接と非隣接は消える", () => {
    const r = filterGlobalGraph(data, {
      visibleLayers: all,
      hideIsolated: false,
      contextFilter: new Set(["実験a"]),
    });
    const ids = r.nodes.map((n) => n.id).sort();
    // タグ一致（表記ゆれ込み）: expA1, expA2 / タグ無し隣接: helper（ノート）, claim1（知見）
    expect(ids).toEqual(["claim1", "expA1", "expA2", "helper"]);
    // 別タグの隣接 expB1 と、繋がっていない far は消える
    expect(ids).not.toContain("expB1");
    expect(ids).not.toContain("far");
    // エッジは残ったノード間のみ
    for (const e of r.edges) {
      expect(ids).toContain(e.source);
      expect(ids).toContain(e.target);
    }
  });

  it("contextFilter が空集合なら絞り込まない", () => {
    const r = filterGlobalGraph(data, {
      visibleLayers: all,
      hideIsolated: false,
      contextFilter: new Set(),
    });
    expect(r.nodes).toHaveLength(data.nodes.length);
  });

  it("複数タグ選択は OR（どちらかのタグを持てば残る）", () => {
    const r = filterGlobalGraph(data, {
      visibleLayers: all,
      hideIsolated: false,
      contextFilter: new Set(["実験a", "実験b"]),
    });
    const ids = r.nodes.map((n) => n.id);
    expect(ids).toContain("expA1");
    expect(ids).toContain("expB1");
    expect(ids).not.toContain("far"); // 非隣接のタグ無しは選択がある限り消えたまま
  });

  it("hideUncategorized はタグ無しの通常ノートだけを消す（wiki・外部ソースは残る）", () => {
    const r = filterGlobalGraph(data, {
      visibleLayers: all,
      hideIsolated: false,
      hideUncategorized: true,
    });
    const ids = r.nodes.map((n) => n.id);
    // タグ無し通常ノート（helper, far）が消える
    expect(ids).not.toContain("helper");
    expect(ids).not.toContain("far");
    // タグ付きノートと、タグを持てない層（wiki の claim1）は残る
    expect(ids).toContain("expA1");
    expect(ids).toContain("expB1");
    expect(ids).toContain("claim1");
    // 消えたノードに繋がっていたエッジも消える
    for (const e of r.edges) {
      expect(ids).toContain(e.source);
      expect(ids).toContain(e.target);
    }
  });

  it("hideUncategorized は contextFilter の「タグ無し隣接を残す」より優先される", () => {
    const r = filterGlobalGraph(data, {
      visibleLayers: all,
      hideIsolated: false,
      contextFilter: new Set(["実験a"]),
      hideUncategorized: true,
    });
    const ids = r.nodes.map((n) => n.id);
    // 通常なら残る「タグ無し隣接」の helper が、明示的な非表示指定で消える
    expect(ids).not.toContain("helper");
    // タグ一致ノートと wiki（タグを持てない層）は残る
    expect(ids).toContain("expA1");
    expect(ids).toContain("expA2");
    expect(ids).toContain("claim1");
  });
});

describe("buildGlobalGraph — 本文の @ のつながり（索引 v33）", () => {
  it("noteLinks 由来の線は、相手の derivedFromNoteId が自分のときだけ派生、それ以外は参照", () => {
    const g = buildGlobalGraph(
      index([
        entry({
          noteId: "late",
          outgoingLinks: [
            { targetNoteId: "early", layer: "prov", via: "noteLink" },
            { targetNoteId: "kid", layer: "prov", via: "noteLink" },
          ],
        }),
        entry({ noteId: "early" }),
        entry({ noteId: "kid", derivedFromNoteId: "late", outgoingLinks: [{ targetNoteId: "late", layer: "prov" }] }),
      ]),
    );
    const rel = (a: string, b: string) =>
      g.edges.find((e) => (e.source === a && e.target === b) || (e.source === b && e.target === a))?.relation;
    expect(rel("late", "early")).toBe("reference");
    expect(rel("late", "kid")).toBe("derived");
  });
});

describe("buildGlobalGraph — 点の無いページの代わりの点（standIns）", () => {
  const media = (items: { fileId: string; type: string; usedIn?: { noteId: string }[] }[]) =>
    ({
      version: 2,
      updatedAt: "",
      media: items.map((m) => ({ name: m.fileId, mimeType: "", url: "", thumbnailUrl: "", uploadedAt: "", usedIn: [], ...m })),
    }) as unknown as MediaIndex;

  it("載せない要約は、派生元のうち点のあるもの（ノート・外部ソース）に寄せる", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "note-1" }),
        entry({ noteId: "claim-1", source: "ai", wikiKind: "claim", derivedFromNotes: ["url:https://example.com/a"] }),
        entry({
          noteId: "sum-1",
          source: "ai",
          wikiKind: "summary",
          derivedFromNotes: ["note-1", "url:https://example.com/a", "url:https://example.com/no-node"],
        }),
        entry({ noteId: "sum-trashed", source: "ai", wikiKind: "summary", derivedFromNotes: ["note-1"], deletedAt: "x" }),
      ]),
    );
    expect(g.nodes.some((n) => n.id === "sum-1")).toBe(false);
    expect(g.standIns?.get("sum-1")).toEqual(["note-1", "url:https://example.com/a"]);
    // ゴミ箱の要約は示さない
    expect(g.standIns?.has("sum-trashed")).toBe(false);
  });

  it("素材は同じファイルの外部ソースの点、無ければ使っているノートに寄せる", () => {
    const g = buildGlobalGraph(
      index([
        entry({ noteId: "voice-note" }),
        entry({ noteId: "claim-1", source: "ai", wikiKind: "claim", derivedFromNotes: ["pdf:pdf-1"] }),
      ]),
      media([
        { fileId: "pdf-1", type: "pdf", usedIn: [{ noteId: "voice-note" }] },
        { fileId: "wav-1", type: "audio", usedIn: [{ noteId: "voice-note" }, { noteId: "gone" }] },
        { fileId: "lonely", type: "audio" },
      ]),
    );
    expect(g.standIns?.get("media:pdf-1")).toEqual(["pdf:pdf-1"]);
    expect(g.standIns?.get("media:wav-1")).toEqual(["voice-note"]);
    // 題名（素材の名前）からも引ける
    expect(g.standInByTitle?.get("wav-1")).toBe("media:wav-1");
    // 代わりの点も無い素材は入れない（呼び出し側が「グラフに無い」と数える）
    expect(g.standIns?.has("media:lonely")).toBe(false);
  });
});

describe("buildGlobalGraph — 使わない設定の種別（hiddenKinds）", () => {
  it("知見・洞察を点にせず、元のノートを代わりの点として返す", () => {
    const idx = index([
      entry({ noteId: "note-1" }),
      entry({ noteId: "claim-1", source: "ai", wikiKind: "claim", derivedFromNotes: ["note-1"] }),
      entry({ noteId: "atom-1", source: "ai", wikiKind: "atom", derivedFromNotes: ["note-1"] }),
      entry({ noteId: "topic-1", source: "ai", wikiKind: "topic", derivedFromNotes: ["note-1"] }),
    ]);
    const g = buildGlobalGraph(idx, null, null, new Set(["claim", "atom"]));
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["note-1", "topic-1"]);
    expect(g.standIns?.get("claim-1")).toEqual(["note-1"]);
    expect(buildGlobalGraph(idx).nodes).toHaveLength(4);
  });
});
