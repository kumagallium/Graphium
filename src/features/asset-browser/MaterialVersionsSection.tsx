// 素材の詳細に出す「版」の並び。
//
// revisionOf でつながった素材（material-versions.ts）を、新しい順に並べる。
// 版が 1 つしかない素材には何も出さない。行を押すと、その版の詳細に切り替わる
// （onSwitchAsset が無い文脈では、並びを見せるだけ）。
// 見た目はカスタムブロックの棚の「版」と揃える（日時・最新の印・使っているノートの数）。

import { useMemo } from "react";

import { useT } from "../../i18n";
import { formatShelfDate } from "../custom-blocks/shelf";
import { buildVersionGroups } from "./material-versions";
import type { MediaIndex, MediaIndexEntry } from "./media-index";

export type MaterialVersionsSectionProps = {
  entry: MediaIndexEntry;
  mediaIndex?: MediaIndex | null;
  /** 版を押したとき（その版の詳細に切り替える）。無ければ押せない並びになる */
  onSwitchAsset?: (entry: MediaIndexEntry) => void;
  /** 枠の付け方。peek: 上に線を引いた独立の節 / plain: 親の余白に任せる */
  variant?: "peek" | "plain";
};

/** その版を使っているノートの数（同じノートの複数のブロックは 1 と数える） */
function usedNoteCount(entry: MediaIndexEntry): number {
  return new Set(entry.usedIn.map((u) => u.noteId)).size;
}

export function MaterialVersionsSection({ entry, mediaIndex, onSwitchAsset, variant = "peek" }: MaterialVersionsSectionProps) {
  const t = useT();
  const versions = useMemo(
    () => (mediaIndex ? buildVersionGroups(mediaIndex.media).versionsOf.get(entry.fileId) : undefined),
    [mediaIndex, entry.fileId],
  );
  if (!versions || versions.length < 2) return null;
  const latestId = versions[0].fileId;

  return (
    <div
      data-testid="material-versions"
      className={variant === "peek" ? "border-t border-border-subtle bg-card px-4 py-2.5" : "mb-4"}
    >
      <div className="mb-1 text-xs font-semibold text-muted-foreground">
        {t("asset.versions.title", { n: String(versions.length) })}
      </div>
      <div className="max-h-[168px] overflow-y-auto">
        {versions.map((v) => {
          const current = v.fileId === entry.fileId;
          const n = usedNoteCount(v);
          const row = (
            <>
              <span className="shrink-0 tabular-nums text-foreground">{formatShelfDate(v.uploadedAt)}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground" title={v.name}>
                {v.name}
              </span>
              {v.fileId === latestId && (
                <span className="shrink-0 rounded-full bg-primary/10 px-1.5 text-[11px] leading-[18px] text-primary">
                  {t("asset.versions.latest")}
                </span>
              )}
              <span className="shrink-0 text-muted-foreground">
                {n > 0
                  ? t(n === 1 ? "asset.versions.used.one" : "asset.versions.used", { n: String(n) })
                  : t("asset.versions.notUsed")}
              </span>
            </>
          );
          const base = "flex w-full items-center gap-2 border-b border-border px-1 py-1.5 text-left text-xs last:border-b-0";
          return onSwitchAsset ? (
            <button
              key={v.fileId}
              type="button"
              data-testid="material-version"
              aria-pressed={current}
              onClick={() => {
                if (!current) onSwitchAsset(v);
              }}
              className={`${base} hover:bg-muted/50 ${current ? "bg-primary/5" : ""}`}
            >
              {row}
            </button>
          ) : (
            <div key={v.fileId} data-testid="material-version" className={`${base} ${current ? "bg-primary/5" : ""}`}>
              {row}
            </div>
          );
        })}
      </div>
    </div>
  );
}
