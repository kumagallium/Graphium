import { describe, expect, it } from "vitest";
import {
  buildFeedbackUrl,
  feedbackOsLabel,
  FEEDBACK_ENTRY_OS,
  FEEDBACK_ENTRY_VERSION,
  FEEDBACK_FORM_URL,
} from "./feedback-url";

describe("feedbackOsLabel", () => {
  it("OS の大まかな種類と、デスクトップ版かブラウザ版かだけを返す", () => {
    expect(feedbackOsLabel("MacIntel", true)).toBe("macOS (desktop)");
    expect(feedbackOsLabel("Win32", true)).toBe("Windows (desktop)");
    expect(feedbackOsLabel("Linux x86_64", false)).toBe("Linux (web)");
    expect(feedbackOsLabel("iPhone", false)).toBe("iOS (web)");
    expect(feedbackOsLabel("", false)).toBe("Other (web)");
    // iPad のアプリ（platform は Mac と同じ値のことがある）
    expect(feedbackOsLabel("MacIntel", true, true)).toBe("iPadOS (app)");
    expect(feedbackOsLabel("iPad", true, true)).toBe("iPadOS (app)");
  });
});

describe("buildFeedbackUrl", () => {
  it("フォームの URL に、版と OS の 2 つだけを事前入力する", () => {
    const url = new URL(buildFeedbackUrl("0.212.0", "macOS (desktop)"));
    expect(`${url.origin}${url.pathname}`).toBe(FEEDBACK_FORM_URL.split("?")[0]);
    expect(url.searchParams.get("usp")).toBe("pp_url");
    expect(url.searchParams.get(FEEDBACK_ENTRY_VERSION)).toBe("0.212.0");
    expect(url.searchParams.get(FEEDBACK_ENTRY_OS)).toBe("macOS (desktop)");
    const entries = [...url.searchParams.keys()].filter((k) => k.startsWith("entry."));
    expect(entries.sort()).toEqual([FEEDBACK_ENTRY_OS, FEEDBACK_ENTRY_VERSION].sort());
  });

  it("送り先は Google フォームの https に限る", () => {
    const url = new URL(FEEDBACK_FORM_URL);
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("docs.google.com");
  });
});
