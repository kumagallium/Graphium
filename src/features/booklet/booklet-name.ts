const PDF_EXTENSION = /\.pdf$/i;

/** 冊子の名前（拡張子なし） */
export function bookletTitle(fileName: string): string {
  return fileName.replace(PDF_EXTENSION, "") || fileName;
}

/** 素材の名前。書き出したときにそのままファイル名になるので、使えない字は置き換える */
export function bookletFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  return `${bookletTitle(title.trim()).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") || "notebook"}.pdf`;
}
