// スラッシュメニュー: 既存メディアから挿入
// /image, /video, /audio で既存メディアのピッカーモーダルを開く

import { t } from "../../i18n";
import type { SlashMenuItem } from "../../base/slash-menu-types";
import { FileText, Image, Table, Video, Volume2, type LucideIcon } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import type { MediaType } from "./media-index";

// メディアピッカーを開くコールバック。
// エディタ単位で登録する（main editor / SidePeek / list-SidePeek の各々が
// 自分用のピッカーを持つ）。スラッシュアイテムは click 時の editor を
// キーにレジストリを引いて、呼び出し元エディタのピッカーを開く。
// 単一の global 変数だと、NoteEditorInner が unmount されている画面
// （notes 一覧から listSidePeek を開いたとき等）でピッカーが死ぬ。
export type MediaPickerRequest = { type: MediaType; editor: any };
const _pickerCallbacks = new WeakMap<object, (type: MediaType) => void>();

export function setMediaPickerCallback(
  editor: any,
  fn: ((type: MediaType) => void) | null,
) {
  if (!editor) return;
  if (fn) _pickerCallbacks.set(editor, fn);
  else _pickerCallbacks.delete(editor);
}

function createMediaSlashItem(
  titleKey: string,
  subtextKey: string,
  mediaType: MediaType,
  aliases: string[],
  icon: LucideIcon,
): SlashMenuItem {
  return {
    // ラベルは getter で遅延評価する。呼び出し側は生成した項目を useMemo で保持するため、
    // ここで t() を即時評価すると言語を切り替えても古いラベルが残る。
    get title() { return t(titleKey); },
    get subtext() { return t(subtextKey); },
    get group() { return t("asset.slashGroup"); },
    icon: slashIcon(icon),
    aliases,
    onItemClick: (editor: any) => {
      _pickerCallbacks.get(editor)?.(mediaType);
    },
  };
}

/** 画像の別名。研究ノートの「図」は写真や図版を指すことが多いので、図（Mermaid）と並んで出す */
const IMAGE_ALIASES = ["image", "画像", "がぞう", "photo", "picture", "写真", "しゃしん", "図", "ず"];

/** デフォルトスラッシュメニューから除外するアイテムの辞書キー一覧 */
export const DEFAULT_MEDIA_SLASH_KEYS = ["image", "video", "audio"];

/**
 * テーブルのセル内で出すスラッシュ項目。セルはインライン要素しか持てないため、
 * ブロックを挿入する項目は出さない。画像はピッカーで選ぶとインライン画像
 * （inlineImage）としてセルに埋まる（note-app の handlePickerSelect が分岐する）
 */
export function getCellSlashMenuItems(): SlashMenuItem[] {
  return [
    createMediaSlashItem(
      "asset.slashCellImage",
      "asset.slashCellImageSub",
      "image",
      IMAGE_ALIASES,
      Image,
    ),
  ];
}

/** スラッシュメニューに追加するメディア挿入アイテム（デフォルトの Image/Video/Audio を差し替え） */
export function getMediaSlashMenuItems(): SlashMenuItem[] {
  const image = createMediaSlashItem(
    "asset.slashImage",
    "asset.slashImageSub",
    "image",
    IMAGE_ALIASES,
    Image,
  );
  // よく使う項目として前へ出すための名前（blocks/slash-items の getSlashMenuFront）
  image.key = "image";
  return [
    image,
    createMediaSlashItem(
      "asset.slashVideo",
      "asset.slashVideoSub",
      "video",
      ["video", "動画", "どうが", "movie", "film"],
      Video,
    ),
    createMediaSlashItem(
      "asset.slashAudio",
      "asset.slashAudioSub",
      "audio",
      ["audio", "音声", "おんせい", "sound", "music"],
      Volume2,
    ),
    createMediaSlashItem(
      "asset.slashData",
      "asset.slashDataSub",
      "data",
      // 既存の素材からも、その場で選んだファイルからも、この 1 つの入口に集める
      // （画像・動画と同じ形。取り込みダイアログはピッカーの先にある）
      ["data", "csv", "tsv", "dat", "import", "データ", "でーた", "取り込み", "とりこみ", "測定", "実験データ"],
      Table,
    ),
    createMediaSlashItem(
      "asset.slashDocument",
      "asset.slashDocumentSub",
      "document",
      // 旧 /pdf のエイリアスも残しつつ、word / docx / 文書 / 資料 も拾えるようにする
      ["document", "pdf", "word", "docx", "ドキュメント", "文書", "ぶんしょ", "資料", "しりょう", "論文", "ろんぶん", "paper"],
      FileText,
    ),
  ];
}
