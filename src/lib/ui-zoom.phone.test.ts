// @vitest-environment jsdom
// iPhone で、入力欄に触れたときの自動の拡大を止める（viewport の meta を書き換える）

import { describe, expect, it } from "vitest";
import { DEFAULT_VIEWPORT, PHONE_VIEWPORT, lockPhoneAutoZoom } from "./ui-zoom";

describe("lockPhoneAutoZoom", () => {
  it("lockPhoneAutoZoom は iPhone のときだけ viewport を書き換える", () => {
    const meta = document.createElement("meta");
    meta.name = "viewport";
    meta.content = DEFAULT_VIEWPORT;
    document.head.appendChild(meta);
    try {
      lockPhoneAutoZoom(false);
      expect(meta.content).toBe(DEFAULT_VIEWPORT);
      lockPhoneAutoZoom(true);
      expect(meta.content).toBe(PHONE_VIEWPORT);
    } finally {
      meta.remove();
    }
  });
});
