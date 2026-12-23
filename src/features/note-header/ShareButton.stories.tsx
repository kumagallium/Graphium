// ノート右上の「共有」アイコン。状態ごとの見た目と、ノートの帯に並べた姿。
import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { MoreHorizontal } from "lucide-react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { CopyLinkButton } from "./CopyLinkButton";
import { ShareButton, type ShareButtonState } from "./ShareButton";
import "../../app.css";

const FOLDERS = [
  { root: "/nas/bakery", name: "パン工房チーム" },
  { root: "/nas/all", name: "店舗全体" },
];
const noop = () => {};

/** ノートの帯に並べた姿。押すと状態が進む（共有する → 共有済み） */
function HeaderDemo({ initial, folderCount = 1, disabledReason }: { initial: ShareButtonState; folderCount?: number; disabledReason?: string }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      setState("shared");
    }, 700);
  };
  return (
    <div className="flex items-center gap-3 border-b border-border bg-background px-4 py-2 w-[44rem]">
      <div className="flex-1 truncate text-sm font-medium text-muted-foreground">低温発酵の食パン 試作 3</div>
      <span className="text-[10px] text-muted-foreground">保存済み</span>
      <ShareButton
        state={state}
        busy={busy}
        folders={FOLDERS.slice(0, folderCount)}
        folderRoot={FOLDERS[0].root}
        hint={t("share.privateHistoryExcludedHint")}
        disabledReason={disabledReason}
        onShare={run}
        onUpdate={run}
        onCopyCitation={noop}
        onOpenShared={noop}
        t={t}
      />
      <CopyLinkButton onCopy={noop} t={t} />
      <button aria-label="メニュー" className="p-1.5 rounded-md text-muted-foreground">
        <MoreHorizontal size={16} />
      </button>
    </div>
  );
}

const meta: Meta<typeof HeaderDemo> = {
  title: "Molecules/ShareButton",
  component: HeaderDemo,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <div style={{ minHeight: 240 }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof HeaderDemo>;

/** 未共有。押すと共有先が出て、「共有する」で確定する */
export const PrivateConfirm: Story = { name: "未共有", args: { initial: "private" } };
/** 共有フォルダが 2 つ以上なら、その場で選ぶ */
export const PrivateChooseFolder: Story = { name: "未共有（共有先を選ぶ）", args: { initial: "private", folderCount: 2 } };
/** 共有済み。押すと共有先と引用リンク */
export const Shared: Story = { name: "共有済み", args: { initial: "shared" } };
/** 共有したあとに変更あり。押すと更新する */
export const Changed: Story = { name: "共有後に変更あり", args: { initial: "changed" } };
/** 名前とメールが未登録などで、まだ共有できない。理由はヒントに出す */
export const Disabled: Story = {
  name: "まだ共有できない",
  args: { initial: "private", disabledReason: "先に「設定 → 共有」で名前とメールを登録してください。" },
};
