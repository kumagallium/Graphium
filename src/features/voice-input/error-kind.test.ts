import { describe, expect, it } from "vitest";
import { micErrorKind } from "./error-kind";

describe("micErrorKind", () => {
  it("Rust のエラーの文字から案内の種類を選ぶ", () => {
    expect(micErrorKind("mic-denied")).toBe("mic-denied");
    expect(micErrorKind("no-input-device")).toBe("no-device");
    expect(micErrorKind("stream error")).toBe("failed");
  });
});
