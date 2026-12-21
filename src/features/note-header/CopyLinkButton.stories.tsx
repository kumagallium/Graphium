// ノート右上の「リンクをコピー」アイコン。押すと 1 秒ほどチェックに変わる。
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { CopyLinkButton } from "./CopyLinkButton";
import "../../app.css";

const meta: Meta<typeof CopyLinkButton> = {
  title: "Molecules/CopyLinkButton",
  component: CopyLinkButton,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: "ノートのヘッダー右上、「…」のすぐ左に置くアイコンのボタン。押すとリンクをコピーし、1 秒ほどチェックの印になる。",
      },
    },
  },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "flex-start", padding: 16, background: "var(--paper-2)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof CopyLinkButton>;

/** ふつうの状態。押すとチェックの印に変わって戻る */
export const Default: Story = {
  name: "ふつう",
  args: { onCopy: () => {}, t },
};
