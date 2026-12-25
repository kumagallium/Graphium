// チャットの「ブロックを足す提案」（op: "block"）の共通の口
//
// AI が新しく作れるブロックは、種類ごとにここへ登録する。登録が無い種類は作れない。
// 種類ごとに決めること:
// - build: 保存された案（信頼しない）を、今の文書と照らして検証し、足すブロックを作る
// - label / summarize: カードに出す題と中身
// 案の after は JSON 文字列 { "type": "<種類>", "props": { ... } }。
//
// 文字のブロック（段落・見出し・箇条書き・引用）は Markdown の追加（op: "insert"）で足すので、ここには登録しない。

import { CHART_BLOCK_TYPE, newChartSourceIds, summarizeNewChart, validateNewChart, type NewChartSummary } from "./chart-style";
import { CALC_BLOCK_TYPE, buildCalcProps, calcPayloadRefs, readCalcCheck, readCalcWriteTo, type CalcCheckSummary, type CalcWriteTo } from "./calc-proposal";
import { PYTHON_BLOCK_TYPE, buildPythonProps, pythonPayloadRefs, pythonTableNamesInCode } from "./python-proposal";
import { ownTable } from "../../../lib/own-table";

type T = (key: string, params?: Record<string, string>) => string;

/** 足すブロックの中身（種類と props だけ。ID・子は反映時に付ける） */
export type NewBlockPayload = { type: string; props: Record<string, unknown> };

/** カードに出す中身。種類が増えたら、この合併型に足す */
export type NewBlockSummary =
  | { kind: "chart"; chart: NewChartSummary }
  | { kind: "calc"; source: string; name: string; writeTo: CalcWriteTo[]; check: CalcCheckSummary | null }
  | { kind: "python"; code: string; tables: string[] };

type NewBlockKind = {
  /** 検証して、足すブロックの props を返す。通らなければ null */
  build(props: Record<string, unknown>, blocks: any[]): Record<string, unknown> | null;
  /** このブロックが参照するブロックの ID（その直後には、本文を照らさずに置ける）。blocks があれば今の文書で確かめる */
  refs(props: Record<string, unknown>, blocks?: any[]): string[];
  /** カードの題（翻訳キー） */
  labelKey: string;
  summarize(props: Record<string, unknown>, t: T): NewBlockSummary | null;
};

const KINDS: Record<string, NewBlockKind> = ownTable({
  [CHART_BLOCK_TYPE]: {
    build(props, blocks) {
      const config = typeof props.config === "string" ? validateNewChart(props.config, blocks) : null;
      return config === null ? null : { config };
    },
    refs(props) {
      return typeof props.config === "string" ? newChartSourceIds(props.config) : [];
    },
    labelKey: "editProposal.opNewChart",
    summarize(props, t) {
      return typeof props.config === "string" ? { kind: "chart", chart: summarizeNewChart(props.config, t) } : null;
    },
  },
  // 計算ブロック（propose_calc）。式（source）と名前だけを持ち込み、結果は置いた時点の表で計算し直す
  [CALC_BLOCK_TYPE]: {
    build(props, blocks) {
      return buildCalcProps(props, blocks);
    },
    refs(props, blocks) {
      return calcPayloadRefs(props, blocks);
    },
    labelKey: "editProposal.opNewCalc",
    summarize(props) {
      const built = buildCalcProps(props);
      return built
        ? { kind: "calc", source: built.source, name: built.name ?? "", writeTo: readCalcWriteTo(props), check: readCalcCheck(props) }
        : null;
    },
  },
  // Python ブロック（propose_python）。コードだけを持ち込む。足しても動かさない（実行は利用者が押したときだけ）
  [PYTHON_BLOCK_TYPE]: {
    build(props) {
      return buildPythonProps(props);
    },
    refs(props, blocks) {
      return pythonPayloadRefs(props, blocks);
    },
    labelKey: "editProposal.opNewPython",
    summarize(props) {
      const built = buildPythonProps(props);
      return built ? { kind: "python", code: built.code, tables: pythonTableNamesInCode(built.code) } : null;
    },
  },
});

/** 案の after を読む。形が違う・登録の無い種類は null */
export function parseNewBlock(after: string | undefined): NewBlockPayload | null {
  if (typeof after !== "string") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(after);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const type = Object.prototype.hasOwnProperty.call(raw, "type") ? (raw as Record<string, unknown>).type : undefined;
  const props = Object.prototype.hasOwnProperty.call(raw, "props") ? (raw as Record<string, unknown>).props : undefined;
  if (typeof type !== "string" || !Object.prototype.hasOwnProperty.call(KINDS, type)) return null;
  if (typeof props !== "object" || props === null || Array.isArray(props)) return null;
  return { type, props: props as Record<string, unknown> };
}

export function serializeNewBlock(payload: NewBlockPayload): string {
  return JSON.stringify({ type: payload.type, props: payload.props });
}

/** 案から、足すブロックを作る（検証を通ったものだけ）。ID は新しく振る */
export function buildNewBlock(after: string | undefined, blocks: any[]): any | null {
  const payload = parseNewBlock(after);
  if (!payload) return null;
  const props = KINDS[payload.type].build(payload.props, blocks);
  if (!props) return null;
  return { id: crypto.randomUUID(), type: payload.type, props, children: [] };
}

/** 足すブロックが参照するブロックの ID（読めない案は空） */
export function newBlockRefs(after: string | undefined, blocks?: any[]): string[] {
  const payload = parseNewBlock(after);
  return payload ? KINDS[payload.type].refs(payload.props, blocks) : [];
}

/** カードの題（翻訳キー）。読めない案は null */
export function newBlockLabelKey(after: string | undefined): string | null {
  const payload = parseNewBlock(after);
  return payload ? KINDS[payload.type].labelKey : null;
}

export function summarizeNewBlock(after: string | undefined, t: T): NewBlockSummary | null {
  const payload = parseNewBlock(after);
  if (!payload) return null;
  try {
    return KINDS[payload.type].summarize(payload.props, t);
  } catch {
    return null;
  }
}
