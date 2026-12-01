// どのアプリからでもメモ（デスクトップ版）。OS 全体のショートカットで開く小さな窓と、その設定。
// 窓には入力欄だけが出る（ノートの題や過去のメモは出さない）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { QuickMemoWindow } from "./QuickMemoWindow";
import { QuickMemoSetting } from "./QuickMemoSetting";
import { inAppAccelerator } from "./accelerator";
import type { QuickMemoInfo } from "./settings-api";

const meta: Meta = { title: "Organisms/QuickMemoWindow" };
export default meta;
type Story = StoryObj;

const Frame = ({ ok }: { ok: boolean }) => (
  <div className="w-[460px] h-[230px] overflow-hidden rounded-lg border border-border shadow-lg [&>div]:h-full">
    <QuickMemoWindow
      submit={() => new Promise((r) => setTimeout(() => r(ok), 600))}
      hide={() => {}}
    />
  </div>
);

/** 窓（保存できる） */
export const Window: Story = { render: () => <Frame ok /> };
/** 窓（保存に失敗し、書いた文が残る） */
export const WindowSaveFails: Story = { render: () => <Frame ok={false} /> };

const Setting = ({ initial, fail }: { initial: QuickMemoInfo; fail?: string }) => (
  <div className="max-w-md">
    <QuickMemoSetting
      __test={{
        get: async () => initial,
        set: async (enabled, accelerator) => {
          if (fail) throw fail;
          return { ...initial, enabled, accelerator, error: null };
        },
      }}
    />
  </div>
);

const OFF: QuickMemoInfo = { supported: true, enabled: false, accelerator: null, error: null };
/** 設定: 既定（オフ。オンにするとおすすめのキーが入る） */
export const SettingOff: Story = { render: () => <Setting initial={OFF} /> };
/** 設定: オン */
export const SettingOn: Story = {
  render: () => <Setting initial={{ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ" }} />,
};
/** 設定: アプリの中と同じキー（ほかのアプリへの影響を知らせる） */
export const SettingSameKey: Story = {
  render: () => <Setting initial={{ ...OFF, enabled: true, accelerator: inAppAccelerator() }} />,
};
/** 設定: 起動時に登録できなかった */
export const SettingRegisterFailed: Story = {
  render: () => <Setting initial={{ ...OFF, enabled: true, accelerator: "Control+Shift+KeyJ", error: "in use" }} />,
};
