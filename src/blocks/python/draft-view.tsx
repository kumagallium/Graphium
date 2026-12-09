// AI の下書きを出している Python ブロックの差分表示
//
// 今のコードとの差分（行単位・変わった行の前後だけ）を React のテキストで描く（HTML にしない）。
// 「これにする」で初めて props.code が変わる。確定しても実行はしない（実行は利用者が「実行」を押す）。
// 「やめる」は下書きを捨てるだけ。

import { Check } from "lucide-react";
import { useMemo } from "react";
import { capShown, diffLines, foldDiff, hasHiddenChars, visibleHiddenChars } from "../../features/python-block/line-diff";
import { t, useLocaleSubscription } from "../../i18n";
import { clearPythonDraft, type PythonDraft } from "./draft";

export function PythonDraftView({
  currentCode,
  draft,
  onUse,
  onDiscard,
}: {
  currentCode: string;
  draft: PythonDraft;
  /** 確定（呼び出し側が props.code を書き、下書きを消す） */
  onUse: () => void;
  onDiscard: () => void;
}) {
  useLocaleSubscription();
  const { shown, omitted } = useMemo(() => capShown(foldDiff(diffLines(currentCode, draft.code))), [currentCode, draft.code]);
  const hidden = useMemo(() => hasHiddenChars(draft.code), [draft.code]);
  return (
    <div style={styles.box} data-test="python-draft">
      <div style={styles.head}>
        <span style={styles.label}>{t("python.draft.label")}</span>
        <span style={styles.buttons}>
          <button type="button" onClick={onUse} style={styles.use} data-test="python-draft-use">
            <Check size={10} strokeWidth={2} /> {t("python.draft.use")}
          </button>
          <button type="button" onClick={onDiscard} style={styles.quiet} data-test="python-draft-discard">
            {t("python.draft.discard")}
          </button>
        </span>
      </div>
      {hidden && (
        <div style={styles.warn} role="note" data-test="python-draft-hidden">{t("python.draft.hidden")}</div>
      )}
      {shown.length === 0 ? (
        <div style={styles.note}>{t("python.draft.same")}</div>
      ) : (
        <pre style={styles.diff} data-test="python-draft-diff">
          {shown.map((l, i) =>
            l === null ? (
              <div key={i} style={styles.skip}>…</div>
            ) : (
              <div key={i} style={l.kind === "add" ? styles.add : l.kind === "del" ? styles.del : undefined} data-diff={l.kind}>
                {l.kind === "add" ? "+ " : l.kind === "del" ? "- " : "  "}
                {visibleHiddenChars(l.text.length > MAX_LINE_CHARS ? l.text.slice(0, MAX_LINE_CHARS) + "…" : l.text)}
              </div>
            ),
          )}
          {omitted > 0 && <div style={styles.skip} data-test="python-draft-more">{t("python.draft.more", { n: String(omitted) })}</div>}
        </pre>
      )}
      <div style={styles.note}>{t("python.draft.notRun")}</div>
    </div>
  );
}

export { clearPythonDraft };

/** 1 行の表示の上限（文字数。長い 1 行で枠が重くならないように） */
const MAX_LINE_CHARS = 1000;

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const styles: Record<string, React.CSSProperties> = {
  box: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: "8px 10px",
    borderRadius: 6,
    background: "var(--color-card)",
    border: "1px solid var(--color-primary)",
  },
  head: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12 },
  label: { color: "var(--color-primary)" },
  buttons: { display: "inline-flex", alignItems: "center", gap: 6 },
  use: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 8px",
    fontSize: 11,
    borderRadius: 9999,
    border: "1px solid var(--color-primary)",
    background: "var(--color-muted)",
    color: "var(--color-primary)",
    cursor: "pointer",
  },
  quiet: {
    padding: "2px 8px",
    fontSize: 11,
    borderRadius: 9999,
    border: "1px solid var(--color-border)",
    background: "transparent",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  diff: {
    margin: 0,
    maxHeight: 280,
    overflow: "auto",
    fontFamily: MONO,
    fontSize: 12,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    color: "var(--color-foreground)",
  },
  add: { background: "rgba(34, 197, 94, 0.14)" },
  del: { background: "rgba(239, 68, 68, 0.14)", color: "var(--color-muted-foreground)" },
  skip: { color: "var(--color-muted-foreground)" },
  note: { fontSize: 12, color: "var(--color-muted-foreground)" },
  warn: { fontSize: 12, color: "var(--color-error)" },
};
