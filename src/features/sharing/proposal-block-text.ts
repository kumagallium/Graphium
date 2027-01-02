// 「変更の提案」の差分表示用: ブロック 1 個を読めるテキストにする。
//
// エディタ（BlockNote）を実体化せずに読める形にしたいので、MCP 用の軽量
// Markdown 化（src/mcp/note-text.ts）をそのまま借りる。往復変換の忠実さは
// 目的ではなく、「どこが変わったか」が人に読めれば足りる。
//
// 差分エンジンの規則に合わせて 2 つだけ手を入れる:
//   - children は平坦化して別項目として並べるので、ここでは自分自身だけを出す
//   - 媒体ブロックの url は比較対象外（共有側は shared-blob: に置き換わるため必ず違う）。
//     比べないものを表示だけするとノイズになるので、手元の実体を指す url は出さない。
//     外部を指す url と、ブックマークの url は、取り込むと行き先になるので必ず出す

import { parseCalcTargets } from "../../blocks/calc/writeback";
import { parseDataTableSource } from "../../blocks/data-table/source";
import { parseInputSources } from "../../blocks/mcp-app/input-sources";
import { blocksToMarkdown } from "../../mcp/note-text";
import { isRemoteMediaRef } from "../asset-browser/local-media-ref";
import { parsePythonOutput, stringifyPythonOutput } from "../python-block/python";
import { normalizeNfc } from "../../lib/normalize-text";

/** url を比較対象から外す媒体ブロック（auto-blob.ts の MEDIA_TYPES と同じ） */
export const MEDIA_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

/**
 * 案から受け取らない欄（ブロックの種類 → props の名前）。計算の答えは手元で計算し直すもの、会議の書き出し先の
 * 控えは、差分に中身が出ないまま、あとからほかのブロックやノートを書き換えるのに使われるもの。
 * 差分（proposal-diff）は比べず、取り込み（proposal-apply）は手元の値を使う（両方がこの表を読む）。
 * 計算の書き戻し先は差分に出したうえで受け取る（blockToReadableText）。Python の結果は、表への書き込みの
 * 控えだけを手元のものにして受け取る（pythonOutputWithWritesOf）
 */
export const LOCAL_ONLY_PROPS: ReadonlyMap<string, readonly string[]> = new Map([
  ["calc", ["results"]],
  [
    "meetingTranscript",
    [
      "writtenBlockIds",
      "summaryBlockIds",
      "summaryHash",
      "summaryShape",
      "expanded",
      "expandedBlockIds",
      "memoNoteIds",
      "minutesNoteId",
      "maskSensitive",
    ],
  ],
]);

/**
 * 案の Python の結果を手元に入れる形。表への書き込みの控え（writes・tableWrites）は、その列へ書くことを
 * 利用者が許した印なので、案のものは受け取らず、approved（手元の結果。無ければ null）のものにする。
 * 無ければ、次に実行したときに手元の利用者に聞く。読めない結果は空（アプリも表示しない）
 */
export function pythonOutputWithWritesOf(raw: unknown, approved: unknown): string {
  const output = parsePythonOutput(raw);
  if (!output) return "";
  const { writes: _writes, tableWrites: _tableWrites, ...rest } = output;
  const { writes, tableWrites } = parsePythonOutput(approved) ?? {};
  const kept = stringifyPythonOutput({ ...rest, ...(writes ? { writes } : {}), ...(tableWrites ? { tableWrites } : {}) });
  // 合わせて保存形の上限を超えると、結果ごと読めなくなる。そのときは控えを付けない
  return parsePythonOutput(kept) ? kept : stringifyPythonOutput(rest);
}

/**
 * Python の結果を比べる形。出た文字と読んだ表の印を見て、日時や版だけが違う「実行し直しただけ」は変わっていない
 * ものとする（読んだ表が違うのに手元の結果を残すと、取り込んだあと「前の表の結果」と出続ける）。図があるときは実行した日時と大きさも見る（共有の写しでは図の id が置き換わり、同じ図でも違う値になる。
 * 描き直した図は、大きさが同じでも変更として出す）
 */
export function pythonOutputSignature(raw: unknown): string {
  const output = parsePythonOutput(raw);
  if (!output) return "";
  const { stdout, stderr, repr, error, images, ranAt, inputs } = output;
  const figures = images.length > 0 ? [ranAt, ...images.map((image) => [image.width, image.height])] : [];
  return JSON.stringify([stdout, stderr, repr, error, inputs?.sha256 ?? "", figures]);
}

/** 画面で見分けの付かない違い（幅の無い文字・文字の合成の仕方・前後の空白）をそろえる */
export function visibleText(text: string): string {
  return normalizeNfc(text.replace(/\p{Default_Ignorable_Code_Point}/gu, "")).trim();
}

/**
 * 置き換える媒体ブロックは、名前が同じに見える（画面上は差し替えに見えない）とき手元の url を保つ。
 * 差分の表示（proposal-diff）と取り込み（proposal-apply）の両方がこれを通し、出る url と入る url をそろえる
 */
export function withKeptMediaUrl(current: any, next: any): any {
  if (!MEDIA_BLOCK_TYPES.has(next?.type) || current?.type !== next.type || !current.props?.url) return next;
  const nameOf = (block: any) => visibleText(String(block.props?.name ?? ""));
  if (nameOf(current) !== nameOf(next)) return next;
  return { ...next, props: { ...next.props, url: current.props.url } };
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** 参照先や結果を props に持つブロックの、行き先・結果の行。何に変わるのかを差分で確かめられるようにする */
function referenceLines(b: Record<string, any>): string[] {
  const props = b.props ?? {};
  if (b.type === "bookmark") {
    // domain は出さない（差出人が書ける値。取り込みで url から出し直す）
    return [`[bookmark] ${str(props.title)}`.trim(), str(props.description), str(props.url) && `→ ${props.url}`];
  }
  if (MEDIA_BLOCK_TYPES.has(b.type)) {
    // pdf は Markdown 化に出ないので、名前の行をここで足す
    const name = b.type === "pdf" && str(props.name) ? `[pdf: ${props.name}]` : "";
    return [name, isRemoteMediaRef(str(props.url)) ? `→ ${props.url}` : ""];
  }
  if (b.type === "dataTable") {
    const source = parseDataTableSource(props.source) as Record<string, any> | null;
    const from = source ? `${str(source.fileName)} (${str(source.fileId)})` : str(props.source);
    return [`[dataTable] ${str(props.caption)}`.trim(), from && `← ${from}`];
  }
  if (b.type === "meetingTranscript") {
    return [`[meetingTranscript] file: ${str(props.fileId)} / recording: ${str(props.recordingId)}`];
  }
  if (b.type === "python") {
    // 残した結果も取り込むので、ノートの画面と同じ順で出す（図は大きさだけ）
    const output = parsePythonOutput(props.output);
    if (!output) return [];
    const figures = output.images.map((image) => `[image: ${image.width}×${image.height}]`);
    const lines = [output.stdout, output.repr && `→ ${output.repr}`, ...figures, output.stderr, output.error];
    return lines.map((line) => line.trim());
  }
  if (b.type === "mcpApp") {
    return parseInputSources(props.inputSources).map((s) => `${s.field} ← ${s.block} / ${s.column}`);
  }
  return [];
}

/**
 * ブロック 1 個を Markdown 断片にする（子ブロックは含めない）。
 * 中身を持たないブロック（chart 等）は空文字を返す。呼び出し側は
 * 「（ブロックの設定が変わりました）」のような一行に置き換える。
 * tableName は、計算の書き戻し先に出す表の名前（表の id から引く。省くと id のまま）
 */
export function blockToReadableText(block: unknown, tableName: (id: string) => string = (id) => id): string {
  if (!block || typeof block !== "object") return "";
  const b = block as Record<string, any>;
  let solo: Record<string, any> = b;
  if (Array.isArray(b.children) && b.children.length > 0) solo = { ...solo, children: [] };
  if (MEDIA_BLOCK_TYPES.has(b.type) && b.props && typeof b.props === "object") {
    solo = { ...solo, props: { ...b.props, url: "" } };
  }
  // 計算ブロックは式と書き戻し先を props に持つ。どの値をどの表のどの列へ書くかが決まるので、差分に出す
  if (b.type === "calc") {
    const name = typeof b.props?.name === "string" && b.props.name ? `: ${b.props.name}` : "";
    const scope = b.props?.scope === "note" ? " (scope: note)" : "";
    const source = typeof b.props?.source === "string" ? b.props.source : "";
    const targets = Object.entries(parseCalcTargets(str(b.props?.targets))).map(
      ([variable, target]) => `${variable} → ${tableName(target.tableBlockId)} / ${target.column}`,
    );
    return [`[calc${name}]${scope}\n${source}`.trim(), ...targets].join("\n");
  }
  // 上付き・下付きは差分エンジンの署名（平文）が比べないので、表示にもタグを出さない
  // （比べないものを表示だけするとノイズになる — 媒体の url と同じ扱い）
  let text = blocksToMarkdown([solo], 0, { scripts: false }).trim();
  if (b.type === "bookmark" || b.type === "dataTable" || b.type === "meetingTranscript") {
    return referenceLines(b).filter(Boolean).join("\n");
  }
  // 媒体は名前の 1 行（[image: 構成図.png]）だけになるので、画像の下の説明も添える（何の画像が入るか分かるように）
  const caption = MEDIA_BLOCK_TYPES.has(b.type) && typeof b.props?.caption === "string" ? b.props.caption.trim() : "";
  if (caption) text = text ? `${text}\n${caption}` : caption;
  // 媒体と mcpApp の参照先は後ろに添える（url は solo で空にしたので、元のブロックから読む）
  text = [text, ...referenceLines(b)].filter(Boolean).join("\n");
  // リンクは中身の文字しか出ないので、行き先を後ろに添える。文字だけ見せると、
  // 「公式資料」の行き先が別のサイトに変わっていても見分けられない（取り込む人が確かめられるように）
  const hrefs = collectLinkHrefs(b.content);
  return hrefs.length > 0 ? `${text}\n${hrefs.map((h) => `→ ${h}`).join("\n")}` : text;
}

/** インラインの中のリンクの行き先（表のセルの中も見る）。並びは文書順、重複は 1 つに */
function collectLinkHrefs(content: unknown): string[] {
  const out = new Set<string>();
  const walk = (node: unknown, depth: number) => {
    if (depth > 20 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, depth + 1);
      return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === "link" && typeof n.href === "string") out.add(n.href);
    if (n.content !== undefined) walk(n.content, depth + 1);
    if (n.rows !== undefined) walk(n.rows, depth + 1);
    if (n.cells !== undefined) walk(n.cells, depth + 1);
  };
  walk(content, 0);
  return [...out];
}
