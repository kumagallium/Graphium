// @vitest-environment jsdom
// 設定 autoOpenStepPanel（ステップのあるノートを開いたら右パネルにステップを出す）の保存

import { beforeEach, describe, expect, it } from "vitest";
import { isAutoOpenStepPanelEnabled, loadSettings, setAutoOpenStepPanelEnabled } from "./store";

describe("設定 autoOpenStepPanel", () => {
  beforeEach(() => localStorage.clear());
  it("未設定はオン、オフにして覚え、オンに戻すとキーごと消える", () => {
    expect(isAutoOpenStepPanelEnabled()).toBe(true);
    setAutoOpenStepPanelEnabled(false);
    expect(isAutoOpenStepPanelEnabled()).toBe(false);
    expect(loadSettings().autoOpenStepPanel).toBe(false);
    setAutoOpenStepPanelEnabled(true);
    expect(isAutoOpenStepPanelEnabled()).toBe(true);
    expect(loadSettings().autoOpenStepPanel).toBeUndefined();
  });
});
