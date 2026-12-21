// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { CaptureDock, buildCaptureTools, memoNoteTool, onNewMemoRequest, requestNewMemo } from "./CaptureDock";
import { NoteToolsDock, NoteToolsDockView, liftAboveAvoided } from "./NoteToolsDock";

const t = (key: string) => key;

// 丸は body に出す（ポータル）ので、テストごとに片付ける
afterEach(cleanup);

describe("どの画面からでもメモ・素材に入れる入口", () => {
  it("並びは メモ → 写真 → 録音 → URL → ファイル", () => {
    const noop = () => {};
    const tools = buildCaptureTools({ onMemo: noop, onPhoto: noop, onRecord: noop, onUrl: noop, onFile: noop }, t);
    expect(tools.map((tool) => tool.id)).toEqual(["memo", "capturePhoto", "record", "url", "file"]);
  });

  it("口が渡されなかった道具は並べない（録音できない環境では録音を出さない）", () => {
    const noop = () => {};
    const tools = buildCaptureTools({ onMemo: noop, onPhoto: noop, onUrl: noop, onFile: noop }, t);
    expect(tools.map((tool) => tool.id)).toEqual(["memo", "capturePhoto", "url", "file"]);
  });

  it("触る端末でなくても出る。丸を押すと並び、押した道具の口が呼ばれて畳まれる", () => {
    const onMemo = vi.fn();
    render(
      <LocaleProvider>
        <CaptureDock onMemo={onMemo} onFile={() => {}} />
      </LocaleProvider>,
    );
    const dock = () => document.querySelector('[data-dock-scope="app"]');
    expect(dock()).not.toBeNull();
    expect(document.querySelector('[data-test="noteTool-memo"]')).toBeNull();
    fireEvent.click(document.querySelector('[data-test="noteToolsToggle"]')!);
    fireEvent.click(document.querySelector('[data-test="noteTool-memo"]')!);
    expect(onMemo).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-test="noteTool-memo"]')).toBeNull();
  });

  it("開いている間、外を押す・Esc で畳まれる", () => {
    render(
      <LocaleProvider>
        <CaptureDock onMemo={() => {}} />
      </LocaleProvider>,
    );
    const toggle = () => document.querySelector('[data-test="noteToolsToggle"]')!;
    fireEvent.click(toggle());
    expect(document.querySelector('[data-test="noteTool-memo"]')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(document.querySelector('[data-test="noteTool-memo"]')).toBeNull();
    fireEvent.click(toggle());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector('[data-test="noteTool-memo"]')).toBeNull();
  });

  it("hidden の画面（スマホの取り込み画面）では出さない", () => {
    render(
      <LocaleProvider>
        <CaptureDock hidden onMemo={() => {}} />
      </LocaleProvider>,
    );
    expect(document.querySelector('[data-dock-scope="app"]')).toBeNull();
  });

  it("ノートの書く道具が出ている間は、同じ場所を譲って出さない。消えたら戻る", () => {
    const noteTools = [{ id: "ink", icon: <span>i</span>, label: "Handwriting", onClick: () => {} }];
    const { rerender } = render(
      <LocaleProvider>
        <CaptureDock onMemo={() => {}} />
        <NoteToolsDock tools={noteTools} force />
      </LocaleProvider>,
    );
    expect(document.querySelector('[data-dock-scope="app"]')).toBeNull();
    expect(document.querySelector('[data-dock-scope="note"]')).not.toBeNull();
    // 入れ替わっても、右下のトーストを上げる印は残る
    expect(document.body.hasAttribute("data-note-tools-dock")).toBe(true);
    rerender(
      <LocaleProvider>
        <CaptureDock onMemo={() => {}} />
      </LocaleProvider>,
    );
    expect(document.querySelector('[data-dock-scope="app"]')).not.toBeNull();
  });
});

describe("ノートの書く道具に足すメモ", () => {
  it("押すと、メモを書く合図が届く。区切りが付く", () => {
    const handler = vi.fn();
    const off = onNewMemoRequest(handler);
    const tool = memoNoteTool(t);
    expect(tool.dividerAfter).toBe(true);
    act(() => tool.onClick());
    expect(handler).toHaveBeenCalledTimes(1);
    off();
    requestNewMemo();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("区切りは、付けた道具のあとにだけ出る", () => {
    const tools = [memoNoteTool(t), { id: "ink", icon: <span>i</span>, label: "Handwriting", onClick: () => {} }];
    const { container } = render(
      <LocaleProvider>
        <NoteToolsDockView tools={tools} open keyboardUp={false} onToggle={() => {}} onPick={() => {}} />
      </LocaleProvider>,
    );
    const memo = container.querySelector('[data-test="noteTool-memo"]')!;
    expect(memo.nextElementSibling?.tagName).toBe("SPAN");
    expect(container.querySelectorAll("span[aria-hidden]")).toHaveLength(1);
  });
});

describe("右下にある既存の部品をよける", () => {
  const corner = { left: 1012, top: 756 };

  it("丸がチャットの入力欄に重なるなら、入力欄の上へ上がる", () => {
    expect(liftAboveAvoided(corner, [{ left: 665, top: 587, right: 984, bottom: 768 }])).toEqual({ left: 1012, top: 575 });
  });

  it("横に離れている・上に離れている部品はよけない", () => {
    expect(liftAboveAvoided(corner, [{ left: 200, top: 587, right: 900, bottom: 768 }])).toEqual(corner);
    expect(liftAboveAvoided(corner, [{ left: 665, top: 100, right: 984, bottom: 300 }])).toEqual(corner);
  });

  it("見えていない部品（大きさ 0）はよけない", () => {
    expect(liftAboveAvoided(corner, [{ left: 0, top: 0, right: 0, bottom: 0 }])).toEqual(corner);
  });
});
