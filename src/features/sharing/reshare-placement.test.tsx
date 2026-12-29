// @vitest-environment jsdom
// 共有をやめた後の再共有で、置き場を選んでもらうこと（画面の入口）。
// 素材の共有ダイアログは描画して確かめ、note-app と素材メニューは字面で配線を守る。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("../../lib/platform", async (original) => ({
  ...(await original<typeof import("../../lib/platform")>()),
  isTauri: () => true,
}));

// index ごと読むと PDF の表示まで引き込むので、ダイアログが使う部品だけを本物のまま渡す
vi.mock("../sharing", async () => ({
  ...(await import("./share-target")),
  ...(await import("./own-copy-message")),
  ...(await import("./SharedFolderPicker")),
  notifySharedLibraryChanged: () => {},
  shareMedia: vi.fn(),
  shareReference: vi.fn(),
}));

import { LocaleProvider, t } from "../../i18n";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import { rememberOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { ShareMediaDialog } from "../asset-browser/share-media-dialog";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { __setSharedLibraryLoaderForTest, groupSharedEntriesByType } from "./shared-library-store";
import { ShareToFolderDialog } from "./ShareToFolderDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOTS = ["/wide", "/private"];
const ENTRY = {
  fileId: "m1",
  name: "資料",
  type: "url",
  mimeType: "text/html",
  url: "https://example.com/",
  thumbnailUrl: "",
  uploadedAt: "",
  usedIn: [],
  sharedRef: { id: "shared-1", type: "reference" },
} as unknown as MediaIndexEntry;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("graphium-author-identity", JSON.stringify({ name: "Ada", email: "ada@example.com" }));
  setSharedFolders(ROOTS.map((r) => createSharedFolder(r)));
  __setSharedLibraryLoaderForTest(async () => ({ entries: groupSharedEntriesByType([]), errors: {} }), {
    roots: ROOTS,
  });
});

afterEach(() => {
  cleanup();
  __setSharedLibraryLoaderForTest(null, { root: null });
  setSharedFolders([]);
  localStorage.clear();
});

/** 共有フォルダの登録を 1 件（/wide）にする */
const oneFolder = () => {
  setSharedFolders([createSharedFolder("/wide")]);
  __setSharedLibraryLoaderForTest(async () => ({ entries: groupSharedEntriesByType([]), errors: {} }), {
    roots: ["/wide"],
  });
};

const open = () => {
  render(
    <LocaleProvider>
      <ShareMediaDialog entry={ENTRY} />
    </LocaleProvider>,
  );
  fireEvent.click(screen.getByText(t("share.reshareToTeam")));
};

describe("素材の共有ダイアログ", () => {
  it("共有コピーがどこにも無い再共有では、置き場の選択欄を出す", async () => {
    open();
    await waitFor(() => expect(screen.getByTestId("shared-folder-picker")).toBeTruthy());
  });

  it("出した先の控えがある再共有では、選択欄を出さない", async () => {
    rememberOwnCopyRoot("shared-1", "/private");
    open();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("shared-folder-picker")).toBeNull();
  });

  it("出した先が登録から外れていれば、残りが 1 件でも理由と選択欄を出す", async () => {
    oneFolder();
    rememberOwnCopyRoot("shared-1", "/private");
    open();
    await waitFor(() => expect(screen.getByTestId("shared-folder-picker")).toBeTruthy());
    expect(screen.getByText(t("share.folder.unregisteredNotice"))).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });
});

describe("置き場を選ぶダイアログ", () => {
  const dialog = () =>
    render(
      <LocaleProvider>
        <ShareToFolderDialog open sharedId="shared-1" itemTitle="資料" onConfirm={vi.fn()} onClose={() => {}} />
      </LocaleProvider>,
    );

  it("出した先が登録から外れていれば、残りの 1 件を示して押して確定する", () => {
    oneFolder();
    rememberOwnCopyRoot("shared-1", "/private");
    dialog();
    expect(screen.getByText(t("share.folder.unregisteredNotice"))).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect((screen.getByText(t("share.folder.confirm")) as HTMLButtonElement).disabled).toBe(false);
  });

  it("出した先が登録にあれば、その知らせは出さない", () => {
    rememberOwnCopyRoot("shared-1", "/private");
    dialog();
    expect(screen.queryByText(t("share.folder.unregisteredNotice"))).toBeNull();
  });
});

describe("ノートと素材メニューの配線", () => {
  const src = (...parts: string[]) => readFileSync(join(import.meta.dirname, "..", "..", ...parts), "utf-8");

  it("置き場が決まらない再共有は、書く前に選択ダイアログを開く", () => {
    // 分岐そのものは planShare の試験（own-copy-gone.test.ts）で守る
    expect(src("note-app.tsx")).toContain("await planShare(sharedRefState, chosenRoot)");
    expect(src("features", "asset-browser", "material-actions-menu.tsx")).toContain(
      "await planShare(entry.sharedRef, chosenRoot)",
    );
    // 確認の小窓の後、書く直前にもう一度確かめる
    expect(src("note-app.tsx")).toContain("await prepareThenRecheck(sharedRefState, chosenRoot, plan,");
    expect(src("note-app.tsx")).toContain("await prepareMove(sharedRefState, moveFromRoot,");
    // 選ぶダイアログには共有 id を渡す（出した先が登録から外れたことを伝えるため）
    expect(src("note-app.tsx")).toContain("sharedId={sharedRefState?.id}");
    expect(src("features", "asset-browser", "material-actions-menu.tsx")).toContain("sharedId={entry.sharedRef?.id}");
  });
});
