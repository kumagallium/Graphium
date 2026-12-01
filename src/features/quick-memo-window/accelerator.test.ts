import { describe, expect, it } from "vitest";
import { acceleratorFromEvent, formatAccelerator, inAppAccelerator } from "./accelerator";
import { quickMemoErrorKey } from "./settings-api";
import { en } from "../../i18n/en";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";

const ev = (code: string, over = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...over });

describe("acceleratorFromEvent", () => {
  it("物理キーの名前で組み立てる", () => {
    expect(acceleratorFromEvent(ev("KeyJ", { shiftKey: true, ctrlKey: true }))).toBe("Control+Shift+KeyJ");
    expect(acceleratorFromEvent(ev("Space", { metaKey: true, altKey: true }))).toBe("Alt+Super+Space");
  });
  it("修飾キーだけのときは null", () => {
    for (const c of ["ControlLeft", "ShiftRight", "MetaLeft", "AltRight", "OSLeft", ""]) {
      expect(acceleratorFromEvent(ev(c, { ctrlKey: true }))).toBeNull();
    }
  });
});

it("アプリの中のクイックメモと同じキーは、押したときの書式と一致する", () => {
  expect(acceleratorFromEvent(ev("KeyM", { metaKey: true, shiftKey: true }))).toBe(inAppAccelerator(true));
  expect(acceleratorFromEvent(ev("KeyM", { ctrlKey: true, shiftKey: true }))).toBe(inAppAccelerator(false));
});

describe("formatAccelerator", () => {
  it("OS ごとの表記にする", () => {
    expect(formatAccelerator("Control+Shift+KeyJ", true)).toBe("⌃⇧J");
    expect(formatAccelerator("Control+Shift+KeyJ", false)).toBe("Ctrl+Shift+J");
    expect(formatAccelerator("Alt+Super+Digit1", true)).toBe("⌥⌘1");
    expect(formatAccelerator("Control+Shift+F12", false)).toBe("Ctrl+Shift+F12");
  });
});

it("断る理由の文言が 3 言語にある", () => {
  for (const r of ["invalid", "too-few-modifiers", "reserved", "something else"]) {
    const key = quickMemoErrorKey(r);
    for (const d of [en, ja, ko] as Record<string, string>[]) expect(d[key], key).toBeTruthy();
  }
});
