// 書けた保存の来歴を、次に書く文書の土台にする（saved-provenance.ts）
import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { withSavedProvenance } from "./saved-provenance";

type Provenance = NonNullable<GraphiumDocument["documentProvenance"]>;
const prov = (n: number): Provenance =>
  ({ revisions: Array.from({ length: n }, (_, i) => ({ id: `rev_${i + 1}` })) }) as unknown as Provenance;
const docWith = (documentProvenance: Provenance | undefined): GraphiumDocument =>
  ({ title: "t", pages: [], documentProvenance }) as unknown as GraphiumDocument;

describe("withSavedProvenance", () => {
  it("書けた保存がまだ無ければ、そのまま返す", () => {
    const doc = docWith(prov(1));
    expect(withSavedProvenance(doc, null)).toBe(doc);
  });

  it("取り置いた文書の来歴が、最後の保存の土台と同じものなら、書けた来歴へ差し替える（版の記録を消さない）", () => {
    const base = prov(1);
    const saved = prov(2);
    const doc = docWith(base);
    const next = withSavedProvenance(doc, { base, saved });
    expect(next.documentProvenance).toBe(saved);
    expect(next.title).toBe("t");
    expect(doc.documentProvenance).toBe(base); // 元の文書は書き換えない
  });

  it("来歴の無かったノートの最初の保存のあとも、同じく差し替える", () => {
    const saved = prov(1);
    expect(withSavedProvenance(docWith(undefined), { base: undefined, saved }).documentProvenance).toBe(saved);
  });

  it("state が進んだあとに取り置いた文書（来歴が土台と別のもの）は、そのまま返す", () => {
    const base = prov(1);
    const saved = prov(2);
    const doc = docWith(saved);
    expect(withSavedProvenance(doc, { base, saved })).toBe(doc);
  });

  it("外から差し替わった来歴（版の復元など。土台とも書けた来歴とも別）は、そのまま返す", () => {
    const doc = docWith(prov(5));
    expect(withSavedProvenance(doc, { base: prov(1), saved: prov(2) })).toBe(doc);
  });
});
