// 表の中の数（セルの結合数・見出しの行数と列数）が大きすぎると表が壊れるので、表の中に収まる値にそろえる。
// 表を BlockNote へ渡す入口（読み込みの関所・Markdown への変換）で通す。
//
// 今の版が書く表は、colspan が列数を、rowspan が残りの行数を、見出しの数が行数・列数を超えない。
// 正しい表は同じオブジェクトのまま返す

/**
 * 表の列数。列幅の数（BlockNote は 1 行目の結合を数えて全列ぶん書く）と、
 * いちばんセルの多い行のセルの数の、大きいほう
 */
export function tableColumnCount(content: { rows: readonly any[]; columnWidths?: unknown }): number {
  let columns = Array.isArray(content.columnWidths) ? content.columnWidths.length : 0;
  for (const row of content.rows) {
    if (Array.isArray(row?.cells) && row.cells.length > columns) columns = row.cells.length;
  }
  return columns;
}

/**
 * 行の長さがそろわない表で、いちばん長い行に合わせて埋めると、中身よりずっと多くの空のセルが要るか。
 * 1 行だけ何万列もある小さな表でも、行の数だけ埋めるとメモリを使い切る。
 * 境目は BlockNote のパッチ（gphUnevenRows）と同じ。エディタが書く表は長方形なので当てはまらない
 */
export function rowsTooUneven(rows: readonly any[]): boolean {
  let cells = 0;
  let widest = 0;
  for (const row of rows) {
    const n = Array.isArray(row?.cells) ? row.cells.length : 0;
    cells += n;
    if (n > widest) widest = n;
  }
  return rows.length * widest - cells > Math.max(200_000, cells * 10);
}

function spanFits(value: unknown, max: number): boolean {
  return value === undefined || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max);
}

/**
 * セルの props の結合数（colspan / rowspan）。1 以上の整数で、上限までの値だけを残す（外せば 1 になる）。
 * ほかの欄には触らない
 */
export function boundSpanProps(props: any, maxColspan: number, maxRowspan: number): any {
  if (!props || typeof props !== "object") return props;
  const keepCol = spanFits(props.colspan, maxColspan);
  const keepRow = spanFits(props.rowspan, maxRowspan);
  if (keepCol && keepRow) return props;
  const { colspan, rowspan, ...rest } = props;
  return {
    ...rest,
    ...(keepCol && colspan !== undefined ? { colspan } : {}),
    ...(keepRow && rowspan !== undefined ? { rowspan } : {}),
  };
}

/**
 * 見出しの行数・列数として通せるか。0 以上の整数で、上限までの数だけ。
 * 数でない値は、BlockNote が 1 つの要素の配列として読むだけなので通す
 */
export function headerCountFits(value: unknown, max: number): boolean {
  return typeof value !== "number" || (Number.isInteger(value) && value >= 0 && value <= max);
}

/** 収まらない見出しの行数・列数を外す（見出しなしになる）。触らなければ同じオブジェクト */
export function boundHeaderCounts<T extends { rows: readonly any[]; headerRows?: unknown; headerCols?: unknown }>(
  content: T,
  columns: number,
): T {
  const keepRows = headerCountFits(content.headerRows, content.rows.length);
  const keepCols = headerCountFits(content.headerCols, columns);
  if (keepRows && keepCols) return content;
  const { headerRows, headerCols, ...rest } = content;
  return {
    ...rest,
    ...(keepRows && headerRows !== undefined ? { headerRows } : {}),
    ...(keepCols && headerCols !== undefined ? { headerCols } : {}),
  } as T;
}

/**
 * 表の content の数（セルの結合数・見出しの行数と列数）をそろえる。
 * 表の content でなければそのまま返す。触らなければ同じオブジェクト
 */
export function boundTableNumbers(content: any): any {
  if (!content || typeof content !== "object" || !Array.isArray(content.rows)) return content;
  const columns = tableColumnCount(content);
  const total = content.rows.length;
  let rowsChanged = false;
  const rows = content.rows.map((row: any, rowIndex: number) => {
    if (!Array.isArray(row?.cells)) return row;
    let cellsChanged = false;
    const cells = row.cells.map((cell: any) => {
      if (!cell || typeof cell !== "object" || Array.isArray(cell)) return cell;
      const props = boundSpanProps(cell.props, columns, total - rowIndex);
      if (props === cell.props) return cell;
      cellsChanged = true;
      return { ...cell, props };
    });
    if (!cellsChanged) return row;
    rowsChanged = true;
    return { ...row, cells };
  });
  return boundHeaderCounts(rowsChanged ? { ...content, rows } : content, columns);
}
