// CalcBlock のストーリー
// Numi 風のライブ計算ブロック（変数・単位・行ごとの結果表示）を確認する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, useEffect, useState, type ReactNode } from "react";
import { SandboxEditor } from "../../base/editor";
import { calcBlock } from "./index";
import { publishTableColumns } from "./table-scope";
import { ZT_BLOCKS, ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";
import "../../app.css";
// SandboxEditor は note-app と同じ Context 群を要求する（chart のストーリーと同じ理由）
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
} from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "../../features/table-meta/store";
import { MediaInlineLabelProvider } from "../../features/inline-label/media-store";
import { BlockAlignmentProvider } from "../../features/block-alignment/store";
import { AiAssistantProvider } from "../../features/ai-assistant/store";

// ── エラーバウンダリ ──
class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, color: "#c26356", fontSize: 13, fontFamily: "'Inter', system-ui, sans-serif" }}>
          <strong>描画エラー:</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function EditorProviders({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <ProvLabelsEnabledProvider enabled={false}>
        <LabelStoreProvider>
          <LinkStoreProvider>
            <TableMetaStoreProvider>
              <MediaInlineLabelProvider>
                <BlockAlignmentProvider>
                  <AiAssistantProvider aiAvailable={false}>{children}</AiAssistantProvider>
                </BlockAlignmentProvider>
              </MediaInlineLabelProvider>
            </TableMetaStoreProvider>
          </LinkStoreProvider>
        </LabelStoreProvider>
      </ProvLabelsEnabledProvider>
    </ErrorBoundary>
  );
}

const meta: Meta = {
  title: "Blocks/CalcBlock",
  parameters: { layout: "padded" },
};
export default meta;

// 秤量計算の例（BaTiO3 の固相合成を想定）
const WEIGHING_SOURCE = [
  "# BaTiO3 5 g の秤量（BaCO3 + TiO2）",
  "target = 5 g",
  "BaCO3 = 197.34 g/mol",
  "TiO2 = 79.87 g/mol",
  "BaTiO3 = 233.19 g/mol",
  "",
  "mol = target / BaTiO3",
  "mol * BaCO3 to g",
  "mol * TiO2 to g",
].join("\n");

export const Weighing: StoryObj = {
  name: "秤量計算（デフォルト）",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[
            {
              type: "calc",
              props: { source: WEIGHING_SOURCE, results: "" },
            },
          ]}
        />
      </div>
    </EditorProviders>
  ),
};

// 列のような長い結果。先頭 2 個・…・末尾 1 個と個数で見せ、はみ出しても横に送れる
const LONG_RESULTS_SOURCE = [
  "# 温度の列（℃）と、そこから出す値",
  "T = 50:50:800",
  "TK = T + 273.15",
  "a = (7.2 - T / 200) * 1 mm^2/s",
  "kappa = (a * 3.7 g/cm^3 * 0.62 J/(g K)) to W/(m K)",
  "count(T)",
].join("\n");

export const LongResults: StoryObj = {
  name: "長い結果（列の計算）",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[{ type: "calc", props: { source: LONG_RESULTS_SOURCE, results: "" } }]}
        />
      </div>
    </EditorProviders>
  ),
};

export const Empty: StoryObj = {
  name: "空の状態",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[{ type: "calc", props: { source: "", results: "" } }]}
        />
      </div>
    </EditorProviders>
  ),
};

/** 実際のホスト（note-app）と同じく、本文の変更のたびに表と式を配るエディタ */
function PublishingEditor({ content, captions }: { content: any[]; captions: Record<string, string> }) {
  const store = useTableMetaStore();
  const [editor, setEditor] = useState<any>(null);
  useEffect(() => {
    for (const [id, caption] of Object.entries(captions)) store.setCaption(id, caption);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!editor) return;
    publishTableColumns(editor, store);
    return editor.onEditorContentChange(() => publishTableColumns(editor, store));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, store.metas]);
  return <SandboxEditor blocks={[calcBlock]} initialContent={content} onEditorReady={setEditor} />;
}

const ztTable = (id: string, name: string) => {
  const columns = Object.entries(ZT_TABLES[name]);
  const rows = [columns.map(([c]) => c), ...columns[0][1].values.map((_, r) => columns.map(([, d]) => String(d.values[r])))];
  return { id, type: "table", content: { type: "tableContent", headerRows: 1, rows: rows.map((cells) => ({ cells })) } };
};
const ztCalc = (i: number) => ({ id: `zt-${i}`, type: "calc", props: { ...ZT_BLOCKS[i], results: "", scope: "note" } });

/** 上のブロックの変数を下で使う。材料の情報の D を直すと、いちばん下の ZT まで変わる */
export const SharedVariables: StoryObj = {
  name: "変数の受け渡し（ZT・3 ブロック）",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800 }}>
        <PublishingEditor
          captions={{ "t-lf": "Laser Flash", "t-zem": "ZEM-1" }}
          content={[
            ztCalc(0),
            { type: "paragraph", content: "熱拡散率は Laser Flash で測った。電気特性とは温度の点が違うので、2 次式で近似する。" },
            ztTable("t-lf", "Laser Flash"),
            ztCalc(1),
            { type: "paragraph", content: "700 K は測定の範囲の外なので、参考にとどめる。" },
            ztTable("t-zem", "ZEM-1"),
            ztCalc(2),
          ]}
        />
      </div>
    </EditorProviders>
  ),
};

// 単位換算とエラー行が混ざったケース
export const UnitsAndErrors: StoryObj = {
  name: "単位換算とエラー行",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[
            {
              type: "calc",
              props: {
                source: [
                  "// 単位換算",
                  "2.5 mL * 1.05 g/mL",
                  "300 K to degC",
                  "1 atm to kPa",
                  "",
                  "undefined_variable + 1",
                ].join("\n"),
                results: "",
              },
            },
          ]}
        />
      </div>
    </EditorProviders>
  ),
};

// 「?」で開く関数の一覧と、関数名の補完。
// 一覧の行を押すとカーソル位置に `name(` が入る。式の欄で `su` `me` などと 2 文字打つと
// 書き方と説明つきの候補が出て、Tab で入る（Enter は改行のまま）
const FUNCTIONS_SOURCE = [
  "# 関数の一覧は右上の ? から",
  "x = [1, 2, 3, 4]",
  "sum(x)",
  "mean(x)",
  "round(sqrt(2), 3)",
].join("\n");

// ? を押して一覧を開く（ストーリーの play で使う）
async function openFunctionHelp(canvasElement: HTMLElement) {
  // エディタの描画を待ち、式の欄を開いてから ? を押す
  for (let i = 0; i < 50; i++) {
    canvasElement.querySelector<HTMLButtonElement>('[data-test="calc-edit-btn"][aria-expanded="false"]')?.click();
    const btn = canvasElement.querySelector<HTMLButtonElement>('[data-test="calc-help-btn"]');
    if (btn) {
      btn.click();
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const FunctionHelp: StoryObj = {
  name: "関数の一覧（? を開いた状態）",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, minHeight: 520, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[{ type: "calc", props: { source: FUNCTIONS_SOURCE, results: "" } }]}
        />
      </div>
    </EditorProviders>
  ),
  play: async ({ canvasElement }) => openFunctionHelp(canvasElement),
};

// マニュアルの図（英語 UI・パン作りの世界観）。scripts で撮る
export const ManualFunctionHelp: StoryObj = {
  name: "Manual (English, bread world) — function list",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 720, minHeight: 520 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[
            {
              type: "calc",
              props: {
                source: [
                  "# Dough for two loaves",
                  "flour = 500 g",
                  "water = flour * 0.68",
                  "salt = flour * 0.02",
                  "hydration = round(water / flour * 100, 1)",
                ].join("\n"),
                results: "",
              },
            },
          ]}
        />
      </div>
    </EditorProviders>
  ),
  play: async ({ canvasElement }) => openFunctionHelp(canvasElement),
};

// 答えの置き場所を見比べる（検討用）。「いつも下」はストーリーの CSS だけで差し替えて試す
const BELOW_CSS = `
.calc-answers-below .cm-calc-answer {
  float: left !important;
  width: 100%;
  margin-left: 0 !important;
  justify-content: flex-start;
}
.calc-answers-below .cm-calc-answer::before {
  content: "↳";
  color: var(--color-text-tertiary);
}
`;

type PlacementArgs = { placement: "auto" | "below"; width: number };

/** 答えを「入れば右、入らなければ下」か「いつも下に字下げして」か。カーソルを置いた行と触れた行に出る */
export const AnswerPlacement: StoryObj<PlacementArgs> = {
  name: "答えの置き場所を比べる（検討用）",
  args: { placement: "below", width: 800 },
  argTypes: {
    placement: {
      control: { type: "radio", labels: { auto: "入れば右・入らなければ下", below: "いつも下に字下げして" } },
      options: ["auto", "below"],
    },
    width: { control: { type: "range", min: 360, max: 1000, step: 10 } },
  },
  render: (args) => (
    <EditorProviders>
      <style>{BELOW_CSS}</style>
      <div className={args.placement === "below" ? "calc-answers-below" : undefined} style={{ maxWidth: args.width }}>
        <PublishingEditor
          captions={{ "t-lf": "Laser Flash", "t-zem": "ZEM-1" }}
          content={[
            { id: "zt-all", type: "calc", props: { source: ZT_SOURCE, results: "", scope: "note" } },
            ztTable("t-lf", "Laser Flash"),
            ztTable("t-zem", "ZEM-1"),
          ]}
        />
      </div>
    </EditorProviders>
  ),
};
