import { describe, expect, it } from "vitest";
import { statusTextFor } from "./status-text";

describe("statusTextFor", () => {
  it("よくある失敗の番号には、ブラウザと同じ文を添える", () => {
    expect(statusTextFor(400)).toBe("Bad Request");
    expect(statusTextFor(401)).toBe("Unauthorized");
    expect(statusTextFor(500)).toBe("Internal Server Error");
  });

  it("知らない失敗の番号でも空にしない", () => {
    expect(statusTextFor(418)).toBe("HTTP 418");
    expect(statusTextFor(599)).toBe("HTTP 599");
  });

  it("成功の番号は、知らなければ空でよい", () => {
    expect(statusTextFor(200)).toBe("");
  });
});
