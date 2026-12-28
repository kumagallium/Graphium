// 「引用について AI に聞く」ボタン群。ノートの横のチャットが空で、ノートに引用があるときだけ出す。
// 見出し 1 行 + core 3（塗り）+ aux 3（枠線）。押すとそのプロンプトで新しいチャットを始める。

import { useT } from "@/i18n";
import { CORE_VERBS, AUX_VERBS, type VerbDef } from "./verbs";

type Props = {
  /** このノートが引用している知見・洞察の件数（0 のときは何も出さない） */
  citationCount: number;
  /** 押された verb のプロンプト文を受ける */
  onPick: (prompt: string, verb: VerbDef) => void;
};

export function VerbButtons({ citationCount, onPick }: Props) {
  const t = useT();
  if (citationCount <= 0) return null;
  return (
    <div
      data-testid="chat-verb-buttons"
      className="flex flex-col items-center gap-2 px-1 pb-3"
    >
      <div style={{ fontSize: 11, color: "var(--forest)", fontFamily: "var(--mono)" }}>
        {t("aiChat.verb.title", { count: String(citationCount) })}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {CORE_VERBS.map((def) => (
          <VerbButton key={def.id} label={t(def.labelKey)} primary onClick={() => onPick(t(def.promptKey), def)} />
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {AUX_VERBS.map((def) => (
          <VerbButton key={def.id} label={t(def.labelKey)} onClick={() => onPick(t(def.promptKey), def)} />
        ))}
      </div>
    </div>
  );
}

function VerbButton({ label, primary, onClick }: { label: string; primary?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: "5px 10px",
        fontSize: 12.5,
        lineHeight: 1.3,
        cursor: "pointer",
        borderRadius: "var(--r-1)",
        border: `1px solid ${primary ? "var(--forest)" : "var(--rule)"}`,
        background: primary ? "var(--forest)" : "transparent",
        color: primary ? "var(--paper)" : "var(--ink-2)",
        fontFamily: "inherit",
      }}
    >
      {label}
    </button>
  );
}
