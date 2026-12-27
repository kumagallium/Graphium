// @vitest-environment jsdom
// Python ブロックの「AI に頼む」の札: 入力欄は空のまま、送るとどのブロックの頼みかが一緒に渡る

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));
vi.mock("../../lib/pdfjs-config", () => ({}));
vi.mock("../../base/editor", () => ({ SandboxEditor: () => <div /> }));

import { LocaleProvider, t } from "../../i18n";
import { AiAssistantProvider } from "./store";
import { AiAssistantPanel, ChatBubble } from "./panel";
import type { PythonAskTarget } from "./python-ask";

Element.prototype.scrollIntoView = () => {};
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ models: [{ name: "m" }] })))));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const preview = { codeLines: 3, tables: [{ name: "発酵", columns: ["時間", "高さ"] }], full: "条件の全文 頼み：" };
const target = (over: Partial<PythonAskTarget> = {}): PythonAskTarget => ({
  blockId: "b1", hasCode: true, read: () => preview, onRemove: vi.fn(), ...over,
});

function setup(pythonAsk?: PythonAskTarget) {
  const onSubmit = vi.fn();
  const r = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <AiAssistantPanel onSubmit={onSubmit} pythonAsk={pythonAsk} />
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  const box = r.container.querySelector("textarea")!;
  const send = (text: string) => {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
  };
  return { onSubmit, box, send, ...r };
}

describe("Python の札", () => {
  it("入力欄は空で、例が薄く出る。押すと送る中身と全文を読める", () => {
    const { box } = setup(target());
    expect(box.value).toBe("");
    expect(box.placeholder).toBe(t("python.askAi.placeholder.fix"));
    fireEvent.click(screen.getByRole("button", { name: t("python.askAi.chip.fix") }));
    expect(screen.getByText("発酵: 時間, 高さ")).toBeTruthy();
    expect(screen.queryByText(preview.full)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("python.askAi.preview.full") }));
    expect(screen.getByText(preview.full)).toBeTruthy();
  });

  it("送ると望みだけが本文になり、頼む先のブロックが添えられる（札を外すのは、断られずに送れた側）", async () => {
    const tgt = target();
    const { onSubmit, send } = setup(tgt);
    send("色を分けて");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toBe("色を分けて");
    expect(onSubmit.mock.calls[0][4]).toEqual({ pythonAsk: { blockId: "b1" } });
    expect(tgt.onRemove).not.toHaveBeenCalled();
  });

  it("ブロックが消えていたら送らず、文を残して札だけ外す", async () => {
    const tgt = target({ read: () => null });
    const { onSubmit, send, box } = setup(tgt);
    send("色を分けて");
    await waitFor(() => expect(tgt.onRemove).toHaveBeenCalled());
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box.value).toBe("色を分けて");
  });

  it("札を外した知らせは、別のブロックから頼み直すと消え、× を押しても戻らない", async () => {
    const onSubmit = vi.fn();
    const ui = (ask?: PythonAskTarget) => (
      <LocaleProvider>
        <AiAssistantProvider>
          <AiAssistantPanel onSubmit={onSubmit} pythonAsk={ask} />
        </AiAssistantProvider>
      </LocaleProvider>
    );
    const gone = target({ read: () => null });
    const { container, rerender } = render(ui(gone));
    const box = container.querySelector("textarea")!;
    fireEvent.change(box, { target: { value: "色を分けて" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(gone.onRemove).toHaveBeenCalled());
    rerender(ui());
    expect(screen.getByText(t("python.askAi.gone"))).toBeTruthy();
    rerender(ui(target({ blockId: "b2" })));
    rerender(ui());
    expect(screen.queryByText(t("python.askAi.gone"))).toBeNull();
  });

  it("札が無ければ、これまでどおりのふつうの質問", async () => {
    const { onSubmit, send } = setup();
    send("質問");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][4]).toBeUndefined();
  });

  it("× はふつうの質問に戻す", () => {
    const tgt = target();
    setup(tgt);
    fireEvent.click(screen.getByRole("button", { name: t("python.askAi.chip.remove") }));
    expect(tgt.onRemove).toHaveBeenCalledTimes(1);
  });

  it("AI の発言に付いた印は札にしない", () => {
    render(
      <LocaleProvider>
        <ChatBubble message={{ role: "assistant", content: "回答", timestamp: "2026-01-01T00:00:00Z", pythonAsk: { blockId: "b1", context: "仕込み" } }} />
      </LocaleProvider>,
    );
    expect(screen.queryByText(t("python.askAi.chip.sent"))).toBeNull();
  });

  it("送った吹き出しは望みだけを見せ、札を押すと送った中身を読める", () => {
    render(
      <LocaleProvider>
        <ChatBubble message={{ role: "user", content: "色を分けて", timestamp: "2026-01-01T00:00:00Z", pythonAsk: { blockId: "b1", context: "送った条件" } }} />
      </LocaleProvider>,
    );
    expect(screen.queryByText("送った条件")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("python.askAi.chip.sent") }));
    expect(screen.getByText("送った条件")).toBeTruthy();
  });
});
