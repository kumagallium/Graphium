// SignNoteDialog — 「署名する」ダイアログ。名前・役割・手書きの欄・注意書き。
// 名前が空・線が 1 本も無いときは「署名する」を押せない。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { SignNoteDialog } from "./SignNoteDialog";
import "../../app.css";

const meta: Meta<typeof SignNoteDialog> = {
  title: "NoteSignature/SignNoteDialog",
  component: SignNoteDialog,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    defaultName: "山田 太郎",
    onClose: () => console.log("[storybook] close"),
    onSubmit: (input) => console.log("[storybook] submit", input),
  },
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
type Story = StoryObj<typeof SignNoteDialog>;

export const Playground: Story = {};
export const EmptyName: Story = { args: { defaultName: "" } };
export const Busy: Story = { args: { busy: true } };
