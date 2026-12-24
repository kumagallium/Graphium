import { describe, it, expect, afterEach } from "vitest";
import { getLocale, syncLocale } from "../../i18n";
import { noteDateLine } from "./note-date-line";

const initial = getLocale();
afterEach(() => syncLocale(initial));

describe("noteDateLine", () => {
  it("資料の日付があればそれ、無ければ作成日を、言葉を添えて出す", () => {
    syncLocale("ja");
    const createdAt = new Date(2026, 11, 16, 9, 30).toISOString();
    expect(noteDateLine({ sourceDate: "2019-03", createdAt })).toBe("資料 2019-03");
    expect(noteDateLine({ createdAt })).toBe("作成 2026-12-16");
  });

  it("日付が無ければ空", () => {
    expect(noteDateLine({})).toBe("");
    expect(noteDateLine({ createdAt: "not a date" })).toBe("");
  });
});
