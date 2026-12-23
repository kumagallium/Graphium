// ダークモードの見本。色の変数（app.css の :root[data-theme="dark"]）だけで組み、
// 部品単位で明暗を見比べて合意を取るためのもの。画面全体への展開はこの合意のあと。
import type { ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

const meta: Meta = {
  title: "Proposal/ダークモード",
  parameters: { layout: "fullscreen" },
};
export default meta;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

// 変数名は組み立てずに書く（Tailwind は、ソースに現れない @theme の変数を出力しない）
const LABELS = [
  ["手順", "var(--color-label-activity)", "var(--color-label-activity-bg)"],
  ["材料", "var(--color-label-entity)", "var(--color-label-entity-bg)"],
  ["道具", "var(--color-label-parameter)", "var(--color-label-parameter-bg)"],
  ["試料", "var(--color-label-sample)", "var(--color-label-sample-bg)"],
  ["結果", "var(--color-label-result)", "var(--color-label-result-bg)"],
] as const;

function Sheet() {
  return (
    <div className="flex min-h-screen flex-col gap-6 bg-background p-6 text-foreground">
      <Section title="本文">
        <h2 className="text-lg font-semibold">食パンの焼き比べ</h2>
        <p className="text-base">
          一次発酵を 60 分に延ばすと、きめが細かくなった。くわしくは
          <a className="text-primary underline" href="#link"> 前回の記録 </a>
          にある。
        </p>
        <p className="text-sm text-muted-foreground">補足の文字。更新 12 月 23 日</p>
        <p className="text-sm text-text-tertiary">入力の例やアイコンの色</p>
      </Section>

      <Section title="ボタン">
        <div className="flex flex-wrap gap-2">
          <Button>保存</Button>
          <Button variant="secondary">複製</Button>
          <Button variant="outline">閉じる</Button>
          <Button variant="ghost">あとで</Button>
          <Button variant="destructive">削除</Button>
          <Button disabled>保存</Button>
        </div>
      </Section>

      <Section title="カード・入力欄・メニュー">
        <div className="flex flex-wrap items-start gap-3">
          <div className="w-52 rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="text-sm font-semibold">強力粉 250 g</div>
            <div className="text-xs text-muted-foreground">3 件のノートで使用</div>
          </div>
          <input
            aria-label="検索"
            className="h-9 w-48 rounded-lg border border-input bg-background px-3 text-sm placeholder:text-text-tertiary"
            placeholder="ノートを検索"
          />
          <div className="w-40 rounded-lg border border-border bg-popover p-1 text-sm shadow-md">
            <div className="rounded-md bg-accent px-2 py-1.5 text-accent-foreground">名前を変える</div>
            <div className="px-2 py-1.5">フォルダへ移す</div>
          </div>
        </div>
      </Section>

      <Section title="ラベル">
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          {LABELS.map(([name, color, background]) => (
            <span
              key={name}
              className="rounded-full px-2 py-0.5"
              style={{ color, background }}
            >
              {name}
            </span>
          ))}
        </div>
      </Section>

      <Section title="お知らせ">
        <div className="flex flex-wrap gap-2">
          <Badge>標準</Badge>
          <Badge variant="secondary">控えめ</Badge>
          <Badge variant="success">完了</Badge>
          <Badge variant="info">情報</Badge>
          <Badge variant="warning">注意</Badge>
          <Badge variant="error">失敗</Badge>
        </div>
      </Section>

      <Section title="表">
        <table className="w-full max-w-md border-y-2 border-foreground text-sm">
          <thead>
            <tr className="border-b border-foreground text-left">
              <th className="py-1.5">発酵</th>
              <th>温度</th>
              <th>高さ</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border-subtle"><td className="py-1.5">40 分</td><td>28 ℃</td><td>9.1 cm</td></tr>
            <tr><td className="py-1.5">60 分</td><td>28 ℃</td><td>10.4 cm</td></tr>
          </tbody>
        </table>
      </Section>
    </div>
  );
}

/** 部品の一覧。上のツールバーの Theme で明暗を切り替える */
export const Parts: StoryObj = { name: "部品", render: () => <Sheet /> };

/** 色の変数は :root で決まるので、並べるときは枠を 2 つに分ける */
export const SideBySide: StoryObj = {
  name: "明暗を並べる",
  render: () => (
    <div className="grid h-screen grid-cols-2">
      {(["light", "dark"] as const).map((theme) => (
        <iframe
          key={theme}
          title={theme}
          className="h-full w-full border-0"
          src={`iframe.html?id=proposal-ダークモード--parts&viewMode=story&globals=theme:${theme}`}
        />
      ))}
    </div>
  ),
};
