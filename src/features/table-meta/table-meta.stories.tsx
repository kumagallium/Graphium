// テーブル注釈のストーリー
// - 日時が入る列を持つテーブル: 標準の行追加（テーブル下端の + 帯・最終セルで Tab）で
//   行を足すと 1 列目に現在日時が自動で入ることを目視確認する（専用ボタンは無い）
// - キャプション（テーブルの名前）は、はたらきの付いていないふつうのテーブルにも
//   付けられる。名前が無いテーブルには名前は出ない（付ける入口は ⠿ メニュー）が、
//   拡大表示（⤢）ボタンはどのテーブルにも出る

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SandboxEditor } from "../../base/editor";
import "../../app.css";
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
} from "../context-label/store";
import { LinkStoreProvider } from "../block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "./store";
import { TableCaptionLayer } from "./caption-layer";
import { SelectCellLayer } from "./select-cell-layer";
import { TableExpandModal, type TableExpandData } from "./expand-modal";
import { readTableData } from "./table-cells";
import type { CalcCellWrite } from "./calc-cells";
import {
  applyLogTableTimestamps,
  primeLogTableRowTracking,
  logTableColumnOptions,
} from "../log-table/auto-timestamp";
import { MediaInlineLabelProvider } from "../inline-label/media-store";
import { MediaOcrProvider } from "../media-ocr/store";
import { BlockAlignmentProvider } from "../block-alignment/store";
import { AiAssistantProvider } from "../ai-assistant/store";
import { NoteSideMenu } from "../../components/side-menu";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, color: "#c26356", fontSize: 13 }}>
          <strong>描画エラー:</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function EditorProviders({ children }: { children: ReactNode }) {
  return (
    <ProvLabelsEnabledProvider enabled={false}>
      <LabelStoreProvider>
        <LinkStoreProvider>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <MediaOcrProvider>
                <BlockAlignmentProvider>
                  <AiAssistantProvider aiAvailable={false}>{children}</AiAssistantProvider>
                </BlockAlignmentProvider>
              </MediaOcrProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

const cell = (text: string) => [{ type: "text", text, styles: {} }];

const TABLE_ID = "table-meta-demo";

function tableContent(lead: string, headers: string[], firstRow: string[]) {
  return [
    { type: "paragraph", content: cell(lead) },
    {
      id: TABLE_ID,
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: headers.map(cell) }, { cells: firstRow.map(cell) }],
      },
    },
    { type: "paragraph", content: cell("テーブルの後ろの段落。") },
  ];
}

/** TableMetaStoreProvider の内側で注釈・自動日時・キャプション層を配線するデモ本体 */
function TableMetaDemoInner({
  content,
  datetimeColumn,
  caption,
  calcWrites,
  marginTop = 280,
  tableId = TABLE_ID,
  choices,
}: {
  content: any[];
  /** 計算ブロックからの書き戻し（ストーリーでは計算ブロックを置かず、宣言だけ流し込む） */
  calcWrites?: CalcCellWrite[];
  /** 日時が自動で入る列の名前。null なら付けない（ふつうのテーブル） */
  datetimeColumn: string | null;
  caption: string;
  /** 上の余白。メニューを開いて確かめないストーリー（見た目の比較）では詰める */
  marginTop?: number;
  /** 表のブロック id。1 画面に表を並べるストーリーでは表ごとに変える */
  tableId?: string;
  /** 選択肢の列（列名 → 一覧） */
  choices?: Record<string, string[]>;
}) {
  const editorRef = useRef<any>(null);
  const [editor, setEditor] = useState<any>(null);
  const store = useTableMetaStore();
  const storeRef = useRef(store);
  storeRef.current = store;
  // 拡大表示（実アプリと同じ配線: ⤢ → 読み取り専用スナップショット → モーダル）
  const [expandData, setExpandData] = useState<TableExpandData | null>(null);
  // 表を並べるストーリーでは外枠が複数あるので、層には自分の外枠を渡す
  const [wrapperEl, setWrapperEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (datetimeColumn !== null) {
      store.addColumnType(tableId, datetimeColumn, "datetime-auto");
      // 実アプリはノートを開いたときに行数をエディタ単位で記録する。ここでも同じ状態に
      // しないと最初の行追加が「初見」扱いになり、日時が入らない
      // （エディタの公開は子の effect なので、ここより先に editorRef に入っている）
      primeLogTableRowTracking(editorRef.current, content, [tableId], {
        columnNameOf: () => datetimeColumn,
      });
    }
    if (caption) store.setCaption(tableId, caption);
    for (const [name, list] of Object.entries(choices ?? {})) store.setColumnChoices(tableId, name, list);
    if (calcWrites) store.setCalcWriteback("calc-demo", calcWrites);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    // ⠿ メニューもテーブルの列メニューも参照要素の「上」に開くため、テーブルが
    // 画面上端近くにあるとメニューがビューポートの外に出て確認できない。
    // ストーリーではテーブルを画面中ほどまで下げておく。
    // data-label-wrapper: caption-layer のポータル先。実アプリでは note-app の
    // エディタ外枠に付いている（無いと層が root を見つけられず何も描かない）
    <div
      ref={setWrapperEl}
      data-label-wrapper
      style={{
        maxWidth: 680,
        marginTop,
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        padding: "28px 8px 8px",
        position: "relative",
      }}
    >
      <SandboxEditor
        initialContent={content}
        // ⠿ メニューの「テーブルに名前を付ける」も同じ場所で確認できるようにする
        sideMenu={NoteSideMenu}
        onEditorReady={(editor) => {
          editorRef.current = editor;
          setEditor(editor);
        }}
        onChange={() => {
          applyLogTableTimestamps(
            editorRef.current,
            storeRef.current.blockIdsWithColumnType("datetime-auto"),
            new Date(),
            logTableColumnOptions(storeRef.current)
          );
        }}
      />
      <SelectCellLayer editor={editor} wrapperEl={wrapperEl} />
      <TableCaptionLayer
        editorRef={editorRef}
        wrapperEl={wrapperEl}
        onExpand={(blockId, displayName) => {
          const data = readTableData(editorRef.current?.getBlock?.(blockId));
          if (data) setExpandData({ name: displayName, ...data });
        }}
      />
      <TableExpandModal data={expandData} onClose={() => setExpandData(null)} />
    </div>
  );
}

const meta: Meta = {
  title: "Features/TableMeta",
  parameters: { layout: "padded" },
};
export default meta;

export const AutoTimestamp: StoryObj = {
  name: "日時が自動で入るテーブル（名前つき）",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={tableContent(
            "日時が入る列のある表。テーブル下端の + や最終セルで Tab を押して行を足すと、日時が自動で入る。",
            ["日時", "値", "メモ"],
            ["2026-08-11 08:15", "7", "台風"]
          )}
          datetimeColumn="日時"
          caption="頭痛ダイアリー"
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

export const PlainTableWithCaption: StoryObj = {
  name: "名前を付けただけのふつうのテーブル",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={tableContent(
            "はたらきの付いていないふつうのテーブルにも名前を付けられる。自動番号（表 N）は振らず、付けた名前だけが出る。",
            ["試料", "組成", "備考"],
            ["A-1", "Fe0.8Co0.2", "再現性あり"]
          )}
          datetimeColumn={null}
          caption="試料の一覧"
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

export const PlainTableWithoutCaption: StoryObj = {
  name: "名前の無いふつうのテーブル（拡大表示だけ出る）",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={tableContent(
            "名前もはたらきも無いテーブルには名前は出ず、拡大表示（⤢）だけが出る。名前を付ける入口は ⠿ メニューの「テーブルに名前を付ける」。",
            ["項目", "値"],
            ["密度", "7.87"]
          )}
          datetimeColumn={null}
          caption=""
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

/** 拡大表示モーダル単体。大きめの表で並べ替えの手触りを確認する */
function ExpandModalDemo() {
  // XRD 測定風のデータ。数値列（2θ・強度）と文字列列（相の帰属）が混在し、
  // 数値ソートと文字列ソートの両方を 1 つの表で確認できる
  const rows: string[][] = [];
  const phases = ["BaTiO3", "TiO2", "不明", ""];
  for (let i = 0; i < 36; i++) {
    const angle = 20 + i * 1.7;
    const intensity = Math.round(1000 * Math.abs(Math.sin(i * 1.3)) + (i % 7) * 40);
    rows.push([
      angle.toFixed(2),
      String(intensity),
      phases[i % phases.length],
      i % 5 === 0 ? "肩ピークあり" : "",
    ]);
  }
  const [data, setData] = useState<TableExpandData | null>({
    name: "XRD 測定（焼成後）",
    header: ["2θ (deg)", "強度 (counts)", "帰属", "メモ"],
    rows,
  });
  return (
    <div style={{ padding: 16 }}>
      <button
        type="button"
        onClick={() =>
          setData({
            name: "XRD 測定（焼成後）",
            header: ["2θ (deg)", "強度 (counts)", "帰属", "メモ"],
            rows,
          })
        }
        style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #d1d5db", cursor: "pointer" }}
      >
        拡大表示を開く
      </button>
      <TableExpandModal data={data} onClose={() => setData(null)} />
    </div>
  );
}

export const ExpandModal: StoryObj = {
  name: "拡大表示モーダル（並べ替え付き）",
  render: () => (
    <ErrorBoundary>
      <ExpandModalDemo />
    </ErrorBoundary>
  ),
};

/** 1 行目を基準に、下の行を計算で埋めた表（量論表と同じ形を、パンのベーカーズ％で） */
function bakersTable(lead: string, id: string = TABLE_ID) {
  const rows = [
    ["材料", "ベーカーズ%", "重さ (g)"],
    ["小麦粉", "100", "500"],
    ["水", "70", "350"],
    ["塩", "2", "10"],
    ["イースト", "1", "5"],
  ];
  return [
    { type: "paragraph", content: cell(lead) },
    {
      id,
      type: "table",
      content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
    },
    { type: "paragraph", content: cell("テーブルの後ろの段落。") },
  ];
}

export const CalcWrittenCells: StoryObj = {
  name: "計算が書いたセルの印（基準行は人が書く）",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={bakersTable(
            "重さの列のうち、小麦粉（基準・100%）は人が量って書いた値、水・塩・イーストは計算ブロックが小麦粉の重さから出した値。計算が入れたセルにだけ電卓の小さな印が付く。"
          )}
          datetimeColumn={null}
          caption="配合"
          calcWrites={[
            {
              tableBlockId: TABLE_ID,
              column: "重さ (g)",
              texts: ["500", "350", "10", "5"],
              skipRows: ["小麦粉"],
            },
          ]}
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

export const CalcWrittenWholeColumn: StoryObj = {
  name: "計算が書いたセルの印（列まるごと）",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={bakersTable(
            "基準行を飛ばさない、これまでどおりの書き戻し。列のセルすべてに印が付く。"
          )}
          datetimeColumn={null}
          caption="配合"
          calcWrites={[
            { tableBlockId: TABLE_ID, column: "重さ (g)", texts: ["500", "350", "10", "5"] },
          ]}
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

// ── 論文型の表の見た目 ──
// 上と下が太い線・見出しの下が細い線・ほかの線は無い、という論文で一般的な表の形（app.css）。
// 画面ではセルの境目が分かるよう薄い格子を重ね、PDF・Word では薄い格子だけを消す。
// 下の段は、印刷のときと同じく --table-grid を透明にして、出力の見た目を画面で見比べる

function PaperLookRow({ scope, label, printed }: { scope: string; label: string; printed: boolean }) {
  return (
    <section style={{ marginBottom: 28 }}>
      <div style={{ fontSize: 13, color: "var(--ink-3)", marginBottom: 6 }}>{label}</div>
      <div style={printed ? ({ "--table-grid": "transparent" } as CSSProperties) : undefined}>
        <EditorProviders>
          <TableMetaDemoInner
            content={bakersTable("本文の段落。", `paper-look-${scope}`)}
            datetimeColumn={null}
            caption="配合"
            marginTop={0}
            tableId={`paper-look-${scope}`}
            calcWrites={[
              {
                tableBlockId: `paper-look-${scope}`,
                column: "重さ (g)",
                texts: ["500", "350", "10", "5"],
                skipRows: ["小麦粉"],
              },
            ]}
          />
        </EditorProviders>
      </div>
    </section>
  );
}

export const PaperLook: StoryObj = {
  name: "論文型の表（画面と PDF・Word）",
  render: () => (
    <ErrorBoundary>
      <PaperLookRow scope="screen" label="画面（薄い格子つき）" printed={false} />
      <PaperLookRow scope="print" label="PDF・Word（薄い格子なし）" printed />
    </ErrorBoundary>
  ),
};

export const SelectColumn: StoryObj = {
  name: "選択肢から選ぶ列",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TableMetaDemoInner
          content={tableContent(
            "「区分」のセルを押すと、選択肢が出る。打つと絞り込まれ、↓ と Enter でも選べる。",
            ["材料", "区分", "金額"],
            ["強力粉", "", "480"]
          )}
          datetimeColumn={null}
          caption="材料費"
          marginTop={40}
          choices={{ 区分: ["粉", "乳製品", "酵母", "そのほか"] }}
        />
      </EditorProviders>
    </ErrorBoundary>
  ),
};
