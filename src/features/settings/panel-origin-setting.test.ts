// @vitest-environment jsdom
// 「画面を専用の場所で開く」の設定: 任意項目（古い設定を壊さない）。既定 ON、false と明示されたときだけ OFF

import { beforeEach, describe, expect, it } from "vitest";
import { isPanelOriginEnabled, loadSettings } from "./store";

const KEY = "graphium-settings";
beforeEach(() => localStorage.clear());

describe("isPanelOriginEnabled", () => {
  it("未保存・項目なしの古い設定は ON。項目自体は足さない", () => {
    expect(isPanelOriginEnabled()).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ model: "m" }));
    expect(isPanelOriginEnabled()).toBe(true);
    expect("panelOriginEnabled" in loadSettings()).toBe(false);
  });
  it("false と明示されたときだけ OFF。壊れた値は ON のまま", () => {
    localStorage.setItem(KEY, JSON.stringify({ panelOriginEnabled: false }));
    expect(isPanelOriginEnabled()).toBe(false);
    for (const v of [true, "false", 0, null]) {
      localStorage.setItem(KEY, JSON.stringify({ panelOriginEnabled: v }));
      expect(isPanelOriginEnabled()).toBe(true);
    }
  });
});
