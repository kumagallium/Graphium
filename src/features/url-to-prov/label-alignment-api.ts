// 手順抽出の結果を保存する前に名寄せする（段 1 表記ゆれ＋段 2 同じ概念）。
//
// 一括抽出では論文ごとの抽出が並列に走る。名寄せまで並列にすると、同じ回の論文どうしが
// 互いの名前を知らないまま保存され、Calcination と calcining が別々のノードになる。
// そこで名寄せ（と、その結果を書庫の名前に足すところ）だけを 1 本の列に並べる。
// 先に済んだ論文の名前は、ノート一覧の索引に載る前でも、次の論文の名寄せに使われる。
//
// 段 2（AI）が失敗しても取り込みは止めない。段 1 の結果だけで保存する。

import { apiBase } from "../../lib/platform";
import { getPreciseModelName } from "../settings/store";
import { getAiExcluded } from "../source-trust/ai-gate";
import { provHeaders } from "./prov-ingester-api";
import type { ProvIngesterBlock } from "./prov-note-builder";
import type { ProvVocabulary } from "./label-vocabulary";
import {
  alignBySpelling,
  applyLabelMapping,
  collectBlockLabels,
  mergeMappings,
  unionVocabulary,
  type AlignmentChange,
  type LabelMapping,
} from "./label-alignment";
import { applyLabelMappingToMarkdown, collectMarkdownLabels, hasLabelMarkers } from "./markdown-label-alignment";

export type AlignedBlocks = {
  blocks: ProvIngesterBlock[];
  changes: AlignmentChange[];
};

/** この画面を開いてから名寄せを済ませた名前（索引に載るまでのつなぎ） */
let sessionLabels: ProvVocabulary = { step: [], material: [], tool: [], output: [], attributeKey: [] };
/** sessionLabels を覚えている間の、「参照しない」の資料の並び */
let sessionExcluded = "";
/** 名寄せの列。前の論文の名寄せが済んでから次に進む */
let chain: Promise<unknown> = Promise.resolve();

/**
 * 「参照しない」の資料が変わったら、覚えた名前を忘れる（どの名前がどの資料から来たかは覚えていないので、
 * あとから外した資料の名前だけを除くことはできない）。索引に載った名前は、呼び出し側が渡す一覧に残る
 */
function forgetLabelsWhenExcludedChange(): void {
  const { noteIds, mediaIds } = getAiExcluded();
  const excluded = [...noteIds, ...mediaIds].join("|");
  if (excluded === sessionExcluded) return;
  sessionExcluded = excluded;
  sessionLabels = { step: [], material: [], tool: [], output: [], attributeKey: [] };
}

async function requestConceptAlignment(
  unmatched: ProvVocabulary,
  candidates: ProvVocabulary,
): Promise<LabelMapping> {
  const res = await fetch(`${apiBase()}/prov/align-labels`, {
    method: "POST",
    headers: provHeaders(),
    body: JSON.stringify({
      labels: unmatched,
      candidates,
      ...(getPreciseModelName() ? { model: getPreciseModelName() } : {}),
    }),
  });
  if (!res.ok) throw new Error(`align-labels failed (${res.status})`);
  const json = (await res.json()) as { mapping?: LabelMapping };
  return json.mapping ?? {};
}

/**
 * 抽出結果のブロックを書庫の名前に寄せる。呼び出しは 1 本の列に並ぶ。
 * @param inventory 書庫で使われている名前（collectLabelInventory）
 * @param options.useAi 段 2（AI）を使うか。既定 true
 */
export async function alignExtractedBlocks(
  blocks: ProvIngesterBlock[],
  inventory: ProvVocabulary,
  options: { useAi?: boolean } = {},
): Promise<AlignedBlocks> {
  const { result, changes } = await enqueueAlignment(
    collectBlockLabels(blocks),
    inventory,
    options.useAi !== false,
    (mapping) => {
      const aligned = applyLabelMapping(blocks, mapping);
      return { result: aligned, labels: collectBlockLabels(aligned) };
    },
  );
  return { blocks: result, changes };
}

/**
 * チャットの答え（ラベルの印付き Markdown）の名前を書庫の名前に寄せる。
 * 印が無ければそのまま返す（AI も呼ばない）。論文の名寄せと同じ列に並ぶので、
 * 寄せた名前は次の挿入・次の論文の名寄せからも見える。
 */
export async function alignAnswerMarkdown(
  markdown: string,
  inventory: ProvVocabulary,
  options: { useAi?: boolean } = {},
): Promise<{ markdown: string; changes: AlignmentChange[] }> {
  if (!hasLabelMarkers(markdown)) return { markdown, changes: [] };
  const { result, changes } = await enqueueAlignment(
    collectMarkdownLabels(markdown),
    inventory,
    options.useAi !== false,
    (mapping) => {
      const aligned = applyLabelMappingToMarkdown(markdown, mapping);
      return { result: aligned, labels: collectMarkdownLabels(aligned) };
    },
  );
  return { markdown: result, changes };
}

/**
 * 名前の一覧から寄せ方の表を作って当てる（呼び出しは 1 本の列に並ぶ）。
 * apply は寄せ方の表を当てた結果と「寄せたあとの名前」を返す。後者は次の名寄せから見える。
 */
function enqueueAlignment<T>(
  labels: ProvVocabulary,
  inventory: ProvVocabulary,
  useAi: boolean,
  apply: (mapping: LabelMapping) => { result: T; labels: ProvVocabulary },
): Promise<{ result: T; changes: AlignmentChange[] }> {
  const run = async () => {
    forgetLabelsWhenExcludedChange();
    const known = unionVocabulary(inventory, sessionLabels);
    const spelling = alignBySpelling(labels, known);
    let mapping = spelling.mapping;
    const changes = [...spelling.changes];
    // 新しい名前と書庫の名前が同じ種類にそろっていなければ、AI に聞くことは無い（往復を省く）
    if (useAi && hasConceptWork(spelling.unmatched, known)) {
      try {
        const concept = await requestConceptAlignment(spelling.unmatched, known);
        for (const [kind, m] of Object.entries(concept) as [keyof ProvVocabulary, Record<string, string>][]) {
          for (const [from, to] of Object.entries(m)) changes.push({ kind, from, to, via: "concept" });
        }
        mapping = mergeMappings(mapping, concept);
      } catch (err) {
        console.warn("[label-alignment] 同じ概念の名寄せに失敗。表記ゆれだけで寄せる", err);
      }
    }
    const applied = apply(mapping);
    // 寄せたあとの名前を、次の名寄せから見えるようにする
    sessionLabels = unionVocabulary(sessionLabels, applied.labels);
    return { result: applied.result, changes };
  };
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

function hasConceptWork(unmatched: ProvVocabulary, known: ProvVocabulary): boolean {
  return (Object.keys(unmatched) as (keyof ProvVocabulary)[]).some(
    (k) => (unmatched[k]?.length ?? 0) > 0 && (known[k]?.length ?? 0) > 0,
  );
}

/** テスト用: 列と、この画面で覚えた名前を空に戻す */
export function resetLabelAlignmentSession(): void {
  sessionLabels = { step: [], material: [], tool: [], output: [], attributeKey: [] };
  sessionExcluded = "";
  chain = Promise.resolve();
}
