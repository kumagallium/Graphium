// 他人が作ったテンプレートを手元に入れる前の関所。
//
// テンプレートは他人が中身を決められる。差し込むと利用者のノートのブロックになるので、
// 「ほかのブロックやノートを id で指して、そこへ書く・そこから読む」欄は、テンプレートの中を指すものだけを残す。
//
// - 計算ブロックの書き戻し先（targets）と、Python ブロックの残した結果の書き込み先（output の writes・tableWrites）:
//   テンプレートの中の表を指すものだけ残す。一緒に運ばれる表への書き込みは今までどおり動く
//   （差し込みのときに、表と同じ新しい id へ貼り替わる。calc/remap-targets.ts）
// - 会議の文字起こしブロックの控え（書き出したブロック・要約・メモや議事録のノートの id）: 空に戻す。
//   ブロックの id は差し込みで振り直されるので、もともと引き継がれない
// - MCP の画面: 押すまで読み込まない（mcp-app/foreign-gate.ts）
//
// 通す経路は、共有テンプレートの差し込み（insert.ts）とテンプレートのファイルの取り込み（template-file.ts）。
// 他人の中身を描く画面からのコピー・ドラッグは、同じ規則をエディタに入る直前の形に当てる
// （blocks/shared-slice-gate.ts）。
// 改訂案・提案の取り込みは、計算の書き戻し先を差分に出し、Python の結果からは書き込みの控えを外す
// （sharing/proposal-block-text.ts）。

import { gateForeignPanels } from "../../blocks/mcp-app/foreign-gate";
import { parseCalcTargets, type CalcTargets } from "../../blocks/calc/writeback";
import { parsePythonOutput, stringifyPythonOutput } from "../python-block/python";
import { ownSet } from "../../lib/own-table";
import { isPlainObject } from "../../lib/shape";

/** 会議の文字起こしブロックが持つ、ほかのブロック・ノートの id の控え（とその対の印） */
export const MEETING_REFERENCE_PROPS = [
  "writtenBlockIds",
  "summaryBlockIds",
  "summaryHash",
  "summaryShape",
  "expandedBlockIds",
  "memoNoteIds",
  "minutesNoteId",
] as const;

/** 計算・Python の書き込み先になるブロック。ふつうの表と、CSV などを読み込んだデータ表 */
const WRITABLE_TABLE_TYPES: ReadonlySet<unknown> = new Set(["table", "dataTable"]);

function collectTableIds(blocks: readonly unknown[], out: Set<string>): Set<string> {
  for (const block of blocks) {
    if (!isPlainObject(block)) continue;
    if (WRITABLE_TABLE_TYPES.has(block.type) && typeof block.id === "string" && block.id) out.add(block.id);
    if (Array.isArray(block.children)) collectTableIds(block.children, out);
  }
  return out;
}

/** 計算の書き戻し先を、tables の中の表を指すものだけにした保存形。変わらなければ null */
export function calcTargetsWithin(raw: unknown, tables: ReadonlySet<string>): string | null {
  if (typeof raw !== "string" || raw === "") return null;
  const kept: CalcTargets = {};
  let count = 0;
  for (const [name, target] of Object.entries(parseCalcTargets(raw))) {
    if (!tables.has(target.tableBlockId)) continue;
    ownSet(kept, name, target);
    count++;
  }
  // 読めた分だけを書き直す（読み手ごとの解釈の違いに頼らない）。計算ブロックが保存する形と同じ
  const next = count > 0 ? JSON.stringify(kept) : "";
  return next === raw ? null : next;
}

/** Python の残した結果を、tables の中の表への書き込みだけにした保存形。変わらなければ null */
export function pythonOutputWithin(raw: unknown, tables: ReadonlySet<string>): string | null {
  const output = parsePythonOutput(raw);
  if (!output) return null;
  const writes = output.writes?.filter((w) => tables.has(w.tableBlockId));
  const tableWrites = output.tableWrites?.filter((w) => tables.has(w.tableBlockId));
  if (writes?.length === output.writes?.length && tableWrites?.length === output.tableWrites?.length) return null;
  const { writes: _writes, tableWrites: _tableWrites, ...rest } = output;
  return stringifyPythonOutput({
    ...rest,
    ...(writes && writes.length > 0 ? { writes } : {}),
    ...(tableWrites && tableWrites.length > 0 ? { tableWrites } : {}),
  });
}

/** このブロックの props を関所に通した結果。変わらなければ null */
function gatedProps(type: unknown, props: Record<string, unknown>, tables: ReadonlySet<string>): Record<string, unknown> | null {
  if (type === "calc") {
    const targets = calcTargetsWithin(props.targets, tables);
    return targets === null ? null : { ...props, targets };
  }
  if (type === "python") {
    const output = pythonOutputWithin(props.output, tables);
    return output === null ? null : { ...props, output };
  }
  if (type === "meetingTranscript") {
    let next: Record<string, unknown> | null = null;
    for (const key of MEETING_REFERENCE_PROPS) {
      if (props[key] === undefined || props[key] === "") continue;
      next ??= { ...props };
      next[key] = "";
    }
    return next;
  }
  return null;
}

/**
 * テンプレートの外を指す書き込み先・控えを外した写しを返す（元の木は変えない）。
 * 外すものが無ければ、元の配列をそのまま返す。
 */
export function dropOutsideReferences<T>(blocks: readonly T[]): T[] {
  const tables = collectTableIds(blocks, new Set());
  const visit = (list: readonly T[]): T[] => {
    let out: T[] | null = null;
    list.forEach((block, i) => {
      let next: T = block;
      if (isPlainObject(block)) {
        const props = isPlainObject(block.props) ? gatedProps(block.type, block.props, tables) : null;
        const children = Array.isArray(block.children) ? visit(block.children as T[]) : null;
        if (props || (children && children !== block.children)) {
          next = { ...block, ...(props ? { props } : {}), ...(children ? { children } : {}) } as T;
        }
      }
      if (next !== block) out ??= list.slice(0, i);
      out?.push(next);
    });
    return out ?? (list as T[]);
  };
  return visit(blocks);
}

/** 他人が作ったテンプレートのブロックを、手元に入れる前に通す */
export function gateForeignTemplateBlocks<T>(blocks: readonly T[]): T[] {
  return dropOutsideReferences(gateForeignPanels(blocks));
}
