import { beforeEach, describe, expect, it, vi } from "vitest";

const locale = vi.hoisted(() => ({ value: "ja" }));
vi.mock("../../i18n", () => ({ getLocale: () => locale.value }));

const { voiceLanguage } = await import("./language");

describe("voiceLanguage", () => {
  beforeEach(() => {
    locale.value = "ja";
  });

  it("自動なら画面の言語に固定する", () => {
    expect(voiceLanguage("auto")).toBe("ja");
    locale.value = "en";
    expect(voiceLanguage("auto")).toBe("en");
  });

  it("日英以外の画面では自動のまま", () => {
    locale.value = "ko";
    expect(voiceLanguage("auto")).toBe("auto");
  });

  it("選んだ言語はそのまま使う", () => {
    expect(voiceLanguage("en")).toBe("en");
  });
});
