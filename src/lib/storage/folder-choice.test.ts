// 保存先と共有フォルダの取り違えを断る入口。文言は既定の en で照合する。
// 末尾の突き合わせは、Rust（src-tauri）の定数・命令名・引数名とのズレを見る。

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import {
  FOLDER_CHOICE_REFUSALS,
  assertGraphiumRootChoice,
  assertSharedRootChoice,
} from "./folder-choice";

const invoke = vi.fn();
let tauri = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("../platform", () => ({ isTauri: () => tauri }));

beforeEach(() => {
  tauri = true;
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("folder-choice", () => {
  it("Tauri でなければ命令を呼ばずに通す", async () => {
    tauri = false;
    await assertSharedRootChoice("/x");
    await assertGraphiumRootChoice("/x", []);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("共有フォルダの確かめは root を渡し、保存先なら画面の言葉で断る", async () => {
    await assertSharedRootChoice("/x");
    expect(invoke).toHaveBeenCalledWith("check_shared_root_choice", { root: "/x" });

    const message = t("settings.sharedFolders.isSaveFolder");
    expect(message).toMatch(/save folder/);
    // Error オブジェクトでも素の文字列でも同じ
    invoke.mockRejectedValueOnce(new Error("SHARED_ROOT_IS_SAVE_FOLDER: /x"));
    await expect(assertSharedRootChoice("/x")).rejects.toThrow(message);
    invoke.mockRejectedValueOnce("SHARED_ROOT_IS_SAVE_FOLDER: /x");
    await expect(assertSharedRootChoice("/x")).rejects.toThrow(message);
  });

  it("保存先の確かめは path と共有フォルダの一覧を渡し、理由ごとの文で断る", async () => {
    await assertGraphiumRootChoice("/x", ["/a", "/b"]);
    expect(invoke).toHaveBeenCalledWith("check_graphium_root_choice", { path: "/x", sharedRoots: ["/a", "/b"] });

    invoke.mockRejectedValueOnce("SAVE_FOLDER_IS_SHARED_ROOT: /x");
    await expect(assertGraphiumRootChoice("/x", [])).rejects.toThrow(t("settings.saveDir.isRegisteredShared"));
    invoke.mockRejectedValueOnce("SAVE_FOLDER_HOLDS_SHARES: /x");
    await expect(assertGraphiumRootChoice("/x", [])).rejects.toThrow(t("settings.saveDir.looksShared"));
  });

  it("「デフォルトに戻す」で断られたら、「このフォルダ」と言わない文にする（理由ごとに分ける）", async () => {
    const registered = t("settings.saveDir.defaultIsRegisteredShared");
    const inUse = t("settings.saveDir.defaultIsShared");
    // 登録が理由なら、一覧から外せば戻せる。その道を伝える
    expect(registered).toMatch(/remove it from your shared folders/);
    expect(inUse).not.toBe(registered);

    invoke.mockRejectedValueOnce("SAVE_FOLDER_IS_SHARED_ROOT: /x");
    await expect(assertGraphiumRootChoice(null, ["/a"])).rejects.toThrow(registered);
    invoke.mockRejectedValueOnce("SAVE_FOLDER_HOLDS_SHARES: /x");
    await expect(assertGraphiumRootChoice(null, ["/a"])).rejects.toThrow(inUse);
    expect(invoke).toHaveBeenLastCalledWith("check_graphium_root_choice", { path: null, sharedRoots: ["/a"] });
  });

  it("知らない失敗は通す（頭が途中に出るだけの文も断りと見なさない）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const reason of [
      "タスク失敗",
      "Command check_shared_root_choice not found",
      "x SHARED_ROOT_IS_SAVE_FOLDER",
    ]) {
      warn.mockClear();
      invoke.mockRejectedValueOnce(reason);
      await expect(assertSharedRootChoice("/x")).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
    }
    warn.mockClear();
    invoke.mockRejectedValueOnce("タスク失敗");
    await expect(assertGraphiumRootChoice("/x", [])).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe("Rust との突き合わせ", () => {
  const read = (name: string) =>
    readFileSync(new URL(`../../../src-tauri/src/${name}`, import.meta.url), "utf8");
  /** `head` から次の `)` まで（関数の引数の並び） */
  const signature = (source: string, head: string) => {
    const start = source.indexOf(head);
    expect(start, head).toBeGreaterThanOrEqual(0);
    return source.slice(start, source.indexOf(")", start));
  };

  it("断りの頭が folder_roles.rs の定数と揃っている", () => {
    const rust = read("folder_roles.rs");
    for (const key of Object.keys(FOLDER_CHOICE_REFUSALS)) {
      expect(rust).toContain(`pub const ${key}: &str = "${key}";`);
    }
  });

  it("命令が登録され、引数の名前が揃っている", () => {
    const lib = read("lib.rs");
    expect(lib).toMatch(/^\s*check_shared_root_choice,\s*$/m);
    expect(lib).toMatch(/^\s*check_graphium_root_choice,\s*$/m);
    const save = signature(lib, "async fn check_graphium_root_choice(");
    expect(save).toContain("path: Option<String>");
    expect(save).toContain("shared_roots: Vec<String>");
    expect(signature(lib, "async fn check_shared_root_choice(")).toContain("root: String");
    expect(signature(read("ios_storage.rs"), "pub async fn ios_choose_storage_folder(")).toContain("shared_roots");
  });
});
