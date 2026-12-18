// 試作: 計算ブロックの「行ごとの答え」
//
// 答えの列をやめ、行ごとに空いている場所へ答えを置く形を Storybook で見るための試作。
// - 式は折り返して全部見せる（続きの行は字下げ）
// - 答えは、その行の右に空きがあれば同じ行の右端、無ければ式のすぐ下の右端
// - いま書いている行（クリックした行）の答えだけ色を付け、ほかは薄く
// - 配列は「先頭…末尾＋点の数」。触れると小さな線・最小・最大・操作
// - 注釈だけの行は答えを持たないので、行の幅を全部使う
//
// 見た目の判断用。編集は下の欄で式を書き換えて試す（本番の入力欄ではない）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { evaluateSource, isCommentLine, type CalcLineResult } from "./engine";
import { displayResult, topLevelItems } from "./result-display";
import { ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";
import "../../app.css";

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";
const LINE_HEIGHT = 1.7;

// 式と答えを見分ける工夫（見比べ用）
type AnswerVariant = "plain" | "equals" | "chip" | "sans" | "focus";
const VARIANT_LABELS: Record<AnswerVariant, string> = {
  plain: "工夫なし（薄い色だけ）",
  equals: "答えの前に =",
  chip: "答えをチップに",
  sans: "答えだけ数字の書体",
  focus: "書いている行・触れた行だけ（エラーと警告は常に）",
};
const variantStyles: Record<AnswerVariant, React.CSSProperties> = {
  plain: {},
  equals: {},
  chip: {
    background: "var(--paper-2, var(--color-muted))",
    border: "1px solid var(--color-border-subtle, var(--color-border))",
    borderRadius: 4,
    padding: "0 6px",
    lineHeight: 1.45,
  },
  sans: {
    fontFamily: "'Inter', system-ui, sans-serif",
    fontVariantNumeric: "tabular-nums",
    fontSize: 12.5,
  },
  focus: {
    background: "var(--paper-2, var(--color-muted))",
    border: "1px solid var(--color-border-subtle, var(--color-border))",
    borderRadius: 4,
    padding: "0 6px",
    lineHeight: 1.45,
  },
};

// 長い式と長い注釈を含む例（値は説明用に作ったもの。実測ではない）
const LONG_SOURCE = [
  "# 密度と比熱は仮値です。試料に対応する値に置き換えてください（文献値か DSC の実測値）",
  "rho_mass = 3500 kg/m^3",
  "cp = 750 J/(kg K)",
  "",
  "# 熱拡散率から熱伝導率を計算",
  'T_lf = col("Laser Flash", "温度 (K)") * 1 K',
  'alpha = col("Laser Flash", "熱拡散率 (mm²/s)") * 1 mm^2/s',
  "kappa = (alpha * rho_mass * cp) to W/(m K)  # 熱伝導率 κ",
  "",
  "# 温度を中心化・スケーリングしてから 2 次でフィットする（桁落ちを避けるため）",
  "T_center = mean(T_lf)",
  "x_lf = (T_lf - T_center) / (100 K)",
  "fit_kappa = polyfit(x_lf, kappa, 2)",
  "",
  "# 電気測定と同じ温度で熱伝導率を評価。フィット範囲外は外挿になるので注意",
  'T_elec = col("ZEM-1", "温度 (K)") * 1 K',
  "x_elec = (T_elec - T_center) / (100 K)",
  "kappa_aligned = polyval(fit_kappa, x_elec)",
  'Sb = col("ZEM-1", "ゼーベック係数 (µV/K)") * 1 uV/K',
  'sigma = col("ZEM-1", "電気伝導率 (S/cm)") * 1 S/cm',
  "PF = (Sb^2 * sigma) to uW/(cm K^2)  # 出力因子。ZT の分子だけを取り出して、温度ごとの電気特性の良さを比べる",
  "ZT = Sb^2 * sigma * T_elec / kappa_aligned  # 無次元性能指数",
].join("\n");

/** 行を式と行末の注釈に分ける（文字列の中の # は分けない） */
function splitTrailingComment(line: string): { code: string; comment: string } {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inStr = !inStr;
    if (c === "#" && !inStr) return { code: line.slice(0, i).trimEnd(), comment: line.slice(i) };
  }
  return { code: line, comment: "" };
}

/** 配列の答えから数を取り出す（小さな線を描くため）。数にならなければ null */
function numbersOf(text: string): number[] | null {
  const items = topLevelItems(text);
  if (!items || items.length < 2) return null;
  const nums = items.map((s) => parseFloat(s));
  return nums.every(Number.isFinite) ? nums : null;
}

function Sparkline({ values }: { values: number[] }) {
  const w = 200;
  const h = 40;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - 4 - ((v - min) / span) * (h - 8)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: h, display: "block" }} aria-hidden>
      <polyline points={pts} fill="none" stroke="var(--color-primary)" strokeWidth={1.5} />
      {values.map((v, i) => (
        <circle
          key={i}
          cx={(i / (values.length - 1)) * w}
          cy={h - 4 - ((v - min) / span) * (h - 8)}
          r={2}
          fill="var(--color-primary)"
        />
      ))}
    </svg>
  );
}

/** 答えに触れたときの小窓 */
function AnswerCard({ name, result }: { name: string | null; result: CalcLineResult }) {
  const text = result.text ?? "";
  const shown = displayResult(text);
  const nums = numbersOf(text);
  const unit = shown.text.match(/\]\s*(.+)$/)?.[1];
  return (
    <div style={styles.card} role="tooltip">
      <div style={{ fontFamily: mono, fontSize: 12, color: "var(--color-foreground)" }}>
        {name ?? "答え"}
        {shown.count !== undefined && <span style={styles.cardMeta}> · {shown.count} 点</span>}
        {unit && <span style={styles.cardMeta}> · {unit}</span>}
      </div>
      {nums ? (
        <>
          <Sparkline values={nums} />
          <div style={styles.cardMeta}>
            最小 {Math.min(...nums).toPrecision(4)} · 最大 {Math.max(...nums).toPrecision(4)}
          </div>
        </>
      ) : (
        <div style={{ fontFamily: mono, fontSize: 13, margin: "4px 0", wordBreak: "break-all" }}>{shown.text}</div>
      )}
      {result.detail && <div style={{ ...styles.cardMeta, whiteSpace: "pre-wrap", marginTop: 4 }}>{result.detail}</div>}
      {result.warn && <div style={{ ...styles.cardMeta, color: "var(--color-warning, #b7791f)", marginTop: 4 }}>{result.warn}</div>}
      <div style={styles.cardActions}>
        <span>コピー</span>
        <span>表へ送る</span>
        {nums && <span>全部を見る</span>}
      </div>
    </div>
  );
}

/** 1 行。式と答えを flex-wrap で並べ、入らなければ答えが下の行へ落ちる */
function Line({
  line,
  result,
  active,
  onActivate,
  variant,
}: {
  line: string;
  result: CalcLineResult | undefined;
  active: boolean;
  onActivate: () => void;
  variant: AnswerVariant;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLSpanElement>(null);
  const answerRef = useRef<HTMLSpanElement>(null);
  const [dropped, setDropped] = useState(false);
  const [hover, setHover] = useState(false);
  const [rowHover, setRowHover] = useState(false);

  // 答えが式の下へ落ちたかを実寸で調べる（落ちたときだけ ↳ を添える）
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const check = () => {
      const a = answerRef.current;
      const c = codeRef.current;
      if (!a || !c) return setDropped(false);
      setDropped(a.offsetTop > c.offsetTop + 2);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(row);
    return () => ro.disconnect();
  }, [line, result?.text]);

  if (line.trim() === "") return <div style={{ minHeight: `${LINE_HEIGHT}em` }} />;
  if (isCommentLine(line)) {
    return <div style={{ ...styles.code, ...styles.comment }}>{line}</div>;
  }

  const { code, comment } = splitTrailingComment(line);
  const name = code.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)/)?.[1] ?? null;
  const hasValue = result?.kind === "value";
  const shown = hasValue ? displayResult(result.text ?? "") : null;

  return (
    <div
      ref={rowRef}
      onClick={onActivate}
      onMouseEnter={() => setRowHover(true)}
      onMouseLeave={() => setRowHover(false)}
      style={{ ...styles.row, ...(active ? styles.rowActive : {}) }}
    >
      <span ref={codeRef} style={styles.code}>
        {code}
        {comment && <span style={styles.inlineComment}>{"  "}{comment}</span>}
        {active && <span style={styles.caret} aria-hidden />}
      </span>
      {result?.kind === "error" && (
        <span ref={answerRef} style={{ ...styles.answer, ...styles.answerError }} title={result.text}>
          {dropped && <span style={styles.dropMark}>↳ </span>}
          {result.text}
        </span>
      )}
      {hasValue && shown && (variant !== "focus" || active || rowHover || !!result.warn) && (
        <span
          ref={answerRef}
          style={{ ...styles.answer, ...variantStyles[variant], ...(active ? styles.answerActive : {}), position: "relative" }}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          {dropped && <span style={styles.dropMark}>↳ </span>}
          {variant === "equals" && <span style={styles.equals}>= </span>}
          {shown.text}
          {shown.count !== undefined && <span style={styles.count}> {shown.count} 点</span>}
          {result.warn && <span style={{ color: "var(--color-warning, #b7791f)" }}> ⚠</span>}
          {hover && <AnswerCard name={name} result={result} />}
        </span>
      )}
    </div>
  );
}

function InlineAnswersPrototype({
  source: initial,
  width,
  variant = "plain",
}: {
  source: string;
  width: number;
  variant?: AnswerVariant;
}) {
  const [source, setSource] = useState(initial);
  const [results, setResults] = useState<CalcLineResult[]>([]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const lines = useMemo(() => source.split("\n"), [source]);

  useEffect(() => setSource(initial), [initial]);
  useEffect(() => {
    let cancelled = false;
    void evaluateSource(source, ZT_TABLES, undefined, undefined, undefined, undefined, true).then((out) => {
      if (!cancelled) setResults(out.lines);
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  return (
    <div style={{ width, fontFamily: "'Inter', system-ui, sans-serif" }}>
      <div style={styles.header}>
        <span>Al₃V の熱伝導率フィットと ZT</span>
        <span style={styles.headerBtn}>閉じる</span>
      </div>
      <div style={styles.body}>
        {lines.map((line, i) => (
          <Line
            key={i}
            line={line}
            result={results[i]}
            active={activeLine === i}
            onActivate={() => setActiveLine(i)}
            variant={variant}
          />
        ))}
      </div>
      <details style={{ marginTop: 16, fontSize: 12, color: "var(--color-muted-foreground)" }}>
        <summary style={{ cursor: "pointer" }}>式を書き換えて試す（試作用の欄）</summary>
        <textarea
          value={source}
          onChange={(e) => setSource(e.target.value)}
          spellCheck={false}
          rows={Math.max(lines.length, 4)}
          style={{ width: "100%", marginTop: 8, fontFamily: mono, fontSize: 12, padding: 8 }}
        />
      </details>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 12,
    color: "var(--color-muted-foreground)",
    marginBottom: 6,
  },
  headerBtn: {
    border: "1px solid var(--color-border)",
    borderRadius: 6,
    padding: "2px 10px",
    color: "var(--color-foreground)",
  },
  body: {
    border: "1px solid var(--color-border)",
    borderRadius: 6,
    background: "var(--color-card)",
    padding: "6px 0",
    fontFamily: mono,
    fontSize: 13,
    lineHeight: LINE_HEIGHT,
  },
  row: {
    // 式と答えを 1 行に並べ、入らなければ答えだけ次の行へ折り返す
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: 24,
    padding: "0 12px",
    cursor: "text",
  },
  rowActive: {
    background: "var(--color-muted)",
  },
  code: {
    // 式は折り返す。続きの行は 2 字ぶん字下げ（ぶら下げ）
    flex: "0 1 auto",
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    paddingLeft: "2ch",
    textIndent: "-2ch",
    color: "var(--color-foreground)",
  },
  comment: {
    display: "block",
    padding: "0 12px 0 calc(12px + 2ch)",
    color: "var(--color-text-tertiary)",
  },
  inlineComment: {
    color: "var(--color-text-tertiary)",
  },
  caret: {
    display: "inline-block",
    width: 0,
    height: "1.1em",
    verticalAlign: "text-bottom",
    borderLeft: "1.5px solid var(--color-foreground)",
    marginLeft: 1,
  },
  answer: {
    marginLeft: "auto",
    maxWidth: "100%",
    whiteSpace: "nowrap",
    overflow: "visible",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
  },
  answerError: {
    // エラー文は長いので 1 行で切り、全文はツールチップで読む
    color: "var(--color-error)",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  answerActive: {
    color: "var(--color-primary)",
  },
  equals: {
    color: "var(--color-text-tertiary)",
  },
  dropMark: {
    color: "var(--color-text-tertiary)",
  },
  count: {
    marginLeft: 6,
    fontFamily: "'Inter', system-ui, sans-serif",
    fontSize: 11,
    color: "var(--color-text-tertiary)",
  },
  card: {
    position: "absolute",
    right: 0,
    top: "100%",
    zIndex: 10,
    width: 240,
    padding: 10,
    borderRadius: 8,
    background: "var(--color-card)",
    border: "1px solid var(--color-border)",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.08)",
    whiteSpace: "normal",
    fontFamily: "'Inter', system-ui, sans-serif",
    cursor: "default",
  },
  cardMeta: {
    fontSize: 12,
    color: "var(--color-muted-foreground)",
  },
  cardActions: {
    display: "flex",
    gap: 12,
    marginTop: 8,
    paddingTop: 6,
    borderTop: "1px solid var(--color-border)",
    fontSize: 12,
    color: "var(--color-primary)",
  },
};

type Args = { width: number; variant: AnswerVariant };

const meta: Meta<Args> = {
  title: "Blocks/CalcBlock/試作・行ごとの答え",
  parameters: { layout: "padded" },
  args: { width: 760, variant: "chip" },
  argTypes: {
    width: { control: { type: "range", min: 300, max: 1000, step: 10 } },
    variant: { control: { type: "radio", labels: VARIANT_LABELS }, options: Object.keys(VARIANT_LABELS) },
  },
};
export default meta;

/** 長い式・長い注釈のある例。幅のつまみを動かすと、答えの置き場所が行ごとに変わる */
export const LongFormulas: StoryObj<Args> = {
  name: "長い式",
  render: (args) => <InlineAnswersPrototype source={LONG_SOURCE} width={args.width} variant={args.variant} />,
};

/** 同じ例を狭い幅で（スマホ・右パネルを開いたとき） */
export const Narrow: StoryObj<Args> = {
  name: "狭い幅",
  args: { width: 380 },
  render: (args) => <InlineAnswersPrototype source={LONG_SOURCE} width={args.width} variant={args.variant} />,
};

/** 行末に注釈のある、ふだんの長さの例 */
export const ZtCalc: StoryObj<Args> = {
  name: "ZT の計算",
  render: (args) => <InlineAnswersPrototype source={ZT_SOURCE} width={args.width} variant={args.variant} />,
};

/** 4 つの見せ方を縦に並べて見比べる */
export const Compare: StoryObj<Args> = {
  name: "見せ方を並べて比べる",
  render: (args) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      {(Object.keys(VARIANT_LABELS) as AnswerVariant[]).map((v) => (
        <div key={v}>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 6, fontFamily: "'Inter', system-ui, sans-serif" }}>
            {VARIANT_LABELS[v]}
          </div>
          <InlineAnswersPrototype source={ZT_SOURCE} width={args.width} variant={v} />
        </div>
      ))}
    </div>
  ),
};
