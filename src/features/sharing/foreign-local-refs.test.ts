// @vitest-environment jsdom
// 複製・共有への反映・前の版へ戻す、の通し。共有フォルダに書かれるもの（本文・読める写し）まで見る
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("./fork-base", () => ({ saveForkBase: vi.fn() }));

import { rememberTranscript } from "../../blocks/meeting-transcript/transcript-cache";
import type { GraphiumDocument } from "../../lib/document-types";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import { clearAssetTextCache, primeAssetText } from "../data-import/asset-text";
import { forgetOwnSharedBody, isOwnSharedBody } from "../../lib/storage/shared/own-body";
import type { AuthorIdentity } from "../document-provenance/types";
import { buildProvZipFiles } from "../prov-export/bulk-export";
import { __resetAiGateForTest, setAiGateIndexes } from "../source-trust/ai-gate";
import { forkSharedNote } from "./fork-note";
import { localRefPolicyFor, type SharedContent } from "./local-refs";
import { shareNote, type ShareNoteOptions } from "./share-note";
import { unshareEntry } from "./unshare-entry";
import { restoreSharedVersion, setAcceptsUpdates, updateSharedNoteFromCopy } from "./update-shared-note";

const ROOT = "/tmp/shared";
const ada: AuthorIdentity = { name: "Ada", email: "ada@x.co" };
const bob: AuthorIdentity = { name: "Bob", email: "bob@x.co" };

// この端末にある素材（表・録音・画像）と、それを使っている自分のノート
const TABLE = "11111111-1111-4111-8111-111111111111";
const RECORDING = "22222222-2222-4222-8222-222222222222";
const IMAGE = "33333333-3333-4333-8333-333333333333";
const MY_NOTE = "44444444-4444-4444-8444-444444444444";
// 相手の端末にある素材
const THEIR_TABLE = "99999999-9999-4999-8999-999999999999";

const HEAD = "範囲の中の行";
const TAIL = "範囲の外の行";
const SPEECH = "録音の中の発言";

const table = (fileId: string, endRow = 2) => ({
  id: "t1",
  type: "dataTable",
  props: {
    caption: "測定",
    source: JSON.stringify({
      kind: "delimited-file",
      fileName: "a.csv",
      fileId,
      importedAt: "t",
      options: { headerRow: 1, endRow, delimiter: "comma", collapseConsecutive: false },
    }),
  },
  children: [],
});
const recording = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  type: "meetingTranscript",
  props: { recordingId: "r1", fileId: RECORDING, startedAt: "2026-12-25", maskSensitive: false, expanded: false, ...over },
  children: [],
});
const image = { id: "i1", type: "image", props: { url: `file-media://${IMAGE}`, name: "p.png" }, children: [] };
const text = (value: string) => ({ id: "x1", type: "paragraph", props: {}, content: [{ type: "text", text: value, styles: {} }], children: [] });
/** 計画の表。行「こね」が noteId のノートにつながっている */
const cell = (value: string) => ({ type: "tableCell", content: [{ type: "text", text: value, styles: {} }] });
const planTable = {
  id: "r1",
  type: "table",
  content: { type: "tableContent", rows: [{ cells: [cell("工程")] }, { cells: [cell("@こね")] }] },
  children: [],
};
const rowLink = (noteId: string) => ({ tableMeta: { r1: { columns: { 工程: ["note-link"] }, noteLinks: { "@こね": noteId } } } });

const docOf = (blocks: unknown[], over: Partial<GraphiumDocument> = {}, page: Record<string, unknown> = {}): GraphiumDocument =>
  ({
    version: 5,
    title: "手順",
    pages: [{ id: "p1", title: "手順", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...over,
  }) as unknown as GraphiumDocument;

/** 共有フォルダの偽物。読み書きの中身を手で差し替えられる */
const files = new Map<string, string>();
const versions = new Map<string, string>();
const readable: { markdown: string | null; prov: string | null }[] = [];
const decode = (stored: string): GraphiumDocument =>
  JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(stored).body_base64), (c) => c.charCodeAt(0))));
const bodyOf = (id: string) => decode(files.get(id)!);
const bytesOf = (id: string) => Uint8Array.from(atob(JSON.parse(files.get(id)!).body_base64), (c) => c.charCodeAt(0));
/** 試験の準備: 共有の本文を差し替える */
function rewriteBody(id: string, blocks: unknown[], page: Record<string, unknown> = {}) {
  const stored = JSON.parse(files.get(id)!);
  const bytes = new TextEncoder().encode(JSON.stringify(docOf(blocks, {}, page)));
  stored.body_base64 = btoa(String.fromCharCode(...bytes));
  files.set(id, JSON.stringify(stored));
}

/** 手元のノート（読み出しの代わり） */
const myNotes = new Map<string, GraphiumDocument>();
const loadNote = async (id: string) => myNotes.get(id) ?? null;
const localRefs = (doc: GraphiumDocument, shared: SharedContent) => localRefPolicyFor(doc, shared, loadNote);
const share = (over: Partial<ShareNoteOptions> = {}): ShareNoteOptions => ({
  root: ROOT,
  author: bob,
  blobRoot: "/tmp/blobs",
  hideSourceIds: "keep",
  readable: { noteId: "n" },
  ...over,
});

async function shareAs(author: AuthorIdentity, doc: GraphiumDocument) {
  const r = await shareNote(doc, share({ author }));
  if (!r.ok) throw new Error(r.error);
  return { id: r.doc.sharedRef!.id, doc: r.doc };
}
async function forkResult(id: string) {
  const r = await forkSharedNote(id, { root: ROOT, isLocalNote: (noteId) => noteId === MY_NOTE, localRefs });
  if (!r.ok) throw new Error(r.error);
  return r;
}
const fork = async (id: string) => (await forkResult(id)).doc;
/** 共有フォルダに書いたもの全部を 1 つの文字にする */
const everythingShared = () => [...files.values()].map((v) => JSON.stringify(decode(v))).join("\n") + JSON.stringify(readable);
const readMediaCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === "read_media_file");

beforeEach(() => {
  localStorage.clear();
  files.clear();
  versions.clear();
  readable.length = 0;
  myNotes.clear();
  setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args: any) => {
    switch (cmd) {
      case "shared_write": {
        const current = files.get(args.id);
        if (current !== undefined) versions.set(`v${versions.size}`, current);
        files.set(args.id, args.content);
        return null;
      }
      case "shared_read": {
        const stored = files.get(args.id);
        if (stored === undefined) throw new Error("not found");
        return stored;
      }
      case "shared_version_read":
        return versions.get(args.name);
      case "shared_delete":
        files.set(args.id, args.tombstoneContent);
        return null;
      case "shared_readable_sync":
        if (args.markdown !== null) readable.push(args);
        return null;
      default:
        throw new Error(`unmocked: ${cmd}`);
    }
  });
  setAiGateIndexes({
    notes: [{ noteId: MY_NOTE }],
    media: [TABLE, RECORDING, IMAGE].map((fileId) => ({ fileId, usedIn: [{ noteId: MY_NOTE }] })),
  });
  // この端末では、どちらも画面で開いて読み終えている（読める写しは、読めているものだけを書き出す）
  primeAssetText(TABLE, `項目\n${HEAD}\n${TAIL}\n`);
  rememberTranscript(RECORDING, [{ track: null, startMs: 0, text: SPEECH }]);
});
afterEach(() => {
  clearAssetTextCache();
  rememberTranscript(RECORDING, []);
  __resetAiGateForTest();
});

describe("読める写し", () => {
  it("自分のノートの表の行（読む範囲まで）が出る。録音の発言は出ない", async () => {
    await shareAs(bob, docOf([table(TABLE), recording()]));
    expect(readable[0].markdown).toContain(HEAD);
    expect(readable[0].markdown).not.toContain(TAIL);
    // 発言は録音の素材の側にあり、共有の本文にも入らない（readable-copy.ts）
    expect(readable[0].markdown).not.toContain(SPEECH);
  });
});

describe("素材の持ち主の扱い", () => {
  it("複製して共有し直す: 本文は残り、手元の素材は読み出さない。外れた数が分かる", async () => {
    const { id } = await shareAs(ada, docOf([text("ふつうの本文")]));
    rewriteBody(id, [text("ふつうの本文"), image, table(TABLE), recording()]);
    const { doc: mine, dropped } = await forkResult(id);
    expect(dropped).toBe(3);
    files.clear();
    readable.length = 0;

    const again = await shareNote(mine, share());
    expect(again.ok).toBe(true);
    expect(readMediaCalls()).toEqual([]);
    const written = everythingShared();
    expect(written).toContain("ふつうの本文");
    for (const absent of [HEAD, SPEECH, TABLE, RECORDING, IMAGE]) expect(written, absent).not.toContain(absent);
  });

  it("複製した計画の来歴を書き出す: 行につながるのは、自分がつないだノートだけ", async () => {
    const mine = docOf([text(HEAD)], { title: "手元のノート" });
    myNotes.set(MY_NOTE, mine);
    const { id } = await shareAs(ada, docOf([planTable], { kind: "plan" }));
    rewriteBody(id, [planTable], rowLink(MY_NOTE));
    const plan = { ...(await fork(id)), kind: "plan" } as GraphiumDocument;
    // 行からノートを作れる形に戻っている
    expect(JSON.stringify(plan.pages[0])).not.toContain("@こね");

    const entry = (noteId: string, over = {}) => ({ noteId, title: noteId, modifiedAt: "t", createdAt: "t", headings: [], labels: [], outgoingLinks: [], ...over });
    const index = { version: 1, updatedAt: "t", notes: [entry("plan", { kind: "plan" }), entry(MY_NOTE)] } as any;
    const zipOf = async (doc: GraphiumDocument) =>
      [...(await buildProvZipFiles(["plan"], async (n) => (n === "plan" ? doc : mine), { noteIndex: index })).files.values()].join("\n");
    expect(await zipOf(plan)).not.toContain(MY_NOTE);
    // 自分でつないだ行なら、そのノートも入る
    const linked = { ...plan, pages: [{ ...plan.pages[0], ...rowLink(MY_NOTE) }] } as unknown as GraphiumDocument;
    expect(await zipOf(linked)).toContain(MY_NOTE);
  });

  it("前の版へ戻しても、読める写しに中身が出ない", async () => {
    const { id } = await shareAs(ada, docOf([text("v1")]));
    rewriteBody(id, [text("v1"), table(TABLE), recording()]);
    const crafted = JSON.parse(files.get(id)!);
    const { computeSharedEntryHash } = await import("../../lib/storage/shared");
    const bytes = Uint8Array.from(atob(crafted.body_base64), (c) => c.charCodeAt(0));
    crafted.entry.hash = await computeSharedEntryHash(crafted.entry, bytes);
    versions.set("old", JSON.stringify(crafted));
    readable.length = 0;

    const r = await restoreSharedVersion(id, "old", { root: ROOT, author: bob, readable: { noteId: "n" }, localRefs });
    expect(r).toMatchObject({ ok: true });
    expect(readable[0].markdown).toContain("v1");
    expect(readable[0].markdown).not.toContain(HEAD);
    expect(readable[0].markdown).not.toContain(SPEECH);
  });
});

describe("ふつうの受け渡しは今までどおり", () => {
  it("相手の素材を指す id は、複製にも、共有への反映にもそのまま残る", async () => {
    const { id } = await shareAs(ada, docOf([text("v1"), table(THEIR_TABLE)]));
    expect((await setAcceptsUpdates(id, true, { root: ROOT, author: ada })).ok).toBe(true);
    const mine = await fork(id);
    expect(mine.pages[0].blocks[1]).toEqual(table(THEIR_TABLE));
    expect((await updateSharedNoteFromCopy(mine, share())).ok).toBe(true);
    expect(bodyOf(id).pages[0].blocks[1]).toEqual(table(THEIR_TABLE));
  });

  it("自分の共有を自分で複製すると、表も録音もそのまま使え、共有し直した読める写しにも表が出る", async () => {
    const { id, doc } = await shareAs(bob, docOf([table(TABLE), recording()]));
    myNotes.set(MY_NOTE, doc);
    const mine = await fork(id);
    expect(mine.pages[0].blocks).toEqual([table(TABLE), recording()]);
    readable.length = 0;
    await shareAs(bob, mine);
    expect(readable[0].markdown).toContain(HEAD);
  });

  it("前の複製で自分が足した表は、最新の版から複製し直しても残る", async () => {
    // 自分の写しに表を足して共有へ反映し、そのあと最新の版から複製する
    const { id } = await shareAs(ada, docOf([text("v1")]));
    expect((await setAcceptsUpdates(id, true, { root: ROOT, author: ada })).ok).toBe(true);
    const first = await fork(id);
    const edited = { ...first, pages: [{ ...first.pages[0], blocks: [text("v2"), table(TABLE)] }] } as unknown as GraphiumDocument;
    expect((await updateSharedNoteFromCopy(edited, share())).ok).toBe(true);
    myNotes.set(MY_NOTE, edited);
    expect((await fork(id)).pages[0].blocks[1]).toEqual(table(TABLE));
  });
});

describe("自分が共有したままの中身", () => {
  const MINE = [table(TABLE), recording(), planTable];
  const shareMine = () => shareAs(bob, docOf(MINE, {}, rowLink(MY_NOTE)));

  it("元のノートが手元に無くても、表・録音・行のつながりを持ったまま複製できる", async () => {
    const { id } = await shareMine();
    const { doc, dropped } = await forkResult(id);
    expect(doc.pages[0].blocks).toEqual(MINE);
    expect(doc.pages[0].tableMeta).toEqual(rowLink(MY_NOTE).tableMeta);
    expect(dropped).toBe(0);
  });

  it("中身が変わっていれば、手元のノートと照らして決める", async () => {
    const { id, doc: mine } = await shareMine();
    rewriteBody(id, [...MINE, text("足した文")], rowLink(MY_NOTE));
    const { doc, dropped } = await forkResult(id);
    expect(dropped).toBe(2);
    expect(doc.pages[0].tableMeta?.r1?.noteLinks).toBeUndefined();
    // 元のノートが手元にあれば、そこにある参照は残る
    myNotes.set(MY_NOTE, mine);
    const again = await forkResult(id);
    expect(again.dropped).toBe(0);
    expect(again.doc.pages[0].tableMeta).toEqual(rowLink(MY_NOTE).tableMeta);
  });

  /** 元のノートは手元にあるが、共有したあとに本文を消してある。残っているのは共有の記録だけ */
  const keepEmptied = (doc: GraphiumDocument, sharedRef = doc.sharedRef) => {
    myNotes.set(MY_NOTE, { ...doc, sharedRef, pages: [{ ...doc.pages[0], blocks: [], tableMeta: undefined }] });
    setAiGateIndexes({ notes: [{ noteId: MY_NOTE, sharedEntryId: doc.sharedRef!.id }] });
  };

  it("控えが無くても、元のノートに残る共有の記録と同じ中身なら、何も外れない", async () => {
    const { id, doc: mine } = await shareMine();
    forgetOwnSharedBody(id);
    expect((await forkResult(id)).dropped).toBe(2);

    keepEmptied(mine);
    const { doc, dropped } = await forkResult(id);
    expect(doc.pages[0].blocks).toEqual(MINE);
    expect(doc.pages[0].tableMeta).toEqual(rowLink(MY_NOTE).tableMeta);
    expect(dropped).toBe(0);
    // 本文だけのハッシュをまだ持たない古い記録でも分かる
    keepEmptied(mine, { ...mine.sharedRef!, bodyHash: undefined });
    expect((await forkResult(id)).dropped).toBe(0);

    // 記録と違う中身なら、手元のノートと照らして決める
    rewriteBody(id, [...MINE, text("足した文")], rowLink(MY_NOTE));
    keepEmptied(mine);
    expect((await forkResult(id)).dropped).toBe(2);
  });

  it("共有側にしか無かった欄を写した本文は、元のノートの記録と同じでも、手元のノートと照らして決める", async () => {
    const { id, doc: mine } = await shareMine();
    const stored = JSON.parse(files.get(id)!);
    stored.body_base64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ ...decode(files.get(id)!), newerField: 1 }))));
    files.set(id, JSON.stringify(stored));
    const again = await shareNote(mine, share());
    if (!again.ok) throw new Error(again.error);
    expect(JSON.stringify(bodyOf(id))).toContain("newerField");
    keepEmptied(again.doc);
    expect((await forkResult(id)).dropped).toBe(2);
  });

  it("共有への反映でも、手元の写しだけで作った本文を控える", async () => {
    const { id } = await shareAs(ada, docOf([text("v1")]));
    expect((await setAcceptsUpdates(id, true, { root: ROOT, author: ada })).ok).toBe(true);
    const mine = await fork(id);
    expect((await updateSharedNoteFromCopy(mine, share())).ok).toBe(true);
    expect(await isOwnSharedBody(id, bytesOf(id))).toBe(true);

    const stored = JSON.parse(files.get(id)!);
    stored.body_base64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ ...decode(files.get(id)!), newerField: 1 }))));
    files.set(id, JSON.stringify(stored));
    const next = await fork(id);
    expect((await updateSharedNoteFromCopy(next, share())).ok).toBe(true);
    expect(JSON.stringify(bodyOf(id))).toContain("newerField");
    expect(await isOwnSharedBody(id, bytesOf(id))).toBe(false);
  });

  it("控えるのは、手元の文書だけで作った本文。共有をやめたら控えも消える", async () => {
    const { id, doc } = await shareMine();
    expect(await isOwnSharedBody(id, bytesOf(id))).toBe(true);
    // 新しい版のアプリが足した欄が共有側にあると、更新のときにその欄を写す
    const stored = JSON.parse(files.get(id)!);
    stored.body_base64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ ...decode(files.get(id)!), newerField: 1 }))));
    files.set(id, JSON.stringify(stored));
    expect((await shareNote(doc, share())).ok).toBe(true);
    expect(JSON.stringify(bodyOf(id))).toContain("newerField");
    expect(await isOwnSharedBody(id, bytesOf(id))).toBe(false);

    const second = await shareMine();
    const body = bytesOf(second.id);
    expect(await isOwnSharedBody(second.id, body)).toBe(true);
    expect((await unshareEntry(second.id, { root: ROOT, author: bob })).ok).toBe(true);
    expect(await isOwnSharedBody(second.id, body)).toBe(false);
  });
});

describe("表と録音の見せ方は、自分のノートに合わせる", () => {
  it("表の読む範囲は、自分のノートの範囲", async () => {
    const { id, doc } = await shareAs(bob, docOf([table(TABLE)]));
    myNotes.set(MY_NOTE, doc);
    rewriteBody(id, [table(TABLE, 99)]);
    const mine = await fork(id);
    readable.length = 0;
    await shareAs(bob, mine);
    expect(readable[0].markdown).toContain(HEAD);
    expect(readable[0].markdown).not.toContain(TAIL);
  });

  it("録音を伏せる印・展開済みの印は、自分のノートの印", async () => {
    for (const mark of [{ maskSensitive: true }, { expanded: true }]) {
      const { id, doc } = await shareAs(bob, docOf([recording(mark)]));
      expect(JSON.stringify(readable), JSON.stringify(mark)).not.toContain(SPEECH);
      myNotes.set(MY_NOTE, doc);
      rewriteBody(id, [recording()]);
      await shareAs(bob, await fork(id));
      expect(JSON.stringify(readable), JSON.stringify(mark)).not.toContain(SPEECH);
    }
  });
});
