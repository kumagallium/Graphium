// インライン数式（本文中の $ ... $ / \( ... \)）
//
// 論文では「対数尺度上では \(\log A = 3.862\) である」のように、文の中に数式が
// 埋まっている。ブロック数式だけでは本文に LaTeX の生ソースが残るため、
// インライン要素としても数式を持てるようにする。
//
// BlockNote の custom inline content として実装する。値は props.latex に持ち、
// クリックすると小さなポップオーバーで編集できる。入力方式はブロック数式と同じ
// 設定（視覚エディタ / LaTeX ソース）に従う。

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { createReactInlineContentSpec } from "@blocknote/react";
import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { isTooLongToRender, renderMath } from "../math/render-katex";
import { MathField } from "../math/math-field";
import { getMathEditorMode } from "../math/editor-mode";
import { t, useLocaleSubscription } from "../../i18n";
import { Superscript } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { findInlinePosAfter, placeCursorAt } from "./cursor-after";

export const InlineMath = createReactInlineContentSpec(
  {
    type: "inlineMath" as const,
    propSchema: {
      // LaTeX ソース（デリミタを含まない中身だけを持つ）
      latex: { default: "" },
    },
    content: "none" as const,
  },
  {
    render: (props) => {
      // 言語切替でラベルを引き直す（BlockNote の render は Context を辿れないため購読する）
      useLocaleSubscription();
      const latex = String((props.inlineContent as any).props?.latex ?? "");
      const editable = (props.editor as any).isEditable !== false;
      // 空で挿入された直後（スラッシュメニュー経由）はすぐ入力できる状態にする
      const [editing, setEditing] = useState(() => editable && latex.trim() === "");
      const ime = useImeEnterGuard();
      const [draft, setDraft] = useState(latex);
      const [mode] = useState(getMathEditorMode);
      const rootRef = useRef<HTMLSpanElement>(null);
      const inputRef = useRef<HTMLInputElement>(null);
      // 入力の小窓は body 直下へ出す（本文の枠で切れないように）。外側クリック判定に実 DOM が要る
      const popoverRef = useRef<HTMLDivElement>(null);
      // 描けない長さの式は、見た目のエディタに渡さない（文字の編集で開く）
      const visual = mode === "visual" && !isTooLongToRender(draft);

      useEffect(() => {
        if (!editing) setDraft(latex);
      }, [latex, editing]);

      useLayoutEffect(() => {
        if (editing && !visual) inputRef.current?.focus();
      }, [editing, visual]);

      const commit = (value: string) => {
        (props.updateInlineContent as any)({ type: "inlineMath", props: { latex: value } });
      };

      useEffect(() => {
        if (!editing) return;
        const onDown = (e: MouseEvent) => {
          const target = e.target as Node | null;
          if (rootRef.current?.contains(target)) return;
          if (popoverRef.current?.contains(target)) return;
          // 仮想キーボードは body 直下に出るので、外側クリック扱いにしない
          if (target instanceof Element && target.closest(".ML__keyboard")) return;
          commit(draft);
          setEditing(false);
        };
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
      });

      // Enter で確定: 数式の直後にカーソルを置いて、続きの文章を打てるようにする
      //（外側のクリックや Escape ではカーソルを奪わない）
      const commitAndContinue = () => {
        // 書き戻しで描き直される前に、今の数式の位置を控える（大きさは変わらない）
        const after = findInlinePosAfter(props.editor, rootRef.current, "inlineMath");
        commit(draft);
        setEditing(false);
        if (after !== null) placeCursorAt(props.editor, after);
      };

      const { html, error } = renderMath(latex, false);

      return (
        <span ref={rootRef} style={styles.root} contentEditable={false} data-test="inline-math">
          <span
            onClick={() => { if (editable) { setDraft(latex); setEditing(true); } }}
            data-tooltip={editable ? t("math.clickToEdit") : undefined}
            style={{ ...styles.body, cursor: editable ? "pointer" : "default" }}
          >
            {!latex.trim() ? (
              <span style={styles.placeholder}>{t("math.inlinePlaceholder")}</span>
            ) : error ? (
              <code style={styles.errorSource} data-tooltip={t("math.parseError")}>{latex}</code>
            ) : (
              <span dangerouslySetInnerHTML={{ __html: html ?? "" }} />
            )}
          </span>
          {editing && (
            <AnchoredPortal anchor={rootRef.current} containerRef={popoverRef} style={styles.popover}>
              {visual ? (
                // 記号パレットは math-field 内蔵のトグルから開く
                <span style={styles.fieldShell}>
                  <MathField
                    value={draft}
                    autoFocus
                    inline
                    onChange={(next) => { setDraft(next); commit(next); }}
                    onCommit={(reason) => {
                      if (reason === "enter") {
                        commitAndContinue();
                        return;
                      }
                      commit(draft);
                      setEditing(false);
                    }}
                  />
                </span>
              ) : (
                <input
                  ref={inputRef}
                  value={draft}
                  placeholder={t("math.placeholder")}
                  onChange={(e) => { setDraft(e.target.value); commit(e.target.value); }}
                  // BlockNote 側にキーを渡すと本文編集と競合するため止める
                  {...ime.compositionHandlers}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    // 変換を確定する Enter では動かさない（WebKit では普通の Enter に見える）
                    if (ime.isImeKey(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitAndContinue();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      commit(draft);
                      setEditing(false);
                    }
                  }}
                  style={styles.input}
                />
              )}
            </AnchoredPortal>
          )}
        </span>
      );
    },
  }
);

const styles: Record<string, React.CSSProperties> = {
  root: {
    position: "relative",
    display: "inline-block",
    verticalAlign: "baseline",
  },
  body: {
    display: "inline-block",
    padding: "0 2px",
    borderRadius: 4,
  },
  placeholder: {
    fontSize: "0.9em",
    color: "var(--color-text-tertiary)",
  },
  errorSource: {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.9em",
    color: "var(--color-error)",
    textDecoration: "underline dotted",
  },
  popover: {
    // 位置は AnchoredPortal（position:fixed・画面に収める）が決める
    display: "block",
    padding: 6,
    borderRadius: 8,
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    boxShadow: "0 4px 16px rgba(26,46,29,0.12)",
  },
  fieldShell: {
    display: "block",
    width: 240,
    padding: "2px 6px",
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    overflowX: "auto",
  },
  input: {
    width: 220,
    padding: "4px 8px",
    borderRadius: 6,
    border: "1px solid var(--color-input)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: 13,
    outline: "none",
  },
};

/** エディタ登録用（BlockNoteSchema.create の inlineContentSpecs に混ぜる） */
export const inlineMathSpecs = {
  inlineMath: InlineMath,
};

// スラッシュメニュー用アイテム（カーソル位置にインライン数式を挿入）
export const inlineMathSlashItem = {
  // ラベルは getter で遅延評価する。トップレベルで t() を呼ぶと最初の読み込み時の
  // 言語で固定され、言語を切り替えても古いラベルが残る（項目は作り直されないため）。
  get title() { return t("slash.inlineMath"); },
  get subtext() { return t("slash.inlineMathSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(Superscript),
  onItemClick: (editor: any) => {
    editor.insertInlineContent([{ type: "inlineMath", props: { latex: "" } }]);
  },
  aliases: ["inlinemath", "imath", "インライン数式", "行内数式", "文中数式"],
};
