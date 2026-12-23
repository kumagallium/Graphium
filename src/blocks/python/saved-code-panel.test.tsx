// @vitest-environment jsdom
// Python ブロックの「保存したコード」と、素材タブの一覧: 保存・置き換え・写す（上書きしない・動かさない）・消す

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { pythonBlock } from "./index";
import { SAVED_CODE_APP_DATA_KEY, savedCodeStore } from "./saved-code-store";
import { SavedPythonScreen } from "./SavedPythonScreen";

type File = { version: number; definitions: Record<string, unknown>[] };
let file: File | null;
const SAVED = { name: "Mean", note: "of weights", code: "print(sum(xs))", addedAt: "2026-12-12T01:00:00.000Z" };

beforeEach(() => {
  file = { version: 1, definitions: [SAVED] };
  savedCodeStore.setProviderForTest({
    readAppData: async () => file,
    writeAppData: async (key: string, data: unknown) => {
      expect(key).toBe(SAVED_CODE_APP_DATA_KEY);
      file = JSON.parse(JSON.stringify(data)) as File;
    },
  } as never);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ installed: true, installing: false, progress: null, error: null, version: "314.0.8" }))),
  );
});
afterEach(() => {
  cleanup();
  savedCodeStore.setProviderForTest(null);
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(name: string) => document.querySelector<T>(`[data-test="${name}"]`);

function mount(code: string, editable = true) {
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
const blocks = () => document.querySelectorAll('[data-test="python-block"]');
const codes = () => [...document.querySelectorAll<HTMLTextAreaElement>('[data-test="python-block"] textarea')].map((e) => e.value);

async function openPanel() {
  await waitFor(() => expect(q("python-saved-btn")).toBeTruthy());
  fireEvent.click(q("python-saved-btn")!);
  await waitFor(() => expect(q("python-saved-insert")).toBeTruthy());
}

describe("Python ブロックの「保存したコード」", () => {
  it("名前と説明を付けて保存する。保存するのはコードだけで、実行結果は入らない", async () => {
    mount("x = 1");
    await openPanel();
    expect(q<HTMLButtonElement>("python-saved-save")!.disabled).toBe(true);
    fireEvent.change(q("python-saved-name")!, { target: { value: "One" } });
    fireEvent.change(q("python-saved-note")!, { target: { value: "just one" } });
    fireEvent.click(q("python-saved-save")!);
    await waitFor(() => expect(file!.definitions).toHaveLength(2));
    expect(file!.definitions[0]).toEqual({ name: "One", note: "just one", code: "x = 1", addedAt: expect.any(String) });
    // 同じコードはもう保存してあると分かる
    await waitFor(() => expect(q("python-saved-same")?.textContent).toContain("One"));
  });

  it("同じ名前は置き換える。説明を書かなければ前の説明を残す", async () => {
    mount("x = 2");
    await openPanel();
    fireEvent.change(q("python-saved-name")!, { target: { value: "Mean" } });
    expect(q("python-saved-save")!.textContent).toMatch(/Replace|置き換える/);
    fireEvent.click(q("python-saved-save")!);
    await waitFor(() => expect(file!.definitions[0].code).toBe("x = 2"));
    expect(file!.definitions).toHaveLength(1);
    expect(file!.definitions[0].note).toBe("of weights");
  });

  it("空のブロックにはその場に写す。動かさない", async () => {
    mount("");
    await openPanel();
    fireEvent.click(q("python-saved-insert")!);
    await waitFor(() => expect(codes()).toEqual([SAVED.code]));
    expect(q("python-saved")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("書きかけのコードは上書きせず、下に新しいブロックとして入れる。動かさない", async () => {
    mount("mine = 1");
    await openPanel();
    fireEvent.click(q("python-saved-insert")!);
    await waitFor(() => expect(blocks()).toHaveLength(2));
    expect(codes()).toEqual(["mine = 1", SAVED.code]);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("読むだけの表示・保存できない保存先では入口を出さない", async () => {
    mount("x = 1", false);
    await waitFor(() => expect(blocks()).toHaveLength(1));
    expect(q("python-saved-btn")).toBeNull();
    cleanup();
    savedCodeStore.setProviderForTest({} as never);
    mount("x = 1");
    await waitFor(() => expect(blocks()).toHaveLength(1));
    expect(q("python-saved-btn")).toBeNull();
  });
});

describe("Python コードの一覧（素材タブ）", () => {
  const show = () => render(<LocaleProvider><SavedPythonScreen onBack={() => {}} /></LocaleProvider>);

  it("押すと中のコードが開き、× と「削除」で消える。知らない欄を持つほかの項目は残る", async () => {
    file!.definitions.push({ name: "Other", code: "y = 2", future: 1 });
    show();
    await waitFor(() => expect(screen.queryAllByTestId("saved-python-row")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Mean" }));
    expect(q("python-code-view")!.textContent).toContain("print(sum(xs))");
    fireEvent.click(screen.getByRole("button", { name: /Delete Mean|Mean を削除/ }));
    expect(file!.definitions).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^(Delete|削除)$/ }));
    await waitFor(() => expect(file!.definitions).toEqual([{ name: "Other", code: "y = 2", future: 1 }]));
  });

  it("読めないときは「まだ何もありません」と出さない", async () => {
    file = { version: 9, definitions: [] };
    show();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Could not read|読めませんでした/));
  });
});
