import { describe, expect, it } from "vitest";

import { maskCodeRegions, unmaskCodeRegions } from "./markdown-code-regions";
import { pushToFreeSlot, takenSlots } from "./placeholder-slots";

describe("番号つきの目印", () => {
  it("本文に書かれている番号を飛ばす", () => {
    const taken = takenSlots("{{GWMATH_0}} {{GWMATH\\_1}} {{GWCODE_2}}", "GWMATH");
    const list: string[] = [];
    expect(pushToFreeSlot(list, "a", taken)).toBe(2);
    expect(pushToFreeSlot(list, "b", taken)).toBe(3);
    expect(list[0]).toBeUndefined();
    expect(list[2]).toBe("a");
  });

  it("本文にコードの目印と同じ文字があっても、コードに化けず、往復で変わらない", () => {
    const md = `\`code\` と ${"{{GWCODE_0}}".repeat(1000)} と {{GWCODE_1}}`;
    const { text, codes } = maskCodeRegions(md);
    expect(text).not.toContain("`code`");
    expect(unmaskCodeRegions(text, codes)).toBe(md);
  });
});
