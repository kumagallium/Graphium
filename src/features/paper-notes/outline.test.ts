import { describe, it, expect } from "vitest";
import { collectAllSteps } from "../../blocks/step/view";
import { buildPaperOutline, lastLineOfStep, toServerOutline } from "./outline";

const para = (id: string, text: string, children: any[] = []) => ({
  id,
  type: "paragraph",
  content: text ? [{ type: "text", text, styles: {} }] : [],
  children,
});
const step = (id: string, title: string, children: any[] = []) => ({
  id,
  type: "step",
  content: [{ type: "text", text: title, styles: {} }],
  children,
});

const doc = [
  para("h", "はじめに"),
  step("s1", "計量", [para("a", "粉 250 g"), { id: "t", type: "table", content: { type: "tableContent", rows: [] }, children: [] }]),
  para("m", "途中のメモ"),
  step("s2", "混ぜる", [para("b", "10 分", [para("deep", "孫は出さない")])]),
];

describe("buildPaperOutline", () => {
  it("トップレベルを順に、step は 見出し・子・終わり の並びにする。孫は出さない", () => {
    const o = buildPaperOutline(doc);
    expect(o.map((l) => `${l.kind}:${"step" in l ? l.step : ""}:${"text" in l ? l.text : ""}`)).toEqual([
      "block:null:はじめに",
      "stepStart:1:計量",
      "block:1:粉 250 g",
      "block:1:",
      "stepEnd:1:",
      "block:null:途中のメモ",
      "stepStart:2:混ぜる",
      "block:2:10 分",
      "stepEnd:2:",
    ]);
    expect(o[1]).toMatchObject({ blockId: "s1" });
    expect(o[2]).toMatchObject({ blockId: "a" });
    expect(o[4]).toMatchObject({ blockId: "s1" });
  });

  it("文字の無いブロックは text が空で、種類を持つ", () => {
    const o = buildPaperOutline(doc);
    expect(o[3]).toMatchObject({ kind: "block", text: "", blockType: "table" });
    expect(o[2]).not.toHaveProperty("blockType");
  });

  it("文字はリンクの中・メンションの表示名も拾い、120 字で切る", () => {
    const o = buildPaperOutline([
      {
        id: "p",
        type: "paragraph",
        content: [
          { type: "text", text: "見て ", styles: {} },
          { type: "link", href: "https://example.com", content: [{ type: "text", text: "リンク", styles: {} }] },
          { type: "mention", props: { title: "別ノート" } },
        ],
        children: [],
      },
      para("long", "あ".repeat(300)),
    ]);
    expect(o[0]).toMatchObject({ text: "見て リンク別ノート" });
    expect(o[1].kind === "block" && o[1].text).toHaveLength(120);
  });

  it("step の番号・順・題が collectAllSteps と一致する（入れ子や id なしを含む）", () => {
    const tricky = [
      step("s1", "一つ目", [step("nested", "入れ子", [para("x", "中")]), para("c", "子")]),
      { id: "tog", type: "toggleListItem", content: [], children: [step("inToggle", "トグルの中")] },
      { type: "step", content: [{ type: "text", text: "id なし", styles: {} }], children: [] },
      step("s4", "", [para("d", "題なし")]),
    ];
    const expected = collectAllSteps(tricky);
    const o = buildPaperOutline(tricky);
    const starts = o.filter((l) => l.kind === "stepStart");
    // 入れ子の step も、step 以外の中にある step も並びに出て、番号と順は collectAllSteps と同じ
    expect(starts.map((l) => l.blockId)).toEqual(expected.map((s) => s.blockId));
    expect(starts.map((l) => l.kind === "stepStart" && l.text)).toEqual(expected.map((s) => s.title));
    expect(starts.map((l) => l.step)).toEqual([1, 2, 3, 4]);
    expect(toServerOutline(o, expected.length)).not.toBeNull();
    // 入れ子の step は外側の step の中に並び、外側の最後の行は終わりの 1 つ前
    expect(o.map((l) => `${l.kind}:${l.step}`).slice(0, 6)).toEqual([
      "stepStart:1",
      "stepStart:2",
      "block:2",
      "stepEnd:2",
      "block:1",
      "stepEnd:1",
    ]);
    expect(lastLineOfStep(o, 1)).toBe(5);
    expect(lastLineOfStep(o, 2)).toBe(3);
    // id なしの step は step として扱わない
    expect(o.some((l) => l.kind === "block" && l.step === null && l.blockId === "")).toBe(true);
  });

  it("ふつうのノートでは番号が 1 から順で、collectAllSteps と同じ", () => {
    const o = buildPaperOutline(doc);
    expect(o.filter((l) => l.kind === "stepStart").map((l) => l.blockId)).toEqual(collectAllSteps(doc).map((s) => s.blockId));
    expect(toServerOutline(o, 2)).not.toBeNull();
  });
});

describe("点検で見つかった形", () => {
  it("同じ id の step が 2 つあっても、番号は 1 から順で重ならない", () => {
    const dup = [step("s", "一つ目", [para("a", "あ")]), step("s", "二つ目", [para("b", "い")])];
    const o = buildPaperOutline(dup);
    expect(o.filter((l) => l.kind === "stepStart").map((l) => l.step)).toEqual([1, 2]);
    expect(o.filter((l) => l.kind === "stepEnd").map((l) => l.step)).toEqual([1, 2]);
    expect(toServerOutline(o, collectAllSteps(dup).length)).not.toBeNull();
  });

  it("最後の子がトグルで、その中に step があるとき、最後の行はトグルの行（トグルの中には入れない）", () => {
    const d = [
      step("A", "外", [
        para("a", "行"),
        { id: "tog", type: "toggleListItem", content: [{ type: "text", text: "トグル", styles: {} }], children: [step("B", "中", [para("b", "中の行")])] },
      ]),
    ];
    const o = buildPaperOutline(d);
    expect(o.map((l) => `${l.kind}:${l.step}`)).toEqual([
      "stepStart:1",
      "block:1",
      "block:1",
      "stepStart:2",
      "block:2",
      "stepEnd:2",
      "stepEnd:1",
    ]);
    // 3 = トグルの行。6（中の step の終わり）にはしない
    expect(lastLineOfStep(o, 1)).toBe(3);
    expect(lastLineOfStep(o, 2)).toBe(5);
  });

  it("文字の合計が上限を超える並びは送らない", () => {
    const long = Array.from({ length: 200 }, (_, i) => para(`p${i}`, "あ".repeat(120)));
    const o = buildPaperOutline([step("s1", "長い", long)]);
    expect(o.length).toBeLessThan(600);
    expect(toServerOutline(o, 1)).toBeNull();
  });
});

describe("表の行", () => {
  it("見出し行のセルの文字を並びに入れる。空の表は文字なし", () => {
    const cell = (text: string) => ({ type: "tableCell", content: [{ type: "text", text, styles: {} }] });
    const table = (id: string, rows: any[]) => ({ id, type: "table", content: { type: "tableContent", rows }, children: [] });
    const o = buildPaperOutline([
      table("t1", [{ cells: [cell("材料"), cell("計画"), cell("実測")] }, { cells: [cell("強力粉"), cell("250 g"), cell("")] }]),
      table("t2", []),
    ]);
    expect(o[0]).toMatchObject({ kind: "block", text: "材料 | 計画 | 実測" });
    expect(o[1]).toMatchObject({ kind: "block", text: "", blockType: "table" });
  });
});

describe("toServerOutline", () => {
  it("blockId を外す", () => {
    const s = toServerOutline(buildPaperOutline(doc), 2)!;
    expect(s).toHaveLength(9);
    expect(JSON.stringify(s)).not.toContain("blockId");
    expect(s[1]).toEqual({ kind: "stepStart", step: 1, text: "計量" });
    expect(s[4]).toEqual({ kind: "stepEnd", step: 1 });
  });

  it("600 行を超える・空のときは null", () => {
    const many = Array.from({ length: 601 }, (_, i) => para(`p${i}`, "a"));
    expect(toServerOutline(buildPaperOutline(many), 0)).toBeNull();
    expect(toServerOutline(buildPaperOutline(many.slice(0, 600)), 0)).toHaveLength(600);
    expect(toServerOutline([], 0)).toBeNull();
  });
});

describe("lastLineOfStep", () => {
  it("子があれば最後の子、無ければ見出しの行番号（1 から）", () => {
    const o = buildPaperOutline([step("s1", "a", [para("x", "1"), para("y", "2")]), step("s2", "b")]);
    // 1 見出し 2 x 3 y 4 終わり 5 見出し 6 終わり
    expect(lastLineOfStep(o, 1)).toBe(3);
    expect(lastLineOfStep(o, 2)).toBe(5);
    expect(lastLineOfStep(o, 3)).toBeNull();
  });
});
