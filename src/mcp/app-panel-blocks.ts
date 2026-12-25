// MCP から、ノートに MCP Apps のパネル（mcpApp ブロック）を置くための部品。
// create_note（新しいノート）と propose_note_revision（既存のノートへの案）が使う。
//
// 流れ: 外の AI が別の MCP（例: chempane・draw.io）の道具を自分で呼び、その「サーバー名・道具名・
// resourceUri・入力・結果」を Graphium に渡す。Graphium はそれをブロックの props として保存するだけ。
// 利用者がアプリでノートを開くと、ノートの中のパネルと同じ道（登録済みのサーバー・道具が宣言した
// リソースだけを読む・専用オリジンの枠・CSP・呼び出しの承認）で描かれる。
//
// 守りの前提（攻撃者目線。ARCHITECTURE §6.1）:
//   - Graphium の MCP は相手の道具を代わりに呼ばない。リソースも読まない。置くのは保存だけ
//   - 値は信頼しない。アプリが共有ノートを読むときと同じ blockPropsToPanel（isValidChatAppPanel）を
//     通らないものは置かずに断る。結果が大きいときは載せない（resultOmitted。チャットのパネルと同じ 512 KB）
//   - 置いたブロックには openGate: "ai" を付ける。アプリは、自分のノートでも利用者が「画面を開く」を押すまで
//     読み込まない（共有ノートと同じ関所。開いただけで登録済みのサーバーへ接続させない）
//   - 名前に制御文字・書式文字を入れさせない（見出しの偽装）。入力は 1 つ 512 KB、合計 2 MB まで
//   - 描くとき、アプリのサーバー側は「その道具が宣言した resourceUri」以外を読ませない
//     （src/server/routes/mcp-apps.ts）。ここで resourceUri を偽っても、別のリソースは読めない
//
// 置き場所の書き方: 本文の Markdown の中に、行だけの `<!-- panel:N -->`（N は panels の 0 始まりの番号）を書く。
// その位置にパネルのブロックが入る。どこにも書かなかったパネルは本文の末尾に足す。

import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { ChatAppPanel } from "../lib/document-types";
import {
  MCP_APP_OPEN_GATE_AI,
  MCP_APP_RESULT_MAX_CHARS,
  blockPropsToPanel,
  panelFromRun,
  panelToBlockProps,
} from "../blocks/mcp-app/panel-props";
import { sanitizeOfferText } from "../features/material-offer/offer-file";
import { markdownToBlocks, type Block } from "./markdown-to-blocks";
import { MAX_ARG_NAME } from "./input-limits";

/** 1 回で置けるパネルの数（結果は 1 つ 512 KB まで載るので、ノートが重くなりすぎない数） */
export const MAX_PANELS = 10;
/** 入力（JSON にした長さ）の上限。結果と同じ 512 KB（結果と違い、省いて残す先が無いので断る） */
export const MAX_PANEL_INPUT_CHARS = MCP_APP_RESULT_MAX_CHARS;
/** 1 回で置くパネルの入力と（載せる）結果の合計の上限。ノート 1 枚を重くしすぎない */
export const MAX_PANELS_TOTAL_CHARS = 2 * 1024 * 1024;

/** AI が渡すパネル 1 つ */
export type PanelPlacement = {
  server: string;
  tool: string;
  resourceUri: string;
  input?: Record<string, unknown>;
  result?: Record<string, unknown>;
};

export class PanelPlacementError extends Error {}

/** 行だけの置き場所の印（頭の空白は 3 つまで。4 つ以上はコードの字下げになる） */
const PANEL_MARKER = /^ {0,3}<!--\s*panel:\s*(\d{1,3})\s*-->[ \t]*$/;
/** コードの囲みの開き（CommonMark と同じく、頭の空白 3 つまで・同じ記号 3 つ以上） */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * パネル 1 つ → mcpApp ブロック。アプリが読むときと同じ検査に通らなければ断る（理由を AI に返す）
 */
export function panelPlacementToBlock(p: PanelPlacement, where: string): Block {
  if (!isPlainObject(p)) throw new PanelPlacementError(`${where}: パネルの形が正しくありません`);
  const server = typeof p.server === "string" ? p.server.trim() : "";
  const tool = typeof p.tool === "string" ? p.tool.trim() : "";
  const resourceUri = typeof p.resourceUri === "string" ? p.resourceUri.trim() : "";
  if (!server || !tool) throw new PanelPlacementError(`${where}: server と tool は必須です`);
  // 画面に出る名前。制御文字・書式文字（RTL の上書き・ゼロ幅など）を含むものは、見た目を偽れるので断る
  if (sanitizeOfferText(server) !== server || sanitizeOfferText(tool) !== tool) {
    throw new PanelPlacementError(`${where}: server・tool に使えない文字（制御文字・書式文字）が入っています`);
  }
  if (!resourceUri.startsWith("ui://")) {
    throw new PanelPlacementError(`${where}: resourceUri は道具の定義の _meta.ui.resourceUri（ui:// で始まる）を渡してください`);
  }
  if (p.input !== undefined && !isPlainObject(p.input)) throw new PanelPlacementError(`${where}: input はオブジェクトです`);
  if (p.result !== undefined && !isPlainObject(p.result)) {
    throw new PanelPlacementError(`${where}: result は道具の結果（CallToolResult のオブジェクト）です`);
  }
  const panel: ChatAppPanel = p.result
    ? panelFromRun({ server, tool, resourceUri, input: p.input ?? {}, result: p.result })
    : { server, tool, resourceUri, input: p.input ?? {} };
  // 外の AI が置いた印。アプリは、利用者が「画面を開く」を押すまで読み込まない（view.tsx）
  const props = { ...panelToBlockProps(panel), openGate: MCP_APP_OPEN_GATE_AI };
  // アプリが開くときと同じ検査（往復して通るものだけ置く）
  if (!blockPropsToPanel(props)) throw new PanelPlacementError(`${where}: パネルの値がアプリの検査を通りません（名前・URI が長すぎる など）`);
  return { id: randomUUID(), type: "mcpApp", props, children: [] } as unknown as Block;
}

/**
 * Markdown を、`<!-- panel:N -->` の行でパネルのブロックに差し替えながらブロックにする。
 * used に置いた番号を記録する（同じパネルを 2 回置こうとしたら断る）
 */
export function markdownWithPanelsToBlocks(
  markdown: string,
  panels: readonly PanelPlacement[],
  used: Set<number>,
  where: string,
  toBlocks: (md: string) => Block[] = markdownToBlocks,
): Block[] {
  const out: Block[] = [];
  let chunk: string[] = [];
  // 開いているコードの囲み（記号と長さ）。閉じるのは同じ記号で同じ長さ以上、後ろに何も無い行だけ
  let fence: { char: string; len: number } | null = null;
  const flush = () => {
    if (chunk.length === 0) return;
    const text = chunk.join("\n");
    chunk = [];
    if (text.trim()) out.push(...toBlocks(text));
  };
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    // コードの囲みの中の印はただの文字として残す
    const f = FENCE_OPEN.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && line.trim() === f[1]) fence = null;
      chunk.push(line);
      continue;
    }
    if (f) {
      fence = { char: f[1][0], len: f[1].length };
      chunk.push(line);
      continue;
    }
    const m = PANEL_MARKER.exec(line);
    if (!m) {
      chunk.push(line);
      continue;
    }
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 0 || n >= panels.length) {
      throw new PanelPlacementError(`${where}: <!-- panel:${m[1]} --> に当たるパネルがありません（panels は ${panels.length} 個）`);
    }
    if (used.has(n)) throw new PanelPlacementError(`${where}: パネル ${n} を 2 回置こうとしています`);
    used.add(n);
    flush();
    out.push(panelPlacementToBlock(panels[n], `panels[${n}]`));
  }
  flush();
  return out;
}

/** どこにも置かれなかったパネルを、渡された順にブロックにする（本文の末尾に足す分） */
export function remainingPanelBlocks(panels: readonly PanelPlacement[], used: Set<number>): Block[] {
  const out: Block[] = [];
  panels.forEach((p, i) => {
    if (!used.has(i)) out.push(panelPlacementToBlock(p, `panels[${i}]`));
  });
  return out;
}

/** panels の数の検査（zod の外から来たときにも効くように） */
export function checkPanelCount(panels: unknown): PanelPlacement[] {
  if (panels === undefined) return [];
  if (!Array.isArray(panels)) throw new PanelPlacementError("panels は配列です");
  if (panels.length > MAX_PANELS) throw new PanelPlacementError(`panels は ${MAX_PANELS} 個までです（分けて出してください）`);
  // 大きさ: 入力は 1 つ 512 KB まで。入力と載せる結果（512 KB を超える結果は載せないので数えない）の合計は 2 MB まで
  let total = 0;
  panels.forEach((p, i) => {
    const size = (v: unknown) => {
      try {
        return JSON.stringify(v ?? {}).length;
      } catch {
        throw new PanelPlacementError(`panels[${i}]: JSON にできない値が入っています`);
      }
    };
    const inputSize = size((p as PanelPlacement)?.input);
    if (inputSize > MAX_PANEL_INPUT_CHARS) {
      throw new PanelPlacementError(`panels[${i}]: input が大きすぎます（${MAX_PANEL_INPUT_CHARS} 文字まで）`);
    }
    const resultSize = (p as PanelPlacement)?.result === undefined ? 0 : size((p as PanelPlacement).result);
    total += inputSize + (resultSize > MCP_APP_RESULT_MAX_CHARS ? 0 : resultSize);
  });
  if (total > MAX_PANELS_TOTAL_CHARS) {
    throw new PanelPlacementError(`panels の入力と結果が合わせて大きすぎます（${MAX_PANELS_TOTAL_CHARS} 文字まで。分けて出してください）`);
  }
  return panels as PanelPlacement[];
}

/** 道具の inputSchema に入れる panels の形（create_note と propose_note_revision で共通） */
export const panelsSchema = z
  .array(
    z.object({
      server: z
        .string().max(MAX_ARG_NAME)
        .describe("パネルを出した MCP サーバーの名前（Graphium の設定 → MCP でつないでいる名前。例: chempane）"),
      tool: z.string().max(MAX_ARG_NAME).describe("呼んだ道具の名前"),
      resourceUri: z.string().max(MAX_ARG_NAME).describe("その道具の定義の _meta.ui.resourceUri（ui:// で始まる）"),
      input: z.record(z.string(), z.unknown()).optional().describe("道具に渡した引数（そのまま）"),
      result: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("道具の結果（CallToolResult。content・structuredContent などそのまま）。512 KB を超えると載せない（その画面はノートで描かれず、利用者が入力を変えて描き直す）"),
    }),
  )
  .max(MAX_PANELS)
  .optional()
  .describe(
    "ノートに置く MCP Apps のパネル（ほかの MCP の道具を自分で呼んだあと、その画面を残すとき）。" +
      "本文の Markdown に行だけの <!-- panel:0 --> を書くと、その位置に panels[0] が入る（書かなかったものは末尾）。" +
      "Graphium は保存するだけで、道具を呼び直さない。利用者がノートを開くと、Graphium につないだ同じサーバーで画面が描かれる",
  );
