// チャットの書き換えの道具（ブラウザで実行する。サーバーの代理は client-tool-bridge.ts）
//   read_for_edit: 対象のノート・スキルを、ブロックの番号（b1 …）付きで読む
//   propose_edit:  変更を修正案として出す。その場では書き換えない（回答の下のカードで利用者が反映する）
//   propose_chart_style: チャートの見た目（図の型の形）と、系列の列の選び直しを修正案として出す（同じカードに並ぶ）
//   propose_new_chart: ノートの中の表から、新しいチャートを足す案を出す（同じカードに並ぶ）
//   propose_calc: 計算ブロックを足す・既存の計算ブロックの式を書き直す案を出す（その場で一度評価し、エラーは AI に返す）
//   propose_python: Python ブロックを足す案を出す（動かさない。表の名前の食い違いだけ AI に返す）
// 番号は read_for_edit で読んだ時点のブロックに振る。propose_edit はその時点の本文を before に控え、
// 反映するときに今の本文と照らす（edit-ops.ts）。

import type { ChatEditChange, ChatEditProposal } from "../../../lib/document-types";
import { getEditFileHost, readTargetBlocks, readTargetCaptions, type EditTarget } from "./controller";
import { CHART_BLOCK_TYPE, buildChartStyleChange, buildNewChart, chartRawConfig, findBlockById, sameChartConfig } from "./chart-style";
import { parseNewBlock, serializeNewBlock } from "./new-block";
import { isVariableName } from "../../../blocks/calc/familiar";
import { buildTableIndex, collectTableColumns } from "../../../blocks/calc/table-scope";
import {
  CALC_BLOCK_TYPE,
  calcReadTableIds,
  calcTableNames,
  checkCalcSource,
  cleanCalcName,
  calcReadsColumn,
  isUncomputableOnly,
  compareCalcColumns,
  describeMismatches,
  textForAi,
  type CalcColumnCheck,
  type CalcWriteTo,
  describeCalcTrial,
  normalizeCalcSource,
  serializeCalcRewrite,
  trialEvaluateCalc,
} from "./calc-proposal";
import { formatBlocksForAi, listBlocksForEdit, markdownToNewBlocks, type BlockForEdit } from "./edit-ops";
import { PYTHON_BLOCK_TYPE, checkPythonCode, normalizePythonCode, pythonReadTableIds, pythonTableNamesInCode } from "./python-proposal";
import { withoutExcludedTables } from "../../source-trust/excluded-tables";
import { ownGet } from "../../../lib/own-table";

export const READ_FOR_EDIT_TOOL = "read_for_edit";
export const PROPOSE_EDIT_TOOL = "propose_edit";
export const PROPOSE_CHART_STYLE_TOOL = "propose_chart_style";
export const PROPOSE_NEW_CHART_TOOL = "propose_new_chart";
export const PROPOSE_CALC_TOOL = "propose_calc";
export const PROPOSE_PYTHON_TOOL = "propose_python";
export const EDIT_TOOL_NAMES = [
  READ_FOR_EDIT_TOOL,
  PROPOSE_EDIT_TOOL,
  PROPOSE_CHART_STYLE_TOOL,
  PROPOSE_NEW_CHART_TOOL,
  PROPOSE_CALC_TOOL,
  PROPOSE_PYTHON_TOOL,
] as const;

/** 1 回の提案で出せる変更の上限（カードが読み切れる量に抑える） */
const MAX_CHANGES = 20;
/** 1 つの変更の本文の上限 */
const MAX_TEXT_CHARS = 4000;

export type EditToolSession = {
  toolNames: string[];
  execute(name: string, input: Record<string, unknown>): Promise<string>;
  /** この回答で出した修正案（対象ごとに 1 件） */
  proposals(): ChatEditProposal[];
};

/** AI が渡した番号をエラー文に戻すときの形（英数字だけ・短く） */
const safeHandle = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20);

type ReadState = { target: EditTarget; blocks: Map<string, BlockForEdit> };

const keyOf = (t: EditTarget) => `${t.kind}:${t.id}`;

/**
 * AI に見せる・AI の案を試すときの本文。「参照しない」の素材を開くデータ表は、素材をまだ読めていないときと同じ形にする
 *（列名も、計算の試しの結果に出る値も渡さない）。案を反映するときの照合と書き込みは、元の本文で行う（controller.ts）
 */
async function readBlocksForAi(target: EditTarget): Promise<any[] | null> {
  const blocks = await readTargetBlocks(target);
  return blocks && withoutExcludedTables(blocks);
}

export function createEditToolSession(opts: {
  currentNoteId?: string | null;
  /** フォルダで範囲を絞った会話では、読める・直せるノートも同じ範囲に閉じる（検索の道具と同じ柵） */
  onlyIds?: ReadonlySet<string>;
  /** 添えたノートだけの会話。onlyIds の外はノートもスキルも、有無を含めて返さない */
  onlyListed?: boolean;
}): EditToolSession {
  const reads = new Map<string, ReadState>();
  const proposals = new Map<string, ChatEditProposal>();

  const resolve = (ref: unknown): EditTarget | string => {
    const host = getEditFileHost();
    if (!host) return "Error: editing is not available right now.";
    const text = typeof ref === "string" ? ref.trim() : "";
    if (!text) return "Error: target is required.";
    const r = host.resolveTarget(text.slice(0, 300), {
      currentNoteId: opts.currentNoteId,
      onlyIds: opts.onlyIds,
      onlyListed: opts.onlyListed,
    });
    if ("error" in r) return `Error: ${r.error}`;
    return r;
  };

  const readForEdit = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    const blocks = await readBlocksForAi(target);
    if (!blocks) return `Error: could not read "${target.title}".`;
    // スキルの先頭の区切りの見出し（Prompt Template）は本文ではないので出さない
    const skip = new Set<string>();
    if (target.kind === "skill" && blocks[0]?.type === "heading") skip.add(blocks[0].id);
    const list = listBlocksForEdit(blocks, skip, target.kind === "note" ? await readTargetCaptions(target) : {});
    reads.set(keyOf(target), { target, blocks: new Map(list.map((b) => [b.handle, b])) });
    const kind = target.kind === "skill" ? "Skill" : "Note";
    const body = list.length > 0 ? formatBlocksForAi(list) : "(no blocks)";
    return `${kind} "${target.title}" — blocks for editing:\n${body}`;
  };

  const proposeEdit = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    const state = reads.get(keyOf(target));
    if (!state) return `Error: call ${READ_FOR_EDIT_TOOL} for "${target.title}" first.`;
    const raw = Array.isArray(input.changes) ? input.changes : [];
    if (raw.length === 0) return "Error: changes is required.";
    if (raw.length > MAX_CHANGES) return `Error: at most ${MAX_CHANGES} changes per call.`;

    const changes: ChatEditChange[] = [];
    const problems: string[] = [];
    for (const [i, c] of raw.entries()) {
      const item = (c ?? {}) as Record<string, unknown>;
      const op = item.op === "replace" || item.op === "insert_after" || item.op === "delete" ? item.op : null;
      const handle = typeof item.block === "string" ? item.block.trim().replace(/^\[|\]$/g, "") : "";
      const block = state.blocks.get(handle);
      const text = typeof item.text === "string" ? item.text.slice(0, MAX_TEXT_CHARS) : "";
      if (!op) {
        problems.push(`#${i + 1}: op must be replace, insert_after, or delete`);
        continue;
      }
      if (!block) {
        problems.push(`#${i + 1}: unknown block "${handle}"`);
        continue;
      }
      if ((op === "replace" || op === "delete") && !block.rewritable) {
        problems.push(`#${i + 1}: ${handle} is read-only (links, mentions, math, or a non-text block such as a table or image); it cannot be rewritten or deleted, but you can add a new block after it`);
        continue;
      }
      if (op === "delete" && block.hasChildren) {
        problems.push(`#${i + 1}: ${handle} has child blocks and cannot be deleted`);
        continue;
      }
      if (op !== "delete" && markdownToNewBlocks(text).length === 0) {
        problems.push(`#${i + 1}: text is required for ${op}`);
        continue;
      }
      changes.push({
        id: crypto.randomUUID(),
        op: op === "insert_after" ? "insert" : op,
        blockId: block.id,
        before: block.markdown,
        ...(op !== "delete" ? { after: text.trim() } : {}),
      });
    }
    if (changes.length === 0) return `Error: no valid changes. ${problems.join("; ")}`;

    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const prev = proposals.get(keyOf(target));
    proposals.set(keyOf(target), {
      id: prev?.id ?? crypto.randomUUID(),
      target,
      ...(reason || prev?.reason ? { reason: reason || prev?.reason } : {}),
      changes: [...(prev?.changes ?? []), ...changes],
    });
    const skipped = problems.length > 0 ? ` Skipped: ${problems.join("; ")}.` : "";
    return (
      `Proposed ${changes.length} change(s) to "${target.title}". Nothing has been changed yet: ` +
      `the user sees them as cards under your answer and chooses whether to apply each one.${skipped}`
    );
  };

  /** 注釈の消毒で落ちたものを、AI に返す文の末尾に足す（黙って落とさない） */
  const noteTail = (notes: string[] | undefined): string =>
    notes && notes.length > 0 ? ` Some annotation items were left out: ${notes.join("; ")}. Tell the user, or propose again with them fixed.` : "";

  const proposeChartStyle = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    const state = reads.get(keyOf(target));
    if (!state) return `Error: call ${READ_FOR_EDIT_TOOL} for "${target.title}" first.`;
    const handle = typeof input.block === "string" ? input.block.trim().replace(/^\[|\]$/g, "") : "";
    const info = state.blocks.get(handle);
    if (!info) return `Error: unknown block "${handle}".`;
    if (info.chartConfig === undefined) return `Error: ${handle} is not a chart.`;
    // 今のチャートを読み直し、読んだ後に変わっていれば読み直させる（古い設定に重ねて人の変更を消さない）
    const blocks = await readBlocksForAi(target);
    const block = blocks ? findBlockById(blocks, info.id) : null;
    if (!blocks || !block || block.type !== "chart") return `Error: ${handle} is gone. Call ${READ_FOR_EDIT_TOOL} again.`;
    if (!sameChartConfig(chartRawConfig(block), info.chartConfig)) {
      return `Error: the chart changed after you read it. Call ${READ_FOR_EDIT_TOOL} again.`;
    }
    const built = buildChartStyleChange({ block, blocks, figureType: input.figureType, series: input.series, annotations: input.annotations });
    if (!built.ok) return `Error: ${built.error}`;

    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const prev = proposals.get(keyOf(target));
    // 同じチャートへの提案を出し直したときは、前の案を置き換える
    const kept = (prev?.changes ?? []).filter((c) => !(c.op === "chart" && c.blockId === info.id));
    proposals.set(keyOf(target), {
      id: prev?.id ?? crypto.randomUUID(),
      target,
      ...(reason || prev?.reason ? { reason: reason || prev?.reason } : {}),
      changes: [...kept, { id: crypto.randomUUID(), op: "chart", blockId: info.id, before: built.before, after: built.after }],
    });
    return (
      `Proposed a style change to the chart ${handle} in "${target.title}". Nothing has been changed yet: ` +
      "the user sees what would change as a card under your answer and chooses whether to apply it." +
      noteTail(built.notes)
    );
  };

  const proposeNewChart = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    if (target.kind !== "note") return "Error: a chart can only be added to a note.";
    const state = reads.get(keyOf(target));
    if (!state) return `Error: call ${READ_FOR_EDIT_TOOL} for "${target.title}" first.`;
    const clean = (v: unknown) => (typeof v === "string" ? v.trim().replace(/^\[|\]$/g, "") : "");
    const rawSeries = Array.isArray(input.series) ? input.series : [];
    if (rawSeries.length === 0) return "Error: series is required.";
    // 表はブロックの番号（b3 など）で受け、読んだ時点のブロック ID に直す
    const series: Array<Record<string, unknown>> = [];
    for (const [i, item] of rawSeries.entries()) {
      const s = (item ?? {}) as Record<string, unknown>;
      const handle = clean(s.table);
      const info = state.blocks.get(handle);
      if (!info) return `Error: series #${i + 1}: unknown block "${safeHandle(handle)}". Use the handle of a table from ${READ_FOR_EDIT_TOOL}.`;
      if (info.table === undefined) return `Error: series #${i + 1}: ${handle} is not a table a chart can read.`;
      const { table: _table, ...columns } = s;
      series.push({ ...columns, sourceBlockId: info.id });
    }
    // 置く場所: 指定が無ければ、最初の系列の表のすぐ後ろ
    const afterHandle = clean(input.after);
    const anchor = afterHandle ? state.blocks.get(afterHandle) : state.blocks.get(clean((rawSeries[0] as Record<string, unknown>).table));
    if (!anchor) return `Error: unknown block "${safeHandle(afterHandle)}" for after.`;
    // 置けるのは、使う表の直後か、本文のあるブロックの直後（カードに場所を出せる所だけ）
    if (!series.some((x) => x.sourceBlockId === anchor.id) && anchor.markdown.trim() === "") {
      return "Error: after must be one of the tables the chart reads, or a block with text.";
    }
    const prevCount = (proposals.get(keyOf(target))?.changes ?? []).length;
    if (prevCount >= MAX_CHANGES) return `Error: at most ${MAX_CHANGES} changes per answer.`;
    const blocks = await readBlocksForAi(target);
    if (!blocks || !findBlockById(blocks, anchor.id)) return `Error: the note changed after you read it. Call ${READ_FOR_EDIT_TOOL} again.`;
    const built = buildNewChart({ blocks, series, figureType: input.figureType, annotations: input.annotations });
    if (!built.ok) return `Error: ${built.error}`;

    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const prev = proposals.get(keyOf(target));
    // 同じ場所へのチャートの案を出し直したときは、前の案を置き換える
    const kept = (prev?.changes ?? []).filter((c) => !(c.op === "block" && c.blockId === anchor.id));
    proposals.set(keyOf(target), {
      id: prev?.id ?? crypto.randomUUID(),
      target,
      ...(reason || prev?.reason ? { reason: reason || prev?.reason } : {}),
      changes: [
        ...kept,
        {
          id: crypto.randomUUID(),
          op: "block",
          blockId: anchor.id,
          before: anchor.markdown,
          after: serializeNewBlock({ type: CHART_BLOCK_TYPE, props: { config: built.config } }),
        },
      ],
    });
    return (
      `Proposed a new chart in "${target.title}". Nothing has been added yet: ` +
      "the user sees it as a card under your answer and chooses whether to add it." +
      noteTail(built.notes)
    );
  };

  const proposeCalc = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    if (target.kind !== "note") return "Error: a calculation can only be added to a note.";
    const state = reads.get(keyOf(target));
    if (!state) return `Error: call ${READ_FOR_EDIT_TOOL} for "${target.title}" first.`;
    const clean = (v: unknown) => (typeof v === "string" ? v.trim().replace(/^\[|\]$/g, "") : "");
    const source = normalizeCalcSource(typeof input.source === "string" ? input.source : "");
    const bad = checkCalcSource(source);
    if (bad) return `Error: ${bad}`;
    const name = cleanCalcName(input.name);

    // 書き直す計算ブロック（block）か、置く場所（after）
    const blockHandle = clean(input.block);
    const existing = blockHandle ? state.blocks.get(blockHandle) : undefined;
    if (blockHandle && !existing) return `Error: unknown block "${safeHandle(blockHandle)}".`;
    if (existing && existing.calcSource === undefined) return `Error: ${safeHandle(blockHandle)} is not a calc block.`;

    const blocks = await readBlocksForAi(target);
    if (!blocks) return `Error: could not read "${target.title}".`;
    const captions = await readTargetCaptions(target);
    if (existing) {
      const live = findBlockById(blocks, existing.id);
      if (!live || live.type !== CALC_BLOCK_TYPE) return `Error: ${safeHandle(blockHandle)} is gone. Call ${READ_FOR_EDIT_TOOL} again.`;
      if (normalizeCalcSource(String(live.props?.source ?? "")) !== existing.calcSource) {
        return `Error: the calc block changed after you read it. Call ${READ_FOR_EDIT_TOOL} again.`;
      }
    }

    // 照らす列（columns）: 変数と、同じ値を持つはずの表の列。ふつうの表なら反映でその列へ書き戻す
    const tableNames = calcTableNames(blocks, captions);
    const checks: (CalcColumnCheck & { tableBlockId: string; writable: boolean })[] = [];
    const rawColumns = Array.isArray(input.columns) ? input.columns : [];
    if (rawColumns.length > 60) return "Error: at most 60 columns.";
    for (const [i, item] of rawColumns.entries()) {
      const c = (item ?? {}) as Record<string, unknown>;
      const variable = typeof c.variable === "string" ? c.variable.trim() : "";
      if (!isVariableName(variable) || variable.length > 64) return `Error: columns #${i + 1}: variable must be a variable name assigned in the formulas.`;
      const handle = clean(c.table);
      const info = state.blocks.get(handle);
      if (!info || info.table === undefined) return `Error: columns #${i + 1}: "${safeHandle(handle)}" is not a table from ${READ_FOR_EDIT_TOOL}.`;
      const live = findBlockById(blocks, info.id);
      const table = tableNames.get(info.id);
      const column = typeof c.column === "string" ? c.column : "";
      if (!live || !table || !column) return `Error: columns #${i + 1}: table or column is missing.`;
      // columns は「すでに値の入っている列」と照らすためのもの。新しい列を作る指定ではない（弱いモデルがよく取り違える）
      if (!trialColumnNames(blocks, captions, table).includes(column)) {
        return (
          `Error: columns #${i + 1}: ${JSON.stringify(textForAi(table, 80))} has no column ${JSON.stringify(textForAi(column, 80))}. ` +
          "columns is only for columns that already hold the values a variable should reproduce (for example a note made from an Excel file). " +
          `It does not create columns. To just add a calculation, call ${PROPOSE_CALC_TOOL} again without columns.`
        );
      }
      // 式が読んでいる列へは書き戻さない（読んだ値を書き換え、次の計算でまた読む循環になる）
      const reads = calcReadsColumn(source, table, column);
      if (reads) return `Error: columns #${i + 1}: the formulas read ${JSON.stringify(textForAi(column, 80))} of ${JSON.stringify(textForAi(table, 80))}, so they cannot also compute it. Compute it from the input columns instead.`;
      // 同じ名前の表が 2 つあると、照らす相手（文書順で先の表）と書き戻す先がずれる
      if ([...tableNames.values()].filter((n) => n === table).length > 1) {
        return `Error: columns #${i + 1}: two tables are named ${JSON.stringify(textForAi(table, 80))}. Ask the user to rename one of them first.`;
      }
      // 1 つの列には 1 つの変数だけ（2 つが交互に書き換え続けないように）
      if (checks.some((x) => x.tableBlockId === info.id && x.column === column)) {
        return `Error: columns #${i + 1}: ${JSON.stringify(textForAi(column, 80))} is already given to another variable.`;
      }
      checks.push({ variable, table, column, tableBlockId: info.id, writable: live.type === "table" });
    }

    // 今の表で一度評価する。エラーの行があれば案は出さず、直させる
    const trial = await trialEvaluateCalc(source, blocks, captions, undefined, undefined, checks.map((c) => c.variable), existing?.id, Object.fromEntries(checks.map((c) => [c.variable, { table: c.table, column: c.column }])));
    const results = describeCalcTrial(source, trial);
    if (trial.errors.length > 0) {
      const names = [...new Set(calcTableNames(blocks, captions).values())].slice(0, 20).map((n) => JSON.stringify(textForAi(n, 80))).join(", ");
      return (
        `Error: the formulas did not evaluate, so nothing was proposed. Fix these lines and call ${PROPOSE_CALC_TOOL} again:\n` +
        trial.errors.map((e) => (e.line > 0 ? `  line ${e.line}: ${e.text}  → ${e.reason}` : `  ${e.reason}`)).join("\n") +
        `\nTables you can read: ${names || "(none)"}. Use the table and column names exactly as ${READ_FOR_EDIT_TOOL} shows them.` +
        // 別の計算ブロックの変数を col() で読もうとした（変数はブロックをまたがない）
        (trial.errors.some((e) => /table not found/i.test(e.reason))
          ? " Variables do not carry over between calc blocks and cannot be read with col(): write every step of the calculation in this one block."
          : "") +
        (results ? `\nAll lines:\n${results}` : "")
      );
    }

    // 表の値（Excel が計算して保存した値）と照らす。合わなければ、訳を直させる。
    // 元のデータのせい（打ち間違いのセルなど）で合わない行は、mismatchNote に理由を書けば通す（カードに出す）
    const { matched, mismatches } = compareCalcColumns(trial, checks);
    const mismatchNote = typeof input.mismatchNote === "string" ? textForAi(input.mismatchNote, 300) : "";
    // 式では計算できない行（入力が空なのに表に値がある）だけで合わない列は、案を止めない（書き戻しもしない）
    const uncomputable = mismatches.filter(isUncomputableOnly);
    const blocking = mismatches.filter((m) => !isUncomputableOnly(m));
    if (blocking.length > 0 && !mismatchNote) {
      return (
        `Error: ${blocking.length} of ${checks.length} columns do not match the values in the table, so nothing was proposed:\n` +
        describeMismatches(blocking) +
        `\nFix the formulas so they reproduce those values (check which input column each step reads, and the units). ` +
        `If a row differs only because of the data itself (for example a mistyped cell), call ${PROPOSE_CALC_TOOL} again with mismatchNote explaining it.` +
        (results ? `\nAll lines:\n${results}` : "")
      );
    }
    const check =
      checks.length > 0
        ? {
            matched: matched.length,
            total: checks.length,
            ...(uncomputable.length > 0 ? { uncomputable: uncomputable.length } : {}),
            ...(mismatchNote && blocking.length > 0 ? { note: mismatchNote } : {}),
          }
        : null;
    // 書き戻すのは、合った列のうち、ふつうの表の列だけ（データ表の素材の列は書き換えない）
    const matchedKeys = new Set(matched.map((m) => `${m.variable}\u0000${m.table}\u0000${m.column}`));
    const writeTo: CalcWriteTo[] = checks
      .filter((c) => c.writable && matchedKeys.has(`${c.variable}\u0000${c.table}\u0000${c.column}`))
      .map((c) => ({ variable: c.variable, tableBlockId: c.tableBlockId, column: c.column, tableName: c.table }));

    const prevCount = (proposals.get(keyOf(target))?.changes ?? []).length;
    if (prevCount >= MAX_CHANGES) return `Error: at most ${MAX_CHANGES} changes per answer.`;
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const prev = proposals.get(keyOf(target));

    let change: ChatEditChange;
    if (existing) {
      if (existing.calcSource === source && (input.name === undefined || name === "")) {
        return "Error: the formulas are the same as the current ones.";
      }
      change = {
        id: crypto.randomUUID(),
        op: "calc",
        blockId: existing.id,
        before: existing.calcSource ?? "",
        after: serializeCalcRewrite(source, typeof input.name === "string" ? name : undefined),
      };
    } else {
      // 置く場所: 指定が無ければ、式が読む最初の表のすぐ後ろ。表を読まない式なら after が要る
      const tableIds = calcReadTableIds(source, calcTableNames(blocks, captions));
      const afterHandle = clean(input.after);
      let anchor: BlockForEdit | undefined;
      if (afterHandle) {
        anchor = state.blocks.get(afterHandle);
        if (!anchor) return `Error: unknown block "${safeHandle(afterHandle)}" for after.`;
      } else {
        anchor = [...state.blocks.values()].find((b) => b.id === tableIds[0]);
        if (!anchor) return "Error: after is required when the formulas read no table of the note.";
      }
      // 置けるのは、式が読む表の直後か、本文のあるブロックの直後（カードに場所を出せる所だけ）
      if (!tableIds.includes(anchor.id) && anchor.markdown.trim() === "") {
        return "Error: after must be one of the tables the formulas read, or a block with text.";
      }
      if (!findBlockById(blocks, anchor.id)) return `Error: the note changed after you read it. Call ${READ_FOR_EDIT_TOOL} again.`;
      change = {
        id: crypto.randomUUID(),
        op: "block",
        blockId: anchor.id,
        before: anchor.markdown,
        after: serializeNewBlock({
          type: CALC_BLOCK_TYPE,
          props: { source, ...(name ? { name } : {}), tables: tableIds, ...(writeTo.length > 0 ? { writeTo } : {}), ...(check ? { check } : {}) },
        }),
      };
    }
    // 同じブロック（書き直し）・同じ場所（新規）への計算の案を出し直したときは、前の案を置き換える
    // 書き直しは同じブロックへの書き直しだけを、新規は同じ場所への新しい計算ブロックだけを置き換える
    const kept = (prev?.changes ?? []).filter((c) => {
      if (c.blockId !== change.blockId || c.op !== change.op) return true;
      return change.op === "block" ? parseNewBlock(c.after)?.type !== CALC_BLOCK_TYPE : false;
    });
    proposals.set(keyOf(target), {
      id: prev?.id ?? crypto.randomUUID(),
      target,
      ...(reason || prev?.reason ? { reason: reason || prev?.reason } : {}),
      changes: [...kept, change],
    });
    return (
      `Proposed ${existing ? "new formulas for the calc block" : "a new calc block"} in "${target.title}". Nothing has been changed yet: ` +
      "the user sees the formulas as a card under your answer and chooses whether to apply them. " +
      (check
        ? `Checked against the table: ${check.matched} of ${check.total} columns match` +
          (writeTo.length > 0 && !existing ? `; on apply, the block writes ${writeTo.length} of them back to their columns. ` : ". ") +
          (check.uncomputable
            ? `${check.uncomputable} column(s) have rows where the table has a value but the formulas cannot compute one (empty inputs, probably typed in); those columns are not written back. `
            : "")
        : "") +
      `Results with the note's current tables:\n${results || "  (no values)"}`
    );
  };

  const proposePython = async (input: Record<string, unknown>): Promise<string> => {
    const target = resolve(input.target);
    if (typeof target === "string") return target;
    if (target.kind !== "note") return "Error: a Python block can only be added to a note.";
    const state = reads.get(keyOf(target));
    if (!state) return `Error: call ${READ_FOR_EDIT_TOOL} for "${target.title}" first.`;
    const clean = (v: unknown) => (typeof v === "string" ? v.trim().replace(/^\[|\]$/g, "") : "");
    const code = normalizePythonCode(typeof input.code === "string" ? input.code : "");
    const bad = checkPythonCode(code);
    if (bad) return `Error: ${bad}`;

    const blocks = await readBlocksForAi(target);
    if (!blocks) return `Error: could not read "${target.title}".`;
    const captions = await readTargetCaptions(target);
    const names = calcTableNames(blocks, captions);
    const tableIds = pythonReadTableIds(code, names);

    // 置く場所: 指定が無ければ、コードが名前で指す最初の表のすぐ後ろ。表を指さないコードなら after が要る
    const afterHandle = clean(input.after);
    let anchor: BlockForEdit | undefined;
    if (afterHandle) {
      anchor = state.blocks.get(afterHandle);
      if (!anchor) return `Error: unknown block "${safeHandle(afterHandle)}" for after.`;
    } else {
      anchor = [...state.blocks.values()].find((b) => b.id === tableIds[0]);
      if (!anchor) return "Error: after is required when the code uses no table of the note.";
    }
    // 置けるのは、コードが指す表の直後か、本文のあるブロックの直後（カードに場所を出せる所だけ）
    if (!tableIds.includes(anchor.id) && anchor.markdown.trim() === "") {
      return "Error: after must be one of the tables the code uses, or a block with text.";
    }
    if (!findBlockById(blocks, anchor.id)) return `Error: the note changed after you read it. Call ${READ_FOR_EDIT_TOOL} again.`;

    const prevCount = (proposals.get(keyOf(target))?.changes ?? []).length;
    if (prevCount >= MAX_CHANGES) return `Error: at most ${MAX_CHANGES} changes per answer.`;
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const prev = proposals.get(keyOf(target));
    const anchorId = anchor.id;
    const change: ChatEditChange = {
      id: crypto.randomUUID(),
      op: "block",
      blockId: anchorId,
      before: anchor.markdown,
      after: serializeNewBlock({ type: PYTHON_BLOCK_TYPE, props: { code, tables: tableIds } }),
    };
    // 同じ場所への Python の案を出し直したときは、前の案を置き換える
    const kept = (prev?.changes ?? []).filter(
      (c) => !(c.op === "block" && c.blockId === anchorId && parseNewBlock(c.after)?.type === PYTHON_BLOCK_TYPE),
    );
    proposals.set(keyOf(target), {
      id: prev?.id ?? crypto.randomUUID(),
      target,
      ...(reason || prev?.reason ? { reason: reason || prev?.reason } : {}),
      changes: [...kept, change],
    });

    // コードが指す名前のうち、今のノートに無いもの（書けば新しい表になる。読めば実行時に例外）
    const known = new Set(names.values());
    const unknown = pythonTableNamesInCode(code).filter((n) => !known.has(n));
    const list = [...known].slice(0, 20).map((n) => JSON.stringify(textForAi(n, 80))).join(", ");
    return (
      `Proposed a new Python block in "${target.title}". Nothing has run and nothing has been added yet: ` +
      "the user sees the code as a card under your answer and chooses whether to add it; after adding, the code runs only when the user presses Run, " +
      "and writing into tables asks the user first. " +
      (unknown.length > 0
        ? `These names are not tables of the note yet: ${unknown.slice(0, 10).map((n) => JSON.stringify(textForAi(n, 80))).join(", ")}. ` +
          "Assigning a whole table to one creates that table on run; reading one fails. If you meant an existing table, call " +
          `${PROPOSE_PYTHON_TOOL} again with its exact name. `
        : "") +
      `Tables in the note: ${list || "(none)"}.`
    );
  };

  return {
    toolNames: [...EDIT_TOOL_NAMES],
    async execute(name, input) {
      try {
        if (name === READ_FOR_EDIT_TOOL) return await readForEdit(input);
        if (name === PROPOSE_EDIT_TOOL) return await proposeEdit(input);
        if (name === PROPOSE_CHART_STYLE_TOOL) return await proposeChartStyle(input);
        if (name === PROPOSE_NEW_CHART_TOOL) return await proposeNewChart(input);
        if (name === PROPOSE_CALC_TOOL) return await proposeCalc(input);
        if (name === PROPOSE_PYTHON_TOOL) return await proposePython(input);
        return `Error: unknown tool ${name}.`;
      } catch (err) {
        return `Error: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
    proposals() {
      return [...proposals.values()].map((p) => ({ ...p, changes: [...p.changes] }));
    },
  };
}

/** 表（計算ブロックが引く名前）の列名の一覧 */
function trialColumnNames(blocks: any[], captions: Record<string, string>, table: string): string[] {
  const index = buildTableIndex(collectTableColumns(blocks, calcTableNames(blocks, captions)));
  return Object.keys(ownGet(index, table) ?? {});
}

/** 複数の道具のまとまりを 1 つにする（名前で振り分ける） */
export function combineClientTools(
  ...sessions: ({ toolNames: string[]; execute(name: string, input: Record<string, unknown>): Promise<string> } | null | undefined)[]
): { names: string[]; execute: (name: string, input: Record<string, unknown>) => Promise<string> } {
  const live = sessions.filter((s): s is NonNullable<typeof s> => !!s);
  return {
    names: live.flatMap((s) => s.toolNames),
    execute: (name, input) => {
      const owner = live.find((s) => s.toolNames.includes(name));
      return owner ? owner.execute(name, input) : Promise.resolve(`Error: unknown tool ${name}.`);
    },
  };
}
