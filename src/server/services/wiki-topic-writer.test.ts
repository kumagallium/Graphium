// wiki-topic-writer の Tier 1 unit test（LLM 呼び出しなし）
//
// 各パーサーの堅牢さ（壊れた JSON / コードフェンス付き / 途中切断）を
// wiki-ingester.parseIngesterOutput と同じ方針（無理な復旧はせず undefined を返す）で検証する。
// Topic Writer / Topic Namer（知見からトピックを作る旧形式）は撤去済み。

import { describe, it, expect } from "vitest";
import {
  buildTopicConsolidatorSystemPrompt,
  buildTopicConsolidatorUserMessage,
  parseTopicConsolidatorOutput,
  buildTopicRouterSystemPrompt,
  buildTopicRouterUserMessage,
  parseTopicRouterOutput,
  buildSourceTopicReviserSystemPrompt,
  buildSourceTopicReviserUserMessage,
  parseSourceTopicReviserOutput,
  buildTopicMergerSystemPrompt,
  buildTopicMergerUserMessage,
  parseTopicMergerOutput,
  buildSourceSurveySystemPrompt,
  buildSourceSurveyUserMessage,
  parseSourceSurveyOutput,
  buildSourceSummarySystemPrompt,
  buildSourceSummaryUserMessage,
  parseSourceSummaryOutput,
  buildTopicTyperSystemPrompt,
  buildTopicTyperUserMessage,
  parseTopicTyperOutput,
  buildWindowTextWithSurvey,
  buildWindowsTextWithSurvey,
  buildAnswerRewriterUserMessage,
  parseAnswerRewriterOutput,
  truncateConversationForAnswerRewrite,
  answerRewritePreservesCitations,
  type AnswerRewriteMessage,
} from "./wiki-topic-writer.ts";

describe("parseTopicConsolidatorOutput", () => {
  it("提案名 → 正式名 の対応表をパースする", () => {
    const text = JSON.stringify({ mapping: { "AI3V 格子熱伝導率": "AI3V格子熱伝導率", "AI3V格子熱伝導率": "AI3V格子熱伝導率" } });
    expect(parseTopicConsolidatorOutput(text)).toEqual({
      "AI3V 格子熱伝導率": "AI3V格子熱伝導率",
      "AI3V格子熱伝導率": "AI3V格子熱伝導率",
    });
  });

  it("```json コードフェンス付きでもパースできる", () => {
    const text = "```json\n" + JSON.stringify({ mapping: { A: "A" } }) + "\n```";
    expect(parseTopicConsolidatorOutput(text)).toEqual({ A: "A" });
  });

  it("非文字列・空文字のエントリは落とす", () => {
    const text = JSON.stringify({ mapping: { A: "A", B: 123, "": "X", C: "" } });
    expect(parseTopicConsolidatorOutput(text)).toEqual({ A: "A" });
  });

  it("mapping フィールドが無ければ undefined", () => {
    expect(parseTopicConsolidatorOutput(JSON.stringify({ notMapping: {} }))).toBeUndefined();
  });

  it("壊れた JSON（途中切断）は undefined を返す", () => {
    const truncated = '{"mapping": {"A": "A"';
    expect(parseTopicConsolidatorOutput(truncated)).toBeUndefined();
  });
});

describe("buildTopicConsolidatorUserMessage", () => {
  it("既存話題を「タイトル: 定義の先頭文」形式で列挙する", () => {
    const msg = buildTopicConsolidatorUserMessage(
      [{ id: "t1", title: "話題A", oneLiner: "話題Aの定義。" }],
      ["話題A", "話題A "],
    );
    expect(msg).toContain("話題A: 話題Aの定義。");
    expect(msg).toContain("Proposed topic names (2)");
  });

  it("oneLiner が無ければタイトルのみ", () => {
    const msg = buildTopicConsolidatorUserMessage([{ id: "t1", title: "話題A" }], ["話題A"]);
    expect(msg).toContain("- 話題A\n");
  });

  it("既存話題が無ければ (none yet)", () => {
    const msg = buildTopicConsolidatorUserMessage([], ["話題A"]);
    expect(msg).toContain("(none yet)");
  });
});

describe("buildTopicConsolidatorSystemPrompt", () => {
  it("言語指定が出力言語に反映される", () => {
    expect(buildTopicConsolidatorSystemPrompt("ja")).toContain("Japanese");
    expect(buildTopicConsolidatorSystemPrompt("en")).toContain("English");
  });

  it("件数の上限に関する数値を含まない（Karpathy 方針: 数値しきい値を置かない）", () => {
    const prompt = buildTopicConsolidatorSystemPrompt("en");
    expect(prompt).not.toMatch(/\d+-\d+\s*claims?/i);
  });
});

describe("parseTopicRouterOutput", () => {
  it("前に説明文が付いても、文中の JSON を拾う", () => {
    const text = 'The source discusses stubbornness. Here is the routing:\n{"update": ["t1"], "create": [{"name": "柔軟性", "type": "concept"}]}';
    expect(parseTopicRouterOutput(text)).toEqual({ update: ["t1"], create: ["柔軟性"], createTypes: { 柔軟性: "concept" }, types: {} });
  });

  it("文中の括弧や文字列の中の } に惑わされない（update / create を持つオブジェクトを採る）", () => {
    const text = 'Note {this} is prose. {"update": [], "create": ["a } b"]} Done.';
    expect(parseTopicRouterOutput(text)?.create).toEqual(["a } b"]);
  });

  it("説明文だけで JSON が無ければ undefined", () => {
    expect(parseTopicRouterOutput("The source does not relate to any topic.")).toBeUndefined();
  });

  it("update / create の配列を取り出す", () => {
    const text = JSON.stringify({ update: ["t1", "t2"], create: ["新トピック"] });
    expect(parseTopicRouterOutput(text)).toEqual({ update: ["t1", "t2"], create: ["新トピック"], createTypes: {}, types: {} });
  });

  it("create の { name, type } と types（既存 id → 種類）を読む。無効な種類は落とす", () => {
    const text = JSON.stringify({
      update: ["t1", "t2"],
      create: [{ name: "Al5Co2", type: "material" }, { name: "焼結", type: "bogus" }, "文字列のまま"],
      types: { t1: "method", t2: "nope", "": "concept" },
    });
    expect(parseTopicRouterOutput(text)).toEqual({
      update: ["t1", "t2"],
      create: ["Al5Co2", "焼結", "文字列のまま"],
      createTypes: { Al5Co2: "material" },
      types: { t1: "method" },
    });
  });

  it("フィールドが欠けていれば空配列で埋める", () => {
    expect(parseTopicRouterOutput(JSON.stringify({}))).toEqual({ update: [], create: [], createTypes: {}, types: {} });
  });

  it("非文字列・空文字を落とす", () => {
    const text = JSON.stringify({ update: ["t1", "", 123, null], create: ["ok", ""] });
    expect(parseTopicRouterOutput(text)).toEqual({ update: ["t1"], create: ["ok"], createTypes: {}, types: {} });
  });

  it("コードフェンス付きでもパースできる", () => {
    const text = "```json\n" + JSON.stringify({ update: [], create: ["x"] }) + "\n```";
    expect(parseTopicRouterOutput(text)).toEqual({ update: [], create: ["x"], createTypes: {}, types: {} });
  });

  it("壊れた JSON は undefined", () => {
    expect(parseTopicRouterOutput("{not json")).toBeUndefined();
  });
});

describe("buildTopicRouterUserMessage / buildTopicRouterSystemPrompt", () => {
  it("既存トピックを id 付きで列挙する", () => {
    const msg = buildTopicRouterUserMessage(
      { id: "note-1", title: "資料タイトル", text: "本文" },
      [{ id: "t1", title: "話題A", oneLiner: "話題Aの定義。" }],
    );
    expect(msg).toContain("話題A (id: t1) [type: unset]: 話題Aの定義。");
    expect(msg).toContain("id: note-1");
  });

  it("種類が付いた既存トピックは [type: …] で、回答ページには種類を出さない", () => {
    const msg = buildTopicRouterUserMessage(
      { id: "note-1", title: "資料", text: "本文" },
      [{ id: "t1", title: "VASP", topicType: "method" }, { id: "a1", title: "なぜ密度が上がるか", kind: "answer" }],
    );
    expect(msg).toContain("VASP (id: t1) [type: method]");
    expect(msg).toContain("[answer] なぜ密度が上がるか (id: a1)");
    expect(msg).not.toContain("a1) [type");
  });

  it("既存トピックが無ければ (none yet)", () => {
    const msg = buildTopicRouterUserMessage({ id: "s1", title: "t", text: "x" }, []);
    expect(msg).toContain("(none yet)");
  });

  it("件数の上限・しきい値の数値を置かない", () => {
    const prompt = buildTopicRouterSystemPrompt("en");
    expect(prompt).not.toMatch(/\d+\s*(topics?|concepts?)\b/i);
  });
});

describe("parseSourceTopicReviserOutput", () => {
  it("素の JSON から body を取り出す", () => {
    const text = JSON.stringify({ body: "## 定義\n本文。" });
    expect(parseSourceTopicReviserOutput(text)).toEqual({ body: "## 定義\n本文。" });
  });

  it("コードフェンス付きでもパースできる", () => {
    const text = "```json\n" + JSON.stringify({ body: "本文" }) + "\n```";
    expect(parseSourceTopicReviserOutput(text)).toEqual({ body: "本文" });
  });

  it("空本文・壊れた JSON は undefined", () => {
    expect(parseSourceTopicReviserOutput(JSON.stringify({ body: "" }))).toBeUndefined();
    expect(parseSourceTopicReviserOutput("{not json")).toBeUndefined();
  });

  it("JSON で包まれていない Markdown の本文も受ける（出典付きの見出し始まり）", () => {
    const md = "## 要点\n\n- 頑固さは独自性を高める。[[source:n1|頑固さが独自性や専門性を高める]]";
    expect(parseSourceTopicReviserOutput(md)).toEqual({ body: md });
  });

  it("```markdown のフェンスで包まれた本文も外して受ける", () => {
    const md = "## 定義\n柔軟性は答えに近づく。[[source:n2|柔軟性がより良い答えに向かう]]";
    expect(parseSourceTopicReviserOutput("```markdown\n" + md + "\n```")).toEqual({ body: md });
  });

  it("出典の無い文や見出しで始まらない文は本文として受けない", () => {
    expect(parseSourceTopicReviserOutput("## 要点\n- 出典の無い文。")).toBeUndefined();
    expect(parseSourceTopicReviserOutput("はい、改訂しました。[[source:n1|一節]]")).toBeUndefined();
  });
});

describe("buildSourceTopicReviserUserMessage", () => {
  it("現在の本文が空なら「1 件目」の注記を出す", () => {
    const msg = buildSourceTopicReviserUserMessage("トピック", "", { id: "s1", title: "資料", text: "本文" });
    expect(msg).toContain("empty — this is the first source");
  });

  it("現在の本文があればそのまま渡す", () => {
    const msg = buildSourceTopicReviserUserMessage("トピック", "## 定義\n既存の本文", { id: "s1", title: "資料", text: "本文" });
    expect(msg).toContain("## 定義\n既存の本文");
    expect(msg).toContain("id: s1");
  });

  it("previouslyCited が true なら既存引用の再確認を指示する文を追加する", () => {
    const msg = buildSourceTopicReviserUserMessage(
      "トピック", "## 定義\n既存の本文[[source:s1]]", { id: "s1", title: "資料", text: "更新後の本文" }, true,
    );
    expect(msg).toContain("already cited on this page as [[source:s1]]");
    expect(msg).toContain("keep it only if the new text still supports it");
  });

  it("previouslyCited を渡さなければ再確認の指示は追加しない", () => {
    const msg = buildSourceTopicReviserUserMessage("トピック", "## 定義\n既存の本文", { id: "s1", title: "資料", text: "本文" });
    expect(msg).not.toContain("already cited on this page");
  });
});

describe("buildSourceTopicReviserSystemPrompt", () => {
  it("[[source:<id>]] 引用形式を明記する", () => {
    expect(buildSourceTopicReviserSystemPrompt("en")).toContain("[[source:<id>]]");
  });

  it("上限を置かないルールが含まれる（Karpathy 方針）", () => {
    const prompt = buildSourceTopicReviserSystemPrompt("en");
    expect(prompt).toMatch(/No arbitrary limits/i);
  });

  it("推量の強さを保持するルールが含まれる", () => {
    const prompt = buildSourceTopicReviserSystemPrompt("ja");
    expect(prompt).toMatch(/hedg/i);
  });
});

describe("parseTopicMergerOutput", () => {
  it("素の JSON から body を取り出す", () => {
    const text = JSON.stringify({ body: "## 定義\n統合後の本文。" });
    expect(parseTopicMergerOutput(text)).toEqual({ body: "## 定義\n統合後の本文。" });
  });

  it("コードフェンス付きでもパースできる", () => {
    const text = "```json\n" + JSON.stringify({ body: "本文" }) + "\n```";
    expect(parseTopicMergerOutput(text)).toEqual({ body: "本文" });
  });

  it("空本文・壊れた JSON は undefined", () => {
    expect(parseTopicMergerOutput(JSON.stringify({ body: "" }))).toBeUndefined();
    expect(parseTopicMergerOutput("{not json")).toBeUndefined();
  });
});

describe("buildTopicMergerUserMessage", () => {
  it("渡した本文をすべて含める", () => {
    const msg = buildTopicMergerUserMessage("トピック", ["本文1 [[source:s1]]", "本文2 [[source:s2]]"]);
    expect(msg).toContain("本文1 [[source:s1]]");
    expect(msg).toContain("本文2 [[source:s2]]");
    expect(msg).toContain("トピック");
  });
});

describe("buildTopicMergerSystemPrompt", () => {
  it("引用を書き換えない・落とさないことを明記する", () => {
    const prompt = buildTopicMergerSystemPrompt("en");
    expect(prompt).toMatch(/never invent, drop, or rewrite/i);
    expect(prompt).toContain("[[source:<id>]]");
  });

  it("食い違いは統合せず両論併記するルールが含まれる", () => {
    const prompt = buildTopicMergerSystemPrompt("en");
    expect(prompt).toMatch(/keep both sentences/i);
  });

  it("文の決まり（sentence discipline）を共有する", () => {
    const prompt = buildTopicMergerSystemPrompt("ja");
    expect(prompt).toMatch(/Sentence discipline/i);
  });
});

describe("parseSourceSurveyOutput", () => {
  it("素の JSON から survey を取り出す", () => {
    const text = JSON.stringify({ survey: "この文書は...の論文である。" });
    expect(parseSourceSurveyOutput(text)).toEqual({ survey: "この文書は...の論文である。" });
  });

  it("コードフェンス付きでもパースできる", () => {
    const text = "```json\n" + JSON.stringify({ survey: "見取り図" }) + "\n```";
    expect(parseSourceSurveyOutput(text)).toEqual({ survey: "見取り図" });
  });

  it("空文字・壊れた JSON は undefined", () => {
    expect(parseSourceSurveyOutput(JSON.stringify({ survey: "" }))).toBeUndefined();
    expect(parseSourceSurveyOutput("{not json")).toBeUndefined();
  });
});

describe("buildSourceSurveySystemPrompt", () => {
  it("結果・結論を書かないことを明記する", () => {
    const prompt = buildSourceSurveySystemPrompt("en");
    expect(prompt).toMatch(/Do NOT include results or conclusions/i);
  });

  it("推測しないことを明記する", () => {
    const prompt = buildSourceSurveySystemPrompt("en");
    expect(prompt).toMatch(/Do not guess what the rest of the document might say/i);
  });

  it("言語指定が出力言語に反映される", () => {
    expect(buildSourceSurveySystemPrompt("ja")).toContain("Japanese");
    expect(buildSourceSurveySystemPrompt("en")).toContain("English");
  });

  it("8 行以内の上限を明記する", () => {
    const prompt = buildSourceSurveySystemPrompt("en");
    expect(prompt).toMatch(/8 lines or fewer/i);
  });
});

describe("buildSourceSurveyUserMessage", () => {
  it("タイトルと冒頭の窓本文のみを渡す（全文ではない旨も明記）", () => {
    const msg = buildSourceSurveyUserMessage("資料タイトル", "冒頭の窓本文");
    expect(msg).toContain("資料タイトル");
    expect(msg).toContain("冒頭の窓本文");
    expect(msg).toContain("first window only");
  });
});

describe("buildWindowTextWithSurvey", () => {
  it("日本語のとき「見取り図」「本文の抜粋」の見出しを付ける", () => {
    const text = buildWindowTextWithSurvey("見取り図の中身", 1, 4, "窓の本文", "ja");
    expect(text).toContain("資料の見取り図");
    expect(text).toContain("見取り図の中身");
    expect(text).toContain("全 4 枚中 2 枚目");
    expect(text).toContain("窓の本文");
  });

  it("英語のとき対応する英語見出しを付ける", () => {
    const text = buildWindowTextWithSurvey("survey content", 0, 3, "window body", "en");
    expect(text).toContain("Document survey");
    expect(text).toContain("survey content");
    expect(text).toContain("window 1 of 3");
    expect(text).toContain("window body");
  });

  it("見取り図が引用の根拠にならない旨を明示する", () => {
    const ja = buildWindowTextWithSurvey("要約", 0, 2, "本文", "ja");
    expect(ja).toContain("引用の根拠にはしない");
    const en = buildWindowTextWithSurvey("summary", 0, 2, "body", "en");
    expect(en.toLowerCase()).toContain("not a citable source");
  });
});

describe("buildWindowsTextWithSurvey", () => {
  it("窓 1 枚だけのかたまり 1 つは、buildWindowTextWithSurvey と同じ文字列になる", () => {
    for (const lang of ["ja", "en"]) {
      expect(buildWindowsTextWithSurvey("見取り図", [{ fromIndex: 1, toIndex: 1, text: "窓の本文" }], 4, lang))
        .toBe(buildWindowTextWithSurvey("見取り図", 1, 4, "窓の本文", lang));
    }
  });

  it("隣り合う窓のかたまりは範囲の見出しを付ける", () => {
    const ja = buildWindowsTextWithSurvey("見取り図", [{ fromIndex: 1, toIndex: 3, text: "つながった本文" }], 6, "ja");
    expect(ja).toContain("全 6 枚中 2〜4 枚目");
    const en = buildWindowsTextWithSurvey("survey", [{ fromIndex: 1, toIndex: 3, text: "body" }], 6, "en");
    expect(en).toContain("windows 2-4 of 6");
  });

  it("離れたかたまりは、見取り図は 1 回・かたまりごとに見出しを付けて順に並べる", () => {
    const text = buildWindowsTextWithSurvey("見取り図", [
      { fromIndex: 0, toIndex: 1, text: "前の本文" },
      { fromIndex: 4, toIndex: 4, text: "後ろの本文" },
    ], 6, "ja");
    expect(text.match(/資料の見取り図/g)).toHaveLength(1);
    expect(text.indexOf("全 6 枚中 1〜2 枚目")).toBeLessThan(text.indexOf("前の本文"));
    expect(text.indexOf("前の本文")).toBeLessThan(text.indexOf("全 6 枚中 5 枚目"));
    expect(text.indexOf("全 6 枚中 5 枚目")).toBeLessThan(text.indexOf("後ろの本文"));
  });

  it("見取り図が無くてかたまりが 1 つなら本文だけを返す", () => {
    expect(buildWindowsTextWithSurvey(null, [{ fromIndex: 0, toIndex: 2, text: "本文" }], 3, "ja")).toBe("本文");
  });
});

describe("buildAnswerRewriterUserMessage", () => {
  it("質問・回答・会話・出典一覧を組み立てる", () => {
    const conversation: AnswerRewriteMessage[] = [
      { role: "user", content: "前の質問" },
      { role: "assistant", content: "前の回答" },
    ];
    const text = buildAnswerRewriterUserMessage(
      "それの単位は？",
      "それは W/mK である。",
      conversation,
      [{ id: "wiki-1", title: "熱伝導率の資料" }],
    );
    expect(text).toContain("前の質問");
    expect(text).toContain("前の回答");
    expect(text).toContain("それの単位は？");
    expect(text).toContain("それは W/mK である。");
    expect(text).toContain("熱伝導率の資料 (id: wiki-1)");
  });

  it("会話が空でも壊れない（見出しはそのまま出す）", () => {
    const text = buildAnswerRewriterUserMessage("質問", "回答", [], []);
    expect(text).toContain("no preceding conversation");
    expect(text).toContain("(none)");
  });
});

describe("parseAnswerRewriterOutput", () => {
  it("title と body を取り出す", () => {
    const text = JSON.stringify({ title: "焼結温度の目安", body: "## 回答\n本文。[[source:a]]" });
    expect(parseAnswerRewriterOutput(text)).toEqual({ title: "焼結温度の目安", body: "## 回答\n本文。[[source:a]]" });
  });

  it("title が無くても body があれば空文字の title で返す（呼び出し側フォールバック用）", () => {
    const text = JSON.stringify({ body: "本文のみ。" });
    expect(parseAnswerRewriterOutput(text)).toEqual({ title: "", body: "本文のみ。" });
  });

  it("壊れた JSON は undefined を返す", () => {
    expect(parseAnswerRewriterOutput("not json")).toBeUndefined();
  });

  it("body が空文字なら undefined を返す", () => {
    expect(parseAnswerRewriterOutput(JSON.stringify({ body: "" }))).toBeUndefined();
  });
});

describe("truncateConversationForAnswerRewrite", () => {
  it("上限内なら全件をそのまま返す", () => {
    const messages: AnswerRewriteMessage[] = [
      { role: "user", content: "短い質問" },
      { role: "assistant", content: "短い回答" },
    ];
    expect(truncateConversationForAnswerRewrite(messages, 1000)).toEqual(messages);
  });

  it("上限を超えるときは古いメッセージから落とす", () => {
    const messages: AnswerRewriteMessage[] = [
      { role: "user", content: "a".repeat(50) },
      { role: "assistant", content: "b".repeat(50) },
      { role: "user", content: "c".repeat(50) },
    ];
    const result = truncateConversationForAnswerRewrite(messages, 80);
    // 新しい方（末尾）から積むので、残るのは最後の 1 件のみ
    expect(result).toEqual([messages[2]]);
  });
});

describe("answerRewritePreservesCitations", () => {
  it("元の本文にあった未解決の [Source: \"...\"] が書き起こし後に消えていれば false", () => {
    const original = "焼結条件はこうだ。[Source: \"焼結メモ\"]";
    const rewritten = "焼結条件はこうだ。"; // 出典の痕跡が消えている
    expect(answerRewritePreservesCitations(original, rewritten)).toBe(false);
  });

  it("[[source:<id>]] 形式で出典が保たれていれば true", () => {
    const original = "熱伝導率は 5 W/mK である。[Source: \"熱伝導率の資料\"]";
    const rewritten = "熱伝導率は 5 W/mK である。[[source:wiki-1]]"; // id 解決済みで残っている
    expect(answerRewritePreservesCitations(original, rewritten)).toBe(true);
  });

  it("元の本文にそもそも出典が無ければ判定不要で true", () => {
    expect(answerRewritePreservesCitations("出典の無い雑談。", "書き起こし後も出典なし。")).toBe(true);
  });
});

describe("Source summary（資料ごとの要約ページ）", () => {
  it("parseSourceSummaryOutput: body を取り出す。コードフェンス付きも読む。空本文・壊れた JSON は undefined", () => {
    expect(parseSourceSummaryOutput('{"body": "## 概要\\n水は沸騰する[[source:pdf:1]]"}')).toEqual({ body: "## 概要\n水は沸騰する[[source:pdf:1]]" });
    expect(parseSourceSummaryOutput('```json\n{"body": "x[[source:a]]"}\n```')).toEqual({ body: "x[[source:a]]" });
    expect(parseSourceSummaryOutput('{"body": "   "}')).toBeUndefined();
    expect(parseSourceSummaryOutput("not json")).toBeUndefined();
  });

  it("buildSourceSummaryUserMessage: 資料の id と引用の書き方を本文の前に置く", () => {
    const msg = buildSourceSummaryUserMessage({ id: "pdf:abc", title: "論文 A", text: "本文です" });
    expect(msg).toContain('"論文 A" (id: pdf:abc)');
    expect(msg).toContain("[[source:pdf:abc]]");
    expect(msg.endsWith("本文です")).toBe(true);
  });

  it("buildSourceSummarySystemPrompt: 言語に応じた見出し・切り詰めの扱い・Knowledge Schema の有無", () => {
    const ja = buildSourceSummarySystemPrompt("ja");
    expect(ja).toContain("概要");
    expect(ja).toContain("Output in: Japanese");
    expect(ja).toContain("truncated");
    expect(ja).not.toContain("Knowledge Schema");
    const en = buildSourceSummarySystemPrompt("en", "Always keep the sample name.");
    expect(en).toContain("Overview");
    expect(en).toContain("Output in: English");
    expect(en).toContain("## Knowledge Schema");
    expect(en).toContain("Always keep the sample name.");
    // 空白だけの規約は添えない
    expect(buildSourceSummarySystemPrompt("en", "   ")).not.toContain("## Knowledge Schema");
  });
});

describe("Topic typer（既存トピックの種類付け）", () => {
  it("parseTopicTyperOutput: 知っている id の有効な種類だけを返す", () => {
    const text = JSON.stringify({ types: { t1: "material", t2: "bogus", t9: "concept" } });
    expect(parseTopicTyperOutput(text, ["t1", "t2"])).toEqual({ t1: "material" });
    expect(parseTopicTyperOutput("not json", ["t1"])).toBeUndefined();
    expect(parseTopicTyperOutput(JSON.stringify({ types: [] }), ["t1"])).toBeUndefined();
  });

  it("buildTopicTyperUserMessage: タイトル・id・定義を 1 行ずつ", () => {
    const msg = buildTopicTyperUserMessage([{ id: "t1", title: "VASP", oneLiner: "第一原理計算パッケージ" }, { id: "t2", title: "焼結" }]);
    expect(msg).toContain("- VASP (id: t1): 第一原理計算パッケージ");
    expect(msg).toContain("- 焼結 (id: t2)");
  });

  it("buildTopicTyperSystemPrompt: 5 つの種類を説明し JSON の types を求める", () => {
    const prompt = buildTopicTyperSystemPrompt();
    for (const ty of ["concept", "material", "method", "agent", "place"]) expect(prompt).toContain(`\`${ty}\``);
    expect(prompt).toContain('"types"');
  });
});

describe("buildSourceTopicReviserUserMessage: 消えた文を残させる指示", () => {
  it("keepSentences があれば、残す文と併記の指示を足す", async () => {
    const { buildSourceTopicReviserUserMessage } = await import("./wiki-topic-writer");
    const msg = buildSourceTopicReviserUserMessage("パン", "- a [[source:old]]", { id: "new", title: "t", text: "x" }, false, ["- a [[source:old]]"]);
    expect(msg).toContain("A new source never removes what a different source says.");
    expect(msg).toContain("- - a [[source:old]]");
    expect(buildSourceTopicReviserUserMessage("パン", "", { id: "new", title: "t", text: "x" })).not.toContain("never removes");
  });
});
