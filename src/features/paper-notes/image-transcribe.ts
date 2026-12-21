// ノートの中の画像（手書き）を、その場でテキストにする口
//
// 画像を選んだときの書式ツールバーから、書き起こしの確かめる画面（PaperNotesDialog）を開く。
// 確かめる画面はアプリ側（note-app）が持つので、エディタ単位で登録した開き手を引く
// （登録が無いエディタ＝サイドピーク・共有表示・AI をつないでいない画面では、ボタンを出さない）。
//
// 入れる場所は画像のすぐ下。入れたあと、画像は消さずに畳む（標準の画像ブロックの showPreview を
// false にする。開けば元の手書きが見える）。

/** テキストにする画像。blockId はノートの中の画像ブロック、fileId は素材 */
export type ImageTranscribeSource = { blockId: string; fileId: string; name: string };

export type ImageTranscribeOpener = (source: ImageTranscribeSource) => void;

const openers = new WeakMap<object, ImageTranscribeOpener>();

export function setImageTranscribeOpener(editor: object | null | undefined, fn: ImageTranscribeOpener | null): void {
  if (!editor) return;
  if (fn) openers.set(editor, fn);
  else openers.delete(editor);
}

/** このエディタで画像をテキストにできるか（登録が無ければ入口を出さない） */
export function canTranscribeImage(editor: object | null | undefined): boolean {
  return !!editor && openers.has(editor);
}

export function openImageTranscribe(editor: object | null | undefined, source: ImageTranscribeSource): boolean {
  if (!editor) return false;
  const fn = openers.get(editor);
  if (!fn) return false;
  fn(source);
  return true;
}

/** ファイル名の拡張子から画像の MIME を引く（素材を読むときの手がかり。分からなければ undefined） */
export function imageMimeFromName(name: string): string | undefined {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "heic":
      return "image/heic";
    default:
      return undefined;
  }
}

/**
 * 書き起こしたブロックを画像のすぐ下に入れ、画像を畳む。
 * 画像ブロックがもう無ければ何もせず false（呼び出し側は今までどおり末尾へ入れる）。
 * 入れるのと畳むのは 1 回の変更にまとめる（取り消し 1 回で両方戻る）
 */
export function insertBelowImageAndCollapse(editor: any, blockId: string, blocks: any[]): boolean {
  const image = editor?.getBlock?.(blockId);
  if (!image || blocks.length === 0) return false;
  const run = () => {
    editor.insertBlocks(blocks, image, "after");
    if (image.type === "image") editor.updateBlock(image, { props: { showPreview: false } });
  };
  if (typeof editor.transact === "function") editor.transact(run);
  else run();
  return true;
}
