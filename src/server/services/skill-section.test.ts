import { describe, it, expect } from "vitest";
import { sanitizeAppliedSkills, MAX_APPLIED_SKILLS } from "../../features/skill/skill-purpose.js";
import { appendSkillSection } from "./skill-section.js";

describe("sanitizeAppliedSkills（サーバーの受け口）", () => {
  it("配列でない値は空", () => {
    expect(sanitizeAppliedSkills("skill")).toEqual([]);
    expect(sanitizeAppliedSkills(null)).toEqual([]);
    expect(sanitizeAppliedSkills(undefined)).toEqual([]);
    expect(sanitizeAppliedSkills({ title: "a", prompt: "b" })).toEqual([]);
  });
  it("本文が空・形が合わない要素は捨てる", () => {
    expect(sanitizeAppliedSkills([{ title: "a", prompt: "  " }, { title: "b" }, null, 3, "x", { prompt: 5 }])).toEqual([]);
  });
  it("題が無ければ Skill、本文は前後の空白を落とす", () => {
    expect(sanitizeAppliedSkills([{ prompt: " hi " }])).toEqual([{ title: "Skill", prompt: "hi" }]);
  });
  it("21 件以上は上限で切る", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ title: `t${i}`, prompt: `p${i}` }));
    expect(sanitizeAppliedSkills(many)).toHaveLength(MAX_APPLIED_SKILLS);
  });
});

describe("appendSkillSection", () => {
  it("skills が無い・不正なら 1 文字も変えない", () => {
    expect(appendSkillSection("BASE", undefined, "knowledge")).toBe("BASE");
    expect(appendSkillSection("BASE", "oops", "procedure")).toBe("BASE");
    expect(appendSkillSection("BASE", [{ prompt: "" }], "summary")).toBe("BASE");
  });
  it("有効なスキルがあれば末尾に節を足す", () => {
    const out = appendSkillSection("BASE", [{ title: "A", prompt: "do x" }], "handwriting");
    expect(out.startsWith("BASE")).toBe(true);
    expect(out).toContain("## User skills");
    expect(out.endsWith("### A\n\ndo x")).toBe(true);
  });
});
