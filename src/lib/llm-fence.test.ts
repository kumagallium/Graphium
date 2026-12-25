import { describe, expect, it } from "vitest";
import { matchCodeFence, matchWholeCodeFence, matchWholeLangFence } from "./llm-fence";

// 置き換える前の正規表現。短い入力で同じ中身が取れることを確かめる
const ANYWHERE = /```(?:json)?\s*\n?([\s\S]*?)\n?```/;
const WHOLE = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/;
const LANG = /^```[\w-]*\s*\n([\s\S]*?)\n?```$/;

function samples(count: number): string[] {
  const parts = ["```", "`", "json", "JSON", "\n", " ", "a", "{", "}", "-", "\r", "md"];
  let seed = 11;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  return Array.from({ length: count }, (_, i) => {
    const body = Array.from({ length: rand(10) }, () => parts[rand(parts.length)]).join("");
    return i % 2 ? body : `\`\`\`${body}\`\`\``;
  });
}

describe("llm-fence", () => {
  it("元の正規表現と同じ中身を返す", () => {
    for (const s of samples(20000)) {
      const label = JSON.stringify(s);
      expect(matchCodeFence(s)?.[1], label).toBe(s.match(ANYWHERE)?.[1]);
      expect(matchWholeCodeFence(s)?.[1], label).toBe(s.match(WHOLE)?.[1]);
      expect(matchWholeCodeFence(s, { ignoreCase: true })?.[1], label).toBe(s.match(new RegExp(WHOLE, "i"))?.[1]);
      // 言語名つきは、呼び出し側が前後の空白を落として使う
      expect(matchWholeLangFence(s)?.[1].trim(), label).toBe(s.match(LANG)?.[1].trim());
    }
  });

  it("閉じの無い囲みに改行が長く続いても止まらない", () => {
    const t = performance.now();
    const s = "```" + "\n".repeat(200_000) + "!";
    expect(matchCodeFence(s)).toBeNull();
    expect(matchWholeCodeFence(s)).toBeNull();
    expect(matchWholeLangFence(s + "```")).not.toBeUndefined();
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
