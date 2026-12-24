// @vitest-environment jsdom
// つながりが 1 本も無い間は、全体グラフに点を全部出す（「まだノートがありません」にしない）

import { describe, expect, it } from "vitest";
import { resolveIsolatedVisibility } from "./global-graph-view";

describe("全体グラフの孤立した点", () => {
  it("つながりが 1 本も無ければ、設定がオフでも全部出す", () => {
    expect(resolveIsolatedVisibility(false, 0, 3)).toEqual({ show: true, forced: true });
  });

  it("つながりができたら設定どおり（既定は隠す）", () => {
    expect(resolveIsolatedVisibility(false, 2, 5)).toEqual({ show: false, forced: false });
    expect(resolveIsolatedVisibility(true, 2, 5)).toEqual({ show: true, forced: false });
  });

  it("ノートが 1 つも無ければ何も出さない", () => {
    expect(resolveIsolatedVisibility(false, 0, 0)).toEqual({ show: false, forced: false });
  });
});
