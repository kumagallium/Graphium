// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { NoteToolsDock, STRIP_CLEARANCE, NoteToolsDockView, dockCorner, alignToBar, isCompactWidth, isKeyboardUp, menuSpot, needsRaisedMenu, openMenuNearDock, type NoteTool } from "./NoteToolsDock";

const tools: NoteTool[] = [
  { id: "ink", icon: <span>i</span>, label: "Handwriting", onClick: () => {} },
  { id: "more", icon: <span>m</span>, label: "More", onClick: () => {} },
];

function view(props: Partial<Parameters<typeof NoteToolsDockView>[0]>) {
  return render(
    <LocaleProvider>
      <NoteToolsDockView tools={tools} open={false} onToggle={() => {}} onPick={() => {}} {...props} />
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

describe("隣のバーと高さをそろえる", () => {
  it("書式バーと中心の高さをそろえる。バーが無ければ動かさない", () => {
    expect(alignToBar(null, 490)).toBe(0);
    // 丸の中心 463、バーの中心 462 → 1px 上げる
    expect(alignToBar({ top: 440, height: 44 }, 490)).toBe(1);
    expect(alignToBar({ top: 450, height: 44 }, 490)).toBe(-9);
  });

  it("外付けのキーボードの帯が出ている間は、帯が受け取る高さに丸を入れない", () => {
    // 帯は右側も画面の端までタップを受ける（iPadOS 27）。帯の上端（画面の下端から 68）より下に置くと押せない。
    // 見える高さは帯よりずっと多く縮むので、そこから置くと浮く
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 1210, height: 652, scale: 1 });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
    const height = vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(802);
    try {
      render(
        <LocaleProvider>
          <NoteToolsDock tools={tools} force />
        </LocaleProvider>,
      );
      const box = document.querySelector<HTMLElement>('[data-dock-scope="note"]')!;
      expect(box.style.top).toBe(`${802 - STRIP_CLEARANCE}px`);
      expect(STRIP_CLEARANCE).toBeGreaterThan(68);
    } finally {
      cleanup();
      height.mockRestore();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, "maxTouchPoints");
    }
  });

  it("残りが低い横向きの iPad だけ、一覧を道具の上に広げる", () => {
    expect(needsRaisedMenu({ width: 1210, height: 380 })).toBe(true);
    expect(needsRaisedMenu({ width: 834, height: 760 })).toBe(false);
    expect(needsRaisedMenu({ width: 390, height: 420 })).toBe(false);
    expect(isCompactWidth(768)).toBe(false);
  });

  it("書式バーは、丸のぶんの場所を右に空ける", () => {
    const css = readFileSync("src/app.css", "utf8");
    expect(css).toMatch(/body\[data-note-tools-dock\] \.bn-mobile-formatting-toolbar \{\s*padding-inline: 12px 78px;/);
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

