import { describe, expect, it } from "vitest";
import { HIDDEN_RELATION, maskExcludedRelations, pickExistingAtoms, withoutExcludedIds } from "./ai-send-filters";

const isExcluded = (id: string) => id.startsWith("x");

describe("pickExistingAtoms", () => {
  const metas = new Map([
    ["a", { kind: "atom", title: "A" }],
    ["xb", { kind: "atom", title: "除外" }],
    ["c", { kind: "atom", title: "ゴミ箱" }],
    ["d", { kind: "claim", title: "知見" }],
  ]);

  it("外れた洞察は、題の一覧にも照合先にも入れない", () => {
    const r = pickExistingAtoms(metas, new Set(["c"]), isExcluded);
    expect(r.refs.map((x) => x.id)).toEqual(["a", "c"]);
    expect([...r.docIds]).toEqual(["a"]);
  });
});

describe("withoutExcludedIds", () => {
  it("作り直しの元の知見から、外れたものを落とす", () => {
    expect(withoutExcludedIds(["a", "xb", "c"], isExcluded)).toEqual(["a", "c"]);
  });
});

describe("maskExcludedRelations", () => {
  it("外れたページの id は伏せ、数は変えない", () => {
    const [s] = maskExcludedRelations([{ relatedClaims: ["a", "xb"] }], isExcluded);
    expect(s.relatedClaims).toEqual(["a", HIDDEN_RELATION]);
  });
});
