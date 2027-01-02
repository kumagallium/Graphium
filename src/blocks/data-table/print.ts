// データ表の印刷用の表
//
// 画面の表は見えている行だけを絶対位置で描くので、DOM を写すと送った位置によって白紙になる。
// 表本体（grid.tsx）が素のデータの取り出し口を自分の要素に登録しておき、印刷の複製を
// 作るときにだけ、静的な表を組んで差し替える（ふだんの画面には何も足さない）。

import { t } from "../../i18n";

/** 紙に刷るデータ行の上限。Markdown への書き出し（to-markdown.ts）と同じ */
export const DATA_TABLE_PRINT_ROW_LIMIT = 50;

export type DataTablePrintData = {
  headers: string[];
  rows: string[][];
  /** 画面の並び順（rows の添字） */
  order: number[];
  /** 列ごとの「数値の列か」（右寄せ・折り返さない） */
  numeric: boolean[];
};

type Provider = () => DataTablePrintData | null;

const providers = new WeakMap<Element, Provider>();

/** 表本体の要素に、印刷用の素のデータの取り出し口を結び付ける */
export function registerDataTablePrint(el: Element, provider: Provider): void {
  providers.set(el, provider);
}

function buildTable(data: DataTablePrintData): HTMLElement {
  const box = document.createElement("div");
  box.setAttribute("data-data-table-print", "");
  box.className = "graphium-print-data-table";
  const table = document.createElement("table");

  const addRow = (parent: HTMLElement, tag: "th" | "td", cells: string[]) => {
    const tr = document.createElement("tr");
    cells.forEach((text, i) => {
      const cell = document.createElement(tag);
      cell.textContent = text;
      // 先頭は行番号の列
      if (i === 0 || data.numeric[i - 1]) cell.setAttribute("data-numeric", "");
      tr.appendChild(cell);
    });
    parent.appendChild(tr);
  };

  const body = document.createElement("tbody");
  // 見出し行の見た目は「表の 1 行目」に付く（app.css）ので、tbody は 1 つにする
  addRow(body, "th", [t("dataTable.rowNumber"), ...data.headers]);
  for (const index of data.order.slice(0, DATA_TABLE_PRINT_ROW_LIMIT)) {
    addRow(body, "td", [String(index + 1), ...data.headers.map((_, i) => data.rows[index]?.[i] ?? "")]);
  }
  table.appendChild(body);
  box.appendChild(table);

  const omitted = data.order.length - DATA_TABLE_PRINT_ROW_LIMIT;
  if (omitted > 0) {
    const note = document.createElement("p");
    note.className = "graphium-print-folded-rows";
    note.textContent = t("print.foldedRows", { count: String(omitted) });
    box.appendChild(note);
  }
  return box;
}

/** 複製の中のデータ表を静的な表にする。データが取れない表はそのまま残す */
export function replaceDataTablesForPrint(original: HTMLElement, clone: HTMLElement): void {
  const originals = original.querySelectorAll("[data-data-grid]");
  clone.querySelectorAll("[data-data-grid]").forEach((copy, i) => {
    const data = originals[i] ? providers.get(originals[i])?.() : null;
    if (data) copy.replaceWith(buildTable(data));
  });
}
