// 声の入力・声で書くが続けられないときの小窓（取得前・取得中・完了・失敗・マイク拒否・その他）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { VoiceErrorCardView } from "./VoiceErrorCard";
import "../../app.css";

const meta: Meta<typeof VoiceErrorCardView> = {
  title: "Molecules/VoiceErrorCard",
  component: VoiceErrorCardView,
  parameters: { layout: "centered" },
  args: { kind: "model-missing", sizeMb: 574, onClose: () => {}, onDownload: () => {}, onOpenSettings: () => {} },
  decorators: [
    (Story, context) => {
      syncLocale((context.parameters.locale as "ja" | "en" | undefined) ?? "ja");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof VoiceErrorCardView>;

export const BeforeDownload: Story = { name: "取得前" };
export const Downloading: Story = { name: "取得中", args: { phase: "downloading", percent: 42 } };
export const Done: Story = { name: "完了", args: { phase: "done" } };
export const DownloadFailed: Story = { name: "失敗", args: { phase: "failed" } };
export const MicDenied: Story = { name: "マイク拒否", args: { kind: "mic-denied" } };
export const NoSpeech: Story = { name: "その他（声が聞こえない）", args: { kind: "no-speech" } };
export const NoDevice: Story = { name: "その他（マイクが無い）", args: { kind: "no-device" } };
export const English: Story = { name: "英語（取得前）", parameters: { locale: "en" } };
