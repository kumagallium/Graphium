// @vitest-environment jsdom
// Python ブロックの「AI に頼む」と AI の下書き: 入口・差分・「これにする」で props.code だけが変わる・実行は起こさない

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const aiConfigured = vi.hoisted(() => ({ value: true }));
vi.mock("../../features/settings/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../features/settings/store")>()),
  isAgentConfigured: () => aiConfigured.value,
}));

import { LocaleProvider, t } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { pythonBlock } from "./index";
import { setPythonAskAiCallback } from "./callbacks";
import { getPythonDraft, setPythonDraft } from "./draft";
import { setAiDraftAdoptHandler } from "../../features/document-provenance/ai-draft-adopt";

beforeEach(() => {
  aiConfigured.value = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ installed: true, installing: false, progress: null, error: null, version: "314.0.8" }))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount(code = "a = 1\nprint(a)", editable = true) {
  let editor: any = null;
  // AI の入口のゲート（実アプリでは note-app が到達性 + モデル登録から決める）を差し替えられるようにする
  const tree = (ai: boolean) => (
    <LocaleProvider>
      <AiAssistantProvider aiAvailable={ai}>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <SandboxEditor
              blocks={[pythonBlock]}
              editable={editable}
              initialContent={[{ id: "py1", type: "python", props: { code } }]}
              onEditorReady={(e) => (editor = e)}
            />
          </LinkStoreProvider>
        </LabelStoreProvider>
      </AiAssistantProvider>
    </LocaleProvider>
  );
  const utils = render(tree(true));
  const setAi = (ai: boolean) => utils.rerender(tree(ai));
  await waitFor(() => expect(editor).not.toBeNull());
  await waitFor(() => expect(utils.container.querySelector('[data-test="python-run"]')).toBeTruthy());
  return { ...utils, editor, setAi };
}
const q = (c: HTMLElement, name: string) => c.querySelector(`[data-test="${name}"]`) as HTMLElement | null;

describe("「AI に頼む」", () => {
  it("受け口があり AI が使えるときだけ出る。押すと blockId と今のコードで呼ばれる", async () => {
    const { container, editor, setAi } = await mount("print(1)");
    expect(q(container, "python-ask-ai")).toBeNull();
    const ask = vi.fn();
    act(() => setPythonAskAiCallback(editor, ask));
    fireEvent.click(q(container, "python-ask-ai")!);
    expect(ask).toHaveBeenCalledWith("py1", "print(1)");
    // 起動直後の確認でモデル無しと分かってゲートが閉じたら、設定の値が「あり」のままでも消える
    setAi(false);
    expect(q(container, "python-ask-ai")).toBeNull();
  });

  it("読み取り専用では出ない", async () => {
    const { container, editor } = await mount("print(1)", false);
    act(() => setPythonAskAiCallback(editor, vi.fn()));
    expect(q(container, "python-ask-ai")).toBeNull();
  });
});

describe("AI の下書き", () => {
  it("下書きが出ている間も props.code は変わらない。差分は行単位のテキストで出る（HTML にしない）", async () => {
    const { container, editor } = await mount("a = 1\nprint(a)");
    act(() => void setPythonDraft(editor, "py1", "a = 2\nprint(a)\n<img src=x onerror=alert(1)>"));
    expect(q(container, "python-draft")).toBeTruthy();
    expect(editor.getBlock("py1").props.code).toBe("a = 1\nprint(a)");
    const diff = q(container, "python-draft-diff")!;
    expect(diff.querySelectorAll('[data-diff="add"]').length).toBe(2);
    expect(diff.querySelectorAll('[data-diff="del"]').length).toBe(1);
    expect(diff.querySelector("img")).toBeNull();
    expect(diff.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("「これにする」で props.code が変わり、下書きは消える。実行は起こらない（枠が作られない）", async () => {
    const { container, editor } = await mount("a = 1");
    act(() => void setPythonDraft(editor, "py1", "print('new')"));
    fireEvent.click(q(container, "python-draft-use")!);
    expect(editor.getBlock("py1").props.code).toBe("print('new')");
    expect(getPythonDraft(editor, "py1")).toBeUndefined();
    expect(q(container, "python-draft")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(q(container, "python-phase")).toBeNull();
    // 実行を押して初めて枠が出る
    fireEvent.click(q(container, "python-run")!);
    expect(container.querySelector("iframe")).toBeTruthy();
  });

  it("実行中に「これにする」を押しても、新しいコードで自動では動かさず、古い枠は外れる", async () => {
    const { container, editor } = await mount("a = 1");
    fireEvent.click(q(container, "python-run")!);
    expect(container.querySelector("iframe")).toBeTruthy();
    act(() => void setPythonDraft(editor, "py1", "b = 2"));
    fireEvent.click(q(container, "python-draft-use")!);
    expect(container.querySelector("iframe")).toBeNull();
    expect(editor.getBlock("py1").props.code).toBe("b = 2");
  });

  it("見えない文字を含む下書きは、印で見せて 1 行知らせる。長い下書きは打ち切って「ほか N 行」を出す", async () => {
    const { container, editor } = await mount("a = 1");
    act(() => void setPythonDraft(editor, "py1", "x = 1\u202E\n" + Array.from({ length: 600 }, (_, i) => `l${i}`).join("\n")));
    expect(q(container, "python-draft-hidden")?.textContent).toContain(t("python.draft.hidden"));
    expect(q(container, "python-draft-diff")?.textContent).toContain("⟨U+202E⟩");
    expect(q(container, "python-draft-more")?.textContent).toContain(t("python.draft.more", { n: "202" }));
    expect(q(container, "python-draft-diff")!.querySelectorAll("[data-diff]").length).toBeLessThanOrEqual(400 + 1);
  });

  it("「やめる」で下書きだけ消え、コードはそのまま", async () => {
    const { container, editor } = await mount("a = 1");
    act(() => void setPythonDraft(editor, "py1", "b = 2"));
    fireEvent.click(q(container, "python-draft-discard")!);
    expect(getPythonDraft(editor, "py1")).toBeUndefined();
    expect(q(container, "python-draft")).toBeNull();
    expect(editor.getBlock("py1").props.code).toBe("a = 1");
  });

  it("今のコードと同じ下書きは「同じ」と出す。読み取り専用では出さない", async () => {
    const { container, editor } = await mount("a = 1");
    act(() => void setPythonDraft(editor, "py1", "a = 1"));
    expect(q(container, "python-draft")?.textContent).toContain(t("python.draft.same"));
    cleanup();
    const ro = await mount("a = 1", false);
    act(() => void setPythonDraft(ro.editor, "py1", "b"));
    expect(q(ro.container, "python-draft")).toBeNull();
  });
});

describe("AI の下書きの確定を来歴へ知らせる", () => {
  it("「これにする」で、書いたチャットのモデル名・会話 id つきで 1 回だけ知らせる。「やめる」では知らせない", async () => {
    const { container, editor } = await mount("a = 1");
    const handler = vi.fn();
    setAiDraftAdoptHandler(editor, handler);
    act(() => void setPythonDraft(editor, "py1", "b = 2", { model: "gpt-oss-120b", chatId: "chat-9" }));
    fireEvent.click(q(container, "python-draft-discard")!);
    expect(handler).not.toHaveBeenCalled();
    act(() => void setPythonDraft(editor, "py1", "b = 2", { model: "gpt-oss-120b", chatId: "chat-9" }));
    fireEvent.click(q(container, "python-draft-use")!);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ blockId: "py1", kind: "python", model: "gpt-oss-120b", chatId: "chat-9" });
  });

  it("モデル名・会話 id が分からない下書きでも知らせる（来歴の側で「AI」になる）", async () => {
    const { container, editor } = await mount("a = 1");
    const handler = vi.fn();
    setAiDraftAdoptHandler(editor, handler);
    act(() => void setPythonDraft(editor, "py1", "b = 2"));
    fireEvent.click(q(container, "python-draft-use")!);
    expect(handler).toHaveBeenCalledWith({ blockId: "py1", kind: "python", model: undefined, chatId: undefined });
  });
});
