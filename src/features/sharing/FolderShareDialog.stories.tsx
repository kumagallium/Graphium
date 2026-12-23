// フォルダの共有（確かめる画面と、一覧の見出しのボタン）
import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FolderInput, Plus } from "lucide-react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { FolderShareButtonView } from "./FolderShareButton";
import { FolderShareDialog, type FolderShareDialogProps } from "./FolderShareDialog";
import type { FolderShareItem } from "./folder-share-plan";
import "../../app.css";

const FOLDERS = [
  { root: "/nas/bakery", name: "パン工房チーム" },
  { root: "/nas/all", name: "店舗全体" },
];
const ITEMS: FolderShareItem[] = [
  { noteId: "n1", title: "低温発酵の食パン 試作 4", status: "new" },
  { noteId: "n2", title: "国産小麦と外国産小麦の吸水の違いを、同じ配合で焼き比べた記録", status: "new", subfolder: "小麦" },
  { noteId: "n3", title: "仕入れ先との相談メモ", status: "new" },
  { noteId: "n4", title: "低温発酵の食パン 試作 3", status: "changed", sharedId: "s4" },
  { noteId: "n5", title: "塩の量と膨らみ", status: "changed", sharedId: "s5" },
  { noteId: "n6", title: "酵母の起こし方", status: "current", sharedId: "s6" },
  { noteId: "n7", title: "窯の温度の記録", status: "current", sharedId: "s7" },
];
const noop = () => {};

function Demo(props: Partial<FolderShareDialogProps>) {
  return (
    <FolderShareDialog
      name="食パン"
      folders={FOLDERS.slice(0, 1)}
      initialRoot={FOLDERS[0].root}
      linked={false}
      items={ITEMS}
      skipped={[]}
      hint={t("share.privateHistoryExcludedHint")}
      onSubmit={noop}
      onForget={noop}
      onClose={noop}
      {...props}
    />
  );
}

const meta: Meta<typeof Demo> = {
  title: "Organisms/FolderShare",
  component: Demo,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof Demo>;

export const FirstTime: Story = { name: "初めて共有する" };
export const ChooseFolder: Story = { name: "共有フォルダが 2 件", args: { folders: FOLDERS } };
export const Again: Story = {
  name: "2 回目（外したノートは外したまま）",
  args: {
    folders: FOLDERS,
    linked: true,
    skipped: ["n3"],
    separateFolders: ["菓子パン"],
    otherFolderName: (item) => (item.noteId === "n5" ? "店舗全体" : null),
  },
};
export const Nothing: Story = {
  name: "新しく共有するものがない",
  args: { linked: true, items: ITEMS.filter((i) => i.status === "current") },
};
function CheckingDemo() {
  const [done, setDone] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setDone((n) => (n + 1) % 41), 100);
    return () => clearInterval(id);
  }, []);
  return <Demo items={null} progress={{ done, total: 40 }} />;
}
export const Checking: Story = { name: "調べている間", render: () => <CheckingDemo /> };

export const Header: Story = {
  name: "一覧の見出しのボタン",
  render: () => (
    <div className="space-y-3 p-4">
      {([
        [false, null],
        [true, { fresh: 2, changed: 1 }],
        [true, { fresh: 0, changed: 0 }],
      ] as const).map(([linked, pending], i) => (
        <div key={i} className="flex w-[44rem] max-w-full items-center gap-3 border-b border-border bg-background px-6 py-4 text-sm">
          <span className="flex-1 truncate">ノート › 食パン</span>
          <button className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-muted-foreground">
            <Plus size={14} />
            {t("nav.newNoteInFolder")}
          </button>
          <FolderShareButtonView linked={linked} pending={pending} onClick={noop} />
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground">
            <FolderInput size={14} />
          </span>
        </div>
      ))}
    </div>
  ),
};
