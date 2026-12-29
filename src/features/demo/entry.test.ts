// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { initDemoEntry } from "./entry";

const visit = (url: string, state: unknown = null) => history.replaceState(state, "", url);

describe("initDemoEntry", () => {
  it("hash が無ければ既定の画面を補い、行き先なしと扱う", () => {
    visit("/?demo=thermo-ja");
    expect(initDemoEntry()).toBe(false);
    expect(location.search + location.hash).toBe("?demo=thermo-ja#knowledge/topic");
    expect(history.state).toEqual({ demoDefault: true });
    // そのまま再読み込みしても同じ
    expect(initDemoEntry()).toBe(false);
  });

  it("hash があればリンクで来たと扱う", () => {
    for (const hash of ["#compare/a/b", "#note/a", "#knowledge/topic"]) {
      visit(`/?demo=thermo-ja${hash}`);
      expect(initDemoEntry()).toBe(true);
      expect(location.hash).toBe(hash);
    }
  });

  it("印が残っていても、別の場所へ移っていれば行き先ありと扱う", () => {
    visit("/?demo=thermo-ja#note/a", { demoDefault: true });
    expect(initDemoEntry()).toBe(true);
  });
});
