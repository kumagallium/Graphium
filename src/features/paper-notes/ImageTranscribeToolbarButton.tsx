// 画像を選んだときの書式ツールバーに出る「テキストにする」ボタン。
//
// 押すと、その画像を AI が読み、書き起こしを確かめる画面が開く。入れると画像のすぐ下に
// ブロックが入り、画像は畳まれる。画像の選択は外す（残すと書式ツールバーが画面の上に浮いたままになる）。

import { TextCursorInput } from "lucide-react";
import { useT } from "../../i18n";
import { deselectImageNode } from "../../blocks/image-peek";
import { openImageTranscribe, type ImageTranscribeSource } from "./image-transcribe";

type Props = {
  editor: any;
  source: ImageTranscribeSource;
};

export function ImageTranscribeToolbarButton({ editor, source }: Props) {
  const t = useT();
  const label = t("paperNotes.imageToText");
  return (
    <button
      onClick={() => {
        if (openImageTranscribe(editor, source)) deselectImageNode(editor);
      }}
      data-tooltip={label}
      aria-label={label}
      // サイズ・角丸は同じツールバーに並ぶ BlockNote 標準ボタン（36px 角・rounded-md）に合わせる
      className="bn-button inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10"
      data-test="imageTranscribeButton"
    >
      <TextCursorInput size={18} />
    </button>
  );
}
