// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installExternalLinkHandler, isSameOriginHref, openExternalUrl } from "./external-link";

// Tauri 扱いのとき、外部リンクのクリックは opener プラグインを動的 import して開く（待たずに投げる）。
// 本物を読むと失敗して window.open に落ち、それがテストの後始末より後に走ることがある
// （負荷が高いと「window is not defined」の未処理エラーになる）。偽物にして、各テストで読み込みの完了を待つ
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  document.body.innerHTML = "";
});

describe("openExternalUrl の入口検査（監査 #37）", () => {
  it("javascript: / data: / file: は開かない", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    for (const u of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "smb://h/s"]) {
      await openExternalUrl(u);
    }
    expect(open).not.toHaveBeenCalled();
  });

  it("https は開く", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    await openExternalUrl("https://example.com/");
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("installExternalLinkHandler: 許可リスト外のスキーム", () => {
  const click = (html: string) => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    installExternalLinkHandler();
    document.body.innerHTML = html;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    document.getElementById("a")!.dispatchEvent(ev);
    return ev;
  };

  it("smb: / file: / ms-msdt: / javascript: は遷移させない", () => {
    for (const h of ["smb://h/s", "file:///etc/passwd", "ms-msdt:/id x", " JaVa\tScript:alert(1)"]) {
      expect(click(`<a id="a" href="${h}">x</a>`).defaultPrevented, h).toBe(true);
    }
  });

  it("相対・# 始まり・mailto・blob:・data: は素通し", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    for (const h of ["#top", "/Graphium/manual/", "x.html", "mailto:a@e.example", "blob:http://localhost/abc", "data:text/plain,x"]) {
      expect(click(`<a id="a" href="${h}">x</a>`).defaultPrevented, h).toBe(false);
    }
    await vi.dynamicImportSettled();
  });
});

describe("installExternalLinkHandler: SVG の <a>（監査 #96）", () => {
  it("xlink:href のみの SVG <a> も横取りされ、メインウィンドウは遷移しない", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.spyOn(window, "open").mockImplementation(() => null);
    installExternalLinkHandler();
    document.body.innerHTML = `<svg><a xlink:href="https://attacker.example/signin"><rect id="r" width="9" height="9"/></a></svg>`;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    document.getElementById("r")!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await vi.dynamicImportSettled();
  });

  it("SVG の <a href=javascript:> は遷移させない", () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    installExternalLinkHandler();
    document.body.innerHTML = `<svg><a href="java&#9;script:alert(1)"><rect id="r2" width="9" height="9"/></a></svg>`;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    document.getElementById("r2")!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe("isSameOriginHref（アプリ自身を指す絶対 URL は素通しする）", () => {
  it("同じスキーム・ホストなら true（「リンクをコピー」が作る tauri://localhost/…#note/<id>）", () => {
    expect(isSameOriginHref("tauri://localhost/index.html#note/abc", "tauri://localhost/index.html")).toBe(true);
    expect(isSameOriginHref("http://tauri.localhost/#note/abc", "http://tauri.localhost/")).toBe(true);
  });

  it("別のスキーム・別のホスト・解釈できない値は false", () => {
    expect(isSameOriginHref("smb://localhost/share", "tauri://localhost/")).toBe(false);
    expect(isSameOriginHref("tauri://evil.example/x", "tauri://localhost/")).toBe(false);
    expect(isSameOriginHref("file:///etc/passwd", "tauri://localhost/")).toBe(false);
    expect(isSameOriginHref("not a url", "tauri://localhost/")).toBe(false);
  });
});

describe("installExternalLinkHandler: 行き先の無い a が内側にあるとき", () => {
  it("外側の行き先を持つリンクを扱う（画面は移らない）", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.spyOn(window, "open").mockImplementation(() => null);
    installExternalLinkHandler();
    const outer = document.createElementNS("http://www.w3.org/2000/svg", "a");
    outer.setAttribute("href", "https://example.org/outer");
    const inner = document.createElement("a");
    inner.textContent = "x";
    outer.appendChild(inner);
    document.body.appendChild(outer);
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    inner.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await vi.dynamicImportSettled();
  });
});
