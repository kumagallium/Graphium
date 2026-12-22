// ステップを「見慣れた形」で読む・書く提案ストーリー（2026-12-23）
//
// 背景: 計算ブロックは、式の欄を閉じている間は論文の数式として組み、押すとその行で編集に入る
// 形にして使いやすくなった。ステップは今、囲みの中の文章と、右パネルの 4 種類の表に分かれていて、
// 「何を入力するのか分からない」という声が一番大きい。同じ飛躍をステップで考える。
//
// 見慣れた形の候補は 3 つ:
//   案A 論文の「実験方法」 … 文章のまま。物と量がひと組の下線になる
//   案B 実験ノート・レシピ … 使ったもの／条件／できたもの の欄が並ぶ
//   案C 反応式             … 矢印の上に作業、下に条件。左が使ったもの、右ができたもの
//
// 見るべきところ:
//   - 説明を読まずに、何を書けばよいか分かるか（空のステップ）
//   - 量と条件が「何の」値かを取り違えないか
//   - 目的・考察の文章と並べたとき、ノートとして自然に読めるか
//
// 視覚合意用。保存形式もラベルの種類も変えない（今あるラベルと表の見せ方だけを変える想定）。

import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import "../../app.css";

// ── 見本の実験 ─────────────────────────────────────────

type Thing = { name: string; amount?: string; from?: number };
type Cond = { key: string; value: string };
type Step = {
  name: string;
  used: Thing[];
  tools: Thing[];
  conds: Cond[];
  made: Thing[];
  /** 案A の文章。物・条件は「種類:語」で埋める */
  prose: (string | { kind: Kind; text: string })[];
  /** 案B・C で欄の外に残る文章 */
  note?: string;
};
type Kind = "used" | "tool" | "cond" | "made";

const STEPS: Step[] = [
  {
    name: "粉を混ぜる",
    used: [{ name: "BaCO₃", amount: "12.0 g" }, { name: "TiO₂", amount: "4.9 g" }],
    tools: [{ name: "乳鉢" }],
    conds: [{ key: "時間", value: "30 分" }],
    made: [{ name: "混合粉" }],
    prose: [
      { kind: "used", text: "BaCO₃ 12.0 g" }, " と ", { kind: "used", text: "TiO₂ 4.9 g" }, " を ",
      { kind: "tool", text: "乳鉢" }, " で ", { kind: "cond", text: "30 分" }, " 混ぜ、", { kind: "made", text: "混合粉" },
      " を得た。湿気で少し固まったので、途中で一度ほぐした。",
    ],
    note: "湿気で少し固まったので、途中で一度ほぐした。",
  },
  {
    name: "焼く",
    used: [{ name: "混合粉", from: 1 }],
    tools: [{ name: "電気炉" }],
    conds: [{ key: "温度", value: "900 ℃" }, { key: "時間", value: "12 時間" }],
    made: [{ name: "焼成体", amount: "14.1 g" }],
    prose: [
      { kind: "used", text: "混合粉" }, " を ", { kind: "tool", text: "電気炉" }, " に入れ、",
      { kind: "cond", text: "900 ℃" }, " で ", { kind: "cond", text: "12 時間" }, " 焼いて ",
      { kind: "made", text: "焼成体 14.1 g" }, " を得た。",
    ],
  },
  {
    name: "測る",
    used: [{ name: "焼成体", from: 2 }],
    tools: [{ name: "XRD" }],
    conds: [{ key: "範囲", value: "20–80°" }],
    made: [{ name: "回折パターン" }],
    prose: [
      { kind: "used", text: "焼成体" }, " を砕き、", { kind: "tool", text: "XRD" }, " で ",
      { kind: "cond", text: "20–80°" }, " の ", { kind: "made", text: "回折パターン" }, " を測った。",
    ],
  },
];

const COLOR: Record<Kind, string> = {
  used: "var(--color-label-entity)",
  tool: "var(--color-label-parameter)",
  cond: "var(--ink-3)",
  made: "var(--color-label-result)",
};

// ── 共通部品 ───────────────────────────────────────────

const P: CSSProperties = { fontSize: 16, lineHeight: 1.7, margin: 0 };

/** 押すとその場で直せる値（計算ブロックの「行を押すと編集」と同じ型） */
function Editable({ value, style, label }: { value: string; style?: CSSProperties; label: string }) {
  const [v, setV] = useState(value);
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <input
        autoFocus
        aria-label={label}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) setEditing(false); }}
        style={{ font: "inherit", color: "inherit", width: `${Math.max(v.length + 2, 5)}em`, border: 0, borderBottom: "2px solid var(--forest)", background: "var(--forest-soft)", outline: "none", padding: "0 2px", ...style }}
      />
    );
  }
  return (
    <button type="button" onClick={() => setEditing(true)} className="hover:bg-muted" style={{ font: "inherit", color: "inherit", background: "none", border: 0, padding: "0 2px", borderRadius: 4, cursor: "text", ...style }}>
      {v}
    </button>
  );
}

function NotePage({ children, width = 680 }: { children: ReactNode; width?: number }) {
  return (
    <div className="bg-background text-foreground" style={{ fontFamily: "var(--ui)", padding: "40px 32px 64px" }}>
      <div style={{ width, maxWidth: "100%", margin: "0 auto" }}>
        <h1 style={{ fontSize: 30, fontWeight: 700, margin: "0 0 20px" }}>焼結の試作 A</h1>
        <p style={P}>BaTiO₃ を固相法で作り、900 ℃ で単相になるかを確かめる。</p>
        <div style={{ margin: "28px 0" }}>{children}</div>
        <p style={P}>25° 付近に BaCO₃ の残りが見えた。次は 950 ℃ で試す。</p>
      </div>
    </div>
  );
}

// ── 案A: 論文の「実験方法」 ───────────────────────────────

function Phrase({ kind, text }: { kind: Kind; text: string }) {
  return (
    <Editable
      label={text}
      value={text}
      style={{ borderRadius: 0, padding: 0, textDecoration: `underline ${kind === "cond" ? "dotted" : "solid"} ${COLOR[kind]} 2px`, textUnderlineOffset: 5, textDecorationSkipInk: "none" }}
    />
  );
}

function PaperMethod({ steps = STEPS }: { steps?: Step[] }) {
  return (
    <div style={{ display: "grid", gap: 20 }}>
      {steps.map((s, i) => (
        <div key={i} style={{ position: "relative", paddingLeft: 36 }}>
          <span style={{ position: "absolute", left: 0, top: 3, width: 22, height: 22, borderRadius: 11, border: "1.5px solid var(--color-label-activity)", color: "#3f6c92", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center" }}>{i + 1}</span>
          {i < steps.length - 1 && <span style={{ position: "absolute", left: 10.5, top: 29, bottom: -20, width: 1.5, background: "var(--rule)" }} />}
          <p style={{ ...P, fontWeight: 700 }}>{s.name}</p>
          <p style={P}>
            {s.prose.map((t, j) => <Fragment key={j}>{typeof t === "string" ? t : <Phrase kind={t.kind} text={t.text} />}</Fragment>)}
          </p>
        </div>
      ))}
    </div>
  );
}

// ── 案B: 実験ノート・レシピ ───────────────────────────────

const LABEL: CSSProperties = { fontSize: 12, color: "var(--ink-3)", margin: "0 0 2px" };

function Row({ name, value, from, dot }: { name: string; value?: string; from?: number; dot?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 15, lineHeight: 1.8 }}>
      {dot && <span style={{ width: 7, height: 7, borderRadius: 4, background: dot, flex: "none", alignSelf: "center" }} />}
      <Editable label={name} value={name} style={dot ? undefined : { padding: 0 }} />
      {from && <span style={{ fontSize: 12, color: "var(--ink-3)" }}>← {from}</span>}
      <span style={{ flex: 1, borderBottom: value ? "1px dotted var(--ink-4)" : "none", transform: "translateY(-4px)" }} />
      {value && <Editable label={`${name} の値`} value={value} style={{ fontVariantNumeric: "tabular-nums" }} />}
    </div>
  );
}

function Blank({ text }: { text: string }) {
  return (
    <button type="button" className="hover:bg-muted" style={{ display: "flex", width: "100%", alignItems: "center", gap: 6, fontSize: 15, lineHeight: 1.8, color: "var(--ink-3)", background: "none", border: 0, borderBottom: "1px solid var(--rule)", padding: 0, cursor: "text", textAlign: "left" }}>
      {text}
    </button>
  );
}

function LabNotebook({ steps = STEPS, empty = false }: { steps?: Step[]; empty?: boolean }) {
  return (
    <div style={{ borderTop: "1px solid var(--rule)" }}>
      {steps.map((s, i) => (
        <section key={i} style={{ borderBottom: "1px solid var(--rule)", padding: "14px 0 16px" }}>
          <p style={{ ...P, fontWeight: 700, display: "flex", gap: 10 }}>
            <span style={{ color: "#3f6c92", fontVariantNumeric: "tabular-nums" }}>{i + 1}</span>{s.name}
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px 28px", padding: "8px 0 0 20px" }}>
            <div>
              <p style={LABEL}>使ったもの</p>
              {s.used.map((u) => <Row key={u.name} name={u.name} value={u.amount} from={u.from} dot={COLOR.used} />)}
              {s.tools.map((u) => <Row key={u.name} name={u.name} value={u.amount} dot={COLOR.tool} />)}
            </div>
            <div>
              <p style={LABEL}>条件</p>
              {s.conds.map((c) => <Row key={c.key} name={c.key} value={c.value} />)}
            </div>
            <div>
              <p style={LABEL}>できたもの</p>
              {s.made.map((m) => <Row key={m.name} name={m.name} value={m.amount} dot={COLOR.made} />)}
            </div>
          </div>
          {s.note && <p style={{ ...P, padding: "8px 0 0 20px", color: "var(--ink-2)" }}>{s.note}</p>}
        </section>
      ))}
      {empty && (
        <section style={{ borderBottom: "1px solid var(--rule)", padding: "14px 0 16px" }}>
          <p style={{ ...P, fontWeight: 700, display: "flex", gap: 10 }}>
            <span style={{ color: "#3f6c92" }}>{steps.length + 1}</span><span style={{ color: "var(--ink-3)" }}>何をした？</span>
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px 28px", padding: "8px 0 0 20px" }}>
            <Blank text="使ったもの" /><Blank text="条件" /><Blank text="できたもの" />
          </div>
        </section>
      )}
      {!empty && (
        <button type="button" className="hover:bg-muted" style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, padding: "4px 8px", borderRadius: 8, border: 0, background: "none", color: "var(--ink-3)", fontSize: 14, cursor: "pointer" }}>
          <Plus size={14} /> 次のステップ
        </button>
      )}
    </div>
  );
}

// ── 案C: 反応式 ─────────────────────────────────────────

function Scheme({ steps = STEPS }: { steps?: Step[] }) {
  return (
    <div style={{ display: "grid", gap: 26 }}>
      {steps.map((s, i) => (
        <div key={i}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 1fr) minmax(190px, 1.3fr) minmax(110px, 1fr)", alignItems: "center", gap: 14 }}>
            <div style={{ textAlign: "right", fontSize: 16, lineHeight: 1.6 }}>
              {s.used.map((u, j) => (
                <div key={u.name}>
                  {j > 0 && <span style={{ color: "var(--ink-3)", marginRight: 6 }}>+</span>}
                  <Editable label={u.name} value={u.name} />{u.amount && <Editable label={`${u.name} の量`} value={u.amount} style={{ color: "var(--ink-3)", fontSize: 14 }} />}
                </div>
              ))}
            </div>
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}><Editable label="作業" value={s.name} /></div>
              <div style={{ position: "relative", height: 12, margin: "2px 0" }}>
                <span style={{ position: "absolute", left: 0, right: 1, top: 5, height: 2, background: "var(--ink-2)" }} />
                <svg width="8" height="12" viewBox="0 0 8 12" style={{ position: "absolute", right: 0, top: 0 }} aria-hidden="true">
                  <path d="M1 1 L7 6 L1 11" fill="none" stroke="var(--ink-2)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
              </div>
              <div style={{ fontSize: 14, color: "var(--ink-2)" }}>
                {[...s.tools.map((t) => t.name), ...s.conds.map((c) => c.value)].map((t, j) => (
                  <Editable key={j} label={t} value={t} style={{ margin: "0 6px" }} />
                ))}
              </div>
            </div>
            <div style={{ fontSize: 16, lineHeight: 1.6 }}>
              {s.made.map((m) => <div key={m.name}><Editable label={m.name} value={m.name} />{m.amount && <Editable label={`${m.name} の量`} value={m.amount} style={{ color: "var(--ink-3)", fontSize: 14 }} />}</div>)}
            </div>
          </div>
          {s.note && <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--ink-2)", margin: "8px 0 0" }}>{s.note}</p>}
        </div>
      ))}
    </div>
  );
}

// ── ストーリー ──────────────────────────────────────────

const meta: Meta = {
  title: "Proposal/ステップの読みやすい形",
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj;

export const PlanA: Story = { name: "案A 論文の実験方法", render: () => <NotePage><PaperMethod /></NotePage> };
export const PlanB: Story = { name: "案B 実験ノート", render: () => <NotePage><LabNotebook /></NotePage> };
export const PlanBEmpty: Story = {
  name: "案B 書き始め（空のステップ）",
  render: () => <NotePage><LabNotebook steps={STEPS.slice(0, 1)} empty /></NotePage>,
};
export const PlanC: Story = { name: "案C 反応式", render: () => <NotePage><Scheme /></NotePage> };
export const PlanBNarrow: Story = { name: "案B スマホの幅", render: () => <NotePage width={340}><LabNotebook /></NotePage> };
export const PlanANarrow: Story = { name: "案A スマホの幅", render: () => <NotePage width={340}><PaperMethod /></NotePage> };
