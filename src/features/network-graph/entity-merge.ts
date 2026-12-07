// 手順グラフで「作った物（出力）」を「同じ名前の材料・道具（入力）」に落としたときの判定。
//
// 同じ名前でも、作った手順と使う手順の間に informed_by が無ければ generator は
// 2 つを別の Entity のまま残す（同名の別物でありうるため）。利用者が線を引いて
// 「同じ物」と示したら、その informed_by を張ればよい — 張る相手をここで決める。
// 名前を書き換えてまでまとめることはしない（知らないうちに記録が変わらないように）。

import { splitAttrLabel, type FlowEntity, type FlowGraphData } from "./activity-graph-adapter";

export type EntityMergeJudgement =
  | { ok: true; producer: string; consumers: string[] }
  | { ok: false; reason: "not-entities" | "not-mergeable" | "name-mismatch" | "attr-conflict" };

/** generator の unification と同じ正規化（前後の空白・大文字小文字・連続する空白を無視） */
export function mergeLabelKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, " ");
}

/** 同じ項目に、空でない別の値が書いてあるか（generator は食い違う 2 つをまとめない） */
function attrsConflict(a: FlowEntity, b: FlowEntity): boolean {
  const values = new Map<string, string>();
  for (const attr of a.attrs) {
    const { key, value } = splitAttrLabel(attr.label);
    if (key && value) values.set(key, value);
  }
  return b.attrs.some((attr) => {
    const { key, value } = splitAttrLabel(attr.label);
    return !!key && !!value && values.has(key) && values.get(key) !== value;
  });
}

/**
 * sourceId（出力の Entity）を targetId（入力の Entity）に落としたとき、まとめられるか。
 * まとめられるなら、informed_by を張る組（使う手順 → 作った手順）を返す。
 */
export function judgeEntityMerge(graph: FlowGraphData, sourceId: string, targetId: string): EntityMergeJudgement {
  const source = graph.entities.find((e) => e.id === sourceId);
  const target = graph.entities.find((e) => e.id === targetId);
  if (!source || !target || sourceId === targetId) return { ok: false, reason: "not-entities" };

  // 落とす側は「このノートの手順が作った物」。別ノート由来の物は相手のノートを書けない
  const producer = graph.edges.find((e) => e.kind === "generates" && e.target === sourceId)?.source;
  if (!producer || source.externalOrigin) return { ok: false, reason: "not-mergeable" };
  // 受ける側は「まだ誰も作っていない材料・道具」。出力どうしは別の生成物でありうる
  const targetIsInput = target.kind === "material" || target.kind === "tool";
  const targetGenerated = graph.edges.some((e) => e.kind === "generates" && e.target === targetId);
  if (!targetIsInput || targetGenerated || target.externalOrigin) return { ok: false, reason: "not-mergeable" };

  if (mergeLabelKey(source.label) !== mergeLabelKey(target.label)) return { ok: false, reason: "name-mismatch" };
  // ここから下は generator がまとめない組。線だけ張ると、まとまらないまま「〜の結果」の
  // 仮ノードが出ることがあるので、張る前に断る
  if (attrsConflict(source, target)) return { ok: false, reason: "attr-conflict" };
  // 同じ表に同じ名前で 2 行書いたのは「別の物」という意図
  const twin = graph.entities.some(
    (e) =>
      e.id !== target.id &&
      !!target.tableRef &&
      e.tableRef?.blockId === target.tableRef.blockId &&
      mergeLabelKey(e.label) === mergeLabelKey(target.label),
  );
  if (twin) return { ok: false, reason: "not-mergeable" };

  // 同名の材料は複数の手順で 1 つに束ねられていることがある。使っている手順すべてに張る
  const editable = new Set(graph.steps.filter((s) => !s.externalOrigin && !s.noteRef).map((s) => s.id));
  const consumers = [
    ...new Set(
      graph.edges
        .filter((e) => e.kind === "used" && e.source === targetId && e.target !== producer && editable.has(e.target))
        .map((e) => e.target),
    ),
  ];
  if (!editable.has(producer) || consumers.length === 0) return { ok: false, reason: "not-mergeable" };
  return { ok: true, producer, consumers };
}
