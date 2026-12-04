import { describe, it, expect } from "vitest";
import { collectAllSteps } from "../../blocks/step/view";
import { buildPaperOutline, cellColName, cellRowName, lastLineOfStep, toServerOutline, withCellPrefix, isFillableCell } from "./outline";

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

describe("表の中身（table）", () => {
  const tCell = (text: string) => ({ type: "tableCell", props: {}, content: text ? [{ type: "text", text, styles: {} }] : [] });
  const aCell = (text: string) => (text ? [{ type: "text", text, styles: {} }] : []);
  const tbl = (rows: any[][]) => ({
    id: "t",
    type: "table",
    content: { type: "tableContent", columnWidths: [100, 100], rows: rows.map((cells) => ({ cells })) },
    children: [],
  });

  it("tableCell 形式・旧 inline 配列形式の両方から、行 × 列の文字を取る。text は見出し行のまま", () => {
    for (const cell of [tCell, aCell]) {
      const o = buildPaperOutline([tbl([[cell("材料"), cell("計画")], [cell("水"), cell("")]])]);
      expect(o[0]).toMatchObject({ kind: "block", text: "材料 | 計画", table: [["材料", "計画"], ["水", ""]] });
    }
    // 形式の混在
    expect((buildPaperOutline([tbl([[tCell("a"), aCell("b")]])])[0] as any).table).toEqual([["a", "b"]]);
  });

  it("セルの文字は 40 字で切る・改行は空白にする", () => {
    const o = buildPaperOutline([tbl([[tCell("あ".repeat(60)), tCell("a\nb")]])]);
    expect((o[0] as any).table[0][0]).toHaveLength(40);
    expect((o[0] as any).table[0][1]).toBe("a b");
  });

  it("60 行・12 列を超える表、行が 0 の表、空の行がある表は table を付けない", () => {
    const row = (n: number) => Array.from({ length: n }, () => tCell("a"));
    expect((buildPaperOutline([tbl(Array.from({ length: 60 }, () => row(2)))])[0] as any).table).toHaveLength(60);
    expect((buildPaperOutline([tbl(Array.from({ length: 61 }, () => row(2)))])[0] as any).table).toBeUndefined();
    expect((buildPaperOutline([tbl([row(12)])])[0] as any).table).toHaveLength(1);
    expect((buildPaperOutline([tbl([row(13)])])[0] as any).table).toBeUndefined();
    expect((buildPaperOutline([tbl([])])[0] as any).table).toBeUndefined();
    expect((buildPaperOutline([tbl([row(2), []])])[0] as any).table).toBeUndefined();
  });

  it("表でないブロックには付かない", () => {
    expect((buildPaperOutline([para("p", "a")])[0] as any).table).toBeUndefined();
  });

  it("toServerOutline は table も送り、合計字数に表の文字も数える", () => {
    const o = buildPaperOutline([tbl([[tCell("材料"), tCell("計画")], [tCell("水"), tCell("")]])]);
    expect(toServerOutline(o, 0)![0]).toEqual({ kind: "block", step: null, text: "材料 | 計画", table: [["材料", "計画"], ["水", ""]] });
    expect(JSON.stringify(toServerOutline(o, 0))).not.toContain("blockId");
    // 40 字 × 2 列 × 60 行 = 4800 字の表 5 つ = 24000 字 > 20000（text は 40 字ずつ）
    const big = () => tbl(Array.from({ length: 60 }, () => [tCell("あ".repeat(40)), tCell("あ".repeat(40))]));
    expect(toServerOutline(buildPaperOutline([big(), big(), big(), big()]), 0)).not.toBeNull();
    // 超えたら、まず表の中身を外して送る（場所は決められる。セルは決めない）
    const stripped = toServerOutline(buildPaperOutline([big(), big(), big(), big(), big()]), 0);
    expect(stripped).not.toBeNull();
    expect(stripped!.every((l) => !("table" in l))).toBe(true);
  });

  it("結合セルのある表・列の数がそろわない表には table を付けない", () => {
    const merged = tbl([[tCell("材料"), tCell("計画")], [tCell("水"), tCell("")]]);
    merged.content.rows[0].cells[0].props = { colspan: 2 };
    expect(buildPaperOutline([merged])[0]).not.toHaveProperty("table");
    const ragged = tbl([[tCell("材料"), tCell("計画")], [tCell("水")]]);
    expect(buildPaperOutline([ragged])[0]).not.toHaveProperty("table");
  });

  it("保護された列は lockedCols に入り、その列のセルは入れられない", () => {
    const doc = [tbl([[tCell("材料"), tCell("計画"), tCell("実測")], [tCell("水"), tCell(""), tCell("")]])];
    const o = buildPaperOutline(doc, { lockedColumnNames: () => new Set(["実測"]) });
    expect(o[0]).toMatchObject({ lockedCols: [3] });
    expect(isFillableCell(o[0], 2, 2)).toBe(true);
    expect(isFillableCell(o[0], 2, 3)).toBe(false);
    expect(isFillableCell(o[0], 1, 2)).toBe(false);
    expect(isFillableCell(o[0], 2, 1)).toBe(false);
    expect(isFillableCell(o[0], 9, 9)).toBe(false);
  });
});

describe("行・列の名前", () => {
  const t = (k: string) => ({ "paperNotes.cellRowN": "{n} 行目", "paperNotes.cellColN": "{n} 列目", "paperNotes.cellPrefix": "{row}・{col}: {text}" })[k] ?? k;
  const table = [["材料", "計画"], ["水", ""], ["", ""]];
  it("左端のセル・見出しの行の文字。空なら n 行目・n 列目", () => {
    expect(cellRowName(table, 2, t)).toBe("水");
    expect(cellRowName(table, 3, t)).toBe("3 行目");
    expect(cellColName(table, 2, t)).toBe("計画");
    expect(cellColName([["", ""]], 1, t)).toBe("1 列目");
  });
  it("名前を頭に添える。文の中の {text} は化けない", () => {
    expect(withCellPrefix(table, 2, 2, "訂正: 170 → 175", t)).toBe("水・計画: 訂正: 170 → 175");
    expect(withCellPrefix(table, 2, 2, "{row}{text}", t)).toBe("水・計画: {row}{text}");
  });
});
