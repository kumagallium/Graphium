// 他人の中身を描く画面（共有ノート・共有テンプレート）からコピー・ドラッグした中身の関所。
// エディタに入る直前の形（解析済みの Slice）に当てる。
//
// ブロックの形のまま入るので、取り込み・差し込み（features/template/foreign-template-gate.ts）と
// 同じ規則を通す:
// - MCP の画面: 押すまで読み込まない
// - 計算ブロックの書き戻し先と、Python ブロックの残した結果の書き込み先: 一緒に運んだ表を指すものだけ残す。
//   残したものは、貼った表の新しい id へ張り替える
// - 会議の文字起こしブロックの控え（ほかのブロック・ノートの id）: 空に戻す
// - この端末の素材・ノートを id で指す参照: 外す（blocks/foreign-refs.ts）
//
// 書き込み先を「一緒に運んだ表」に限る理由: 書き込み先は表のブロック id で持つ。他人の中身は id を
// 自由に決められるので、利用者の表と同じ id を書けば、貼っただけで利用者の表が書き換わる。
//
// 張り替えをここで済ませる理由: 貼り付けと、別のエディタへのドロップでは、BlockNote がブロックの id を
// 先に外す（あとで振り直す）。ここに届く Slice からは「どの表が一緒に来たか」が id では分からないので、
// 解析した直後に表の id の並びを控えておき（sharedTableIds）、並びの位置で対応を取る。
// 貼ったあとの張り替え（calc/remap-targets.ts の remapCalcTargetsInEditor）は、コピーの束があるときだけ
// 動き、対応も推定なので、それには頼らない。

import { Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import {
  calcTargetsWithin,
  MEETING_REFERENCE_PROPS,
  pythonOutputWithin,
} from "../features/template/foreign-template-gate";
import { isLocalItemId } from "../features/sharing/local-refs";
import { remapCalcTargetsProp } from "./calc/remap-targets";
import { parseCalcTargets } from "./calc/writeback";
import { localRefJudgeOf, propsWithoutLocalRefs, type LocalRefJudge } from "./foreign-refs";
import { MCP_APP_OPEN_GATE_AI } from "./mcp-app/panel-props";
import { newBlockId } from "./open-editor-on-insert";
import { pythonOutputWriteTableIds, remapPythonOutputWrites } from "./python/tables";

/** 表を文書の順にたどる。container は、その表を持つブロック（id の持ち主）。無ければ null */
function eachTable(
  fragment: Fragment,
  parent: PMNode | null,
  visit: (container: PMNode | null) => void,
): void {
  fragment.forEach((node) => {
    if (node.type.name === "table") visit(parent?.type.name === "blockContainer" ? parent : null);
    else if (!node.isLeaf) eachTable(node.content, node, visit);
  });
}

/**
 * 中身の中の表の id を、文書の順に並べる（id の無い表は null）。
 * 解析した直後（id が外される前）に呼んで、gateSharedSlice に渡す
 */
export function sharedTableIds(slice: Slice): (string | null)[] {
  const ids: (string | null)[] = [];
  eachTable(slice.content, null, (container) => {
    const id = container?.attrs.id;
    ids.push(typeof id === "string" && id ? id : null);
  });
  return ids;
}

/** 中身の中の計算・Python が書き込む先の表の id */
function writeTargetIds(fragment: Fragment, out: Set<string>): Set<string> {
  fragment.forEach((node) => {
    if (node.type.name === "calc") {
      for (const target of Object.values(parseCalcTargets(String(node.attrs.targets ?? "")))) {
        out.add(target.tableBlockId);
      }
    } else if (node.type.name === "python") {
      for (const id of pythonOutputWriteTableIds(node.attrs.output)) out.add(id);
    } else if (!node.isLeaf) {
      writeTargetIds(node.content, out);
    }
  });
  return out;
}

/**
 * 他人の中身を描く画面から来た中身を、関所に通した写しを返す。1 つも変えなければ、受け取った Slice を返す。
 * carried は、解析した直後の表の id の並び（sharedTableIds）。無いとき・表の数が合わないときは、
 * どの表が一緒に来たかを確かめられないので、書き込み先をすべて外す。
 * judge は、素材・ノートを id で指す参照を残すかの答え方。既定は、この端末に無いものだけを残す
 */
export function gateSharedSlice(
  slice: Slice,
  carried: readonly (string | null)[] | null = null,
  judge: LocalRefJudge = localRefJudgeOf({ isLocalId: isLocalItemId }),
): Slice {
  const containers: (PMNode | null)[] = [];
  eachTable(slice.content, null, (container) => containers.push(container));

  // 一緒に運んだ表のうち、中身の計算・Python が書き込むものに新しい id を振る（元の id → 新しい id）
  const renamed = new Map<string, string>();
  const idAt = new Map<number, string>();
  if (carried && carried.length === containers.length) {
    const wanted = writeTargetIds(slice.content, new Set());
    carried.forEach((id, index) => {
      if (!id || !wanted.has(id) || renamed.has(id) || !containers[index]) return;
      const fresh = newBlockId();
      renamed.set(id, fresh);
      idAt.set(index, fresh);
    });
  }
  const carriedIds: ReadonlySet<string> = new Set(renamed.keys());

  let tableIndex = 0;
  const walk = (fragment: Fragment): Fragment => {
    let out: PMNode[] | null = null;
    fragment.forEach((node, _offset, i) => {
      const name = node.type.name;
      let attrs: Record<string, unknown> = node.attrs;
      if (name === "table") {
        tableIndex++;
      } else if (name === "blockContainer" && node.firstChild?.type.name === "table") {
        // この中の表が、次に数える表（表は入れ子にならない）
        const fresh = idAt.get(tableIndex);
        if (fresh) attrs = { ...attrs, id: fresh };
      } else if (name === "mcpApp") {
        if (attrs.openGate !== MCP_APP_OPEN_GATE_AI) attrs = { ...attrs, openGate: MCP_APP_OPEN_GATE_AI };
      } else if (name === "calc") {
        const kept = calcTargetsWithin(attrs.targets, carriedIds) ?? attrs.targets;
        const targets = typeof kept === "string" ? remapCalcTargetsProp(kept, renamed) ?? kept : kept;
        if (targets !== attrs.targets) attrs = { ...attrs, targets };
      } else if (name === "python") {
        const kept = pythonOutputWithin(attrs.output, carriedIds) ?? attrs.output;
        const output = remapPythonOutputWrites(kept, renamed) ?? kept;
        if (output !== attrs.output) attrs = { ...attrs, output };
      } else if (name === "meetingTranscript") {
        for (const key of MEETING_REFERENCE_PROPS) {
          if (attrs[key] === undefined || attrs[key] === "") continue;
          if (attrs === node.attrs) attrs = { ...attrs };
          attrs[key] = "";
        }
      }
      attrs = propsWithoutLocalRefs(name, attrs, judge) ?? attrs;
      const content = node.isLeaf ? node.content : walk(node.content);
      const next =
        attrs === node.attrs && content === node.content ? node : node.type.create(attrs, content, node.marks);
      if (next !== node) out ??= sliceOf(fragment, i);
      out?.push(next);
    });
    return out ? Fragment.fromArray(out) : fragment;
  };
  const content = walk(slice.content);
  return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
}

/** fragment の先頭から count 個の子 */
function sliceOf(fragment: Fragment, count: number): PMNode[] {
  const out: PMNode[] = [];
  for (let i = 0; i < count; i++) out.push(fragment.child(i));
  return out;
}
