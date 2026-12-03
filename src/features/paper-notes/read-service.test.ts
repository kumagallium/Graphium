import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../lib/platform", () => ({ apiBase: () => "/api", isTauri: () => true }));
vi.mock("../settings/store", () => ({ getMeetingAiLLMModel: () => undefined, getMeetingAiModelName: () => "" }));

import { fitWithin, readPaperNotes } from "./read-service";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";

const steps = [{ blockId: "b1", title: "混合" }, { blockId: "b2", title: "焼成" }];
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
  beforeEach(() => vi.restoreAllMocks());

  it("送る形と、読んだ結果の整形（訂正は「訂正: 元 → 新」が初期値）", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes(
        [
          { id: "e1", text: "26 度", step: 1, kind: "add", replaces: null, unsure: [], box: [0.1, 0.2, 0.3, 0.05] },
          { id: "e2", text: "210 度", step: 7, kind: "correct", replaces: "200 度", unsure: ["210"], box: null },
          { id: "e3", text: "メモ", step: null, kind: "general", replaces: null, unsure: [], box: [1, 2] },
        ],
        "m2",
      ),
    );
    const r = await readPaperNotes({ steps, image, language: "ja" });
    const body = JSON.parse(f.mock.calls[0][1]!.body as string);
    expect(f.mock.calls[0][0]).toBe("/api/paper-notes/read");
    expect(body.steps).toEqual([{ n: 1, title: "混合" }, { n: 2, title: "焼成" }]);
    expect(body.image).toEqual(image);
    expect(body.model).toBeUndefined();
    expect(r.model).toBe("m2");
    expect(r.records[0]).toMatchObject({ id: "e1", read: "26 度", text: "26 度", step: 1, kind: "add", box: [0.1, 0.2, 0.3, 0.05] });
    expect(r.records[1].text).toContain("200 度");
    expect(r.records[1].text).toContain("210 度");
    expect(r.records[1].read).toBe("210 度");
    expect(r.records[1].unsure).toEqual(["210"]);
    // 形の合わない box は捨てる
    expect(r.records[2].box).toBeNull();
  });

  it("413・502 と MODEL_NO_VISION は CleanupMessageError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 413 }));
    await expect(readPaperNotes({ steps, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 502 }));
    await expect(readPaperNotes({ steps, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ code: "MODEL_NO_VISION" }), { status: 400 }));
    await expect(readPaperNotes({ steps, image, language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
  });
});

describe("readPaperNotes の守り", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("範囲外の付け先は付け先なしにする（黙って捨てない）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([
        { id: "e1", text: "A", step: 3, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e2", text: "B", step: 0, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e3", text: "C", step: 1.5, kind: "add", replaces: null, unsure: [], box: null },
        { id: "e4", text: "D", step: 2, kind: "add", replaces: null, unsure: [], box: null },
      ]),
    );
    const r = await readPaperNotes({ steps, image, language: "ja" });
    expect(r.records.map((x) => x.step)).toEqual([null, null, null, 2]);
  });

  it("読んだ文字に差し込みの記号があっても、訂正の文が化けない", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      okRes([{ id: "e1", text: "180", step: 1, kind: "correct", replaces: "{to}{from}", unsure: [], box: null }]),
    );
    const r = await readPaperNotes({ steps, image, language: "ja" });
    expect(r.records[0].text).toContain("{to}{from}");
    expect(r.records[0].text).toContain("180");
    expect(r.records[0].text.match(/180/g)).toHaveLength(1);
  });
});
