// 外の AI（Claude など）から、ノートの表を描くチャートを案として出す道具と、その画面（MCP Apps）の口。
//
//   propose_chart       （モデルが呼ぶ）ノートの表・列・図の型を受け取り、確かめて、図の画面への参照を返す。
//                        何も書かない。表や列が違えば、ノートの表と列の一覧を返して選び直してもらう
//   chart_preview       （画面だけが呼ぶ）参照から、図を描く表のデータと設定を返す
//   chart_offer_submit  （画面だけが呼ぶ）利用者が画面で「Graphium に送る」を押したとき、案を受け取り待ち
//                        （vault の appdata/chart-offer-<id>.json）に置く。ノートは書き換えない
//
// 案をノートに入れるのは、利用者が Graphium の「取り込み」の受け取り待ちで確かめて「反映」したときだけ
// （アプリがチャットのチャートの案と同じ検証を通す）。素材の申し出（material-offer.ts）と同じ約束。
//
// 画面のデータは結果の _meta ではなく、画面専用の道具で取りに行く（Claude Desktop では結果の _meta が
// 画面に届かないことがあった。app-tools.ts の note_preview と同じ理由）。
// 描けるのは、ノートの中の表（表ブロック）だけ。データ表（CSV の素材を読むブロック）は MCP からは読まない。

import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  RESOURCE_MIME_TYPE,
  RESOURCE_URI_META_KEY,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";

import { OFFERED_ANNOTATIONS_MAX, sanitizeOfferedAnnotations } from "../blocks/chart/chart-annotations";
import { DEFAULT_CHART_CONFIG, parseChartBlockConfig, serializeChartBlockConfig } from "../blocks/chart/chart-config";
import type { ChartSeriesConfig } from "../blocks/chart/chart-config";
import { readTableData, withUniqueHeaders, type ChartType, type TableData } from "../blocks/chart/chart-data";
import {
  CHART_OFFER_MAX_CONFIG_CHARS,
  CHART_OFFER_MAX_PENDING,
  CHART_OFFER_PREFIX,
  chartOfferKey,
  isChartOfferExpired,
  parseChartOffer,
  type ChartOffer,
} from "../features/chart-offer/offer-file";
import { displayClientName } from "../features/material-offer/offer-file";
import { getChartAppHtml } from "./apps/graph-view-html";
import type { ToolContext } from "./tools";
import { writeFileAtomic } from "./upkeep/atomic-write";
import { READ_INJECTION_GUARD } from "./injection-guard";
import { appDataDir, canonicalIdResolver, isNoteTrashed, notesDir, readNote, resolveGraphiumRoot, vaultExists } from "./vault";
import { MAX_ARG_NAME } from "./input-limits";

export const CHART_VIEW_URI = "ui://graphium/chart.html";

export const CHART_VIEW_TOOL_META = {
  ui: { resourceUri: CHART_VIEW_URI },
  [RESOURCE_URI_META_KEY]: CHART_VIEW_URI,
} as const;

/** 結果の structuredContent に載せる参照のキー（画面はこれを chart_preview に渡す） */
export const CHART_REF_KEY = "graphiumChart";

const CHART_TYPES = ["line", "scatter", "bar", "histogram", "box"] as const satisfies readonly ChartType[];
/** 1 つの案の系列の上限（チャットの新しいチャートの案と同じ） */
const MAX_SERIES = 8;
/** 1 つの案の注釈の上限（受け取り待ちのファイルの大きさの上限 CHART_OFFER_MAX_CONFIG_CHARS に収まる数） */
const MAX_ANNOTATIONS = OFFERED_ANNOTATIONS_MAX;
/** 画面に渡す表 1 つの行の上限（図は描くときに間引くので、これで足りる） */
const PREVIEW_MAX_ROWS = 5000;
/** 画面に渡す表の数・列の数・セルの文字数の上限（応答を大きくしすぎない） */
const PREVIEW_MAX_TABLES = 20;
const PREVIEW_MAX_COLUMNS = 60;
const PREVIEW_MAX_CELL_CHARS = 200;

/** ノートの中の表 1 つ（文書の順） */
export type NoteTable = { blockId: string; number: number; name: string; data: TableData };

/** ノートの表を文書の順に集める（子のブロックの中も見る）。番号は 1 から */
export function noteTables(blocks: unknown[]): NoteTable[] {
  const out: NoteTable[] = [];
  const walk = (list: unknown[]) => {
    for (const b of list ?? []) {
      const block = b as { id?: unknown; type?: unknown; children?: unknown[] };
      if (block?.type === "table" && typeof block.id === "string") {
        const data = readTableData(block);
        if (data && data.headers.some((h) => h.trim() !== "")) {
          const number = out.length + 1;
          out.push({ blockId: block.id, number, name: `Table ${number}`, data: withUniqueHeaders(data) });
        }
      }
      if (Array.isArray(block?.children)) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

/** 「表 3」「Table 3」「3」「#3」や、ブロック ID から表を引く */
export function findNoteTable(tables: NoteTable[], ref: string | number): NoteTable | null {
  if (typeof ref === "number") return tables.find((t) => t.number === ref) ?? null;
  const s = ref.trim();
  const byId = tables.find((t) => t.blockId === s);
  if (byId) return byId;
  const m = s.match(/^(?:table|表|#)?\s*(\d{1,4})$/i);
  return m ? (tables.find((t) => t.number === Number(m[1])) ?? null) : null;
}

/** モデルに返す、ノートの表と列の一覧（選び直してもらうとき） */
export function describeTables(tables: NoteTable[]): string {
  if (tables.length === 0) return "このノートには、チャートにできる表がありません（表ブロックだけが対象。データ表は MCP からは描けません）。";
  return tables
    .map((t) => `- table ${t.number}（${t.data.rows.length} 行）: ${t.data.headers.map((h) => JSON.stringify(h)).join(", ")}`)
    .join("\n");
}

export type ChartSeriesInput = { table: string | number; xColumn?: string; yColumn: string; groupColumn?: string };

/**
 * 表・列・図の型から、チャートの設定（ブロックの props.config）を作る。列は表の見出しと完全に一致するものだけ。
 * 設定は系列の参照と列・図の型だけ（見た目は既定のまま。細かな調整はノートのチャートで）
 */
export function buildChartConfig(
  tables: NoteTable[],
  input: { chartType?: string; series: ChartSeriesInput[]; annotations?: unknown },
): { ok: true; config: string; tableBlockId: string; notes?: string[] } | { ok: false; error: string } {
  const chartType = (input.chartType ?? "line") as ChartType;
  if (!(CHART_TYPES as readonly string[]).includes(chartType)) {
    return { ok: false, error: `chartType は ${CHART_TYPES.join(" / ")} のどれかです。` };
  }
  if (!Array.isArray(input.series) || input.series.length === 0) return { ok: false, error: "series を 1 つ以上指定してください。" };
  if (input.series.length > MAX_SERIES) return { ok: false, error: `series は ${MAX_SERIES} 本までです。` };
  const usesX = chartType !== "histogram" && chartType !== "box";
  const series: ChartSeriesConfig[] = [];
  for (const [i, s] of input.series.entries()) {
    const table = findNoteTable(tables, s.table);
    if (!table) return { ok: false, error: `series ${i + 1}: 表 ${JSON.stringify(s.table)} が見つかりません。ノートの表:\n${describeTables(tables)}` };
    const has = (c: string | undefined) => typeof c === "string" && table.data.headers.includes(c);
    const xColumn = usesX ? s.xColumn : (s.xColumn && has(s.xColumn) ? s.xColumn : table.data.headers[0]);
    for (const [key, col] of [["xColumn", xColumn], ["yColumn", s.yColumn]] as const) {
      if (!has(col)) {
        return {
          ok: false,
          error: `series ${i + 1}: ${key} ${JSON.stringify(col ?? "")} は table ${table.number} の列にありません。列: ${table.data.headers.map((h) => JSON.stringify(h)).join(", ")}`,
        };
      }
    }
    if (s.groupColumn !== undefined && s.groupColumn !== "" && (chartType !== "box" || !has(s.groupColumn))) {
      return { ok: false, error: `series ${i + 1}: groupColumn は箱ひげ図（box）で、table ${table.number} の列だけ指定できます。` };
    }
    series.push({
      sourceBlockId: table.blockId,
      xColumn: xColumn as string,
      yColumn: s.yColumn,
      ...(chartType === "box" && s.groupColumn ? { groupColumn: s.groupColumn } : {}),
    });
  }
  // 注釈（任意）は系列を組み直したあとで足す。信頼しない入力なので消毒し、落ちたものは notes で返す
  let annotations: unknown[] = [];
  let notes: string[] = [];
  if (input.annotations !== undefined && input.annotations !== null) {
    const r = sanitizeOfferedAnnotations(input.annotations);
    if (!r.ok) return { ok: false, error: r.error };
    if (r.annotations.length > MAX_ANNOTATIONS) return { ok: false, error: `annotations は ${MAX_ANNOTATIONS} 件までです。` };
    annotations = r.annotations;
    notes = r.notes;
  }
  const config = serializeChartBlockConfig(
    parseChartBlockConfig(JSON.stringify({ ...DEFAULT_CHART_CONFIG, chartType, series, ...(annotations.length > 0 ? { annotations } : {}) })),
  );
  // 受け取り待ちのファイルに収まらない大きさは、送れないので先に断る
  if (config.length > CHART_OFFER_MAX_CONFIG_CHARS) return { ok: false, error: "annotations が大きすぎます。件数か文字を減らしてください。" };
  return { ok: true, config, tableBlockId: series[0].sourceBlockId, ...(notes.length > 0 ? { notes } : {}) };
}

/**
 * 画面から届いた設定を確かめ、送れる形（系列の参照・列・図の型だけ）に作り直す。
 * 画面は図の型と列だけを選び直せるので、それ以外の項目は受け取らない
 */
export function normalizeOfferedConfig(
  tables: NoteTable[],
  raw: string,
): { ok: true; config: string; tableBlockId: string } | { ok: false; error: string } {
  let parsed;
  try {
    parsed = parseChartBlockConfig(raw);
  } catch {
    return { ok: false, error: "チャートの設定を読めません。" };
  }
  return buildChartConfig(tables, {
    chartType: parsed.chartType,
    series: parsed.series.map((s) => ({
      table: s.sourceBlockId,
      xColumn: s.xColumn,
      yColumn: s.yColumn,
      ...(s.groupColumn ? { groupColumn: s.groupColumn } : {}),
    })),
    // 注釈は消毒済みの形（読み込みの関所を通った値）のまま通す。画面は図の型と列だけを選び直すので、注釈には触れない
    ...(parsed.annotations && parsed.annotations.length > 0 ? { annotations: parsed.annotations } : {}),
  });
}

/** ゴミ箱に入っていない、ふつうのノートを読む（ナレッジのページは対象外） */
function readUsableNote(noteId: string, root: string): { title: string; blocks: unknown[] } | { error: string } {
  if (isNoteTrashed(noteId, root)) return { error: `NOT_FOUND: ノートはゴミ箱にあります: ${noteId}` };
  const doc = readNote(noteId, root) as { title?: string; wikiMeta?: unknown; pages?: { blocks?: unknown[] }[] } | null;
  if (!doc) return { error: `NOT_FOUND: ノートが見つかりません: ${noteId}` };
  if (doc.wikiMeta) return { error: `NOT_SUPPORTED: ナレッジのページにはチャートを足せません: ${noteId}` };
  return { title: doc.title ?? "", blocks: doc.pages?.[0]?.blocks ?? [] };
}

/** 待っている案を読む（期限切れ・壊れたものは片付ける） */
function readPendingChartOffers(dir: string, now = Date.now()): ChartOffer[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((f) => f.startsWith(CHART_OFFER_PREFIX) && f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: ChartOffer[] = [];
  for (const name of names) {
    const path = join(dir, name);
    let offer: ChartOffer | null = null;
    try {
      offer = parseChartOffer(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      offer = null;
    }
    if (!offer || isChartOfferExpired(offer, now)) {
      try {
        unlinkSync(path);
      } catch {
        // 消せなくても続ける（次に呼ばれたとき片付ける）
      }
      continue;
    }
    out.push(offer);
  }
  return out;
}

/**
 * 受け取り待ちへの書き込みを 1 本の列に並べる（数え終えてから書くまでの間に別の呼び出しが入ると、上限と
 * 被りの判定が効かない）。別の MCP のプロセスどうしは並べられないので、アプリの側でも並べる数に上限を置く
 */
let submitChain: Promise<unknown> = Promise.resolve();

/** 案を受け取り待ちに置く。同じノート・同じ設定の案が待っていれば、それを返す */
export function submitChartOffer(
  input: { noteId: string; config: string },
  opts: { clientName?: string; root?: string; now?: number } = {},
): Promise<{ ok: true; offer: ChartOffer; duplicate: boolean } | { ok: false; error: string }> {
  const run = () => submitChartOfferNow(input, opts);
  const next = submitChain.then(run, run);
  submitChain = next.catch(() => undefined);
  return next;
}

async function submitChartOfferNow(
  input: { noteId: string; config: string },
  opts: { clientName?: string; root?: string; now?: number } = {},
): Promise<{ ok: true; offer: ChartOffer; duplicate: boolean } | { ok: false; error: string }> {
  const root = opts.root ?? resolveGraphiumRoot();
  if (!vaultExists(root)) return { ok: false, error: "Graphium の vault が見つかりません。" };
  // 案に書く id は、実際のファイル名の表記にそろえる
  const noteId = canonicalIdResolver(root, [notesDir(root)])(input.noteId);
  const note = readUsableNote(noteId, root);
  if ("error" in note) return { ok: false, error: note.error };
  const built = normalizeOfferedConfig(noteTables(note.blocks), input.config);
  if (!built.ok) return built;
  const now = opts.now ?? Date.now();
  const dir = appDataDir(root);
  const pending = readPendingChartOffers(dir, now);
  const same = pending.find((o) => o.noteId === noteId && o.config === built.config);
  if (same) return { ok: true, offer: same, duplicate: true };
  if (pending.length >= CHART_OFFER_MAX_PENDING) {
    return {
      ok: false,
      error: `Graphium で確かめを待っているチャートの案が ${CHART_OFFER_MAX_PENDING} 件あります。Graphium の「取り込み」で選んでから、もう一度送ってください。`,
    };
  }
  const offer: ChartOffer = {
    version: 1,
    id: randomUUID(),
    noteId,
    noteTitle: note.title,
    tableBlockId: built.tableBlockId,
    config: built.config,
    client: displayClientName(opts.clientName),
    offeredAt: new Date(now).toISOString(),
  };
  await writeFileAtomic(join(dir, `${chartOfferKey(offer.id)}.json`), JSON.stringify(offer, null, 2));
  return { ok: true, offer, duplicate: false };
}

function clipCell(v: string): string {
  return v.length > PREVIEW_MAX_CELL_CHARS ? v.slice(0, PREVIEW_MAX_CELL_CHARS) : v;
}

function text(body: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text: body }], ...(isError ? { isError: true } : {}) };
}

/** ノートの題・表の見出しを含む返事（資料はデータの注意を添える） */
function guarded(body: string, isError = false): CallToolResult {
  return {
    content: [
      { type: "text", text: body },
      { type: "text", text: READ_INJECTION_GUARD },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

/** annotations の説明（形の規則は blocks/chart/chart-annotations.ts の読み込みの関所と揃える） */
const ANNOTATIONS_DESCRIPTION =
  "任意。データの位置に付ける注釈（文字・矢印・四角・円）。最大 " + MAX_ANNOTATIONS + " 件。" +
  "座標はピクセルではなくデータの値。先に get_note で表の値を読み、ピークなどの座標をそこから決める（推測しない）。" +
  "点は { x, y }（y は左の Y 軸の値）。数値・時間の軸では x は数値（時間はミリ秒）、項目の軸では x は { cat: 項目名（表のとおり）, off: -0.5〜0.5（0 が項目の帯の中央） }。" +
  "形: { kind: 'text', at: 点, text: 短い文字（数語。500 字まで）, size?: s|m|l, box?: white|black } / " +
  "{ kind: 'arrow', from: 点, to: 点（矢の先）, head?: both|none, weight?: thin|bold, dash?: 'dashed' } / " +
  "{ kind: 'rect' か 'ellipse', from: 点, to: 点（対角）, fill?: tint|solid, weight?, dash? }。" +
  "共通: color?（vermillion（既定）, orange, blue, green, black, white の 6 色の名前）, panelIndex?（0 起点の枠。省略は最初の枠）。" +
  "読めない要素・未知の項目は落とされ、結果にそのことが返る。" +
  "例（x=26.6, y=1520 のピークにラベルと矢印）: " +
  "[{kind:'text',at:{x:27.4,y:1580},text:'(111)'},{kind:'arrow',from:{x:27.2,y:1570},to:{x:26.6,y:1525}}]";

export function registerChartOfferTools(server: McpServer, ctx: ToolContext = {}): void {
  const root = () => resolveGraphiumRoot();

  registerAppResource(
    server,
    "Graphium chart",
    CHART_VIEW_URI,
    { description: "Graphium のノートの表を、ノートのチャートと同じ見た目で会話の中に描く画面（図の型と列を選び直して Graphium へ送れる）" },
    async () => ({
      contents: [
        {
          uri: CHART_VIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: await getChartAppHtml(),
          // 外から何も読まないので、接続先・読み込み元は空のまま
          _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: false } },
        },
      ],
    }),
  );

  registerAppTool(
    server,
    "propose_chart",
    {
      title: "ノートの表からチャートの案を出す",
      description:
        "Graphium のノートの表を描くチャートを、案として会話の中に画面で見せる（対応しているクライアントのみ。Claude Desktop など）。" +
        "ノートには何も書かない。利用者が画面で図の型と列を選び直し、「Graphium に送る」を押すと Graphium の受け取り待ちに入り、" +
        "利用者が Graphium で確かめて反映したときだけノートに入る。" +
        "表は table に番号（get_note で上から何番目の表か。1 から）で指定し、列は表の見出しをそのまま書く。" +
        "表や列が違うときは、ノートの表と列の一覧が返るので選び直す。描けるのはノートの中の表だけ（データ表・ほかのノートは不可）。" +
        "見た目の細かな設定（軸名・色・凡例）は指定しない。利用者が反映したあとノートで整える。" +
        "ピークや外れ値などを指すラベル・矢印・四角・円は annotations で足せる（座標は表の値から決める）。",
      inputSchema: {
        noteId: z.string().max(MAX_ARG_NAME).describe("チャートを足すノートの ID（search_notes の結果に含まれる）"),
        chartType: z
          .enum(CHART_TYPES)
          .optional()
          .describe("図の型。line（折れ線・既定）/ scatter / bar / histogram（Y の値の分布）/ box（箱ひげ図。groupColumn で条件ごと）"),
        series: z
          .array(
            z.object({
              table: z.union([z.number().int().min(1), z.string().max(MAX_ARG_NAME)]).describe("表の番号（上から 1, 2, …）"),
              xColumn: z.string().max(MAX_ARG_NAME).optional().describe("X の列（histogram と box では不要）"),
              yColumn: z.string().max(MAX_ARG_NAME).describe("Y の列"),
              groupColumn: z.string().max(MAX_ARG_NAME).optional().describe("box だけ: この列の値ごとに箱を分ける"),
            }),
          )
          .min(1)
          .max(MAX_SERIES)
          .describe("描く系列（表と列）。別の表から取ってもよい"),
        annotations: z.array(z.record(z.string(), z.unknown())).max(MAX_ANNOTATIONS).optional().describe(ANNOTATIONS_DESCRIPTION),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: CHART_VIEW_TOOL_META,
    },
    async (input) => {
      const r = root();
      if (!vaultExists(r)) return text("Graphium の vault が見つかりません。", true);
      const noteId = canonicalIdResolver(r, [notesDir(r)])(input.noteId);
      const note = readUsableNote(noteId, r);
      if ("error" in note) return text(note.error, true);
      const tables = noteTables(note.blocks);
      const built = buildChartConfig(tables, input);
      if (!built.ok) return guarded(`INVALID_INPUT: ${built.error}`, true);
      void ctx.usage?.recordRead(noteId);
      return {
        ...guarded(
          `ノート「${note.title}」のチャートの案を画面に出しました。まだノートには入っていません。` +
            "利用者が画面で確かめて「Graphium に送る」を押し、Graphium の「取り込み」で反映したときにノートに入ります。" +
            "画面が出ないクライアントでは、利用者に Graphium のチャットで頼んでもらってください。" +
            (built.notes && built.notes.length > 0
              ? ` 注釈のうち落とした要素があります（直して出し直せます）: ${built.notes.join("; ")}`
              : ""),
        ),
        structuredContent: { [CHART_REF_KEY]: { noteId, config: built.config } },
      };
    },
  );

  registerAppTool(
    server,
    "chart_preview",
    {
      title: "チャートの案の図のデータを受け取る",
      description: "チャートの案の画面が、propose_chart の結果に載った参照から、描く表のデータを受け取る。画面専用。",
      inputSchema: { noteId: z.string().max(MAX_ARG_NAME), config: z.string().max(32_000) },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: CHART_VIEW_URI, visibility: ["app"] } },
    },
    async ({ noteId, config }) => {
      const r = root();
      if (!vaultExists(r)) return text("Graphium の vault が見つかりません。", true);
      const note = readUsableNote(noteId, r);
      if ("error" in note) return text(note.error, true);
      const tables = noteTables(note.blocks);
      const built = normalizeOfferedConfig(tables, config);
      if (!built.ok) return text(built.error, true);
      return {
        content: [{ type: "text", text: `${tables.length} tables` }],
        structuredContent: {
          noteTitle: note.title,
          config: built.config,
          tables: tables.slice(0, PREVIEW_MAX_TABLES).map((t) => ({
            id: t.blockId,
            label: t.name,
            data: {
              headers: t.data.headers.slice(0, PREVIEW_MAX_COLUMNS).map(clipCell),
              rows: t.data.rows.slice(0, PREVIEW_MAX_ROWS).map((r) => r.slice(0, PREVIEW_MAX_COLUMNS).map(clipCell)),
            },
          })),
        },
      };
    },
  );

  registerAppTool(
    server,
    "chart_offer_submit",
    {
      title: "チャートの案を Graphium へ送る",
      description:
        "チャートの案の画面で利用者が「Graphium に送る」を押したとき、案を Graphium の受け取り待ちに置く。ノートは書き換えない。画面専用。",
      inputSchema: { noteId: z.string().max(MAX_ARG_NAME), config: z.string().max(32_000) },
      // 受け取り待ちに 1 件足すだけ（ノートは変えない）
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: CHART_VIEW_URI, visibility: ["app"] } },
    },
    async ({ noteId, config }) => {
      const r = await submitChartOffer({ noteId, config }, { clientName: ctx.getClientName?.() });
      if (!r.ok) return text(r.error, true);
      return {
        content: [{ type: "text", text: r.duplicate ? "同じ案がもう届いています。" : "Graphium の受け取り待ちに送りました。" }],
        structuredContent: { offerId: r.offer.id, duplicate: r.duplicate },
      };
    },
  );
}
