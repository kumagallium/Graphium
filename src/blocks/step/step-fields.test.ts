import { describe, it, expect } from "vitest";
import { computeStepFields, joinAttrText, needsStageNumbers, stepNumber } from "./step-fields";

const text = (t: string, styles: Record<string, string> = {}) => ({ type: "text", text: t, styles });
const cell = (t: string, styles: Record<string, string> = {}) => ({ type: "tableCell", content: [text(t, styles)] });
const table = (id: string, rows: any[][]) => ({
  id,
  type: "table",
  content: {
    type: "tableContent",
    rows: rows.map((r) => ({ cells: r.map((c) => (typeof c === "string" ? cell(c) : c)) })),
  },
});
const para = (id: string, content: any[], children: any[] = []) => ({ id, type: "paragraph", content, children });
const step = (id: string, children: any[]) => ({ id, type: "step", content: [text(id)], children });

const run = (children: any[], labels: [string, string][] = [], extra: any = {}) =>
  computeStepFields({ doc: [step("s", children)], labels: new Map(labels), stepId: "s", ...extra });

describe("computeStepFields: 表", () => {
  it("使ったもの・条件・できたものを表から出し、その表を隠す", () => {
    const f = run(
      [
        table("m", [["名前", "量 (g)"], ["BaCO3", "12.0"]]),
        table("t", [["名前"], ["乳鉢"]]),
        table("a", [["温度", "時間"], ["900 ℃", "12 時間"]]),
        table("o", [["名前"], ["焼成体"]]),
      ],
      [["m", "material"], ["t", "tool"], ["a", "attribute"], ["o", "output"]],
    );
    expect(f.used.map((r) => [r.kind, r.name, r.extras.map((e) => `${e.name}=${e.value}`)])).toEqual([
      ["material", "BaCO3", ["量 (g)=12.0"]],
      ["tool", "乳鉢", []],
    ]);
    expect(f.conditions.map((r) => [r.name, r.value])).toEqual([["温度", "900 ℃"], ["時間", "12 時間"]]);
    expect(f.made.map((r) => r.name)).toEqual(["焼成体"]);
    expect(f.hiddenTableIds.sort()).toEqual(["a", "m", "o", "t"]);
  });

  it("欄にすると情報が落ちる表は、表のまま残す", () => {
    const cases: [string, any, any?][] = [
      ["material", table("x", [["名前", "1", "2", "3", "4", "5", "6"], ["A", "", "", "", "", "", ""]])],
      ["attribute", table("x", [["温度", "時間", "雰囲気", "昇温"], ["1", "", "", ""], ["2", "", "", ""]])],
      ["material", table("x", [["名前"], [cell("A", { bold: true as any })]])],
      ["material", table("x", [["名前"], [cell("@A", { textColor: "blue" })]])],
      ["material", table("x", [["名前"], [{ type: "tableCell", content: [{ type: "link", href: "u", content: [text("A")] }] }]])],
      ["material", table("x", [["名前"], [{ ...cell("A"), props: { colspan: 2 } }]])],
      ["material", table("x", [["名前"], ["A"]]), { metas: new Map([["x", { caption: "表題" }]]) }],
      ["material", table("x", [["名前"], ["A"]]), { calcTableIds: new Set(["x"]) }],
    ];
    for (const [label, block, extra] of cases) {
      const f = run([block], [["x", label]], extra);
      expect(f.hiddenTableIds, `${label} ${JSON.stringify(block)}`).toEqual([]);
      expect([...f.used, ...f.conditions]).toEqual([]);
    }
  });

  it("他のノートから受け取った行は、名前がリンクの色でも欄に出す", () => {
    const received = (name: string, id: string, color: string) => cell(name, { textColor: color, tableRowIdentity: id });
    const block = table("m", [
      ["名前", "質量"],
      [received("焼成粉末", "row_a", "blue"), "4.8 g"],
      [received("混合粉", "row_b", "red"), "2 g"],
      [cell("エタノール", { tableRowIdentity: "row_c" }), "10 mL"],
    ]);
    const f = run([block], [["m", "material"]], { receivedRows: new Set(["row_a", "row_b"]) });
    expect(f.hiddenTableIds).toEqual(["m"]);
    expect(f.below.used).toEqual([]);
    expect(f.used.map((r) => [r.name, r.received ?? null, r.extras.map((e) => `${e.name}=${e.value}`)])).toEqual([
      ["焼成粉末", { rowIdentity: "row_a", broken: false }, ["質量=4.8 g"]],
      // 赤はリンク切れ（元が見つからない）
      ["混合粉", { rowIdentity: "row_b", broken: true }, ["質量=2 g"]],
      ["エタノール", null, ["質量=10 mL"]],
    ]);
    // 足す・直すの判定も、欄に出ている表として扱う
    expect(f.canAdd.material).toBe(true);
  });

  it("受け取りの一覧に無いリンクの色・名前以外のリンクの色は、表のまま残す", () => {
    const linked = (name: string, id: string) => cell(name, { textColor: "blue", tableRowIdentity: id });
    const cases: [string, any, Set<string> | undefined][] = [
      // 一覧を渡さない（今までどおり）
      ["一覧なし", table("m", [["名前"], [linked("焼成粉末", "row_a")]]), undefined],
      // 別の行の ID
      ["別の行", table("m", [["名前"], [linked("焼成粉末", "row_a")]]), new Set(["row_z"])],
      // 受け取った行でも、名前以外のセルがリンクの色
      ["2 列目が青", table("m", [["名前", "出どころ"], [linked("焼成粉末", "row_a"), cell("@別のノート", { textColor: "blue" })]]), new Set(["row_a"])],
      // 受け取った行でも、太字などの飾りがある
      ["太字", table("m", [["名前"], [cell("焼成粉末", { textColor: "blue", tableRowIdentity: "row_a", bold: true as any })]]), new Set(["row_a"])],
      // 見出しの行は受け取りにしない
      ["見出し", table("m", [[linked("名前", "row_a")], ["A"]]), new Set(["row_a"])],
    ];
    for (const [name, block, receivedRows] of cases) {
      const f = run([block], [["m", "material"]], { receivedRows });
      expect(f.hiddenTableIds, name).toEqual([]);
      expect(f.used, name).toEqual([]);
      expect(f.below.used, name).toEqual(["m"]);
    }
    // 条件の表では認めない
    const cond = run([table("a", [["温度"], [linked("900 ℃", "row_a")]])], [["a", "attribute"]], {
      receivedRows: new Set(["row_a"]),
    });
    expect(cond.hiddenTableIds).toEqual([]);
    expect(cond.conditions).toEqual([]);
  });

  it("字下げでメモを付けた表は、メモごと隠れないように表のまま残す", () => {
    const withMemo = { ...table("m", [["名前"], ["A"]]), children: [para("memo", [text("湿気に注意")])] };
    const f = run([withMemo], [["m", "material"]]);
    expect(f.hiddenTableIds).toEqual([]);
    expect(f.used).toEqual([]);
    expect(f.below.used).toEqual(["m"]);
  });

  it("行の色や行 ID は素の文字とみなす", () => {
    const f = run(
      [table("m", [["名前"], [cell("A", { backgroundColor: "yellow", tableRowIdentity: "r1" })]])],
      [["m", "material"]],
    );
    expect(f.hiddenTableIds).toEqual(["m"]);
  });

  it("同じ種類の表が 2 つあるときは最初の 1 つだけ", () => {
    const f = run(
      [table("m1", [["名前"], ["A"]]), table("m2", [["名前"], ["B"]])],
      [["m1", "material"], ["m2", "material"]],
    );
    expect(f.used.map((r) => r.name)).toEqual(["A"]);
    expect(f.hiddenTableIds).toEqual(["m1"]);
  });

  it("入れ子のステップの中身は含めない", () => {
    const f = run(
      [
        step("inner", [
          table("m", [["名前"], ["A"]]),
          para("p", [text("B", { inlineMaterial: "e1" })]),
        ]),
      ],
      [["m", "material"]],
    );
    expect(f.used).toEqual([]);
    expect(f.hiddenTableIds).toEqual([]);
  });

  it("中身の無い表は隠さない", () => {
    const f = run([table("m", [["名前"], [""]])], [["m", "material"]]);
    expect(f.hiddenTableIds).toEqual([]);
  });
});

describe("computeStepFields: 本文の印", () => {
  it("表の行と種類・名前が同じ印は 1 行にまとめる", () => {
    const f = run(
      [table("m", [["名前"], ["A"]]), para("p", [text("A", { inlineMaterial: "e1" }), text(" と "), text("B", { inlineMaterial: "e2" })])],
      [["m", "material"]],
    );
    expect(f.used.map((r) => [r.name, !!r.table, r.markIds])).toEqual([
      ["A", true, ["e1"]],
      ["B", false, ["e2"]],
    ]);
  });

  it("値の印は 明示の親 → 同じブロックの最寄り → 条件 の順で行き先が決まる", () => {
    const f = run([
      para("p1", [
        text("A", { inlineMaterial: "a" }),
        text(" 12 g", { inlineAttribute: "v1" }),
        text("、長い長い文章のあとで "),
        text("B", { inlineMaterial: "b" }),
        text(" を 3 g", { inlineAttribute: "v2@a" }),
        text(" "),
        text("温度: 900 ℃", { inlineAttribute: "v3@activity" }),
      ]),
      para("p2", [text("30 分", { inlineAttribute: "v4" })]),
    ]);
    expect(f.used.map((r) => [r.name, r.attrs.map((x) => x.entityId)])).toEqual([
      ["A", ["v1", "v2"]],
      ["B", []],
    ]);
    expect(f.conditions.map((c) => [c.name, c.value])).toEqual([
      ["温度", "900 ℃"],
      ["", "30 分"],
    ]);
  });

  it("同じブロックに物が無ければ、親ブロックの物に付く", () => {
    const f = run([
      para("p", [text("粉", { inlineMaterial: "a" })], [para("c", [text("300 g", { inlineAttribute: "v" })])]),
    ]);
    expect(f.used[0].attrs.map((x) => x.text)).toEqual(["300 g"]);
    expect(f.conditions).toEqual([]);
  });

  it("表の条件と同じ項目・同じ値の印は重ねない", () => {
    const f = run(
      [table("a", [["温度"], ["900 ℃"]]), para("p", [text("温度：900 ℃", { inlineAttribute: "v" })])],
      [["a", "attribute"]],
    );
    expect(f.conditions).toHaveLength(1);
  });
});

describe("computeStepFields: 物の項目", () => {
  it("2 列目以降はすべて項目。空は出さず、中身は落とさない", () => {
    const f = run(
      [table("m", [["名前", "量", "純度", "ロット", "粒径", "型番"], ["A", "1", "99 %", "", "5 um", "K1"], ["", "", "", "L2", "", ""]])],
      [["m", "material"]],
    );
    expect(f.hiddenTableIds).toEqual(["m"]);
    expect(f.used.map((r) => [r.name, r.extras.map((e) => `${e.name}=${e.value}`)])).toEqual([
      ["A", ["量=1", "純度=99 %", "粒径=5 um", "型番=K1"]],
      ["", ["ロット=L2"]],
    ]);
    expect(f.used[0].paramCount).toBe(5);
  });
});

describe("computeStepFields: 段落全体・画像のラベルと、欄に出せない表", () => {
  it("段落・画像のラベルは出すだけの行になる。値は親の物か条件へ", () => {
    const image = { id: "i", type: "image", props: { url: "media-server://x", name: "sem.png" }, children: [] };
    const f = run(
      [para("p", [text("るつぼ")], [para("q", [text("容量: 30 mL")])]), image, para("r", [text("温度: 900")])],
      [["p", "tool"], ["q", "attribute"], ["r", "attribute"]],
      { mediaLabels: new Map([["i", { label: "output", entityId: "e" }]]) },
    );
    expect(f.used.map((r) => [r.name, r.readonly, r.attrs.map((a) => a.text)])).toEqual([["るつぼ", true, ["容量: 30 mL"]]]);
    expect(f.made.map((r) => [r.name, r.readonly])).toEqual([["sem.png", true]]);
    expect(f.conditions.map((c) => [c.name, c.value, c.readonly])).toEqual([["温度", "900", true]]);
  });

  it("段階のある条件は小さな表として出し、その表を隠す", () => {
    const f = run([table("a", [["温度", "時間"], ["600", "2"], ["900", "12"]])], [["a", "attribute"]]);
    expect(f.stages).toMatchObject({ tableId: "a", headers: ["温度", "時間"], rows: [["600", "2"], ["900", "12"]] });
    expect(f.hiddenTableIds).toEqual(["a"]);
    expect(f.conditions).toEqual([]);
  });

  it("欄に出せない表は、欄ごとに「下にある」と分かる", () => {
    const f = run([table("a", [["温度"], ...Array.from({ length: 9 }, (_, i) => [String(i)])])], [["a", "attribute"]]);
    expect(f.below).toEqual({ used: [], conditions: ["a"], made: [] });
  });
});

it("印の区切りを保って組み直す", () => {
  expect(joinAttrText("温度： 900 ℃", "温度", "950 ℃")).toBe("温度： 950 ℃");
  expect(joinAttrText("30 分", "", "40 分")).toBe("40 分");
});

it("番号はトップレベルのステップの文書順", () => {
  const doc = [step("a", [step("inner", [])]), para("p", []), step("b", [])];
  expect(stepNumber(doc, "a")).toBe(1);
  expect(stepNumber(doc, "b")).toBe(2);
  expect(stepNumber(doc, "inner")).toBeNull();
});

describe("needsStageNumbers", () => {
  const stages = (headers: string[], rows: string[][]) => ({ tableId: "t", headers, rows, markIds: [] });

  it("順の分からない表には番号を添える", () => {
    expect(needsStageNumbers(stages(["温度", "時間"], [["600", "2"], ["900", "12"]]))).toBe(true);
    expect(needsStageNumbers(stages(["温度"], [["1"], ["3"]]))).toBe(true);
  });

  it("自分で番号の列を作った表には添えない", () => {
    for (const head of ["段階", "No.", "Ｎｏ", "#", "Stage"]) {
      expect(needsStageNumbers(stages([head, "温度"], [["a", "600"], ["b", "900"]]))).toBe(false);
    }
    expect(needsStageNumbers(stages(["順", "温度"], [["1", "600"], ["２", "900"]]))).toBe(false);
  });
});

describe("computeStepFields: 画像の url・name が読めない値でも止めない", () => {
  // 本文は共有ノート・テンプレートなど他人の JSON からも来る。ここで投げると、そのステップの欄がまるごと出ない
  const made = (props: unknown) =>
    run([{ id: "img12345678", type: "image", props, children: [] }], [], {
      mediaLabels: new Map([["img12345678", { label: "output", entityId: "e" }]]),
    }).made.map((r) => r.name);

  it("復号できない % を含む url（名前なし）は、そのままの文字を名前にする", () => {
    expect(made({ url: "https://example.com/img/50%off.png" })).toEqual(["50%off.png"]);
    expect(made({ url: "https://example.com/a%E0%A4%A" })).toEqual(["a%E0%A4%A"]);
  });

  it("ふつうの url は今までどおり復号した名前になる", () => {
    expect(made({ url: "https://example.com/img/%E5%86%99%E7%9C%9F.png?x=1" })).toEqual(["写真.png"]);
    expect(made({ url: "media-server://x", name: "sem.png" })).toEqual(["sem.png"]);
  });

  it.each([{ url: 5 }, { url: { a: 1 } }, { url: "https://example.com/a.png", name: 5 }, { url: "https://example.com/a.png", name: { toString: 1 } }, { name: true }])(
    "文字列でない url・name（%j）でも投げない",
    (props) => {
      expect(() => made(props)).not.toThrow();
    },
  );
});

describe("関所を通らない壊れた本文", () => {
  it("computeStepFields は投げない", async () => {
    const { computeStepFields } = await import("./step-fields");
    const style = { inlineMaterial: "e1" };
    for (const content of [
      [null, { type: "text", text: -1, styles: style }],
      [{ type: "text", text: { toString: 1 }, styles: style }],
      [{ type: "link", content: "(" }],
      [{ type: "link", content: 5 }],
    ]) {
      const tableOf = (rows: unknown) => ({ id: "t", type: "table", content: { type: "tableContent", rows } });
      for (const rows of ["x", [null, null], [{ cells: 5 }, { cells: null }], [{ cells: [{ type: "tableCell", content: 5, props: { colspan: { toString: 1 } } }] }, { cells: [] }]]) {
        const doc = [{ id: "s", type: "step", children: [{ id: "p", type: "paragraph", content }, tableOf(rows)] }];
        expect(() => computeStepFields({ doc, labels: new Map([["t", "material"]]), stepId: "s" })).not.toThrow();
      }
    }
  });
});

describe("壊れた段落のラベル・来歴づくり", () => {
  const contents = [
    [null],
    [{ type: "link", content: "(" }],
    [{ type: "text", text: { toString: 1 } }],
    "x",
  ];
  const rowsList = [5, "xx", [null, null], [{ cells: 5 }, null], [{ cells: [] }, {}], [{ cells: [] }, { cells: [{ type: "tableCell", content: 5 }] }]];
  const docOf = (content: unknown, rows: unknown) => [
    {
      id: "s",
      type: "step",
      content,
      children: [
        { id: "p", type: "paragraph", content, children: [] },
        { id: "t", type: "table", content: { type: "tableContent", rows }, children: [] },
      ],
    },
  ];
  const labels = () => new Map([["p", "output"], ["t", "material"]]);

  it("ブロックに付けたラベルを読んでも投げない", async () => {
    const { computeStepFields } = await import("./step-fields");
    for (const content of contents) {
      expect(() => computeStepFields({ doc: docOf(content, []), labels: labels(), stepId: "s" })).not.toThrow();
    }
  });

  it("generateProvDocument と moveMarksToStepTables も投げない", async () => {
    const { generateProvDocument } = await import("../../features/prov-generator/generator");
    const { moveMarksToStepTables } = await import("../../features/url-to-prov/marks-to-tables");
    for (const content of contents) {
      for (const rows of rowsList) {
        for (const label of ["material", "output", "attribute"]) {
          const tableLabel = new Map([["p", "output"], ["t", label]]);
          expect(() => generateProvDocument({ blocks: docOf(content, rows) as any, labels: tableLabel, links: [] })).not.toThrow();
        }
        expect(() => moveMarksToStepTables(structuredClone(docOf(content, rows)), {}, "名前")).not.toThrow();
      }
    }
  });
});
