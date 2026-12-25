// HTML の画面ブロック（AI などが書いた HTML を、押したときだけ隔離した枠で動かして見る）
//
// 表示: コード（高さに上限があり、はみ出る分はスクロール）＋「実行して見る」。開いたときに自動では動かさない。
// 編集できるエディタでは「編集」で textarea が開く（図ブロックと同じ作り）。読み取り専用では見るだけ。
// 枠は MCP Apps と同じ隔離ページ（橋なし・許可先なし）。features/html-preview/ を見ること。
// 配色は design.md のトークン（--color-*）のみを使う。

import { createReactBlockSpec } from "@blocknote/react";
import { ExternalCode } from "../external-code";
import { useEffect, useState } from "react";
import { AppWindow } from "lucide-react";
import { HtmlPreviewRunner } from "../../features/html-preview/HtmlPreviewRunner";
import { HTML_PREVIEW_EXAMPLE, htmlSourceOf } from "../../features/html-preview/html-preview";
import { t, useLocaleSubscription } from "../../i18n";
import { isOpenOnInsert } from "../open-editor-on-insert";

export const HtmlPreviewBlock = createReactBlockSpec(
  {
    type: "htmlPreview" as const,
    propSchema: {
      // 動かす HTML（コード）
      source: { default: "" },
    },
    content: "none" as const,
  },
  {
    // ほかのアプリへ貼る形（text/html・text/plain）。Markdown の書き出しと同じに、元の HTML をコードとして出す
    // （to-markdown.ts。動く画面にはしない）。画面の部品（ボタン）は出さない
    toExternalHTML: (props) => <ExternalCode language="html" text={htmlSourceOf(props.block.props)} />,
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const source = htmlSourceOf(props.block.props);
      const editable = (props.editor as any).isEditable !== false;
      // スラッシュメニューで入れた直後は入力欄から始める
      const [editing, setEditing] = useState(() => editable && isOpenOnInsert(props.block.id));
      const [draft, setDraft] = useState(source);

      // 外部（取り込み・undo 等）で文が変わったら下書きも追従させる
      useEffect(() => {
        if (!editing) setDraft(source);
      }, [source, editing]);

      const commit = (value: string) => {
        (props.editor as any).updateBlock(props.block, { props: { source: value } });
      };

      if (editing && editable) {
        return (
          <div data-test="html-preview-block" data-editing="true" contentEditable={false} style={styles.editorShell}>
            <div style={styles.editorHeader}>
              <span style={styles.editorTitle}>
                <AppWindow size={14} strokeWidth={2} />
                HTML
              </span>
              <span style={styles.headerButtons}>
                {!draft.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(HTML_PREVIEW_EXAMPLE);
                      commit(HTML_PREVIEW_EXAMPLE);
                    }}
                    style={styles.smallButton}
                  >
                    {t("htmlPreview.insertExample")}
                  </button>
                )}
                <button type="button" onClick={() => setEditing(false)} style={styles.smallButton}>
                  {t("htmlPreview.close")}
                </button>
              </span>
            </div>
            <textarea
              value={draft}
              aria-label={t("htmlPreview.sourceLabel")}
              placeholder={t("htmlPreview.sourcePlaceholder")}
              spellCheck={false}
              autoFocus
              onChange={(e) => {
                setDraft(e.target.value);
                // 入力のたびに永続化する（保存漏れを作らない）
                commit(e.target.value);
              }}
              // BlockNote 側にキーを渡すとブロック削除・改行挿入と競合するため止める
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                }
              }}
              style={styles.textarea}
            />
          </div>
        );
      }

      return (
        <div data-test="html-preview-block" contentEditable={false} style={styles.display}>
          {!source.trim() ? (
            <div style={styles.placeholder}>
              <span style={styles.placeholderText}>
                <AppWindow size={15} strokeWidth={2} />
                {t("htmlPreview.empty")}
              </span>
              {editable && (
                <span style={styles.headerButtons}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft("");
                      setEditing(true);
                    }}
                    style={styles.smallButton}
                  >
                    {t("htmlPreview.edit")}
                  </button>
                  <button type="button" onClick={() => commit(HTML_PREVIEW_EXAMPLE)} style={styles.smallButton}>
                    {t("htmlPreview.insertExample")}
                  </button>
                </span>
              )}
            </div>
          ) : (
            <>
              <HtmlPreviewRunner html={source} buttonClassName="border border-border bg-card text-muted-foreground hover:text-foreground">
                <pre style={styles.code}>{source}</pre>
              </HtmlPreviewRunner>
              {editable && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(source);
                    setEditing(true);
                  }}
                  style={{ ...styles.smallButton, ...styles.editButton }}
                >
                  {t("htmlPreview.edit")}
                </button>
              )}
            </>
          )}
        </div>
      );
    },
  }
);

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const styles: Record<string, React.CSSProperties> = {
  display: {
    position: "relative",
    width: "100%",
    minHeight: 40,
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--color-border)",
  },
  editButton: {
    position: "absolute",
    top: 6,
    right: 8,
  },
  code: {
    margin: 0,
    padding: "8px 10px",
    // 高さに上限を置き、はみ出る分はスクロールさせる
    maxHeight: 320,
    overflow: "auto",
    borderRadius: 6,
    background: "var(--color-muted)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre",
  },
  placeholder: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 8,
  },
  placeholderText: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 14,
    color: "var(--color-text-tertiary)",
  },
  editorShell: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
    width: "100%",
    padding: "10px 12px",
    borderRadius: 8,
    background: "var(--color-muted)",
    border: "1px solid var(--color-border)",
  },
  editorHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 12,
    color: "var(--color-muted-foreground)",
  },
  headerButtons: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
  },
  editorTitle: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
  },
  smallButton: {
    padding: "2px 8px",
    fontSize: 11,
    borderRadius: 6,
    border: "1px solid var(--color-border)",
    background: "var(--color-card)",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  textarea: {
    width: "100%",
    minHeight: 160,
    resize: "vertical",
    padding: "8px 10px",
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    fontFamily: MONO,
    fontSize: 13,
    lineHeight: 1.5,
    outline: "none",
  },
};
