import { describe, it, expect } from "vitest";
import type { SourceCheckEntry, SourceCheckProfile } from "../../lib/document-types";
import { countFixed, countNotFixed } from "../wiki/auto-upkeep";
import { decideRevision, mergeRecheck, undecidedSources } from "./recheck";

const none = () => false;
const titleOf = () => undefined;

function entry(st: string | null, sourceId: string, verdict: SourceCheckEntry["verdict"]): SourceCheckEntry {
  return {
    sourceId, sourceKind: "note", verdict, rationale: "r",
    ...(st ? { statement: `文${st}`, statementBlockId: st } : {}),
  } as SourceCheckEntry;
}
function profile(entries: SourceCheckEntry[], extra: Partial<SourceCheckProfile> = {}): SourceCheckProfile {
  return { verdict: "not-in-source", entries, checkedAt: "old", checkedBy: "m1", claimHash: "h", ...extra };
}

describe("undecidedSources", () => {
  it("見当たらないと判定できなかったが混ざる文の、判定できなかった出典だけを返す", () => {
    const p = profile([
      entry("a", "s1", "not-in-source"), entry("a", "s2", "unclear"), entry("a", "s3", "source-missing"),
      entry("b", "s1", "supported"), entry("b", "s2", "not-in-source"), entry("b", "s3", "unclear"),
      entry("c", "s1", "contradicted"), entry("c", "s2", "not-in-source"), entry("c", "s3", "unclear"),
      entry("d", "s1", "unclear"),
      entry("e", "s1", "not-in-source"),
    ]);
    expect([...undecidedSources(p)].map(([k, v]) => [k, [...v]])).toEqual([["a", ["s2", "s3"]]]);
  });
});

describe("mergeRecheck", () => {
  it("照合し直した組だけ差し替え、ページの判定をまとめ直す", () => {
    const saved = profile([
      entry("a", "s1", "not-in-source"), entry("a", "s2", "unclear"), entry("b", "s2", "supported"),
    ]);
    const merged = mergeRecheck(saved, profile([entry("a", "s2", "supported")], { checkedAt: "new", checkedBy: "m2" }));
    expect(merged.entries.map((e) => e.verdict)).toEqual(["not-in-source", "supported", "supported"]);
    expect(merged).toMatchObject({ verdict: "supported", checkedAt: "new", checkedBy: "m2", claimHash: "h" });
  });
});

describe("照合し直しの後始末", () => {
  it("AI を呼ばなかったときは、前に照合したモデル名を残す", () => {
    const saved = profile([entry("a", "s1", "not-in-source"), entry("a", "s2", "unclear")]);
    expect(mergeRecheck(saved, profile([entry("a", "s2", "source-missing")], { checkedBy: "local" })).checkedBy).toBe("m1");
  });
  it("裏づけが見つかった照合し直しは、直した数にも済まなかった数にも入れない", () => {
    const step = { kind: "recheck" as const, wikiId: "t", title: "t" };
    const base = { tidy: [], checkedCount: 0, finishedAt: "" };
    const cleared = { ...base, sourceCheck: [{ step, ok: true }] };
    expect([countFixed(cleared), countNotFixed(cleared)]).toEqual([0, 0]);
    const left = { ...base, sourceCheck: [{ step, ok: true, stillFlagged: true }] };
    expect([countFixed(left), countNotFixed(left)]).toEqual([0, 1]);
  });
});

describe("decideRevision", () => {
  const kind = (entries: SourceCheckEntry[], isExcluded: (id: string) => boolean = none) =>
    decideRevision(profile(entries), titleOf, isExcluded).kind;

  it("決まらない文だけなら作り直さず残す", () => {
    expect(kind([entry("a", "s1", "not-in-source"), entry("a", "s2", "unclear")])).toBe("leave");
  });
  it("決まらない文があっても、直せる文は直す", () => {
    expect(kind([entry("a", "s1", "not-in-source"), entry("a", "s2", "unclear"), entry("b", "s1", "not-in-source")])).toBe("revise");
  });
  it("照合し直して裏づけが見つかれば何もしない", () => {
    expect(kind([entry("a", "s1", "not-in-source"), entry("a", "s2", "supported")])).toBe("settled");
  });
  it("裏づけと食い違いの両方になれば併記する", () => {
    expect(kind([entry("a", "s1", "contradicted"), entry("a", "s2", "supported")])).toBe("reconcile");
  });
  it("どの文かの記録が無い判定だけ、資料から作り直す", () => {
    expect(kind([entry(null, "s1", "not-in-source"), entry(null, "s2", "unclear")])).toBe("rewrite");
    expect(kind([entry(null, "s1", "not-in-source")])).toBe("rewrite");
  });
  it("材料が「参照しない」の出典だけなら残す", () => {
    expect(kind([entry("a", "s1", "not-in-source")], (id) => id === "s1")).toBe("leave");
    expect(kind([entry("a", "s1", "contradicted"), entry("a", "s2", "supported")], (id) => id === "s1")).toBe("leave");
  });
});
