// 書式ツールバーの「…」。帯に並べきれない操作を、名前つきの一覧にして入れる。
//
// 中身は帯に並ぶのと同じボタンをそのまま受け取る。出す条件・押したときの動き・キャプションなどの
// 小窓は、元のボタンが持っているものを使う。ボタンの右に出す名前は、読み上げ名（aria-label）を
// app.css（.gph-toolbar-more）が描く。

import { useComponentsContext, usePortalElement } from "@blocknote/react";
import { MoreHorizontal } from "lucide-react";
import { useState, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { useT } from "../i18n";

/** 画像を選んだとき「…」に入れる標準ボタン（この順に並べる） */
const ALIGN_KEYS = ["textAlignLeftButton", "textAlignCenterButton", "textAlignRightButton"];
const NAME_KEYS = ["fileCaptionButton", "fileRenameButton"];
const FILE_KEYS = ["replaceFileButton", "filePreviewButton", "fileDownloadButton"];
const DELETE_KEYS = ["fileDeleteButton"];

export function ImageToolbarMoreMenu({
  items,
  children,
}: {
  /** 標準アイテム列（差し替え済み） */
  items: ReactElement[];
  /** 名前を変えるボタンの下に足すもの */
  children?: ReactNode;
}) {
  const t = useT();
  const Components = useComponentsContext()!;
  const portalElement = usePortalElement();
  const [open, setOpen] = useState(false);
  const pick = (keys: string[]) =>
    keys.map((key) => items.find((item) => item.key === key)).filter((item) => item !== undefined);

  // 押したら閉じる。小窓を開くボタンと、続けて押す配置のボタンでは閉じない。
  // 小窓の中のクリックも React の木を伝って届くので、この一覧の中のボタンだけを見る
  const closeAfterAction = (e: MouseEvent<HTMLDivElement>) => {
    const button = (e.target as Element).closest("button");
    if (!button || !e.currentTarget.contains(button)) return;
    if (button.hasAttribute("aria-haspopup") || button.closest("[data-align-row]")) return;
    setOpen(false);
  };

  return (
    <Components.Generic.Popover.Root open={open} onOpenChange={setOpen} portalElement={portalElement}>
      <Components.Generic.Popover.Trigger>
        <Components.FormattingToolbar.Button
          className="bn-button"
          label={t("bulk.more")}
          mainTooltip={t("bulk.more")}
          icon={<MoreHorizontal size={18} />}
        />
      </Components.Generic.Popover.Trigger>
      <Components.Generic.Popover.Content className="bn-popover-content" variant="form-popover">
        <div className="gph-toolbar-more" data-test="toolbarMore" onClick={closeAfterAction}>
          <div data-align-row>{pick(ALIGN_KEYS)}</div>
          {pick(NAME_KEYS)}
          {children}
          {pick(FILE_KEYS)}
          <div data-delete-row>{pick(DELETE_KEYS)}</div>
        </div>
      </Components.Generic.Popover.Content>
    </Components.Generic.Popover.Root>
  );
}
