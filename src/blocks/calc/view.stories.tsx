// CalcBlock のストーリー
// Numi 風のライブ計算ブロック（変数・単位・行ごとの結果表示）を確認する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, useEffect, useState, type ReactNode } from "react";
import { SandboxEditor } from "../../base/editor";
import { calcBlock } from "./index";
import { publishTableColumns } from "./table-scope";
import { ZT_BLOCKS, ZT_TABLES } from "./table-view.fixture";
import { __setCalcShelfProviderForTest } from "./shelf-store";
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

// 分数の行と答え。呼び名・式・答えが同じ高さ（ベースライン）に並ぶかを見る
const FRACTION_SOURCE = [
  "flour = 500 g  # 粉",
  "water = 340 g  # 水",
  "hydration = water / flour * 100  # 加水率（％）",
  "dough = flour + water  # 生地の重さ",
  "loaf = dough / 2  # 1 個分",
  "side = (dough / (0.5 g/cm^3))^(1/3) to cm  # 立方体にしたときの一辺",
  "long_name = (flour + water + dough + loaf) / (flour + water) * (dough + loaf + flour + water + dough + loaf + flour) / (dough + water + flour + loaf + dough + water)  # 幅に収まらない式",
  "bad = water / nope",
].join("\n");

export const Fractions: StoryObj = {
  name: "分数の行と答えの高さ",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor blocks={[calcBlock]} initialContent={[{ type: "calc", props: { source: FRACTION_SOURCE, results: "" } }]} />
      </div>
    </EditorProviders>
  ),
};

// 列のような長い結果。先頭 2 個・…・末尾 1 個と個数で見せ、はみ出しても横に送れる
// 式の色分け: 表・列の名前（文字列）と数値＝入れ替える場所に色。関数名は紫、決める変数は太字
const COLORED_SOURCE = [
  "# 小麦粉を基準に、ほかの材料の重さを出す",
  "flour = 250 g",
  'ratio = col("表 1", "比率")',
  "weight = flour * ratio / 100  # 比率は ％",
  "total = sum(weight)",
  'salt = cell("表 1", "塩", "比率") * 1e-2',
].join("\n");

export const SyntaxColors: StoryObj = {
  name: "式の色分け（表を読む式）",
  render: () => (
    <EditorProviders>
      <div style={{ maxWidth: 800, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor
          blocks={[calcBlock]}
          initialContent={[
            {
              type: "table",
              content: {
                type: "tableContent",
                rows: [
                  { cells: ["材料", "比率"] },
                  { cells: ["小麦粉", "100"] },
                  { cells: ["水", "70"] },
                  { cells: ["塩", "2"] },
                ],
              },
            },
            { type: "calc", props: { source: COLORED_SOURCE, results: "" } },
          ]}
        />
      </div>
    </EditorProviders>
  ),
};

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
  // エディタの描画を待ち、式の欄に入ってから ? を押す（? は書いている間だけ出る）
  for (let i = 0; i < 50; i++) {
    const source = canvasElement.querySelector<HTMLElement>("[data-calc-source]");
    source?.focus();
    // Storybook の枠がフォーカスを持たないときは focus の知らせが出ないので、自分で出す
    source?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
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

// ── 定義の棚 ──
// 値は説明用に作ったもの（実測ではない）
const SHELF_DEFINITIONS = [
  { name: "R", kind: "line", source: "R = 8.314 J/(mol K)  # 気体定数", addedAt: "2026-12-20T09:00:00.000Z" },
  { name: "kB", kind: "line", source: "kB = 1.380649e-23 J/K  # ボルツマン定数", addedAt: "2026-12-20T09:01:00.000Z" },
  { name: "ZT", kind: "line", source: "ZT(S, sigma, kappa, T) = S^2 * sigma * T / kappa  # 性能指数", addedAt: "2026-12-21T10:00:00.000Z" },
  { name: "L0", kind: "line", source: "L0 = 2.44e-8  # ローレンツ数 WΩ/K²", addedAt: "2026-12-21T10:05:00.000Z" },
  // 計算ブロックまるごと（定数と、それを使う式がそろって意味を持つもの）
  {
    name: "熱伝導率",
    kind: "block",
    source: ["# レーザーフラッシュ法", "D = 4.209  # 密度 g/cm³", "Cp = 0.45  # 比熱 J/(g·K)", "kappa(alpha) = alpha * D * Cp * 100  # 熱伝導率 W/(m·K)"].join("\n"),
    addedAt: "2026-12-19T10:00:00.000Z",
  },
];
const SHELF_SOURCE = [
  "S = 172 uV/K  # ゼーベック係数",
  "sigma = 3.3e4 S/m  # 電気伝導率",
  "PF = S^2 * sigma  # 出力因子",
  "L0 = 2.45e-8  # ローレンツ数 WΩ/K²",
].join("\n");

/** ストーリーの中だけの保存先（メモリ）。開き直すと最初の中身に戻る */
function ShelfInMemory({ definitions, children }: { definitions: typeof SHELF_DEFINITIONS; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let data: unknown = { version: 1, definitions };
    __setCalcShelfProviderForTest({
      readAppData: async () => data,
      writeAppData: async (_key, next) => {
        data = next;
      },
      listAppDataKeys: async () => ["calc-definitions"],
    });
    setReady(true);
    return () => __setCalcShelfProviderForTest(null);
  }, [definitions]);
  return ready ? <>{children}</> : null;
}

// 棚のボタンを押して一覧を開く（ストーリーの play で使う）
async function openShelf(canvasElement: HTMLElement) {
  for (let i = 0; i < 50; i++) {
    // 棚のボタンは、書いている間だけ出る。枠がフォーカスを持たないと知らせが出ないので、自分で出す
    const content = canvasElement.querySelector<HTMLElement>('[data-test="calc-block"] .cm-content');
    content?.focus();
    content?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const btn = canvasElement.querySelector<HTMLButtonElement>('[data-test="calc-shelf-btn"]');
    if (btn) {
      btn.click();
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

const shelfStory = (definitions: typeof SHELF_DEFINITIONS, source: string) => () => (
  <ShelfInMemory definitions={definitions}>
    <EditorProviders>
      <div style={{ maxWidth: 800, minHeight: 520, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <SandboxEditor blocks={[calcBlock]} initialContent={[{ type: "calc", props: { source, results: "", scope: "note", name: "出力因子" } }]} />
      </div>
    </EditorProviders>
  </ShelfInMemory>
);

export const DefinitionShelf: StoryObj = {
  name: "定義の棚（置く・写す・置き換える）",
  render: shelfStory(SHELF_DEFINITIONS, SHELF_SOURCE),
  play: async ({ canvasElement }) => openShelf(canvasElement),
};

const NO_DEFINITIONS: typeof SHELF_DEFINITIONS = [];
export const DefinitionShelfEmpty: StoryObj = {
  name: "定義の棚（まだ何も無い）",
  render: shelfStory(NO_DEFINITIONS, SHELF_SOURCE),
  play: async ({ canvasElement }) => openShelf(canvasElement),
};
