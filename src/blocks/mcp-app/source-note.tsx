// 図のブロックの上に出す、描いた材料の 1〜2 行: どの表のどの列から描いたか・表が変わったか・どの版のサーバーで描いたか
//
// 表が描いたあとで変わっていたら、印と「表の今の値で描き直す」を出す。押すと設定の欄が開き、
// 表の今の値が入った状態になる（送る値を見てから「描く」を押す。黙って外へ送らない）。
// 名乗りは相手が書いたもの・他人のノートから来うるものなので、文字として出すだけ。

import { t } from "../../i18n";
import type { McpServerReport } from "../../lib/mcp-server-report";
import type { InputSource, InputSourceStatus } from "./input-sources";
import { noteTableName } from "./use-html-tables";

function columnLabel(source: InputSource): string {
  return source.column || `#${source.col + 1}`;
}

export function McpAppSourceNote({
  sources,
  statuses,
  serverReport,
  onRedraw,
}: {
  sources: InputSource[];
  /** 照らした結果（まだ照らしていない・照らさないときは null） */
  statuses: InputSourceStatus[] | null;
  serverReport: McpServerReport | null;
  /** 「表の今の値で描き直す」（編集できないノートでは渡さない） */
  onRedraw?: () => void;
}) {
  if (sources.length === 0 && !serverReport) return null;
  const byField = new Map((statuses ?? []).map((s) => [s.field, s]));
  const from = sources.map((s) => {
    const st = byField.get(s.field);
    const table = st && "table" in st ? noteTableName(st.table) : "";
    return table
      ? t("mcpApp.source.item", { field: s.field, table, column: columnLabel(s) })
      : t("mcpApp.source.itemNoTable", { field: s.field, column: columnLabel(s) });
  });
  const changed = (statuses ?? []).filter((s) => s.state === "changed").map((s) => s.field);
  const missing = (statuses ?? []).filter((s) => s.state === "missing").map((s) => s.field);
  // 出どころと名乗りは 1 文にまとめる（「…から、huitu-mcp 0.2.1 で描きました」）
  const name = serverReport?.name || "?";
  const line =
    from.length > 0 && serverReport
      ? t("mcpApp.source.fromWith", { items: from.join(t("mcpApp.source.sep")), name, version: serverReport.version })
      : from.length > 0
        ? t("mcpApp.source.from", { items: from.join(t("mcpApp.source.sep")) })
        : serverReport
          ? t("mcpApp.source.server", { name, version: serverReport.version })
          : "";
  return (
    <div className="mb-1 space-y-0.5 text-xs text-muted-foreground" data-test="mcpAppSourceNote">
      {line && <div data-test="mcpAppSourceLine">{line}</div>}
      {changed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-amber-700 dark:text-amber-400" role="status" data-test="mcpAppSourceChanged">
          <span>{t("mcpApp.source.changed", { fields: changed.join(", ") })}</span>
          {onRedraw && (
            <button
              type="button"
              className="rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-muted"
              onClick={onRedraw}
              data-test="mcpAppSourceRedraw"
            >
              {t("mcpApp.source.redraw")}
            </button>
          )}
        </div>
      )}
      {missing.length > 0 && <div data-test="mcpAppSourceMissing">{t("mcpApp.source.missing", { fields: missing.join(", ") })}</div>}
    </div>
  );
}
