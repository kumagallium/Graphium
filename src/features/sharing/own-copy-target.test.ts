// @vitest-environment jsdom
// 自分の共有コピーへの操作の行き先（共有フォルダが複数あるとき）。
// 読めないものがあって言い切れないときは書かないこと、無関係な読めないファイルでは止まらないこと、
// 決まらないときの共有解除が見えている全フォルダから外すことを固定する。

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumDocument } from "../../lib/document-types";
import { newSharedId } from "../../lib/storage/shared/id";
import { clearOwnCopyRoot, getOwnCopyRoot, rememberOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { setSharedFolders, createSharedFolder } from "../../lib/storage/shared/config";
import { LocaleProvider, t } from "../../i18n";
import { resolveBulkTarget, targetFor } from "./bulk-share-plan";
import { ownCopyBlockedMessage, shareTargetFailureMessage } from "./own-copy-message";
import { ProposeChangesDialog } from "./ProposeChangesDialog";
import { SharedEntryComments } from "./SharedEntryComments";
import { shareMedia } from "./share-media";
import { shareNote } from "./share-note";
import { shareReference } from "./share-reference";
import { isOwnCopyUnplaced, resolveShareTarget } from "./share-target";
import { loadAllSharedEntries } from "./shared-library-loader";
import {
  __setSharedLibraryLoaderForTest,
  decideOpenedCopyRoot,
  decideOwnCopyRoot,
  refreshSharedLibrary,
  resolveOwnCopyRoot,
} from "./shared-library-store";
import { unshareOwnCopy } from "./unshare-own-copy";
import { setAcceptsUpdates } from "./update-shared-note";
import { UpdateSharedNoteDialog } from "./UpdateSharedNoteDialog";

const ME = { name: "Ada", email: "ada@example.com" };
const PRIVATE = "/private";
const WIDE = "/wide";

/** key = `${root}|${folder}/${id}` */
const files = new Map<string, string>();
const downRoots = new Set<string>();
const skipped = new Set<string>();
const truncatedFolders = new Set<string>();
const deleteFailRoots = new Set<string>();

beforeEach(() => {
  localStorage.clear();
  files.clear();
  downRoots.clear();
  skipped.clear();
  truncatedFolders.clear();
  deleteFailRoots.clear();
  setSharedFolders([createSharedFolder(PRIVATE, "研究室"), createSharedFolder(WIDE, "組織")]);
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, a: any) => {
    if (downRoots.has(a.root)) throw new Error("unreachable");
    const key = `${a.root}|${a.entryType}/${a.id}`;
    switch (cmd) {
      case "shared_list": {
        const prefix = `${a.root}|${a.entryType}/`;
        const inFolder = [...files].filter(([k]) => k.startsWith(prefix));
        return {
          entries: inFolder.filter(([k]) => !skipped.has(k)).map(([, v]) => v),
          skipped: inFolder.filter(([k]) => skipped.has(k)).map(([k]) => k.slice(prefix.length)),
          truncated: truncatedFolders.has(`${a.root}|${a.entryType}`),
        };
      }
      case "shared_read": {
        const v = files.get(key);
        if (v === undefined || skipped.has(key)) throw new Error("not found");
        return v;
      }
      case "shared_write":
        files.set(key, a.content);
        return null;
      case "shared_delete":
        if (deleteFailRoots.has(a.root)) throw new Error("permission denied");
        files.delete(key);
        return null;
      case "shared_versions_list":
        return [];
      case "read_media_file":
        return "aGVsbG8=";
      default:
        return null;
    }
  });
  __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots: [PRIVATE, WIDE] });
});

afterEach(() => {
  __setSharedLibraryLoaderForTest(null);
  setSharedFolders([]);
});

const envelope = (over: Record<string, unknown> = {}) => ({
  id: newSharedId(),
  type: "note",
  author: ME,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  hash: "sha256:x",
  prov: { derived_from: [] as string[] },
  extra: { title: "実験メモ" },
  ...over,
});

const note = () =>
  ({
    version: 6,
    title: "実験メモ",
    pages: [{ id: "p", title: "実験メモ", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
  }) as unknown as GraphiumDocument;

const keyOf = (root: string, id: string) => `${root}|notes/${id}`;
const put = (root: string, entry: Record<string, unknown>) =>
  files.set(keyOf(root, entry.id as string), JSON.stringify({ entry, body_base64: "" }));

describe("言い切れないときは書かない", () => {
  it("非公開側のファイルが読めず、広い側にだけ見えるとき", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    skipped.add(keyOf(PRIVATE, e.id));
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
    expect(getOwnCopyRoot(e.id)).toBeNull();
  });

  it("控えのフォルダに届かず、控えと違うフォルダにしか見えないとき", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, WIDE);
    put(PRIVATE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    // 控え（古い）のフォルダに見えておらず、読めないフォルダがある
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
  });

  it("一覧を数えきれなかったフォルダがあるとき、控えの無い共有物は決めない", async () => {
    const e = envelope();
    put(WIDE, e);
    truncatedFolders.add(`${PRIVATE}|notes`);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
  });

  it("形の違う封筒が同じ id のものなら決めない", async () => {
    const e = envelope();
    put(WIDE, e);
    put(PRIVATE, { ...e, type: "bogus" });
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
  });

  it("中身が壊れていて id の分からないファイルは、そのフォルダ単位で扱う", async () => {
    const e = envelope();
    put(WIDE, e);
    files.set(keyOf(PRIVATE, e.id), '{"entry":');
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
  });
});

describe("出した先の控えが無い共有コピーを、中身で見分ける", () => {
  /** 控えを始める前の版で root に出したノート（控えだけを消す） */
  const sharedBefore = async (root: string) => {
    const first = await shareNote(note(), { root, author: ME, hideSourceIds: "keep" });
    if (!first.ok) throw new Error(first.error);
    const ref = first.doc.sharedRef!;
    clearOwnCopyRoot(ref.id);
    return { doc: first.doc, ref };
  };
  const bulk = async (ref: { id: string }) => {
    const dest = await resolveBulkTarget({ root: PRIVATE, blobRoot: undefined }, ref);
    return dest === "unverified" ? null : dest;
  };

  it("別のフォルダに届かなくても、最後に出したものと同じ中身なら、見えているフォルダを更新できる", async () => {
    const { doc, ref } = await sharedBefore(WIDE);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await resolveShareTarget(ref.id)).toBeNull(); // id だけでは言い切れない
    expect((await resolveShareTarget(ref))?.root).toBe(WIDE);
    expect((await bulk(ref))?.root).toBe(WIDE);
    // 一時的に見えない間の推定は控えない
    expect(getOwnCopyRoot(ref.id)).toBeNull();
    // 更新したあとの記録とも一致するので、続けて更新できる
    const again = await shareNote({ ...doc, title: "実験メモ 2" }, { root: WIDE, author: ME, hideSourceIds: "keep" });
    if (!again.ok) throw new Error(again.error);
    expect(again.doc.sharedRef!.hash).not.toBe(ref.hash);
    await refreshSharedLibrary();
    expect((await resolveShareTarget(again.doc.sharedRef))?.root).toBe(WIDE);
  });

  it("受け付けの切り替えで封筒のハッシュだけが動いていても、本文が同じなら見分けられる", async () => {
    const { ref } = await sharedBefore(WIDE);
    const switched = await setAcceptsUpdates(ref.id, true, { root: WIDE, author: ME });
    if (!switched.ok) throw new Error("切り替えられない");
    expect(switched.entry.hash).not.toBe(ref.hash);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect((await resolveShareTarget(ref))?.root).toBe(WIDE);
  });

  it("封筒が同じハッシュを名乗っていても、中身が違えば書かない", async () => {
    const { ref } = await sharedBefore(PRIVATE);
    const stored = JSON.parse(files.get(keyOf(PRIVATE, ref.id))!);
    expect(stored.entry.hash).toBe(ref.hash);
    expect(stored.entry.extra.bodyHash).toBe(ref.bodyHash);
    files.set(keyOf(WIDE, ref.id), JSON.stringify({ ...stored, body_base64: btoa("{}") }));
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await resolveShareTarget(ref)).toBeNull();
    expect(await bulk(ref)).toBeNull();
  });

  it("控えのフォルダに届かない間は、同じ中身の写しがほかに見えていても書かない", async () => {
    const { ref } = await sharedBefore(PRIVATE);
    rememberOwnCopyRoot(ref.id, PRIVATE);
    files.set(keyOf(WIDE, ref.id), files.get(keyOf(PRIVATE, ref.id))!);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await resolveShareTarget(ref)).toBeNull();
  });

  it("素材（ファイル・URL）も同じ", async () => {
    const base = { fileId: "m1", name: "資料", mimeType: "text/plain", url: "https://example.com/" };
    const options = { sharedRoot: WIDE, blobRoot: `${WIDE}/_blobs`, author: ME, title: "資料", description: "" };
    for (const [type, share] of [["data", shareMedia], ["url", shareReference]] as const) {
      const first = await share({ ...base, type } as unknown as MediaIndexEntry, options);
      if (!first.ok) throw new Error(first.error);
      clearOwnCopyRoot(first.sharedRef.id);
      downRoots.add(PRIVATE);
      await refreshSharedLibrary();
      expect(await resolveShareTarget(first.sharedRef.id)).toBeNull();
      expect((await resolveShareTarget(first.sharedRef))?.root).toBe(WIDE);
      downRoots.clear();
    }
  });

  describe("自分の共有ノートの写しから、反映・提案するとき", () => {
    afterEach(cleanup);

    /** 画面を開いて「反映する」「提案する」を押し、書き込みに渡ったフォルダを返す（押しても書かなければ null） */
    const press = async (kind: "update" | "propose", id: string, hash: string) => {
      localStorage.setItem("graphium-author-identity", JSON.stringify(ME));
      const roots: string[] = [];
      const write = vi.fn(async (_doc: unknown, a: any, b?: any) => {
        roots.push((b ?? a).root);
        return { ok: false as const, error: "ここまで" };
      });
      const props = {
        open: true,
        targetId: id,
        forkedFrom: { sharedId: id, hash, authorName: "", authorEmail: "", forkedAt: "" },
        resolveSource: async () => note(),
        onClose: () => {},
      };
      render(
        createElement(
          LocaleProvider,
          null,
          kind === "update"
            ? createElement(UpdateSharedNoteDialog, { ...props, __update: write as never })
            : createElement(ProposeChangesDialog, { ...props, known: {}, __share: write as never }),
        ),
      );
      fireEvent.click(
        screen.getByText(t(kind === "update" ? "share.update.dialog.submit" : "share.propose.dialog.submit")),
      );
      const blocked = t("share.failed.folderUnreachable");
      await waitFor(() => expect(roots.length > 0 || screen.queryByText(blocked) !== null).toBe(true));
      return roots[0] ?? null;
    };

    for (const kind of ["update", "propose"] as const) {
      it(`写しを作った版が見えていれば、別のフォルダに届かなくても出せる（${kind}）`, async () => {
        const { ref } = await sharedBefore(WIDE);
        downRoots.add(PRIVATE);
        await refreshSharedLibrary();
        expect(await press(kind, ref.id, ref.hash)).toBe(WIDE);
        expect(getOwnCopyRoot(ref.id)).toBeNull();
      });

      it(`見えている中身が写しを作った版と違えば、書かずに理由を出す（${kind}）`, async () => {
        const { ref } = await sharedBefore(WIDE);
        downRoots.add(PRIVATE);
        await refreshSharedLibrary();
        expect(await press(kind, ref.id, "sha256:other")).toBeNull();
      });
    }
  });
});

describe("開いている自分の共有ノートを、そのまま書き直す操作の行き先", () => {
  it("控えが無く、別のフォルダに届かないだけなら、開いているフォルダに書く（控えは残さない）", async () => {
    const e = envelope();
    put(WIDE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id, WIDE)).toBeNull();
    expect(decideOpenedCopyRoot(e.id, WIDE)).toEqual({ root: WIDE });
    expect(getOwnCopyRoot(e.id)).toBeNull();
  });

  it("出した先の控えがあるフォルダに届かない間は書かない", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(WIDE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(decideOpenedCopyRoot(e.id, WIDE)).toEqual({ root: null, reason: "unreadable" });
  });

  it("同じ id が 2 つのフォルダにあるときは書かない", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    await refreshSharedLibrary();
    expect(decideOpenedCopyRoot(e.id, WIDE).root).toBeNull();
  });
});

describe("無関係な読めないファイルでは止まらない", () => {
  it("ほかの id の形の違う封筒が広い側にあっても、控えの無い共有物を更新できる", async () => {
    const e = envelope();
    const other = envelope({ type: "bogus" });
    put(PRIVATE, e);
    put(WIDE, other);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBe(PRIVATE);
    expect(getOwnCopyRoot(e.id)).toBe(PRIVATE);
  });

  it("ほかの id の読めないファイルがあっても同じ", async () => {
    const e = envelope();
    const other = envelope();
    put(PRIVATE, e);
    put(WIDE, other);
    skipped.add(keyOf(WIDE, other.id));
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBe(PRIVATE);
  });
});

describe("控えと違うフォルダにだけあるとき", () => {
  it("決めずに理由を返し、フォルダ名を入れた文言になる", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(WIDE, e);
    await refreshSharedLibrary();
    const decision = decideOwnCopyRoot(e.id);
    expect(decision).toEqual({ root: null, reason: "elsewhere", folders: [WIDE] });
    expect(ownCopyBlockedMessage(decision)).toBe(t("share.failed.otherFolder", { folder: "組織" }));
  });

  it("どこにも無ければ控えのフォルダへ書く", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBe(PRIVATE);
  });
});

describe("共有をやめる", () => {
  it("行き先が決まらないときは、見えている全フォルダから外して控えも消す", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(files.has(keyOf(PRIVATE, e.id))).toBe(false);
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
    expect(getOwnCopyRoot(e.id)).toBeNull();
  });

  it("控えと違うフォルダにだけあるときも外せる（利用者が抜けられる）", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(WIDE, e);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(e.id)).toBeNull(); // 控えが消えた後は、置き場を選び直す
    expect(await isOwnCopyUnplaced(e.id)).toBe(true);
  });

  it("読めないフォルダがあれば、外せた分を外して残りがありうると返す", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
    expect(files.has(keyOf(PRIVATE, e.id))).toBe(true);
  });

  it("控えのフォルダが決まっていても、ほかのフォルダの写しも外し、次の共有は置き場を選ぶ", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    put(WIDE, e);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(files.has(keyOf(PRIVATE, e.id))).toBe(false);
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
    expect(getOwnCopyRoot(e.id)).toBeNull();
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(true);
    expect(await resolveShareTarget(e.id)).toBeNull();
  });

  it("一覧を読んだ後に増えた写しも外す", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    await refreshSharedLibrary();
    put(WIDE, e);
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
  });

  it("ほかの人が作者の同じ id は外さず、残りがありうると返す", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    put(WIDE, { ...e, author: { name: "Bo", email: "bo@example.com" } });
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(files.has(keyOf(PRIVATE, e.id))).toBe(false);
    expect(files.has(keyOf(WIDE, e.id))).toBe(true);
  });

  it("控えのフォルダに届かないときは、控えを残す（登録を外した後も聞かれる）", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    put(WIDE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
    expect(getOwnCopyRoot(e.id)).toBe(PRIVATE);
  });
});

describe("共有をやめた後に写しが残りうるとき", () => {
  /** 出した先（PRIVATE）の控えがあり、WIDE にも自分の写しがある */
  const twoCopies = () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    put(WIDE, e);
    return e;
  };

  /** 残った写しのある WIDE へは、聞かれずに書かない */
  const expectStopped = async (id: string) => {
    await refreshSharedLibrary();
    expect(getOwnCopyRoot(id)).toBe(PRIVATE);
    expect(decideOwnCopyRoot(id)).toEqual({ root: null, reason: "elsewhere", folders: [WIDE] });
    expect(await resolveShareTarget(id)).toBeNull();
  };

  it("別のフォルダの削除に失敗したら控えを残し、次の更新は残った写しへ書かない", async () => {
    const e = twoCopies();
    deleteFailRoots.add(WIDE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(files.has(keyOf(PRIVATE, e.id))).toBe(false);
    deleteFailRoots.clear();
    await expectStopped(e.id);
  });

  it("別のフォルダに届かないまま解除し、後で戻っても、そこへは書かない", async () => {
    const e = twoCopies();
    downRoots.add(WIDE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    downRoots.clear();
    await expectStopped(e.id);
  });

  it("もう一度共有をやめて残りが無くなれば、控えを消して置き場の選択に戻る", async () => {
    const e = twoCopies();
    deleteFailRoots.add(WIDE);
    await refreshSharedLibrary();
    await unshareOwnCopy(e.id, ME);
    deleteFailRoots.clear();
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(getOwnCopyRoot(e.id)).toBeNull();
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(true);
  });

  it("控えの無かった共有物は外したフォルダを控え、残った写しへは書かない", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    deleteFailRoots.add(WIDE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    deleteFailRoots.clear();
    await expectStopped(e.id);
  });

  it("控えの無い共有物の写しを 2 か所とも外したら、出した先を推定して控えない", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    // 無関係の壊れたファイル（残りがありうる扱いになる）
    files.set(keyOf(PRIVATE, "broken"), "{broken");
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(e.id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(getOwnCopyRoot(e.id)).toBeNull();
    files.delete(keyOf(PRIVATE, "broken"));
    await refreshSharedLibrary();
    expect(await resolveShareTarget(e.id)).toBeNull();
    expect(await isOwnCopyUnplaced(e.id)).toBe(true);
  });

  it("解除の前から走っている読み込みがあっても、後から増えた写しを外す", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, PRIVATE);
    put(PRIVATE, e);
    await refreshSharedLibrary();
    // 走っている読み込みを、写しが増える前の結果を持ったまま止めておく
    const base = invokeMock.getMockImplementation()!;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let hold = true;
    let held = 0;
    invokeMock.mockImplementation(async (cmd: string, a: any) => {
      const result = await base(cmd, a);
      if (hold && cmd === "shared_list") {
        held++;
        await gate;
      }
      return result;
    });
    const stale = refreshSharedLibrary();
    await vi.waitFor(() => expect(held).toBeGreaterThanOrEqual(2));
    hold = false;
    put(WIDE, e);
    const unsharing = unshareOwnCopy(e.id, ME);
    release();
    await stale;
    expect(await unsharing).toEqual({ ok: true, mayRemain: false });
    expect(files.has(keyOf(WIDE, e.id))).toBe(false);
  });
});

describe("出した先のフォルダが登録から外れたとき", () => {
  /** 共有フォルダの登録を差し替える */
  const register = (...roots: string[]) => {
    setSharedFolders(roots.map((r) => createSharedFolder(r)));
    const recorded = new Map<string, string>(
      Object.entries(JSON.parse(localStorage.getItem("graphium-shared-own-root") ?? "{}")),
    );
    // ストアの差し替えは控えを消すので、戻す
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    for (const [id, root] of recorded) rememberOwnCopyRoot(id, root);
  };

  /** PRIVATE に出したノート */
  const sharedToPrivate = async () => {
    const first = await shareNote(note(), { root: PRIVATE, author: ME, hideSourceIds: "keep" });
    if (!first.ok) throw new Error(first.error);
    return { doc: first.doc, id: first.doc.sharedRef!.id };
  };

  it("残りが 1 件でも書く先を決めない（同じ id が見えていても同じ）", async () => {
    const { id } = await sharedToPrivate();
    register(WIDE);
    await refreshSharedLibrary();
    expect(decideOwnCopyRoot(id)).toEqual({ root: null, reason: "unregistered" });
    expect(await isOwnCopyUnplaced(id)).toBe(true);
    expect(await resolveShareTarget(id)).toBeNull();
    expect(targetFor({ root: WIDE, blobRoot: undefined }, id)).toBeNull();
    expect(shareTargetFailureMessage(id)).toBe(t("share.failed.folderUnregistered"));

    put(WIDE, envelope({ id }));
    await refreshSharedLibrary();
    expect(await resolveShareTarget(id)).toBeNull();
    expect(getOwnCopyRoot(id)).toBe(PRIVATE);
  });

  it("選んだフォルダへ出て、控えがそこに変わる", async () => {
    const { doc, id } = await sharedToPrivate();
    register(WIDE);
    await refreshSharedLibrary();
    const target = await resolveShareTarget(id, WIDE);
    expect(target?.root).toBe(WIDE);
    const again = await shareNote(doc, { root: target!.root, author: ME, hideSourceIds: "keep" });
    expect(again.ok).toBe(true);
    expect(files.has(keyOf(WIDE, id))).toBe(true);
    expect(getOwnCopyRoot(id)).toBe(WIDE);
    await refreshSharedLibrary();
    expect((await resolveShareTarget(id))?.root).toBe(WIDE);
  });

  it("選んだフォルダに自分の写しが既にあっても、控えがそこに変わる", async () => {
    const { doc, id } = await sharedToPrivate();
    files.set(keyOf(WIDE, id), files.get(keyOf(PRIVATE, id))!);
    register(WIDE);
    await refreshSharedLibrary();
    expect((await shareNote(doc, { root: WIDE, author: ME, hideSourceIds: "keep" })).ok).toBe(true);
    expect(getOwnCopyRoot(id)).toBe(WIDE);
  });

  it("素材（ファイル・URL）も、選んだフォルダへ出すと控えがそこに変わる", async () => {
    const base = { fileId: "m1", name: "資料", mimeType: "text/plain", url: "https://example.com/" };
    const options = { sharedRoot: WIDE, blobRoot: `${WIDE}/_blobs`, author: ME, title: "資料", description: "" };
    for (const [type, shareType, folder, share] of [
      ["data", "data-manifest", "data-manifests", shareMedia],
      ["url", "reference", "references", shareReference],
    ] as const) {
      const id = newSharedId();
      rememberOwnCopyRoot(id, "/gone");
      // 書く先に自分の写しが既にある（新しく置く書き込みではないので、書き込み層は控えを変えない）
      files.set(`${WIDE}|${folder}/${id}`, JSON.stringify({ entry: envelope({ id, type: shareType }), body_base64: "" }));
      const entry = { ...base, type, sharedRef: { id, type: shareType } } as unknown as MediaIndexEntry;
      expect((await share(entry, options)).ok).toBe(true);
      expect(getOwnCopyRoot(id)).toBe(WIDE);
    }
  });

  it("同じパスを登録し直すと、聞かれずに元のフォルダを更新できる", async () => {
    const { id } = await sharedToPrivate();
    register(WIDE);
    await refreshSharedLibrary();
    expect(await resolveShareTarget(id)).toBeNull();
    register(WIDE, PRIVATE);
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(id)).toBe(false);
    expect((await resolveShareTarget(id))?.root).toBe(PRIVATE);
  });

  it("共有をやめると残りがありうると返し、次の共有は選ぶまで書かない", async () => {
    const { id } = await sharedToPrivate();
    files.set(keyOf(WIDE, id), files.get(keyOf(PRIVATE, id))!);
    register(WIDE);
    await refreshSharedLibrary();
    expect(await unshareOwnCopy(id, ME)).toEqual({ ok: true, mayRemain: true });
    expect(files.has(keyOf(WIDE, id))).toBe(false);
    await refreshSharedLibrary();
    expect(await resolveShareTarget(id)).toBeNull();
  });

  it("他の人の共有物は、見えている 1 か所へ書く", async () => {
    const e = envelope({ author: { name: "Bo", email: "bo@example.com" } });
    rememberOwnCopyRoot(e.id, "/gone");
    put(WIDE, e);
    await refreshSharedLibrary();
    expect(decideOwnCopyRoot(e.id, undefined, { remember: false, others: true })).toEqual({ root: WIDE });
  });
});

describe("共有フォルダの使い方ごとの、ふつうの流れ", () => {
  it("1 件だけなら、初回・更新・解除とも何も聞かれない", async () => {
    setSharedFolders([createSharedFolder(WIDE)]);
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots: [WIDE] });
    const first = await shareNote(note(), {
      root: (await resolveShareTarget())!.root,
      author: ME,
      hideSourceIds: "keep",
    });
    if (!first.ok) throw new Error(first.error);
    const id = first.doc.sharedRef!.id;
    expect(await isOwnCopyUnplaced(id)).toBe(false);
    expect((await resolveShareTarget(id))?.root).toBe(WIDE);
    expect(await unshareOwnCopy(id, ME)).toEqual({ ok: true, mayRemain: false });
    expect(await isOwnCopyUnplaced(id)).toBe(false);
    expect((await resolveShareTarget(id))?.root).toBe(WIDE);
  });

  it("2 件で控えのフォルダにだけ写しがあれば、聞かれずにそこを更新する", async () => {
    const first = await shareNote(note(), { root: WIDE, author: ME, hideSourceIds: "keep" });
    if (!first.ok) throw new Error(first.error);
    const id = first.doc.sharedRef!.id;
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(id)).toBe(false);
    expect((await resolveShareTarget(id))?.root).toBe(WIDE);
  });
});

describe("共有をやめた後の再共有", () => {
  it("両方のフォルダから外した後は、置き場を選んでもらい、選んだフォルダへ出す", async () => {
    const e = envelope();
    put(PRIVATE, e);
    put(WIDE, e);
    // 既定の共有先が広い側
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots: [WIDE, PRIVATE] });
    setSharedFolders([createSharedFolder(WIDE, "組織"), createSharedFolder(PRIVATE, "研究室")]);
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(false);
    await unshareOwnCopy(e.id, ME);
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(true);
    expect(await resolveShareTarget(e.id)).toBeNull();
    expect((await resolveShareTarget(e.id, PRIVATE))?.root).toBe(PRIVATE);
    // まとめて共有は、画面で選んだ置き場（deps.root）へ
    expect(targetFor({ root: PRIVATE, blobRoot: undefined }, e.id)?.root).toBe(PRIVATE);
  });

  it("出した先の控えがあれば、どこにも無くても選び直さず、控えのフォルダへ", async () => {
    const e = envelope();
    rememberOwnCopyRoot(e.id, WIDE);
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(false);
    expect((await resolveShareTarget(e.id, PRIVATE))?.root).toBe(WIDE);
  });

  it("コピーが見えている再共有では、渡したフォルダは使わない", async () => {
    const e = envelope();
    put(PRIVATE, e);
    await refreshSharedLibrary();
    expect((await resolveShareTarget(e.id, WIDE))?.root).toBe(PRIVATE);
  });

  it("読めないフォルダがある間は、選んだフォルダがあっても書かない", async () => {
    const e = envelope();
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(await isOwnCopyUnplaced(e.id)).toBe(false);
    expect(await resolveShareTarget(e.id, WIDE)).toBeNull();
    expect(targetFor({ root: WIDE, blobRoot: undefined }, e.id)).toBeNull();
  });

  it("初回共有は対象外", async () => {
    expect(await isOwnCopyUnplaced(undefined)).toBe(false);
  });
});

describe("他の人の共有物への書き込み", () => {
  const OTHER = { name: "Bo", email: "bo@example.com" };
  const others = (id: string) => decideOwnCopyRoot(id, undefined, { remember: false, others: true });

  it("無関係なフォルダが読めなくても、見えている 1 か所へ書ける（控えは残さない）", async () => {
    const e = envelope({ author: OTHER });
    put(WIDE, e);
    downRoots.add(PRIVATE);
    await refreshSharedLibrary();
    expect(others(e.id)).toEqual({ root: WIDE });
    expect(getOwnCopyRoot(e.id)).toBeNull();
    // 自分の共有コピーの規則は厳しいまま
    expect(resolveOwnCopyRoot(e.id)).toBeNull();
  });

  it("複数のフォルダにあれば書かず、作者でない人向けの案内にする", async () => {
    const e = envelope({ author: OTHER });
    put(PRIVATE, e);
    put(WIDE, e);
    await refreshSharedLibrary();
    const decision = others(e.id);
    expect(decision).toEqual({ root: null, reason: "elsewhere", folders: [PRIVATE, WIDE] });
    expect(ownCopyBlockedMessage(decision, { others: true })).toBe(
      t("share.failed.otherFolderNotMine", { folder: "研究室, 組織" }),
    );
  });

  it("その共有物のファイルがどこかで読めないときは書かない", async () => {
    const e = envelope({ author: OTHER });
    put(PRIVATE, e);
    put(WIDE, e);
    skipped.add(keyOf(PRIVATE, e.id));
    await refreshSharedLibrary();
    expect(others(e.id).root).toBeNull();
  });

  it("見えているフォルダが読めなくなったときは書かない", async () => {
    const e = envelope({ author: OTHER });
    put(WIDE, e);
    await refreshSharedLibrary();
    downRoots.add(WIDE);
    await refreshSharedLibrary();
    expect(others(e.id).root).toBeNull();
  });
});

describe("コメントの書き込み先", () => {
  const OTHER = { name: "Bo", email: "bo@example.com" };
  const commentRoots = () => [...files.keys()].filter((k) => k.includes("|comments/")).map((k) => k.split("|")[0]);
  /** 画面からコメントを 1 通送る。入力欄を返す */
  const send = (e: { id: string; hash: string }) => {
    render(
      createElement(LocaleProvider, null, createElement(SharedEntryComments, {
        targetId: e.id,
        targetHash: e.hash,
        // 呼び出し元は、先に見つかったフォルダを渡してくる
        sharedRoot: PRIVATE,
        currentIdentity: ME,
      })),
    );
    const input = screen.getByPlaceholderText(t("comment.composerPlaceholder")) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "温度を確かめて" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    return input;
  };
  afterEach(cleanup);

  it("自分のノートと同じ id が先のフォルダに置かれても、出した先のフォルダへ書く", async () => {
    const e = envelope();
    put(WIDE, e);
    rememberOwnCopyRoot(e.id, WIDE);
    put(PRIVATE, { ...e, author: OTHER });
    await refreshSharedLibrary();
    const input = send(e);
    await waitFor(() => expect(commentRoots()).toEqual([WIDE]));
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("どちらのフォルダか決まらないときは書かず、理由を出して、打った文を残す", async () => {
    const e = envelope({ author: OTHER });
    put(PRIVATE, e);
    put(WIDE, e);
    await refreshSharedLibrary();
    const input = send(e);
    const reason = t("share.failed.otherFolderNotMine", { folder: "研究室, 組織" });
    expect(await screen.findByText(t("comment.actionFailed", { error: reason }))).toBeTruthy();
    expect(commentRoots()).toEqual([]);
    expect(input.value).toBe("温度を確かめて");
  });

  it("どのフォルダにも見えていない共有物へのコメントは、既定の共有先へ書かない", async () => {
    await refreshSharedLibrary();
    send(envelope());
    expect(
      await screen.findByText(t("comment.actionFailed", { error: t("share.failed.folderUnreachable") })),
    ).toBeTruthy();
    expect(commentRoots()).toEqual([]);
  });
});
