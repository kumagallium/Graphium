import { describe, expect, it } from "vitest";
import { chatDragKindOf, chatFileKindOf } from "./attach-kind";

describe("chatFileKindOf", () => {
  it("画像は image、PDF・Office（旧形式も）・区切りテキストは document", () => {
    expect(chatFileKindOf({ name: "a.png", type: "image/png" })).toBe("image");
    expect(chatFileKindOf({ name: "a.pdf", type: "application/pdf" })).toBe("document");
    expect(chatFileKindOf({ name: "a.docx", type: "" })).toBe("document");
    expect(chatFileKindOf({ name: "a.doc", type: "" })).toBe("document");
    expect(chatFileKindOf({ name: "a.xls", type: "" })).toBe("document");
    expect(chatFileKindOf({ name: "a.ppt", type: "" })).toBe("document");
    expect(chatFileKindOf({ name: "a.csv", type: "text/csv" })).toBe("document");
  });

  it("動画・音声・SVG・Markdown・不明な拡張子は受けない", () => {
    expect(chatFileKindOf({ name: "a.mp4", type: "video/mp4" })).toBeNull();
    expect(chatFileKindOf({ name: "a.mp3", type: "audio/mpeg" })).toBeNull();
    expect(chatFileKindOf({ name: "a.svg", type: "image/svg+xml" })).toBeNull();
    expect(chatFileKindOf({ name: "a.md", type: "text/markdown" })).toBeNull();
    expect(chatFileKindOf({ name: "a.xyz", type: "" })).toBeNull();
  });
});

describe("chatDragKindOf（ドラッグ中は MIME だけで見分ける）", () => {
  it("画像・PDF・Office・区切りテキストの MIME は受ける", () => {
    expect(chatDragKindOf("image/jpeg")).toBe("image");
    expect(chatDragKindOf("application/pdf")).toBe("document");
    expect(chatDragKindOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("document");
    expect(chatDragKindOf("application/vnd.ms-powerpoint")).toBe("document");
    expect(chatDragKindOf("text/csv")).toBe("document");
  });

  it("text/plain は受けない（.txt や、OS が text/plain を付ける .md は画面全体の取り込みへ）", () => {
    expect(chatDragKindOf("text/plain")).toBeNull();
    expect(chatDragKindOf("text/markdown")).toBeNull();
  });

  it("空の MIME・動画・音声・知らない種類は見分けられないので受けない", () => {
    expect(chatDragKindOf("")).toBeNull();
    expect(chatDragKindOf("video/mp4")).toBeNull();
    expect(chatDragKindOf("audio/mpeg")).toBeNull();
    expect(chatDragKindOf("application/octet-stream")).toBeNull();
  });
});
