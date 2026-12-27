// 外の AI の改訂案を、本文に重ねる行にする関数のテスト
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { applyProposalChanges } from "../sharing/proposal-apply";
import { computeProposalDiff } from "../sharing/proposal-diff";
import { buildRevisionRows } from "./revision-rows";

const t = (key: string, p?: Record<string, string>) => (p ? `${key}(${Object.values(p).join(",")})` : key);
const text = (s: string, styles = {}) => ({ type: "text", text: s, styles });
const link = (s: string, href: string) => ({ type: "link", href, content: [text(s)] });
const block = (id: string, content: any, type = "paragraph", props: any = {}, children: any[] = []) => ({
  id, type, props, content: typeof content === "string" ? [text(content)] : content, children,
});
const table = (id: string, rows: string[][]) =>
  block(id, { type: "tableContent", rows: rows.map((cells) => ({ cells: cells.map((c) => [text(c)]) })) }, "table");
const doc = (blocks: any[], title = "題") =>
  ({ version: 5, title, pages: [{ id: "p", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;

function rows(base: any[], mine: any[], theirs: any[], titles = ["題", "題", "題"]) {
  const m = doc(mine, titles[1]);
  const th = doc(theirs, titles[2]);
  const diff = computeProposalDiff({ base: doc(base, titles[0]), mine: m, theirs: th });
  const built = buildRevisionRows(diff, mine, theirs, t);
  /** 行を取り込んだあとの本文 */
  const take = (...rowIds: string[]) =>
    applyProposalChanges({ mine: m, theirs: th, diff, selected: new Set(rowIds.flatMap((id) => built.ids.get(id) ?? [])) }).doc;
  return { ...built, take };
}
const A = block("a", "一次発酵は 2 時間。");
const B = block("b", "成形は丸め。");

describe("buildRevisionRows", () => {
  it("書き換えは文の中に、消す段落は線で重ねる", () => {
    const r = rows([A, B], [A, B], [block("a", "一次発酵は 3 時間。")]);
    expect(r.rows.map((x) => [x.blockId, x.op, x.mode])).toEqual([["a", "replace", "inline"], ["b", "delete", "inline"]]);
    expect(r.rows[0].parts.filter((p) => p.kind !== "same").map((p) => p.kind).sort()).toEqual(["add", "del"]);
  });

  it("このノートだけが変えた所は出さず、両方が変えた所は選ばせる", () => {
    const r = rows([A, B], [block("a", "一次発酵は 5 時間。"), block("b", "成形は棒。")], [block("a", "一次発酵は 3 時間。"), B]);
    expect(r.rows.map((x) => [x.blockId, x.mode])).toEqual([["a", "conflict"]]);
  });

  it("続けて足す段落は、前のブロックの後ろに並びの順で出す。先頭なら次のブロックの前", () => {
    const r = rows([A, B], [A, B], [block("n0", "はじめに"), A, block("n1", "一"), block("n2", "二"), B]);
    expect(r.rows.map((x) => [x.id, x.blockId, x.place])).toEqual([
      ["block:n0", "a", "before"], ["block:n1", "a", undefined], ["block:n2", "a", undefined],
    ]);
    expect(r.rows.every((x) => x.inOrder)).toBe(true);
    expect(r.take("block:n2").pages[0].blocks.map((b: any) => b.id)).toEqual(["a", "n2", "b"]);
  });

  it("足す段の子は親と 1 行にまとめ、一緒に取り込む", () => {
    const r = rows([A], [A], [A, block("p", "親", "bulletListItem", {}, [block("c", "子", "bulletListItem")])]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].added.map((x) => x.runs[0].text)).toEqual(["親", "子"]);
    expect((r.take("block:p").pages[0].blocks[1] as any).children[0].id).toBe("c");
  });

  it("リンクの行き先も変わる文は、行き先を見せる箱にする。足す文のリンクにも行き先が付く", () => {
    const from = block("a", [text("詳しくは"), link("公式資料", "https://a.example/")]);
    const to = block("a", [text("詳細は"), link("公式資料", "https://b.example/")]);
    const r = rows([from], [from], [to, block("n", [link("資料", "https://c.example/")])]);
    expect(r.rows[0].mode).toBe("note");
    const shown = r.rows[0].note!.lines.flatMap((l) => l.parts);
    expect(shown.some((p) => p.kind !== "same")).toBe(true);
    expect(shown.filter((p) => p.kind !== "del").map((p) => p.text).join("")).toContain("https://b.example/");
    expect(r.rows[1].added[0].runs.map((x) => x.text).join("")).toContain("https://c.example/");
  });

  it("表の直しをやめても、まだ見せていない食い違いのセルは次に出す", () => {
    const base = [table("t", [["パン", "温度", "時間"], ["A", "200", "25"]])];
    const mine = [table("t", [["パン", "温度", "時間"], ["A", "200", "30"]])];
    const theirs = [table("t", [["パン", "温度", "時間"], ["A", "210", "28"]])];
    const diff = computeProposalDiff({ base: doc(base), mine: doc(mine), theirs: doc(theirs) });
    const first = buildRevisionRows(diff, mine, theirs, t);
    expect(first.rows.map((x) => !!x.note?.conflict)).toEqual([false]);
    const declined = new Set(first.ids.get(first.rows[0].id));
    const second = buildRevisionRows(diff, mine, theirs, t, declined);
    expect(second.rows.map((x) => !!x.note?.conflict)).toEqual([true]);
    for (const id of second.ids.get(second.rows[0].id)!) declined.add(id);
    expect(buildRevisionRows(diff, mine, theirs, t, declined).rows).toEqual([]);
  });

  it("行き先だけが変わったリンクも、変更として出して取り込める", () => {
    const at = (href: string) => block("a", [text("詳しくは"), link("公式資料", href)]);
    const r = rows([at("https://a.example/")], [at("https://a.example/")], [at("https://b.example/")]);
    expect(r.rows.map((x) => x.mode)).toEqual(["note"]);
    expect((r.take("block:a").pages[0].blocks[0] as any).content[1].href).toBe("https://b.example/");
    // アプリの中を指すリンクは、共有で id が変わるので比べない
    expect(rows([at("graphium://a")], [at("graphium://a")], [at("graphium://b")]).rows).toEqual([]);
  });

  it("リンクがそのままの文は、文の中に重ねる", () => {
    const l = link("資料", "https://a.example/");
    const r = rows([block("a", [text("前 "), l])], [block("a", [text("前 "), l])], [block("a", [text("後 "), l])]);
    expect(r.rows[0]).toMatchObject({ mode: "inline", currentText: "前 資料" });
  });

  it("表は変わるセルを並べ、そのセルだけを取り込む", () => {
    const base = table("t", [["温度", "時間"], ["200", "10"], ["220", "8"]]);
    const mine = table("t", [["温度", "時間"], ["200", "10"], ["220", "9"]]);
    const theirs = table("t", [["温度", "時間"], ["200", "12"], ["220", "8"]]);
    const r = rows([base], [mine], [theirs]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].note!.lines).toHaveLength(1);
    expect(r.rows[0].note!.conflict).toBeUndefined();
    const cells = (r.take(r.rows[0].id).pages[0].blocks[0] as any).content.rows.map((x: any) => (x.cells[1].content ?? x.cells[1])[0].text);
    expect(cells).toEqual(["時間", "12", "9"]);
  });

  it("行の足し引きが両側にある表は、丸ごと AI の案にするかを選ばせ、無くなる手元の行も並べる", () => {
    const head = ["材料", "量"];
    const r = rows([table("t", [head, ["粉", "1"]])], [table("t", [head, ["粉", "1"], ["塩", "2"]])], [table("t", [head, ["粉", "1"], ["水", "3"]])]);
    expect(r.rows[0].note!.conflict).toBe(true);
    const words = r.rows[0].note!.lines.flatMap((l) => l.parts).map((p) => [p.kind, p.text]);
    expect(words.some(([k, s]) => k === "del" && s.includes("塩"))).toBe(true);
    expect(words.some(([k, s]) => k === "add" && s.includes("水"))).toBe(true);
    expect(r.ids.get("block:t")).toEqual(["block:t"]);
  });

  it("画像を足す・消すは箱にし、内部の名前を出さない", () => {
    const img = (id: string) => block(id, undefined, "image", { url: "file-media://x", name: "図.png", caption: "構成" });
    const r = rows([A, img("i")], [A, img("i")], [A, { ...img("j"), props: { url: "file-media://y", name: "別.png", caption: "" } }]);
    expect(r.rows.map((x) => x.mode)).toEqual(["note", "note"]);
    expect(r.rows.map((x) => x.note!.title).join()).toContain("blockKind.image");
  });

  it("題の変更は本文でなくバーに出す行にする", () => {
    const r = rows([A], [A], [A], ["題", "題", "新しい題"]);
    expect(r.rows[0]).toMatchObject({ title: { before: "題", after: "新しい題" }, blockId: "" });
    expect(r.take("title").title).toBe("新しい題");
  });

  it("全部の行を取り込むと、残る行は無い", () => {
    const theirs = [block("n0", "先頭"), block("a", "一次発酵は 3 時間。", "heading", { level: 2 }), block("n1", "足す")];
    const r = rows([A, B], [A, B], theirs);
    const next = r.take(...r.rows.map((x) => x.id)).pages[0].blocks as any[];
    expect(rows([A, B], next, theirs).rows).toEqual([]);
  });
});
