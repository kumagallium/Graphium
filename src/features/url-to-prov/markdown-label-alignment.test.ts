import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyLabelMappingToMarkdown,
  collectMarkdownLabels,
  hasLabelMarkers,
} from "./markdown-label-alignment";
import { alignAnswerMarkdown, resetLabelAlignmentSession } from "./label-alignment-api";
import type { ProvVocabulary } from "./label-vocabulary";

const empty: ProvVocabulary = { step: [], material: [], tool: [], output: [], attributeKey: [] };

const answer = [
  "# 試料の作り方",
  "",
  "## 材料",
  "- Fe2O3 powder（印なしの一覧）",
  "",
  "## [[label:procedure]] calcining",
  "[[m]]Fe2O3 powder[[/m]] を [[t]]tube furnace[[/t]] で [[a]]temp: 900 °C[[/a]] に保ち、[[o]]仮焼粉[[/o]] を得る。",
  "",
  "## [[label:procedure]] 焼結",
  "[[m]]仮焼粉[[/m]] を焼き固める。",
  "",
  "```",
  "## [[label:procedure]] calcining",
  "[[m]]Fe2O3 powder[[/m]]",
  "```",
].join("\n");

describe("collectMarkdownLabels", () => {
  it("手順の見出しと印の中の名前を種類ごとに集める（コードブロックの中は数えない）", () => {
    expect(collectMarkdownLabels(answer)).toEqual({
      step: ["calcining", "焼結"],
      material: ["Fe2O3 powder", "仮焼粉"],
      tool: ["tube furnace"],
      output: ["仮焼粉"],
      attributeKey: ["temp"],
    });
  });

  it("印の無い答えは空", () => {
    expect(hasLabelMarkers("ただの説明です。\n\n## 見出し")).toBe(false);
    expect(hasLabelMarkers(answer)).toBe(true);
    expect(hasLabelMarkers("```\n[[m]]x[[/m]]\n```")).toBe(false);
  });
});

describe("applyLabelMappingToMarkdown", () => {
  it("名前全体が一致した印だけを寄せ、条件は値を残してキーだけ寄せる", () => {
    const out = applyLabelMappingToMarkdown(answer, {
      step: { calcining: "Calcination" },
      material: { "Fe2O3 powder": "Fe2O3" },
      tool: { "tube furnace": "Tube furnace" },
      attributeKey: { temp: "temperature" },
    });
    expect(out).toContain("## [[label:procedure]] Calcination\n");
    expect(out).toContain("[[m]]Fe2O3[[/m]] を [[t]]Tube furnace[[/t]] で [[a]]temperature: 900 °C[[/a]]");
    // 印の無い一覧は触らない
    expect(out).toContain("- Fe2O3 powder（印なしの一覧）");
    // コードブロックの中は触らない
    expect(out).toContain("```\n## [[label:procedure]] calcining\n[[m]]Fe2O3 powder[[/m]]\n```");
  });

  it("受け渡しの名前（成果物＝次の手順の材料）は両方を同じ寄せ先にそろえる", () => {
    const out = applyLabelMappingToMarkdown(answer, { output: { 仮焼粉: "calcined powder" } });
    expect(out).toContain("[[o]]calcined powder[[/o]]");
    expect(out).toContain("[[m]]calcined powder[[/m]] を焼き固める");
  });

  it("印やアンカーを含む見出しは手順の名前として扱わない", () => {
    const md = "## [[label:procedure]] Mix [[m]]x[[/m]]\n\n## [[label:procedure]] Mix {#mix}";
    expect(collectMarkdownLabels(md).step).toEqual([]);
    expect(collectMarkdownLabels(md).material).toEqual(["x"]);
    expect(applyLabelMappingToMarkdown(md, { step: { "Mix [[m]]x[[/m]]": "Mixing", "Mix {#mix}": "Mixing" } })).toBe(md);
  });

  it("字下げしたコードブロック・言語名付きの行は閉じとみなさない", () => {
    const md = [
      "- 例:",
      "    ```",
      "    [[m]]a[[/m]]",
      "    ```",
      "```js",
      "[[m]]b[[/m]]",
      "```js",
      "[[m]]c[[/m]]",
      "```",
      "[[m]]d[[/m]]",
    ].join("\n");
    expect(collectMarkdownLabels(md).material).toEqual(["d"]);
  });

  it("寄せ方の表が空なら同じ文字列を返す", () => {
    expect(applyLabelMappingToMarkdown(answer, {})).toBe(answer);
  });
});

describe("alignAnswerMarkdown", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetLabelAlignmentSession();
  });

  it("印が無ければ AI を呼ばずにそのまま返す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const md = "手順の説明だけ";
    expect(await alignAnswerMarkdown(md, { ...empty, step: ["Calcination"] })).toEqual({ markdown: md, changes: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("表記ゆれは AI なしで書庫の名前に寄せ、残りを AI に聞く", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      // 表記ゆれで寄った名前は AI に渡らない
      expect(body.labels.tool ?? []).not.toContain("tube furnace");
      expect(body.labels.step).toEqual(["calcining", "焼結"]);
      return new Response(JSON.stringify({ mapping: { step: { calcining: "Calcination" } } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { markdown, changes } = await alignAnswerMarkdown(answer, {
      ...empty,
      step: ["Calcination", "Sintering"],
      tool: ["Tube furnace"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(markdown).toContain("## [[label:procedure]] Calcination\n");
    expect(markdown).toContain("[[t]]Tube furnace[[/t]]");
    expect(changes).toEqual(
      expect.arrayContaining([
        { kind: "tool", from: "tube furnace", to: "Tube furnace", via: "spelling" },
        { kind: "step", from: "calcining", to: "Calcination", via: "concept" },
      ]),
    );
  });

  it("書庫に名前が無ければ AI に聞かない（聞く相手が無い）", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { markdown } = await alignAnswerMarkdown(answer, empty);
    expect(markdown).toBe(answer);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AI が失敗しても表記ゆれの分だけ寄せて返す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { markdown } = await alignAnswerMarkdown(answer, { ...empty, tool: ["Tube furnace"], step: ["Calcination"] });
    expect(markdown).toContain("[[t]]Tube furnace[[/t]]");
    expect(markdown).toContain("## [[label:procedure]] calcining");
    warn.mockRestore();
  });
});
