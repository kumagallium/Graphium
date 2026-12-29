// 保存先を変える前に、共有フォルダとの取り違えを確かめる。文言は既定の en で照合する。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { chooseGraphiumRoot, setGraphiumRoot } from "./graphium-root";

const invoke = vi.fn();
let ipad = false;

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("./platform", () => ({ isTauri: () => true }));
vi.mock("./in-process-backend", () => ({ getInProcessBackend: () => (ipad ? {} : null) }));
vi.mock("./storage/shared/config", () => ({
  getSharedFolders: () => [{ root: "/Volumes/Bakery/Shared" }],
}));

const INFO = { current: "/x", defaultRoot: "/Users/ken/Documents/Graphium", isCustom: true };
const ROOTS = ["/Volumes/Bakery/Shared"];

/** 命令ごとに返し方を決める。`reject` に入れた命令はその理由で失敗する */
function answer(reject: Record<string, string> = {}) {
  invoke.mockImplementation(async (command: string) => {
    if (command in reject) throw reject[command];
    if (command === "set_graphium_root" || command === "ios_choose_storage_folder") return INFO;
    return undefined;
  });
}

const commands = () => invoke.mock.calls.map((c) => c[0] as string);

beforeEach(() => {
  ipad = false;
  invoke.mockReset();
  answer();
});
afterEach(() => vi.restoreAllMocks());

describe("setGraphiumRoot（デスクトップ）", () => {
  it("確かめてから保存先にする", async () => {
    await expect(setGraphiumRoot("/x")).resolves.toEqual(INFO);
    expect(invoke).toHaveBeenNthCalledWith(1, "check_graphium_root_choice", { path: "/x", sharedRoots: ROOTS });
    expect(invoke).toHaveBeenNthCalledWith(2, "set_graphium_root", { path: "/x" });
  });

  it("断られたら保存先を変えない", async () => {
    answer({ check_graphium_root_choice: "SAVE_FOLDER_IS_SHARED_ROOT: /x" });
    await expect(setGraphiumRoot("/x")).rejects.toThrow(t("settings.saveDir.isRegisteredShared"));
    expect(commands()).not.toContain("set_graphium_root");
  });

  it("「デフォルトに戻す」で断られたら専用の文（理由ごと）", async () => {
    answer({ check_graphium_root_choice: "SAVE_FOLDER_HOLDS_SHARES: /x" });
    await expect(setGraphiumRoot(null)).rejects.toThrow(t("settings.saveDir.defaultIsShared"));
    answer({ check_graphium_root_choice: "SAVE_FOLDER_IS_SHARED_ROOT: /x" });
    await expect(setGraphiumRoot(null)).rejects.toThrow(t("settings.saveDir.defaultIsRegisteredShared"));
    expect(invoke).toHaveBeenCalledWith("check_graphium_root_choice", { path: null, sharedRoots: ROOTS });
    expect(commands()).not.toContain("set_graphium_root");
  });

  it("確かめられないときは通す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer({ check_graphium_root_choice: "タスク失敗" });
    await setGraphiumRoot("/x");
    expect(commands()).toContain("set_graphium_root");
  });
});

describe("chooseGraphiumRoot（iPad）", () => {
  beforeEach(() => {
    ipad = true;
  });

  it("共有フォルダの一覧を渡して選ぶ", async () => {
    await expect(chooseGraphiumRoot()).resolves.toEqual(INFO);
    expect(invoke).toHaveBeenCalledWith("ios_choose_storage_folder", { sharedRoots: ROOTS });
  });

  it("守りの理由は画面の言葉にする", async () => {
    answer({ ios_choose_storage_folder: "SAVE_FOLDER_HOLDS_SHARES: /x" });
    await expect(chooseGraphiumRoot()).rejects.toThrow(t("settings.saveDir.looksShared"));
  });

  it("それ以外の失敗は今までどおり iPad の文言", async () => {
    answer({ ios_choose_storage_folder: "the chosen item is not a folder" });
    await expect(chooseGraphiumRoot()).rejects.toThrow(t("ipad.folderError.notFolder"));
  });
});
