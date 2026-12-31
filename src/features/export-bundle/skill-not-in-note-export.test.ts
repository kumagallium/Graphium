// @vitest-environment jsdom
// 自作スキルが、通常ノートの書き出しに混ざらない。架空のノートとスキルを 1 件ずつ、
// 実際のローカル保存と書き出しに通し、受け取った ZIP を展開して本文で照合する。
import { it, expect, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { unzipSync, strFromU8 } from "fflate";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { takeSnapshot, loadSnapshot, listSnapshots } from "../version-snapshots/snapshot-store";
import { LocalStorageProvider } from "../../lib/storage/providers/local";
import type { GraphiumDocument } from "../../lib/document-types";

const downloads: Blob[] = [];
vi.mock("../../lib/download-file", () => ({
  downloadBlob: vi.fn(async (blob: Blob) => { downloads.push(blob); }),
}));
vi.mock("../navigation/index-file", () => ({ readIndexFile: async () => null }));
vi.mock("../mobile-capture/capture-store", () => ({ readCaptureIndex: async () => null }));
vi.mock("../asset-browser/media-index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../asset-browser/media-index")>()),
  readMediaIndex: async () => null,
}));
vi.mock("../identity/store", () => ({ loadAuthorIdentity: () => null }));
import { exportBackupZip } from "../markdown-export/bulk-export";
import { exportBundle } from "./download";
import { DEFAULT_EXPORT_OPTIONS } from "./options";
import { __setTrustFileForTest } from "../source-trust/trust-store";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { setAiGateIndexes } from "../source-trust/ai-gate";

function doc(title: string, text: string, source: "human" | "skill"): GraphiumDocument {
  const now = "2026-07-03T00:00:00.000Z";
  return {
    version: 5, title, source,
    pages: [{id: "p" + title, title, blocks: [{id: "b" + title, type:"paragraph", props:{}, content:[{type:"text",text,styles:{}}], children:[]}],labels:{},provLinks:[],knowledgeLinks:[]}],
    createdAt: now, modifiedAt: now,
    ...(source === "skill" ? { skillMeta: {description: "架空の設定文"} } : {}),
  } as unknown as GraphiumDocument;
}

async function zipInfo() {
  const blob = downloads[downloads.length - 1];
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const paths = Object.keys(files).sort();
  const withSkill = paths.filter(k => strFromU8(files[k]).includes("ToySkillContent"));
  const withNote = paths.filter(k => strFromU8(files[k]).includes("ToyNoteContent"));
  const withPrevious = paths.filter(k => strFromU8(files[k]).includes("OriginalSnapshotOnly"));
  const withLabel = paths.filter(k => strFromU8(files[k]).includes("EarlierSavedVersion"));
  return {paths, withSkill, withNote, withPrevious, withLabel};
}

it("全ノートの書き出しにスキルが入らず、バックアップには skills/ に 1 回だけ入る", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("通信は禁止"); }));
  const provider = new LocalStorageProvider({dbName:"audit-fiction-only"});
  __setTrustFileForTest(emptyTrustFile());
  setAiGateIndexes({notes:[],media:[],memos:[]});
  const noteId = await provider.createFile("ToyNote", doc("ToyNote", "OriginalSnapshotOnly", "human"));
  const saved = await takeSnapshot(provider, noteId, await provider.loadFile(noteId), "EarlierSavedVersion");
  await provider.saveFile(noteId, doc("ToyNote", "ToyNoteContent", "human"));
  await provider.createSkillFile("ToySkill", doc("ToySkill", "ToySkillContent", "skill"));
  const listed = (await provider.listFiles()).map(f => f.name);
  const skills = (await provider.listSkillFiles()).map(f => f.name);
  const all = await exportBundle(provider, "all", DEFAULT_EXPORT_OPTIONS);
  const allZip = await zipInfo();
  const one = await exportBundle(provider, [noteId], DEFAULT_EXPORT_OPTIONS);
  const oneZip = await zipInfo();
  const backup = await exportBackupZip(provider);
  const backupZip = await zipInfo();
  const savedVersions = await listSnapshots(provider, noteId);
  const oldDoc = await loadSnapshot(provider, saved.meta.id);
  const priorText = oldDoc?.pages[0].blocks[0].content[0].text;
  const currentText = (await provider.loadFile(noteId)).pages[0].blocks[0].content[0].text;
  expect(fetch).not.toHaveBeenCalled();
  // 一覧の段階で分かれている（書き出しの側で隠しているのではない）
  expect(listed).toEqual(["ToyNote.graphium.json"]);
  expect(skills).toEqual(["ToySkill.skill.graphium.json"]);
  expect(all.failed + one.failed + backup.failed).toBe(0);

  expect(all.notes).toBe(1);
  expect(allZip.withSkill).toEqual([]);
  expect(allZip.withNote).toEqual(["notes/ToyNote.jsonld", "notes/ToyNote.md"]);
  expect(one.notes).toBe(1);
  expect(oneZip.withSkill).toEqual([]);

  expect(backup.exported).toBe(2);
  expect(backupZip.withNote).toEqual(["notes/ToyNote.graphium.json"]);
  expect(backupZip.withSkill).toEqual(["skills/ToySkill.graphium.json"]);

  // 手で残した版は端末に残るが、どの ZIP にも入らない
  expect(saved.status).toBe("created");
  expect(savedVersions).toHaveLength(1);
  expect(priorText).toBe("OriginalSnapshotOnly");
  expect(currentText).toBe("ToyNoteContent");
  for (const zip of [allZip, oneZip, backupZip]) {
    expect(zip.withPrevious).toEqual([]);
    expect(zip.withLabel).toEqual([]);
  }
  vi.unstubAllGlobals();
});
