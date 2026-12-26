// @vitest-environment jsdom
// Python ブロックの「ふだんは結果だけ」: 結果が残っていれば閉じて始まる・閉じている間は「実行」を出さない・
// 実行の前後とエラーでは開いたまま・注意は閉じていても出る・キャプションは props.caption に残る

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { pythonBlock } from "./index";
import { canFoldPythonCode } from "./result-first";
import { pythonCaptionOf, PYTHON_CAPTION_MAX_CHARS } from "./caption";
import { clearPythonDraft, setPythonDraft } from "./draft";
import { pythonToMarkdown } from "./to-markdown";
import { sha256Hex, stringifyPythonOutput, type PythonOutput } from "../../features/python-block/python";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ installed: true, installing: false, progress: null, error: null, version: "314.0.8" }))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = (over: Partial<PythonOutput> = {}): PythonOutput => ({
  v: 1,
  ranAt: "2026-12-11T03:04:05.000Z",
  codeSha256: "a".repeat(64),
  runtime: "pyodide 314.0.8",
  packages: [],
  stdout: "",
  stderr: "",
  repr: "",
  error: "",
  images: [],
  ...over,
});
const kept = async (over: Partial<PythonOutput> = {}) =>
  stringifyPythonOutput(base({ stdout: "4.0", codeSha256: await sha256Hex("print(1)"), ...over }));

async function mount(props: Record<string, unknown>, editable = true) {
  let editor: any = null;
  const utils = render(
    <LocaleProvider>
      <AiAssistantProvider>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[pythonBlock]}
              editable={editable}
              initialContent={[{ id: "py1", type: "python", props: { code: "print(1)", ...props } }]}
              onEditorReady={(e) => (editor = e)}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>,
  );
  await waitFor(() => expect(editor).not.toBeNull());
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-block"]')).toBeTruthy());
  return { ...utils, editor };
}
const q = (c: HTMLElement, name: string) => c.querySelector(`[data-test="${name}"]`) as HTMLElement | null;

describe("結果だけの表示", () => {
  it("結果が残っていれば閉じて始まる。コード・「実行」は無く、「コードを開く」で出て、「閉じる」で戻る", async () => {
    const { container } = await mount({ output: await kept() });
    expect(q(container, "python-stdout")?.textContent).toBe("4.0");
    expect(container.querySelector("textarea")).toBeNull();
    expect(q(container, "python-run")).toBeNull();
    expect(q(container, "python-foot")).toBeTruthy();
    fireEvent.click(q(container, "python-open-code")!);
    expect((container.querySelector("textarea") as HTMLTextAreaElement).value).toBe("print(1)");
    expect(q(container, "python-run")).toBeTruthy();
    expect(document.activeElement).toBe(container.querySelector("textarea"));
    fireEvent.click(q(container, "python-close-code")!);
    expect(container.querySelector("textarea")).toBeNull();
    // 押したボタンが消えるので、フォーカスは「コードを開く」へ移る
    expect(document.activeElement).toBe(q(container, "python-open-code"));
  });

  it("読むだけの表示でも閉じて始まり、コードは開いて読める", async () => {
    const { container } = await mount({ output: await kept() }, false);
    expect(container.textContent).not.toContain("print(1)");
    expect(q(container, "python-add-caption")).toBeNull();
    fireEvent.click(q(container, "python-open-code")!);
    await waitFor(() => expect(q(container, "python-code-view")?.textContent).toContain("print(1)"));
  });

  it("結果が無い・エラーで終わった・何も出なかったときは、コードを開いたまま（閉じるボタンも無い）", async () => {
    for (const output of ["", await kept({ stdout: "", error: "ZeroDivisionError" }), await kept({ stdout: "" })]) {
      const { container, unmount } = await mount({ output });
      expect(container.querySelector("textarea")).toBeTruthy();
      expect(q(container, "python-close-code")).toBeNull();
      unmount();
    }
  });

  it("コードが変わっていれば、閉じていても注意が出る", async () => {
    const { container } = await mount({ output: await kept({ codeSha256: "b".repeat(64) }) });
    await waitFor(() => expect(q(container, "python-output-stale")?.textContent).toBe(t("python.output.stale")));
    expect(q(container, "python-foot")).toBeTruthy();
  });

  it("標準エラーは「警告あり」に縮める。標準エラーしか無ければ中身を出す", async () => {
    const a = await mount({ output: await kept({ stderr: "DeprecationWarning" }) });
    expect(q(a.container, "python-stderr")).toBeNull();
    expect(q(a.container, "python-has-warnings")).toBeTruthy();
    a.unmount();
    const b = await mount({ output: await kept({ stdout: "", stderr: "only this" }) });
    expect(q(b.container, "python-stderr")?.textContent).toBe("only this");
  });

  it("書いて実行した直後は開いたまま（直してすぐ試せる）", async () => {
    const { container, editor } = await mount({});
    await waitFor(() => expect((q(container, "python-run") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(q(container, "python-run")!);
    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    const send = (data: unknown) =>
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data }));
      });
    send({ type: "graphium:mcp-sandbox-ready", token: "tok" });
    send({ type: "graphium:python-result", token: "tok", stdout: "1", stderr: "", images: [] });
    await waitFor(() => expect(editor.getBlock("py1").props.output).not.toBe(""));
    await waitFor(() => expect(q(container, "python-close-code")).toBeTruthy());
    expect(container.querySelector("textarea")).toBeTruthy();
  });

  it("AI の下書きが来れば閉じていても開く。そのままコードを直したら、下書きをやめても閉じない", async () => {
    const { container, editor } = await mount({ output: await kept() });
    act(() => void setPythonDraft(editor, "py1", "print(2)"));
    await waitFor(() => expect(container.querySelector("textarea")).toBeTruthy());
    act(() => clearPythonDraft(editor, "py1"));
    await waitFor(() => expect(container.querySelector("textarea")).toBeNull());
    act(() => void setPythonDraft(editor, "py1", "print(2)"));
    await waitFor(() => expect(container.querySelector("textarea")).toBeTruthy());
    fireEvent.change(container.querySelector("textarea")!, { target: { value: "print(3)" } });
    act(() => clearPythonDraft(editor, "py1"));
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector("textarea")).toBeTruthy();
  });

  it("閉じられる結果かの判定", () => {
    expect(canFoldPythonCode("x", null)).toBe(false);
    expect(canFoldPythonCode(" ", base({ stdout: "1" }))).toBe(false);
    expect(canFoldPythonCode("x", base({ stdout: "1" }))).toBe(true);
    expect(canFoldPythonCode("x", base({ images: [{ fileId: "a", width: 1, height: 1 }] }))).toBe(true);
    expect(canFoldPythonCode("x", base({ stdout: "1", error: "E" }))).toBe(false);
    expect(canFoldPythonCode("x", base({ writes: [{ tableBlockId: "t", column: "c", texts: ["1"] }] as never }))).toBe(true);
  });
});

describe("キャプション", () => {
  it("書くと props.caption に残り、Enter で確定する。変換中の Enter では閉じない", async () => {
    const { container, editor } = await mount({ output: await kept() });
    fireEvent.click(q(container, "python-add-caption")!);
    const input = q(container, "python-caption-input") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "生地の高さ" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(q(container, "python-caption-input")).toBeTruthy();
    fireEvent.compositionEnd(input);
    await new Promise((r) => setTimeout(r, 60));
    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(q(container, "python-caption-input")).toBeNull();
    expect(q(container, "python-caption")?.textContent).toBe("生地の高さ");
    expect(editor.getBlock("py1").props.caption).toBe("生地の高さ");
    expect(q(container, "python-add-caption")).toBeNull();
  });

  it("読むだけの表示では、出るだけで直せない", async () => {
    const { container } = await mount({ output: await kept(), caption: "平均" }, false);
    expect(q(container, "python-caption")?.tagName).toBe("DIV");
  });

  it("文字列でない・長すぎる値は、そのまま使わない", () => {
    expect(pythonCaptionOf({ caption: 1 })).toBe("");
    expect(pythonCaptionOf({ caption: "a".repeat(9999) })).toHaveLength(PYTHON_CAPTION_MAX_CHARS);
  });

  it("Enter で確定すると、フォーカスはキャプションのボタンへ移る", async () => {
    const { container } = await mount({ output: await kept(), caption: "平均" });
    fireEvent.click(q(container, "python-caption")!);
    fireEvent.keyDown(q(container, "python-caption-input")!, { key: "Enter", keyCode: 13 });
    await waitFor(() => expect(document.activeElement).toBe(q(container, "python-caption")));
  });

  it("コードが空でも、Markdown にキャプションは残る", () => {
    const out = pythonToMarkdown({ type: "python", props: { code: "", caption: "平均" } } as never, { children: [] } as never);
    expect(out).toMatchObject([{ type: "paragraph", content: [{ text: "平均" }] }]);
  });

  it("Markdown では最後に段落で出る", () => {
    const out = pythonToMarkdown({ type: "python", props: { code: "x", caption: "平均" } } as never, { children: [] } as never);
    expect(out[1]).toMatchObject({ type: "paragraph", content: [{ text: "平均" }] });
  });
});
