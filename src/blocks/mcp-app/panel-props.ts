// mcpApp ブロックの props ⇄ ChatAppPanel の変換と、結果からの静止画の取り出し（純ロジック）
//
// ブロックの props は文字列と真偽だけ（BlockNote の props の制約）。input・result は JSON 文字列で持つ。
// 共有フォルダの他人のノートにも入りうるので、読むときは保存チャットと同じく値を信頼せず、
// isValidChatAppPanel を通らないものはパネルにしない。

import type { ChatAppPanel, GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { isValidChatAppPanel } from "../../features/mcp-apps/valid-panel";
import { stripControlChars } from "../../features/mcp-apps/panel-message";
import { formatPanelHeight } from "../../features/mcp-apps/sandbox";
import { serverHintOf } from "../../features/mcp-apps/server-identity";
import type { McpServerEntry } from "../../features/settings/store";
import { ownTable } from "../../lib/own-table";

/** ブロックの props（propSchema と同じ形） */
export type McpAppBlockProps = {
  server: string;
  tool: string;
  resourceUri: string;
  /** JSON 文字列（オブジェクト） */
  input: string;
  /** JSON 文字列。無ければ "" */
  result: string;
  resultOmitted: boolean;
  /** 静止画の素材の id。無ければ "" */
  snapshotFileId: string;
  /**
   * 相手のサーバーを見分ける手掛かり（server-identity.ts の serverHintOf。無ければ ""）。
   * 名前が今の設定に無いとき、同じ相手の接続を探すのに使う。前からあるブロックには無い
   */
  serverHint?: string;
};

/** props 全体の JSON の上限（壊れた・巨大な値で重くしない）。結果が大きいときはサーバーが載せない決まりの内側 */
const MAX_JSON_CHARS = 4 * 1024 * 1024;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** props.openGate の値: 外の AI が MCP で置いたパネル。利用者が「画面を開く」を押すまで読み込まない */
export const MCP_APP_OPEN_GATE_AI = "ai";

/** 結果（JSON にした長さ）の上限。サーバーがチャットのパネルに結果を載せる上限（512 KB）と同じ */
export const MCP_APP_RESULT_MAX_CHARS = 512 * 1024;

/**
 * ノートから道具を呼んだ結果 → ChatAppPanel。結果が大きすぎる・JSON にできないときは入れずに resultOmitted
 * （チャットのパネルと同じ決まり）
 */
export function panelFromRun(args: {
  server: string;
  tool: string;
  resourceUri: string;
  input: Record<string, unknown>;
  result: Record<string, unknown>;
}): ChatAppPanel {
  let size = Infinity;
  try {
    size = JSON.stringify(args.result).length;
  } catch {
    // 直列化できないものは省く側に倒す
  }
  const base = { server: args.server, tool: args.tool, resourceUri: args.resourceUri, input: args.input };
  return size > MCP_APP_RESULT_MAX_CHARS ? { ...base, resultOmitted: true } : { ...base, result: args.result };
}

/** ChatAppPanel → ブロックの props。resultOmitted のときは結果を持たない */
export function panelToBlockProps(panel: ChatAppPanel, snapshotFileId = ""): McpAppBlockProps {
  const omitted = panel.resultOmitted === true;
  return {
    server: panel.server,
    tool: panel.tool,
    resourceUri: panel.resourceUri,
    input: JSON.stringify(panel.input ?? {}),
    result: !omitted && panel.result !== undefined ? JSON.stringify(panel.result) : "",
    resultOmitted: omitted,
    snapshotFileId,
  };
}

/**
 * ブロックの props → ChatAppPanel。JSON の読み取りに失敗する・形の検査を通らないときは null
 * （描かずに 1 行の説明を出す側へ）
 */
export function blockPropsToPanel(props: Partial<Record<keyof McpAppBlockProps, unknown>> | null | undefined): ChatAppPanel | null {
  if (!props) return null;
  const inputText = str(props.input);
  const resultText = str(props.result);
  if (inputText.length > MAX_JSON_CHARS || resultText.length > MAX_JSON_CHARS) return null;
  let input: unknown;
  let result: unknown;
  try {
    input = JSON.parse(inputText || "{}");
    result = resultText ? JSON.parse(resultText) : undefined;
  } catch {
    return null;
  }
  const candidate: Record<string, unknown> = {
    server: str(props.server),
    tool: str(props.tool),
    resourceUri: str(props.resourceUri),
    input,
  };
  if (result !== undefined) candidate.result = result;
  if (props.resultOmitted === true) candidate.resultOmitted = true;
  return isValidChatAppPanel(candidate) ? candidate : null;
}

/**
 * 取っ手で決めた高さをブロックの props（panelHeight）に残す関数。編集できないエディタ
 * （他人のノート・アーカイブ・ゴミ箱）では undefined を返し、パネルはその表示の間だけ覚える
 */
export function savePanelHeight(
  editor: { isEditable?: boolean; updateBlock?: (id: string, update: unknown) => void } | null | undefined,
  blockId: string | undefined,
): ((height: number | null) => void) | undefined {
  if (!editor || !blockId || editor.isEditable === false || typeof editor.updateBlock !== "function") return undefined;
  return (height) => {
    try {
      editor.updateBlock!(blockId, { type: "mcpApp", props: { panelHeight: formatPanelHeight(height) } });
    } catch (err) {
      console.warn("パネルの高さを残せませんでした:", err);
    }
  };
}

/** 静止画として残してよい画像の種類。SVG はスクリプトを含みうるので入れない */
export const SNAPSHOT_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** 静止画の大きさの上限（復号後） */
const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;

const EXT: Record<string, string> = ownTable({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" });

export type SnapshotImage = { mimeType: string; base64: string };

/** 結果（CallToolResult）の content から、最初の対応する画像 1 枚を取り出す。無ければ null */
export function extractSnapshotImage(result: unknown): SnapshotImage | null {
  if (!result || typeof result !== "object") return null;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const c = item as { type?: unknown; mimeType?: unknown; data?: unknown };
    if (c.type !== "image" || typeof c.mimeType !== "string" || typeof c.data !== "string") continue;
    const mimeType = c.mimeType.trim().toLowerCase();
    if (!(SNAPSHOT_MIME_TYPES as readonly string[]).includes(mimeType)) continue;
    // 復号後の大きさの見積り（base64 は 4 文字で 3 バイト）
    if (c.data.length === 0 || (c.data.length * 3) / 4 > MAX_SNAPSHOT_BYTES) continue;
    return { mimeType, base64: c.data };
  }
  return null;
}

/** 取り出した画像を素材として保存するための File にする（復号に失敗したら null） */
export function snapshotImageToFile(image: SnapshotImage, baseName: string): File | null {
  try {
    const binary = atob(image.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const safe = stripControlChars(baseName).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 60) || "panel";
    return new File([bytes], `${safe}.${EXT[image.mimeType] ?? "png"}`, { type: image.mimeType });
  } catch {
    return null;
  }
}

/** 素材の保存（fm.handleUploadAsset と同じ形。重複は保存側の仕組みに任せる） */
export type UploadAsset = (file: File) => Promise<{ fileId: string }>;

/**
 * パネルをノートのブロックの props にする。結果に静止画があれば素材として保存して id を入れる
 * （保存に失敗しても静止画なしで残す。ブロックを作れないよりよい）。
 * servers（今の設定の接続）を渡すと、同じ名前の接続から相手の手掛かり（serverHint）も残す
 */
export async function buildMcpAppBlockProps(
  panel: ChatAppPanel,
  uploadAsset: UploadAsset | undefined,
  servers: readonly McpServerEntry[] = [],
): Promise<McpAppBlockProps> {
  let snapshotFileId = "";
  const image = panel.resultOmitted ? null : extractSnapshotImage(panel.result);
  if (image && uploadAsset) {
    const file = snapshotImageToFile(image, `${panel.tool}-${panel.server}`);
    if (file) {
      try {
        snapshotFileId = (await uploadAsset(file)).fileId;
      } catch {
        snapshotFileId = "";
      }
    }
  }
  const serverHint = await serverHintOf(servers.find((s) => s.name === panel.server));
  return { ...panelToBlockProps(panel, snapshotFileId), serverHint };
}

/** 単独チャットから作るノートの題 */
export function mcpAppNoteTitle(panel: Pick<ChatAppPanel, "tool" | "server">): string {
  return `${panel.tool} — ${panel.server}`;
}

/** 「ノートに残す」で足す mcpApp ブロック 1 個（BlockNote の挿入にも、保存文書の blocks にもそのまま使える形） */
export function mcpAppBlockFor(props: McpAppBlockProps, id: string = crypto.randomUUID()) {
  return { id, type: "mcpApp" as const, props, children: [] as never[] };
}

/** 単独チャットから作る新しいノート（題は「{tool} — {server}」、本文はこのブロック 1 つ） */
export function buildMcpAppNoteDocument(
  panel: Pick<ChatAppPanel, "tool" | "server">,
  props: McpAppBlockProps,
  now: string = new Date().toISOString(),
): GraphiumDocument {
  const title = mcpAppNoteTitle(panel);
  return stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    pages: [
      {
        id: "main",
        title,
        blocks: [mcpAppBlockFor(props)],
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

/**
 * 道具に渡した入力を「名前: 値」の短い行にする（サーバーが無いときにブロックに添える）。
 * 値は他人のノートから来うるので文字として扱うだけ。8 行・1 行 120 文字まで
 */
export function summarizeInput(input: Record<string, unknown> | null | undefined): [string, string][] {
  if (!input || typeof input !== "object") return [];
  const rows: [string, string][] = [];
  for (const [k, v] of Object.entries(input)) {
    if (rows.length >= 8) break;
    const text = typeof v === "string" ? v : JSON.stringify(v) ?? String(v);
    rows.push([k.slice(0, 60), text.length > 120 ? `${text.slice(0, 120)}…` : text]);
  }
  return rows;
}
