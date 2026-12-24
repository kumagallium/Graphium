// 本文に落とした .xlsx を、表の取り込み画面に渡すための形にする。
// 読み取りは office-import の readXlsx。シートごとの CSV を、区切りテキストと同じ画面に流す。

// readXlsx は使うときに読み込む（本体の束に ZIP の展開を入れない）

export type XlsxImportSheet = { name: string; csv: string };

/** 拡張子で判定する（.xls は対象外） */
export function isXlsxFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".xlsx");
}

/** 中身のあるシートだけを返す。読めない・中身が無いときは null（呼び出し側は添付にする） */
export async function readXlsxSheets(bytes: Uint8Array): Promise<XlsxImportSheet[] | null> {
  try {
    const { readXlsx } = await import("../office-import/xlsx");
    const sheets = readXlsx(bytes)
      .sheets.filter((s) => s.cells.some((row) => row.some((c) => c !== "")))
      .map((s) => ({ name: s.name, csv: s.csv }));
    return sheets.length > 0 ? sheets : null;
  } catch {
    return null;
  }
}

/** シートを素材にするときのファイル名（素材の「シートを表にする」と同じ形） */
export function xlsxSheetFileName(bookName: string, sheetName: string): string {
  return `${bookName.replace(/\.xlsx$/i, "")} / ${sheetName}.csv`;
}
