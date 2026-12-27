// 空ノート用の始め方チップ
// UX Audit #04 に基づく「段階的開示」のうち、もっとも軽量な inline 版。
// BlockNote 編集面の下にさりげなく並ぶ chip 列として表示する。
// 並べるのは押すと何かが起きるものだけ（@ と / の使い方は本文の入力欄が案内する）。
//
// 表示条件は呼び出し側が `visible` prop で決める（本コンポーネントは純粋な見た目）:
// - 新規作成直後の空ノート
// - 既存ノートを開いた直後でも、本文が空で一度も編集されていないとき
// Wiki / Skill / AI 派生ドキュメントなど「システム生成で空のはずがない」場合は
// 呼び出し側で `visible={false}` を渡す。

import type { ReactNode } from "react";
import { Bot, FolderInput, Workflow } from "lucide-react";
import { useT } from "@/i18n";
import { formatShortcut } from "@/lib/shortcut-label";

type EmptyNoteGuideProps = {
  visible: boolean;
  /** 「AI に頼む」チップを押したときのハンドラ（ノートの右パネルのチャットを開く） */
  onAskAi?: () => void;
  /** 「⌘K 検索」チップを押したときのハンドラ（検索の箱を開く） */
  onOpenSearch?: () => void;
  /** AI が使えるか（バックエンド到達 + モデル登録済み）。false なら「AI に頼む」を出さない */
  aiEnabled?: boolean;
  /** 投入口（既存資料の一括持ち込み）チップを押したときのハンドラ。未指定なら intake チップ自体を出さない */
  onOpenIntake?: () => void;
  /** 「ステップを書く」チップを押したときのハンドラ（ステップを 1 つ挿す）。未指定ならチップを出さない */
  onRecordStep?: () => void;
  /** チップの下に続けて出すもの（見本の縮小図）。案内と同じ条件で消える */
  children?: ReactNode;
};

type Chip = {
  key: "step" | "intake" | "ask" | "search";
  /** 表示キー。⌘K は OS に合わせて Ctrl+K に変わるので、チップ一覧は描画時に組み立てる */
  display: ReactNode;
  labelI18nKey: string;
  descI18nKey: string;
  onClick: (() => void) | undefined;
};

export function EmptyNoteGuide({ visible, onAskAi, onOpenSearch, aiEnabled = true, onOpenIntake, onRecordStep, children }: EmptyNoteGuideProps) {
  const t = useT();

  if (!visible) return null;

  const chips: Chip[] = [
    {
      key: "intake",
      display: <FolderInput size={14} />,
      labelI18nKey: "onboarding.chip.intake.label",
      descI18nKey: "onboarding.chip.intake.desc",
      onClick: onOpenIntake,
    },
    {
      key: "step",
      // 「/」のステップと同じアイコン
      display: <Workflow size={14} />,
      labelI18nKey: "onboarding.chip.step.label",
      descI18nKey: "onboarding.chip.step.desc",
      onClick: onRecordStep,
    },
    {
      key: "ask",
      // 右パネルのチャットのタブと同じアイコン
      display: <Bot size={14} />,
      labelI18nKey: "onboarding.chip.ask.label",
      descI18nKey: "onboarding.chip.ask.desc",
      // AI が使えない（モデル未登録等）なら予示しない
      onClick: aiEnabled ? onAskAi : undefined,
    },
    {
      key: "search",
      display: formatShortcut(["mod", "K"]),
      labelI18nKey: "onboarding.chip.search.label",
      descI18nKey: "onboarding.chip.search.desc",
      onClick: onOpenSearch,
    },
  ];
  // 押せないチップは出さない
  const visibleChips = chips.filter((c) => c.onClick);

  return (
    <>
    <div
      role="note"
      aria-label={t("onboarding.guide.aria")}
      style={{
        marginTop: 32,
        padding: "14px 16px",
        borderRadius: "var(--r-3)",
        border: "1px dashed var(--rule)",
        background: "var(--paper-2)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        maxWidth: 680,
      }}
    >
      <div
        style={{
          fontSize: 12,
          color: "var(--ink-3)",
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        {t("onboarding.guide.lead")}
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        {visibleChips.map((chip) => {
          // display が文字列（⌘K）のときだけ <kbd>。アイコン等の ReactNode は
          // 同じ見た目の <span> で描く（<kbd> でアイコンを包まない）
          const displayStyle = {
            fontFamily: "ui-monospace, 'SF Mono', monospace",
            fontSize: 11,
            fontWeight: 600,
            minWidth: 22,
            textAlign: "center" as const,
            padding: "1px 5px",
            borderRadius: "var(--r-1)",
            background: "var(--paper-3)",
            color: "var(--ink)",
            lineHeight: 1.4,
          };
          return (
            <button
              key={chip.key}
              type="button"
              onClick={chip.onClick}
              data-tooltip={t(chip.descI18nKey)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 10px",
                background: "var(--paper)",
                border: "1px solid var(--rule)",
                borderRadius: "var(--r-2)",
                cursor: "pointer",
                font: "inherit",
                color: "var(--ink-2)",
                fontSize: 12,
              }}
            >
              {typeof chip.display === "string" ? (
                <kbd style={displayStyle}>{chip.display}</kbd>
              ) : (
                <span style={displayStyle}>{chip.display}</span>
              )}
              <span style={{ whiteSpace: "nowrap" }}>{t(chip.labelI18nKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
    {children}
    </>
  );
}
