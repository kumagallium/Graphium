// 画像を選んだときの書式ツールバーに出る「注釈を描く / 注釈を直す」ボタン。
//
// 押すと、その画像の注釈の編集に入る（編集中のブロックはストアが持ち、層が描く）。
// 画像の選択は外す — 残すと書式ツールバーが注釈のツールバーの上に重なって浮いたままになる
// （画像のピークボタンと同じ扱い）。

import { PenLine } from "lucide-react";
import { useT } from "../../i18n";
import { deselectImageNode } from "../../blocks/image-peek";
import { useImageAnnotationStore } from "./store";

type Props = {
  blockId: string;
  /** 選択を外すエディタ */
  editor: any;
};

export function ImageAnnotationToolbarButton({ blockId, editor }: Props) {
  const t = useT();
  const store = useImageAnnotationStore();
  const hasAnnotations = (store.annotations.get(blockId)?.length ?? 0) > 0;
  const label = hasAnnotations ? t("imageAnnotations.edit") : t("imageAnnotations.draw");

  return (
    <button
      onClick={() => {
        store.setEditingBlockId(blockId);
        deselectImageNode(editor);
      }}
      data-tooltip={label}
      aria-label={label}
      // サイズ・角丸は同じツールバーに並ぶ BlockNote 標準ボタン（36px 角・rounded-md）に合わせる。
      // 色は OCR ボタンの「読み取り済み」と同じ緑（注釈が既にあるとき）
      className={[
        "bn-button inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors",
        hasAnnotations
          ? "text-[var(--color-label-entity)] hover:bg-[rgba(75,122,82,0.12)]"
          : "text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10",
      ].join(" ")}
      data-test="imageAnnotationButton"
    >
      <PenLine size={18} />
    </button>
  );
}
