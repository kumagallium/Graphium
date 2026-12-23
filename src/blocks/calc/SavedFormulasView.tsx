// 保存した計算の式の一覧（素材タブの「計算の式」。メイン領域に開く）
//
// 設計判断:
// - 中身は計算ブロックの「保存した式」と同じもの（shelf-store.ts）。ここは見渡す・探す・消すだけで、保存形式は足さない
// - 写す先（式の欄）がこの画面には無いので、「写す」は置かない。使い方は下の 1 行で示す
// - 1 列目は名前。まるごとの計算はその名前、1 行の式は説明（無ければ式が作る名前）。計算ブロックの「左に説明、右に式」と同じ並び
// - まるごと保存した計算は、押すと中の式を開く
// - 引用・資料の日付・信頼度の印は付けない（根拠になる資料ではなく、使い回す式なので）

import { useMemo, useState } from "react";
import { Calculator, ChevronDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { IconButton } from "@ui/icon-button";
import { useT } from "../../i18n";
import { Formula } from "./calc-shelf-panel";
import type { CalcShelfStatus } from "./shelf-store";
import { definitionLabel, filterDefinitions, formulaCount, type CalcDefinition } from "./shelf";

/** 一度に並べる件数。これより多いときは、絞り込んで探す（数式の描画が重いため） */
const SHOWN_MAX = 60;

export type SavedFormulasViewProps = {
  onBack: () => void;
  definitions: CalcDefinition[];
  /** 読み込みの状態。読めないときに「まだ何もありません」と出さない */
  status?: CalcShelfStatus;
  /** 式の 1 行を数式の見た目（TeX）にする。作れなければ null（元の文字で見せる） */
  texOf: (line: string) => string | null;
  onDelete: (name: string) => void;
  /** 直前の削除が失敗した */
  failed?: boolean;
};

/** 日付だけ（端末の時刻で）。読めない値は空 */
export function savedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** まるごと保存した計算の中の行（空の行は飛ばす。注釈だけの行は文字で見せる。先頭の注釈は名前の下に出ているので省く） */
function BlockLines({ source, texOf }: { source: string; texOf: (line: string) => string | null }) {
  const lines = source.split("\n").filter((l) => l.trim() !== "");
  const body = definitionLabel({ kind: "block", source }) ? lines.slice(1) : lines;
  return (
    <div className="flex flex-col gap-1.5 border-l-2 border-border pl-3" data-testid="saved-formula-lines">
      {body.map((line, i) => {
        const comment = /^\s*(#|\/\/)/.test(line);
        return comment ? (
          <div key={i} className="text-xs text-muted-foreground">{line.replace(/^\s*(#+|\/\/)\s*/, "")}</div>
        ) : (
          <div key={i} className="flex items-baseline gap-4">
            <span className="min-w-0 overflow-x-auto overflow-y-hidden whitespace-nowrap py-0.5"><Formula line={line.trim()} texOf={texOf} /></span>
            <span className="text-xs text-muted-foreground">{definitionLabel({ kind: "line", source: line })}</span>
          </div>
        );
      })}
    </div>
  );
}

export function SavedFormulasView({ onBack, definitions, status = "ready", texOf, onDelete, failed = false }: SavedFormulasViewProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  // 消す前に 1 回確かめる（押し間違いで消さない）
  const [armed, setArmed] = useState<string | null>(null);
  const matched = useMemo(() => filterDefinitions(definitions, query), [definitions, query]);
  const shown = matched.slice(0, SHOWN_MAX);

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="saved-formulas">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <IconButton size="sm" aria-label={t("nav.back")} onClick={onBack}>
          <ChevronLeft />
        </IconButton>
        <Calculator size={16} className="text-primary" />
        <span className="text-sm font-semibold text-foreground">{t("savedFormulas.title")}</span>
        <span className="text-xs text-muted-foreground">({matched.length})</span>
      </div>

      {definitions.length > 0 && (
        <div className="flex items-center gap-3 px-4 py-2">
          <div className="relative w-[260px] max-w-full">
            <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("savedFormulas.search")}
              aria-label={t("savedFormulas.search")}
              className="w-full rounded-md border border-border bg-background py-1 pl-7 pr-2 text-xs text-foreground"
            />
          </div>
          {failed && <span role="alert" className="text-xs text-red-600">{t("savedFormulas.failed")}</span>}
        </div>
      )}

      <div className="flex-1 overflow-auto px-2">
        {definitions.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground" role={status === "failed" ? "alert" : undefined}>
            {status === "loading" ? null : t(status === "failed" ? "savedFormulas.unreadable" : "savedFormulas.empty")}
          </div>
        ) : shown.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">{t("calc.shelf.noMatch")}</div>
        ) : (
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary text-left text-xs font-semibold text-secondary-foreground">
                <th className="px-3 py-2"><span className="pl-3.5">{t("savedFormulas.col.name")}</span></th>
                <th className="w-[55%] px-3 py-2">{t("savedFormulas.col.formula")}</th>
                <th className="w-[110px] px-3 py-2">{t("savedFormulas.col.saved")}</th>
                <th className="w-[72px] px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((def) => {
                const isBlock = def.kind === "block";
                const isOpen = isBlock && open === def.name;
                const label = definitionLabel(def);
                const toggle = () => setOpen(isOpen ? null : def.name);
                return (
                  <tr key={def.name} data-testid="saved-formula-row" className={`border-b border-border hover:bg-muted/50 ${isOpen ? "align-top" : "align-middle"}`} onMouseLeave={() => setArmed((cur) => (cur === def.name ? null : cur))}>
                    <td className="px-3 py-2.5 text-foreground" style={{ overflowWrap: "anywhere" }}>
                      {isBlock ? (
                        <>
                          <button type="button" aria-expanded={isOpen} onClick={toggle} className="-ml-1 flex items-center gap-1 text-left font-semibold" style={{ overflowWrap: "anywhere" }}>
                            {isOpen ? <ChevronDown size={14} className="shrink-0 text-muted-foreground" /> : <ChevronRight size={14} className="shrink-0 text-muted-foreground" />}
                            {def.name}
                          </button>
                          {label && <div className="mt-0.5 pl-3.5 text-xs text-muted-foreground">{label}</div>}
                        </>
                      ) : (
                        <div className="pl-3.5">{label || def.name}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {!isBlock ? (
                        <div className="overflow-x-auto overflow-y-hidden whitespace-nowrap py-0.5"><Formula line={def.source} texOf={texOf} /></div>
                      ) : isOpen ? (
                        <BlockLines source={def.source} texOf={texOf} />
                      ) : (
                        <button type="button" onClick={toggle} className="text-xs text-muted-foreground hover:text-foreground">{t("calc.shelf.lines", { n: String(formulaCount(def)) })}</button>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-muted-foreground">{savedDate(def.addedAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {armed === def.name ? (
                        <button type="button" onClick={() => { setArmed(null); onDelete(def.name); }} className="whitespace-nowrap rounded border px-2 py-0.5 text-xs" style={{ borderColor: "var(--color-error)", color: "var(--color-error)" }}>
                          {t("savedFormulas.delete")}
                        </button>
                      ) : (
                        <IconButton size="sm" aria-label={t("savedFormulas.deleteName", { name: def.name })} onClick={() => setArmed(def.name)}>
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
      {definitions.length > 0 && <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{t("savedFormulas.howTo")}</div>}
    </div>
  );
}
