import { describe, expect, it, vi } from "vitest";
import {
  buildCleanupDoc,
  buildCleanupWriteOut,
  collectNoteMemo,
  buildSummaryDoc,
  buildTranscriptWriteOut,
  cleanupToUtterances,
  segmentsToUtterances,
  summaryDocToPlanInput,
  writeOutAnchor,
  writeOutBlocks,
  writeOutSummary,
  type WriteOutLabels,
} from "./artifact-actions";
import type { CleanupDoc, SummaryDoc } from "../../features/meeting-recorder/artifacts";
import type { TranscriptSegment } from "../../features/meeting-recorder/transcript-format";

const segs: TranscriptSegment[] = [
  { track: "system", startMs: 39_000, text: "コード量すげえ増えたなっていうのと" },
  { track: "system", startMs: 44_000, text: "プロリク1個に対するファイルチェンジも" },
  { track: "mic", startMs: 50_000, text: "うん" },
  { track: "system", startMs: 54_000, text: "  " },
];

const labels: WriteOutLabels = {
  summaryHeading: "要約",
  aiNote: "AI がまとめました",
  decisions: "決定事項",
  todos: "TODO",
  issues: "論点",
  overview: "概要",
  topics: "話したこと",
  transcriptHeading: "文字起こし",
  owner: "担当",
  due: "期限",
  other: "相手",
  self: "自分",
  cleanupHeading: "清書",
  cleanupAiNote: "AI が整えた文です",
};

/** 並びを持つ偽のエディタ（insertBlocks / removeBlocks / updateBlock / getNextBlock） */
function docEditor(initial: any[]) {
  const doc = [...initial];
  let n = 0;
  const idx = (id: string) => doc.findIndex((b) => b.id === id);
  return {
    doc,
    getBlock: (id: string) => doc.find((b) => b.id === id),
    getNextBlock: (b: any) => doc[idx(b.id) + 1],
    getParentBlock: () => undefined,
    insertBlocks: vi.fn((bs: any[], ref: any, pos: "before" | "after") => {
      const made = bs.map((b) => ({ props: {}, ...b, id: `n${n++}` }));
      const at = idx(ref.id) + (pos === "after" ? 1 : 0);
      doc.splice(at, 0, ...made);
      return made;
    }),
    removeBlocks: vi.fn((ids: any[]) => {
      for (const x of ids) {
        const i = idx(typeof x === "string" ? x : x.id);
        if (i >= 0) doc.splice(i, 1);
      }
    }),
    updateBlock: vi.fn((b: any, u: any) => {
      const t = doc[idx(b.id)];
      t.props = { ...t.props, ...u.props };
    }),
  };
}
const linkStore = () => ({ addLink: vi.fn(), removeLinksForBlock: vi.fn() });
const text = (b: any) => (b.content ?? []).map((c: any) => c.text).join("");

describe("segmentsToUtterances / cleanupToUtterances", () => {
  it("空の発言を除いて s1, s2, … を振る", () => {
    const u = segmentsToUtterances(segs);
    expect(u.map((x) => x.id)).toEqual(["s1", "s2", "s3"]);
    expect(u[2]).toEqual({ id: "s3", track: "mic", startMs: 50_000, text: "うん" });
  });
});

describe("collectNoteMemo", () => {
  it("ノートの文を上から集め、このブロックと書き出したブロックは除く（子も読む）", () => {
    const tx = (s: string) => [{ type: "text", text: s, styles: {} }];
    const doc = [
      { id: "h", type: "heading", content: tx("議題: 焼成条件"), children: [] },
      { id: "m", type: "meetingTranscript", props: { writtenBlockIds: JSON.stringify(["w1"]) }, content: undefined, children: [] },
      { id: "w1", type: "paragraph", content: tx("[00:01] 相手: AI の清書"), children: [] },
      { id: "p", type: "bulletListItem", content: tx("850 °C で固定"), children: [{ id: "c", type: "paragraph", content: tx("保持時間は未定"), children: [] }] },
    ];
    const editor = { document: doc, getBlock: (id: string) => doc.find((b) => b.id === id) };
    expect(collectNoteMemo(editor, doc[1])).toBe("議題: 焼成条件\n850 °C で固定\n保持時間は未定");
    expect(collectNoteMemo(editor, doc[1], 5)).toBe("議題: 焼");
    expect(collectNoteMemo({}, doc[1])).toBe("");
  });
});

describe("buildCleanupDoc", () => {
  it("直した語を一緒に保存する（無ければ持たない）", () => {
    const u = segmentsToUtterances(segs);
    expect(buildCleanupDoc([{ text: "x", sources: ["s1"] }], u, "m", new Date(0), [{ heard: "聖書", meant: "清書" }])?.fixes).toEqual([
      { heard: "聖書", meant: "清書" },
    ]);
    expect(buildCleanupDoc([{ text: "x", sources: ["s1"] }], u, "m")?.fixes).toBeUndefined();
  });
  const u = segmentsToUtterances(segs);
  it("根拠の id を (track, startMs) に戻し、話者と開始時刻は根拠から取る", () => {
    const doc = buildCleanupDoc(
      [
        { text: "コード量がかなり増えたと感じています。プルリク 1 件あたりの変更ファイル数も増えました。", sources: ["s1", "s2"] },
        { text: "根拠なし", sources: ["zz"] },
        { text: "  ", sources: ["s3"] },
      ],
      u,
      "model-x",
      new Date("2026-10-20T00:00:00Z"),
    );
    expect(doc?.paragraphs).toEqual([
      {
        id: "c1",
        track: "system",
        startMs: 39_000,
        text: "コード量がかなり増えたと感じています。プルリク 1 件あたりの変更ファイル数も増えました。",
        sources: [
          { track: "system", startMs: 39_000 },
          { track: "system", startMs: 44_000 },
        ],
      },
    ]);
    expect(doc?.model).toBe("model-x");
    expect(doc?.createdAt).toBe("2026-10-20T00:00:00.000Z");
  });
  it("段落が残らなければ null", () => {
    expect(buildCleanupDoc([{ text: "x", sources: [] }], u, "m")).toBeNull();
  });
  it("時刻順に並べて c1, c2, … を振り直す", () => {
    const doc = buildCleanupDoc([{ text: "後", sources: ["s3"] }, { text: "先", sources: ["s1"] }], u, "m")!;
    expect(doc.paragraphs.map((p) => [p.id, p.text])).toEqual([["c1", "先"], ["c2", "後"]]);
    expect(cleanupToUtterances(doc).map((x) => x.id)).toEqual(["c1", "c2"]);
  });
});

describe("buildSummaryDoc", () => {
  const u = segmentsToUtterances(segs);
  const cleanup = buildCleanupDoc([{ text: "まとめた文", sources: ["s1", "s2"] }, { text: "相づち", sources: ["s3"] }], u, "m")!;
  it("清書から作ると、根拠は清書がまとめた元の発言まで戻す（重複は 1 つ）", () => {
    const doc = buildSummaryDoc(
      { decisions: [{ text: "決めた", sources: ["c1", "c1"] }], todos: [{ text: "やる", owner: "A", sources: ["c2"] }], issues: [], model: "m" },
      cleanupToUtterances(cleanup),
      cleanup,
    )!;
    expect(doc.basedOn).toBe("cleanup");
    expect(doc.decisions[0].sources).toEqual([
      { track: "system", startMs: 39_000 },
      { track: "system", startMs: 44_000 },
    ]);
    expect(doc.todos[0]).toEqual({ text: "やる", owner: "A", sources: [{ track: "mic", startMs: 50_000 }] });
  });
  it("文字起こしから作ると、根拠はその発言", () => {
    const doc = buildSummaryDoc({ decisions: [], todos: [], issues: [{ text: "論点", sources: ["s2"] }], model: "m" }, u, null)!;
    expect(doc.basedOn).toBe("transcript");
    expect(doc.issues[0].sources).toEqual([{ track: "system", startMs: 44_000 }]);
  });
  it("項目が無ければ null", () => {
    expect(buildSummaryDoc({ decisions: [], todos: [], issues: [], model: "m" }, u, null)).toBeNull();
  });
  it("概要と話題を入れる。話題の根拠は発言に戻し、points が 0 の話題は捨てる（根拠 0 の point は残す）", () => {
    const doc = buildSummaryDoc(
      {
        overview: " 全体の話 ",
        topics: [
          { title: "話題 A", points: [{ text: "要点 1", sources: ["s2"] }, { text: "根拠なし", sources: ["zz"] }] },
          { title: "空の話題", points: [] },
        ],
        decisions: [],
        todos: [],
        issues: [],
        model: "m",
      },
      u,
      null,
    )!;
    expect(doc.overview).toBe("全体の話");
    expect(doc.topics).toEqual([
      {
        title: "話題 A",
        points: [
          { text: "要点 1", sources: [{ track: "system", startMs: 44_000 }] },
          { text: "根拠なし", sources: [] },
        ],
      },
    ]);
  });
  it("話題だけで決定事項等が 0 でも保存できる。概要だけでは保存しない", () => {
    const topics = [{ title: "話題", points: [{ text: "要点", sources: ["s1"] }] }];
    expect(buildSummaryDoc({ topics, decisions: [], todos: [], issues: [], model: "m" }, u, null)).not.toBeNull();
    expect(buildSummaryDoc({ overview: "概要", decisions: [], todos: [], issues: [], model: "m" }, u, null)).toBeNull();
  });
});

const summaryDoc: SummaryDoc = {
  version: 1,
  createdAt: "",
  model: "m",
  basedOn: "cleanup",
  decisions: [],
  todos: [{ text: "観点を決める", owner: "A", sources: [{ track: "system", startMs: 246_000 }, { track: "system", startMs: 66_000 }] }],
  issues: [{ text: "レビューが詰まる", sources: [] }],
};

describe("書き出しの組み立て", () => {
  it("要約の項目の後ろに根拠の時刻を付ける（早い順）", () => {
    const r = summaryDocToPlanInput(summaryDoc, labels);
    // 担当・期限は時刻より前（ブロックの中の並びと同じ）。buildSummaryPlan が二重に足さないよう owner は付けない
    expect(r.todos[0].text).toBe("観点を決める — 担当: A [01:06] [04:06]");
    expect(r.todos[0].owner).toBeUndefined();
    expect(r.issues[0].text).toBe("レビューが詰まる");
  });
  it("原本は見出し + 発言ごとの段落、清書は見出し + 注記 + 段落", () => {
    const t = buildTranscriptWriteOut(segs.slice(0, 1), labels);
    expect(t.map(text)).toEqual(["文字起こし", "[00:39] 相手: コード量すげえ増えたなっていうのと"]);
    const cleanup: CleanupDoc = {
      version: 1,
      createdAt: "",
      model: "m",
      paragraphs: [{ id: "c1", track: "mic", startMs: 5_000, text: "了解です。", sources: [] }],
    };
    expect(buildCleanupWriteOut(cleanup, labels).map(text)).toEqual(["清書", "AI が整えた文です", "[00:05] 自分: 了解です。"]);
  });
});

describe("writeOutAnchor / writeOutBlocks", () => {
  it("前に書き出したものの後ろに順に足し、各ブロックからこのブロックへ derived_from を張る", () => {
    const e = docEditor([{ id: "m", type: "meetingTranscript", props: {} }, { id: "after", type: "paragraph", props: {} }]);
    const ls = linkStore();
    const first = writeOutBlocks(e, ls, e.doc[0], [{ type: "paragraph", content: [] }], "system");
    const second = writeOutBlocks(e, ls, e.doc[0], [{ type: "paragraph", content: [] }, { type: "paragraph", content: [] }], "ai");
    expect(e.doc.map((b) => b.id)).toEqual(["m", ...first, ...second, "after"]);
    expect(JSON.parse(e.getBlock("m")!.props.writtenBlockIds)).toEqual([...first, ...second]);
    expect(ls.addLink).toHaveBeenCalledWith(
      expect.objectContaining({ sourceBlockId: second[0], targetBlockId: "m", type: "derived_from", createdBy: "ai" }),
    );
  });
  it("字下げして子になった書き出し済みのブロックも、文書全体から見つける", () => {
    const blocks: Record<string, any> = { m: { id: "m" }, a: { id: "a" }, b: { id: "b" }, c: { id: "c" } };
    const e = {
      // m の後ろに a（子に b）、その後ろに c。書き出したのは a と b
      document: [{ id: "m", children: [] }, { id: "a", children: [{ id: "b", children: [] }] }, { id: "c", children: [] }],
      getBlock: (id: string) => blocks[id],
    };
    expect(writeOutAnchor(e, blocks.m, ["a", "b"]).id).toBe("b");
    // 書き出し済みがブロックより前にしか無ければ、ブロックの直後
    expect(writeOutAnchor({ ...e, document: [{ id: "a", children: [] }, { id: "m", children: [] }] }, blocks.m, ["a"]).id).toBe("m");
  });
  it("書き出したブロックが消えていればブロックの直後", () => {
    const e = docEditor([{ id: "m", type: "meetingTranscript", props: {} }]);
    expect(writeOutAnchor(e, e.doc[0], ["gone"]).id).toBe("m");
  });
});

describe("writeOutSummary", () => {
  it("初回は書き出し済みの後ろ、2 回目は前回の要約の場所で差し替える", () => {
    const e = docEditor([{ id: "m", type: "meetingTranscript", props: {} }, { id: "tail", type: "paragraph", props: {} }]);
    const ls = linkStore();
    const cleanupIds = writeOutBlocks(e, ls, e.doc[0], [{ type: "paragraph", content: [] }], "ai");
    const ids1 = writeOutSummary(e, ls, e.doc[0], summaryDoc, labels)!;
    expect(e.doc.map((b) => b.id)).toEqual(["m", ...cleanupIds, ...ids1, "tail"]);
    // 項目（箇条書き）だけからブロックへ derived_from（ai）
    const bulletIds = ids1.filter((id) => e.getBlock(id)?.type === "bulletListItem");
    expect(ls.addLink.mock.calls.filter((c) => c[0].createdBy === "ai" && bulletIds.includes(c[0].sourceBlockId))).toHaveLength(bulletIds.length);
    const ids2 = writeOutSummary(e, ls, e.doc[0], summaryDoc, labels)!;
    expect(e.doc.map((b) => b.id)).toEqual(["m", ...cleanupIds, ...ids2, "tail"]);
    expect(ids1.every((id) => !e.getBlock(id))).toBe(true);
    const props = e.getBlock("m")!.props;
    expect(JSON.parse(props.summaryBlockIds)).toEqual(ids2);
    expect(JSON.parse(props.writtenBlockIds)).toEqual([...cleanupIds, ...ids2]);
  });
  it("項目の無い要約は書き出さない", () => {
    const e = docEditor([{ id: "m", type: "meetingTranscript", props: {} }]);
    expect(writeOutSummary(e, null, e.doc[0], { ...summaryDoc, todos: [], issues: [] }, labels)).toBeNull();
  });
  it("概要だけ・話題だけの要約は書き出せる", () => {
    const e1 = docEditor([{ id: "m", type: "meetingTranscript", props: {} }]);
    expect(writeOutSummary(e1, null, e1.doc[0], { ...summaryDoc, todos: [], issues: [], overview: "概要です" }, labels)).not.toBeNull();
    const e2 = docEditor([{ id: "m", type: "meetingTranscript", props: {} }]);
    const topics = [{ title: "話題", points: [{ text: "要点", sources: [] }] }];
    expect(writeOutSummary(e2, null, e2.doc[0], { ...summaryDoc, todos: [], issues: [], topics }, labels)).not.toBeNull();
  });
});

describe("コピー用の文", () => {
  it("清書は 1 段落 1 行、要約は見出しと - 項目 [時刻]", async () => {
    const { cleanupToText, summaryToText } = await import("./artifact-actions");
    const labels = { other: "相手", self: "自分" };
    expect(
      cleanupToText(
        {
          version: 1,
          createdAt: "",
          model: "m",
          paragraphs: [
            { id: "c1", track: "system", startMs: 5000, text: "はじめます。", sources: [] },
            { id: "c2", track: "mic", startMs: 9000, text: "はい。", sources: [] },
          ],
        },
        labels,
      ),
    ).toBe("[00:05] 相手: はじめます。\n[00:09] 自分: はい。");
    const text = summaryToText(
      {
        version: 1,
        createdAt: "",
        model: "m",
        basedOn: "cleanup",
        decisions: [{ text: "850 °C で固定", sources: [{ track: "system", startMs: 65_000 }] }],
        todos: [{ text: "XRD を測る", owner: "相手", due: "金曜", sources: [] }],
        issues: [],
      },
      { summaryHeading: "要約", aiNote: "", decisions: "決定事項", todos: "TODO", issues: "論点", overview: "概要", topics: "話したこと", transcriptHeading: "", owner: "担当", due: "期限" },
    );
    expect(text).toBe("決定事項\n- 850 °C で固定 [01:05]\n\nTODO\n- XRD を測る — 担当: 相手 / 期限: 金曜");
  });
  it("概要 → 話題 → 決定事項の順。text は小見出しそのまま、markdown は ### と太字。題の時刻は 1 つだけ", async () => {
    const { summaryToText } = await import("./artifact-actions");
    const doc: SummaryDoc = {
      version: 1,
      createdAt: "",
      model: "m",
      basedOn: "cleanup",
      overview: "全体の話です。",
      topics: [
        {
          title: "焼成条件",
          points: [
            { text: "850 °C に固定", sources: [{ track: "system", startMs: 125_000 }, { track: "mic", startMs: 65_000 }] },
            { text: "保持時間は未定", sources: [] },
          ],
        },
      ],
      decisions: [{ text: "850 °C で固定", sources: [] }],
      todos: [],
      issues: [],
    };
    expect(summaryToText(doc, labels)).toBe(
      "概要\n全体の話です。\n\n話したこと\n焼成条件 [01:05]\n- 850 °C に固定 [01:05] [02:05]\n- 保持時間は未定\n\n決定事項\n- 850 °C で固定",
    );
    expect(summaryToText(doc, labels, "markdown")).toBe(
      "### 概要\n全体の話です。\n\n### 話したこと\n**焼成条件 [01:05]**\n- 850 °C に固定 [01:05] [02:05]\n- 保持時間は未定\n\n### 決定事項\n- 850 °C で固定",
    );
  });
  it("summaryDocToPlanInput: 話題の題の時刻は根拠が無ければ付けない", async () => {
    const input = summaryDocToPlanInput(
      { version: 1, createdAt: "", model: "m", basedOn: "cleanup", topics: [{ title: "題", points: [{ text: "要点", sources: [] }] }], decisions: [], todos: [], issues: [] },
      labels,
    );
    expect(input.topics).toEqual([{ title: "題", points: [{ text: "要点", sources: [] }] }]);
  });
});

describe("ファイルに保存する中身", () => {
  const labels = {
    summaryHeading: "要約",
    aiNote: "",
    decisions: "決定事項",
    todos: "TODO",
    issues: "論点",
    overview: "概要",
    topics: "話したこと",
    transcriptHeading: "文字起こし",
    owner: "担当",
    due: "期限",
    other: "相手",
    self: "自分",
    cleanupHeading: "清書",
    cleanupAiNote: "",
  };
  const parts = {
    title: "焼成の打ち合わせ",
    summary: {
      version: 1 as const,
      createdAt: "",
      model: "m",
      basedOn: "cleanup" as const,
      decisions: [{ text: "850 °C で固定", sources: [{ track: "system" as const, startMs: 65_000 }] }],
      todos: [],
      issues: [],
    },
    cleanup: {
      version: 1 as const,
      createdAt: "",
      model: "m",
      paragraphs: [{ id: "c1", track: "system" as const, startMs: 5000, text: "はじめます。", sources: [] }],
    },
    transcript: [{ track: "mic" as const, startMs: 9000, text: "はい" }],
  };
  it("Markdown は # 見出し、要約の小見出しは ###", async () => {
    const { buildArtifactsFile } = await import("./artifact-actions");
    expect(buildArtifactsFile("markdown", parts, labels)).toBe(
      "# 焼成の打ち合わせ\n\n## 要約\n\n### 決定事項\n- 850 °C で固定 [01:05]\n\n## 清書\n\n[00:05] 相手: はじめます。\n\n## 文字起こし\n\n[00:09] 自分: はい\n",
    );
  });
  it("テキストは見出しをそのまま。渡さないものは飛ばす", async () => {
    const { buildArtifactsFile } = await import("./artifact-actions");
    expect(buildArtifactsFile("text", { ...parts, cleanup: null, transcript: null }, labels)).toBe(
      "焼成の打ち合わせ\n\n要約\n\n決定事項\n- 850 °C で固定 [01:05]\n",
    );
  });
  it("ファイル名: 使えない文字を除き、録音の日付と拡張子を付ける", async () => {
    const { artifactsFileName } = await import("./artifact-actions");
    expect(artifactsFileName("A/B: 打ち合わせ?", "2026-10-26T10:00:00+09:00", "markdown")).toBe("A B 打ち合わせ 2026-10-26.md");
    expect(artifactsFileName("", "", "text")).toBe("voice-note.txt");
  });
});
