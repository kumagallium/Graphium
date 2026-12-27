import { describe, expect, it } from "vitest";
import { Paperclip } from "lucide-react";
import { memoTargetIcon } from "./MemoTargetChip";

describe("付け先の素材の種類が prototype の名前", () => {
  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])("%s は既定のアイコン", (type) => {
    expect(memoTargetIcon("asset", type as never)).toBe(Paperclip);
  });
});
