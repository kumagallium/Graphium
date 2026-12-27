// @vitest-environment jsdom
// 素材の再共有で、置き換わった古い実体を片付ける（ほかが指している・読めないものがあるときは消さない）。

import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { shareMedia } from "./share-media";

const ROOT = "/shared";
const BLOB = "/blobs";
const author = { name: "Ada", email: "a@b.co" };

const entries = new Map<string, string>();
const blobs = new Set<string>();
let media = "";
let skippedInNotes: string[] = [];

beforeEach(() => {
  localStorage.clear();
  entries.clear();
  blobs.clear();
  skippedInNotes = [];
  setSharedFolders([{ ...createSharedFolder(ROOT), blobRoot: BLOB }]);
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, a: any) => {
    switch (cmd) {
      case "read_media_file":
        return btoa(media);
      case "shared_blob_write":
        blobs.add(a.hash);
        return null;
      case "shared_blob_exists":
        return blobs.has(a.hash);
      case "shared_blob_delete":
        blobs.delete(a.hash);
        return null;
      case "shared_write":
        entries.set(`${a.entryType}/${a.id}`, a.content);
        return null;
      case "shared_read": {
        const v = entries.get(`${a.entryType}/${a.id}`);
        if (!v) throw new Error("not found");
        return v;
      }
      case "shared_list":
        return {
          entries: [...entries].filter(([k]) => k.startsWith(`${a.entryType}/`)).map(([, v]) => v),
          skipped: a.entryType === "notes" ? skippedInNotes : [],
          truncated: false,
        };
      case "shared_versions_list":
        return [];
      default:
        throw new Error(`unmocked: ${cmd}`);
    }
  });
});

const entry = (sharedRef?: MediaIndexEntry["sharedRef"]): MediaIndexEntry => ({
  fileId: "m1",
  name: "photo.jpg",
  type: "image",
  mimeType: "image/jpeg",
  url: "file-media://m1",
  thumbnailUrl: "",
  uploadedAt: "2026-05-04T00:00:00Z",
  usedIn: [],
  ...(sharedRef ? { sharedRef } : {}),
});

async function share(bytes: string, previous?: MediaIndexEntry["sharedRef"]) {
  media = bytes;
  const r = await shareMedia(entry(previous), { sharedRoot: ROOT, blobRoot: BLOB, author });
  if (!r.ok) throw new Error(r.error);
  return r.sharedRef;
}

describe("shareMedia — 再共有の片付け", () => {
  it("置き換えた古い実体を消し、新しい実体は残す", async () => {
    const first = await share("before");
    const second = await share("after", first);
    expect(blobs.has(first.blobHash!)).toBe(false);
    expect(blobs.has(second.blobHash!)).toBe(true);
  });

  it("中身が同じなら何も消さない", async () => {
    const first = await share("same");
    await share("same", first);
    expect(blobs.has(first.blobHash!)).toBe(true);
  });

  it("ほかの共有物が同じ実体を指していれば残す", async () => {
    const first = await share("before");
    await share("before"); // 別の素材として同じ中身を共有
    await share("after", first);
    expect(blobs.has(first.blobHash!)).toBe(true);
  });

  it("読めない共有物があるときは消さない", async () => {
    const first = await share("before");
    skippedInNotes = ["0192a000-0000-7000-8000-000000000001"];
    await share("after", first);
    expect(blobs.has(first.blobHash!)).toBe(true);
  });
});
