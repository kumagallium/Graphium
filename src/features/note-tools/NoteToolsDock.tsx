// ノートの右下に置く道具のまとまり（触る端末だけ）
//
// iPad は行を選ぶとキーボードが出て画面ごと上へずれ、ノートの上のボタンが見えなくなる。
// 書くための道具（手書き・紙の写真・声で書く・「/」の一覧）を、いつも同じ右下に置く。
// - ふだんは丸 1 つ（本文に重なる面積を最小にする）。押すと道具が並ぶ
// - キーボードが出ている間は、キーボードのすぐ上へ動き、道具を並べた姿で出す
//   （「入れたい行を選ぶ → 道具を押す」を続けられるように）

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";
import { useT } from "../../i18n";

export type NoteTool = {
  id: string;
  icon: ReactNode;
  /** 読み上げ・長押し用の名前 */
  label: string;
  onClick: () => void;
};

/** これより縮んだらキーボードが出たとみなす（px。base/touch-viewport-follow と同じ） */
export const KEYBOARD_MIN_HEIGHT = 150;
const BUTTON = 44;
const MARGIN = 12;

/** いちばん大きかった見える高さから、どれだけ縮んだかでキーボードが出ているかを決める */
export function isKeyboardUp(fullHeight: number, visibleHeight: number): boolean {
  return fullHeight - visibleHeight > KEYBOARD_MIN_HEIGHT;
}

/**
 * まとまりの右下の角を置く位置（position: fixed の座標）。見えている範囲の右下から余白ぶん内側。
 * iPad のアプリはキーボードで画面ごと上へずれる（offsetTop が付く）ので、そのぶんを足す
 */
export function dockCorner(
  viewport: { offsetLeft: number; offsetTop: number; width: number; height: number },
  margin = MARGIN,
): { left: number; top: number } {
  return {
    left: Math.round(viewport.offsetLeft + viewport.width - margin),
    top: Math.round(viewport.offsetTop + viewport.height - margin),
  };
}

/**
 * キーボードの上の書式バーと横に重なるとき、まとまりを何 px 上げるか（重ならなければ 0）。
 * 縦向き・小さい iPad では書式バーが右下まで届き、道具の上に重なって押せなくなる
 */
export function liftOverBar(
  bar: { right: number; top: number; height: number } | null,
  /** bottom は、上げる前の下端 */
  dock: { left: number; bottom: number },
): number {
  if (!bar || bar.height <= 0) return 0;
  if (bar.right <= dock.left - MENU_GAP) return 0;
  return Math.max(0, Math.round(dock.bottom - bar.top + MENU_GAP));
}

/** 書式バーの見えている部分（帯ではなく中のバー） */
const BAR_SELECTOR = ".bn-mobile-formatting-toolbar > *";
/** 書式バーの出入り・幅の変化（選択で道具が増える）を見に行く間隔（ms） */
const BAR_CHECK_MS = 200;

/** まとまりの高さ（ボタン 44 + 内側の余白 4×2 + 枠）と、その上に出す一覧までのすき間 */
const DOCK_HEIGHT = 54;
const MENU_GAP = 8;

/**
 * まとまりのすぐ上に出す一覧（「/」と同じ一覧）の置き場。右下の角の位置と、使える高さ。
 * 一覧は右下の角を合わせて左上へ伸ばす
 */
export function menuSpot(
  viewport: { offsetLeft: number; offsetTop: number; width: number; height: number },
  margin = MARGIN,
): { left: number; top: number; maxHeight: number } {
  const corner = dockCorner(viewport, margin);
  const top = corner.top - DOCK_HEIGHT - MENU_GAP;
  return { left: corner.left, top, maxHeight: Math.max(120, Math.round(top - viewport.offsetTop - margin)) };
}

const MENU_FLAG = "noteToolsMenu";

/**
 * 「/」と同じ一覧を、まとまりのすぐ上に出す。一覧はふだんカーソルの行に出るが、
 * 右下から開いたときは、押した場所の近くに出す（app.css が、この印が付いている間だけ置き場を変える）。
 * 一覧が閉じたら印を外す
 */
export function openMenuNearDock(open: () => void, isShown: () => boolean): void {
  document.body.dataset[MENU_FLAG] = "1";
  open();
  let waited = 0;
  const timer = window.setInterval(() => {
    waited += 200;
    // 開くまでの少しの間は待つ。開かなかった・閉じたら印を外す
    if (waited < 600 || isShown()) return;
    window.clearInterval(timer);
    delete document.body.dataset[MENU_FLAG];
  }, 200);
}

export function isTouchDevice(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 0 &&
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(pointer: coarse)").matches
  );
}

type ViewProps = {
  tools: NoteTool[];
  open: boolean;
  keyboardUp: boolean;
  onToggle: () => void;
  onPick: (tool: NoteTool) => void;
};

/** 見た目だけ（置き場所は外で決める）。Storybook とテストはこれを使う */
export function NoteToolsDockView({ tools, open, keyboardUp, onToggle, onPick }: ViewProps) {
  const t = useT();
  const expanded = open || keyboardUp;
  const round = "flex shrink-0 items-center justify-center rounded-full";
  return (
    <div
      className="flex items-center gap-1 rounded-full border border-border bg-background p-1 shadow-md"
      data-test="noteToolsDock"
      data-open={expanded ? "true" : "false"}
    >
      {expanded &&
        tools.map((tool) => (
          <button
            key={tool.id}
            type="button"
            aria-label={tool.label}
            title={tool.label}
            // 押してもエディタの選択を動かさない（カーソルの行に入れるため）
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(tool)}
            className={`${round} text-foreground hover:bg-muted`}
            style={{ width: BUTTON, height: BUTTON }}
            data-test={`noteTool-${tool.id}`}
          >
            {tool.icon}
          </button>
        ))}
      {/* キーボードが出ている間は開いたままにする（閉じるボタンは出さない） */}
      {!keyboardUp && (
        <button
          type="button"
          aria-label={expanded ? t("noteTools.close") : t("noteTools.open")}
          aria-expanded={expanded}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggle}
          className={`${round} bg-primary text-primary-foreground`}
          style={{ width: BUTTON, height: BUTTON }}
          data-test="noteToolsToggle"
        >
          {expanded ? <X size={20} /> : <Plus size={22} />}
        </button>
      )}
    </div>
  );
}

type DockProps = {
  tools: NoteTool[];
  /** 触る端末でなくても出す（Storybook・確認用） */
  force?: boolean;
};

export function NoteToolsDock({ tools, force = false }: DockProps) {
  const [open, setOpen] = useState(false);
  const [corner, setCorner] = useState<{ left: number; top: number } | null>(null);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const [lift, setLift] = useState(0);
  // いま画面に出ている上げ幅（上げる前の下端を求めるため）
  const liftRef = useRef(0);
  useLayoutEffect(() => {
    liftRef.current = lift;
  }, [lift]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const enabled = tools.length > 0 && (force || isTouchDevice());

  // 見えている範囲の右下に置く（キーボード・画面のずれ・回転に追従する）
  useEffect(() => {
    if (!enabled) return;
    const viewport = window.visualViewport;
    if (!viewport) {
      setCorner({ left: window.innerWidth - MARGIN, top: window.innerHeight - MARGIN });
      return;
    }
    // いちばん大きかった見える高さ（キーボードが無いときの高さ）と比べる
    let full = Math.max(window.innerHeight, viewport.height);
    const update = () => {
      full = Math.max(full, viewport.height);
      setKeyboardUp(isKeyboardUp(full, viewport.height));
      setCorner(dockCorner(viewport));
      // まとまりのすぐ上に出す一覧の置き場（app.css が読む）
      const spot = menuSpot(viewport);
      const style = document.body.style;
      style.setProperty("--note-tools-menu-left", `${spot.left}px`);
      style.setProperty("--note-tools-menu-top", `${spot.top}px`);
      style.setProperty("--note-tools-menu-max-height", `${spot.maxHeight}px`);
    };
    // 回転したら、基準の高さを取り直す
    const onRotate = () => {
      full = viewport.height;
      update();
    };
    update();
    // 右下に出るトーストを、このまとまりの上へずらす印（app.css が読む）
    document.body.setAttribute("data-note-tools-dock", "");
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("orientationchange", onRotate);
    return () => {
      document.body.removeAttribute("data-note-tools-dock");
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("orientationchange", onRotate);
    };
  }, [enabled]);

  // キーボードが出ている間だけ、書式バーと重なっていないかを見る
  useEffect(() => {
    if (!enabled || !keyboardUp) {
      setLift(0);
      return;
    }
    const check = () => {
      const box = boxRef.current?.getBoundingClientRect();
      if (!box) return;
      const bar = document.querySelector(BAR_SELECTOR)?.getBoundingClientRect() ?? null;
      setLift(liftOverBar(bar, { left: box.left, bottom: box.bottom + liftRef.current }));
    };
    check();
    const timer = window.setInterval(check, BAR_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, keyboardUp]);

  // 道具のすぐ上に出す一覧も、同じだけ上げる（app.css が読む）
  useEffect(() => {
    if (!enabled) return;
    document.body.style.setProperty("--note-tools-lift", `${lift}px`);
    return () => {
      document.body.style.removeProperty("--note-tools-lift");
    };
  }, [enabled, lift]);

  if (!enabled || !corner) return null;
  return createPortal(
    // 右下の角を合わせ、左上へ伸ばす。ダイアログ（z-50）より下に置く
    <div ref={boxRef} className="fixed z-40" style={{ left: corner.left, top: corner.top - lift, transform: "translate(-100%, -100%)" }}>
      <NoteToolsDockView
        tools={tools}
        open={open}
        keyboardUp={keyboardUp}
        onToggle={() => setOpen((prev) => !prev)}
        onPick={(tool) => {
          setOpen(false);
          tool.onClick();
        }}
      />
    </div>,
    document.body,
  );
}
