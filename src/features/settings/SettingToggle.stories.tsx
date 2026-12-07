// 機能のオン・オフ 1 行のストーリー。
// 説明を畳んだとき、トグルの名前と 1 行だけで判断できるかを見る。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { SettingToggle } from "./SettingToggle";

const meta = {
  title: "Molecules/SettingToggle",
  component: SettingToggle,
  parameters: { layout: "padded" },
} satisfies Meta<typeof SettingToggle>;

export default meta;
type Story = StoryObj<typeof meta>;

function Harness(props: { label: string; summary: string; details: string; initial?: boolean }) {
  const [on, setOn] = useState(props.initial ?? false);
  return (
    <SettingToggle
      checked={on}
      onChange={() => setOn((v) => !v)}
      label={props.label}
      summary={props.summary}
      details={<p>{props.details}</p>}
    />
  );
}

/** AI タブの「世界照合を使う」。実際の文言で組んである。 */
export const WorldGrounding: Story = {
  args: { checked: false, onChange: () => {}, label: "" },
  render: () => (
    <Harness
      label="世界照合を使う"
      summary="書いたことが世の中で知られていることと合うかを確かめます。"
      details="世界照合は、Wikipedia と OpenAlex を調べて判定します。Web 検索の MCP をつないでいれば、その結果も使います。オフにすると、照合のボタンと列が隠れます。照合済みの結果は残ります。"
    />
  ),
};

/** 説明が長い設定ほど効く。既定オフのものはその旨を要約に入れる。 */
export const AutoGrounding: Story = {
  args: { checked: false, onChange: () => {}, label: "" },
  render: () => (
    <Harness
      label="自動で世界照合する"
      summary="新しくできた洞察・知見を、裏で 1 件ずつ自動で照合します（既定はオフ）。"
      details="まず KB を見て、未登録の主張だけモデル判定するので、使うほど KB が育ち照合は速く・安くなります。同じ世界事実に接続した洞察どうしが自動でつながります。"
    />
  ),
};

/** オンのときだけ出る設定を下にぶら下げた形。 */
export const WithNestedControl: Story = {
  args: { checked: true, onChange: () => {}, label: "" },
  render: () => {
    return (
      <SettingToggle
        checked
        onChange={() => {}}
        label="洞察を使う"
        summary="ノートをまたいで繰り返し出てくる型を見つけます。"
        details={<p>洞察は賢いモデルほど質が上がります。オフにすると、サイドバーと一覧から隠れます。作成済みの洞察は残ります。</p>}
      >
        <p className="text-xs text-muted-foreground">（オンのときだけ出る設定がここに入る）</p>
      </SettingToggle>
    );
  },
};

/**
 * モデルの編集の「画像を読める」。初めは名前から推し量った値（Gemma 4 なら オン）。
 * 置き先（設定 → AI → モデルの編集カード）に入った姿は InModelEditCard で見る。
 */
export const ModelVision: Story = {
  args: { checked: false, onChange: () => {}, label: "" },
  render: () => (
    <VisionHarness initial />
  ),
};

function VisionHarness({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <SettingToggle
      checked={on}
      onChange={() => setOn((v) => !v)}
      label="画像を読める"
      summary="写真や図を AI に見せる機能（チャットの画像・紙の書き込み）で使います。初めはモデルの名前から推し量った値です"
    />
  );
}

/**
 * 置き先の画面に入った姿: 設定 → AI のモデルの編集カード（modal.tsx の編集フォームと同じ並び・クラス）。
 * 単価の下、保存ボタンの上に置く
 */
export const InModelEditCard: Story = {
  args: { checked: false, onChange: () => {}, label: "" },
  parameters: { layout: "padded" },
  render: () => (
    <div className="max-w-xl">
      <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2">
        <div>
          <label className="text-xs font-medium text-foreground mb-2 block">表示名</label>
          <input className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm" defaultValue="Gemma 4 31B" />
        </div>
        <div>
          <label className="text-xs font-medium text-foreground mb-2 block">API Base URL</label>
          <input className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm" defaultValue="https://api.example.com/v1" />
        </div>
        <div>
          <label className="text-xs font-medium text-foreground mb-2 block">API キー</label>
          <input type="password" className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm" placeholder="変更しない場合は空欄" />
        </div>
        <div>
          <label className="text-xs font-medium text-foreground mb-2 block">
            単価<span className="text-muted-foreground font-normal ml-1">(USD / 1M tokens, 任意)</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input className="rounded-md border border-border bg-background px-3 py-1.5 text-sm" placeholder="入力" />
            <input className="rounded-md border border-border bg-background px-3 py-1.5 text-sm" placeholder="出力" />
          </div>
        </div>
        <VisionHarness initial />
        <div className="flex gap-2 justify-end">
          <button className="text-xs text-muted-foreground px-2 py-1">キャンセル</button>
          <button className="rounded-md bg-primary px-3 py-1 text-xs text-primary-foreground">保存</button>
        </div>
      </div>
    </div>
  ),
};
