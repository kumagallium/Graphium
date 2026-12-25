// 選んだ写真を 1 冊の PDF にする確認の段（表示だけ。PDF を作る・保存するのは親が持つ）
// 新しい PDF を作るか、前に作った PDF の後ろに足すかを選ぶ。途中への差し込みはしない（前のページの番号を変えないため）

import type { CSSProperties } from "react";
import { ChevronLeft, Loader2 } from "lucide-react";
import { Button } from "@/ui/button";
import { useT } from "../../i18n";
import { PhotoImage } from "../video-photos/PhotoImage";
import type { PhotoRotation } from "../video-photos/types";
import type { BookletPage } from "./page-order";

/** 続きを足せる PDF（Graphium で綴じたもの） */
export type Booklet = { id: string; name: string; pageCount: number; /** 最後のページの絵 */ lastPageUrl?: string };

export type BookletBindStageProps = {
  pages: BookletPage[];
  rotation?: PhotoRotation;
  /** 見開きを分けたときだけ、右開きかを聞く */
  split?: boolean;
  rightToLeft?: boolean;
  onRightToLeftChange?: (value: boolean) => void;
  booklets?: Booklet[];
  /** null = 新しい PDF */
  targetId: string | null;
  onTargetChange?: (id: string | null) => void;
  /** 冊子の側から開いたとき。足す先は決まっているので選ばせない */
  targetFixed?: boolean;
  name: string;
  onNameChange?: (name: string) => void;
  saving?: boolean;
  notice?: string;
  onBack?: () => void;
  onSave?: () => void;
};

const PREVIEW_PAGES = 4;

function PagePreview({ page, number, rotation }: { page: BookletPage; number: number; rotation: PhotoRotation }) {
  // 分けたページは、見開きの写真を枠の外にはみ出させて半分だけ見せる
  const sideways = rotation === 90 || rotation === 270;
  const w = sideways ? page.photo.height : page.photo.width;
  const h = sideways ? page.photo.width : page.photo.height;
  const gutter = page.photo.gutter ?? 0.5;
  const share = page.side === "L" ? gutter : page.side === "R" ? 1 - gutter : 1;
  const inner: CSSProperties = { width: `${100 / share}%`, marginLeft: page.side === "R" ? `${(-gutter / share) * 100}%` : 0 };
  return (
    <li className="min-w-0 flex-1">
      <div className="overflow-hidden rounded border border-border bg-muted" style={{ aspectRatio: `${w * share} / ${h}` }}>
        <div style={inner}><PhotoImage photo={page.photo} rotation={rotation} split={false} /></div>
      </div>
      <p className="mt-1 text-center text-xs tabular-nums text-muted-foreground">{number}</p>
    </li>
  );
}

export function BookletBindStage({
  pages, rotation = 0, split = false, rightToLeft = false, onRightToLeftChange,
  booklets = [], targetId, onTargetChange, targetFixed = false,
  name, onNameChange, saving = false, notice, onBack, onSave,
}: BookletBindStageProps) {
  const t = useT();
  const target = booklets.find((b) => b.id === targetId) ?? null;
  const before = target?.pageCount ?? 0;
  const from = before + 1;
  const to = before + pages.length;
  const shown = pages.slice(0, target?.lastPageUrl ? PREVIEW_PAGES - 1 : PREVIEW_PAGES);
  const field = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        {targetFixed && target ? (
          <p className="text-sm text-foreground">{t("booklet.addTo", { name: target.name })}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {booklets.length > 0 && (
              <select value={targetId ?? ""} disabled={saving} aria-label={t("booklet.target")}
                onChange={(e) => onTargetChange?.(e.target.value || null)} className={field}>
                <option value="">{t("booklet.new")}</option>
                <optgroup label={t("booklet.append")}>
                  {booklets.map((b) => (
                    <option key={b.id} value={b.id}>{t("booklet.option", { name: b.name, n: String(b.pageCount) })}</option>
                  ))}
                </optgroup>
              </select>
            )}
            {!target && (
              <input value={name} disabled={saving} onChange={(e) => onNameChange?.(e.target.value)}
                aria-label={t("booklet.name")} placeholder={t("booklet.namePlaceholder")} className={field} />
            )}
          </div>
        )}

        <div>
          <p className="mb-2 text-xs text-muted-foreground">
            {t(target ? "booklet.join" : "booklet.firstPages")}
          </p>
          <ul className="flex items-start gap-2">
            {target?.lastPageUrl && (
              <li className="min-w-0 flex-1 border-r-2 border-dashed border-primary pr-2">
                <img src={target.lastPageUrl} alt="" className="block w-full rounded border border-border opacity-60" />
                <p className="mt-1 text-center text-xs tabular-nums text-muted-foreground">{before}</p>
              </li>
            )}
            {shown.map((p, i) => <PagePreview key={p.id} page={p} number={from + i} rotation={rotation} />)}
          </ul>
        </div>

        {split && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={rightToLeft} disabled={saving} onChange={(e) => onRightToLeftChange?.(e.target.checked)} className="size-4 accent-primary" />
            {t("booklet.rightToLeft")}
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
        {notice && <p role="alert" className="mr-auto text-xs text-destructive">{notice}</p>}
        <Button variant="outline" size="sm" onClick={onBack} disabled={saving}><ChevronLeft />{t("booklet.back")}</Button>
        <Button size="sm" onClick={onSave} disabled={saving || pages.length === 0 || (!target && !name.trim())}>
          {saving && <Loader2 className="animate-spin" />}
          {target ? t("booklet.saveAppend", { from: String(from), to: String(to) }) : t("booklet.saveNew", { n: String(pages.length) })}
        </Button>
      </div>
    </>
  );
}
