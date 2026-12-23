// @vitest-environment jsdom
// 設定 › 連携 の「スマホから送る」セクションのテスト。
//
// このセクションの役割はデスクトップ = **受け取り側**であることの表現:
// - 受信フォルダ（<root>/Inbox/ の親）を共有フォルダと同じ作法で指定できる
// - 「処理済みを _imported/ に残す」を切り替えられる（受信箱ビューと同じ localStorage）
// - 接続/切断ボタンは無い（回帰防止）。トークンは端末ごとの localStorage なので
//   デスクトップで接続してもスマホには効かず、しかも GIS の認可は window.open を
//   使うため Tauri の WebView では必ず "Failed to open popup window" になる
// - 代わりにスマホで開くための QR が出る
//
// 文言は LocaleProvider の既定（jsdom の navigator.language → en）で照合する。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { getInboxKeepArchive, setInboxRoot } from "../mobile-capture/inbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 設定モーダルの import 連鎖（→ markdown-export → media-preview → PdfViewer）対策。
// react-pdf は import しただけで pdfjs が DOMMatrix を触り jsdom では落ちる
// （MobileCaptureView.test.tsx / InboxView.test.tsx と同じ）。
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} as Record<string, unknown> },
  Document: () => null,
  Page: () => null,
}));

// フォルダピッカーは Tauri のダイアログ。選択結果だけを差し替える。
const pickInboxRootMock = vi.fn<() => Promise<string | null>>();
vi.mock("../../lib/storage/shared", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("../../lib/storage/shared");
  return { ...actual, pickInboxRoot: () => pickInboxRootMock() };
});

// iPhone のアプリかどうかだけを差し替える
const device = vi.hoisted(() => ({ iphone: false }));
vi.mock("../../lib/storage/shared/picker", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("../../lib/storage/shared/picker");
  return { ...actual, isIpadBuild: () => device.iphone, isIphoneApp: () => device.iphone };
});

// jsdom は matchMedia を持たない。設定モーダルが useIsDesktop（A4 の既定の行の出し分け）を
// 使うので、デスクトップの幅としてスタブする。
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// 設定モーダルは開いた瞬間にモデル一覧などを引く。ネットワークは黙らせる。
beforeEach(() => {
  device.iphone = false;
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI__ = {};
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ models: [], default: null }),
      text: async () => "{}",
    }),
  );
  pickInboxRootMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).__TAURI__;
  localStorage.clear();
});

async function renderConnectionsTab() {
  const { SettingsModal } = await import("./modal");
  const result = render(
    <LocaleProvider>
      <SettingsModal isOpen onClose={() => {}} initialTab="connections" />
    </LocaleProvider>,
  );
  // 「スマホから送る」は「Send from your phone or browser」の束の中にあり、既定では
  // 畳まれている。開いてから中を見る。
  fireEvent.click(await screen.findByRole("button", { name: /Send from your phone or browser/ }));
  await screen.findByText("Send from your phone");
  return result;
}

describe("Settings › Connections — send from your phone section", () => {
  it("on an iPhone, shows only the row that sends to the computer", async () => {
    device.iphone = true;
    const { SettingsModal } = await import("./modal");
    render(
      <LocaleProvider>
        <SettingsModal isOpen onClose={() => {}} initialTab="connections" />
      </LocaleProvider>,
    );
    // 畳んだ束に入れず、そのまま見える
    expect(await screen.findByText("Send to your computer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send from your phone or browser/ })).toBeNull();
    expect(screen.queryByText("Inbox folder")).toBeNull();
    expect(screen.queryByTestId("mobile-connect-qr-code")).toBeNull();
  });

  it("has no connect/disconnect button (connecting is the phone's job)", async () => {
    await renderConnectionsTab();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    // 端末ごとの client_id 上書きもここには置かない（スマホの設定シートにある）
    expect(screen.queryByText("Google OAuth client ID")).toBeNull();
  });

  it("guides the user to connect on the phone and shows a locally rendered QR", async () => {
    await renderConnectionsTab();
    expect(screen.getByText("Connect on your phone")).toBeTruthy();
    expect(screen.getByTestId("mobile-connect-qr-code").querySelector("svg")).toBeTruthy();
    expect(screen.getByTestId("mobile-connect-qr-url").textContent).toContain("app/");
  });

  it("picks the inbox folder the same way shared storage does", async () => {
    pickInboxRootMock.mockResolvedValue("/Users/me/Google Drive/Graphium");
    await renderConnectionsTab();
    expect(screen.getByText("Inbox folder")).toBeTruthy();

    // 共有フォルダと同じラベル（settings.shared.pick）を使う = 同じ作法
    const pickButtons = screen.getAllByRole("button", { name: "Choose folder" });
    const pickButton = pickButtons[pickButtons.length - 1];
    fireEvent.click(pickButton);
    await waitFor(() =>
      expect(screen.getByText("/Users/me/Google Drive/Graphium")).toBeTruthy(),
    );
    expect(localStorage.getItem("graphium-inbox-root")).toBe("/Users/me/Google Drive/Graphium");
  });

  it("reflects a folder chosen elsewhere (inbox view) without a reload", async () => {
    await renderConnectionsTab();
    setInboxRoot("/from/inbox/view");
    await waitFor(() => expect(screen.getByText("/from/inbox/view")).toBeTruthy());
  });

  it("toggles keep-archive, writing the same setting the inbox view reads", async () => {
    await renderConnectionsTab();
    const toggle = screen.getByRole("checkbox", {
      name: /Keep processed files/,
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(getInboxKeepArchive()).toBe(true));
  });
});
