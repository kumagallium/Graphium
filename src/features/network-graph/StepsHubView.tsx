// ──────────────────────────────────────────────
// ステップの画面（流れ ＋ ラベルの種類）
//
// なぜこの形か:
//   左ナビの「ラベル」の節に並んでいたのは、ステップとその中身
//   （インプット・ツール・パラメータ・アウトプット）だけだった。
//   つまりラベルの一覧は「ステップを別の切り口で見たもの」で、
//   左ナビに独立した節を置くと、
//     - 「ステップ」が 2 か所に出る（流れの入口と、ラベルの中の行）
//     - 使う頻度のわりに、開くと場所を取る
//     - 「ラベル」は仕組みの名前で、中身を言い当てていない
//   という問題があった。そこで入口をステップの 1 つにまとめ、
//   種類の選択はこの画面の上のチップに置く（共有ライブラリのラベルタブと同じ形）。
//
// 一覧そのものは ProcessGalleryView / LabelGalleryView をそのまま使う。
// 別に書くと同じものが 2 つの見た目を持つことになる。
// ──────────────────────────────────────────────

import { useMemo, useState } from "react";
import { getDisplayLabelName, useT } from "../../i18n";
import type { GraphiumIndex } from "../navigation/index-file";
import { LabelGalleryView } from "../asset-browser/LabelGalleryView";
import { ProcessGalleryView } from "./ProcessGalleryView";
import type { ProcessIndex } from "./process-index";

// ラベル色（FileSidebar / LabelGalleryView / SharedLabelsTab と同じ値）
const LABEL_HEX: Record<string, string> = {
  procedure: "#5b8fb9",
  material: "#4B7A52",
  tool: "#c08b3e",
  attribute: "#c08b3e",
  output: "#c26356",
  result: "#c26356",
};

/** 流れのチップの色。どのラベルにも属さないので中立の色にする */
const FLOWS_HEX = "#6b7b70";

/**
 * チップの並び。ステップの中での読み順（何をしたか → 何を使ったか → 条件 → 何ができたか）に固定する。
 * 件数順にすると、ノートが増えるたびにチップの位置が入れ替わって押し間違える。
 */
const KIND_ORDER = ["procedure", "material", "tool", "attribute", "output", "result"];

/** 流れ（ノートごとの手順）を表すチップの値 */
export const FLOWS_KIND = "__flows__";

/**
 * ラベルの種類ごとの行数。FileSidebar の labelCounts と同じ数え方
 * （ギャラリーで 1 行になる単位 = preview / ハイライト文字列 / 工程名のユニーク数）。
 */
export function countLabelKinds(noteIndex: GraphiumIndex | null): Map<string, number> {
  const counts = new Map<string, number>();
  if (!noteIndex) return counts;
  const keySets = new Map<string, Set<string>>();
  const ensure = (label: string): Set<string> => {
    let set = keySets.get(label);
    if (!set) {
      set = new Set();
      keySets.set(label, set);
    }
    return set;
  };
  for (const note of noteIndex.notes) {
    for (const l of note.labels) ensure(l.label).add(`block::${l.preview}`);
    for (const il of note.inlineLabels ?? []) ensure(il.label).add(`inline::${il.text}`);
    for (const s of note.steps ?? []) ensure("procedure").add(`step::${s.text}`);
  }
  for (const [label, keys] of keySets) counts.set(label, keys.size);
  return counts;
}

export type StepsHubViewProps = {
  processIndex: ProcessIndex | null;
  noteIndex: GraphiumIndex | null;
  /** 最初に開く種類。未指定なら流れ */
  initialKind?: string;
  onBack: () => void;
  onNavigateNote: (noteId: string) => void;
  onForkProcess: (noteId: string) => Promise<string | null>;
};

export function StepsHubView({
  processIndex,
  noteIndex,
  initialKind = FLOWS_KIND,
  onBack,
  onNavigateNote,
  onForkProcess,
}: StepsHubViewProps) {
  const t = useT();
  const [picked, setPicked] = useState(initialKind);

  const labelCounts = useMemo(() => countLabelKinds(noteIndex), [noteIndex]);
  const chips = useMemo(() => {
    const known = KIND_ORDER.filter((k) => (labelCounts.get(k) ?? 0) > 0);
    // 既知の並びに無いラベル（独自ラベルなど）は後ろに足す
    const extra = [...labelCounts.keys()].filter((k) => !KIND_ORDER.includes(k)).sort();
    return [
      { kind: FLOWS_KIND, name: t("process.flows"), count: processIndex?.processes.length ?? 0, color: FLOWS_HEX },
      ...[...known, ...extra].map((k) => ({
        kind: k,
        name: getDisplayLabelName(k),
        count: labelCounts.get(k) ?? 0,
        color: LABEL_HEX[k] ?? "#8fa394",
      })),
    ];
  }, [labelCounts, processIndex, t]);

  // 選んだ種類が無くなったら（ラベルを外したなど）流れに戻す。空白の一覧を出さない
  const active = chips.some((c) => c.kind === picked) ? picked : FLOWS_KIND;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      <div className="px-6 py-2 border-b border-border flex items-center gap-3 shrink-0">
        <button
          onClick={onBack}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          {t("common.back")}
        </button>
        <div role="group" aria-label={t("process.viewKinds")} className="flex items-center gap-1.5 flex-wrap">
          {chips.map(({ kind, name, count, color }) => {
            const isActive = kind === active;
            return (
              <button
                key={kind}
                onClick={() => setPicked(kind)}
                aria-pressed={isActive}
                className="inline-flex items-center gap-1.5 text-xs rounded-full px-2.5 py-0.5 transition-colors"
                style={{
                  backgroundColor: isActive ? color + "18" : "transparent",
                  color: isActive ? color : undefined,
                  border: `1px solid ${isActive ? color + "38" : "transparent"}`,
                  fontWeight: isActive ? 600 : undefined,
                }}
              >
                <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className={isActive ? "" : "text-muted-foreground"}>{name}</span>
                <span className="text-[10px] opacity-70 tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 種類を変えたら検索語・並び替えを持ち越さないよう作り直す。戻る導線は上の行が担う */}
      {active === FLOWS_KIND ? (
        <ProcessGalleryView
          key={FLOWS_KIND}
          processIndex={processIndex}
          title={t("process.flows")}
          hideBack
          onBack={onBack}
          onNavigateNote={onNavigateNote}
          onForkProcess={onForkProcess}
        />
      ) : (
        <LabelGalleryView
          key={active}
          noteIndex={noteIndex}
          label={active}
          hideBack
          onBack={onBack}
          onNavigateNote={onNavigateNote}
        />
      )}
    </div>
  );
}
