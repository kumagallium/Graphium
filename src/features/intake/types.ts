// 投入口（既存資料の一括持ち込み）の共通型
//
// フォルダ選択・複数ファイル選択・ドロップの 3 経路すべてが、この形に揃えてから
// 分類・実行の各処理に渡す。path はフォルダ構造の復元（将来のノートの入れ子等）に
// 使えるよう、フォルダ内の相対パスを "/" 区切り・先頭スラッシュ無しで持つ。

/**
 * 投入口に渡す 1 ファイル。path はフォルダ内の相対パス（"/" 区切り・先頭スラッシュ無し）。
 * 単体選択なら name と同じ。
 *
 * ファイル実体（File）は即座には持たず、getFile() で遅延取得する形にしてある。
 * DOM 経路（input/drop）では既に読み込み済みの File を包むだけだが、将来の
 * Tauri ネイティブ走査ではパスだけを先に集め、処理する瞬間に初めて読むことになる
 * ため、この形に揃えておく。
 */
export type IntakeFile = {
  /** 取り込み元のルートからの相対パス（フォルダ引き継ぎの判定に使う） */
  path: string;
  name: string;
  /** MIME。ネイティブ走査では空文字になることがあるので、利用側は拡張子推定にフォールバックすること */
  type: string;
  /**
   * バイト数。分かるときだけ持つ（ブラウザ経路は File から取れる）。デスクトップの走査は
   * NAS で 1 件ごとの往復を避けるため stat をしないので持たず、確認の画面が必要なときだけ別に調べる
   */
  size?: number;
  /** 実体を取り出す。ネイティブ走査ではこれが呼ばれた瞬間に初めてファイルを読む */
  getFile: () => Promise<File>;
};

/**
 * ファイル一覧と一緒に渡す補足。デスクトップのネイティブ走査は対象外の形式を
 * 走査の段階で外すため、その内訳は IntakeFile[] に載らない。取り込み結果の
 * 「N 件は対象外」に足せるよう、ここに載せて runIntake まで運ぶ
 */
export type IntakeSelectionExtra = {
  /**
   * Markdown の埋め込み画像を探す範囲。確認の画面で種類を外した後でも、外す前の全ファイルを
   * 渡すことで、ノートが参照している画像は一緒に入る。無ければ取り込むファイル自身から探す
   */
  resolveFrom?: IntakeFile[];
  /** 走査の段階で外した対象外ファイルの内訳（".log" → 件数） */
  preSkippedByExt?: Record<string, number>;
};

/** ファイルがどの経路で渡されたか */
export type IntakeSource = "folder" | "files" | "drop";

/**
 * `<input webkitdirectory>` や `<input multiple>` から来た FileList/File[] を
 * IntakeFile[] に変換する。webkitRelativePath があればそれを path にする
 * （フォルダ選択時にブラウザが付与する）。無ければ file.name を単体ファイルの
 * path として使う。
 */
export function toIntakeFiles(files: FileList | File[]): IntakeFile[] {
  return Array.from(files).map((file) => {
    // webkitRelativePath は型定義に存在しないため any 経由で読む
    const relativePath = (file as unknown as { webkitRelativePath?: string }).webkitRelativePath;
    return {
      path: relativePath && relativePath.length > 0 ? relativePath : file.name,
      name: file.name,
      type: file.type,
      size: file.size,
      // DOM 経路では既に読み込み済みの File を包むだけ。同じ File を
      // 何度返しても再読み込みは起きないので、そのまま毎回同じ参照を返す
      getFile: async () => file,
    };
  });
}
