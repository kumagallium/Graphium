// 「AI に、…」の頼みごとの見分けと、提案への返事（入れて・やめて）の見分け
import { describe, it, expect } from "vitest";
import { parseAsk, parseProposalReply, parseVoiceUtterance } from "./commands";

const steps = [{ title: "計量" }, { title: "こねる" }];

describe("parseAsk: 頼みごとになる", () => {
  it.each([
    ["AI に、ステップ2の温度を210度に直して", "ステップ2の温度を210度に直して"],
    ["AIに、表にして", "表にして"],
    ["AI へ、まとめて", "まとめて"],
    ["エーアイに、まとめて", "まとめて"],
    ["AI にお願い、表にして", "表にして"],
    ["AIに質問です。次は何をする", "次は何をする"],
    ["AI に相談。温度が合わない", "温度が合わない"],
    ["ＡＩに、まとめて", "まとめて"],
    ["Hey AI, summarize this", "summarize this"],
    ["Ask AI to fix step 2", "fix step 2"],
    ["ask the AI: what is next", "what is next"],
  ])("「%s」→ 中身は「%s」", (input, body) => {
    expect(parseAsk(input)).toBe(body);
    expect(parseVoiceUtterance(input, steps)).toEqual({ kind: "ask", text: body });
  });
});

describe("parseAsk: 頼みごとにならない（文のまま）", () => {
  it.each([
    "AIに関する論文を読んだ",
    "AIに質問した結果をまとめた",
    "AIの出力を確認した",
    "AIにお願いしたい",
    "AI models are improving",
    "AI に、",
    // 呼びかけの形にならない（助詞なしの読点・助詞のあとに読点なし・コロン）
    "AI、これをまとめて",
    "AI、という言葉は広すぎる",
    "AI に 任せるのは危険だ",
    "AI に お願いした",
    "AI: 結果は良好",
    "AI, however, is unreliable",
    "AI, as a field, is broad",
    "Ask AI is a good name for the tool",
    "Ask AI about it",
  ])("「%s」は文", (input) => {
    expect(parseAsk(input)).toBeNull();
    expect(parseVoiceUtterance(input, steps).kind).toBe("text");
  });
});

describe("合図が優先", () => {
  it.each(["取り消し", "終わり"])("「%s」は ask にならない", (input) => {
    expect(parseVoiceUtterance(input, steps).kind).not.toBe("ask");
  });
});

describe("parseProposalReply", () => {
  // loose() は「してください」ごと落とす（「反映」になる）ので、丁寧な形は落とす前の文で照らしている
  it.each(["反映してください", "反映してください。", "採用してください"])("「%s」は apply", (t) =>
    expect(parseProposalReply(t)).toBe("apply"),
  );
  it.each([
    "入れて",
    "入れてください",
    "反映して",
    "それでお願いします",
    "採用して",
    "apply",
    "Apply",
    "Apply it",
    "Accept",
    "accept it",
  ])("「%s」は apply", (t) =>
    expect(parseProposalReply(t)).toBe("apply"),
  );
  it.each(["「反映してください」", "『採用して』", "「反礼してください。」", "\"apply it\""])("引用符つきの「%s」は apply", (t) =>
    expect(parseProposalReply(t)).toBe("apply"),
  );
  it.each(["適用して", "確定してください", "それで決定", "反例して", "反撃して"])("「%s」は apply", (t) =>
    expect(parseProposalReply(t)).toBe("apply"),
  );
  it.each(["反礼してください", "判例してください。", "判例して", "繁栄して", "はんえいして"])("聞き違いの「%s」は apply", (t) =>
    expect(parseProposalReply(t)).toBe("apply"),
  );
  it.each(["判例を調べて", "繁栄した", "判例", "反礼"])("「%s」は返事ではない", (t) => expect(parseProposalReply(t)).toBeNull());
  it.each(["やめて", "やめてください", "入れないで", "却下", "いらない", "discard"])("「%s」は decline", (t) =>
    expect(parseProposalReply(t)).toBe("decline"),
  );
  it.each([
    "はい",
    "お願い",
    "それで",
    "それでいい",
    "採用",
    "反映",
    "OK",
    "Ok.",
    "おっけーです",
    "採用です",
    "入れておいた",
    "やめておいた方がよい",
    "反映した結果を見た",
  ])("「%s」は返事ではない", (t) =>
    expect(parseProposalReply(t)).toBeNull(),
  );
});
