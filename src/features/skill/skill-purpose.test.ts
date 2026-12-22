// スキルの用途（skill-purpose.ts）と、それを使う選び方・保存・編集ダイアログの値の決め方

import { describe, it, expect } from "vitest";
import {
  effectiveSkillPurposes,
  legacyAvailableForIngest,
  readSkillPurposes,
  skillAppliesTo,
  type SkillPurpose,
} from "./skill-purpose";
import {
  applySkillMetadataUpdate,
  buildSkillDocument,
  pickSkillsFor,
  summarizeSkillPurposes,
  type SkillMetaSummary,
} from "./skill-service";
import { initialFormPurposes, resolveSubmittedPurposes } from "./skill-form-purposes";

describe("readSkillPurposes()", () => {
  it("配列でなければ undefined（欄が無い昔のスキル）", () => {
    expect(readSkillPurposes(undefined)).toBeUndefined();
    expect(readSkillPurposes("chat")).toBeUndefined();
    expect(readSkillPurposes({})).toBeUndefined();
  });
  it("知らない値・型違いを捨て、重複を除き、画面の並びにそろえる", () => {
    expect(readSkillPurposes(["summary", "chat", "nope", 3, null, "chat"])).toEqual(["chat", "summary"]);
  });
  it("空配列は空配列のまま（どこにも効かせない）", () => {
    expect(readSkillPurposes([])).toEqual([]);
  });
});

describe("effectiveSkillPurposes()", () => {
  it("昔のスキル: オンならチャットとナレッジ、オフなら無し", () => {
    expect(effectiveSkillPurposes({ availableForIngest: true })).toEqual(["chat", "knowledge"]);
    expect(effectiveSkillPurposes({ availableForIngest: false })).toEqual([]);
  });
  it("purposes があればそれが正（availableForIngest は見ない）", () => {
    expect(effectiveSkillPurposes({ availableForIngest: false, purposes: ["procedure"] })).toEqual(["procedure"]);
    expect(effectiveSkillPurposes({ availableForIngest: true, purposes: [] })).toEqual([]);
  });
});

describe("skillAppliesTo()", () => {
  const legacy = { availableForIngest: true };
  it("昔のスキルはチャットとナレッジにだけ効く", () => {
    expect(skillAppliesTo(legacy, "chat")).toBe(true);
    expect(skillAppliesTo(legacy, "knowledge")).toBe(true);
    expect(skillAppliesTo(legacy, "procedure")).toBe(false);
    expect(skillAppliesTo(legacy, "summary")).toBe(false);
  });
  it("explicitOnly では、昔のスキルはどこにも効かない", () => {
    expect(skillAppliesTo(legacy, "knowledge", { explicitOnly: true })).toBe(false);
    expect(skillAppliesTo(legacy, "chat", { explicitOnly: true })).toBe(false);
  });
  it("explicitOnly でも、purposes を明示したスキルは効く", () => {
    expect(skillAppliesTo({ availableForIngest: true, purposes: ["knowledge"] }, "knowledge", { explicitOnly: true })).toBe(true);
    expect(skillAppliesTo({ availableForIngest: true, purposes: ["knowledge"] }, "procedure", { explicitOnly: true })).toBe(false);
  });
});

describe("legacyAvailableForIngest()", () => {
  it("チャットかナレッジを含むときだけ true（旧い版が読む欄）", () => {
    expect(legacyAvailableForIngest(["chat"])).toBe(true);
    expect(legacyAvailableForIngest(["procedure", "knowledge"])).toBe(true);
    expect(legacyAvailableForIngest(["procedure", "summary", "handwriting"])).toBe(false);
    expect(legacyAvailableForIngest([])).toBe(false);
  });
});

describe("pickSkillsFor()", () => {
  const docOf = (title: string, prompt: string, purposes?: SkillPurpose[]) =>
    buildSkillDocument(title, "", prompt, true, purposes ? { purposes } : undefined);
  const docs = new Map([
    ["old", docOf("old", "OLD")],
    ["proc", docOf("proc", "PROC", ["procedure"])],
    ["both", docOf("both", "BOTH", ["chat", "procedure"])],
    ["off", docOf("off", "OFF", [])],
    ["schema", docOf("schema", "SCHEMA", ["knowledge"])],
  ]);
  const metas = new Map<string, SkillMetaSummary>([
    ["old", { title: "old", description: "", availableForIngest: true }],
    ["proc", { title: "proc", description: "", availableForIngest: false, purposes: ["procedure"] }],
    ["both", { title: "both", description: "", availableForIngest: true, purposes: ["chat", "procedure"] }],
    ["off", { title: "off", description: "", availableForIngest: false, purposes: [] }],
    ["schema", { title: "schema", description: "", availableForIngest: true, purposes: ["knowledge"], systemSkillId: "knowledge-schema" }],
  ]);
  const titles = (purpose: SkillPurpose, explicitOnly?: boolean) =>
    pickSkillsFor(metas, (id) => docs.get(id), "ja", purpose, explicitOnly ? { explicitOnly } : undefined)
      .map((s) => s.title)
      .sort();

  it("チャット: 昔のスキルと、チャットを選んだスキル", () => {
    expect(titles("chat")).toEqual(["both", "old"]);
  });
  it("ナレッジ: 昔のスキルだけ（Knowledge Schema は別の経路なので選ばない）", () => {
    expect(titles("knowledge")).toEqual(["old"]);
  });
  it("手順の抽出: explicitOnly なら選んだスキルだけ。昔のスキルは入らない", () => {
    expect(titles("procedure", true)).toEqual(["both", "proc"]);
  });
  it("用途が空のスキルはどこにも効かない", () => {
    for (const p of ["chat", "knowledge", "procedure", "summary", "handwriting"] as const) {
      expect(titles(p)).not.toContain("off");
    }
  });
});

describe("summarizeSkillPurposes()", () => {
  it("欄が無ければ undefined、あれば読んで返す", () => {
    expect(summarizeSkillPurposes(undefined)).toBeUndefined();
    expect(summarizeSkillPurposes({})).toBeUndefined();
    expect(summarizeSkillPurposes({ purposes: ["summary", "x"] })).toEqual(["summary"]);
  });
});

describe("applySkillMetadataUpdate() の purposes", () => {
  const base = buildSkillDocument("t", "d", "p", true);
  it("purposes を渡すと保存し、availableForIngest も用途から決める", () => {
    const next = applySkillMetadataUpdate(base, { title: "t", description: "d", availableForIngest: true, purposes: ["procedure"] });
    expect(next.skillMeta?.purposes).toEqual(["procedure"]);
    expect(next.skillMeta?.availableForIngest).toBe(false);
    const next2 = applySkillMetadataUpdate(base, { title: "t", description: "d", availableForIngest: false, purposes: ["chat", "summary"] });
    expect(next2.skillMeta?.availableForIngest).toBe(true);
  });
  it("purposes を渡さなければ欄を書かず、今までどおり", () => {
    const next = applySkillMetadataUpdate(base, { title: "t2", description: "d", availableForIngest: false });
    expect("purposes" in (next.skillMeta ?? {})).toBe(false);
    expect(next.skillMeta?.availableForIngest).toBe(false);
  });
  it("昔のスキルの purposes を渡さない保存で、すでにある purposes は消えない", () => {
    const withP = applySkillMetadataUpdate(base, { title: "t", description: "d", availableForIngest: true, purposes: ["summary"] });
    const next = applySkillMetadataUpdate(withP, { title: "t3", description: "d", availableForIngest: false });
    expect(next.skillMeta?.purposes).toEqual(["summary"]);
  });
});

describe("編集ダイアログの purposes の決め方", () => {
  it("新規作成の初期値はチャットとナレッジ", () => {
    expect(initialFormPurposes(undefined)).toEqual(["chat", "knowledge"]);
  });
  it("昔のスキルは、触らなければ purposes を返さない（保存で範囲を広げない）", () => {
    const initial = { availableForIngest: true };
    expect(resolveSubmittedPurposes(initial, initialFormPurposes(initial))).toEqual({});
    const off = { availableForIngest: false };
    expect(resolveSubmittedPurposes(off, initialFormPurposes(off))).toEqual({});
  });
  it("チェックを変えたら purposes を返す（画面の並びにそろえる）", () => {
    expect(resolveSubmittedPurposes({ availableForIngest: true }, ["summary", "chat"])).toEqual({ purposes: ["chat", "summary"] });
    expect(resolveSubmittedPurposes({ availableForIngest: true }, [])).toEqual({ purposes: [] });
  });
  it("元のスキルに purposes があれば、変えなくても返す", () => {
    const initial = { availableForIngest: false, purposes: ["procedure"] as SkillPurpose[] };
    expect(resolveSubmittedPurposes(initial, ["procedure"])).toEqual({ purposes: ["procedure"] });
  });
  it("新規作成は触らなくても purposes を返す（選んだ場面のとおりに効かせる）", () => {
    expect(resolveSubmittedPurposes(undefined, initialFormPurposes(undefined))).toEqual({ purposes: ["chat", "knowledge"] });
  });
});
