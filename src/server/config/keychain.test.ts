// security コマンドの呼び出し方の確認（起動は差し替える。実キーチェーンには触れない）

import { beforeEach, describe, expect, it, vi } from "vitest";

const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFileSync: exec }));

import { setApiKey } from "./keychain.js";

const KEY = "sk-test-\"quoted\" value";

beforeEach(() => {
  exec.mockReset();
  exec.mockImplementation((_cmd: string, args: string[]) => (args[0] === "find-generic-password" ? `${KEY}\n` : ""));
});

describe("setApiKey", () => {
  it("キーは引数に載せず、標準入力に 16 進で渡す", () => {
    setApiKey("model-1", KEY);
    const [cmd, args, options] = exec.mock.calls[0] as [string, string[], { input: string }];
    expect(cmd).toBe("security");
    expect(args).toEqual(["-i"]);
    const hex = Buffer.from(KEY, "utf8").toString("hex");
    expect(options.input).toBe(`add-generic-password -U -a model-1 -s com.graphium.app -X ${hex}\n`);
    for (const call of exec.mock.calls) expect(JSON.stringify(call[1])).not.toContain("sk-test");
  });

  it("コマンド行に書けない名前は、何も起動せずに失敗する", () => {
    for (const id of ["a b", "a\nb", 'a"b', ""]) expect(() => setApiKey(id, KEY)).toThrow();
    expect(exec).not.toHaveBeenCalled();
  });

  it("1 行に収まらない長さのキーは、何も起動せずに失敗する", () => {
    expect(() => setApiKey("model-1", "k".repeat(2000))).toThrow("too long");
    expect(exec).not.toHaveBeenCalled();
  });

  it("読み戻しが一致しなければ失敗する", () => {
    expect(() => setApiKey("model-1", "sk-other")).toThrow("does not match");
  });

  it("コマンドの失敗は、出力を含まない例外にする", () => {
    exec.mockImplementation(() => {
      throw new Error("leaked 736b2d");
    });
    expect(() => setApiKey("model-1", KEY)).toThrow(/^Cannot save the API key to Keychain: the security command failed$/);
  });

  it("空のキーは項目を消すだけ", () => {
    setApiKey("model-1", "");
    expect((exec.mock.calls[0] as [string, string[]])[1][0]).toBe("delete-generic-password");
  });
});
