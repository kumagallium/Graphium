import type { Meta, StoryObj } from "@storybook/react-vite";
import { WelcomeContent } from "./WelcomeContent";

// 初めて開いたときの「ようこそ」。枠は WelcomeDialog と同じ幅・余白にそろえる
const meta = {
  title: "Molecules/WelcomeContent",
  component: WelcomeContent,
  decorators: [
    (Story) => (
      <div className="flex justify-center bg-black/40 p-8">
        <div className="max-w-md w-full bg-background border border-border rounded-xl shadow-lg p-6 space-y-4">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    storage: "folder",
    rootPath: "/Users/ken/Documents/Graphium",
    defaultRoot: "/Users/ken/Documents/Graphium",
    onChoose: () => {},
    onStart: () => {},
  },
} satisfies Meta<typeof WelcomeContent>;
export default meta;
type Story = StoryObj<typeof meta>;

/** デスクトップ版・iPad: 保存先をその場で選べる */
export const Folder: Story = {};
/** 保存先を変えた（デスクトップ版は開き直して始める） */
export const FolderChanged: Story = {
  args: { rootPath: "/Users/ken/Library/CloudStorage/GoogleDrive/Graphium", reopens: true },
};
/** 選べないフォルダだった */
export const FolderRefused: Story = {
  args: { chooseError: "このフォルダは共有フォルダとして使われています。保存先には別のフォルダを選んでください。" },
};
export const Browser: Story = { args: { storage: "browser", rootPath: null } };
export const Server: Story = { args: { storage: "server", rootPath: null } };
