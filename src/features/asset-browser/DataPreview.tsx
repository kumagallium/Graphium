// データ素材（区切りテキスト .csv / .txt / .dat）のプレビュー
//
// 素材本体を読み、「表」と「元のテキスト」の 2 つのタブで見せる。
// - 表: 取り込みと同じ推定（detectImportOptions）で表に起こし、並べ替えつきの
//   読み取り専用テーブル（SortableTable）で見せる。前置き（# Device Model: ... のような
//   測定条件）があれば表の上に出す
// - 元のテキスト: ファイルの先頭 RAW_MAX_LINES 行を行番号つきでそのまま見せる。
//   取り込みダイアログの「開始行」「終了行」は行番号で指定するので、ここで番号を確かめられる
// 表に起こせたら表、起こせなかったら元のテキストのタブで開く（「変換できる表がありません」
// だけでは、壊れたファイルなのか読み方の判定を外しただけなのか分からないため）。
// あくまで「素材をその場で眺める」ためのビュー。ノートに表を作るのは
// 従来どおり /データ の取り込みダイアログの役目

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import { detectImportOptions } from "../data-import/detect";
import { extractHeaderMeta } from "../data-import/header-meta";
import { lineUnitFor, splitLines, splitRecords } from "../data-import/parse";
import { readDataFileText } from "../data-import/read-file";
import { SortableTable } from "../table-meta/expand-modal";
import { sortRows, type SortState } from "../table-meta/sort-table";
import { useT } from "../../i18n";
import { limitPreviewTable, parsePreviewText } from "./data-preview-parse";
import type { MediaIndexEntry } from "./media-index";

/** 元のテキストのタブに出す行数の上限（巨大なファイルで描画を止めない） */
export const RAW_MAX_LINES = 500;

type Tab = "table" | "raw";

type ParsedState =
  | { kind: "loading" }
  | { kind: "error" }
  | {
      kind: "ready";
      /** 表に起こせなかったら null */
      table: {
        headers: string[];
        rows: string[][];
        meta: { key: string; value: string }[];
      } | null;
      /** 先頭 RAW_MAX_LINES 行（末尾の空行は落とす） */
      rawLines: string[];
      /** ファイル全体の行数 */
      totalLines: number;
    };

export function DataPreview({ entry }: { entry: MediaIndexEntry }) {
  const t = useT();
  const [state, setState] = useState<ParsedState>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("table");

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    void (async () => {
      try {
        // blob: / data: は既に実体を指している URL（BlobMediaPlayer と同じ扱い）
        let blob: Blob;
        if (/^(blob|data):/i.test(entry.url)) {
          blob = await (await fetch(entry.url)).blob();
        } else {
          const fileId = getActiveProvider().extractFileId(entry.url);
          if (!fileId) throw new Error("no fileId");
          const blobUrl = await getActiveProvider().getMediaBlobUrl(fileId);
          blob = await (await fetch(blobUrl)).blob();
        }
        const text = await readDataFileText(blob);
        const allLines = splitLines(text);
        // 取り込みダイアログと同じ自動判定で読む。ここで読み方を変えたいときは
        // 取り込み（/データ）に進んで設定を調整してもらう
        // 表にする行だけはセル内改行をつなぐ（元のテキストのタブは物理行のまま）
        const lineUnit = lineUnitFor(text);
        const tableLines = lineUnit ? splitRecords(text) : allLines;
        const options = { ...detectImportOptions(tableLines), ...(lineUnit ? { lineUnit } : {}) };
        // 元のテキストのタブ用。末尾の改行で生じる空行は行数に数えない
        const lines = allLines.slice();
        while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
        // 大きな本文は小分けで変換する（その間は「読み込み中」のまま）。
        // 待つ間にアンマウント・素材の切り替えがあれば結果は捨てる
        const parsed = await parsePreviewText(text, tableLines, options);
        if (cancelled) return;
        const table =
          parsed.headers.length > 0
            ? { headers: parsed.headers, rows: parsed.rows, meta: extractHeaderMeta(parsed.headerLines) }
            : null;
        setState({
          kind: "ready",
          table,
          rawLines: lines.slice(0, RAW_MAX_LINES),
          totalLines: lines.length,
        });
        setTab(table ? "table" : "raw");
      } catch {
        if (!cancelled) setState({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entry.url]);

  if (state.kind === "loading") {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
        {t("common.loading")}
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
        {t("chart.pickerReadFailed")}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 min-h-0 w-full self-stretch">
      <DataPreviewTabs tab={tab} onChange={setTab} />
      {tab === "table" ? (
        state.table ? (
          <TablePanel table={state.table} />
        ) : (
          <div className="flex flex-col items-center gap-2 py-12 text-muted-foreground text-sm">
            <span>{t("dataImport.noTable")}</span>
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setTab("raw")}>
              {t("assetData.showRaw")}
            </button>
          </div>
        )
      ) : (
        <RawPanel lines={state.rawLines} totalLines={state.totalLines} />
      )}
    </div>
  );
}

function DataPreviewTabs({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }) {
  const t = useT();
  const idBase = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const items: Array<[Tab, string]> = [
    ["table", t("assetData.tabTable")],
    ["raw", t("assetData.tabRaw")],
  ];
  // ← → で隣のタブへ（選んだタブにフォーカスも移す）
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: Tab = tab === "table" ? "raw" : "table";
    onChange(next);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${idBase}-${next}`)}`)?.focus(),
    );
  };
  return (
    <div
      ref={listRef}
      className="flex gap-1 border-b border-border text-xs"
      role="tablist"
      aria-label={t("assetData.tabsLabel")}
      onKeyDown={onKeyDown}
    >
      {items.map(([key, label]) => (
        <button
          key={key}
          id={`${idBase}-${key}`}
          type="button"
          role="tab"
          aria-selected={tab === key}
          tabIndex={tab === key ? 0 : -1}
          className={`-mb-px border-b-2 px-2.5 py-1 transition-colors ${
            tab === key
              ? "border-foreground font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function TablePanel({
  table,
}: {
  table: { headers: string[]; rows: string[][]; meta: { key: string; value: string }[] };
}) {
  const t = useT();
  // 並べ替えは全行に対して行い、その結果の先頭から Excel のプレビューと同じ上限（行・列）
  // だけを描画する（巨大な表で描画を止めない）。総行数の表示は全行の数のまま
  // 並べ替えの状態は表にひも付ける。表が切り替わったら「並べ替えなし」として扱う
  // （effect で戻すと、切り替わった直後の 1 回、古い並べ替えで新しい表を並べ替えてしまう）
  const [sortState, setSortState] = useState<{ table: object; sort: SortState }>({ table, sort: null });
  const sort = sortState.table === table ? sortState.sort : null;
  const setSort = (update: (cur: SortState) => SortState) =>
    setSortState((cur) => ({ table, sort: update(cur.table === table ? cur.sort : null) }));
  const sortedRows = useMemo(() => sortRows(table.rows, sort), [table.rows, sort]);
  const shown = useMemo(() => limitPreviewTable(table.headers, sortedRows), [table.headers, sortedRows]);
  // SortableTable は制御モードで使う（並べ替えをここで行うため）。ローカルモードと同じく
  // 昇順 → 降順 → 元の並び を巡回させる: 降順の列をもう一度押すと、SortableTable は
  // 昇順を渡してくるので、それを「元の並びに戻す」として読む
  const onSort = (col: number, dir: "asc" | "desc") => {
    setSort((cur) => (cur && cur.col === col && cur.dir === "desc" && dir === "asc" ? null : { col, dir }));
  };
  return (
    <>
      {/* 前置きの測定条件（あれば）。表の出所を添える情報なので控えめに */}
      {table.meta.length > 0 && (
        <div className="text-[11px] text-muted-foreground leading-relaxed">
          {table.meta.map((m) => (
            <div key={m.key}>
              {m.key}: {m.value}
            </div>
          ))}
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">
        {t("tableMeta.expandCount", {
          rows: String(table.rows.length),
          cols: String(table.headers.length),
        })}
        <span className="ml-3">{t("tableMeta.expandSortHint")}</span>
      </div>
      {shown.cut && (
        <div className="text-[11px] text-muted-foreground">
          {t("asset.dataPreview.truncated", {
            rows: String(shown.rows.length),
            totalRows: String(table.rows.length),
            cols: String(shown.header.length),
            totalCols: String(table.headers.length),
          })}
        </div>
      )}
      {/* max-h でこの div を実際のスクロールコンテナにする。無いと親（ピーク全体）が
          スクロールしてしまい、列見出しの sticky が効かない */}
      <div className="overflow-auto min-h-0 max-h-[70dvh] border border-border rounded">
        <SortableTable header={shown.header} rows={shown.rows} onSort={onSort} activeSort={sort} />
      </div>
    </>
  );
}

function RawPanel({ lines, totalLines }: { lines: string[]; totalLines: number }) {
  const t = useT();
  const digits = String(lines.length).length;
  return (
    <>
      <div className="text-[11px] text-muted-foreground">
        {lines.length < totalLines
          ? t("assetData.rawHead", { shown: String(lines.length), total: totalLines.toLocaleString() })
          : t("assetData.rawAll", { total: totalLines.toLocaleString() })}
      </div>
      <div className="overflow-auto min-h-0 max-h-[70dvh] border border-border rounded bg-background">
        <pre className="text-[11px] leading-[1.6] font-mono py-1">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              {/* 行番号は選択・コピー・検索に含めない */}
              <span
                data-find-skip
                className="select-none shrink-0 text-right pr-3 pl-2 text-text-tertiary tabular-nums"
                style={{ width: `${digits + 2}ch` }}
              >
                {i + 1}
              </span>
              {/* タブは見た目で区切りと分かるよう広めに */}
              <span className="pr-3 whitespace-pre" style={{ tabSize: 4 }}>
                {line === "" ? " " : line}
              </span>
            </div>
          ))}
        </pre>
      </div>
    </>
  );
}
