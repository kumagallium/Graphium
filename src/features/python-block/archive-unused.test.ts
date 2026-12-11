// 再実行で使われなくなった図のアーカイブ: 使用先が空のものだけ・ほかで使うものは残す・索引の更新を待つ・時間切れは何もしない

import { describe, expect, it } from "vitest";
import { createEmptyIndex, type MediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { archiveUnusedFigures } from "./archive-unused";

const entry = (fileId: string, usedIn: MediaIndexEntry["usedIn"] = [], extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry =>
  ({ fileId, url: `file-media://${fileId}`, type: "image", name: `${fileId}.png`, mimeType: "image/png", size: 1, uploadedAt: "2026-12-11T00:00:00.000Z", usedIn, ...extra }) as MediaIndexEntry;
const use = (noteId: string) => ({ noteId, noteTitle: noteId, blockId: "b" });

function setup(initial: MediaIndexEntry[]) {
  let index: MediaIndex = { ...createEmptyIndex(), media: initial };
  const commits: MediaIndex[] = [];
  const deps = {
    readIndex: async () => index,
    commit: (i: MediaIndex) => {
      index = i;
      commits.push(i);
    },
    sleep: async () => {},
    intervalMs: 1000,
    timeoutMs: 5000,
  };
  return { deps, commits, get: () => index };
}
const archivedIds = (i: MediaIndex) => i.media.filter((m) => m.archivedAt).map((m) => m.fileId);

describe("archiveUnusedFigures", () => {
  it("使用先が空の図だけアーカイブし、ほかで使っている図は残す（消さない）", async () => {
    const s = setup([entry("gone"), entry("elsewhere", [use("other-note")])]);
    const done = await archiveUnusedFigures(["gone", "elsewhere"], s.deps);
    expect(done).toEqual(["gone"]);
    expect(archivedIds(s.get())).toEqual(["gone"]);
    // 消してはいない（索引に残り、url・usedIn も保たれる）
    expect(s.get().media.find((m) => m.fileId === "elsewhere")?.usedIn).toHaveLength(1);
    expect(s.get().media.find((m) => m.fileId === "gone")?.url).toBe("file-media://gone");
  });

  it("索引の更新（保存）を待つ: 最初は今のノートが使用先に残っていても、空になったらアーカイブする", async () => {
    const s = setup([entry("old", [use("this-note")])]);
    let sleeps = 0;
    const done = await archiveUnusedFigures(["old"], {
      ...s.deps,
      sleep: async () => {
        sleeps++;
        if (sleeps === 2) s.deps.commit({ ...s.get(), media: s.get().media.map((m) => ({ ...m, usedIn: [] })) });
      },
    });
    expect(done).toEqual(["old"]);
    expect(sleeps).toBe(2);
  });

  it("時間切れまで使用先が残るなら何もしない", async () => {
    const s = setup([entry("still", [use("this-note")])]);
    const done = await archiveUnusedFigures(["still"], s.deps);
    expect(done).toEqual([]);
    expect(s.commits).toHaveLength(0);
  });

  it("索引に無い・既にアーカイブ済みは触らない", async () => {
    const s = setup([entry("done", [], { archivedAt: "2026-12-10T00:00:00.000Z" })]);
    const done = await archiveUnusedFigures(["done", "missing"], s.deps);
    expect(done).toEqual([]);
    expect(s.commits).toHaveLength(0);
  });
});
