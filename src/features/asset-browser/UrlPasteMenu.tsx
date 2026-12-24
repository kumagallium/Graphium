// URL ペースト時のスタイル選択メニュー
// ペーストされた URL を「リンク（そのまま）」か「ブックマーク」か選択する
// この環境で再生できる YouTube の動画だけ「動画を埋め込む」も出す（既定はリンクのまま）
// URL は中身展開より参照が主目的なのでリンクを既定（先頭・初期選択）にする
// （MediaPickerModal の displayMode 既定と同じ方針）
// 矢印キー + Enter でキーボード操作可能

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, ExternalLink, CirclePlay } from "lucide-react";
import { useT } from "../../i18n";
import { isImeKeyEvent } from "../../lib/ime-enter";
import { placeFloating } from "../../ui/floating-position";
import { canPlayYouTube } from "./youtube-player";

export type UrlPasteMenuProps = {
  url: string;
  /** メニュー表示位置（ペースト時のカーソル位置）。y は下端、top は上へ反転するときの上端 */
  position: { x: number; y: number; top?: number };
  onSelectBookmark: () => void;
  onSelectLink: () => void;
  onSelectVideo: () => void;
  onDismiss: () => void;
};

const ITEMS = [
  { id: "link", Icon: Link, label: "asset.urlStyleLink", sub: "asset.urlStyleLinkSub" },
  { id: "bookmark", Icon: ExternalLink, label: "asset.urlStyleBookmark", sub: "asset.urlStyleBookmarkSub" },
  { id: "video", Icon: CirclePlay, label: "asset.urlStyleVideo", sub: "asset.urlStyleVideoSub" },
] as const;

export function UrlPasteMenu({
  url,
  position,
  onSelectBookmark,
  onSelectLink,
  onSelectVideo,
  onDismiss,
}: UrlPasteMenuProps) {
  const t = useT();
  const items = ITEMS.filter((item) => item.id !== "video" || canPlayYouTube(url));
  const count = items.length;
  const menuRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // メニュー表示中もフォーカスはエディタに残り IME 入力が継続し得るため、
  // document レベルで composition を追跡する（lib/ime-enter.ts 参照）
  const composingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);

  const handleSelect = useCallback((index: number) => {
    // 動画は末尾の項目なので、出していないときに添字がずれることはない
    const id = ITEMS[index]?.id;
    if (id === "link") onSelectLink();
    else if (id === "video") onSelectVideo();
    else onSelectBookmark();
  }, [onSelectBookmark, onSelectLink, onSelectVideo]);

  // キーの登録は開いている間 1 回だけにする。選択が動くたびに登録し直すと、
  // その 50ms の間に押した矢印・Enter がエディタへ抜ける
  const latest = useRef({ activeIndex, count, handleSelect, onDismiss });
  useLayoutEffect(() => {
    latest.current = { activeIndex, count, handleSelect, onDismiss };
  });

  // キーボード操作 + 外側クリック
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        latest.current.onDismiss();
      }
    };
    const handleCompositionStart = () => {
      composingRef.current = true;
    };
    const handleCompositionEnd = () => {
      composingRef.current = false;
      lastCompositionEndAtRef.current = Date.now();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      // IME 変換中・確定直後のキーはメニュー操作として扱わない（矢印は IME の
      // 候補選択、Enter は変換確定）。capture で奪うと WKWebView の確定 Enter
      // （compositionend → keydown(13, isComposing=false)）で「リンク」が誤発火
      // し、エディタに Enter が届かなくなる。
      if (
        isImeKeyEvent({
          composingNow: composingRef.current,
          isComposing: e.isComposing,
          keyCode: e.keyCode,
          msSinceCompositionEnd: Date.now() - lastCompositionEndAtRef.current,
        })
      ) {
        return;
      }
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex((prev) => (prev + 1) % latest.current.count);
          break;
        case "ArrowUp":
          e.preventDefault();
          e.stopPropagation();
          setActiveIndex((prev) => (prev - 1 + latest.current.count) % latest.current.count);
          break;
        case "Enter":
          e.preventDefault();
          e.stopPropagation();
          latest.current.handleSelect(latest.current.activeIndex);
          break;
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          latest.current.onDismiss();
          break;
      }
    };
    // composition はメニュー表示前から進行中の可能性があるため即時登録する
    document.addEventListener("compositionstart", handleCompositionStart, true);
    document.addEventListener("compositionend", handleCompositionEnd, true);
    // 少し遅延して登録（ペーストイベントと競合しないため）
    // capture フェーズで登録し、エディタより先にキーイベントを捕捉する
    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClick);
      document.addEventListener("keydown", handleKeyDown, true);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("compositionstart", handleCompositionStart, true);
      document.removeEventListener("compositionend", handleCompositionEnd, true);
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);

  // 描いたあと実寸を測り、画面に収まる位置へ置く（下に収まらなければキャレットの上へ反転）。
  // ブロックが画面外にスクロールしていた場合など、負の座標が渡ることがあるので押し戻しも効く
  const [placed, setPlaced] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const next = placeFloating({
      anchor: {
        top: position.top ?? position.y,
        bottom: position.y,
        left: position.x,
        right: position.x,
      },
      size: { width: r.width, height: r.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    setPlaced((prev) =>
      prev && prev.top === next.top && prev.left === next.left
        ? prev
        : { top: next.top, left: next.left },
    );
  }, [position.x, position.y, position.top]);
  const style: React.CSSProperties = {
    position: "fixed",
    left: placed?.left ?? position.x,
    top: placed?.top ?? position.y + 4,
    zIndex: 100,
  };

  const itemClass = (index: number) =>
    `w-full flex items-center gap-2.5 px-3 py-2 text-xs text-foreground transition-colors ${
      activeIndex === index ? "bg-muted" : "hover:bg-muted"
    }`;

  return (
    <div ref={menuRef} style={style}>
      <div className="gph-touch-menu bg-popover border border-border rounded-lg shadow-lg py-1 min-w-[200px]">
        <div className="px-3 py-1.5 text-[10px] text-muted-foreground truncate max-w-[200px]">
          {url}
        </div>
        <div className="border-t border-border my-0.5" />
        {items.map(({ id, Icon, label, sub }, index) => (
          <button
            key={id}
            onClick={() => handleSelect(index)}
            onMouseEnter={() => setActiveIndex(index)}
            className={itemClass(index)}
          >
            <Icon size={14} className="text-muted-foreground shrink-0" />
            <div className="text-left">
              <div className="font-medium">{t(label)}</div>
              <div className="text-[10px] text-muted-foreground">{t(sub)}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
