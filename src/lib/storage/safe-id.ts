// ノート id・素材 id・ファイル名として、ディスクのパスに組み込んでよい形か。
//
// 他人から受け取ったノート（インポート・共有フォルダ・フォーク・テンプレート）は、
// `file-media://../../x` や `file-media://\\host\share\x`、細工した @メンションのリンク先を
// 含みうる。そのまま Rust の読み書きコマンドへ渡すと、データフォルダの外のファイルを読む・
// Windows が SMB 認証を相手へ送る、といったことが起きる。パスの 1 要素に使う文字列は
// ここを通してから渡す。
// ':' は TS では常に断る（画面が作る id に ':' は無い。断られたリンク先はタイトルの逆引きに進む）。
// Rust（validate_id_component）とサーバー（safeId）は、古いデータを開けるよう Windows でだけ断る。
//
// 実際に生成される id（UUID・ハイフン・下線・`<id>.<拡張子>`）はすべて通る。

/** 区切り文字・`..`・先頭の `.`・`:`・制御文字（NUL を含む）・空は断る */
export function isSafeStorageId(id: string): boolean {
  if (id === "") return false;
  if (/[/\\:]/.test(id)) return false;
  if (id.includes("..") || id.startsWith(".")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(id)) return false;
  return true;
}

/**
 * 2 つの id が、保存先で同じものを指しうるかを比べるための鍵。
 * 保存先は `<id>.<拡張子>` という名前で置き、macOS と Windows は大文字と小文字を区別しない。
 * そこで、最初の「.」より前を小文字にして比べる。画面が作る id に無い字を含むものは比べられないので null
 */
export function storageIdKey(id: string): string | null {
  const head = id.split(".", 1)[0];
  return /^[A-Za-z0-9_-]+$/.test(head) ? head.toLowerCase() : null;
}
