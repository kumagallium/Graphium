import { describe, expect, it } from "vitest";
import { en } from "./en";
import { detectAppleDevice, IPAD_OVERRIDES, toIpadDictionary } from "./ipad";
import { ja } from "./ja";
import { ko } from "./ko";

const dicts = { ja, en, ko } as const;
const locales = ["ja", "en", "ko"] as const;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("iPad 版の言い回し", () => {
  it("パソコン前提の言い方が残らない", () => {
    const banned = {
      ja: /このパソコン|この PC|この Mac|(?<!右|\+)クリック/,
      en: /\b[Tt]his (computer|PC|Mac)\b|(?<!(?:right|shift)-|\+)\b[Cc]lick\b/,
      ko: /이 (컴퓨터|PC)|(?<!오른쪽 |우|\+)클릭/,
    };
    for (const l of locales) {
      const left = Object.entries(toIpadDictionary(l, dicts[l])).filter(([, v]) => banned[l].test(v));
      expect(left, l).toEqual([]);
    }
  });

  it("操作でない clicked と、マウス・キーボードの操作はそのまま", () => {
    const out = toIpadDictionary("en", { a: "It clicked for me", b: "Drag or shift-click", c: "Click to open", d: "Double-click it" });
    expect(out).toMatchObject({ a: "It clicked for me", b: "Drag or shift-click", c: "Tap to open", d: "Double-tap it" });
    expect(toIpadDictionary("ja", { a: "Shift+クリック・右クリック", b: "ダブルクリックで開く" })).toMatchObject({
      a: "Shift+クリック・右クリック",
      b: "ダブルタップで開く",
    });
    expect(toIpadDictionary("ja", { a: "このパソコンで動かす", b: "このパソコン" })).toMatchObject({ a: "この iPad で動かす", b: "この iPad" });
  });

  it("置き換え先（{name} など）は元の文と同じ", () => {
    for (const l of locales) {
      const out = toIpadDictionary(l, dicts[l]);
      for (const [key, text] of Object.entries(dicts[l])) {
        expect(placeholders(out[key]!), `${l}:${key}`).toEqual(placeholders(text));
      }
    }
  });

  it("差し替える文は、実在するキーに 3 言語でそろっている", () => {
    const keys = Object.keys(IPAD_OVERRIDES.ja).sort();
    for (const l of locales) {
      expect(Object.keys(IPAD_OVERRIDES[l]).sort(), l).toEqual(keys);
      for (const key of keys) expect((dicts[l] as Record<string, string>)[key], `${l}:${key}`).toBeDefined();
    }
  });

  it("iPhone では端末の名前だけが変わり、iPad の語は残らない", () => {
    for (const l of locales) {
      const ipad = toIpadDictionary(l, dicts[l]);
      const iphone = toIpadDictionary(l, dicts[l], "iPhone");
      expect(Object.entries(iphone).filter(([, v]) => /iPad/.test(v)), l).toEqual([]);
      for (const [key, text] of Object.entries(ipad)) {
        expect(iphone[key], `${l}:${key}`).toBe(text.replace(/iPadOS/g, "iOS").replace(/iPad/g, "iPhone"));
      }
    }
    expect(toIpadDictionary("ja", ja, "iPhone")["ipad.folderPlace.appDefault"]).toBe("この iPhone の Graphium の中");
    expect(toIpadDictionary("en", en, "iPhone")["startup.initFailedPermission"]).toContain("iOS");
    // 既定（iPad）の文は変わらない
    expect(toIpadDictionary("ja", ja)["ipad.folderPlace.appDefault"]).toBe("この iPad の Graphium の中");
  });

  it("端末は名乗りで見分ける（iPad はパソコンの名乗りでも iPad）", () => {
    expect(detectAppleDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15")).toBe("iPhone");
    expect(detectAppleDevice("Mozilla/5.0 (iPad; CPU OS 27_2 like Mac OS X) AppleWebKit/605.1.15")).toBe("iPad");
    expect(detectAppleDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe("iPad");
  });

  it("もとの辞書は変えない", () => {
    const src = { a: "このパソコンで動かす" };
    toIpadDictionary("ja", src);
    expect(src.a).toBe("このパソコンで動かす");
  });
});
