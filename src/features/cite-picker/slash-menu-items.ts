// スラッシュメニュー: 既存の claim / Insight ノートから引用挿入
// /claims, /Insights で複数選択ピッカーモーダルを開く
//
// 用語マッピング（既存アプリの i18n wikiList.kind* に準拠）:
// - "claims" = 知見 (Claims) = wikiKind === "claim"
// - "Insights" = 洞察 (Insights) = wikiKind === "atom"
//   （synthesis = 発想 (Ideas) はここでは扱わない）
//
// PR3 の Citation block が乗ったら挿入形式を差し替える前提。MVP では
// 選択されたノートのタイトルを青色テキストの paragraph として並べる。

import { hiddenKnowledgeKinds } from "../settings/store";
import { t } from "../../i18n";
import type { SlashMenuItem } from "../../base/slash-menu-types";
import { Lightbulb, Quote, type LucideIcon } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";
import type { GraphiumIndex } from "../navigation/index-file";

/** ピッカーの種別。コードと wikiKind の対応はモーダル側でマップする。 */
export type CitePickerKind = "claims" | "insights";

// ピッカーを開くコールバック。エディタ単位で登録する
// （main editor / SidePeek の各々が自分用のピッカーを持つ）。
const _citePickerCallbacks = new WeakMap<object, (kind: CitePickerKind) => void>();

export function setCitePickerCallback(
  editor: any,
  fn: ((kind: CitePickerKind) => void) | null,
) {
  if (!editor) return;
  if (fn) _citePickerCallbacks.set(editor, fn);
  else _citePickerCallbacks.delete(editor);
}

function createCiteSlashItem(
  titleKey: string,
  subtextKey: string,
  kind: CitePickerKind,
  aliases: string[],
  icon: LucideIcon,
): SlashMenuItem {
  return {
    // ラベルは getter で遅延評価する。呼び出し側は生成した項目を useMemo で保持するため、
    // ここで t() を即時評価すると言語を切り替えても古いラベルが残る。
    get title() { return t(titleKey); },
    get subtext() { return t(subtextKey); },
    get group() { return t("cite.slashGroup"); },
    icon: slashIcon(icon),
    aliases,
    onItemClick: (editor: any) => {
      _citePickerCallbacks.get(editor)?.(kind);
    },
  };
}

// CitePickerKind と wikiKind の対応（CitePickerModal と同じ）
const KIND_TO_WIKI_KIND: Record<CitePickerKind, string> = {
  claims: "claim",
  insights: "atom",
};

const ALL_CITE_KINDS: readonly CitePickerKind[] = ["claims", "insights"];

/**
 * スラッシュメニューに出す引用の種類。
 * AI が使える（モデル登録済み）なら両方出す。使えないときは、引用できる既存ページ
 * （ゴミ箱・アーカイブ以外）がある種類だけ出す。AI 未登録の最初の状態では知見・洞察は
 * 作られないので、空のピッカーを開く入口を見せない。モデルを消しただけの人は、
 * 残っているページを引き続き引用できる（左ナビのナレッジと同じ考え方）
 */
export function citeKindsToShow(
  noteIndex: GraphiumIndex | null | undefined,
  aiEnabled: boolean,
  hiddenKinds: ReadonlySet<string> = hiddenKnowledgeKinds(),
): CitePickerKind[] {
  // 使わない設定の種別は、AI や既存ページの有無に関わらず出さない
  const kinds = ALL_CITE_KINDS.filter((kind) => !hiddenKinds.has(KIND_TO_WIKI_KIND[kind]));
  if (aiEnabled) return kinds;
  if (!noteIndex) return [];
  return kinds.filter((kind) =>
    noteIndex.notes.some(
      (n) =>
        n.source === "ai" &&
        n.wikiKind === KIND_TO_WIKI_KIND[kind] &&
        !n.deletedAt &&
        !n.archivedAt,
    ),
  );
}

/** スラッシュメニューに追加する引用挿入アイテム。kinds で出す種類を絞る（既定は両方） */
export function getCiteSlashMenuItems(
  kinds: readonly CitePickerKind[] = ALL_CITE_KINDS,
): SlashMenuItem[] {
  const items: Array<[CitePickerKind, SlashMenuItem]> = [
    [
      "claims",
      createCiteSlashItem(
        "cite.slashClaim",
        "cite.slashClaimSub",
        "claims",
        // 英語コマンド / 日本語表記（漢字・かな）/ ローマ字（IME を介さず絞り込めるように）
        ["claim", "claims", "知見", "ちけん", "chiken"],
        Quote,
      ),
    ],
    [
      "insights",
      createCiteSlashItem(
        "cite.slashInsight",
        "cite.slashInsightSub",
        "insights",
        ["insight", "insights", "洞察", "どうさつ", "dousatsu", "atom"],
        Lightbulb,
      ),
    ],
  ];
  return items.filter(([kind]) => kinds.includes(kind)).map(([, item]) => item);
}
