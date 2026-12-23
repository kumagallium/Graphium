// ノートに貼った素材（画像・動画・PDF）のブロックが古いバージョンを指しているとき、
// 絵の左上の内側に「新しいバージョン」の印を重ねる層。押すと小窓が開き、そこから差し替えられる。
// 勝手には差し替えない（元に戻すのはエディタの取り消し）。
//
// 作り方は MemoBlockLayer と同じ「層」方式: エディタの外枠（wrapperEl）の中へポータルで描き、
// ブロックの DOM は読むだけで触らない。メモの印は右上なので、こちらは左上に置く。
// 出すのはメインのノート編集だけ（呼び出し側が置かないことで保つ）。

import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { History } from "lucide-react";
import { t, useLocaleSubscription } from "../../i18n";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { formatShelfDate } from "../custom-blocks/shelf";
import { collectMaterialBlocks, MEMO_ANCHOR_BLOCK_TYPES } from "./block-material";
import { swapBlockToVersion, swapTargetFor } from "./block-version-swap";
import { findMemoAnchorEl } from "./MemoBlockLayer";
import { buildVersionGroups } from "./material-versions";
import {
  getLatestMediaIndex,
  MEDIA_INDEX_CHANGED_EVENT,
  type MediaIndex,
  type MediaIndexEntry,
} from "./media-index";

/** 絵の矩形の左上から内側へ寄せる距離 */
export const VERSION_CHIP_INSET = 8;

export const VERSION_POPOVER_WIDTH = 280;

/** 印の置き場所（外枠のローカル座標。スクロール量込み） */
export function versionChipPosition(
  anchor: { top: number; left: number },
  root: { top: number; left: number },
  scroll: { top: number; left: number },
): { top: number; left: number } {
  return {
    top: anchor.top - root.top + scroll.top + VERSION_CHIP_INSET,
    left: anchor.left - root.left + scroll.left + VERSION_CHIP_INSET,
  };
}

/** 印（「新しいバージョン」のピル）。見た目は MemoChip に合わせる */
export function VersionChip({
  chipId,
  onClick,
  style,
}: {
  chipId: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  style?: CSSProperties;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      // 本文のエディタから選択やフォーカスを奪わない
      onMouseDown={(e) => e.preventDefault()}
      data-version-chip={chipId}
      data-testid="version-notice-chip"
      data-tooltip={t("asset.versions.newerTip")}
      aria-label={t("asset.versions.newerTip")}
      className={
        "inline-flex items-center justify-center gap-1 rounded-full border border-border " +
        "bg-background/90 text-muted-foreground shadow-sm text-xs leading-none whitespace-nowrap " +
        "hover:text-foreground hover:bg-background transition-colors"
      }
      style={{ height: 22, padding: "0 8px", cursor: "pointer", ...style }}
    >
      <History size={13} aria-hidden />
      <span>{t("asset.versions.newer")}</span>
    </button>
  );
}

/** 小窓の中身: 見出し・新しい版の日付と名前・差し替えのボタン（読むだけなら理由の 1 行） */
export function VersionPopoverContent({
  newest,
  editable,
  failed = false,
  onSwap,
}: {
  newest: Pick<MediaIndexEntry, "name" | "uploadedAt">;
  editable: boolean;
  failed?: boolean;
  onSwap: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5 text-xs">
      <div className="font-medium text-foreground">{t("asset.versions.newerTitle")}</div>
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className="shrink-0 tabular-nums">{formatShelfDate(newest.uploadedAt)}</span>
        <span className="min-w-0 flex-1 truncate text-foreground" title={newest.name}>
          {newest.name}
        </span>
      </div>
      {editable ? (
        <button
          type="button"
          data-testid="version-swap"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSwap}
          className="self-end rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:opacity-90"
          style={{ cursor: "pointer" }}
        >
          {t("asset.versions.swap")}
        </button>
      ) : (
        <div className="text-muted-foreground">{t("asset.versions.swapReadOnly")}</div>
      )}
      {failed && (
        <div role="alert" className="text-destructive">
          {t("asset.versions.swapFailed")}
        </div>
      )}
    </div>
  );
}

type Placement = {
  blockId: string;
  newest: MediaIndexEntry;
  top: number;
  left: number;
};

function samePlacements(a: Placement[], b: Placement[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (p, i) =>
      p.blockId === b[i].blockId &&
      p.newest === b[i].newest &&
      Math.abs(p.top - b[i].top) < 0.5 &&
      Math.abs(p.left - b[i].left) < 0.5,
  );
}

const CONTENT_SELECTOR = [...MEMO_ANCHOR_BLOCK_TYPES]
  .map((type) => `.bn-block-content[data-content-type="${type}"]`)
  .join(", ");

export type VersionNoticeLayerProps = {
  /** ブロックを引くエディタ（まだ無い間は null） */
  editor: any | null;
  /** エディタの外枠（印のポータル先）。null の間は何も描かない */
  wrapperEl: HTMLElement | null | undefined;
  /** 索引の変化で測り直すための参照（判定そのものは getLatestMediaIndex の最新を使う） */
  mediaIndex?: MediaIndex | null;
  /** false なら差し替えのボタンを出さない（アーカイブ・ゴミ箱のノートなど） */
  editable: boolean;
  /** モバイルで全画面オーバーレイが開いている間は描かない */
  hidden?: boolean;
};

export function VersionNoticeLayer({
  editor,
  wrapperEl,
  mediaIndex,
  editable,
  hidden = false,
}: VersionNoticeLayerProps) {
  useLocaleSubscription();
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [open, setOpen] = useState<{ blockId: string; anchor: HTMLElement; failed: boolean } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const compute = useCallback(() => {
    const index = getLatestMediaIndex() ?? mediaIndex ?? null;
    // 古い版の素材が 1 つも無ければ、本文は走査しない
    if (!wrapperEl || !editor || !index || buildVersionGroups(index.media).olderIds.size === 0) {
      setPlacements((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const rootRect = wrapperEl.getBoundingClientRect();
    const materialBlocks = collectMaterialBlocks(editor);
    const next: Placement[] = [];
    wrapperEl.querySelectorAll<HTMLElement>(CONTENT_SELECTOR).forEach((content) => {
      const outer = content.closest<HTMLElement>('[data-node-type="blockOuter"]');
      const blockId = outer?.getAttribute("data-id");
      if (!blockId) return;
      const block = materialBlocks?.get(blockId) ?? editor.getBlock?.(blockId);
      const target = swapTargetFor(block, index);
      if (!target) return;
      const anchorEl = findMemoAnchorEl(content);
      if (!anchorEl) return;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const pos = versionChipPosition(rect, rootRect, { top: wrapperEl.scrollTop, left: wrapperEl.scrollLeft });
      next.push({ blockId, newest: target.newest, ...pos });
    });
    setPlacements((prev) => (samePlacements(prev, next) ? prev : next));
  }, [wrapperEl, editor, mediaIndex]);

  // 位置の測り直し: 本文の変化・リサイズ・画像の読み込み・素材の索引の変化。1 フレームにまとめる
  useEffect(() => {
    if (!wrapperEl) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        compute();
      });
    };
    schedule();
    const isChipNode = (n: Node) => n instanceof Element && n.hasAttribute("data-version-chip");
    const observer = new MutationObserver((records) => {
      // 自分の印の出し入れ・中身の変化では測り直さない
      const mine = records.every((r) => {
        if (r.target instanceof Element && r.target.closest("[data-version-chip]")) return true;
        if (r.type !== "childList") return false;
        const touched = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
        return touched.length > 0 && touched.every(isChipNode);
      });
      if (!mine) schedule();
    });
    observer.observe(wrapperEl, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["style", "src", "width", "height", "data-content-type"],
    });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      resizeObserver.observe(wrapperEl);
    }
    window.addEventListener("resize", schedule);
    // load は bubble しない。画像・動画の読み込みで高さが変わるので捕まえる
    wrapperEl.addEventListener("load", schedule, true);
    window.addEventListener(MEDIA_INDEX_CHANGED_EVENT, schedule);
    // url の書き換え（差し替え・取り消し）が DOM の属性に出ないブロックもあるので、本文の更新でも測る
    const tiptap = editor?._tiptapEditor;
    tiptap?.on?.("update", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", schedule);
      wrapperEl.removeEventListener("load", schedule, true);
      window.removeEventListener(MEDIA_INDEX_CHANGED_EVENT, schedule);
      tiptap?.off?.("update", schedule);
    };
  }, [wrapperEl, editor, compute]);

  // ブロックが消えた・最新になったら小窓も閉じる
  const openPlacement = open ? placements.find((p) => p.blockId === open.blockId) : undefined;
  useEffect(() => {
    if (open && !openPlacement) setOpen(null);
  }, [open, openPlacement]);

  // 小窓は Escape と外側のクリックで閉じる（印を押したときは印の onClick が開閉を決める）
  const anchor = open?.anchor;
  useEffect(() => {
    if (!anchor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      setOpen(null);
    };
    const onPointerDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node | null;
      if (!target || boxRef.current?.contains(target) || anchor.contains(target)) return;
      setOpen(null);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [anchor]);

  if (!wrapperEl || hidden) return null;

  const swap = () => {
    if (!openPlacement) return;
    if (!swapBlockToVersion(editor, openPlacement.blockId, openPlacement.newest)) {
      setOpen((prev) => (prev ? { ...prev, failed: true } : prev));
      return;
    }
    setOpen(null);
    // 印が消えてフォーカスが body に落ちると ⌘Z が本文に届かないので、本文へ戻す
    try {
      editor.focus?.();
    } catch {
      // フォーカスは補助。失敗しても差し替えは済んでいる
    }
  };

  return (
    <>
      {createPortal(
        placements.map((p) => (
          <VersionChip
            key={p.blockId}
            chipId={p.blockId}
            onClick={(e) => {
              const el = e.currentTarget;
              setOpen((prev) => (prev?.blockId === p.blockId ? null : { blockId: p.blockId, anchor: el, failed: false }));
            }}
            style={{ position: "absolute", top: p.top, left: p.left, zIndex: 6 }}
          />
        )),
        wrapperEl,
      )}
      {open && openPlacement && (
        <AnchoredPortal
          anchor={open.anchor}
          placement="bottom-start"
          containerRef={boxRef}
          role="dialog"
          aria-label={t("asset.versions.newerTitle")}
          data-testid="version-notice-popover"
          className="rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
          style={{ width: VERSION_POPOVER_WIDTH }}
          deps={[open.failed, editable]}
        >
          <VersionPopoverContent newest={openPlacement.newest} editable={editable} failed={open.failed} onSwap={swap} />
        </AnchoredPortal>
      )}
    </>
  );
}
