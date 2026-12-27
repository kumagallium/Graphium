// 伏せた言及の控えを戻す処理。戻したものは、次の読み出しで必ず伏せられることを確かめる。
import { describe, expect, it } from "vitest";

import { maskExcludedMentions, type MentionTitles } from "../features/source-trust/mention-mask";
import { restoreWithheldMentions } from "./trashed-links";

const titles: MentionTitles = { excluded: ["SECRET_TITLE", "試作7"], longerVisible: ["試作7 改良版"] };
const hits: Record<number, string> = { 1: "@SECRET_TITLE", 2: "@試作7", 3: "@🤖 試作7" };
const restore = (text: string) => restoreWithheldMentions(text, (n) => hits[n], titles);

describe("restoreWithheldMentions", () => {
  it("配ったあとで伏せる対象でなくなった言及は、そのまま戻す", () => {
    const none = { excluded: [], longerVisible: [] };
    expect(restoreWithheldMentions("参考 @{withheld-1}x。", () => "@印を外した題", none)).toBe("参考 @印を外した題x。");
  });

  it("そのまま写した控えは元に戻る", () => {
    expect(restore("参考 @{withheld-1} と @{withheld-3} の条件。")).toBe("参考 @SECRET_TITLE と @🤖 試作7 の条件。");
  });

  it("英数字が続いて伏せられなくなる戻し方は、控えごと消す", () => {
    expect(restore("参考 @{withheld-1}x を見た。")).toBe("参考 x を見た。");
  });

  it("より長い、外れていない題に化ける戻し方は消す", () => {
    expect(restore("@{withheld-2} 改良版")).toBe(" 改良版");
  });

  it("同じ番号は何度でも戻り、無い番号は消える", () => {
    expect(restore("@{withheld-2}、@{withheld-2}、@{withheld-9}。")).toBe("@試作7、@試作7、。");
  });

  it("隣を消したことで判定が変わっても、残ったものは伏せられる", () => {
    const out = restore("@{withheld-1}@{withheld-9}x @{withheld-1}@{withheld-2}");
    expect(maskExcludedMentions(out, titles)).not.toContain("SECRET_TITLE");
  });

  it("控えを 5,000 個並べても 1 秒未満で終わる", () => {
    const input = "@{withheld-1} ".repeat(2500) + "@{withheld-1}x".repeat(2500);
    const started = performance.now();
    const out = restore(input);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(maskExcludedMentions(out, titles)).not.toContain("SECRET_TITLE");
  });
});
