// チャットの回答の HTML を、カスタムブロック（mcpApp・source="html"）として残す部品（純ロジック＋素材の保存）
//
// 名前の書き置き（<script type="application/json" id="graphium-block">）がある HTML は、
// カスタムブロックとして書かれたものとみなし、「ノートに残す」で素材に保存してブロックにする。
// 書き置きの無い HTML は今までどおり htmlPreview（コードだけ）で残す（呼び出し側が分ける）。

import type { GraphiumDocument } from "../../lib/document-types";
import { LATEST_DOCUMENT_VERSION } from "../../lib/document-migration";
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

/** ファイル名に使える形（書き置きの名前から。使えない文字を除く） */
function fileNameFor(name: string): string {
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
  return {
    version: LATEST_DOCUMENT_VERSION,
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
  };
}
