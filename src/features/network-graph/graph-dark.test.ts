import { describe, expect, it } from "vitest";
import { graphColor, themedGraphStyle } from "./graph-dark";
import { globalGraphStyle } from "./global-graph-stylesheet";

describe("graph-dark", () => {
  it("明るい表示では何も変えない", () => {
    expect(themedGraphStyle(globalGraphStyle, false)).toBe(globalGraphStyle);
    expect(graphColor("#4a6350", false)).toBe("#4a6350");
  });

  it("暗い表示では題の文字・敷き紙・mapData の中の色を読み替え、表に無い色と関数は残す", () => {
    const fn = () => 1;
    const [r] = themedGraphStyle(
      [{ selector: "node", style: { color: "#4a6350", "text-background-color": "#ffffff", "background-color": "mapData(act, 0, 1, #a9bfad, #2f6b3a)", "line-color": "#5b8fb9", width: fn } as any }],
      true,
    );
    expect(r.style).toEqual({
      color: "#a9b5ab",
      "text-background-color": "#151a16",
      "background-color": "mapData(act, 0, 1, #4f6b55, #8fd39c)",
      "line-color": "#5b8fb9",
      width: fn,
    });
  });

  it("元のスタイル定義を書き換えない", () => {
    const before = JSON.stringify(globalGraphStyle);
    themedGraphStyle(globalGraphStyle, true);
    expect(JSON.stringify(globalGraphStyle)).toBe(before);
  });
});
