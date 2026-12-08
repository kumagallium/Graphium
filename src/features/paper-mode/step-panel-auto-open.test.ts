import { describe, expect, it } from "vitest";
import {
  decideStepPanelAutoOpen,
  formatStepBadge,
  isUserCloseOfAutoOpenedStepPanel,
  stepRailBadgeCount,
} from "./step-panel-auto-open";

const base = {
  settingOn: true,
  labelsEnabled: true,
  stepCount: 3,
  rightTab: null as string | null,
  decidedForNote: false,
  fitsWidth: true,
};

describe("decideStepPanelAutoOpen", () => {
  it("ステップがあり右パネルが閉じていれば開く", () => {
    expect(decideStepPanelAutoOpen(base)).toEqual({ open: true, consume: true });
  });
  it("ステップが無ければ何もしない（判定済みにもしない）", () => {
    expect(decideStepPanelAutoOpen({ ...base, stepCount: 0 })).toEqual({ open: false, consume: false });
  });
  it("別のタブが開いていれば切り替えず、このノートでは判定済みにする", () => {
    expect(decideStepPanelAutoOpen({ ...base, rightTab: "chat" })).toEqual({ open: false, consume: true });
  });
  it("設定オフなら開かない", () => {
    expect(decideStepPanelAutoOpen({ ...base, settingOn: false })).toEqual({ open: false, consume: false });
  });
  it("ラベルの機能が無効なら開かない", () => {
    expect(decideStepPanelAutoOpen({ ...base, labelsEnabled: false })).toEqual({ open: false, consume: false });
  });
  it("幅が足りなければ開かず、判定済みにする", () => {
    expect(decideStepPanelAutoOpen({ ...base, fitsWidth: false })).toEqual({ open: false, consume: true });
  });
  it("同じノートで判定済み（閉じた後など）なら開き直さない", () => {
    expect(decideStepPanelAutoOpen({ ...base, decidedForNote: true })).toEqual({ open: false, consume: false });
  });
  it("ノートを切り替えて判定済みが戻れば、また開く", () => {
    expect(decideStepPanelAutoOpen({ ...base, decidedForNote: false }).open).toBe(true);
  });
});

describe("isUserCloseOfAutoOpenedStepPanel", () => {
  it("自動で開いたステップを同じアイコンで閉じたら閉じた扱い", () => {
    expect(isUserCloseOfAutoOpenedStepPanel({ prevTab: "prov", toggledTab: "prov", autoOpened: true })).toBe(true);
  });
  it("別のタブへの切り替えは閉じた扱いにしない", () => {
    expect(isUserCloseOfAutoOpenedStepPanel({ prevTab: "prov", toggledTab: "chat", autoOpened: true })).toBe(false);
  });
  it("手で開いたステップを閉じても数えない", () => {
    expect(isUserCloseOfAutoOpenedStepPanel({ prevTab: "prov", toggledTab: "prov", autoOpened: false })).toBe(false);
  });
  it("閉じているときに押して開くのは閉じた扱いにしない", () => {
    expect(isUserCloseOfAutoOpenedStepPanel({ prevTab: null, toggledTab: "prov", autoOpened: true })).toBe(false);
  });
});

describe("stepRailBadgeCount / formatStepBadge", () => {
  it("ステップがあり、ステップを開いていなければ件数を出す", () => {
    expect(stepRailBadgeCount({ stepCount: 3, rightTab: null })).toBe(3);
    expect(stepRailBadgeCount({ stepCount: 3, rightTab: "chat" })).toBe(3);
  });
  it("ステップを開いているとき・ステップが無いときは出さない", () => {
    expect(stepRailBadgeCount({ stepCount: 3, rightTab: "prov" })).toBeNull();
    expect(stepRailBadgeCount({ stepCount: 0, rightTab: null })).toBeNull();
  });
  it("大きな数は 99+ にまとめる", () => {
    expect(formatStepBadge(3)).toBe("3");
    expect(formatStepBadge(100)).toBe("99+");
  });
});
