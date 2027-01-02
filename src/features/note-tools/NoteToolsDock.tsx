// 右下に置く道具のまとまり
//
// 2 つの出し方がある（scope）。
// - "note": ノートを開いているときの、書くための道具（PC でも出す。note-app が force で出す）
// - "app": ノートを開いていない画面から、メモ・素材に入れる入口（PC でも出す。CaptureDock が使う）
//   ノートの道具が出ている間は、同じ場所を譲って出さない
//
// iPad は行を選ぶとキーボードが出て画面ごと上へずれ、ノートの上のボタンが見えなくなる。
// 書くための道具（手書き・紙の写真・声で書く・「/」の一覧）を、いつも同じ右下に置く。
// PC も同じ場所にそろえる（上のバーには同じボタンを置かない）。
// - ふだんは丸 1 つ（本文に重なる面積を最小にする）。押すと道具が並ぶ
// - キーボードが出ている間は、キーボードの上の書式バーと同じ段に丸 1 つで並ぶ（中心の高さをそろえる）。
//   以前は広い幅で道具を並べたまま出していたが、書式バーと横に並び切らず 2 段になり、
//   ただでさえ狭い本文の上にかぶさっていた。押すと、その場で左へ開く
// - 外付けのキーボードのとき iPadOS が画面の下に出す帯（かな・B I U・マイク）とは並べず、そのすぐ上に置く。
//   帯は見えている部分の右側も画面の端までタップを受けるので、横に並べると丸が押せない（iPadOS 27 で実測）

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Toolbox, X } from "lucide-react";
import { useT } from "../../i18n";
import { avoidToLeft } from "./avoid-geometry";
import { isTouchDevice } from "../../lib/touch-device";

export type NoteTool = {
  id: string;
  icon: ReactNode;
  /** 読み上げ・長押し用の名前 */
  label: string;
  /** 絵の下に文字で添える短い名前（無ければ絵だけ） */
  shortLabel?: string;
  onClick: () => void;
  /** この道具のあとに区切りを入れる（行き先の違う道具を分ける） */
  dividerAfter?: boolean;
};

// ── ノートの道具が出ているか（"app" のまとまりが場所を譲るために見る） ──
let noteDockCount = 0;
const noteDockListeners = new Set<() => void>();
function changeNoteDockCount(delta: number): void {
  noteDockCount += delta;
  for (const listener of noteDockListeners) listener();
}
function subscribeNoteDock(listener: () => void): () => void {
  noteDockListeners.add(listener);
  return () => noteDockListeners.delete(listener);
}
// まとまりが 1 つでも出ている間、body に印を付ける。"app" と "note" が入れ替わるとき、
// 先に消える側が印を外してしまわないよう、数で持つ
let dockShownCount = 0;
function markDockShown(delta: number): void {
  dockShownCount = Math.max(0, dockShownCount + delta);
  if (dockShownCount > 0) document.body.setAttribute("data-note-tools-dock", "");
  else document.body.removeAttribute("data-note-tools-dock");
}

/** ノートの道具（scope "note"）が画面に出ているか */
export function useNoteDockShown(): boolean {
  return useSyncExternalStore(subscribeNoteDock, () => noteDockCount > 0, () => false);
}

// ── 右下にある既存の部品（チャットの入力欄・送信ボタン）をよける ──
// よけてほしい部品が useDockAvoid の ref を付けると、重なる間だけ、まとまりがその左か上へ動く（avoid-geometry.ts）
const avoidElements = new Set<HTMLElement>();
const avoidListeners = new Set<() => void>();
function notifyAvoid(): void {
  for (const listener of avoidListeners) listener();
}
/** 右下の道具に重ねたくない部品に付ける ref（例: チャットの入力欄の行） */
export function useDockAvoid(): (element: HTMLElement | null) => void {
  const current = useRef<HTMLElement | null>(null);
  return useCallback((element: HTMLElement | null) => {
    if (current.current) avoidElements.delete(current.current);
    current.current = element;
    if (element) avoidElements.add(element);
    notifyAvoid();
  }, []);
}

/** よける部品の今の一覧（右下のトーストも同じ部品をよける。toast-avoid.ts） */
export function getAvoidedElements(): HTMLElement[] {
  return [...avoidElements];
}
/** よける部品が増えた・減ったときに呼ぶ関数を登録する。戻り値で外す */
export function subscribeAvoided(listener: () => void): () => void {
  avoidListeners.add(listener);
  return () => avoidListeners.delete(listener);
}

type Box = { left: number; top: number; right: number; bottom: number };
/**
 * 右下の角（corner）に置いた丸が、よける部品に重なるなら、よけた角を返す。
 * 右に寄せたパネルの入力欄なら、パネルの左（本文側の右下）へ。それ以外は部品の上へ（avoid-geometry.ts）。
 * 上へ上げると、チャットのいちばん新しい返答の上に丸が乗るので、横へよけられるときは横を選ぶ。
 * 見るのは丸 1 つぶんの範囲（開いた姿は左へ伸びるが、押す相手は右端の送信ボタンなので足りる）
 */
export function avoidCorner(
  corner: { left: number; top: number },
  boxes: Box[],
  viewportWidth: number,
  margin = MARGIN,
): { left: number; top: number } {
  let left = corner.left;
  let top = corner.top;
  for (const box of boxes) {
    if (box.right <= box.left || box.bottom <= box.top) continue;
    const overlapsX = box.left < left && box.right > left - DOCK_HEIGHT;
    const overlapsY = box.top < top && box.bottom > top - DOCK_HEIGHT;
    if (!overlapsX || !overlapsY) continue;
    if (avoidToLeft(box, viewportWidth)) left = Math.round(box.left - margin);
    else top = Math.round(box.top - margin);
  }
  return { left, top };
}

/** これより縮んだらキーボードが出たとみなす（px。base/touch-viewport-follow と同じ） */
export const KEYBOARD_MIN_HEIGHT = 150;
const BUTTON = 44;
const MARGIN = 12;
/** まとまりの高さ（ボタン 44 + 内側の余白 4×2 + 枠）。その上に出す一覧までのすき間は MENU_GAP */
const DOCK_HEIGHT = 54;

/** これより狭い画面では、キーボード中もまとまりを畳んで始める（useIsDesktop の境と同じ） */
export const COMPACT_MAX_WIDTH = 768;
export function isCompactWidth(width: number): boolean {
  return width < COMPACT_MAX_WIDTH;
}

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
 * 隣に並ぶバーと中心の高さをそろえるために、まとまりを何 px 上げるか（下げるときは負）。
 * バーが無ければ 0。dockBottom は、そろえる前の下端
 */
export function alignToBar(bar: { top: number; height: number } | null, dockBottom: number): number {
  if (!bar || bar.height <= 0) return 0;
  return Math.round(dockBottom - DOCK_HEIGHT / 2 - (bar.top + bar.height / 2));
}

/** 見える高さがこれより縮んでいたら、外付けのキーボードの帯が出ているとみなす（px） */
const STRIP_MIN_SHRINK = 24;
/**
 * 帯が出ている間の、画面の下端からまとまりの下端までの高さ（px）。帯の上端（68）＋すき間。
 * 見える高さ（visualViewport.height）は帯よりずっと多く縮むことがあり、そこから置くと丸が浮くので、
 * 帯の実測（iPad Pro 11・iPadOS 27。縦も横も同じ）を使う
 */
export const STRIP_CLEARANCE = 76;

/**
 * キーボードが出ているとき、「/」の一覧を道具の上に広げて出すか。
 * 横向きの iPad はキーボードと書式バーで残りが 350px ほどになり、カーソルの行の下に出すと 2〜3 件しか見えない。
 * 縦向きは残りが十分あり、狭い幅では一覧がカーソルの行を隠すので、どちらもカーソルの行に出す
 */
export function needsRaisedMenu(viewport: { width: number; height: number }): boolean {
  return !isCompactWidth(viewport.width) && viewport.height < 500;
}

/**
 * 画面の下端で OS が使う高さ（ホームバーのある iPhone・iPad で 20〜34px。無い端末・ブラウザでは 0）。
 * CSS の env() は JS から直接読めないので、見えない部品の余白に当てて読む
 */
let safeAreaProbe: HTMLElement | null = null;
export function safeAreaBottom(): number {
  if (typeof document === "undefined") return 0;
  if (!safeAreaProbe || !safeAreaProbe.isConnected) {
    safeAreaProbe = document.createElement("div");
    safeAreaProbe.style.cssText =
      "position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom,0px)";
    document.body.appendChild(safeAreaProbe);
  }
  const inset = Number.parseFloat(getComputedStyle(safeAreaProbe).paddingBottom);
  return Number.isFinite(inset) && inset > 0 ? inset : 0;
}

/** 書式バーの見えている部分（帯ではなく中のバー） */
const BAR_SELECTOR = ".bn-mobile-formatting-toolbar > *";
/** 書式バーの出入り・幅の変化（選択で道具が増える）を見に行く間隔（ms） */
const BAR_CHECK_MS = 200;

const MENU_GAP = 8;
const AVOID_RECHECK_MS = 400;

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
const KEYBOARD_FLAG = "touchKeyboard";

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

type ViewProps = {
  tools: NoteTool[];
  open: boolean;
  onToggle: () => void;
  onPick: (tool: NoteTool) => void;
  /** 丸の読み上げ（既定は「道具を開く／閉じる」） */
  openLabel?: string;
  closeLabel?: string;
};

/** 見た目だけ（置き場所は外で決める）。Storybook とテストはこれを使う */
export function NoteToolsDockView({ tools, open, onToggle, onPick, openLabel, closeLabel }: ViewProps) {
  const t = useT();
  const round = "flex shrink-0 items-center justify-center rounded-full";
  return (
    <div
      // 道具が画面の幅に入りきらないとき（iPhone）は、はみ出さずに上の段へ折り返す。丸はいつも右下。
      // 幅を max-content にするのは、右端から置く都合で、指定しないと 1 列に縮むため
      className="flex w-max max-w-[calc(100vw-24px)] flex-wrap items-center justify-end gap-1 rounded-[27px] border border-border bg-background p-1 shadow-md"
      data-test="noteToolsDock"
      // 開いている間の Esc は、まずここを畳む（後ろの横パネルは閉じない: hooks/use-escape-close）
      data-esc-layer={open ? "" : undefined}
      data-open={open ? "true" : "false"}
    >
      {open &&
        tools.map((tool) => (
          <Fragment key={tool.id}>
          <button
            type="button"
            aria-label={tool.label}
            title={tool.label}
            // 押してもエディタの選択を動かさない（カーソルの行に入れるため）
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(tool)}
            className={`${round} text-foreground hover:bg-muted${tool.shortLabel ? " flex-col px-1" : ""}`}
            // 短い名前を添えるボタンは、名前に合わせて横にだけ広がる（高さは変えない）
            style={tool.shortLabel ? { minWidth: BUTTON, height: BUTTON } : { width: BUTTON, height: BUTTON }}
            data-test={`noteTool-${tool.id}`}
          >
            {tool.icon}
            {tool.shortLabel && <span className="whitespace-nowrap text-[10px] leading-3">{tool.shortLabel}</span>}
          </button>
          {tool.dividerAfter && <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />}
          </Fragment>
        ))}
      <button
        type="button"
        aria-label={open ? (closeLabel ?? t("noteTools.close")) : (openLabel ?? t("noteTools.open"))}
        title={open ? (closeLabel ?? t("noteTools.close")) : (openLabel ?? t("noteTools.open"))}
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        className={`${round} bg-primary text-primary-foreground`}
        style={{ width: BUTTON, height: BUTTON }}
        data-test="noteToolsToggle"
      >
        {/* + は左上の「+ ノート」と同じ絵になり、新規作成に見える */}
        {open ? <X size={20} /> : <Toolbox size={22} />}
      </button>
    </div>
  );
}

type DockProps = {
  tools: NoteTool[];
  /** 触る端末でなくても出す（"app" の入口・Storybook・確認用） */
  force?: boolean;
  /** "note"＝ノートの書く道具（既定）／"app"＝どの画面からでも入れる入口 */
  scope?: "note" | "app";
  openLabel?: string;
  closeLabel?: string;
  /** まとまりのすぐ上に出しておくもの（声で書いている間の案内など）。まとまりの大きさには数えない */
  status?: ReactNode;
};

export function NoteToolsDock({ tools, force = false, scope = "note", openLabel, closeLabel, status }: DockProps) {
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

  // 右下に出るトーストを、このまとまりの上へずらす印（app.css が読む）
  // 入れる入口は、キーボードが出ている間は出さないので、その間は印も外す
  const shown = enabled && !(scope === "app" && keyboardUp);
  useEffect(() => {
    if (!shown) return;
    markDockShown(1);
    return () => markDockShown(-1);
  }, [shown]);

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
    let fullWidth = document.documentElement.clientWidth;
    // 画面のキーボードがあるのは触る端末だけ。PC はウィンドウを縮めても高さが減るので、
    // 高さの差でキーボードと決めない（決めると、縮めたとたんに入口が消える）
    const hasScreenKeyboard = isTouchDevice();
    const update = () => {
      // 回転・画面の分割で幅が変わったら、高さの基準を取り直す
      const width = document.documentElement.clientWidth;
      if (width !== fullWidth) {
        fullWidth = width;
        full = 0;
      }
      full = Math.max(full, viewport.height);
      const keyboard = hasScreenKeyboard && isKeyboardUp(full, viewport.height);
      setKeyboardUp(keyboard);
      const layoutHeight = document.documentElement.clientHeight;
      const shrink = layoutHeight - viewport.height;
      const strip = hasScreenKeyboard && !keyboard && viewport.scale === 1 && shrink > STRIP_MIN_SHRINK;
      const area = strip
        ? { offsetLeft: viewport.offsetLeft, offsetTop: 0, width: viewport.width, height: layoutHeight - STRIP_CLEARANCE + MARGIN }
        : viewport;
      const base = dockCorner(area);
      // ホームバーのある端末では、そのぶん上に置く。キーボードや帯が出ている間は、その上が下端なので足さない
      const inset = keyboard || strip ? 0 : safeAreaBottom();
      // 「/」の一覧を、残りの高さに合わせて詰めて出す印（app.css が読む）
      if (keyboard) document.body.dataset[KEYBOARD_FLAG] = needsRaisedMenu(viewport) ? "raised" : "1";
      else delete document.body.dataset[KEYBOARD_FLAG];
      // チャットの入力欄など、よける部品に重なるなら、パネルの左か部品の上へよける
      const lifted = avoidCorner(
        { left: base.left, top: Math.round(base.top - inset) },
        [...avoidElements].map((element) => element.getBoundingClientRect()),
        window.innerWidth,
      );
      setCorner((prev) => (prev && prev.left === lifted.left && prev.top === lifted.top ? prev : lifted));
      // まとまりのすぐ上に出す一覧の置き場（app.css が読む）
      // まとまりがよけているときは、一覧も同じだけ動かす
      const spot = menuSpot(area);
      const rise = base.top - lifted.top;
      const slide = base.left - lifted.left;
      const style = document.body.style;
      style.setProperty("--note-tools-menu-left", `${spot.left - slide}px`);
      style.setProperty("--note-tools-menu-top", `${spot.top - rise}px`);
      style.setProperty("--note-tools-menu-max-height", `${Math.max(120, spot.maxHeight - rise)}px`);
    };
    update();
    // よける部品が現れた・消えた・大きさが変わったら置き直す
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    // よける部品は、大きさが変わらずに場所だけ動くことがある（右のパネルが滑り込む・幅を引っ張る）。
    // 部品がある間だけ、ゆっくり確かめ直す（部品が無い画面では何もしない）
    let recheck: ReturnType<typeof setInterval> | null = null;
    const watchAvoided = () => {
      resizeObserver?.disconnect();
      for (const element of avoidElements) resizeObserver?.observe(element);
      if (avoidElements.size > 0 && !recheck) recheck = setInterval(update, AVOID_RECHECK_MS);
      if (avoidElements.size === 0 && recheck) {
        clearInterval(recheck);
        recheck = null;
      }
      update();
    };
    avoidListeners.add(watchAvoided);
    watchAvoided();
    window.addEventListener("resize", update);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("orientationchange", update);
    return () => {
      delete document.body.dataset[KEYBOARD_FLAG];
      avoidListeners.delete(watchAvoided);
      if (recheck) clearInterval(recheck);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", update);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [enabled]);

  // ノートの道具が出ている間は、"app" の入口は同じ場所を譲る
  useEffect(() => {
    if (!enabled || scope !== "note") return;
    changeNoteDockCount(1);
    return () => changeNoteDockCount(-1);
  }, [enabled, scope]);

  // 開いている間、外を押す・Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // キーボードが出ている間は、書式バーと中心の高さをそろえる（app.css がバーの右に丸の場所を空ける）
  useEffect(() => {
    if (!enabled || !keyboardUp) {
      setLift(0);
      return;
    }
    const check = () => {
      const box = boxRef.current?.getBoundingClientRect();
      if (!box) return;
      const bar = document.querySelector(BAR_SELECTOR)?.getBoundingClientRect() ?? null;
      setLift(alignToBar(bar, box.bottom + liftRef.current));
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
  // "app" の入口は、キーボードが出ている間は出さない（検索やチャットの入力欄・送信ボタンに重ねない）
  if (scope === "app" && keyboardUp) return null;
  return createPortal(
    // 右下の角を合わせ、左上へ伸ばす。ダイアログ（z-50）より下に置く
    <div
      ref={boxRef}
      className="fixed z-40"
      // キーボード中に開いた道具は、書式バーの右側に重ねて出す（閉じればバーに戻る）。バーは z-index 140
      style={{ left: corner.left, top: corner.top - lift, transform: "translate(-100%, -100%)", zIndex: open && keyboardUp ? 150 : undefined }}
      data-dock-scope={scope}
    >
      {status && <div className="absolute bottom-full right-0 mb-2">{status}</div>}
      <NoteToolsDockView
        openLabel={openLabel}
        closeLabel={closeLabel}
        tools={tools}
        open={open}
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
