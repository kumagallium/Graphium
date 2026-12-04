import { describe, it, expect } from "vitest";
import {
  buildVoiceTurnSystemPrompt,
  buildVoiceTurnUserMessage,
  parseVoiceTurnOutput,
} from "./voice-turn.js";
import {
  MAX_VOICE_TURN_TABLE_COLS,
  MAX_VOICE_TURN_TABLE_ROWS,
  MAX_VOICE_TURN_TEXT_CHARS,
} from "../../features/voice-writing/turn-types.js";

const ids = ["a", "b", "c"];

describe("プロンプト", () => {
  it("言語・ステップ・語を含み、user には短い id を付ける", () => {
    const p = buildVoiceTurnSystemPrompt("ja", ["混合"], "Cu2O");
    expect(p).toContain("Japanese");
    expect(p).toContain("1. 混合");
    expect(p).toContain("Cu2O");
    const u = buildVoiceTurnUserMessage("今の2行を箇条書きに", [{ id: "x", text: "A" }, { id: "y", text: "B" }]);
    expect(u).toContain("[r1] A");
    expect(u).toContain("[r2] B");
    expect(u.endsWith("今の2行を箇条書きに")).toBe(true);
  });
});

describe("parseVoiceTurnOutput", () => {
  it("text", () => {
    expect(parseVoiceTurnOutput('{"type":"text","text":"室温は26度"}', "室温は26度", ids)).toEqual({
      type: "text",
      text: "室温は26度",
    });
  });
  it("text が空なら元の発話", () => {
    expect(parseVoiceTurnOutput('{"type":"text","text":""}', "元の文", ids)).toEqual({ type: "text", text: "元の文" });
  });
  it("極端に長い text は元の発話に戻す", () => {
    const long = "あ".repeat(300);
    const r = parseVoiceTurnOutput(JSON.stringify({ type: "text", text: long }), "短い", ids);
    expect(r).toEqual({ type: "text", text: "短い" });
  });
  it("edit bullets は元の id に戻し、知らない id・重複を除いて recent 順に並べる", () => {
    const r = parseVoiceTurnOutput('{"type":"edit","action":"bullets","targets":["r3","r1","r1","r9","zz"]}', "x", ids);
    expect(r).toEqual({ type: "edit", action: "bullets", targets: ["a", "c"] });
  });
  it("edit で targets が全部知らない id なら null（heading 以外）", () => {
    expect(parseVoiceTurnOutput('{"type":"edit","action":"numbered","targets":["r9"]}', "x", ids)).toBeNull();
  });
  it("heading は targets が空でよく、heading が空なら null", () => {
    expect(parseVoiceTurnOutput('{"type":"edit","action":"heading","targets":[],"heading":"試料の準備"}', "x", ids)).toEqual({
      type: "edit",
      action: "heading",
      targets: [],
      heading: "試料の準備",
    });
    expect(parseVoiceTurnOutput('{"type":"edit","action":"heading","targets":["r1"],"heading":" "}', "x", ids)).toBeNull();
  });
  it("table は大きさを切り、短い行を空文字で埋める", () => {
    const wide = Array.from({ length: MAX_VOICE_TURN_TABLE_COLS + 3 }, (_, i) => `c${i}`);
    const rows = [wide, ["a"], ...Array.from({ length: 40 }, () => ["x", "y"])];
    const r = parseVoiceTurnOutput(JSON.stringify({ type: "edit", action: "table", targets: ["r1", "r2"], rows }), "x", ids, ["a x", "y"]);
    if (!r || r.type !== "edit") throw new Error("edit が返るはず");
    expect(r.rows).toHaveLength(MAX_VOICE_TURN_TABLE_ROWS);
    expect(r.rows![0]).toHaveLength(MAX_VOICE_TURN_TABLE_COLS);
    expect(r.rows![1]).toEqual(["a", ...Array(MAX_VOICE_TURN_TABLE_COLS - 1).fill("")]);
    expect(r.targets).toEqual(["a", "b"]);
  });
  it("table のセルは字数で切り、rows の形が違えば null", () => {
    const cell = "あ".repeat(MAX_VOICE_TURN_TEXT_CHARS + 50);
    const rows = [["見出し"], [cell]];
    const r = parseVoiceTurnOutput(JSON.stringify({ type: "edit", action: "table", targets: ["r1"], rows }), "x", ids, [cell]);
    expect(r && r.type === "edit" && [...r.rows![1][0]].length).toBe(MAX_VOICE_TURN_TEXT_CHARS);
    expect(parseVoiceTurnOutput('{"type":"edit","action":"table","targets":["r1"],"rows":["a"]}', "x", ids)).toBeNull();
  });
  it("text: 数字が変わった文は元の発話に戻す。語だけの直しは通る。桁区切りは同じ数", () => {
    const t = (text: string, utt: string) => parseVoiceTurnOutput(JSON.stringify({ type: "text", text }), utt, ids);
    expect(t("焼成は300度", "焼成は200度")).toEqual({ type: "text", text: "焼成は200度" });
    expect(t("二次発酵を30分", "2次発酵を30分")).toEqual({ type: "text", text: "2次発酵を30分" });
    expect(t("焼成を200度で行う", "焼成を200度で行います")).toEqual({ type: "text", text: "焼成を200度で行う" });
    expect(t("1,000 g", "1000 g")).toEqual({ type: "text", text: "1,000 g" });
  });
  it("text: 2 倍かつ +40 字を超えて長いものは元の発話に戻す", () => {
    const long = "あ".repeat(60);
    expect(parseVoiceTurnOutput(JSON.stringify({ type: "text", text: long }), "短い", ids)).toEqual({ type: "text", text: "短い" });
    const ok = "あ".repeat(30);
    expect(parseVoiceTurnOutput(JSON.stringify({ type: "text", text: ok }), "短い", ids)).toEqual({ type: "text", text: ok });
  });
  it("table: 今回書いた文に無い値を含む表・見出しだけの表は null。見出しの改行は空白にする", () => {
    const tbl = (rows: string[][], texts: string[]) =>
      parseVoiceTurnOutput(JSON.stringify({ type: "edit", action: "table", targets: ["r1"], rows }), "x", ids, texts);
    expect(tbl([["材料", "分量"], ["強力粉", "250 g"]], ["強力粉 250g"])).not.toBeNull();
    expect(tbl([["材料", "分量"], ["強力粉", "300 g"]], ["強力粉 250g"])).toBeNull();
    expect(tbl([["材料", "分量"]], ["強力粉 250g"])).toBeNull();
    const h = parseVoiceTurnOutput('{"type":"edit","action":"heading","targets":[],"heading":"試料\n準備"}', "x", ids);
    expect(h).toMatchObject({ heading: "試料 準備" });
  });
  it("goto の text は、発話に含まれる言葉だけを採る（違えば読めなかった扱い）", () => {
    const u = "焼成のところに180度で20分と入力して";
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"goto","step":2,"text":"180度で20分"}', u, ids, [], 3)).toEqual({
      type: "cue",
      cue: "goto",
      step: 2,
      text: "180度で20分",
    });
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"goto","step":2,"text":"200度で20分"}', u, ids, [], 3)).toBeNull();
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"goto","step":2}', u, ids, [], 3)).toEqual({ type: "cue", cue: "goto", step: 2 });
  });

  it("existing・知らない action・知らない type", () => {
    expect(parseVoiceTurnOutput('{"type":"existing"}', "x", ids)).toEqual({ type: "existing" });
    expect(parseVoiceTurnOutput('{"type":"edit","action":"delete","targets":["r1"]}', "x", ids)).toBeNull();
    expect(parseVoiceTurnOutput('{"type":"other"}', "x", ids)).toBeNull();
  });
  it("ask は種類だけで受け、プロンプトにも書かれている", () => {
    expect(parseVoiceTurnOutput('{"type":"ask"}', "x", ids)).toEqual({ type: "ask" });
    expect(buildVoiceTurnSystemPrompt("ja", ["混合"], "")).toContain('{"type":"ask"}');
  });
  it("壊れた JSON は直して読み、読めなければ null。recent 空の edit は null", () => {
    expect(parseVoiceTurnOutput("{'type':'text','text':'あ',}", "あ", ids)).toEqual({ type: "text", text: "あ" });
    expect(parseVoiceTurnOutput("no json", "x", ids)).toBeNull();
    expect(parseVoiceTurnOutput('{"type":"edit","action":"bullets","targets":["r1"]}', "x", [])).toBeNull();
  });
  it("cue: 6 つの値だけ。goto は 1..ステップ数の整数", () => {
    for (const cue of ["next", "undo", "undoAll", "end", "bottom"]) {
      expect(parseVoiceTurnOutput(JSON.stringify({ type: "cue", cue }), "x", ids)).toEqual({ type: "cue", cue });
    }
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"goto","step":3}', "x", ids, [], 7)).toEqual({ type: "cue", cue: "goto", step: 3 });
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"jump"}', "x", ids, [], 7)).toBeNull();
    expect(parseVoiceTurnOutput('{"type":"cue"}', "x", ids, [], 7)).toBeNull();
    for (const step of [0, 8, 2.5, "3", null]) {
      expect(parseVoiceTurnOutput(JSON.stringify({ type: "cue", cue: "goto", step }), "x", ids, [], 7)).toBeNull();
    }
    expect(parseVoiceTurnOutput('{"type":"cue","cue":"goto"}', "x", ids, [], 7)).toBeNull();
  });
  it("プロンプトに cue の説明と問いかけ・報告は書き取りの規則がある", () => {
    const p = buildVoiceTurnSystemPrompt("ja", ["混合"], "");
    expect(p).toContain('"type":"cue"');
    expect(p).toContain("When in doubt");
  });
});
