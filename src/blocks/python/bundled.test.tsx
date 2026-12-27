// @vitest-environment jsdom
// Python を同梱している端末（iPad）: 準備の操作なし・保存を待ってから動かす・落ちたあとの知らせ・入っていないパッケージ

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { setInProcessBackend } from "../../lib/in-process-backend";
import { setFrameTicketIssuer } from "../../lib/isolated-frame-tickets";
import { setPythonSaveFirstCallback } from "./callbacks";
import { pythonBlock } from "./index";
import { markPythonRunning } from "../../features/python-block/run-marker";
import { stringifyPythonOutput } from "../../features/python-block/python";

const fetchMock = vi.fn();
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", fetchMock.mockReset());
  setInProcessBackend(() => new Response(null, { status: 404 }));
  setFrameTicketIssuer({
    surfaces: new Set(["python"]),
    issue: vi.fn(),
    issuePython: async () => ({ url: "http://127.0.0.1:4567/s/1", proof: "p" }),
  });
});
afterEach(() => {
  cleanup();
  setFrameTicketIssuer(null);
  setInProcessBackend(null);
  vi.unstubAllGlobals();
});

async function mount(props: Record<string, unknown> = {}) {
  let editor: object | null = null;
  const r = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[pythonBlock]}
              editable
              initialContent={[{ id: "py1", type: "python", props: { code: "import sklearn", ...props } }]}
              onEditorReady={(e: object) => { editor = e; }}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  await waitFor(() => expect((r.getByText("Run").closest("button") as HTMLButtonElement).disabled).toBe(false));
  const frame = () => r.container.querySelector("iframe") as HTMLIFrameElement | null;
  const note = (name: string) => r.container.querySelector(`[data-test="${name}"]`)?.textContent;
  return { ...r, frame, note, editor: editor! };
}

describe("Python を同梱している端末", () => {
  it("準備の操作も状態の問い合わせも無く、すぐ実行できる", async () => {
    const { container } = await mount();
    expect(container.querySelector('[data-test="python-install"]')).toBeNull();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("python-runtime"))).toEqual([]);
  });

  it("保存が終わるまで動かさない。保存に失敗しても動かす", async () => {
    const { getByText, frame, editor } = await mount();
    let saved!: () => void;
    setPythonSaveFirstCallback(editor, () => new Promise<void>((r) => { saved = r; }));
    fireEvent.click(getByText("Run"));
    await act(async () => {});
    expect(frame()).toBeNull();
    await act(async () => saved());
    await waitFor(() => expect(frame()).not.toBeNull());
    fireEvent.click(getByText("Stop"));
    setPythonSaveFirstCallback(editor, () => Promise.reject(new Error("disk")));
    fireEvent.click(getByText("Run"));
    await waitFor(() => expect(frame()).not.toBeNull());
  });

  it("実行中に画面が落ちていたら、開き直したブロックで 1 回だけ知らせる", async () => {
    const a = await mount();
    fireEvent.click(a.getByText("Run"));
    await waitFor(() => expect(a.frame()).not.toBeNull());
    const left = { ...localStorage };
    a.unmount(); // ふつうに閉じれば印は消える
    const b = await mount();
    expect(b.note("python-crashed")).toBeUndefined();
    b.unmount();
    for (const [k, v] of Object.entries(left)) localStorage.setItem(k, v as string); // 消す処理が走らなかった形
    const c = await mount();
    expect(c.note("python-crashed")).toContain("crashed");
    c.unmount();
    expect((await mount()).note("python-crashed")).toBeUndefined();
  });

  it("画面が落ちた知らせがある間は、前の結果があってもコードを開いて見せる", async () => {
    const output = stringifyPythonOutput({
      v: 1, ranAt: "2026-12-11T03:04:05.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8",
      packages: [], stdout: "1", stderr: "", repr: "", error: "", images: [],
    });
    const stop = markPythonRunning("py1");
    const left = { ...localStorage };
    stop();
    for (const [k, v] of Object.entries(left)) localStorage.setItem(k, v as string);
    const { container, note } = await mount({ output });
    expect(note("python-crashed")).toContain("crashed");
    expect(container.querySelector("textarea")).toBeTruthy();
    expect(container.querySelector('[data-test="python-close-code"]')).toBeNull();
  });

  it("入っていないパッケージの名前を出す", async () => {
    const { getByText, frame, note } = await mount();
    fireEvent.click(getByText("Run"));
    await waitFor(() => expect(frame()).not.toBeNull());
    const send = (data: unknown) =>
      act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame()!.contentWindow, data })); });
    send({ type: "graphium:mcp-sandbox-ready", token: "t", proof: "p" });
    send({ type: "graphium:python-result", token: "t", stdout: "", stderr: "", images: [], error: "x", missing: ["scikit-learn", "<b>"] });
    await waitFor(() => expect(note("python-missing")).toBe("Not included in Python on this device: scikit-learn"));
  });
});
