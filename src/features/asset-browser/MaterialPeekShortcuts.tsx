// 素材ピークの「印」の列: この素材に付いているもの（メモ・AI との会話・画像の文字）を、
// 文字つきで見出しのすぐ下に並べる。押すと全画面が、その面を右に開いた状態で出る
// （メモだけは、その場で読める・書ける小窓を開く。小窓から全画面のメモの面へも行ける）。
//
// ねらい: 会話や読み取った文字は全画面の右パネルにしか無く、入口が文字の無い最大化の
// アイコンだけだった。ピークに右パネルは持たせない（ノートのサイドピークと同じく、
// 右パネルは本体＝全画面の持ち物）。ピークは「ここにある」と知らせて、そこへ飛ばすだけ。
//
// 出す条件:
// - メモ: 呼び出し側が渡したときだけ（0 件でも薄く出す。その場で書けるため）
// - AI に質問: AI が使えて、中身を読んでいる素材（PDF・文書・置き場でない URL）。
//   会話があれば「AI との会話 n」、無ければ薄い「AI に質問」
// - 画像の文字: 読み取った文字があるときだけ（無いときは自動の読み取りに任せる）

import { Bot, ScanText } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../../i18n";
import type { MediaIndexEntry } from "./media-index";
import type { MaterialFullTab } from "./MaterialFullView";
import { PeekShortcutPill } from "./PeekShortcutPill";
import { useAssetChatCount } from "./use-asset-chat-count";
import { useMaterialOcrText } from "./use-material-ocr-text";
import { isPlaceUrl } from "../linked-files/link-url";

export type MaterialPeekShortcutsProps = {
  entry: MediaIndexEntry;
  /** 全画面をその面で開く。無いとき（全画面へ昇格できない素材）は、メモの印だけを出す */
  onOpenFullAt?: (tab: MaterialFullTab) => void;
  /** AI が使えるか（使えないときは「AI に質問」を出さない。全画面にもその面が無いため） */
  aiAvailable?: boolean;
  /** メモの印（AssetMemoButton の labelled）。列の先頭に置く */
  memo?: ReactNode;
};

/** 「AI に質問」が使える素材か（全画面の右レールの条件と揃える） */
export function canAskAiAboutMaterial(entry: Pick<MediaIndexEntry, "type" | "url">): boolean {
  return (
    entry.type === "pdf" ||
    entry.type === "document" ||
    (entry.type === "url" && !isPlaceUrl(entry.url))
  );
}

export function MaterialPeekShortcuts({ entry, onOpenFullAt, aiAvailable = false, memo }: MaterialPeekShortcutsProps) {
  const t = useT();
  const showAi = Boolean(onOpenFullAt) && aiAvailable && canAskAiAboutMaterial(entry);
  const chatCount = useAssetChatCount(entry.fileId, showAi);
  const [foundOcrText] = useMaterialOcrText(entry);
  const ocrText = onOpenFullAt ? foundOcrText : null;

  if (!memo && !showAi && !ocrText) return null;

  return (
    <div
      data-material-peek-shortcuts
      className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-border bg-background shrink-0"
    >
      {memo}
      {showAi && (
        <PeekShortcutPill
          icon={<Bot size={13} aria-hidden />}
          label={chatCount > 0 ? t("asset.peekShortcut.chats", { count: String(chatCount) }) : t("asset.askAi")}
          empty={chatCount === 0}
          tooltip={t("asset.peekShortcut.usage")}
          onClick={() => onOpenFullAt?.("chat")}
          testId="chat"
        />
      )}
      {ocrText && (
        <PeekShortcutPill
          icon={<ScanText size={13} aria-hidden />}
          label={t("asset.metaTextInImage")}
          tooltip={t("asset.peekShortcut.usage")}
          onClick={() => onOpenFullAt?.("metadata")}
          testId="ocr"
        />
      )}
    </div>
  );
}
