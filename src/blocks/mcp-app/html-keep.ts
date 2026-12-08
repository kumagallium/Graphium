// チャットの回答の HTML を、カスタムブロック（mcpApp・source="html"）として残す部品（純ロジック＋素材の保存）
//
// 名前の書き置き（<script type="application/json" id="graphium-block">）がある HTML は、
// カスタムブロックとして書かれたものとみなし、「ノートに残す」で素材に保存してブロックにする。
// 書き置きの無い HTML は今までどおり htmlPreview（コードだけ）で残す（呼び出し側が分ける）。

import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import {
  HTML_BLOCK_MAX_BYTES,
  htmlBlockName,
  parseBlockManifest,
  sha256Hex,
  utf8Bytes,
} from "../../features/custom-blocks/html-block";
import { mcpAppBlockFor, type McpAppBlockProps, type UploadAsset } from "./panel-props";

/** この HTML をカスタムブロックとして残すか（名前の書き置きがあり、大きさが上限の内側） */
export function isCustomBlockHtml(source: string): boolean {
  return parseBlockManifest(source) !== null && utf8Bytes(source) <= HTML_BLOCK_MAX_BYTES;
}

/** ファイル名に使える形（書き置きの名前から。使えない文字を除く。棚が名前でまとめるときの逆引きにも使う） */
export function fileNameFor(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 60) || "block";
  return `${safe}.html`;
}

export type HtmlCustomBlockProps = McpAppBlockProps & {
  source: "html";
  htmlFileId: string;
  htmlSha256: string;
  aiFill: string;
};

/** HTML を素材に保存し、カスタムブロックの props を作る。保存に失敗したら例外（呼び出し側が「残せませんでした」を出す） */
export async function buildHtmlCustomBlockProps(source: string, uploadAsset: UploadAsset): Promise<HtmlCustomBlockProps> {
  if (!isCustomBlockHtml(source)) throw new Error("not a custom block HTML");
  const name = htmlBlockName(source);
  const file = new File([source], fileNameFor(name), { type: "text/html" });
  const { fileId } = await uploadAsset(file);
  return htmlCustomBlockPropsForMaterial(source, fileId);
}

/**
 * すでに素材にある HTML（fileId）から、カスタムブロックの props を作る（再アップロードしない）。
 * 棚の「新しいノートに置く」と、ブロックの「新しい版があります」からの下書きの確定が使う
 */
export async function htmlCustomBlockPropsForMaterial(
  source: string,
  fileId: string,
  fileName?: string,
): Promise<HtmlCustomBlockProps> {
  const name = htmlBlockName(source, fileName);
  return {
    server: "",
    tool: name,
    resourceUri: "",
    input: "{}",
    result: "",
    resultOmitted: false,
    snapshotFileId: "",
    aiFill: "",
    source: "html",
    htmlFileId: fileId,
    htmlSha256: await sha256Hex(source),
  };
}

/** ノートに足すカスタムブロック 1 個 */
export function htmlCustomBlockFor(props: HtmlCustomBlockProps, id: string = crypto.randomUUID()) {
  return mcpAppBlockFor(props, id);
}

/** 単独チャットから作る新しいノート（題はブロックの名前、本文はこのブロック 1 つ） */
export function buildHtmlCustomBlockNoteDocument(
  props: HtmlCustomBlockProps,
  now: string = new Date().toISOString(),
): GraphiumDocument {
  const title = props.tool;
  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [htmlCustomBlockFor(props)],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "human",
    createdAt: now,
    modifiedAt: now,
  });
}

// ---- ノートの中のカスタムブロックを探す（置き換え先の判定。純関数） ----

/** 文書のブロック（入れ子の children も含む）を順にたどる */
function* walkBlocks(blocks: unknown): Generator<any> {
  if (!Array.isArray(blocks)) return;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    yield b;
    yield* walkBlocks((b as any).children);
  }
}

/**
 * 「AI に作ってもらう」で覚えた空のブロックが、置き換え先として今も使えるか。
 * ノートにまだあり、mcpApp で、server が空かつ source が "html" でない（置いたままの準備状態）なら、そのブロック。
 * 別のものに変わっていたら（HTML を選んだ・ツールを選んだ・消した）null で、呼び出し側は末尾に足す
 */
export function emptyCustomBlockTarget(document: unknown, blockId: string | null | undefined): any | null {
  if (!blockId) return null;
  for (const b of walkBlocks(document)) {
    if (b.id !== blockId) continue;
    if (b.type !== "mcpApp") return null;
    const p = b.props ?? {};
    const serverEmpty = typeof p.server !== "string" || p.server === "";
    return serverEmpty && p.source !== "html" ? b : null;
  }
  return null;
}

/** 名前の比べ方（前後の空白を落として完全一致） */
function sameName(a: unknown, b: string): boolean {
  return typeof a === "string" && a.trim() === b.trim();
}

/** その名前（ブロックの props.tool。書き置きの name）を持つ自作の HTML のカスタムブロック。入れ子の中も探す */
export function findNamedCustomBlocks(document: unknown, name: string): any[] {
  if (!name.trim()) return [];
  const found: any[] = [];
  for (const b of walkBlocks(document)) {
    if (b.type !== "mcpApp") continue;
    const p = b.props ?? {};
    if (p.source === "html" && sameName(p.tool, name)) found.push(b);
  }
  return found;
}

/** 同じ名前のカスタムブロックがちょうど 1 つあるときだけ、そのブロック（0 個・2 つ以上は null） */
export function sameNameCustomBlockTarget(document: unknown, name: string): any | null {
  const found = findNamedCustomBlocks(document, name);
  return found.length === 1 ? found[0] : null;
}

/**
 * 置き換えで書き換える props（残してある結果・入力は触らない）。
 * htmlSha256 は「結果を残したときの HTML のハッシュ」なので、結果を残してあるブロックでは今の値のままにする
 * （新しい HTML のハッシュと食い違い、html-source.tsx の「結果を残したときから書き換わっています」の注意が出る）。
 * 結果がまだ無いブロックは注意の対象がないので、新しいハッシュにそろえる
 */
export function replacedHtmlProps(
  current: Record<string, unknown>,
  next: Pick<HtmlCustomBlockProps, "htmlFileId" | "htmlSha256" | "tool">,
): { htmlFileId: string; htmlSha256: string; tool: string } {
  const hasResult = typeof current.result === "string" && current.result !== "";
  const keepSha = hasResult && typeof current.htmlSha256 === "string" && current.htmlSha256 !== "";
  return {
    htmlFileId: next.htmlFileId,
    htmlSha256: keepSha ? (current.htmlSha256 as string) : next.htmlSha256,
    tool: next.tool,
  };
}
