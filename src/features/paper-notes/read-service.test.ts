import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../lib/platform", () => ({ apiBase: () => "/api", isTauri: () => true }));
vi.mock("../settings/store", () => ({ getMeetingAiLLMModel: () => undefined, getMeetingAiModelName: () => "" }));
// 読むモデルの選び方は vision-model.test.ts で確かめる。ここでは選んだ結果を差し替える
const choice = vi.hoisted(() => ({ value: { name: "", fellBackFrom: null, tierModels: [] } as Record<string, unknown> }));
vi.mock("./vision-model", () => ({ choosePaperNotesModel: async () => choice.value }));

import { fitWithin, locatePaperPageLines, readPaperNotes, transcribePaperPage } from "./read-service";
import type { PaperPlaceLine } from "./outline";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";

const steps = [{ blockId: "b1", title: "混合" }, { blockId: "b2", title: "焼成" }];
const outline: PaperPlaceLine[] = [
  { kind: "stepStart", step: 1, text: "混合", blockId: "b1" },
  { kind: "block", step: 1, text: "粉", blockId: "c1" },
  { kind: "block", step: 1, text: "水", blockId: "c2" },
  { kind: "stepEnd", step: 1, blockId: "b1" },
  { kind: "stepStart", step: 2, text: "焼成", blockId: "b2" },
  { kind: "stepEnd", step: 2, blockId: "b2" },
];
const image = { data: "AAAA", mediaType: "image/jpeg" as const };
const okRes = (entries: unknown[], model = "m1") => new Response(JSON.stringify({ entries, model }), { status: 200 });

describe("fitWithin", () => {
  it("長辺が上限以下ならそのまま", () => {
    expect(fitWithin(1500, 2000, 2000)).toEqual({ width: 1500, height: 2000 });
  });
  it("長辺を上限に縮め、比を保つ", () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 6000, 2000)).toEqual({ width: 1000, height: 2000 });
  });
  it("細長くても 1px 未満にならない", () => {
    expect(fitWithin(10000, 1, 2000).height).toBe(1);
  });
});

describe("readPaperNotes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    choice.value = { name: "", fellBackFrom: null, tierModels: [] };
  });

  it("どの段のモデルも画像を読めないときは、段のモデル名を添えて案内する", async () => {
    choice.value = { name: "gpt-oss", fellBackFrom: null, tierModels: ["gpt-oss", "llama"] };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "MODEL_NO_VISION" }), { status: 400 }),
    );
    const err = await readPaperNotes({ steps, outline, image, language: "ja" }).catch((e) => e);
    expect(err).toBeInstanceOf(CleanupMessageError);
    expect(String(err.message)).toContain("gpt-oss");
    expect(String(err.message)).toContain("llama");
  });

  it("選んだモデルが画像を読めず回したときは、名前を送り、回した元と先を返す", async () => {
    choice.value = { name: "Gemma 4", fellBackFrom: "gpt-oss" };
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([], "preview/gemma-4-31B-it"));
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).model).toBe("Gemma 4");
    expect(r.model).toBe("preview/gemma-4-31B-it");
    expect(r.fellBack).toEqual({ from: "gpt-oss", to: "Gemma 4" });
  });

  it("Web 版は選んだモデルだけをヘッダーに載せる（vision も添える）", async () => {
    choice.value = {
      name: "Gemma 4",
      fellBackFrom: null,
      config: { id: "x", name: "Gemma 4", provider: "openai-compatible", modelId: "gemma-4", apiKey: "k1", apiBase: "http://h/v1", vision: true },
    };
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([]));
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    const header = JSON.parse((f.mock.calls[0][1]!.headers as Record<string, string>)["X-LLM-API-Key"]);
    expect(header).toMatchObject({ name: "Gemma 4", apiKey: "k1", apiBase: "http://h/v1", vision: true });
    expect(r.fellBack).toBeNull();
  });

  it("送る形と、読んだ結果の整形（訂正は「訂正: 元 → 新」が初期値）", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes(
        [
          { id: "e1", text: "26 度", step: 1, after: 3, kind: "add", replaces: null, unsure: [], box: [0.1, 0.2, 0.3, 0.05] },
          { id: "e2", text: "210 度", step: 7, kind: "correct", replaces: "200 度", unsure: ["210"], box: null },
          { id: "e3", text: "メモ", step: null, kind: "general", replaces: null, unsure: [], box: [1, 2] },
        ],
        "m2",
      ),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    const body = JSON.parse(f.mock.calls[0][1]!.body as string);
    expect(f.mock.calls[0][0]).toBe("/api/paper-notes/read");
    expect(body.steps).toEqual([{ n: 1, title: "混合" }, { n: 2, title: "焼成" }]);
    expect(body.outline).toHaveLength(6);
    expect(body.outline[0]).toEqual({ kind: "stepStart", step: 1, text: "混合" });
    expect(JSON.stringify(body.outline)).not.toContain("blockId");
    expect(body.image).toEqual(image);
    expect(body.model).toBeUndefined();
    expect(r.model).toBe("m2");
    expect(r.records[0]).toMatchObject({ id: "e1", read: "26 度", text: "26 度", step: 1, place: 3, kind: "add", box: [0.1, 0.2, 0.3, 0.05] });
    expect(r.records[1].text).toContain("200 度");
    expect(r.records[1].text).toContain("210 度");
    expect(r.records[1].read).toBe("210 度");
    expect(r.records[1].unsure).toEqual(["210"]);
    // 形の合わない box は捨てる
    expect(r.records[2].box).toBeNull();
  });

  it("413・502 と MODEL_NO_VISION は CleanupMessageError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 413 }));
    await expect(readPaperNotes({ steps, outline, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 502 }));
    await expect(readPaperNotes({ steps, outline, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ code: "MODEL_NO_VISION" }), { status: 400 }));
    await expect(readPaperNotes({ steps, outline, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
  });
});

describe("readPaperNotes の守り", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("after は並びの範囲内ならそのまま place に。after が null なら付け先のステップの最後の行", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([
        { id: "e1", text: "A", step: 1, after: 0 },
        { id: "e2", text: "B", step: 1, after: 2 },
        { id: "e3", text: "C", step: 1, after: null },
        { id: "e4", text: "D", step: 2, after: null },
        { id: "e5", text: "E", step: null, after: null },
        { id: "e6", text: "F", step: null, after: 7 },
        { id: "e7", text: "G", step: 1, after: 1.5 },
      ]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    // e3: ステップ 1 の最後の子（3 行目）。e4: 子が無いので見出し（5 行目）。e6: 範囲外で step も無いので未決
    expect(r.records.map((x) => x.place)).toEqual([0, 2, 3, 5, null, null, 3]);
  });

  it("並びが送れないとき（600 行超など）も、place はステップの最後の行から作る", async () => {
    const long: PaperPlaceLine[] = [
      ...outline,
      ...Array.from({ length: 600 }, (_, i): PaperPlaceLine => ({ kind: "block", step: null, text: "a", blockId: `x${i}` })),
    ];
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([{ id: "e1", text: "A", step: 1, after: null }]));
    const r = await readPaperNotes({ steps, outline: long, image, language: "ja" });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).outline).toBeUndefined();
    expect(r.records[0].place).toBe(3);
  });

  it("範囲外の付け先は付け先なしにする（黙って捨てない）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([
        { id: "e1", text: "A", step: 3, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e2", text: "B", step: 0, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e3", text: "C", step: 1.5, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e4", text: "D", step: 2, kind: "add", replaces: null, unsure: [], box: null },
      ]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    expect(r.records.map((x) => x.step)).toEqual([null, null, null, 2]);
    expect(r.records.map((x) => x.place)).toEqual([null, null, null, 5]);
  });

  it("読んだ文字に差し込みの記号があっても、訂正の文が化けない", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([{ id: "e1", text: "180", step: 1, kind: "correct", replaces: "{to}{from}", unsure: [], box: null }]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja" });
    expect(r.records[0].text).toContain("{to}{from}");
    expect(r.records[0].text).toContain("180");
    expect(r.records[0].text.match(/180/g)).toHaveLength(1);
  });
});

describe("readPaperNotes の表のセル", () => {
  beforeEach(() => vi.restoreAllMocks());
  // 7 行目が表（見出し + 水（計画に値あり・実測は空）+ 塩（どちらも空））
  const table = [
    ["材料", "計画", "実測"],
    ["水", "170", ""],
    ["塩", "", ""],
  ];
  const tableOutline: PaperPlaceLine[] = [
    { kind: "stepStart", step: 1, text: "混合", blockId: "b1" },
    { kind: "block", step: 1, text: "材料 | 計画 | 実測", blockId: "tb", table },
    { kind: "stepEnd", step: 1, blockId: "b1" },
    { kind: "stepStart", step: 2, text: "焼成", blockId: "b2" },
    { kind: "stepEnd", step: 2, blockId: "b2" },
  ];
  const read = async (entries: unknown[], out = tableOutline) => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes(entries));
    const r = await readPaperNotes({ steps, outline: out, image, language: "ja" });
    return { r, body: JSON.parse(f.mock.calls[0][1]!.body as string) };
  };

  it("table を送り、空のセルを指す add はそのセルに入れる（文は読んだまま）", async () => {
    const { r, body } = await read([{ id: "e1", text: "172", step: 1, after: 2, cell: [2, 3], kind: "add" }]);
    expect(body.outline[1].table).toEqual(table);
    expect(r.records[0]).toMatchObject({ place: 2, cell: [2, 3], text: "172", initialText: "172" });
  });

  it("訂正はセルに入れず、行と列の名前を添える", async () => {
    const { r } = await read([{ id: "e1", text: "175", step: 1, after: 2, cell: [2, 2], kind: "correct", replaces: "170" }]);
    const rec = r.records[0];
    expect(rec.cell).toBeNull();
    expect(rec.place).toBe(2);
    expect(rec.text).toContain("水");
    expect(rec.text).toContain("計画");
    expect(rec.text).toContain("175");
    expect(rec.initialText).toBe(rec.text);
  });

  it("空でないセルを指す add も、セルに入れず名前を添える", async () => {
    const { r } = await read([{ id: "e1", text: "180", step: 1, after: 2, cell: [2, 2], kind: "add" }]);
    expect(r.records[0].cell).toBeNull();
    expect(r.records[0].text).toContain("水");
    expect(r.records[0].text).toContain("計画");
    expect(r.records[0].text).toContain("180");
  });

  it("名前が空なら「n 行目」「n 列目」に。利用者の文字の {text} は化けない", async () => {
    const t2 = [["", "", "計画"], ["", "170", ""]];
    const o: PaperPlaceLine[] = [
      { kind: "stepStart", step: 1, text: "混合", blockId: "b1" },
      { kind: "block", step: 1, text: "", blockId: "tb", table: t2 },
      { kind: "stepEnd", step: 1, blockId: "b1" },
      { kind: "stepStart", step: 2, text: "焼成", blockId: "b2" },
      { kind: "stepEnd", step: 2, blockId: "b2" },
    ];
    const { r } = await read([{ id: "e1", text: "{row}{text}", step: 1, after: 2, cell: [2, 2], kind: "add" }], o);
    expect(r.records[0].text).toContain("2");
    expect(r.records[0].text.match(/\{row\}\{text\}/g)).toHaveLength(1);
  });

  it("見出しの行・範囲外・表でない行・after が無いときは cell を付けない", async () => {
    const { r } = await read([
      { id: "e1", text: "a", step: 1, after: 2, cell: [1, 3], kind: "add" },
      { id: "e2", text: "b", step: 1, after: 2, cell: [9, 1], kind: "add" },
      { id: "e3", text: "c", step: 1, after: 1, cell: [2, 3], kind: "add" },
      { id: "e4", text: "d", step: 1, after: null, cell: [2, 3], kind: "add" },
      { id: "e5", text: "e", step: 1, after: 2, cell: "x", kind: "add" },
    ]);
    expect(r.records.map((x) => x.cell)).toEqual([null, null, null, null, null]);
    // 範囲外・表でない行・after なしは文もそのまま
    expect(r.records.slice(1).map((x) => x.text)).toEqual(["b", "c", "d", "e"]);
  });
});

describe("readPaperNotes の flow", () => {
  beforeEach(() => vi.restoreAllMocks());
  const flow = [{ from: 1, to: 2 }];

  it("flow を送らないとき、body に flow は無く、edge は null", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([{ id: "e1", text: "x", step: 1, kind: "add", edge: [1, 2] }]));
    const r = await readPaperNotes({ steps, outline, image, language: "ja", canEdgeMemo: true });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).flow).toBeUndefined();
    expect(r.records[0]).toMatchObject({ edge: null, readEdge: null });
  });

  it("flow が null なら送らない。空配列は { edges: [] } として送る", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(okRes([]));
    await readPaperNotes({ steps, outline, image, language: "ja", flow: null, canEdgeMemo: true });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).flow).toBeUndefined();
    f.mockResolvedValue(okRes([]));
    await readPaperNotes({ steps, outline, image, language: "ja", flow: [], canStepMemo: true });
    expect(JSON.parse(f.mock.calls[1][1]!.body as string).flow).toEqual({ edges: [] });
  });

  it("diagram で edge が無く、canStepMemo のとき stepMemo・readStepMemo が付く。place は step の最後の行", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([{ id: "e1", text: "短く", step: 2, after: null, kind: "add", diagram: true }]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true, canStepMemo: true });
    expect(r.records[0]).toMatchObject({ stepMemo: 2, readStepMemo: 2, edge: null, step: 2, place: 5 });
  });

  it("stepMemo が付かない条件: canStepMemo なし・step が範囲外・diagram でない・edge がある", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([
        { id: "e1", text: "a", step: 2, kind: "add", diagram: true },
        { id: "e2", text: "b", step: 9, kind: "add", diagram: true },
        { id: "e3", text: "c", step: 2, kind: "add", diagram: false },
        { id: "e4", text: "d", step: 2, kind: "add", diagram: true, edge: [1, 2] },
      ]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true, canStepMemo: false });
    expect(r.records.map((x) => x.stepMemo)).toEqual([null, null, null, null]);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([
        { id: "e2", text: "b", step: 9, kind: "add", diagram: true },
        { id: "e3", text: "c", step: 2, kind: "add", diagram: false },
        { id: "e4", text: "d", step: 2, kind: "add", diagram: true, edge: [1, 2] },
      ]),
    );
    const r2 = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true, canStepMemo: true });
    expect(r2.records.map((x) => x.stepMemo)).toEqual([null, null, null]);
    expect(r2.records[2].edge).toEqual({ from: 1, to: 2 });
  });

  it("flow を送り、その中の組なら edge・readEdge に入れる。place は step の最後の行", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([{ id: "e1", text: "10 分置く", step: 2, after: 3, kind: "add", edge: [1, 2] }]),
    );
    const r = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).flow).toEqual({ edges: flow });
    expect(r.records[0]).toMatchObject({ edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 }, step: 2, place: 5 });
  });

  it("送っていない組は edge にしない（本文の落とし先のまま）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([{ id: "e1", text: "x", step: 1, kind: "add", edge: [2, 1] }]));
    const r = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true });
    expect(r.records[0]).toMatchObject({ edge: null, readEdge: null, step: 1, place: 3 });
  });

  it("canEdgeMemo が false なら edge を付けない", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([{ id: "e1", text: "x", step: 2, kind: "add", edge: [1, 2] }]));
    const r = await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: false });
    expect(r.records[0]).toMatchObject({ edge: null, readEdge: null, place: 5 });
  });
});

describe("readPaperNotes の工程の図（flowBoxes）", () => {
  beforeEach(() => vi.restoreAllMocks());
  const flowBoxes = [{ title: "混合" }, { title: "焼成" }];
  const flow = [{ from: 1, to: 2 }];

  it("boxes を { n, title } にして flow に足して送る。flowBoxes が無ければ今のまま", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => okRes([]));
    await readPaperNotes({ steps: [], outline: [], image, language: "ja", flow, canEdgeMemo: true, flowBoxes, canBoxMemo: true });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).flow).toEqual({
      edges: flow,
      boxes: [{ n: 1, title: "混合" }, { n: 2, title: "焼成" }],
    });
    await readPaperNotes({ steps, outline, image, language: "ja", flow, canEdgeMemo: true });
    expect(JSON.parse(f.mock.calls[1][1]!.body as string).flow).toEqual({ edges: flow });
  });

  it("operation が範囲内で canBoxMemo なら boxMemo = readBoxMemo。place は決めない", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      okRes([
        { id: "e1", text: "30 分", step: null, kind: "add", operation: 2, diagram: true, box: null },
        { id: "e2", text: "範囲外", step: null, kind: "add", operation: 3, diagram: true, box: null },
      ]),
    );
    const r = await readPaperNotes({ steps: [], outline: [], image, language: "ja", flow, canBoxMemo: true, flowBoxes });
    expect(r.records[0]).toMatchObject({ boxMemo: 2, readBoxMemo: 2, place: null, edge: null, stepMemo: null });
    expect(r.records[1]).toMatchObject({ boxMemo: null, readBoxMemo: null });
  });

  it("canBoxMemo が false なら boxMemo は付かない。矢印を採った行にも付かない", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      okRes([
        { id: "e1", text: "a", step: null, kind: "add", operation: 1, diagram: true, box: null },
        { id: "e2", text: "b", step: null, kind: "add", operation: 1, edge: [1, 2], diagram: true, box: null },
      ]),
    );
    const off = await readPaperNotes({ steps: [], outline: [], image, language: "ja", flow, flowBoxes, canBoxMemo: false });
    expect(off.records[0].boxMemo).toBeNull();
    const on = await readPaperNotes({ steps: [], outline: [], image, language: "ja", flow, flowBoxes, canBoxMemo: true, canEdgeMemo: true });
    expect(on.records[1]).toMatchObject({ edge: { from: 1, to: 2 }, boxMemo: null });
  });
});

describe("transcribePaperPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    choice.value = { name: "", fellBackFrom: null, tierModels: [] };
  });
  const okPage = (markdown: unknown, model = "m1") => new Response(JSON.stringify({ markdown, model }), { status: 200 });

  it("transcribe に language と画像だけを送り、書き起こしを返す（steps・outline は送らない）", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okPage("## 題\n- a"));
    const r = await transcribePaperPage({ image, language: "ja" });
    expect(f.mock.calls[0][0]).toBe("/api/paper-notes/transcribe");
    const body = JSON.parse(f.mock.calls[0][1]!.body as string);
    expect(body).toEqual({ language: "ja", image });
    expect(r).toEqual({ markdown: "## 題\n- a", model: "m1", fellBack: null });
  });

  it("選んだモデルが画像を読めず回したときは、名前を送り、回した元と先を返す", async () => {
    choice.value = { name: "Gemma 4", fellBackFrom: "gpt-oss" };
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okPage("x", "preview/gemma-4-31B-it"));
    const r = await transcribePaperPage({ image, language: "en" });
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).model).toBe("Gemma 4");
    expect(r.model).toBe("preview/gemma-4-31B-it");
    expect(r.fellBack).toEqual({ from: "gpt-oss", to: "Gemma 4" });
  });

  it("Web 版は選んだモデルだけをヘッダーに載せる", async () => {
    choice.value = {
      name: "Gemma 4",
      fellBackFrom: null,
      config: { id: "x", name: "Gemma 4", provider: "openai-compatible", modelId: "gemma-4", apiKey: "k1", apiBase: "http://h/v1", vision: true },
    };
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okPage("x"));
    await transcribePaperPage({ image, language: "ja" });
    const header = JSON.parse((f.mock.calls[0][1]!.headers as Record<string, string>)["X-LLM-API-Key"]);
    expect(header).toMatchObject({ name: "Gemma 4", apiKey: "k1", vision: true });
  });

  it("画像を読めないモデルは段のモデル名を添えて案内し、大きすぎる写真・読めない出力は利用者向けの文言にする", async () => {
    choice.value = { name: "gpt-oss", fellBackFrom: null, tierModels: ["gpt-oss", "llama"] };
    const f = vi.spyOn(globalThis, "fetch");
    f.mockResolvedValueOnce(new Response(JSON.stringify({ code: "MODEL_NO_VISION" }), { status: 400 }));
    const err = await transcribePaperPage({ image, language: "ja" }).catch((e) => e);
    expect(err).toBeInstanceOf(CleanupMessageError);
    expect(String(err.message)).toContain("llama");
    f.mockResolvedValueOnce(new Response("{}", { status: 413 }));
    expect(await transcribePaperPage({ image, language: "ja" }).catch((e) => e)).toBeInstanceOf(CleanupMessageError);
    f.mockResolvedValueOnce(new Response(JSON.stringify({ error: "x" }), { status: 502 }));
    expect(await transcribePaperPage({ image, language: "ja" }).catch((e) => e)).toBeInstanceOf(CleanupMessageError);
  });
});

describe("locatePaperPageLines", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    choice.value = { name: "Gemma 4", fellBackFrom: null, tierModels: [] };
  });
  const sized = { ...image, width: 1500, height: 2000 };
  const res = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("写真の寸法と書き起こしの行を送り、行と同じ並びの位置を返す（形の崩れた位置は null）", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(res({ lineBoxes: [[0.1, 0.2, 0.3, 0.04], null, "x"] }));
    expect(await locatePaperPageLines({ image: sized, markdown: "a\n\nb" })).toEqual([[0.1, 0.2, 0.3, 0.04], null, null]);
    expect(f.mock.calls[0][0]).toBe("/api/paper-notes/locate");
    expect(JSON.parse(f.mock.calls[0][1]!.body as string)).toEqual({ image: sized, lines: ["a", "", "b"], model: "Gemma 4" });
  });

  it("行数が合わない返事は使わず、多すぎる行は聞かない", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(res({ lineBoxes: [[0, 0, 1, 1]] }));
    expect(await locatePaperPageLines({ image: sized, markdown: "a\nb" })).toEqual([null, null]);
    expect((await locatePaperPageLines({ image: sized, markdown: "a\n".repeat(300) })).every((b) => b === null)).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
