// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { NoteToolsDockView, dockCorner, isCompactWidth, isKeyboardUp, liftOverBar, menuSpot, openMenuNearDock, type NoteTool } from "./NoteToolsDock";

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

  it("狭い幅では、キーボードが出ていても畳んだ丸で始め、押すと道具が並ぶ", () => {
    const folded = view({ keyboardUp: true, compact: true });
    expect(folded.container.querySelectorAll("button")).toHaveLength(1);
    expect(folded.container.querySelector('[data-test="noteToolsToggle"]')).not.toBeNull();
    folded.unmount();
    const opened = view({ keyboardUp: true, compact: true, open: true });
    expect(opened.container.querySelectorAll("button")).toHaveLength(3);
    expect(isCompactWidth(393)).toBe(true);
    expect(isCompactWidth(768)).toBe(false);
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

describe("キーボードの上の書式バーとの重なり", () => {
  it("横に離れていれば上げない。右下まで届く幅なら、バーの上端からすき間を空けて上げる", () => {
    const dock = { left: 1130, bottom: 490 };
    expect(liftOverBar(null, dock)).toBe(0);
    expect(liftOverBar({ right: 980, top: 440, height: 44 }, dock)).toBe(0);
    // 縦向き・小さい iPad
    expect(liftOverBar({ right: 780, top: 440, height: 44 }, { left: 632, bottom: 490 })).toBe(58);
  });

  // 帯は画面の幅いっぱいにあり、見えないまま道具のタップを横取りしていた（実機の報告）
  it("書式バーの透明な帯はタップを受けず、中のバーだけが受ける", () => {
    const css = readFileSync("src/app.css", "utf8");
    expect(css).toMatch(/\.bn-mobile-formatting-toolbar \{\s*pointer-events: none;/);
    expect(css).toMatch(/\.bn-mobile-formatting-toolbar > \* \{\s*pointer-events: auto;/);
  });

  it("書式バーの続きは、送りの線ではなく端の薄れで伝える（使えないブラウザでは線のまま）", () => {
    const css = readFileSync("src/app.css", "utf8");
    const block = css.match(/@supports \(animation-timeline: scroll\(\)\) \{[\s\S]*?\n\}\n/)?.[0] ?? "";
    expect(block).toMatch(/\.bn-mobile-formatting-toolbar \.bn-toolbar \{\s*scrollbar-width: none;/);
    expect(block).toContain("mask-image: linear-gradient(");
    expect(block).toContain("animation-timeline: scroll(self inline), scroll(self inline);");
    // 線を消すのは、端の薄れが使えるときだけ
    expect(css.replace(block, "")).not.toMatch(/\.bn-mobile-formatting-toolbar[^{]*\{[^}]*scrollbar-width/);
  });
});

describe("道具のすぐ上に出す一覧", () => {
  it("置き場は道具の上。キーボードで画面がずれていても、見えている範囲に収まる高さにする", () => {
    // 見えている範囲は 498〜1024。道具の角は 1012、一覧の角はその 62 上
    expect(menuSpot({ offsetLeft: 0, offsetTop: 498, width: 1024, height: 526 })).toEqual({
      left: 1012,
      top: 950,
      maxHeight: 440,
    });
  });

  it("開いている間だけ body に印を付け、閉じたら外す", () => {
    vi.useFakeTimers();
    let shown = true;
    const open = vi.fn();
    openMenuNearDock(open, () => shown);
    expect(open).toHaveBeenCalledTimes(1);
    expect(document.body.dataset.noteToolsMenu).toBe("1");
    vi.advanceTimersByTime(1000);
    expect(document.body.dataset.noteToolsMenu).toBe("1");
    shown = false;
    vi.advanceTimersByTime(400);
    expect(document.body.dataset.noteToolsMenu).toBeUndefined();
    vi.useRealTimers();
  });
});

