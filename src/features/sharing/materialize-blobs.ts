// Fork 時の `shared-blob:` URL materialize（Phase 2c-2）。
//
// 設計判断（docs/internal/team-shared-storage-design.md §12 Phase 2c）:
// - Fork 後のローカルノートは blob root の可用性に依存させない（PKM 原則）
// - shared 側から bytes を取得して、自分の MediaProvider に再 upload する
// - 元の BlobRef は extra.blobs に残っているので hash 引きで対応 BlobRef を取れる
// - mime type は BlobRef に保存されていないため、マジックバイトで sniff する
//   （legacy 共有データも扱えるよう、保存時の mime キャッシュには依存しない）

import type { GraphiumDocument } from "../../lib/document-types";
import type { BlobRef } from "../../lib/storage/shared";
import { getActiveProvider } from "../../lib/storage/registry";
import { HTML_BLOCK_MAX_BYTES } from "../custom-blocks/html-block";
import { safeMediaType } from "../../lib/safe-media-type";
import { parseSharedBlobUrl } from "./auto-blob";
import { mapPythonOutputImageIds, pythonOutputImageIds } from "../python-block/python";
import { ownTable } from "../../lib/own-table";
import { clipText } from "../../lib/normalize-text";

const MEDIA_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

/**
 * doc を走査して `shared-blob:<hash>` 形式の url を持つブロックの hash を集める。
 * 同じ hash は dedup。
 */
export function collectSharedBlobHashes(doc: GraphiumDocument): string[] {
  const seen = new Set<string>();
  const walk = (blocks: any[] | undefined): void => {
    if (!blocks) return;
    for (const b of blocks) {
      if (MEDIA_TYPES.has(b?.type) && typeof b?.props?.url === "string") {
        const hash = parseSharedBlobUrl(b.props.url);
        if (hash) seen.add(hash);
      }
      if (b?.children?.length) walk(b.children);
    }
  };
  for (const page of doc.pages ?? []) walk(page.blocks);
  return [...seen];
}

/**
 * doc 内の `shared-blob:<hash>` url を mapping に従って置換した新しい doc を返す。
 * mapping は hash → 新 url（ローカル MediaProvider が返したもの）。immutable。
 */
export function rewriteSharedBlobUrls(
  doc: GraphiumDocument,
  mapping: Map<string, string>,
): GraphiumDocument {
  if (mapping.size === 0) return doc;
  const remap = (blocks: any[]): any[] =>
    blocks.map((b) => {
      let next = b;
      if (
        MEDIA_TYPES.has(b?.type) &&
        typeof b?.props?.url === "string"
      ) {
        const hash = parseSharedBlobUrl(b.props.url);
        if (hash && mapping.has(hash)) {
          next = { ...b, props: { ...b.props, url: mapping.get(hash)! } };
        }
      }
      if (next?.children?.length) {
        next = { ...next, children: remap(next.children) };
      }
      return next;
    });
  return {
    ...doc,
    pages: doc.pages.map((p) => ({ ...p, blocks: remap(p.blocks) })),
  };
}

/** mcpApp ブロックが共有の blob を指す props（HTML の実体 / 静止画） */
export type McpAppSharedRef = {
  prop: "htmlFileId" | "snapshotFileId" | "pythonImage";
  /** "sha256:<hex>" */
  hash: string;
  /** ブロックの名前（props.tool）。HTML を素材に戻すときのファイル名に使う */
  name: string;
};

/**
 * doc を走査して、mcpApp ブロックの htmlFileId / snapshotFileId のうち `shared-blob:<hash>` のものを集める。
 * 同じ (prop, hash) は dedup。htmlFileId は source が "html" のブロックだけ。入れ子も拾う。
 */
export function collectMcpAppSharedRefs(doc: GraphiumDocument): McpAppSharedRef[] {
  const seen = new Set<string>();
  const refs: McpAppSharedRef[] = [];
  const add = (prop: McpAppSharedRef["prop"], v: unknown, name: unknown): void => {
    if (typeof v !== "string") return;
    const hash = parseSharedBlobUrl(v);
    if (!hash || seen.has(`${prop}|${hash}`)) return;
    seen.add(`${prop}|${hash}`);
    refs.push({ prop, hash, name: typeof name === "string" ? name : "" });
  };
  const walk = (blocks: any[] | undefined): void => {
    if (!blocks) return;
    for (const b of blocks) {
      if (b?.type === "mcpApp" && b.props) {
        if (b.props.source === "html") add("htmlFileId", b.props.htmlFileId, b.props.tool);
        add("snapshotFileId", b.props.snapshotFileId, b.props.tool);
      }
      if (b?.type === "python" && b.props) {
        for (const id of pythonOutputImageIds(b.props.output)) add("pythonImage", id, "");
      }
      if (b?.children?.length) walk(b.children);
    }
  };
  for (const page of doc.pages ?? []) walk(page.blocks);
  return refs;
}

/**
 * mcpApp ブロックの `shared-blob:<hash>` を、手元の素材の fileId に置換した新しい doc を返す。
 * mapping は "<prop>|<hash>" → 手元の fileId。immutable。
 */
export function rewriteMcpAppSharedRefs(
  doc: GraphiumDocument,
  mapping: Map<string, string>,
): GraphiumDocument {
  if (mapping.size === 0) return doc;
  const pick = (prop: McpAppSharedRef["prop"], v: unknown): string | undefined => {
    if (typeof v !== "string") return undefined;
    const hash = parseSharedBlobUrl(v);
    return hash ? mapping.get(`${prop}|${hash}`) : undefined;
  };
  const remap = (blocks: any[]): any[] =>
    blocks.map((b) => {
      let next = b;
      if (b?.type === "mcpApp" && b.props) {
        const props = { ...b.props };
        let changed = false;
        const html = b.props.source === "html" ? pick("htmlFileId", props.htmlFileId) : undefined;
        if (html !== undefined) {
          props.htmlFileId = html;
          changed = true;
        }
        const snap = pick("snapshotFileId", props.snapshotFileId);
        if (snap !== undefined) {
          props.snapshotFileId = snap;
          changed = true;
        }
        if (changed) next = { ...b, props };
      }
      if (b?.type === "python" && b.props && typeof b.props.output === "string") {
        const out = mapPythonOutputImageIds(b.props.output, (id) => pick("pythonImage", id));
        if (out !== b.props.output) next = { ...b, props: { ...b.props, output: out } };
      }
      if (next?.children?.length) {
        next = { ...next, children: remap(next.children) };
      }
      return next;
    });
  return {
    ...doc,
    pages: doc.pages.map((p) => ({ ...p, blocks: remap(p.blocks) })),
  };
}

/**
 * カスタムブロック（mcpApp）の「渡す表」の選び（htmlTables）を外した新しい doc を返す（変えるものが無ければ同じ doc）。
 * 共有から自分のノートにしたとき、受け取った人が自分で選び直すまで、何も渡らないようにする
 */
export function clearMcpAppHtmlTables(doc: GraphiumDocument): GraphiumDocument {
  let changed = false;
  const clear = (blocks: any[]): any[] =>
    blocks.map((b) => {
      let next = b;
      if (b?.type === "mcpApp" && b.props && b.props.htmlTables) {
        next = { ...b, props: { ...b.props, htmlTables: "" } };
        changed = true;
      }
      if (next?.children?.length) {
        const children = clear(next.children);
        if (children !== next.children) next = { ...next, children };
      }
      return next;
    });
  const pages = doc.pages.map((p) => ({ ...p, blocks: clear(p.blocks) }));
  return changed ? { ...doc, pages } : doc;
}

/** HTML を素材に戻すときのファイル名（名前から作る。ファイル名に使えない文字は `_` に） */
function htmlMaterialFilename(name: string): string {
  const base = name
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return `${clipText(base, 80) || "custom-block"}.html`;
}

/**
 * バイト列から MIME タイプを推定する（マジックバイト判定）。
 * 識別できない場合は "application/octet-stream" を返す。
 */
export function sniffMimeType(bytes: Uint8Array): string {
  if (bytes.length >= 4) {
    // PNG: 89 50 4E 47
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
      return "image/png";
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    // GIF: 47 49 46 38 ("GIF8")
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38)
      return "image/gif";
    // PDF: %PDF
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
      return "application/pdf";
  }
  if (bytes.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    )
      return "image/webp";
    // MP4: ....ftyp
    if (
      bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    )
      return "video/mp4";
  }
  if (bytes.length >= 3) {
    // MP3 (ID3 tagged): "ID3"
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return "audio/mpeg";
  }
  if (bytes.length >= 2) {
    // MP3 frame sync: FF F? (without ID3 tag)
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
  }
  return "application/octet-stream";
}

/** ファイル名の拡張子から MIME を推定する（マジックバイトで分からない docx / xlsx / csv / wav / m4a など用）。知らなければ null */
export function mimeFromFilename(filename: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (!ext || ext === filename.toLowerCase()) return null;
  return FILENAME_MIME[ext] ?? null;
}

const FILENAME_MIME: Record<string, string> = ownTable({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  flac: "audio/flac",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
});

/** MIME → 拡張子（restored ファイル名生成用、知らないものは "bin"） */
export function extensionForMime(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "application/pdf":
      return "pdf";
    case "video/mp4":
      return "mp4";
    case "audio/mpeg":
      return "mp3";
    default:
      return "bin";
  }
}

export type FetchBlobBytes = (ref: BlobRef) => Promise<Uint8Array>;
export type UploadMediaFile = (file: File) => Promise<{ url: string }>;

export type MaterializeOptions = {
  /** SharedEntry.extra.blobs[] — hash 引きで bytes 取得元の BlobRef を選ぶ（mime があれば登録時の種類に使う） */
  blobs: (BlobRef & { mime?: string })[];
  /** BlobRef からバイト列を読み出す（典型: LocalFolderBlobProvider.get） */
  fetchBytes: FetchBlobBytes;
  /** バイト列を自分の MediaProvider に登録して新 url を返す（典型: handleUploadMedia） */
  uploadMedia: UploadMediaFile;
  /**
   * uploadMedia が返した url から、手元の素材の fileId を引く（mcpApp ブロックは fileId で参照するため）。
   * 未指定なら今の保存先の extractFileId
   */
  extractFileId?: (url: string) => string | null;
};

export type MaterializeResult = {
  /** url 置換後の新しい doc */
  doc: GraphiumDocument;
  /** materialize された hash → 新 url */
  mapping: Map<string, string>;
  /** 解決できなかった hash（extra.blobs に対応 BlobRef が無い等） */
  missing: string[];
};

/**
 * doc 内の `shared-blob:<hash>` を MediaProvider 配下の url に置換する。
 *
 * - 各 hash について extra.blobs から BlobRef を引き、bytes を取得
 * - mime を sniff して File を構築 → uploadMedia → 新 url
 * - 全 hash 分繰り返して mapping を作り、rewriteSharedBlobUrls で適用
 *
 * 解決できなかった hash は missing に積んで返す（doc 内の url はそのまま `shared-blob:` で残る）。
 * 呼び出し側でユーザーに警告するなど、ハンドリングは任せる。
 */
export async function materializeSharedBlobs(
  doc: GraphiumDocument,
  opts: MaterializeOptions,
): Promise<MaterializeResult> {
  const hashes = collectSharedBlobHashes(doc);
  const mcpRefs = collectMcpAppSharedRefs(doc);
  if (hashes.length === 0 && mcpRefs.length === 0) {
    return { doc: clearMcpAppHtmlTables(doc), mapping: new Map(), missing: [] };
  }
  const blobByHash = new Map<string, BlobRef & { mime?: string }>();
  for (const b of opts.blobs) {
    if (b && typeof b.hash === "string") blobByHash.set(b.hash, b);
  }
  const mapping = new Map<string, string>();
  const missing: string[] = [];
  for (const hash of hashes) {
    const ref = blobByHash.get(hash);
    if (!ref) {
      missing.push(hash);
      continue;
    }
    try {
      const bytes = await opts.fetchBytes(ref);
      // 種類は 宣言された mime > マジックバイト > ファイル名の拡張子 の順で決める
      const sniffed = sniffMimeType(bytes);
      // 申告は共有した側が決める値なので、文書・スクリプトとして動く種類は置き換える
      const mime = safeMediaType(
        ref.mime ||
          (sniffed !== "application/octet-stream" ? sniffed : ((ref.filename && mimeFromFilename(ref.filename)) || sniffed)),
      );
      const filename = ref.filename || `restored-${hash.replace(/[^a-z0-9]/gi, "").slice(0, 12)}.${extensionForMime(mime)}`;
      const file = new File([bytes as BlobPart], filename, { type: mime });
      const { url } = await opts.uploadMedia(file);
      mapping.set(hash, url);
    } catch {
      missing.push(hash);
    }
  }

  // カスタムブロック（mcpApp）の HTML・静止画。HTML は素材（.html）として保存し直して fileId を差し替える。
  // 読めない・大きすぎる・素材にできなかったものは missing に積み、shared-blob: のまま残す
  const mcpMapping = new Map<string, string>();
  const extractFileId = opts.extractFileId ?? ((url: string) => getActiveProvider().extractFileId(url));
  for (const ref of mcpRefs) {
    const blob = blobByHash.get(ref.hash);
    if (!blob) {
      if (!missing.includes(ref.hash)) missing.push(ref.hash);
      continue;
    }
    try {
      const bytes = await opts.fetchBytes(blob);
      let file: File;
      if (ref.prop === "htmlFileId") {
        if (bytes.length > HTML_BLOCK_MAX_BYTES) throw new Error("too large");
        // 自作 HTML の素材だけは .html（text/html）で持つ。隔離した枠でしか描かないので例外にする
        file = new File([bytes as BlobPart], htmlMaterialFilename(ref.name), { type: "text/html" });
      } else {
        const sniffed = sniffMimeType(bytes);
        const filename = blob.filename || `restored-${ref.hash.replace(/[^a-z0-9]/gi, "").slice(0, 12)}.${extensionForMime(sniffed)}`;
        file = new File([bytes as BlobPart], filename, { type: safeMediaType(blob.mime || sniffed) });
      }
      const { url } = await opts.uploadMedia(file);
      const fileId = extractFileId(url);
      if (!fileId) throw new Error("no fileId");
      mcpMapping.set(`${ref.prop}|${ref.hash}`, fileId);
    } catch {
      if (!missing.includes(ref.hash)) missing.push(ref.hash);
    }
  }

  return {
    doc: clearMcpAppHtmlTables(rewriteMcpAppSharedRefs(rewriteSharedBlobUrls(doc, mapping), mcpMapping)),
    mapping,
    missing,
  };
}
