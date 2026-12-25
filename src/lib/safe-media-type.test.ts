import { describe, expect, it } from "vitest";
import { isActiveMediaType, safeMediaType } from "./safe-media-type";

describe("safeMediaType", () => {
  it("動かない種類は、名前だけに整えて通す", () => {
    expect(safeMediaType("image/png")).toBe("image/png");
    expect(safeMediaType("IMAGE/JPEG; q=1")).toBe("image/jpeg");
    expect(safeMediaType("application/pdf")).toBe("application/pdf");
    expect(safeMediaType("text/plain; charset=utf-8")).toBe("text/plain");
    expect(safeMediaType("text/csv")).toBe("text/csv");
    expect(safeMediaType("audio/wav")).toBe("audio/wav");
    expect(safeMediaType("video/mp4")).toBe("video/mp4");
    expect(safeMediaType("application/json")).toBe("application/json");
    expect(safeMediaType("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(safeMediaType("chemical/x-cif")).toBe("chemical/x-cif");
  });

  it("image/svg+xml は残す（<img> で見せるのに要る）", () => {
    expect(safeMediaType("image/svg+xml")).toBe("image/svg+xml");
    expect(isActiveMediaType("image/svg+xml")).toBe(false);
  });

  it("文書として動く種類は、動かない種類に置き換える", () => {
    expect(safeMediaType("text/html")).toBe("text/plain");
    expect(safeMediaType("Text/HTML; charset=utf-8")).toBe("text/plain");
    expect(safeMediaType("application/xhtml+xml")).toBe("application/octet-stream");
    expect(safeMediaType("text/xml")).toBe("text/plain");
    expect(safeMediaType("application/xml")).toBe("application/octet-stream");
    expect(safeMediaType("application/rss+xml")).toBe("application/octet-stream");
    expect(safeMediaType("application/x-mimearchive")).toBe("application/octet-stream");
    expect(safeMediaType("multipart/x-mixed-replace; boundary=x")).toBe("application/octet-stream");
    expect(safeMediaType("message/rfc822")).toBe("application/octet-stream");
  });

  it("スクリプト・スタイルとして読める種類は、動かない種類に置き換える", () => {
    for (const t of [
      "text/javascript",
      "application/javascript",
      "application/x-javascript",
      "text/ecmascript",
      "application/ecmascript",
      "text/jscript",
      "text/livescript",
      "application/wasm",
    ]) {
      expect(isActiveMediaType(t)).toBe(true);
      expect(["text/plain", "application/octet-stream"]).toContain(safeMediaType(t));
    }
    expect(safeMediaType("text/css")).toBe("text/plain");
  });

  it("形が崩れた申告は application/octet-stream にする", () => {
    expect(safeMediaType("")).toBe("application/octet-stream");
    expect(safeMediaType(null)).toBe("application/octet-stream");
    expect(safeMediaType(undefined)).toBe("application/octet-stream");
    expect(safeMediaType("image/png, text/html")).toBe("application/octet-stream");
    expect(safeMediaType("text/html\r\nX-Injected: 1")).toBe("application/octet-stream");
    expect(safeMediaType("not a type")).toBe("application/octet-stream");
    expect(safeMediaType("image/")).toBe("application/octet-stream");
    expect(isActiveMediaType("image/png, text/html")).toBe(true);
  });
});
