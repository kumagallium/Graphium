// 回帰テスト: 書き出しに「参照しない」のノート・素材・読み取った文字を入れない。

import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { buildProvZipFiles } from "./bulk-export";

const doc = (title: string) =>
  ({
    version: 5,
    title,
    pages: [{ id: "p", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  }) as unknown as GraphiumDocument;

const asset = (fileId: string) =>
  ({
    fileId,
    name: `${fileId}.png`,
    type: "image",
    mimeType: "image/png",
    url: `file-media://${fileId}`,
    ocrText: `text of ${fileId}`,
    usedIn: [{ noteId: "open" }],
  }) as unknown as MediaIndexEntry;

async function run(excluded?: { noteIds: Set<string>; mediaIds: Set<string>; sourceIds: Set<string>; sharedIds: Set<string> }) {
  return buildProvZipFiles(
    ["open", "hidden"],
    async (id) => doc(id === "hidden" ? "Hidden note" : "Open note"),
    { noteIndex: null, mediaIndex: [asset("ok"), asset("secret")] },
    new Date("2026-01-01T00:00:00Z"),
    {
      markdown: async (d) => d.title,
      materials: { readBytes: async (e) => new TextEncoder().encode(e.fileId) },
      ...(excluded ? { excluded } : {}),
    },
  );
}

const everything = (r: Awaited<ReturnType<typeof run>>) =>
  [...r.files.entries()].flat().join("\n") + [...r.binaries.keys()].join("\n");

describe("buildProvZipFiles — 参照しない", () => {
  it("外したノート・素材・読み取った文字は入らない", async () => {
    const r = await run({ noteIds: new Set(["hidden"]), mediaIds: new Set(["secret"]), sourceIds: new Set(), sharedIds: new Set() });
    expect(r.exported).toBe(1);
    expect(everything(r)).not.toContain("Hidden note");
    expect(everything(r)).not.toContain("secret");
    expect(everything(r)).toContain("text of ok");
  });

  it("指定しなければ今までどおり全部入る", async () => {
    const r = await run();
    expect(r.exported).toBe(2);
    expect(everything(r)).toContain("text of secret");
  });
});
