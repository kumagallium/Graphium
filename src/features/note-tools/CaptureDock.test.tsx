// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { CaptureDock, buildCaptureTools, memoNoteTool, onNewMemoRequest, requestNewMemo } from "./CaptureDock";
import { NoteToolsDock, NoteToolsDockView, avoidCorner } from "./NoteToolsDock";

const t = (key: string) => key;

// 丸は body に出す（ポータル）ので、テストごとに片付ける
afterEach(cleanup);

describe("どの画面からでもメモ・素材に入れる入口", () => {
  it("並びは メモ → 写真 → 録音 → URL → ファイル", () => {
    const noop = () => {};
    const tools = buildCaptureTools({ onMemo: noop, onPhoto: noop, onRecord: noop, onUrl: noop }, t);
    expect(tools.map((tool) => tool.id)).toEqual(["memo", "capturePhoto", "record", "url"]);
  });

  it("口が渡されなかった道具は並べない（録音できない環境では録音を出さない）", () => {
    const noop = () => {};
    const tools = buildCaptureTools({ onMemo: noop, onPhoto: noop, onUrl: noop }, t);
    expect(tools.map((tool) => tool.id)).toEqual(["memo", "capturePhoto", "url"]);
  });

  it("触る端末でなくても出る。丸を押すと並び、押した道具の口が呼ばれて畳まれる", () => {
    const onMemo = vi.fn();
    render(
      <LocaleProvider>
        <CaptureDock onMemo={onMemo} onUrl={() => {}} />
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

  it("ノートの道具でも、メモに短い名前が付き、絵の下に見える", () => {
    const { container } = render(
      <LocaleProvider>
        <NoteToolsDockView tools={[memoNoteTool(t)]} open keyboardUp={false} onToggle={() => {}} onPick={() => {}} />
      </LocaleProvider>,
    );
    expect(container.querySelector('[data-test="noteTool-memo"]')?.textContent).toBe("mobile.send.kindMemo");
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
  // 幅 1024・高さ 768 の画面。丸の右下の角は右端・下端から 12px
  const corner = { left: 1012, top: 756 };
  const vw = 1024;

  it("右パネルの入力欄に重なるなら、パネルの左（本文側の右下）へよける", () => {
    // 右パネルの入力欄（右にアイコンの列 40px）
    expect(avoidCorner(corner, [{ left: 665, top: 587, right: 984, bottom: 768 }], vw)).toEqual({ left: 653, top: 756 });
  });

  it("左に場所が無い・真ん中に置いた入力欄なら、入力欄の上へ上がる", () => {
    // 全画面のパネル（スマホ）
    expect(avoidCorner(corner, [{ left: 0, top: 587, right: 1024, bottom: 768 }], vw)).toEqual({ left: 1012, top: 575 });
    // 真ん中に置いた入力欄（ノートなしのチャット）。右端が画面の右端から離れているので上へ
    expect(avoidCorner(corner, [{ left: 420, top: 660, right: 1020, bottom: 740 }], 1300)).toEqual({ left: 1012, top: 648 });
  });

  it("横に離れている・上に離れている部品はよけない", () => {
    expect(avoidCorner(corner, [{ left: 200, top: 587, right: 900, bottom: 768 }], vw)).toEqual(corner);
    expect(avoidCorner(corner, [{ left: 665, top: 100, right: 984, bottom: 300 }], vw)).toEqual(corner);
  });

  it("見えていない部品（大きさ 0）はよけない", () => {
    expect(avoidCorner(corner, [{ left: 0, top: 0, right: 0, bottom: 0 }], vw)).toEqual(corner);
  });

  it("狭い幅で画面の下の帯になったアイコンの列は、帯の上へよける", () => {
    // 幅 390・高さ 740 の画面で、下の帯が 684〜740
    const narrowCorner = { left: 378, top: 728 };
    expect(avoidCorner(narrowCorner, [{ left: 0, top: 684, right: 390, bottom: 740 }], 390)).toEqual({ left: 378, top: 672 });
  });
});
