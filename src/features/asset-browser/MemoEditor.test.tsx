// @vitest-environment jsdom
// 右パネル・サイドピークでのメモの書き直し。
//
// 対象の不変条件:
// - ⌘+Enter と「保存」で保存、Enter だけでは保存しない（改行）、Esc は取り消し（画面の Esc には届かない）
// - 出典の行は欄に出さず、保存のときに元のまま付け直す
// - 保存に失敗したら文を残して知らせる
// - 素材・ノートの一覧とメモのサイドピークに入口がある。引用しているメモの段には無い

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";

// pdf.js は jsdom に無い DOMMatrix を読み込み時に使う（ここでは PDF を描かない）
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));

import type { CaptureIndex } from "../mobile-capture";
import { MaterialSidePeek } from "./MaterialSidePeek";
import { MemoEditor } from "./MemoEditor";
import { MemoList } from "./MemoList";
import { NoteMemosSection } from "./NoteMemosSection";
import { buildMemoPeekEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom に無い。サイドピークが幅の判定に使う
window.matchMedia = ((query: string) => ({
  matches: true,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

afterEach(cleanup);

const MEMO = { id: "m1", text: "本文\n\n— paper.pdf · p.3", createdAt: "2026-12-21T08:00:00.000Z" };
const box = () => screen.getByRole("textbox", { name: "Edit memo" }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });

function setup(onEdit = vi.fn(async (_id: string, _text: string) => {})) {
  const onClose = vi.fn();
  render(
    <LocaleProvider>
      <MemoEditor memo={MEMO} onEdit={onEdit} onClose={onClose} />
    </LocaleProvider>,
  );
  return { onEdit, onClose };
}

describe("MemoEditor", () => {
  it("⌘+Enter で保存し、出典の行を元のまま付け直す", async () => {
    const { onEdit, onClose } = setup();
    expect(box().value).toBe("本文");
    type("直した本文");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onEdit).toHaveBeenCalledWith("m1", "直した本文\n\n— paper.pdf · p.3");
  });

  it("変換確定の Enter では保存しない", () => {
    const { onEdit } = setup();
    type("へんかん");
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true, keyCode: 229 });
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("Esc は取り消すだけで、画面を閉じる Esc には届かない", () => {
    const onDocumentKey = vi.fn();
    document.addEventListener("keydown", onDocumentKey);
    const { onEdit, onClose } = setup();
    type("書きかけ");
    fireEvent.keyDown(box(), { key: "Escape" });
    document.removeEventListener("keydown", onDocumentKey);
    expect(onClose).toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDocumentKey).not.toHaveBeenCalled();
  });

  it("空では保存できない。変えていなければ保存せずに閉じる", () => {
    const { onEdit, onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    type("  ");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("保存に失敗したら文を残して知らせ、もう一度保存できる", async () => {
    const onEdit = vi.fn(async (_id: string, _text: string) => {});
    onEdit.mockRejectedValueOnce(new Error("x"));
    const { onClose } = setup(onEdit);
    type("直した本文");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(box().value).toBe("直した本文");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe("書き直しの入口", () => {
  const edits = () => screen.queryAllByRole("button", { name: "Edit memo" });

  it("素材の一覧: onEditMemo があるときだけ。別のメモを開いても書きかけは残る", () => {
    const memos = [MEMO, { ...MEMO, id: "m2", text: "二つめ" }];
    const { rerender } = render(<LocaleProvider><MemoList memos={memos} /></LocaleProvider>);
    expect(edits()).toHaveLength(0);
    rerender(<LocaleProvider><MemoList memos={memos} onEditMemo={vi.fn()} /></LocaleProvider>);
    fireEvent.click(edits()[0]);
    type("書きかけ");
    fireEvent.click(edits()[0]);
    const boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    expect(boxes.map((b) => b.value)).toEqual(["書きかけ", "二つめ"]);
  });

  it("ノートの一覧: 付けたメモだけ。押してもブロックは選ばれない", () => {
    const onHighlightBlock = vi.fn();
    const captureIndex: CaptureIndex = {
      version: 1,
      updatedAt: MEMO.createdAt,
      captures: [
        { ...MEMO, id: "own", text: "付けた", sourceNote: { fileId: "n1", blockId: "b1" } },
        { ...MEMO, id: "quoted", text: "引用元" },
      ],
    };
    render(
      <LocaleProvider>
        <NoteMemosSection
          noteFileId="n1"
          captureIndex={captureIndex}
          onEditMemo={vi.fn()}
          onHighlightBlock={onHighlightBlock}
          quotedMemos={[{ blockId: "q1", captureId: "quoted" }]}
        />
      </LocaleProvider>,
    );
    expect(edits()).toHaveLength(1);
    fireEvent.click(edits()[0]);
    fireEvent.click(box());
    expect(box().value).toBe("付けた");
    expect(onHighlightBlock).not.toHaveBeenCalled();
  });

  it("メモのサイドピーク: 書き直せて、索引の新しい本文が映る", async () => {
    const index = (text: string): CaptureIndex => ({
      version: 1,
      updatedAt: MEMO.createdAt,
      captures: [{ ...MEMO, text }],
    });
    const onEditMemo = vi.fn(async (_id: string, _text: string) => {});
    const peek = (text: string) => (
      <LocaleProvider>
        <MaterialSidePeek
          inline
          entry={buildMemoPeekEntry({ ...MEMO, text: "前の文" })}
          onClose={vi.fn()}
          captureIndex={index(text)}
          onEditMemo={onEditMemo}
        />
      </LocaleProvider>
    );
    const { rerender } = render(peek("前の文"));
    fireEvent.click(edits()[0]);
    type("新しい文");
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onEditMemo).toHaveBeenCalledWith("m1", "新しい文"));
    rerender(peek("新しい文"));
    expect(screen.getAllByText("新しい文").length).toBeGreaterThan(0);
    expect(screen.queryByText("前の文")).toBeNull();
  });
});
