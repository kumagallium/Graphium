// ノート右上の「共有」アイコン（「リンクをコピー」の隣）。共有の状態を 1 つのアイコンで見せ、
// その状態で次にすることを、押すだけでできるようにする。
//   未共有           → 共有先を確かめて共有する
//   共有済み         → 共有先と、引用リンク・更新
//   共有後に変更あり → 共有コピーを更新する
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Library, Loader2, Quote, RefreshCw, Share2 } from "lucide-react";
import { useFloatingPlacement } from "@/ui/floating-position";
import { Button } from "@/ui/button";

export type ShareButtonState = "private" | "shared" | "changed";

export type ShareButtonProps = {
  state: ShareButtonState;
  /** 共有・更新の処理中 */
  busy?: boolean;
  /** 登録してある共有フォルダ。2 件以上なら、初めて共有するときにここで選ぶ */
  folders: { root: string; name: string }[];
  /** 最初に選んでおく共有フォルダ（既定の共有先。共有済みなら、いまの共有先。まだ分からなければ null） */
  folderRoot: string | null;
  /** 共有するものについての補足（AI チャットと編集来歴を含めるか） */
  hint?: string;
  /** いま共有できない理由。あるときは押せず、ヒントに理由を出す */
  disabledReason?: string;
  onShare: (root: string) => void;
  onUpdate: () => void;
  onCopyCitation: () => void;
  onOpenShared: () => void;
  t: (key: string) => string;
};

export function ShareButton({
  state, busy, folders, folderRoot, hint, disabledReason, onShare, onUpdate, onCopyCitation, onOpenShared, t,
}: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  // 利用者が欄で選んだ共有先。欄を閉じるまで、外の状態が変わっても上書きしない
  const [picked, setRoot] = useState<string | null>(null);
  const root = picked ?? folderRoot;
  const [copied, setCopied] = useState(false);
  // 共有・更新が終わった直後の 1.5 秒だけ、チェックの印を出す（知らせの窓は開かない）
  const [justDone, setJustDone] = useState(false);
  const wasBusy = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const placed = useFloatingPlacement(wrapRef.current, panelEl, open, { placement: "bottom-end" }, [state]);

  // 開くたびに、選びかけの共有先とコピー済みの印を戻す
  useEffect(() => {
    if (!open) return;
    setRoot(null);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !panelEl?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, panelEl]);

  useEffect(() => {
    const finished = wasBusy.current && !busy && state === "shared";
    wasBusy.current = !!busy;
    if (!finished) return;
    setJustDone(true);
    const timer = setTimeout(() => setJustDone(false), 1500);
    return () => {
      clearTimeout(timer);
      setJustDone(false);
    };
  }, [busy, state]);

  const label = busy
    ? t("share.sharing")
    : state === "changed"
      ? t("share.reshareToTeam")
      : state === "shared"
        ? t("share.badge")
        : t("share.shareToTeam");

  const press = () => {
    if (state === "changed") {
      setOpen(false);
      onUpdate();
    } else {
      setOpen((v) => !v);
    }
  };

  const folderName = folders.find((f) => f.root === folderRoot)?.name ?? null;
  const rowClass =
    "w-full flex items-center gap-2.5 px-2 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors";

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={press}
        disabled={busy || !!disabledReason}
        aria-label={label}
        aria-expanded={state === "changed" ? undefined : open}
        data-tooltip={open ? undefined : label}
        data-tooltip-usage={disabledReason ?? (state === "changed" ? t("share.changedHint") : undefined)}
        className={`relative p-1.5 rounded-md transition-colors hover:bg-muted disabled:opacity-50 ${
          state === "private" ? "text-muted-foreground hover:text-foreground" : "text-primary"
        }`}
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : justDone ? <Check size={16} /> : <Share2 size={16} />}
        {state === "changed" && !busy && (
          <span aria-hidden className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-orange-400 ring-2 ring-background" />
        )}
      </button>
      {open && createPortal(
        <div
          ref={setPanelEl}
          role="dialog"
          aria-label={label}
          className="fixed w-72 overflow-y-auto bg-popover border border-border rounded-lg shadow-md p-3 z-[9999]"
          style={
            placed
              ? { top: placed.top, left: placed.left, maxHeight: placed.maxHeight }
              : { top: 0, left: 0, visibility: "hidden" }
          }
        >
          {(state === "private" || folderName) && (
            <p className="text-[11px] text-muted-foreground">{t("share.folder.label")}</p>
          )}
          {state === "private" ? (
            <>
              {folders.length > 1 ? (
                <div role="radiogroup" aria-label={t("share.folder.label")} className="mt-1 space-y-0.5">
                  {folders.map((f) => (
                    <label key={f.root} className={`${rowClass} cursor-pointer`}>
                      <input
                        type="radio"
                        name="share-button-folder"
                        checked={root === f.root}
                        onChange={() => setRoot(f.root)}
                        className="accent-primary"
                      />
                      <span className="truncate">{f.name}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="mt-0.5 text-sm font-medium text-foreground truncate">{folderName}</p>
              )}
              {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
              <Button
                size="sm"
                disabled={!root}
                className="mt-3 w-full"
                onClick={() => {
                  if (!root) return;
                  setOpen(false);
                  onShare(root);
                }}
              >
                {t("share.folder.confirm")}
              </Button>
            </>
          ) : (
            <>
              {folderName && <p className="mt-0.5 text-sm font-medium text-foreground truncate">{folderName}</p>}
              <div className={`-mx-1 ${folderName ? "mt-2 border-t border-border pt-2" : ""}`}>
                <button
                  type="button"
                  className={rowClass}
                  onClick={() => {
                    setOpen(false);
                    onUpdate();
                  }}
                >
                  <RefreshCw size={14} />
                  {t("share.reshareToTeam")}
                </button>
                <button
                  type="button"
                  className={rowClass}
                  onClick={() => {
                    onCopyCitation();
                    setCopied(true);
                  }}
                >
                  {copied ? <Check size={14} /> : <Quote size={14} />}
                  {copied ? t("share.copied") : t("share.copyCitation")}
                </button>
                <button
                  type="button"
                  className={rowClass}
                  onClick={() => {
                    setOpen(false);
                    onOpenShared();
                  }}
                >
                  <Library size={14} />
                  {t("share.openShared")}
                </button>
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
