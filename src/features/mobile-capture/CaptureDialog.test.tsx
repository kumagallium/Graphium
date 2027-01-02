// @vitest-environment jsdom
// CaptureDialog の付け先チップのテスト。
//
// 対象の不変条件:
// - target が無い／none ならチップを出さず、onSubmit の第 3 引数は渡らない（target 無し）か none
// - block / note / asset のとき、種類ごとの抜粋・題・名前をチップに出す
// - ✕ で外すと、チップが消え、onSubmit には none が渡る（外さなければそのままの付け先）
// - targetRemovable=false のとき ✕ を出さず、付け先は外れない
// 文言は LocaleProvider の既定（jsdom → en）で照合する。

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { CaptureDialog, sheetBox } from "./CaptureDialog";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { __setReactionProviderForTest } from "../reactions/reaction-store";
import type { MemoTarget } from "./memo-target";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

function setup(props: Partial<React.ComponentProps<typeof CaptureDialog>> = {}) {
  const onSubmit = vi.fn(async () => {});
  render(
    <LocaleProvider>
      <CaptureDialog
        variant="centered"
        submitting={false}
        onSubmit={onSubmit}
        onClose={() => {}}
        {...props}
      />
    </LocaleProvider>,
  );
  return { onSubmit };
}

async function writeAndSubmit(text: string) {
  const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: text } });
  fireEvent.keyDown(textarea, { key: "Enter", metaKey: true });
}

const BLOCK: MemoTarget = {
  kind: "block",
  fileId: "n1",
  title: "SEM 観察",
  blockId: "b1",
  blockText: "粒界に析出物",
};

describe("CaptureDialog の付け先チップ", () => {
  it("target を渡さなければチップを出さず、第 3 引数も渡さない", async () => {
    const { onSubmit } = setup();
    expect(document.querySelector('[data-test="memoTargetChip"]')).toBeNull();
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, undefined);
  });

  it("none ならチップを出さない", () => {
    setup({ target: { kind: "none" } });
    expect(document.querySelector('[data-test="memoTargetChip"]')).toBeNull();
  });

  it("block は抜粋を、note は題を、asset は名前を出す", () => {
    const { unmount } = render(
      <LocaleProvider>
        <CaptureDialog variant="centered" submitting={false} onSubmit={async () => {}} onClose={() => {}} target={BLOCK} />
      </LocaleProvider>,
    );
    expect(screen.getByTitle("粒界に析出物")).toBeTruthy();
    unmount();

    const n = render(
      <LocaleProvider>
        <CaptureDialog
          variant="centered"
          submitting={false}
          onSubmit={async () => {}}
          onClose={() => {}}
          target={{ kind: "note", fileId: "n1", title: "SEM 観察" }}
        />
      </LocaleProvider>,
    );
    expect(screen.getByTitle("SEM 観察")).toBeTruthy();
    n.unmount();

    render(
      <LocaleProvider>
        <CaptureDialog
          variant="centered"
          submitting={false}
          onSubmit={async () => {}}
          onClose={() => {}}
          target={{ kind: "asset", fileId: "i1", type: "image", name: "sem.png" }}
        />
      </LocaleProvider>,
    );
    expect(screen.getByTitle("sem.png")).toBeTruthy();
  });

  it("題の無い note は「This note」、抜粋の無い block は汎用の文言を出す", () => {
    const { unmount } = render(
      <LocaleProvider>
        <CaptureDialog
          variant="centered"
          submitting={false}
          onSubmit={async () => {}}
          onClose={() => {}}
          target={{ kind: "note", fileId: "n1" }}
        />
      </LocaleProvider>,
    );
    expect(screen.getByTitle("This note")).toBeTruthy();
    unmount();
    render(
      <LocaleProvider>
        <CaptureDialog
          variant="centered"
          submitting={false}
          onSubmit={async () => {}}
          onClose={() => {}}
          target={{ kind: "block", fileId: "n1", blockId: "b1", blockText: "" }}
        />
      </LocaleProvider>,
    );
    expect(screen.getByTitle("Linked block")).toBeTruthy();
  });

  it("外さなければ、付け先をそのまま onSubmit に渡す", async () => {
    const { onSubmit } = setup({ target: BLOCK });
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, BLOCK);
  });

  it("✕ で外すとチップが消え、none が渡る", async () => {
    const { onSubmit } = setup({ target: BLOCK });
    fireEvent.click(screen.getByRole("button", { name: "Detach" }));
    expect(screen.queryByTitle("粒界に析出物")).toBeNull();
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, { kind: "none" });
  });

  it("targetRemovable=false のときは ✕ を出さず、付け先は外れない", async () => {
    const { onSubmit } = setup({ target: BLOCK, targetRemovable: false });
    expect(screen.queryByRole("button", { name: "Detach" })).toBeNull();
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, BLOCK);
  });
});

describe("CaptureDialog のリアクション（withReactions）", () => {
  const provider = { readAppData: async () => null, writeAppData: async () => {}, listAppDataKeys: async () => [] };
  afterEach(() => __setReactionProviderForTest(null));

  it("withReactions を渡さなければボタンを出さず、第 4 引数も渡さない", async () => {
    __setReactionProviderForTest(provider);
    const { onSubmit } = setup();
    expect(screen.queryByRole("group", { name: /./ })).toBeNull();
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, undefined);
  });

  it("選んだ種類を、保存時に第 4 引数で返す（何も選ばなければ空）", async () => {
    __setReactionProviderForTest(provider);
    const { onSubmit } = setup({ withReactions: true });
    fireEvent.click(screen.getByRole("button", { name: /^Spark$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Makes sense$/ }));
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, undefined, ["convinced", "spark"]);
  });

  it("もう一度押すと外れ、選ばなければ空で返る", async () => {
    __setReactionProviderForTest(provider);
    const { onSubmit } = setup({ withReactions: true });
    const btn = screen.getByRole("button", { name: /^Makes sense$/ });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await writeAndSubmit("メモ");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, undefined, []);
  });

  it("キャンセル（保存せず閉じる）では onSubmit が呼ばれない", () => {
    __setReactionProviderForTest(provider);
    const onClose = vi.fn();
    const { onSubmit } = setup({ withReactions: true, onClose });
    fireEvent.click(screen.getByRole("button", { name: /^Makes sense$/ }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("モバイルの下からの入力欄（sheet）", () => {
  function sheet(props: Partial<React.ComponentProps<typeof CaptureDialog>> = {}) {
    const onSubmit = vi.fn(async () => {});
    const onClose = vi.fn();
    render(
      <LocaleProvider>
        <CaptureDialog variant="sheet" submitting={false} onSubmit={onSubmit} onClose={onClose} {...props} />
      </LocaleProvider>,
    );
    return { onSubmit, onClose };
  }
  const send = () => document.querySelector('[data-test="memoSheetSend"]') as HTMLButtonElement;
  const backdrop = () => document.querySelector('[data-test="memoSheetBackdrop"]') as HTMLElement;

  it("送信は書く欄の横にあり、書くまで押せない。押すと本文が渡る", async () => {
    const { onSubmit } = sheet();
    expect(send().disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "焼成を 5 分長くした" } });
    expect(send().disabled).toBe(false);
    // 書く欄と同じ行（欄の次の兄弟）にある
    expect(screen.getByRole("textbox").nextElementSibling).toBe(send());
    fireEvent.click(send());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("焼成を 5 分長くした", undefined, undefined));
  });

  it("押した瞬間に欄のフォーカスを外さない（キーボードが閉じて押し損ねない）", () => {
    sheet();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "メモ" } });
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    send().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("外側を押して閉じるのは、何も書いていないときだけ。× はいつでも閉じる", () => {
    const { onClose } = sheet();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "書きかけ" } });
    fireEvent.click(backdrop());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(backdrop());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("付け先のチップは欄の上に出て、付け先はそのまま渡る", async () => {
    const { onSubmit } = sheet({ target: BLOCK });
    expect(document.querySelector('[data-test="memoTargetChip"]')).not.toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "メモ" } });
    fireEvent.click(send());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("メモ", undefined, BLOCK));
  });

  it("ノートの上で開いたときだけ、本文には入らないことを欄の上に書く", () => {
    sheet({ overNote: true });
    expect(document.querySelector('[data-test="memoSheetDestination"]')?.textContent).toBe(
      "Saved as a memo (not added to the note)",
    );
    cleanup();
    sheet();
    expect(document.querySelector('[data-test="memoSheetDestination"]')).toBeNull();
  });

  it("置く範囲は、キーボードを除いた見えている範囲", () => {
    // キーボードが出て、見える範囲が 844 → 508 に縮み、110 送られた（844 は、いちばん大きかった見える高さ）
    expect(sheetBox({ offsetTop: 110, height: 508 }, 844)).toEqual({ top: 110, height: 508, keyboardUp: true });
    expect(sheetBox({ offsetTop: 0, height: 844 }, 844)).toEqual({ top: 0, height: 844, keyboardUp: false });
    expect(sheetBox(null, 844)).toEqual({ top: 0, height: 844, keyboardUp: false });
  });
});

describe("CaptureDialog の書きかけを守る", () => {
  afterEach(() => __setConfirmResponderForTest(null));

  const open = (variant: "centered" | "sheet" = "centered") => {
    const onClose = vi.fn();
    setup({ variant, onClose });
    return { onClose, textarea: screen.getByRole("textbox") as HTMLTextAreaElement };
  };
  const backdrop = () => document.querySelector(".fixed.inset-0") as HTMLElement;

  it("変換中の Esc では閉じない", () => {
    const { onClose, textarea } = open();
    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: "Escape", isComposing: true, keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("中央の版は、書きかけがあると背景を押しても閉じない", () => {
    const { onClose, textarea } = open();
    fireEvent.change(textarea, { target: { value: "　書きかけ" } });
    fireEvent.click(backdrop());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("空白だけなら、背景でも Esc でもそのまま閉じる", () => {
    const { onClose, textarea } = open();
    fireEvent.change(textarea, { target: { value: "　 " } });
    fireEvent.click(backdrop());
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each(["centered", "sheet"] as const)("%s: 書きかけの Esc は確かめ、断ると残り、認めると閉じる", async (variant) => {
    let answer = false;
    const ask = vi.fn(() => answer);
    __setConfirmResponderForTest(ask);
    const { onClose, textarea } = open(variant);
    fireEvent.change(textarea, { target: { value: "書きかけ" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(textarea.value).toBe("書きかけ");
    answer = true;
    fireEvent.keyDown(textarea, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
