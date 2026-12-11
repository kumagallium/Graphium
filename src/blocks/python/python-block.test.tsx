// @vitest-environment jsdom
// Python ブロック: 開いても動かさない（枠が出ない）・未導入なら案内・読み取り専用は入力欄なし・Markdown 書き出し・登録

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { pythonBlock, pythonSlashItem } from "./index";
import { pythonToMarkdown } from "./to-markdown";

let installed = true;
beforeEach(() => {
  installed = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify({ installed, installing: false, progress: null, error: null, version: "314.0.8" })),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(editable: boolean, code = "print(1)") {
  return render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor blocks={[pythonBlock]} editable={editable} initialContent={[{ type: "python", props: { code } }]} />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
}

describe("python ブロック", () => {
  it("開いただけでは動かさない（枠が無い）。導入済みで「実行」を押すと枠が出て、「止める」で外れる", async () => {
    const { container, getByText } = mount(true);
    await waitFor(() => expect((getByText("Run").closest("button") as HTMLButtonElement).disabled).toBe(false));
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(getByText("Run"));
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
    fireEvent.click(getByText("Stop"));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("実行中にコードを編集しても、枠は作り直されず、結果は捨てられない（渡すのは「実行」を押した時点のコード）", async () => {
    const { container, getByText } = mount(true, "print(1)");
    await waitFor(() => expect((getByText("Run").closest("button") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(getByText("Run"));
    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    const post = vi.spyOn(iframe.contentWindow as Window, "postMessage");
    const send = (data: unknown) =>
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data }));
      });
    // 編集してから ready が来ても、渡るのは押した時点のコード
    fireEvent.change(container.querySelector("textarea") as HTMLTextAreaElement, { target: { value: "print(2)" } });
    send({ type: "graphium:mcp-sandbox-ready", token: "tok" });
    expect(post).toHaveBeenCalledWith({ type: "graphium:python-run", code: "print(1)" }, "*");
    // 実行中の編集で枠は作り直されない
    fireEvent.change(container.querySelector("textarea") as HTMLTextAreaElement, { target: { value: "print(3)" } });
    expect(container.querySelector("iframe")).toBe(iframe);
    // その後に結果が来れば表示される
    send({ type: "graphium:python-result", token: "tok", stdout: "1", stderr: "", images: [] });
    await waitFor(() => expect(container.querySelector('[data-test="python-stdout"]')?.textContent).toBe("1"));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("未導入なら「使えるようにする」ボタンが出て、実行は押せない", async () => {
    installed = false;
    const { getByText, container } = mount(true);
    await waitFor(() => expect(getByText(/Enable Python/)).toBeTruthy());
    expect((getByText("Run").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("読み取り専用では入力欄が無く、コードを見せるだけ", async () => {
    const { container } = mount(false);
    await waitFor(() => expect(container.textContent).toContain("print(1)"));
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("props.code が文字列でなければ空として扱う", async () => {
    const { container } = render(
      <LocaleProvider>
        <AiAssistantProvider>
          <LabelStoreProvider>
            <LinkStoreProvider>
              <SandboxEditor blocks={[pythonBlock]} editable initialContent={[{ type: "python", props: { code: 123 as unknown as string } }]} />
            </LinkStoreProvider>
          </LabelStoreProvider>
        </AiAssistantProvider>
      </LocaleProvider>,
    );
    await waitFor(() => expect(container.querySelector("textarea")).toBeTruthy());
    expect((container.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });
});

describe("python の Markdown・スラッシュ", () => {
  it("Markdown は ```python のコードブロック（空は出さない）", () => {
    const ctx = { children: [] } as never;
    const out = pythonToMarkdown({ type: "python", props: { code: "print(1)" } } as never, ctx);
    expect(out[0]).toMatchObject({ type: "codeBlock", props: { language: "python" }, content: [{ text: "print(1)" }] });
    expect(pythonToMarkdown({ type: "python", props: { code: " " } } as never, ctx)).toEqual([]);
  });

  it("スラッシュ項目に python / py / パイソン / 計算 がある", () => {
    for (const a of ["python", "py", "パイソン", "計算"]) expect(pythonSlashItem.aliases).toContain(a);
  });
});

describe("python の Markdown: 残した結果", () => {
  const ctx = { children: [] } as never;
  const out = (o: unknown) => pythonToMarkdown({ type: "python", props: { code: "print(1)", output: JSON.stringify(o) } } as never, ctx);
  const good = {
    v: 1, ranAt: "2026-12-11T03:04:05.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8",
    packages: [], stdout: "10\n", stderr: "warn", repr: "42", error: "", images: [],
  };

  it("コードの直後に、標準出力と最後の式の値を ```text で足す（標準エラーは足さない）", () => {
    const r = out(good);
    expect(r).toHaveLength(2);
    expect(r[1]).toMatchObject({ type: "codeBlock", props: { language: "text" }, content: [{ text: "10\n→ 42" }] });
  });

  it("例外は別の ```text に足す。出力が空なら足さない。壊れた output は足さない", () => {
    expect(out({ ...good, stdout: "", repr: "", error: "ZeroDivisionError" })[1]).toMatchObject({ content: [{ text: "ZeroDivisionError" }] });
    expect(out({ ...good, stdout: "", repr: "" })).toHaveLength(1);
    expect(out({ ...good, v: 3 })).toHaveLength(1);
    expect(pythonToMarkdown({ type: "python", props: { code: "x", output: "{" } } as never, ctx)).toHaveLength(1);
  });
});
