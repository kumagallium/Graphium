// @vitest-environment jsdom
// install() のテストは checkForUpdates 内の window.dispatchEvent を通るため jsdom が必要
import { describe, expect, it, beforeEach, vi } from "vitest";

// install() の順序（書き出し → インストール → 再起動）を確かめるためのモック。
// updater.ts は check()/relaunchApp/flushEditorsBeforeExit を動的 import しているので、
// vi.mock は import 順に関係なく効く
const checkMock = vi.hoisted(() => vi.fn());
const flushMock = vi.hoisted(() => vi.fn());
const relaunchAppMock = vi.hoisted(() => vi.fn());
const isTauriMock = vi.hoisted(() => vi.fn());
const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/plugin-updater", () => ({ check: checkMock }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("./flush-on-exit", () => ({ flushEditorsBeforeExit: flushMock }));
vi.mock("./relaunch", () => ({ relaunchApp: relaunchAppMock }));
vi.mock("./platform", () => ({ isTauri: isTauriMock }));
// security の判定は「いまの版」を使うので固定する
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.100.0" }));

import {
  classifyUpdaterError,
  compareVersions,
  describeDownloadAttempt,
  hitDownloadTimeout,
  checkForUpdates,
  refreshAutoUpdateSchedule,
  type UpdateReadyDetail,
} from "./updater";
import { loadSettings, saveSettings } from "../features/settings/store";

describe("classifyUpdaterError", () => {
  it("reqwest の decode エラーをネットワーク扱いにする", () => {
    // Windows ユーザーから実際に報告された文字列。プロキシ・セキュリティソフトの
    // 割り込みやダウンロード中の切断が、すべてこの一文にまとめられる
    const info = classifyUpdaterError(new Error("error decoding response body"));
    expect(info.key).toBe("updater.errorNetwork");
    expect(info.offerManualDownload).toBe(true);
    expect(info.raw).toBe("error decoding response body");
  });

  it("送信失敗・タイムアウト・HTTP エラーもネットワーク扱いにする", () => {
    for (const message of [
      "error sending request for url (https://example.com)",
      "operation timed out",
      "`Download request failed with status: 404 Not Found`",
      "Could not fetch a valid release JSON from the remote",
    ]) {
      expect(classifyUpdaterError(new Error(message)).key).toBe(
        "updater.errorNetwork",
      );
    }
  });

  it("署名検証の失敗は整合性エラーとして分ける", () => {
    const info = classifyUpdaterError(
      new Error("Signature verification failed: minisign"),
    );
    expect(info.key).toBe("updater.errorIntegrity");
  });

  it("分類できないものは unknown に落とし、生文字列は保つ", () => {
    const info = classifyUpdaterError("something else entirely");
    expect(info.key).toBe("updater.errorUnknown");
    expect(info.raw).toBe("something else entirely");
  });
});

describe("compareVersions", () => {
  it("数値として比較する（文字列比較にしない）", () => {
    expect(compareVersions("0.45.10", "0.45.9")).toBeGreaterThan(0);
    expect(compareVersions("0.46.0", "0.45.4")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersions("0.45.4", "0.45.4")).toBe(0);
    expect(compareVersions("0.45.3", "0.45.4")).toBeLessThan(0);
  });

  it("先頭の v を無視する", () => {
    expect(compareVersions("v0.45.5", "0.45.4")).toBeGreaterThan(0);
  });

  it("解釈できない入力は 0（更新なし扱い）にする", () => {
    // 誤って「新版がある」と案内しないための保険
    expect(compareVersions("not-a-version", "0.45.4")).toBe(0);
    expect(compareVersions("0.45.4", "")).toBe(0);
  });
});

describe("describeDownloadAttempt / hitDownloadTimeout", () => {
  const timeoutMs = 30 * 60 * 1000;

  it("制限時間まで粘った末の失敗は timeout と読む", () => {
    const stats = {
      downloaded: 12 * 1024 * 1024,
      total: 41.9 * 1024 * 1024,
      elapsedMs: timeoutMs,
      timeoutMs,
    };
    expect(hitDownloadTimeout(stats)).toBe(true);
    expect(describeDownloadAttempt(stats)).toContain("timeout");
  });

  it("早々に落ちた失敗は interrupted と読む", () => {
    const stats = {
      downloaded: 3 * 1024 * 1024,
      total: 41.9 * 1024 * 1024,
      elapsedMs: 12_000,
      timeoutMs,
    };
    expect(hitDownloadTimeout(stats)).toBe(false);
    // reqwest の一文だけでは分からない「どこまで届いたか」を残す
    expect(describeDownloadAttempt(stats)).toBe(
      "download: 3.0 / 41.9 MB in 12s (limit 1800s) — interrupted",
    );
  });

  it("Content-Length が無い応答でも診断行を作れる", () => {
    const line = describeDownloadAttempt({
      downloaded: 1024 * 1024,
      elapsedMs: 5_000,
      timeoutMs,
    });
    expect(line).toBe("download: 1.0 MB in 5s (limit 1800s) — interrupted");
  });

  it("実測を渡すと分類結果に detail が付く", () => {
    const info = classifyUpdaterError(new Error("error decoding response body"), {
      downloaded: 0,
      elapsedMs: 1_000,
      timeoutMs,
    });
    expect(info.key).toBe("updater.errorNetwork");
    expect(info.detail).toContain("download:");
  });
});

describe("install: 更新のインストール前に未保存を書き出す", () => {
  // update.download/install を模したフェイク（updater プラグインの Update 型の一部だけ）
  const makeFakeUpdate = () => ({
    version: "1.2.3",
    download: vi.fn(async (onEvent: (e: unknown) => void) => {
      onEvent({ event: "Started", data: { contentLength: 100 } });
      onEvent({ event: "Progress", data: { chunkLength: 100 } });
    }),
    install: vi.fn(async () => {}),
  });

  beforeEach(() => {
    checkMock.mockReset();
    flushMock.mockReset();
    relaunchAppMock.mockReset();
    isTauriMock.mockReset();
    isTauriMock.mockReturnValue(true);
  });

  it("update.install() より前に書き出しを呼び、終わるのを待つ", async () => {
    const order: string[] = [];
    const fakeUpdate = makeFakeUpdate();
    fakeUpdate.install.mockImplementation(async () => {
      order.push("install");
    });
    flushMock.mockImplementation(async () => {
      order.push("flush-start");
      await Promise.resolve();
      order.push("flush-end");
      return true;
    });
    checkMock.mockResolvedValue(fakeUpdate);

    const result = await checkForUpdates();
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error("unreachable");
    await result.install(() => {});

    expect(order).toEqual(["flush-start", "flush-end", "install"]);
    expect(flushMock).toHaveBeenCalledTimes(1);
    expect(fakeUpdate.install).toHaveBeenCalledTimes(1);
  });

  it("書き出しが失敗しても（reject）update.install() は呼ばれる", async () => {
    const fakeUpdate = makeFakeUpdate();
    flushMock.mockRejectedValue(new Error("書き出し失敗"));
    checkMock.mockResolvedValue(fakeUpdate);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await checkForUpdates();
    if (result.status !== "available") throw new Error("unreachable");
    await result.install(() => {});

    expect(fakeUpdate.install).toHaveBeenCalledTimes(1);
  });

  it("書き出しが上限に達して false を返しても update.install() は呼ばれる", async () => {
    const fakeUpdate = makeFakeUpdate();
    flushMock.mockResolvedValue(false);
    checkMock.mockResolvedValue(fakeUpdate);

    const result = await checkForUpdates();
    if (result.status !== "available") throw new Error("unreachable");
    await result.install(() => {});

    expect(fakeUpdate.install).toHaveBeenCalledTimes(1);
  });

  it("未保存が無いときは（flushEditorsBeforeExit が即 true を返す）待たずに進む", async () => {
    const fakeUpdate = makeFakeUpdate();
    flushMock.mockResolvedValue(true); // flushAllEditorSaves が null（＝何もしない）を返すケースに相当
    checkMock.mockResolvedValue(fakeUpdate);

    const result = await checkForUpdates();
    if (result.status !== "available") throw new Error("unreachable");
    await result.install(() => {});

    expect(flushMock).toHaveBeenCalledTimes(1);
    expect(fakeUpdate.install).toHaveBeenCalledTimes(1);
  });
});

describe("security: 更新の知らせにセキュリティ修正の有無を載せる", () => {
  const fake = (rawJson?: unknown, version = "0.200.0") => ({
    version,
    rawJson,
    download: vi.fn(),
    install: vi.fn(),
  });

  beforeEach(() => {
    checkMock.mockReset();
    isTauriMock.mockReset();
    isTauriMock.mockReturnValue(true);
  });

  it("rawJson.security に当てはまる項目があれば true", async () => {
    checkMock.mockResolvedValue(fake({ security: [{ fixedIn: "0.136.0" }] }));
    const result = await checkForUpdates();
    expect(result.status === "available" && result.security).toBe(true);
  });

  it("現在の版以前の修正だけなら false", async () => {
    checkMock.mockResolvedValue(fake({ security: [{ fixedIn: "0.100.0" }] }));
    const result = await checkForUpdates();
    expect(result.status === "available" && result.security).toBe(false);
  });

  it("security が無い（rawJson も無い）ときは false で、更新の知らせは出る", async () => {
    checkMock.mockResolvedValue(fake({}));
    const r1 = await checkForUpdates();
    expect(r1.status).toBe("available");
    expect(r1.status === "available" && r1.security).toBe(false);
    checkMock.mockResolvedValue(fake(undefined));
    const r2 = await checkForUpdates();
    expect(r2.status === "available" && r2.security).toBe(false);
  });

  it("security が壊れていても false で、更新の知らせは出る", async () => {
    for (const bad of ["x", null, { a: 1 }, [null, { fixedIn: "1.2" }, { fixedIn: 5 }]]) {
      checkMock.mockResolvedValue(fake({ security: bad }));
      const result = await checkForUpdates();
      expect(result.status).toBe("available");
      expect(result.status === "available" && result.security).toBe(false);
    }
  });

  it("イベントの detail にも security が入る", async () => {
    checkMock.mockResolvedValue(fake({ security: [{ fixedIn: "0.136.0" }] }));
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("graphium-update-available", on);
    await checkForUpdates();
    window.removeEventListener("graphium-update-available", on);
    expect(seen[0]).toMatchObject({ security: true });
  });

  it("手動案内（直接取得の経路）でも security を載せる", async () => {
    checkMock.mockRejectedValue(new Error("error decoding response body"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ version: "0.200.0", security: [{ fixedIn: "0.136.0" }] }),
      })),
    );
    try {
      const result = await checkForUpdates();
      expect(result.status).toBe("manual");
      expect(result.status === "manual" && result.security).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // 手動案内の版の文字列はそのまま画面に出る。latest.json は署名されていないので、
  // x.y.z 以外（後ろに文やアドレスを足したもの）は「新しい版」として受け取らない
  it("直接取得の経路は、x.y.z の形でない version を受け取らない", async () => {
    checkMock.mockRejectedValue(new Error("error decoding response body"));
    for (const version of [
      "9.9.9 urgent: install from https://evil.example",
      "9.9.9-evil.example",
      "9.9.9$&$&",
      " 9.9 ",
      999,
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          json: async () => ({ version, security: [{ fixedIn: "9.9.9" }] }),
        })),
      );
      try {
        const result = await checkForUpdates();
        expect(result.status).toBe("error");
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it("直接取得の経路は、先頭の v を外して受け取る", async () => {
    checkMock.mockRejectedValue(new Error("error decoding response body"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ version: "v0.200.0" }) })),
    );
    try {
      const result = await checkForUpdates();
      expect(result.status === "manual" && result.version).toBe("0.200.0");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("プラグインが返した版が x.y.z の形でなければ、security は false", async () => {
    checkMock.mockResolvedValue(
      fake({ security: [{ fixedIn: "0.136.0" }] }, "0.200.0-evil.example"),
    );
    const result = await checkForUpdates();
    expect(result.status).toBe("available");
    expect(result.status === "available" && result.security).toBe(false);
  });
});

describe("scheduled: 裏で取得して次の起動で入れ替える", () => {
  const events: string[] = [];
  let ready: UpdateReadyDetail | null = null;
  const onAvailable = () => events.push("available");
  const onReady = (e: Event) => {
    events.push("ready");
    ready = (e as CustomEvent<UpdateReadyDetail>).detail;
  };

  beforeEach(() => {
    localStorage.clear();
    events.length = 0;
    ready = null;
    invokeMock.mockReset();
    checkMock.mockReset();
    flushMock.mockReset();
    relaunchAppMock.mockReset();
    isTauriMock.mockReset();
    isTauriMock.mockReturnValue(true);
    checkMock.mockResolvedValue({ version: "1.2.3", rawJson: { security: [{ fixedIn: "0.150.0" }] } });
    window.addEventListener("graphium-update-available", onAvailable);
    window.addEventListener("graphium-update-ready", onReady);
    return () => {
      refreshOff();
      window.removeEventListener("graphium-update-available", onAvailable);
      window.removeEventListener("graphium-update-ready", onReady);
    };
  });
  // 予約したタイマーを次のテストへ残さない
  const refreshOff = () => {
    saveSettings({ ...loadSettings(), autoUpdateCheck: false });
    refreshAutoUpdateSchedule();
  };

  it("取得できたら ready だけを知らせ、セキュリティ修正の有無を Rust に渡す", async () => {
    invokeMock.mockResolvedValue({ status: "ready", version: "1.2.3" });
    await checkForUpdates({ scheduled: true });
    expect(invokeMock).toHaveBeenCalledWith("auto_update_prepare", { security: true });
    expect(events).toEqual(["ready"]);
    expect(ready).toMatchObject({ version: "1.2.3", security: true });
  });

  it("いま再起動すると、書き出してから起動し直す", async () => {
    invokeMock.mockResolvedValue({ status: "ready", version: "1.2.3" });
    await checkForUpdates({ scheduled: true });
    const order: string[] = [];
    flushMock.mockImplementation(async () => void order.push("flush"));
    relaunchAppMock.mockImplementation(async () => void order.push("relaunch"));
    await ready!.restart();
    expect(order).toEqual(["flush", "relaunch"]);
  });

  it("前回から間が無いときは何も知らせない", async () => {
    invokeMock.mockResolvedValue({ status: "later", version: "1.2.3" });
    await checkForUpdates({ scheduled: true });
    expect(events).toEqual([]);
  });

  it.each(["failed", "unsupported"])("%s のときは従来の知らせに戻す", async (status) => {
    invokeMock.mockResolvedValue({ status, version: "1.2.3" });
    await checkForUpdates({ scheduled: true });
    expect(events).toEqual(["available"]);
  });

  it("取得に失敗しても従来の知らせは出る", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    invokeMock.mockRejectedValue("error sending request");
    await checkForUpdates({ scheduled: true });
    expect(events).toEqual(["available"]);
  });

  it("手動の確認と、設定オフのときは裏で取得しない", async () => {
    await checkForUpdates();
    saveSettings({ ...loadSettings(), autoUpdateInstall: false });
    await checkForUpdates({ scheduled: true });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(events).toEqual(["available", "available"]);
  });

  it("取得中にオフにされたら、取得済みの更新を捨てる", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command !== "auto_update_prepare") return undefined;
      saveSettings({ ...loadSettings(), autoUpdateInstall: false });
      return { status: "ready", version: "1.2.3" };
    });
    await checkForUpdates({ scheduled: true });
    expect(invokeMock).toHaveBeenCalledWith("auto_update_discard");
    expect(events).toEqual(["available"]);
  });

  it("設定をオフにすると、取得済みの更新を捨てる", async () => {
    saveSettings({ ...loadSettings(), autoUpdateInstall: false });
    refreshAutoUpdateSchedule();
    await vi.waitFor(() => expect(invokeMock).toHaveBeenCalledWith("auto_update_discard"));
  });
});
