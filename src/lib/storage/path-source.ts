// 中身を読み込まずに素材を登録するための「中身を持たない File」。
//
// デスクトップのフォルダ取り込みで大きいファイル（ハッシュも解析もしないもの）は、
// WebView に読み込まず Rust が直接コピーする。素材の登録（handleUploadAsset）は
// File を受ける形なので、名前・MIME・大きさだけを持つ File を作り、実体の場所は
// ここで引く。中身を読もうとしたら失敗させる（空の中身が黙って使われないように）。

const sourcePaths = new WeakMap<File, string>();

export function createPathSourceFile(path: string, name: string, type: string, size: number): File {
  const file = new File([], name, { type });
  const refuse = () => {
    throw new Error(`中身を読み込んでいないファイルです: ${name}`);
  };
  Object.defineProperties(file, {
    size: { value: size },
    arrayBuffer: { value: async () => refuse() },
    text: { value: async () => refuse() },
    slice: { value: refuse },
    stream: { value: refuse },
  });
  sourcePaths.set(file, path);
  return file;
}

/** createPathSourceFile で作った File なら、実体の絶対パス */
export function pathSourceOf(file: File): string | undefined {
  return sourcePaths.get(file);
}
