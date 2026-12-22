import { describe, expect, it } from "vitest";
import { splitIntoWindows, WINDOW_SIZE, WINDOW_OVERLAP, windowsPerWrite, bundleWindowParts, MAX_WINDOWS_PER_WRITE } from "./source-windows";

describe("splitIntoWindows", () => {
  it("短文は窓 1 枚（全文そのまま）", () => {
    const text = "短い資料です。";
    const windows = splitIntoWindows(text, { size: 100, overlap: 10 });
    expect(windows).toEqual([{ index: 0, start: 0, end: text.length, text }]);
  });

  it("既定値（4000/400）でも size 以下なら窓 1 枚", () => {
    const text = "a".repeat(WINDOW_SIZE);
    const windows = splitIntoWindows(text);
    expect(windows).toHaveLength(1);
    expect(windows[0].text).toBe(text);
  });

  it("区切りは手前 boundarySlack 字以内の文末に寄る", () => {
    // 先頭 90 字 + 文末「。」+ 残り 20 字。size=100, overlap=10(=slack) なら
    // 「。」の直後（91 文字目）で切れるはず。
    const text = "あ".repeat(90) + "。" + "い".repeat(20);
    const windows = splitIntoWindows(text, { size: 100, overlap: 10 });
    expect(windows[0].end).toBe(91);
    expect(windows[0].text.endsWith("。")).toBe(true);
  });

  it("窓どうしは overlap 字ぶん重なる", () => {
    const text = "あ".repeat(90) + "。" + "い".repeat(90) + "。" + "う".repeat(30);
    const windows = splitIntoWindows(text, { size: 100, overlap: 10 });
    expect(windows.length).toBeGreaterThan(1);
    for (let i = 1; i < windows.length; i++) {
      // 次の窓の開始は前の窓の終わりより前（重なっている）
      expect(windows[i].start).toBeLessThan(windows[i - 1].end);
      expect(windows[i].start).toBeGreaterThan(windows[i - 1].start);
    }
  });

  it("区切りが見つからないときも size で進む（無限ループしない）", () => {
    // 文末記号が一切無い長文
    const text = "a".repeat(500);
    const windows = splitIntoWindows(text, { size: 100, overlap: 10 });
    // size=100・overlap=10 で 500 字を覆うと、重なり分だけ枚数が増える（100,90,90,90,90,40 の 6 枚）
    expect(windows.length).toBe(6);
    expect(windows.every((w) => w.end > w.start)).toBe(true);
    expect(windows[windows.length - 1].end).toBe(text.length);
  });

  it("長文は複数枚に分かれ、末尾まで欠けなく覆う", () => {
    const text = "文末。".repeat(2000); // 6000 字
    const windows = splitIntoWindows(text, { size: WINDOW_SIZE, overlap: WINDOW_OVERLAP });
    expect(windows.length).toBeGreaterThan(1);
    expect(windows[0].start).toBe(0);
    expect(windows[windows.length - 1].end).toBe(text.length);
    // index が連番であること
    windows.forEach((w, i) => expect(w.index).toBe(i));
  });

  it("size <= 0 は例外", () => {
    expect(() => splitIntoWindows("x", { size: 0, overlap: 0 })).toThrow();
  });

  it("overlap が size 以上は例外", () => {
    expect(() => splitIntoWindows("x".repeat(10), { size: 5, overlap: 5 })).toThrow();
  });
});

describe("windowsPerWrite", () => {
  it("文脈が分からなければ上限", () => {
    expect(windowsPerWrite(undefined)).toBe(MAX_WINDOWS_PER_WRITE);
    expect(windowsPerWrite(Number.NaN)).toBe(MAX_WINDOWS_PER_WRITE);
    expect(windowsPerWrite(0)).toBe(MAX_WINDOWS_PER_WRITE);
  });

  it("32,768 トークンでも上限どまり", () => {
    expect(windowsPerWrite(32768)).toBe(MAX_WINDOWS_PER_WRITE);
  });

  it("小さい枠でも最低 1、大きい枠でも上限まで", () => {
    expect(windowsPerWrite(4096)).toBe(1);
    expect(windowsPerWrite(8192)).toBe(1);
    expect(windowsPerWrite(131072)).toBe(MAX_WINDOWS_PER_WRITE);
  });
});

describe("bundleWindowParts", () => {
  const text = "あ".repeat(21000);
  const windows = splitIntoWindows(text);

  it("N 枚ずつの束にして、隣り合う窓は重なりなしの 1 つながりにする", () => {
    const bundles = bundleWindowParts(windows, text, 4);
    expect(windows).toHaveLength(6);
    expect(bundles).toHaveLength(2);
    expect(bundles[0]).toEqual([{ fromIndex: 0, toIndex: 3, text: text.slice(0, windows[3].end) }]);
    expect(bundles[1]).toEqual([{ fromIndex: 4, toIndex: 5, text: text.slice(windows[4].start, windows[5].end) }]);
  });

  it("離れた窓は別のかたまりにする", () => {
    const bundles = bundleWindowParts([windows[0], windows[1], windows[4]], text, 8);
    expect(bundles).toHaveLength(1);
    expect(bundles[0].map((p) => [p.fromIndex, p.toIndex])).toEqual([[0, 1], [4, 4]]);
  });
});
