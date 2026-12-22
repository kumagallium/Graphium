// ノート右上の「…」メニュー。「書き出す」「共有」は押すと開く行にまとめている。
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { NoteHeaderMenu, type NoteHeaderMenuProps } from "./NoteHeaderMenu";
import "../../app.css";

const noop = () => {};

const base: NoteHeaderMenuProps = {
  onSave: noop,
  onTakeSnapshot: noop,
  saveDisabled: false,
  onGenerateTitle: noop,
  onExportPdf: noop,
  pdfExporting: false,
  onExportMarkdown: noop,
  onExportDocx: noop,
  onExportProvJsonLd: noop,
  provExportDisabled: false,
  onTogglePlan: noop,
  onDeriveWholeNote: noop,
  onSaveAsTemplate: noop,
  onArchive: noop,
  onDelete: noop,
  onShare: noop,
  onShareTemplate: noop,
  onToggleFullWidth: noop,
  onToggleA4: noop,
  // 追加前のノート。「ナレッジに追加」はメニューの中にある（ヘッダーには出ない）
  onIngestToWiki: noop,
  knowledgeChipShown: true,
  inKnowledge: false,
  t,
};

const meta: Meta<typeof NoteHeaderMenu> = {
  title: "Molecules/NoteHeaderMenu",
  component: NoteHeaderMenu,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "ノート右上の「…」メニュー。「書き出す」と「共有」は 1 行にまとめ、押すと下に開く（最初は閉じている）。共有の中が 1 つだけのときは束ねない。ヘッダーにナレッジのチップがあるときは、メニューにナレッジの項目を出さない。",
      },
    },
  },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          {/* メニューは画面右上に出るので、右寄せの枠に置く。ボタンを押すと開く */}
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "flex-start", padding: 16, minHeight: 640, background: "var(--paper-2)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof NoteHeaderMenu>;

/** 共有の中が「チームと共有」だけなので、「共有」の行は作らずそのまま出る */
export const Plain: Story = {
  name: "ふつうのノート",
  args: { ...base, onShareTemplate: undefined },
};

/** 共有の中が複数。「共有」の行を押すと開く */
export const Shared: Story = {
  name: "共有中のノート",
  args: { ...base, isShared: true, onMoveShared: noop },
};

/** ナレッジに追加済み。ヘッダーに「ナレッジ化済み」のチップが出るので、メニューには出さない */
export const InKnowledge: Story = {
  name: "ナレッジ化済みのノート",
  args: { ...base, inKnowledge: true, onOpenKnowledge: noop },
};

/** 計画ノート。「書き出す」の中に「計画の PROV を書き出す」が増える */
export const Plan: Story = {
  name: "計画ノート",
  args: { ...base, isPlan: true, onExportPlanProv: noop },
};

/** ゴミ箱の中。復元だけ */
export const Trashed: Story = {
  name: "ゴミ箱の中",
  args: {
    ...base,
    trashed: true,
    onRestoreFromTrash: noop,
    onTakeSnapshot: undefined,
    onGenerateTitle: undefined,
    onTogglePlan: undefined,
    onDeriveWholeNote: undefined,
    onSaveAsTemplate: undefined,
    onShare: undefined,
    onShareTemplate: undefined,
    onToggleFullWidth: undefined,
    onToggleA4: undefined,
    onArchive: undefined,
    onDelete: undefined,
    onIngestToWiki: undefined,
  },
};
