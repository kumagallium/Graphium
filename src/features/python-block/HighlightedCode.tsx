// Python のコードを色付きで見せる部品（入力欄と読むだけの表示）
//
// 入力欄は「色付きの層（pre）を後ろに置き、文字を透明にした textarea を重ねる」作り。
// 入力・選択・貼り付け・元に戻すは textarea がそのまま受け持つので、普通の入力欄と同じに動く。
// 色付きの層は textarea のスクロールに合わせて動かす。

import { useRef, type CSSProperties } from "react";
import { usePythonTokens, type CodeToken } from "./highlight";

const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** 入力欄と色付きの層で揃える文字の組み方（ずれると文字が二重に見える） */
const TEXT_LAYOUT: CSSProperties = {
  margin: 0,
  padding: "8px 10px",
  fontFamily: MONO,
  fontSize: 13,
  lineHeight: 1.5,
  tabSize: 4,
  whiteSpace: "pre",
  letterSpacing: "normal",
  wordSpacing: "normal",
};

function Tokens({ code, lines }: { code: string; lines: CodeToken[][] | null }) {
  if (!lines) return <>{code}</>;
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {line.map((tok, j) => (
            <span
              key={j}
              className="gph-code-token"
              style={{
                color: tok.color,
                fontStyle: tok.italic ? "italic" : undefined,
                fontWeight: tok.bold ? 600 : undefined,
              }}
            >
              {tok.content}
            </span>
          ))}
          {i < lines.length - 1 ? "\n" : null}
        </span>
      ))}
    </>
  );
}

/** 読むだけの色付き表示 */
export function HighlightedCodeView({ code, style }: { code: string; style?: CSSProperties }) {
  const lines = usePythonTokens(code);
  return (
    <pre data-test="python-code-view" style={{ ...TEXT_LAYOUT, color: "var(--color-foreground)", ...style }}>
      <Tokens code={code} lines={lines} />
    </pre>
  );
}

/** 色付きの入力欄 */
export function HighlightedCodeEditor({
  value,
  onChange,
  ariaLabel,
  placeholder,
  maxLength,
  containerStyle,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  maxLength?: number;
  containerStyle?: CSSProperties;
}) {
  const lines = usePythonTokens(value);
  const layerRef = useRef<HTMLPreElement | null>(null);

  return (
    <div style={{ position: "relative", borderRadius: 6, background: "var(--color-card)", ...containerStyle }}>
      <pre
        ref={layerRef}
        aria-hidden="true"
        data-test="python-code-layer"
        style={{
          ...TEXT_LAYOUT,
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          pointerEvents: "none",
          color: "var(--color-foreground)",
          // 枠線のぶんだけ内側に置く（textarea の border と揃える）
          border: "1px solid transparent",
        }}
      >
        {value ? (
          <Tokens code={value} lines={lines} />
        ) : placeholder ? (
          // 文字を透明にした textarea では placeholder も見えないので、こちらで出す
          <span style={{ color: "var(--color-muted-foreground)" }}>{placeholder}</span>
        ) : null}
        {/* 末尾の改行の行も高さを持たせる */}
        {"\n"}
      </pre>
      <textarea
        value={value}
        aria-label={ariaLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          const layer = layerRef.current;
          if (!layer) return;
          layer.scrollTop = e.currentTarget.scrollTop;
          layer.scrollLeft = e.currentTarget.scrollLeft;
        }}
        // BlockNote 側にキーを渡すとブロック削除・改行挿入と競合するため止める
        onKeyDown={(e) => e.stopPropagation()}
        style={{
          ...TEXT_LAYOUT,
          position: "relative",
          display: "block",
          width: "100%",
          minHeight: 120,
          resize: "vertical",
          overflow: "auto",
          border: "1px solid var(--color-input)",
          borderRadius: 6,
          background: "transparent",
          // 文字は後ろの色付きの層で見せる。カーソルと選択は textarea のまま
          color: "transparent",
          caretColor: "var(--color-foreground)",
          outline: "none",
        }}
      />
    </div>
  );
}
