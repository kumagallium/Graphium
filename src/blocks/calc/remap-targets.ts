// 計算ブロックの書き戻し先を、ブロック id の振り直しに追従させる
//
// 書き戻し先は表の blockId で持つ（writeback.ts の CalcTarget）。テンプレートの
// 差し込み・ブロックの複製・コピペはどれもブロック id を振り直すので、表と計算を
// まとめて運ぶと、計算だけが元の（差し込み先には無い）表を指したまま残り、
// 書き戻しが黙って止まる。
//
// 規則: 書き戻し先の表が「一緒に運ばれた」（idMap に載っている）ときだけ新しい id へ
// 貼り替える。計算だけを運んだときは元の表を指したまま（従来どおり）にする。
// Python ブロックの書き込み先（output.writes。python/tables.ts）も同じ規則で、同じ経路に乗せる。
// チャートの参照先（chart/remap-sources.ts）も同じ。

import { chartSourceIds, remapChartSources } from "../chart/remap-sources";
import { parseCalcTargets, type CalcTargets } from "./writeback";
import { pythonOutputWriteTableIds, remapPythonOutputWrites } from "../python/tables";
import { ownSet } from "../../lib/own-table";

/**
 * props.targets（JSON 文字列）の tableBlockId を idMap で貼り替える。
 * 変化が無ければ null（呼び出し側が書き込みを省けるように）。
 */
export function remapCalcTargetsProp(
  raw: string,
  idMap: ReadonlyMap<string, string>,
): string | null {
  if (!raw) return null;
  const targets = parseCalcTargets(raw);
  let changed = false;
  const next: CalcTargets = {};
  for (const [name, target] of Object.entries(targets)) {
    const newId = idMap.get(target.tableBlockId);
    if (newId && newId !== target.tableBlockId) {
      ownSet(next, name, { ...target, tableBlockId: newId });
      changed = true;
    } else {
      ownSet(next, name, target);
    }
  }
  return changed ? JSON.stringify(next) : null;
}

/**
 * ブロックツリー（エディタに入れる前の複製）の中の計算ブロックを、その場で貼り替える。
 * props は元のノートと共有されていることがあるので、書き換えずに差し替える。
 * テンプレートのように、挿入前のブロックを手元で持てる経路で使う。
 */
export function remapCalcTargetsInBlocks(
  blocks: any[],
  idMap: ReadonlyMap<string, string>,
): void {
  const walk = (list: any[]): void => {
    for (const b of list ?? []) {
      if (b?.type === "calc" && b.props) {
        const next = remapCalcTargetsProp(String(b.props.targets ?? ""), idMap);
        if (next !== null) b.props = { ...b.props, targets: next };
      } else if (b?.type === "python" && b.props) {
        // Python ブロックの書き込み先（output.writes）も同じ規則で貼り替える
        const next = remapPythonOutputWrites(b.props.output, idMap);
        if (next !== null) b.props = { ...b.props, output: next };
      } else if (b?.type === "chart" && b.props) {
        const next = remapChartSources(b.props, idMap);
        if (next !== null) b.props = { ...b.props, ...next };
      }
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
}

/**
 * コピー範囲（blockIds）の中に、同じ範囲の表へ書き戻す計算ブロックや、同じ範囲の表・計算を描くチャートがあるか。
 * あれば貼る側で id の対応を取る必要があるので、クリップボードに id を運ぶ。
 */
export function hasCalcTargetWithin(editor: any, blockIds: readonly string[]): boolean {
  if (!editor || blockIds.length < 2) return false;
  const ids = new Set(blockIds);
  for (const id of blockIds) {
    const block = editor.getBlock?.(id);
    if (block?.type === "python") {
      if (pythonOutputWriteTableIds(block.props?.output).some((tableId) => ids.has(tableId))) return true;
      continue;
    }
    if (block?.type === "chart") {
      if (chartSourceIds(block.props).some((sourceId) => ids.has(sourceId))) return true;
      continue;
    }
    if (block?.type !== "calc") continue;
    const targets = parseCalcTargets(String(block.props?.targets ?? ""));
    if (Object.values(targets).some((t) => ids.has(t.tableBlockId))) return true;
  }
  return false;
}

/**
 * エディタに入った後のブロックを貼り替える。複製・コピペのように、BlockNote が
 * 挿入してから id の対応（idMap: 元 id → 新 id）が分かる経路で使う。
 * 対象は新しく入った側（idMap の値）の計算ブロックだけ。元のブロックには触らない。
 */
export function remapCalcTargetsInEditor(
  editor: any,
  idMap: ReadonlyMap<string, string>,
): void {
  if (!editor || idMap.size === 0) return;
  // 貼り付けで id の対応がずれても、表でも計算でもないブロックを指すことが無いようにする
  const sources = new Map([...idMap].filter(([, id]) => ["table", "calc"].includes(editor.getBlock?.(id)?.type)));
  for (const newId of idMap.values()) {
    const block = editor.getBlock?.(newId);
    if (block?.type === "python") {
      const output = remapPythonOutputWrites(block.props?.output, sources);
      if (output !== null) editor.updateBlock(newId, { props: { output } });
      continue;
    }
    if (block?.type === "chart") {
      const next = remapChartSources(block.props, sources);
      if (next !== null) editor.updateBlock(newId, { props: next });
      continue;
    }
    if (!block || block.type !== "calc") continue;
    const next = remapCalcTargetsProp(String(block.props?.targets ?? ""), sources);
    if (next !== null) editor.updateBlock(newId, { props: { targets: next } });
  }
}
