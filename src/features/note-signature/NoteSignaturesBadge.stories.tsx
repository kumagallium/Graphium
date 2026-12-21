// NoteSignaturesBadge — ノートの見出しの行に出す「署名 N」。
// 署名後に変更があれば注意の色にする。0 件なら何も出さない。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { NoteSignaturesBadge } from "./NoteSignaturesBadge";
import "../../app.css";

const meta: Meta<typeof NoteSignaturesBadge> = {
  title: "NoteSignature/NoteSignaturesBadge",
  component: NoteSignaturesBadge,
  parameters: { layout: "centered" },
  args: { count: 2, changed: false, onClick: () => console.log("[storybook] open signatures") },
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
type Story = StoryObj<typeof NoteSignaturesBadge>;

export const Unchanged: Story = {};
export const ChangedSinceSigning: Story = { args: { changed: true } };
export const None: Story = { args: { count: 0 } };
