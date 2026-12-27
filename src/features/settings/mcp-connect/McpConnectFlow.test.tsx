// @vitest-environment jsdom
// uv が無いパソコンで「uv を入れる」を押す → 進捗 → 見つかる、の流れ。
// 検索で PyPI のパッケージを選び、McpLocalView が出るところから始める。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LocaleProvider } from "../../../i18n";
import { McpConnectFlow, type McpConnectFlowProps, type McpRuntimeUvStatus } from "./McpConnectFlow";
import { McpLocalView, type McpLocalViewProps } from "./McpLocalView";
import type { LocalOption, RegistrySearchResponse } from "./registry";

// iPad の場合の登録で使う、OS の入力シートと鍵の置き場の代わり
const ipad = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipad.invoke }));
vi.mock("../../../in-process/host-tauri", () => ({ TICKET_PREFIX: "graphium-credential:", refreshCredentials: async () => [] }));
vi.mock("../../../in-process/send-consent", () => ({ confirmSendConsent: async () => true }));
vi.mock("../../../lib/in-process-backend", async (original) => ({
  ...(await original<typeof import("../../../lib/in-process-backend")>()),
  getInProcessBackend: () => ({}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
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

afterEach(() => cleanup());

const INSTALL = /Install uv|uv を入れる/;
const CANCEL = /^(Cancel|やめる)$/;
const RETRY = /Try again|もう一度試す/;

const pypiResult = {
  server: {
    name: "io.github.example/chempane",
    title: "Chempane",
    description: "Chemistry tools",
    packages: [{ registryType: "pypi", identifier: "chempane", version: "0.12.0", transport: { type: "stdio" } }],
  },
};

const idleUv: McpRuntimeUvStatus = { installable: true, installing: false, install: null, installError: null };

function renderFlow(over: Partial<McpConnectFlowProps> = {}) {
  const props: McpConnectFlowProps = {
    existingNames: [],
    searchRegistry: vi.fn(async () => ({ servers: [pypiResult], more: false })),
    testServer: vi.fn(async () => ({ ok: true as const, count: 1 })),
    getRuntimes: vi.fn(async () => ({ npx: null, uvx: null, uv: idleUv })),
    installUv: vi.fn(async () => {}),
    cancelUvInstall: vi.fn(async () => {}),
    onAdded: vi.fn(),
    onAdvanced: vi.fn(),
    onCancel: vi.fn(),
    openExternal: vi.fn(),
    ...over,
  };
  render(
    <LocaleProvider>
      <McpConnectFlow {...props} />
    </LocaleProvider>,
  );
  return props;
}

async function pickPypi() {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "chempane" } });
  fireEvent.submit(screen.getByRole("textbox").closest("form")!);
  // 定番の接続先にも同じ名前のボタンがあるので、検索結果の Chempane の行の中から選ぶ
  const row = (await screen.findByText("Chempane")).closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: /^(Set up|設定する)$/ }));
}

describe("McpConnectFlow: 入力中に候補を出す", () => {
  const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });
  const named = (title: string) => ({ server: { ...pypiResult.server, name: `io.github.example/${title}`, title } });
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("打ち終わると、ボタンを押さなくても 1 回だけ探す", async () => {
    const props = renderFlow();
    for (const v of ["che", "chem", "chemp"]) {
      type(v);
      await wait(100);
    }
    expect(props.searchRegistry).not.toHaveBeenCalled();
    await wait(300);
    expect(props.searchRegistry).toHaveBeenCalledTimes(1);
    expect(props.searchRegistry).toHaveBeenCalledWith("chemp");
    expect(screen.getByText("Chempane")).toBeTruthy();
    // 短くすると候補を片付ける
    type("ch");
    await wait(300);
    expect(screen.queryByText("Chempane")).toBeNull();
    expect(props.searchRegistry).toHaveBeenCalledTimes(1);
  });

  it("Enter で探したあと、同じ言葉で二度探さない", async () => {
    const props = renderFlow();
    type("chempane");
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    await wait(600);
    expect(props.searchRegistry).toHaveBeenCalledTimes(1);
  });

  it("前の問い合わせが遅れて返っても、今の言葉の候補を出す", async () => {
    const searchRegistry = vi.fn(
      (q: string) =>
        new Promise<RegistrySearchResponse>((resolve) => setTimeout(() => resolve({ servers: [named(`hit-${q}`)], more: false }), q === "git" ? 2000 : 100)),
    );
    renderFlow({ searchRegistry });
    type("git");
    await wait(300);
    type("github");
    await wait(400);
    expect(screen.getByText("hit-github")).toBeTruthy();
    await wait(2000);
    expect(screen.getByText("hit-github")).toBeTruthy();
    expect(screen.queryByText("hit-git")).toBeNull();
  });

  it("50 件まで出し、出し切れないときは続きがあると伝える。同じ語に戻っても案内は残る", async () => {
    const many = Array.from({ length: 51 }, (_, i) => named(`tool-${i}`));
    const MORE = /There are more\.|ほかにもあります/;
    renderFlow({ searchRegistry: vi.fn(async (q: string) => ({ servers: q === "tool" ? many : [named("one")], more: false })) });
    type("tool");
    await wait(300);
    expect(screen.getAllByText(/^tool-\d+$/)).toHaveLength(50);
    expect(screen.getByText(MORE)).toBeTruthy();
    type("one");
    await wait(300);
    expect(screen.queryByText(MORE)).toBeNull();
    type("tool");
    await wait(300);
    expect(screen.getByText(MORE)).toBeTruthy();
  });

  it("空白は - にそろえ、変換中の文字では探さない", async () => {
    const props = renderFlow();
    const box = screen.getByRole("textbox");
    fireEvent.compositionStart(box);
    type("のーしょん");
    await wait(600);
    expect(props.searchRegistry).not.toHaveBeenCalled();
    type("microsoft  learn ");
    fireEvent.compositionEnd(box);
    await wait(300);
    expect(props.searchRegistry).toHaveBeenCalledTimes(1);
    expect(props.searchRegistry).toHaveBeenCalledWith("microsoft-learn");
  });
});

describe("McpConnectFlow: uv を入れる", () => {
  beforeEach(() => vi.clearAllMocks());

  it("入れる → 進捗 → 見つかる → 環境変数・つなぐの段へ進む", async () => {
    const statuses: Array<{ npx: string | null; uvx: string | null; uv: McpRuntimeUvStatus }> = [
      { npx: null, uvx: null, uv: idleUv }, // 最初の確認
      { npx: null, uvx: null, uv: { ...idleUv, installing: true, install: { received: 7_000_000, total: 14_000_000 } } },
      { npx: null, uvx: "/data/tools/uv/0.13.13/uvx", uv: idleUv },
    ];
    const getRuntimes = vi.fn(async () => statuses[Math.min(getRuntimes.mock.calls.length - 1, statuses.length - 1)]);
    const props = renderFlow({ getRuntimes });
    await pickPypi();

    const install = await screen.findByRole("button", { name: INSTALL });
    fireEvent.click(install);
    expect(props.installUv).toHaveBeenCalledTimes(1);

    // 進捗（7 / 14 MB）と「やめる」
    expect(await screen.findByText(/7 \/ 14/, undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: CANCEL })).toBeTruthy();

    // 見つかったら自動で次へ（「つないで確かめる」が出る）
    await waitFor(() => expect(screen.queryByRole("button", { name: INSTALL })).toBeNull(), { timeout: 3000 });
    expect(await screen.findByRole("button", { name: /Connect|つないで確かめる/ }, { timeout: 3000 })).toBeTruthy();
  });

  it("やめるを押すと取得をやめ、元の「uv を入れる」に戻る", async () => {
    let installing = false;
    const getRuntimes = vi.fn(async () => ({
      npx: null,
      uvx: null,
      uv: installing ? { ...idleUv, installing: true, install: { received: 1_000_000, total: 14_000_000 } } : idleUv,
    }));
    const cancelUvInstall = vi.fn(async () => {
      installing = false;
    });
    // 押すと取得が始まる（サーバー側の installing が true になる）
    const installUv = vi.fn(async () => {
      installing = true;
    });
    renderFlow({ getRuntimes, cancelUvInstall, installUv });
    await pickPypi();
    fireEvent.click(await screen.findByRole("button", { name: INSTALL }));
    fireEvent.click(await screen.findByRole("button", { name: CANCEL }));
    expect(cancelUvInstall).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: INSTALL }, { timeout: 3000 })).toBeTruthy();
  });

  it("取得に失敗したらメッセージと再試行を出す", async () => {
    const uv: McpRuntimeUvStatus = { ...idleUv, installError: "Download failed (HTTP 503)" };
    let calls = 0;
    const getRuntimes = vi.fn(async () => ({ npx: null, uvx: null, uv: ++calls === 1 ? idleUv : uv }));
    renderFlow({ getRuntimes });
    await pickPypi();
    fireEvent.click(await screen.findByRole("button", { name: INSTALL }));
    expect(await screen.findByText(/HTTP 503/, undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: RETRY })).toBeTruthy();
  });

  it("取得できない環境（installable でない）では今までの案内だけ", async () => {
    renderFlow({ getRuntimes: vi.fn(async () => ({ npx: null, uvx: null, uv: { ...idleUv, installable: false } })) });
    await pickPypi();
    expect(await screen.findByRole("button", { name: /uv|Open the uv page/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: INSTALL })).toBeNull();
  });
});

describe("McpLocalView: 見た目だけ", () => {
  const option: LocalOption = {
    id: "x",
    title: "Chempane",
    description: "",
    publisher: "example",
    serverName: "chempane",
    runtime: "uvx",
    registryType: "pypi",
    args: ["chempane==0.12.0"],
    envFields: [],
  };
  const base: McpLocalViewProps = {
    option,
    runtime: { kind: "missing" },
    uvInstall: { kind: "ready" },
    values: {},
    phase: { kind: "idle" },
    canConnect: true,
    onValueChange: () => {},
    onOpenUrl: () => {},
    onBack: () => {},
    onConnect: () => {},
    onRecheck: () => {},
    onInstallUv: () => {},
    onCancelUvInstall: () => {},
  };
  const view = (p: Partial<McpLocalViewProps>) =>
    render(
      <LocaleProvider>
        <McpLocalView {...base} {...p} />
      </LocaleProvider>,
    );

  it("入れられるときは主ボタン + 15 MB の説明 + 副のリンク（ページを開く）", () => {
    const onInstallUv = vi.fn();
    view({ onInstallUv });
    fireEvent.click(screen.getByRole("button", { name: INSTALL }));
    expect(onInstallUv).toHaveBeenCalled();
    expect(screen.getByText(/15 MB/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open the uv page|uv のページを開く/ })).toBeTruthy();
  });

  it("取得中は進捗の帯と「やめる」", () => {
    const onCancelUvInstall = vi.fn();
    view({ uvInstall: { kind: "installing", received: 3_000_000, total: 15_000_000 }, onCancelUvInstall });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("20");
    fireEvent.click(screen.getByRole("button", { name: CANCEL }));
    expect(onCancelUvInstall).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: INSTALL })).toBeNull();
  });
});

describe("McpConnectFlow: 名前を知らなくても探せる（用途の入口と説明の言葉）", () => {
  const server = (name: string, title: string) => ({ server: { ...pypiResult.server, name, title } });

  it("用途のボタンは、選んだ候補を名前そのもので引き、語で探した結果をその下に出す", async () => {
    const searchRegistry = vi.fn(async (q: string, opts?: { exact?: boolean }): Promise<RegistrySearchResponse> => {
      if (opts?.exact) return { servers: q === "io.github.antvis/mcp-server-chart" ? [server(q, "AntV Chart")] : [], more: false };
      // 語の検索にも選んだ候補が混ざって返る（下の一覧には二度出さない）
      return { servers: [server("io.github.antvis/mcp-server-chart", "AntV Chart"), server(`io.github.example/${q}-tool`, `${q} tool`)], more: false };
    });
    renderFlow({ searchRegistry });
    fireEvent.click(screen.getByRole("button", { name: /^(Draw figures|図を描く)$/ }));

    expect(await screen.findByText(/Picked by Graphium|Graphium が選んだ候補/)).toBeTruthy();
    expect(screen.getAllByText("AntV Chart")).toHaveLength(1);
    expect(screen.getByText("chart tool")).toBeTruthy();
    // 選んだ候補は言い換えずに聞く
    expect(searchRegistry).toHaveBeenCalledWith("io.github.antvis/mcp-server-chart", { exact: true });
    expect(screen.getByRole("button", { name: /^(Draw figures|図を描く)$/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("説明の言葉は打っただけでは探さず、Enter で AI が言い換えた語で探す", async () => {
    vi.useFakeTimers();
    try {
      const searchRegistry = vi.fn(async (q: string): Promise<RegistrySearchResponse> => ({ servers: [server(`io.github.example/${q}`, `${q} server`)], more: false }));
      const suggestTerms = vi.fn(async () => ({ terms: ["chart", "plot"] }));
      renderFlow({ searchRegistry, suggestTerms });
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "図を書くもの" } });
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
      expect(searchRegistry).not.toHaveBeenCalled();
      expect(suggestTerms).not.toHaveBeenCalled();
      expect(screen.getByText(/Press Enter to search by description|説明の言葉は Enter で探します/)).toBeTruthy();

      await act(async () => void fireEvent.submit(screen.getByRole("textbox").closest("form")!));
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(suggestTerms).toHaveBeenCalledWith("図を書くもの");
      expect(searchRegistry.mock.calls.map((c) => c[0])).toEqual(["chart", "plot"]);
      expect(screen.getByText("chart server")).toBeTruthy();
      expect(screen.getByText("plot server")).toBeTruthy();
      expect(screen.getByText(/chart, plot/)).toBeTruthy();

      // 同じ言葉でもう一度 Enter しても、AI は呼び直さない
      await act(async () => void fireEvent.submit(screen.getByRole("textbox").closest("form")!));
      expect(suggestTerms).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AI が設定されていなければ、名前か用途のボタンで探すよう案内する", async () => {
    const searchRegistry = vi.fn(async () => ({ servers: [], more: false }));
    renderFlow({ searchRegistry, suggestTerms: vi.fn(async () => ({ error: "no-model" as const })) });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "論文を探すもの" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByText(/needs an AI model set up|AI の設定が要ります/)).toBeTruthy();
    expect(searchRegistry).not.toHaveBeenCalled();
  });

  it("英語の数語はまず名前で探し、0 件なら Enter で AI に言い換えて探す", async () => {
    const searchRegistry = vi.fn(async (q: string): Promise<RegistrySearchResponse> =>
      q === "draw-charts" ? { servers: [], more: false } : { servers: [server(`io.github.example/${q}`, `${q} server`)], more: false },
    );
    const suggestTerms = vi.fn(async () => ({ terms: ["chart"] }));
    renderFlow({ searchRegistry, suggestTerms });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "draw charts" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByText(/Press Enter and AI will turn it|Enter を押すと、AI が/)).toBeTruthy();
    expect(suggestTerms).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByText("chart server")).toBeTruthy();
    expect(suggestTerms).toHaveBeenCalledWith("draw charts");
  });
});

describe("McpConnectFlow: AI が失敗したとき", () => {
  it("一覧が取れないのとは別の文言で知らせ、Registry には聞かない", async () => {
    const searchRegistry = vi.fn(async () => ({ servers: [], more: false }));
    renderFlow({ searchRegistry, suggestTerms: vi.fn(async () => ({ error: "failed" as const })) });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "図を書くもの" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByText(/couldn't turn that into search words|AI で言い換えられませんでした/)).toBeTruthy();
    expect(screen.queryByText(/Couldn't load the list|一覧を取れませんでした/)).toBeNull();
    expect(searchRegistry).not.toHaveBeenCalled();
  });
});

describe("McpConnectFlow: 値の決まった欄（iPad）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("入力の画面は鍵の欄だけになり、値の決まったヘッダーは平文のまま登録する", async () => {
    vi.stubGlobal("__GRAPHIUM_IN_PROCESS_CORE__", true);
    const remote = {
      server: {
        name: "io.github.example/fixed",
        title: "Fixed",
        description: "Fixed header",
        remotes: [
          {
            type: "streamable-http",
            url: "https://example.com/mcp",
            headers: [
              { name: "X-Toolsets", value: "repos,issues" },
              // 秘密の印が無い欄にして、この画面の入力欄で値を入れる
              { name: "X-API-Key", isRequired: true },
            ],
          },
        ],
      },
    };
    const props = renderFlow({ searchRegistry: vi.fn(async () => ({ servers: [remote], more: false })) });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "fixed" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    const row = (await screen.findByText("Fixed")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: /^(Set up|設定する)$/ }));
    expect(screen.queryByText("X-Toolsets")).toBeNull();

    ipad.invoke.mockResolvedValue("graphium-credential:a1");
    fireEvent.change(document.getElementById("mcp-connect-X-API-Key")!, { target: { value: "typed-key" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Connect and check|つないで確かめる)$/ }));
    await waitFor(() => expect(props.onAdded).toHaveBeenCalled());
    expect(ipad.invoke.mock.calls.map((c) => c[1].target.header)).toEqual(["X-API-Key"]);
    expect(vi.mocked(props.onAdded).mock.calls[0][0]).toMatchObject({
      headers: { "X-Toolsets": "repos,issues", "X-API-Key": "graphium-credential:a1" },
    });
  });
});
