import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildSkillDocument } from "../features/skill/skill-service";
import type { SkillPurpose } from "../features/skill/skill-purpose";
import { loadSkillSectionFor, loadSkillsFor, readSkillsFromVault } from "./skill-loader";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skill-loader-"));
  mkdirSync(join(root, "skills"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function putSkill(id: string, title: string, prompt: string, purposes?: SkillPurpose[], availableForIngest = true) {
  const doc = buildSkillDocument(title, "", prompt, availableForIngest, purposes ? { purposes } : undefined);
  writeFileSync(join(root, "skills", `${id}.json`), JSON.stringify(doc));
}

describe("MCP のスキル読み出し", () => {
  it("一覧用のメタに purposes が入る", () => {
    putSkill("a", "A", "text a", ["procedure"]);
    putSkill("b", "B", "text b");
    const { metas } = readSkillsFromVault(root);
    expect(metas.get("a")?.purposes).toEqual(["procedure"]);
    expect(metas.get("b")?.purposes).toBeUndefined();
  });

  it("形の壊れたスキル（pages が無い）は飛ばし、ほかのスキルは選べる", () => {
    putSkill("a", "A", "text a", ["procedure"]);
    writeFileSync(join(root, "skills", "broken.json"), JSON.stringify({ source: "skill", title: "Broken", skillMeta: { purposes: ["procedure"] } }));
    expect(loadSkillsFor(root, "ja", "procedure").map((s) => s.title)).toEqual(["A"]);
  });

  it("用途ごとに選ぶ（用途に無いスキルは渡さない）", () => {
    putSkill("a", "A", "text a", ["procedure"]);
    putSkill("b", "B", "text b", ["summary"]);
    expect(loadSkillsFor(root, "ja", "procedure").map((s) => s.title)).toEqual(["A"]);
    expect(loadSkillsFor(root, "ja", "summary").map((s) => s.title)).toEqual(["B"]);
    expect(loadSkillsFor(root, "ja", "handwriting")).toEqual([]);
  });

  it("explicitOnly: 用途を持たない昔のスキルは knowledge に効かない", () => {
    putSkill("old", "Old", "text old");
    expect(loadSkillsFor(root, "ja", "knowledge").map((s) => s.title)).toEqual(["Old"]);
    expect(loadSkillsFor(root, "ja", "knowledge", { explicitOnly: true })).toEqual([]);
  });

  it("スキルが無ければ節は空文字、あれば User skills の節", () => {
    expect(loadSkillSectionFor(root, "ja", "procedure")).toBe("");
    putSkill("a", "A", "text a", ["procedure"]);
    expect(loadSkillSectionFor(root, "ja", "procedure")).toContain("## User skills");
  });

  it("skills/ が無い vault でも落ちない", () => {
    rmSync(join(root, "skills"), { recursive: true });
    expect(loadSkillSectionFor(root, "ja", "procedure")).toBe("");
  });
});
