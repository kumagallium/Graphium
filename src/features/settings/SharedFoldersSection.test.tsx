// @vitest-environment jsdom
// 設定 → 共有 の共有フォルダ一覧（§26・1 行 1 フォルダの形）。文言は既定の en で照合する。
// - 追加するとフォルダ名を初期値にした名前の入力が出て、確定すると保存される。1 件目が既定のまま
// - 「既定の共有先にする」「名前を変える」「外す」は行の ⋯ メニューから。外すは確認してから
// - 同じフォルダは二度登録しない
// - 状態の印（つながっている・届かない）と中身の件数を行に出す
// - 行を押すと、場所・置き場・接続の確認が開く

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SharedFoldersSection, type SharedFoldersSectionProps } from "./SharedFoldersSection";
import { createSharedFolder, getSharedFolders, setSharedFolders, type SharedEntry } from "../../lib/storage/shared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 「届かない」の診断だけ差し替える（Tauri の外では、いつも「届いている」が返るため）
const diagnose = vi.hoisted(() => vi.fn());
vi.mock("../../lib/storage/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storage/shared")>()),
  diagnoseSharedRoot: (root: string) => diagnose(root),
}));

// 選んだフォルダの確かめ（保存先との取り違え）。試験では部品に差し込まず、部品が既定で呼ぶ関数を
// 差し替える。差し込みで試すと、既定の配線を外しても試験が通ってしまう
const choice = vi.hoisted(() => vi.fn());
vi.mock("../../lib/storage/folder-choice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storage/folder-choice")>()),
  assertSharedRootChoice: (root: string) => choice(root),
}));

beforeEach(() => {
  localStorage.clear();
  diagnose.mockReset();
  diagnose.mockResolvedValue({ reachable: true, alternatives: [], remote: null });
  choice.mockReset();
  choice.mockResolvedValue(undefined);
});
afterEach(() => cleanup());

function renderSection(test: SharedFoldersSectionProps["__test"] = {}, onChange = vi.fn()) {
  render(
    <LocaleProvider>
      <SharedFoldersSection
        onChange={onChange}
        __test={{ checkReachable: async () => true, entries: { entries: [], entryRoots: {} }, ...test }}
      />
    </LocaleProvider>,
  );
  return onChange;
}

const rows = () => screen.getAllByTestId("shared-folder-card");
const openMenu = (row: HTMLElement) => fireEvent.click(within(row).getByRole("button", { name: /^Actions for/ }));

describe("SharedFoldersSection", () => {
  it("未登録なら案内と「フォルダを選択」。選ぶとフォルダ名を初期値に名前を聞き、確定で保存する", async () => {
    const onChange = renderSection({ pickFolder: async () => "/Volumes/Org" });
    expect(screen.getByText(/No shared folder yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose folder" }));
    const input = (await screen.findByLabelText("Shared folder name")) as HTMLInputElement;
    expect(input.value).toBe("Org");
    fireEvent.change(input, { target: { value: "Whole organization" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(getSharedFolders()[0]).toMatchObject({ root: "/Volumes/Org", name: "Whole organization" });
    expect(onChange).toHaveBeenCalled();
    expect(localStorage.getItem("graphium-shared-root")).toBe("/Volumes/Org");
  });

  it("2 件目を足しても既定の共有先は 1 件目のまま、既定の印は 1 件目に出る", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    renderSection({ pickFolder: async () => "/Volumes/TeamA" });
    fireEvent.click(screen.getByRole("button", { name: "Add a shared folder" }));
    await waitFor(() => expect(getSharedFolders()).toHaveLength(2));
    expect(getSharedFolders()[0].root).toBe("/Volumes/Org");
    expect(within(rows()[0]).getByText("Default")).toBeTruthy();
    // 足す前に、選んだフォルダを確かめている
    expect(choice).toHaveBeenCalledWith("/Volumes/TeamA");
  });

  it("同じフォルダは二度登録しない", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    renderSection({ pickFolder: async () => "/Volumes/Org" });
    fireEvent.click(screen.getByRole("button", { name: "Add a shared folder" }));
    await screen.findByText("This folder is already added.");
    expect(getSharedFolders()).toHaveLength(1);
  });

  it("確かめを待つ間に同じフォルダが足されていたら、二重に登録しない", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    // 確かめの途中で、同じフォルダがもう 1 回足された（追加を続けて押した）ことにする
    choice.mockImplementation(async (root: string) => {
      setSharedFolders([...getSharedFolders(), createSharedFolder(root, "Team A")]);
    });
    renderSection({ pickFolder: async () => "/Volumes/TeamA" });
    fireEvent.click(screen.getByRole("button", { name: "Add a shared folder" }));
    await screen.findByText("This folder is already added.");
    expect(getSharedFolders().map((f) => f.root)).toEqual(["/Volumes/Org", "/Volumes/TeamA"]);
  });

  const REFUSAL = "This folder is used as a Graphium save folder. Choose another folder to share.";
  const SAVE_FOLDER = "/Users/ken/Documents/Graphium";

  it("保存先として使われているフォルダは足さない", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    choice.mockRejectedValue(new Error(REFUSAL));
    renderSection({ pickFolder: async () => SAVE_FOLDER });
    fireEvent.click(screen.getByRole("button", { name: "Add a shared folder" }));
    await screen.findByText(REFUSAL);
    expect(choice).toHaveBeenCalledWith(SAVE_FOLDER);
    expect(getSharedFolders()).toHaveLength(1);
  });

  it("場所の変更でも、保存先として使われているフォルダは断る", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    choice.mockRejectedValue(new Error(REFUSAL));
    renderSection({ pickFolder: async () => SAVE_FOLDER });
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Show details" }));
    // 1 つ目の「Change」が場所の行（2 つ目は置き場）
    fireEvent.click(screen.getAllByRole("button", { name: /^Change|^Choose another/ })[0]);
    await screen.findByText(REFUSAL);
    expect(choice).toHaveBeenCalledWith(SAVE_FOLDER);
    expect(getSharedFolders()[0].root).toBe("/Volumes/Org");
  });

  it("場所の変更も、確かめを通ったフォルダに変わる", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    renderSection({ pickFolder: async () => "/Volumes/TeamA" });
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Change|^Choose another/ })[0]);
    await waitFor(() => expect(getSharedFolders()[0].root).toBe("/Volumes/TeamA"));
    expect(choice).toHaveBeenCalledWith("/Volumes/TeamA");
  });

  it("「届かない」の案内が出ている行でも、場所の変更を断った理由が見える", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    diagnose.mockResolvedValue({ reachable: false, alternatives: [], remote: null });
    choice.mockRejectedValue(new Error(REFUSAL));
    renderSection({
      pickFolder: async () => SAVE_FOLDER,
      testShared: async () => ({ ok: false, error: "No such file or directory" }),
    });
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Check connection" })[0]);
    await screen.findByText("Can't reach the shared folder");
    fireEvent.click(screen.getAllByRole("button", { name: /^Change|^Choose another/ })[0]);
    // 案内が出たままだと結果の行が隠れる。案内を閉じて理由を出す
    await screen.findByText(REFUSAL);
    expect(screen.queryByText("Can't reach the shared folder")).toBeNull();
    expect(getSharedFolders()[0].root).toBe("/Volumes/Org");
  });

  it("⋯ の「既定の共有先にする」で先頭へ移る（既定のフォルダのメニューには出さない）", () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org"), createSharedFolder("/Volumes/TeamA", "Team A")]);
    renderSection();
    openMenu(rows()[0]);
    expect(screen.queryByRole("button", { name: "Make default" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    openMenu(rows()[1]);
    fireEvent.click(screen.getByRole("button", { name: "Make default" }));
    expect(getSharedFolders().map((f) => f.name)).toEqual(["Team A", "Org"]);
    expect(localStorage.getItem("graphium-shared-root")).toBe("/Volumes/TeamA");
  });

  it("⋯ の「名前を変える」で名前の入力に変わり、外側で確定する", () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    renderSection();
    openMenu(rows()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Shared folder name");
    fireEvent.change(input, { target: { value: "Whole organization" } });
    fireEvent.blur(input);
    expect(getSharedFolders()[0].name).toBe("Whole organization");
  });

  it("⋯ の「外す」は確認してから", () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org"), createSharedFolder("/Volumes/TeamA", "Team A")]);
    renderSection();
    openMenu(rows()[1]);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(getSharedFolders()).toHaveLength(2);
    screen.getByText(/only removes it from Graphium/);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(getSharedFolders().map((f) => f.name)).toEqual(["Org"]);
  });

  it("状態の印と中身の件数を行に出す", async () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org"), createSharedFolder("/Volumes/TeamA", "Team A")]);
    const e = (id: string, type: SharedEntry["type"]) => ({ id, type }) as SharedEntry;
    renderSection({
      checkReachable: async (root) => root === "/Volumes/Org",
      entries: {
        entries: [e("n1", "note"), e("n2", "note"), e("t1", "template"), e("c1", "comment")],
        entryRoots: { n1: "/Volumes/TeamA", n2: "/Volumes/TeamA", t1: "/Volumes/Org", c1: "/Volumes/TeamA" },
      },
    });
    await waitFor(() => expect(within(rows()[1]).getByText("Can't access")).toBeTruthy());
    expect(within(rows()[0]).getByText("Connected")).toBeTruthy();
    expect(within(rows()[0]).getByText("Templates 1")).toBeTruthy();
    // コメントは数えない
    expect(within(rows()[1]).getByText("Notes 2")).toBeTruthy();
  });

  it("行を押すと場所・置き場・接続の確認が開き、確かめた結果が出る", async () => {
    setSharedFolders([{ ...createSharedFolder("/Volumes/Org", "Org"), blobRoot: "/Volumes/Org-blobs" }]);
    renderSection({ testShared: async () => ({ ok: true, id: "x", hash: "y" }) });
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Show details" }));
    expect(screen.getByText("/Volumes/Org-blobs")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Check connection" })[0]);
    await screen.findByText("Read and write work");
  });

  it("詳細の「読める写しも置く」を切り替えると、そのフォルダの設定に保存される（既定は切）", () => {
    setSharedFolders([createSharedFolder("/Volumes/Org", "Org")]);
    renderSection();
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "Show details" }));
    const box = screen.getByRole("checkbox", { name: /Also keep Markdown copies/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(getSharedFolders()[0].readableCopies).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also keep Markdown copies/ }));
    expect(getSharedFolders()[0].readableCopies).toBeUndefined();
  });
});
