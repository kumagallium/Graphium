// Python ブロックの「保存したコード」（見出しのボタンから開く）
//
// 上: 保存してあるコード。押すとノートへ写す（動かさない）
// 下: いまのコードに名前と説明を付けて保存する。同じ名前があれば置き換える
// 写すだけで、つながりは持たない（saved-code.ts の決まり）。ここは描画だけを持つ

import { useMemo, useState, type CSSProperties } from "react";
import { Trash2 } from "lucide-react";
import { t } from "../../i18n";
import type { AppDataShelfStatus } from "../../lib/app-data-shelf";
import {
  codeLineCount,
  filterSavedCode,
  findByName,
  findSameCode,
  isTooLongToSave,
  SAVED_CODE_NAME_MAX,
  SAVED_CODE_NOTE_MAX,
  type SavedPythonCode,
  type SavedPythonCodeDraft,
} from "./saved-code";

/** 絞り込みの欄を出し始める件数 */
const FILTER_FROM = 7;
/** 一度に並べる件数。これより多いときは、絞り込んで探す */
const SHOWN_MAX = 40;

export type SavedCodePanelProps = {
  saved: SavedPythonCode[];
  status: AppDataShelfStatus;
  /** いまのブロックのコード */
  code: string;
  onInsert: (item: SavedPythonCode) => void;
  /** 保存する。成否を返す */
  onSave: (draft: SavedPythonCodeDraft) => Promise<boolean>;
  onDelete: (name: string) => Promise<boolean>;
};

export function SavedCodePanel({ saved, status, code, onInsert, onSave, onDelete }: SavedCodePanelProps) {
  const [query, setQuery] = useState("");
  // 消す前に 1 回確かめる（押し間違いで消さない）
  const [armed, setArmed] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const matched = useMemo(() => filterSavedCode(saved, query), [saved, query]);
  const shown = matched.slice(0, SHOWN_MAX);
  const same = useMemo(() => findSameCode(code, saved), [code, saved]);
  const replacing = findByName(name, saved);
  const tooLong = isTooLongToSave(code);

  const save = () => {
    // 置き換えるとき、説明を書いていなければ前の説明を残す（書いてあったものを黙って消さない）
    void onSave({ name, note: note.trim() ? note : (replacing?.note ?? ""), code }).then((ok) => {
      setFailed(!ok);
      if (!ok) return;
      setName("");
      setNote("");
    });
  };

  return (
    // 入力した文字やキーを、下のエディタへ渡さない
    <div onKeyDown={(e) => e.stopPropagation()} style={styles.panel}>
      <div style={styles.scroll}>
        <div style={styles.group}>
          <div style={styles.groupLabel}>{t("python.saved.title")}</div>
          {saved.length >= FILTER_FROM && (
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("python.saved.filter")}
              aria-label={t("python.saved.filter")}
              style={{ ...styles.input, margin: "0 8px 6px" }}
            />
          )}
          {saved.length === 0 && status !== "loading" && (
            <div style={styles.empty}>{t(status === "failed" ? "savedPython.unreadable" : "python.saved.empty")}</div>
          )}
          {saved.length > 0 && shown.length === 0 && <div style={styles.empty}>{t("calc.shelf.noMatch")}</div>}
          {shown.map((item) => (
            <div key={item.name} data-test="python-saved-row" style={styles.row} onMouseLeave={() => setArmed((cur) => (cur === item.name ? null : cur))}>
              <button type="button" data-test="python-saved-insert" title={item.code.slice(0, 1000)} onClick={() => onInsert(item)} style={styles.rowMain}>
                <span style={styles.name}>
                  {item.name}
                  {item.note && <span style={styles.noteText}>{item.note}</span>}
                </span>
                <span style={styles.count}>{t("python.saved.lines", { n: String(codeLineCount(item.code)) })}</span>
              </button>
              {armed === item.name ? (
                <button
                  type="button"
                  data-test="python-saved-delete-confirm"
                  onClick={() => {
                    setArmed(null);
                    void onDelete(item.name).then((ok) => setFailed(!ok));
                  }}
                  style={{ ...styles.action, borderColor: "var(--color-error)", color: "var(--color-error)" }}
                >
                  {t("calc.shelf.removeConfirm")}
                </button>
              ) : (
                <button
                  type="button"
                  data-test="python-saved-delete"
                  aria-label={t("calc.shelf.remove", { name: item.name })}
                  data-tooltip={t("calc.shelf.remove", { name: item.name })}
                  onClick={() => setArmed(item.name)}
                  style={styles.iconBtn}
                >
                  <Trash2 size={12} strokeWidth={2} />
                </button>
              )}
            </div>
          ))}
          {matched.length > shown.length && (
            <div style={styles.empty}>{t("calc.shelf.more", { n: String(matched.length - shown.length) })}</div>
          )}
        </div>
        {code.trim() !== "" && status !== "failed" && (
          <div style={{ ...styles.group, ...styles.groupNext }}>
            <div style={styles.groupLabel}>{t("python.saved.fromHere")}</div>
            {tooLong ? (
              <div style={styles.empty}>{t("python.saved.tooLong")}</div>
            ) : same ? (
              <div style={styles.empty} data-test="python-saved-same">{t("python.saved.same", { name: same.name })}</div>
            ) : (
              <div style={styles.form}>
                <input
                  value={name}
                  maxLength={SAVED_CODE_NAME_MAX}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("python.saved.name")}
                  aria-label={t("python.saved.name")}
                  data-test="python-saved-name"
                  style={styles.input}
                />
                <input
                  value={note}
                  maxLength={SAVED_CODE_NOTE_MAX}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={replacing?.note || t("python.saved.note")}
                  aria-label={t("python.saved.note")}
                  data-test="python-saved-note"
                  style={styles.input}
                />
                <button
                  type="button"
                  data-test="python-saved-save"
                  disabled={!name.trim()}
                  onClick={save}
                  style={{ ...styles.action, alignSelf: "flex-end", ...(name.trim() ? null : { opacity: 0.5, cursor: "not-allowed" }) }}
                >
                  {t(replacing ? "calc.shelf.replace" : "calc.shelf.place")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <div style={styles.footer}>
        {failed ? <span role="alert" style={{ color: "var(--color-error)" }}>{t("python.saved.failed")}</span> : t("python.saved.footer")}
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  panel: { display: "flex", flexDirection: "column", minHeight: 0 },
  scroll: { overflowY: "auto", padding: 4 },
  group: { display: "flex", flexDirection: "column", padding: "4px 0" },
  groupNext: { borderTop: "1px solid var(--color-border-subtle)", marginTop: 4, paddingTop: 8 },
  groupLabel: { padding: "2px 8px 4px", fontSize: 11, color: "var(--color-muted-foreground)" },
  form: { display: "flex", flexDirection: "column", gap: 6, padding: "2px 8px 6px" },
  input: {
    padding: "4px 8px",
    fontSize: 12,
    border: "1px solid var(--color-border)",
    borderRadius: 4,
    background: "var(--color-background)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  empty: { padding: "4px 8px 8px", fontSize: 12, lineHeight: 1.6, color: "var(--color-muted-foreground)" },
  row: { display: "flex", alignItems: "center", gap: 4, paddingRight: 4, borderRadius: 4 },
  rowMain: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "baseline",
    columnGap: 12,
    border: "none",
    borderRadius: 4,
    padding: "4px 8px",
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
    textAlign: "left",
  },
  name: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" },
  noteText: { display: "block", fontSize: 11, color: "var(--color-muted-foreground)" },
  count: { flexShrink: 0, fontSize: 11, color: "var(--color-muted-foreground)" },
  iconBtn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    padding: 0,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
    flexShrink: 0,
  },
  action: {
    flexShrink: 0,
    padding: "2px 8px",
    fontSize: 11,
    border: "1px solid var(--color-border)",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-primary)",
    cursor: "pointer",
  },
  footer: { padding: "6px 12px", borderTop: "1px solid var(--color-border-subtle)", fontSize: 11, color: "var(--color-muted-foreground)" },
};
