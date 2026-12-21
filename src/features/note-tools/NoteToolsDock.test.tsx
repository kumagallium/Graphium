// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { NoteToolsDockView, dockCorner, isKeyboardUp, type NoteTool } from "./NoteToolsDock";

const tools: NoteTool[] = [
  { id: "ink", icon: <span>i</span>, label: "Handwriting", onClick: () => {} },
  { id: "more", icon: <span>m</span>, label: "More", onClick: () => {} },
];

function view(props: Partial<Parameters<typeof NoteToolsDockView>[0]>) {
  return render(
    <LocaleProvider>
      <NoteToolsDockView tools={tools} open={false} keyboardUp={false} onToggle={() => {}} onPick={() => {}} {...props} />
    </LocaleProvider>,
  );
}

describe("ノートの右下の道具のまとまり", () => {
  it("畳んだ姿は丸 1 つだけ", () => {
    const { container } = view({});
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector('[data-test="noteToolsToggle"]')).not.toBeNull();
  });

  it("開くと道具が並び、押した道具が伝わる", () => {
    const onPick = vi.fn();
    const { container } = view({ open: true, onPick });
    expect(container.querySelectorAll("button")).toHaveLength(3);
    fireEvent.click(container.querySelector('[data-test="noteTool-ink"]')!);
    expect(onPick).toHaveBeenCalledWith(tools[0]);
  });

  it("キーボードが出ている間は、畳んでいても道具を並べ、開閉のボタンは出さない", () => {
    const { container } = view({ keyboardUp: true });
    expect(container.querySelectorAll("button")).toHaveLength(2);
    expect(container.querySelector('[data-test="noteToolsToggle"]')).toBeNull();
  });

  it("道具を押しても、エディタの選択を動かさない（mousedown の既定の動作を止める）", () => {
    const { container } = view({ open: true });
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    container.querySelector('[data-test="noteTool-ink"]')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("置き場所", () => {
  it("見える高さが 150px より大きく縮んだら、キーボードが出たとみなす", () => {
    expect(isKeyboardUp(1024, 1024)).toBe(false);
    expect(isKeyboardUp(1024, 900)).toBe(false);
    expect(isKeyboardUp(1024, 600)).toBe(true);
  });

  it("見えている範囲の右下。画面ごと上へずれたぶん（offsetTop）を足す", () => {
    // iPad のアプリ: キーボードで画面が 498px 上へずれ、見える高さが 526px になった
    expect(dockCorner({ offsetLeft: 0, offsetTop: 498, width: 1024, height: 526 })).toEqual({ left: 1012, top: 1012 });
    expect(dockCorner({ offsetLeft: 0, offsetTop: 0, width: 800, height: 400 }, 16)).toEqual({ left: 784, top: 384 });
  });
});
