// 機能の見出しの中に置く「この機能で使うモデル」の欄。
//
// 設定 → AI は、すでに機能の見出し（チャット・音声ノート・ナレッジ）で分かれている。
// モデルの選び方もそれにそろえる: 基本のモデルを 1 つ決め、変えたい機能だけ、その見出しの中で選ぶ。
// 空欄はいつも「基本のモデルと同じ」。空欄の行き先を 1 本にして、どのモデルで動くかを欄だけで読めるようにする
// （段で選ぶ形は、測定 2 回でモデルの差と合わなかった。2026-11-14・2026-12-23）。
//
// 見た目だけの部品。状態は持たない。

import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { SettingSection } from "./SettingSection";

export type FeatureModelPickerProps = {
  /** 欄の名前（例: ナレッジ化のモデル） */
  title: string;
  /** この欄のモデルで動く機能（常に見える 1 行） */
  summary: ReactNode;
  /** 「くわしく」で開く補足 */
  details?: ReactNode;
  /** 選んでいるモデル（空 = 基本のモデルと同じ） */
  value: string;
  /** 空欄の選択肢の文言（例: 基本のモデルと同じ（gemma-4-31B-it）） */
  sameAsBaseLabel: string;
  /** 選んでいる名前が一覧に無いとき（改名・削除のあと）に、その名前の選択肢に出す文言 */
  missingLabel?: string;
  /** 登録しているモデルの表示名 */
  modelNames: readonly string[];
  onChange: (name: string) => void;
  disabled?: boolean;
};

export function FeatureModelPicker({
  title,
  summary,
  details,
  value,
  sameAsBaseLabel,
  missingLabel,
  modelNames,
  onChange,
  disabled,
}: FeatureModelPickerProps) {
  return (
    <SettingSection title={title} summary={summary} details={details}>
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-label={title}
          className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground transition-colors focus:border-primary focus:outline-none disabled:opacity-50"
        >
          <option value="">{sameAsBaseLabel}</option>
          {missingLabel && <option value={value}>{missingLabel}</option>}
          {modelNames.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </div>
    </SettingSection>
  );
}
