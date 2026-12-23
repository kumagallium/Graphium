// 段階の表があるときの欄の並びと、値の折り方の class

import { describe, it, expect } from "vitest";
import { columnsClass, stageCellClass } from "./stage-layout";

const stages = (headers: string[], row: string[]) => ({ tableId: "c", headers, rows: [row], markIds: [] });

describe("段階の表の並び", () => {
  it("段階が無ければ今のまま。あれば条件を広く取り、大きい表だけ横いっぱいにする", () => {
    expect(columnsClass(null)).toBe("gph-step-columns");
    expect(columnsClass(stages(["温度", "時間"], ["600 ℃", "2 時間"]))).toBe("gph-step-columns gph-step-columns--stages");
    expect(columnsClass(stages(["温度", "時間", "雰囲気"], ["600 ℃", "2 時間", "大気"]))).toContain("--wide");
    expect(columnsClass(stages(["温度", "時間"], ["600 ℃", "12 時間（炉冷）"]))).toContain("--wide");
  });

  it("短い値は折らず、列より長くなる 1 語だけ途中で折れる", () => {
    expect(stageCellClass("600 ℃")).toBe("gph-step-nowrap");
    expect(stageCellClass("Ar 気流 100 mL/min")).toBeUndefined();
    expect(stageCellClass("https://example.com/sds")).toBe("gph-step-breakable");
  });
});
