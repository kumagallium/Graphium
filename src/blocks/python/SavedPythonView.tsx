// 保存した Python コードの一覧（素材タブの「Python コード」。メイン領域に開く）
//
// 計算の式の一覧（blocks/calc/SavedFormulasView.tsx）と同じ並べ方。見渡す・探す・中を読む・消すだけで、
// ここでは動かさない。ノートへ写すのは Python ブロックの「保存したコード」から（使い方は下の 1 行で示す）

import { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Search, Terminal, X } from "lucide-react";
import { IconButton } from "@ui/icon-button";
import { HighlightedCodeView } from "../../features/python-block/HighlightedCode";
import { useT } from "../../i18n";
import type { AppDataShelfStatus } from "../../lib/app-data-shelf";
import { savedDate } from "../calc/SavedFormulasView";
import { codeLineCount, filterSavedCode, type SavedPythonCode } from "./saved-code";

/** 一度に並べる件数。これより多いときは、絞り込んで探す */
const SHOWN_MAX = 100;

export type SavedPythonViewProps = {
  onBack: () => void;
  saved: SavedPythonCode[];
  /** 読み込みの状態。読めないときに「まだ何もありません」と出さない */
  status?: AppDataShelfStatus;
  onDelete: (name: string) => void;
  /** 直前の削除が失敗した */
  failed?: boolean;
};

export function SavedPythonView({ onBack, saved, status = "ready", onDelete, failed = false }: SavedPythonViewProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  // 消す前に 1 回確かめる（押し間違いで消さない）
  const [armed, setArmed] = useState<string | null>(null);
  const matched = useMemo(() => filterSavedCode(saved, query), [saved, query]);
  const shown = matched.slice(0, SHOWN_MAX);

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="saved-python">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <IconButton size="sm" aria-label={t("nav.back")} onClick={onBack}>
          <ChevronLeft />
        </IconButton>
        <Terminal size={16} className="text-primary" />
        <span className="text-sm font-semibold text-foreground">{t("savedPython.title")}</span>
        <span className="text-xs text-muted-foreground">({matched.length})</span>
      </div>

      {saved.length > 0 && (
        <div className="flex items-center gap-3 px-4 py-2">
          <div className="relative w-[260px] max-w-full">
            <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("savedPython.search")}
              aria-label={t("savedPython.search")}
              className="w-full rounded-md border border-border bg-background py-1 pl-7 pr-2 text-xs text-foreground"
            />
          </div>
          {failed && <span role="alert" className="text-xs text-red-600">{t("savedFormulas.failed")}</span>}
        </div>
      )}

      <div className="flex-1 overflow-auto px-2">
        {saved.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground" role={status === "failed" ? "alert" : undefined}>
            {status === "loading" ? null : t(status === "failed" ? "savedPython.unreadable" : "savedPython.empty")}
          </div>
        ) : shown.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">{t("calc.shelf.noMatch")}</div>
        ) : (
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary text-left text-xs font-semibold text-secondary-foreground">
                <th className="px-3 py-2"><span className="pl-3.5">{t("savedFormulas.col.name")}</span></th>
                <th className="w-[55%] px-3 py-2">{t("savedPython.col.code")}</th>
                <th className="w-[110px] px-3 py-2">{t("savedFormulas.col.saved")}</th>
                <th className="w-[72px] px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const isOpen = open === item.name;
                const toggle = () => setOpen(isOpen ? null : item.name);
                return (
                  <tr key={item.name} data-testid="saved-python-row" className={`border-b border-border hover:bg-muted/50 ${isOpen ? "align-top" : "align-middle"}`} onMouseLeave={() => setArmed((cur) => (cur === item.name ? null : cur))}>
                    <td className="px-3 py-2.5 text-foreground" style={{ overflowWrap: "anywhere" }}>
                      <button type="button" aria-expanded={isOpen} onClick={toggle} className="-ml-1 flex items-center gap-1 text-left font-semibold" style={{ overflowWrap: "anywhere" }}>
                        {isOpen ? <ChevronDown size={14} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={14} className="shrink-0 text-muted-foreground" />}
                        {item.name}
                      </button>
                      {item.note && <div className="mt-0.5 pl-3.5 text-xs text-muted-foreground">{item.note}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      {isOpen ? (
                        <HighlightedCodeView code={item.code} style={{ maxHeight: 360, overflow: "auto", borderRadius: 6, background: "var(--color-muted)" }} />
                      ) : (
                        <button type="button" onClick={toggle} className="text-xs text-muted-foreground hover:text-foreground">{t("python.saved.lines", { n: String(codeLineCount(item.code)) })}</button>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-muted-foreground">{savedDate(item.addedAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {armed === item.name ? (
                        <button type="button" onClick={() => { setArmed(null); onDelete(item.name); }} className="whitespace-nowrap rounded border px-2 py-0.5 text-xs" style={{ borderColor: "var(--color-error)", color: "var(--color-error)" }}>
                          {t("savedFormulas.delete")}
                        </button>
                      ) : (
                        <IconButton size="sm" aria-label={t("savedFormulas.deleteName", { name: item.name })} onClick={() => setArmed(item.name)}>
                          <X />
                        </IconButton>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {matched.length > shown.length && (
          <div className="px-3 py-3 text-xs text-muted-foreground">{t("calc.shelf.more", { n: String(matched.length - shown.length) })}</div>
        )}
      </div>
      {saved.length > 0 && <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t("savedPython.howTo")}</div>}
    </div>
  );
}
