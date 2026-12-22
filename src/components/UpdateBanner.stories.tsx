import { useEffect } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { UpdateBanner } from "./UpdateBanner";
import type { ManualUpdateDetail, UpdateAvailableDetail, UpdateReadyDetail } from "../lib/updater";

// UpdateBanner は CustomEvent 駆動なので、ストーリー側でイベントを発火して表示させる
function BannerWithUpdate({
  version,
  install,
  security = false,
}: {
  version: string;
  install: UpdateAvailableDetail["install"];
  security?: boolean;
}) {
  useEffect(() => {
    const detail: UpdateAvailableDetail = { version, security, install };
    // マウント直後だとリスナー登録前に発火し得るため 1 tick 遅らせる
    const id = setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("graphium-update-available", { detail }),
      );
    }, 0);
    return () => clearTimeout(id);
  }, [version, security, install]);
  return <UpdateBanner />;
}

// 手動案内（自動更新のチェックが通らなかったとき）用
function BannerWithManual({
  version,
  security,
}: {
  version: string;
  security: boolean;
}) {
  useEffect(() => {
    const detail: ManualUpdateDetail = {
      version,
      security,
      error: {
        key: "updater.errorNetwork",
        raw: "error decoding response body",
        offerManualDownload: true,
      },
    };
    const id = setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("graphium-update-manual", { detail }),
      );
    }, 0);
    return () => clearTimeout(id);
  }, [version, security]);
  return <UpdateBanner />;
}

const meta: Meta<typeof UpdateBanner> = {
  title: "Components/UpdateBanner",
  component: UpdateBanner,
  parameters: { layout: "fullscreen" },
};

export default meta;
type Story = StoryObj<typeof UpdateBanner>;

// 更新あり: 「更新を確認」(枠線) と「再起動して更新」(塗り) の 2 ボタン構成
export const UpdateAvailable: Story = {
  render: () => (
    <BannerWithUpdate version="0.29.0" install={() => new Promise(() => {})} />
  ),
};

// ダウンロード進捗中: onProgress に継続的に進捗を流し、百分率表示を確認する
export const Downloading: Story = {
  render: () => (
    <BannerWithUpdate
      version="0.29.0"
      install={(onProgress) =>
        new Promise(() => {
          let downloaded = 0;
          const total = 42 * 1024 * 1024;
          onProgress({ phase: "downloading", downloaded, total });
          setInterval(() => {
            downloaded = Math.min(downloaded + 4 * 1024 * 1024, total);
            onProgress({ phase: "downloading", downloaded, total });
          }, 800);
        })
      }
    />
  ),
};

// エラー表示: install が reject し、バナー内にエラーメッセージが出ることを確認する
export const InstallError: Story = {
  render: () => (
    <BannerWithUpdate
      version="0.29.0"
      install={() =>
        Promise.reject(
          new Error(
            "error sending request for url (https://github.com/kumagallium/graphium/releases/download/v0.29.0/graphium_0.29.0_x64-setup.nsis.zip): error trying to connect: tcp connect error: Connection timed out (os error 60)",
          ),
        )
      }
    />
  ),
};

// マニュアルの図: 現行に近い版番号で「更新あり」を見せる（scripts/manual-screenshots-storybook-extra.mjs）
export const ManualEnglish: Story = {
  name: "Manual (English, bread world)",
  render: () => (
    <BannerWithUpdate version="0.109.0" install={() => new Promise(() => {})} />
  ),
};

// マニュアルの図: セキュリティの修正を含む更新（scripts/manual-screenshots-storybook-extra.mjs）
export const ManualEnglishSecurity: Story = {
  name: "Manual (English, security fix)",
  render: () => (
    <BannerWithUpdate version="0.109.0" security install={() => new Promise(() => {})} />
  ),
};

// セキュリティ修正を含む更新（自動更新できる）: 文言が変わり「修正の内容」リンクが付く。色は変えない
export const SecurityUpdate: Story = {
  render: () => (
    <BannerWithUpdate
      version="0.177.5"
      security
      install={() => new Promise(() => {})}
    />
  ),
};

// セキュリティ修正を含む更新（手動案内）
export const SecurityUpdateManual: Story = {
  render: () => <BannerWithManual version="0.177.5" security />,
};

// 裏で取得済み: 次の起動で入れ替わる。いま再起動もでき、閉じることもできる
function BannerReady({ version, security = false }: { version: string; security?: boolean }) {
  useEffect(() => {
    const detail: UpdateReadyDetail = { version, security, restart: () => new Promise(() => {}) };
    const id = setTimeout(() => {
      window.dispatchEvent(new CustomEvent("graphium-update-ready", { detail }));
    }, 0);
    return () => clearTimeout(id);
  }, [version, security]);
  return <UpdateBanner />;
}

export const Ready: Story = {
  render: () => <BannerReady version="0.226.0" />,
};

export const ReadySecurity: Story = {
  render: () => <BannerReady version="0.226.0" security />,
};
