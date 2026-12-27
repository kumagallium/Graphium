// 見本への入口（ホーム・空のノート）と、見本のピークの知らせ
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import { ExampleCards } from "./ExampleCards";
import { EmptyNoteExamples, HomeExamples } from "./ExamplesIntro";
import { ExamplePeekNotice } from "./ExamplePeekNotice";
import { examplePeekId } from "./examples";

const open = (key: string) => console.log("open example", key);

const meta: Meta = {
  title: "Molecules/Examples",
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <Story />
      </LocaleProvider>
    ),
  ],
};
export default meta;
type Story = StoryObj;

export const Home: Story = { name: "記録がまだ無いホーム", render: () => <HomeExamples onOpen={open} /> };
export const EmptyNote: Story = { name: "空のノートの下", render: () => <EmptyNoteExamples onOpen={open} /> };
export const All: Story = { name: "テンプレートの画面（全部）", render: () => <ExampleCards all openKey="calc" onOpen={open} /> };
export const Narrow: Story = {
  name: "狭い幅",
  render: () => (
    <div style={{ width: 340 }}>
      <EmptyNoteExamples onOpen={open} />
    </div>
  ),
};
export const PeekNotice: Story = {
  name: "横に開いた見本の知らせ",
  render: () => <ExamplePeekNotice peekId={examplePeekId("sem-eds")} onOpenPeek={open} />,
};
