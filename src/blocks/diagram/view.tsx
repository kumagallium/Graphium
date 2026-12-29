// 図ブロック（Mermaid の文から図を描く）
//
// 表示と編集を 1 ブロックで切り替える（数式ブロックと同じ作り）:
//   - 通常は図（<img>。幅は 100% まで・中央寄せ。狭い所では縮めすぎず横に送る）
//   - 編集できるエディタでは「編集」で文の入力欄と下書きの図を並べて出し、「閉じる」で戻る
//   - 読み取り専用（アーカイブ・ゴミ箱・共有の閲覧など）では図だけ
//
// 描画は src/lib/mermaid-render.ts に集めてある（strict・設定の除去・<img> 表示・上限・直列）。
// 描いた SVG は DOM に差し込まない。配色は design.md のトークン（--color-*）のみを使う。

import { createReactBlockSpec } from "@blocknote/react";
import { ExternalCode } from "../external-code";
import { useContext, useEffect, useState } from "react";
import { Workflow } from "lucide-react";
import {
  MermaidErrorDetail,
  MermaidFigure,
  MermaidImage,
  mermaidErrorText,
  useMermaidFigure,
} from "../../features/diagram/MermaidFigure";
import { t, useLocaleSubscription } from "../../i18n";
import { DiagramAutoLoadContext } from "./auto-load";
import { isOpenOnInsert } from "../open-editor-on-insert";
import { DIAGRAM_EXAMPLE, diagramSourceOf, isSupportedDiagramKind } from "./diagram-source";

/** 入力が止まってから下書きの図を描くまでの待ち（ms） */
const DRAFT_DELAY_MS = 500;

export const DiagramBlock = createReactBlockSpec(
  {
    type: "diagram" as const,
    propSchema: {
      // Mermaid の文
      source: { default: "" },
      // 記法。将来ほかの記法を足せるように持つ（いまは "mermaid" だけ）
      kind: { default: "mermaid" },
    },
    content: "none" as const,
  },
  {
    // ほかへ渡す HTML（コピー・書き出し）は、描画の途中の画面ではなく図の文を出す。
    // mermaid のコードブロックの形にしておくと、貼り付けで図に戻る（lib/foreign-html.ts）
    toExternalHTML: (props) => (
      <ExternalCode
        language={isSupportedDiagramKind(props.block.props.kind) ? "mermaid" : undefined}
        text={diagramSourceOf(props.block.props)}
      />
    ),
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const source = diagramSourceOf(props.block.props);
      const supported = isSupportedDiagramKind(props.block.props.kind);
      const editable = (props.editor as any).isEditable !== false;
      const autoLoad = useContext(DiagramAutoLoadContext);
      const [opened, setOpened] = useState(false);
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

      // 読み取り専用に切り替わったら編集は出さない（状態は残るが描かない）
      if (editing && editable) {
        return (
          <div data-test="diagram-block" data-editing="true" contentEditable={false} style={styles.editorShell}>
            <div style={styles.editorHeader}>
              <span style={styles.editorTitle}>
                <Workflow size={14} strokeWidth={2} />
                Mermaid
              </span>
              <span style={styles.headerButtons}>
                {!draft.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(DIAGRAM_EXAMPLE);
                      commit(DIAGRAM_EXAMPLE);
                    }}
                    style={styles.smallButton}
                  >
                    {t("diagram.insertExample")}
                  </button>
                )}
                <button type="button" onClick={() => setEditing(false)} style={styles.smallButton}>
                  {t("diagram.close")}
                </button>
              </span>
            </div>
            <div style={styles.editorBody}>
              <textarea
                value={draft}
                aria-label={t("diagram.sourceLabel")}
                placeholder={t("diagram.sourcePlaceholder")}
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
              <div style={styles.preview}>
                {draft.trim() ? <MermaidFigure source={draft} delayMs={DRAFT_DELAY_MS} /> : null}
              </div>
            </div>
          </div>
        );
      }

      return (
        <div data-test="diagram-block" className={editable ? "gph-diagram-editable" : undefined} contentEditable={false} style={styles.display}>
          {!supported ? (
            <pre style={styles.errorSource}>{source}</pre>
          ) : !source.trim() ? (
            <div style={styles.placeholder}>
              <span style={styles.placeholderText}>
                <Workflow size={15} strokeWidth={2} />
                {t("diagram.empty")}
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
                    {t("diagram.edit")}
                  </button>
                  <button type="button" onClick={() => commit(DIAGRAM_EXAMPLE)} style={styles.smallButton}>
                    {t("diagram.insertExample")}
                  </button>
                </span>
              )}
            </div>
          ) : (
            !autoLoad && !opened ? (
              // 他人のノートの図は、押すまで描かない（コードは見せる）
              <div style={styles.errorBox}>
                <span style={styles.errorLabel}>{t("diagram.gateNote")}</span>
                <pre style={styles.errorSource}>{source}</pre>
                <div>
                  <button type="button" onClick={() => setOpened(true)} style={styles.smallButton}>
                    {t("diagram.gateOpen")}
                  </button>
                </div>
              </div>
            ) : (
            <>
              <DiagramView source={source} />
              {editable && (
                <button
                  type="button"
                  data-diagram-ui
                  onClick={() => {
                    setDraft(source);
                    setEditing(true);
                  }}
                  style={{ ...styles.smallButton, ...styles.editButton }}
                >
                  {t("diagram.edit")}
                </button>
              )}
            </>
            )
          )}
        </div>
      );
    },
  }
);

/** 図、または描けなかったときのエラーの文と元の文（コード） */
function DiagramView({ source }: { source: string }) {
  const state = useMermaidFigure(source);
  if (state.status === "loading") {
    return (
      <div style={styles.status} role="status">
        {t("diagram.rendering")}
      </div>
    );
  }
  if (!state.result.ok) {
    return (
      <div style={styles.errorBox}>
        <span style={styles.errorLabel} role="alert">{mermaidErrorText(state.result, source)}</span>
        <MermaidErrorDetail result={state.result} />
        <pre style={styles.errorSource}>{source}</pre>
      </div>
    );
  }
  return <MermaidImage result={state.result} />;
}

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const styles: Record<string, React.CSSProperties> = {
  display: {
    position: "relative",
    width: "100%",
    minHeight: 40,
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid transparent",
    overflowX: "auto",
  },
  editButton: {
    position: "absolute",
    top: 6,
    right: 8,
  },
  status: {
    fontSize: 12,
    color: "var(--color-text-tertiary)",
    textAlign: "center",
    padding: 8,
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
  errorBox: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  errorLabel: {
    fontSize: 12,
    color: "var(--color-error)",
  },
  errorSource: {
    margin: 0,
    padding: "8px 10px",
    borderRadius: 6,
    background: "var(--color-muted)",
    fontFamily: MONO,
    fontSize: 13,
    color: "var(--color-foreground)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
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
  // 入力欄と下書きの図を並べる（狭い幅では折り返して縦に積む）
  editorBody: {
    display: "flex",
    flexWrap: "wrap",
    gap: 10,
    alignItems: "flex-start",
  },
  textarea: {
    flex: "1 1 260px",
    minWidth: 0,
    minHeight: 140,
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
  preview: {
    flex: "1 1 260px",
    minWidth: 0,
    overflowX: "auto",
    padding: "6px 4px",
  },
};
