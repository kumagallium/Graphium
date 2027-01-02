// .graphium-media-index.json の型定義と Drive 読み書き
// 全メディアファイルのメタデータを1ファイルに集約し、ギャラリー表示を高速化する

import { folderKey, isFolderOrChild, rebaseFolderPath } from "../../lib/folder-path";
import { foldTitleSpaces } from "../../lib/blank-text";
import { parseExternalSource } from "../network-graph/external-source";
import { isLegacyOfficeMime } from "../../lib/legacy-office";
import { registerExitFlush } from "../../lib/flush-on-exit";
import { parseYouTubeVideoId } from "../../lib/youtube";
import { fetchYouTubeMeta } from "./youtube-meta";
import { cutAt, readOcrEntry, sanitizeAltText, sanitizeOcrText } from "../../lib/ocr-text";
import { getActiveProvider, mediaUrlForActiveProvider } from "../../lib/storage/registry";
import { acceptRevisionOf, buildVersionGroups, linkedVersionsOf } from "./material-versions";
import { revisionPatch } from "./opened-copy-sync";
import { isDelimitedDataFile } from "../data-import/file-kind";
import { normalizeNoteContexts } from "../note-context/context-tags";
// チャートが直接参照する素材（config.assetSources）を利用ノートに数えるため。
// chart-config は純関数の葉モジュールで、こちらへ戻る import は無い
import { collectChartAssetFileIds, parseChartBlockConfig } from "../../blocks/chart/chart-config";
import { parseDataTableSource } from "../../blocks/data-table/source";
import {
  CONVERSATION_SOURCE_PREFIX,
  parseConversationFileId,
  type ConversationProvider,
} from "../../lib/conversation/types";
import type { GraphiumDocument } from "../../lib/document-types";
import { extractNoteRelations } from "../relations/extract-note-relations";
import { pythonOutputImageIds } from "../python-block/python";
import {
  docRefIdsFromRelations,
  hasWellFormedAssetUsageFields,
  mediaMapFromRelations,
} from "./asset-usage-from-relations";
import { repairMediaIndex } from "./media-index-shape";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const INDEX_FILE_NAME = ".graphium-media-index.json";

// ── 型定義 ──

/** メディアの種類 */
export type MediaType =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "url"
  | "document"
  | "data"
  | "memo"
  // AI との会話（Claude Code などの会話の記録を取り込んだもの）。実体のファイルを持たず、
  // 本文は saveMediaText に置く（下の isFilelessMediaEntry）
  | "conversation"
  | "other";

/**
 * 実体のファイル（uploadMedia のバイト列）を持たない素材か。
 *
 * URL ブックマークと AI との会話は、索引のエントリが唯一の登録で、ディスクの素材一覧
 * （listMediaFiles）には現れない。索引の再構築は「一覧に無い = 消えた」と見なして落とすので、
 * この 2 種類は一覧と突き合わせずに温存する。
 */
export function isFilelessMediaEntry(entry: { type: MediaType }): boolean {
  return entry.type === "url" || entry.type === "conversation";
}

/**
 * 「素材ライブラリ」として扱うドキュメント MIME 一覧。
 * Word/Excel/PowerPoint 系をひとまとめに mediaType="document" として登録し、
 * AssetGalleryView の document タブで一覧できるようにする。
 * PDF は専用 type が既にあるためここには含めない。
 */
const DOCUMENT_MIMES = new Set<string>([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/msword", // .doc
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.ms-excel", // .xls
  "application/vnd.openxmlformats-officedocument.presentationml.presentation", // .pptx
  "application/vnd.ms-powerpoint", // .ppt
]);

export function isDocumentMime(mimeType: string): boolean {
  return DOCUMENT_MIMES.has(mimeType);
}

/** Word (.docx) の MIME。埋め込み画像抽出は .docx のみ対応（.doc/.xls/.ppt は非対応）。 */
const WORD_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** 旧形式を含む Word MIME。一覧の Word 絞り込みに使う。 */
const WORD_DOCUMENT_MIMES = new Set([
  WORD_DOCX_MIME,
  "application/msword",
]);
/** PowerPoint (.pptx) の MIME */
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** Excel (.xlsx) の MIME */
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** 旧形式を含む Excel MIME。一覧の Excel 絞り込みに使う。 */
const EXCEL_MIMES = new Set([XLSX_MIME, "application/vnd.ms-excel"]);
/** 旧形式を含む PowerPoint MIME。一覧の PowerPoint 絞り込みに使う。 */
const POWERPOINT_MIMES = new Set([PPTX_MIME, "application/vnd.ms-powerpoint"]);

/**
 * ドキュメント一覧の絞り込みに使う種類。
 * 拡張子ではなく「どんな資料か」（文章・表・スライド）で分けるので、
 * 旧形式（.doc / .xls / .ppt）も新形式と同じ種類に入れる。
 */
export type DocumentKind = "pdf" | "word" | "excel" | "powerpoint";

/** 素材のドキュメント種類。ドキュメント一覧に出ない素材は null */
export function documentKindOf(entry: { type: MediaType; mimeType: string }): DocumentKind | null {
  if (entry.type === "pdf") return "pdf";
  if (entry.type !== "document") return null;
  if (WORD_DOCUMENT_MIMES.has(entry.mimeType)) return "word";
  if (EXCEL_MIMES.has(entry.mimeType)) return "excel";
  if (POWERPOINT_MIMES.has(entry.mimeType)) return "powerpoint";
  return null;
}

/** Word (.docx) 素材かどうか */
export function isWordDocxEntry(entry: { type: MediaType; mimeType: string }): boolean {
  return entry.type === "document" && entry.mimeType === WORD_DOCX_MIME;
}

/** PowerPoint (.pptx) 素材かどうか */
export function isPptxEntry(entry: { type: MediaType; mimeType: string }): boolean {
  return entry.type === "document" && entry.mimeType === PPTX_MIME;
}

/** Excel (.xlsx) 素材かどうか */
export function isXlsxEntry(entry: { type: MediaType; mimeType: string }): boolean {
  return entry.type === "document" && entry.mimeType === XLSX_MIME;
}

/** 旧形式の Office（.doc / .xls / .ppt）の素材か。本文の文字だけを読める（lib/legacy-office） */
export function isLegacyOfficeEntry(entry: { type: MediaType; mimeType: string }): boolean {
  return entry.type === "document" && isLegacyOfficeMime(entry.mimeType);
}

/**
 * 埋め込み画像抽出（PDF / Word .docx）の対象になる素材か。
 * PDF は pdf-image-extractor、Word は docx-import/extract-images が処理する。
 */
export function canExtractEmbeddedImages(entry: { type: MediaType; mimeType: string }): boolean {
  return entry.type === "pdf" || isWordDocxEntry(entry);
}

/**
 * この素材から既に埋め込み画像を抽出済みか。
 * 抽出された画像は derivedFromAssets に元素材の fileId を持つため、
 * それが 1 つでも index に存在すれば「抽出済み」とみなす。
 * （派生画像をすべて削除すれば再抽出できる状態に戻る）
 */
export function hasExtractedImages(
  entry: { fileId: string },
  index: { media: Array<{ derivedFromAssets?: string[]; deletedAt?: string; archivedAt?: string }> },
): boolean {
  // ゴミ箱の抽出画像は数えない（消したら取り出し直せる）
  return index.media.some((m) => !isTrashedMedia(m) && m.derivedFromAssets?.includes(entry.fileId));
}

/**
 * PowerPoint (.pptx) / Excel (.xlsx) 素材を展開できるか。
 * 「まだ取り出していないものは、取り込みからでも素材の詳細からでも取り出せる」
 * の判定に使う（run-intake.ts / AssetGalleryView 両方から参照）。
 */
export function canExpandOffice(entry: { type: MediaType; mimeType: string }): boolean {
  return isPptxEntry(entry) || isXlsxEntry(entry);
}

/**
 * この Office 素材を既に展開済みか。
 * - pptx: 派生画像が 1 件でもある、または `ocrText`（スライド文字）が入っていれば展開済み
 *   （画像が 1 枚も無いスライドだけの pptx でも、文字が入っていれば展開済みとみなす）
 * - xlsx: 派生 CSV（derivedFromAssets）の有無だけで判定
 */
export function hasExpandedOffice(
  entry: { fileId: string; type: MediaType; mimeType: string; ocrText?: string },
  index: { media: Array<{ derivedFromAssets?: string[] }> },
): boolean {
  if (hasExtractedImages(entry, index)) return true;
  if (isPptxEntry(entry) && !!entry.ocrText) return true;
  return false;
}

/** メディアが使用されているノートの情報 */
export type MediaUsage = {
  noteId: string;
  noteTitle: string;
  blockId: string;
};

/** URL ブックマークのメタデータ（type === "url" のとき） */
export type UrlMeta = {
  /** ドメイン名 */
  domain: string;
  /** 説明文（OGP description 等） */
  description?: string;
  /**
   * OGP 画像の URL（取得元の記録）。
   *
   * **描画には使わない。** publisher が自由に書ける値で、しかも CDN・計測ドメインを
   * 指すのが普通なので、そのまま `<img src>` に載せるとカードを描くたびに第三者へ
   * GET が飛ぶ（favicon で閉じたのと同じ経路が og:image で開いたままだった）。
   * 実際に描くのは下の `previewImage`（ローカルにキャッシュした実体）だけ。
   * ここに残すのは「どこから取ったか」の来歴と、キャッシュの取得元としての用途。
   */
  ogImage?: string;
  /**
   * Reader Mode (PR3-d) で抽出した本文の冒頭抜粋。
   * AssetGalleryView の URL カードに表示し、引用元の手がかりにする。
   * optional — 旧データには無くて良い。
   */
  excerpt?: string;
  /**
   * Reader Mode で検出した本文の言語コード（"en" / "ja" 等）。
   * 表示時のフォント切替・i18n 表示の余地として保持。
   */
  lang?: string;
  /**
   * Reader Mode で抽出した記事内の代表画像 URL（取得元の記録）。
   * `ogImage` と同じく**描画には使わない** — キャッシュ元としてだけ使い、
   * `ogImage` より優先する（記事固有の hero の方が中身を表すため）。
   */
  leadImage?: string;
  /**
   * ローカルにキャッシュしたプレビュー画像への参照。**描画に使うのはこれだけ。**
   *
   * 形式は `"media-text:<key>"` のみで、http(s) の URL は構造上ここに入らない
   * （入っていたら normalizeMediaIndexEntry が読み込み時に落とす）。実体は
   * `provider.loadMediaText(key)` が返す `data:image/...` の data URL で、
   * バイト列は登録時に一度だけ sidecar の image-proxy 経由で取得している。
   * 取得・保存できなかった場合は undefined のままで、描画側は favicon に落ちる
   * （リモート URL には**絶対に**フォールバックしない）。
   */
  previewImage?: string;
  /**
   * プレビュー画像の取得を最後に試みた時刻（ISO-8601）。
   * 成功・失敗どちらでも入れて、失敗したブックマークを毎回叩き直さないための間引きに使う。
   */
  previewImageAt?: string;
  /**
   * サイト自身が `<link rel="icon">` 等で宣言している favicon の絶対 URL。
   * favicon は第三者サービス（Google の favicon API 等）を一切経由せず、
   * ブックマーク先のサイトからのみ取得する。fetchUrlMetadata が登録時に拾う。
   * ページと別オリジンを指す宣言アイコンは保存しない（他所へのビーコンになるため）。
   * 未取得（旧データ・CORS 失敗・別オリジン）なら undefined で、
   * `https://<host>/favicon.ico` にフォールバックする。
   */
  faviconUrl?: string;
};

/**
 * team-shared storage への共有状態（Phase 2b-media）。
 * data-manifest type の SharedEntry にメディアバイト列が blob として置かれ、
 * その manifest メタデータの id / hash / sharedAt をここに保持する。
 *
 * 既存ユーザーとの後方互換のため optional。Phase 2b-1 と同じ pattern:
 * Settings の identity と email が一致する author 本人のみ更新・unshare 可。
 */
export type MediaSharedRef = {
  /** SharedEntry.id（uuidv7） */
  id: string;
  /**
   * Phase 2b-media:
   * - "data-manifest": バイト列を blob root に持つメディア（image / video / audio / pdf / file）
   * - "reference": URL ブックマーク（バイト不要、メタデータのみ）
   */
  type: "data-manifest" | "reference";
  /** ISO-8601 最終共有日時 */
  sharedAt: string;
  /** 共有時の SharedEntry.hash */
  hash: string;
  /** blob root に保存された実体の SHA-256（data-manifest のときのみ） */
  blobHash?: string;
};

/** リンクした素材の控え直す前の値（履歴 1 件分）。 */
export type MediaLinkSnapshot = { size: number; mtimeMs: number; recordedAt: string };

/**
 * リンクした素材（データの置き場のファイルを写さずに指す素材）の控え。
 * 置き場の id と、その中での相対パス（`/` 区切り・先頭に `/` なし）だけを持つ。
 * 絶対パスは持たない（置き場の場所は Rust 側が持つ）。
 */
export type MediaLink = {
  placeId: string;
  relPath: string;
  /** 控えた時点の大きさ（バイト） */
  size: number;
  /** 控えた時点の更新日時（エポックからのミリ秒） */
  mtimeMs: number;
  /** 控えた時刻（ISO） */
  recordedAt: string;
  /** 控え直す前の値。新しい順、最大 20 件 */
  history?: MediaLinkSnapshot[];
};

/** メディアインデックスのエントリ */
export type MediaIndexEntry = {
  /**
   * リンクした素材の控え。リンクした素材（type は "url"・url は graphium-place://）のときだけ持つ。
   * optional の追加なので索引の版は上げない。
   */
  link?: MediaLink;
  /** Google Drive ファイル ID（URL ブックマークの場合は生成 ID） */
  fileId: string;
  /** ファイル名（URL ブックマークの場合はタイトル） */
  name: string;
  /** メディアタイプ */
  type: MediaType;
  /** MIME タイプ */
  mimeType: string;
  /** CDN URL（表示用）/ URL ブックマークの場合は外部 URL */
  url: string;
  /** サムネイル URL */
  thumbnailUrl: string;
  /** アップロード日時 / URL 登録日時 */
  uploadedAt: string;
  /** 使用されているノート一覧 */
  usedIn: MediaUsage[];
  /**
   * 実体バイト列の SHA-256（`"sha256:<hex>"`、optional）。
   *
   * 同じファイルを二度素材にしないための一次キー。アップロード時に計算して持たせ、
   * 次のアップロードは index 内の突き合わせだけで既存素材を見つけられる（実体を
   * 読み直さない）。画像は `IMG_0001.jpg` のように「同名で別物」「別名で同一」が
   * 普通にあるので、名前ではなく中身で判定する。
   *
   * 持たない素材がある:
   *   - この仕組みより前にアップロードした既存素材（起動後の後追い付与で埋まる）
   *   - URL ブックマーク（実体が無い）
   *   - 実体が大きすぎてハッシュ計算を見送ったもの（`dedupe.ts` の上限参照）
   * いずれも「判定できない」であって「別物」ではないため、重複判定は
   * ハッシュを持つ素材どうしでしか行わない。
   */
  contentHash?: string;
  /** URL ブックマーク用メタデータ（type === "url" のとき） */
  urlMeta?: UrlMeta;
  /**
   * 画像から端末内 OCR で読み取ったテキスト（type === "image" のとき）。
   *
   * 素材そのものに紐づく写し。読み取りの出どころは 2 つあり、どちらもここに集まる:
   *   - 素材ギャラリーから直接読んだ結果（`persistOcrTextPatch`）
   *   - ノートに貼った画像を読んだ結果（`page.mediaOcr` のブロック単位注釈からの写し。
   *     OCR 実行時に `mirrorOcrToMediaIndex` が書き戻し、既存分は v5 の再構築で回収する）
   *
   * ブロック単位の正は `page.mediaOcr` のままで、こちらは素材横断で探すための索引。
   * これにより「どのノートにも貼られていない画像」も「ノートに貼った画像」も、
   * 素材ギャラリーと Cmd+K から同じように文字で引ける。
   * optional なので既存インデックスはそのまま読める。
   */
  ocrText?: string;
  /**
   * ocrText を AI が読んだときの、モデルの表示名（type === "image" のとき）。
   *
   * 素材の詳細の「AI で文字にする」を押したときだけ入る（写真は利用者が設定したモデルへ送られる）。
   * 無ければ ocrText は端末内 OCR の読み。AI の読みは ocrText に入るので、探す・AI への本文・
   * 書き出しのどれにも端末の読みの代わりに使われる。それまでの端末の読みは ocrAltText に移して
   * 探すときに使い続ける。あとから来る端末の読み（ノートに貼った画像の自動の読み取りなど）は
   * AI の読みを上書きしない。端末の読みに戻すのは、素材の詳細で読み直したときだけ。
   * optional なので既存インデックスはそのまま読める。
   */
  ocrTextBy?: string;
  /**
   * 検索用の「別の読み」（macOS の Vision。ocrText と同じ画像の別エンジンの読み）。
   * 素材ギャラリー・Cmd+K・全文の索引で探すときだけ使い、表示・AI への本文・書き出しには
   * 出さない（表示する文字は ocrText だけ）。optional なので既存インデックスはそのまま読める。
   */
  ocrAltText?: string;
  /**
   * メモピーク用の本文（type === "memo" のとき）。
   * buildMemoPeekEntry が組む transient エントリ専用で、media-index には保存されない。
   */
  memoText?: string;
  /** team-shared storage への共有状態（Phase 2b-media、optional） */
  sharedRef?: MediaSharedRef;
  /**
   * このメディアが派生してきた元アセットの fileId 配列（optional）。
   * 例: PDF から抽出した画像は元 PDF の fileId を保持する。
   * MaterialSidePeek の asset graph で「素材同士の派生」を辿るために使う。
   * 既存ユーザー互換のため optional。
   */
  derivedFromAssets?: string[];
  /**
   * Web クリップ（ブラウザ拡張機能）で拾った URL 素材の情報（type === "url" のとき）。
   * - noteId: 以前の版が作っていた、URL ごとのまとめノート。いまのクリップはノートを作らず、
   *   この欄も書かない（前の版の素材に残っているだけ。ホームの出どころの判定が読む）
   * - doi: ページのメタ情報から読んだ DOI。同じ論文の別 URL を同じ素材にまとめるのに使う
   * optional なので既存インデックスはそのまま読める（版は上げない）。features/web-clip 参照
   */
  webClip?: { noteId?: string; doi?: string };
  /**
   * この素材が「どの素材の新しい版か」（前の版の fileId、optional）。
   *
   * デスクトップ版の「アプリで開く」で外のアプリ（Word など）が編集したコピーを、
   * 前の版がノート・知識・過去の版・共有のどこかから引用されていたために上書きせず、
   * 新しい素材として取り込んだときに付く（PROV の wasRevisionOf）。改訂も派生の
   * 一種なので、同じ id を derivedFromAssets にも入れ、asset graph で辿れるようにする。
   * 既存の素材は持たない（optional・後方互換。スキーマ版は上げない）。
   */
  revisionOf?: string;
  /**
   * Graphium が写真を綴じて作った PDF（features/booklet）。続きのページを後ろに足せる。
   * 中身の形が分かっているのは自分で作った PDF だけなので、ほかの PDF には付けない。
   * 外のアプリで直した版にも引き継がない。optional・後方互換（スキーマ版は上げない）。
   */
  booklet?: {
    pages: number;
    /**
     * ページごとの文字（booklet/page-text-store の別ファイル）を最後に書いた時刻。
     * 上限を超えたあとは ocrText の写しが変わらないので、検索の作り直しはこれで気づく
     */
    textAt?: string;
  };
  /**
   * アーカイブ日時（ISO 8601、optional）。設定されている素材はギャラリー・
   * ピッカー・タイプ別件数から隠れるが、バイナリと URL 解決はそのまま残り、
   * 既存ノート・版スナップショットの中では表示され続ける（ノートのアーカイブと
   * 同じ soft-delete 思想）。ensureMediaIndex の再構築は既存 entry を spread で
   * 温存するため、note-index のような明示的な引き継ぎ処理は不要。
   */
  archivedAt?: string;
  /**
   * ゴミ箱に入れた日時（ISO 8601、optional）。ゴミ箱の素材は **archivedAt も必ず持つ**
   * （一覧・ピッカー・検索・MCP は archivedAt を見て隠すので、それらに手を入れずに隠れる。
   * この欄を知らない版のアプリでは「アーカイブ」に見える）。実体・本文テキスト・下見・名前は
   * 残したままで、消すのはゴミ箱の「完全に削除」だけ。
   * ゴミ箱に入れたときに archivedAt を足した場合は deletedAt と同じ値になる。違う値なら
   * 元からアーカイブ済みだったので、復元するとアーカイブに戻る。
   */
  deletedAt?: string;
  /**
   * モバイル受信箱（同期フォルダ <root>/Inbox/）から取り込んだときの来歴メタ(optional)。
   * 取り込み済み素材は「もはやモバイルのものではない」= 一覧上は普通の素材として扱うが、
   * どこから来たかという来歴は残す（PROV 思想）。既存素材は持たない（後方互換）。
   * 設計: docs/internal/mobile-capture-transport-design-2026-07.md §7
   */
  capture?: import("../mobile-capture/inbox/types").CaptureMeta;
  /**
   * 素材が入っているフォルダ。ノートと同じ noteContexts の体系を共有する
   * （「材料X」フォルダにノートも画像も入る）。
   *
   * 人が付ける情報で、ノートからは導けない。ensureMediaIndex の再構築は既存エントリを
   * 土台に usedIn などを埋め直すだけなので、ここは温存される（#699 の「再構築は自分が
   * 知らない情報を上書きしない」性質）。
   *
   * 再構築で回収できる類の情報ではないため、スキーマ版は上げない — 上げても得るものが
   * 無く、全ユーザーに無駄な全走査を強いるだけになる。古いインデックスはこの欄を
   * 持たないだけで、そのまま読める（optional・後方互換）。
   */
  noteContexts?: string[];
  /**
   * ドキュメントのページ数（PDF / Word .docx / PowerPoint .pptx のみ。PowerPoint は枚数）。
   * 巨大な資料をナレッジ化に回す前に気づけるよう、一覧に出して並び替えに使う。
   *
   * アップロード時に数えて付け、既存素材は起動後の後追い付与（`backfillPageCounts`）で埋まる。
   * 後から埋められる類の情報なので、スキーマ版は上げない（上げても全ユーザーに
   * 無駄な全走査を強いるだけ）。数えられない種類（Excel・旧形式など）は持たない。
   * optional なので既存インデックスはそのまま読める。
   */
  pageCount?: number;
  /**
   * 素材の出どころ情報（著者・年・発行元・DOI）。学術論文に限らず、記事・資料の
   * 書誌的な手がかりとして一般化した 4 項目。検索（ギャラリー・Cmd+K・MCP の search_media）で引ける。
   *
   * アップロード時にファイル内のメタデータから読めた分を付け、後は人が編集するか
   * 「DOI から補完」で埋める。後から埋められる類の情報なので、スキーマ版は上げない
   * （ensureMediaIndex の再構築は既存エントリを spread で温存するため落ちない）。
   * optional なので既存インデックスはそのまま読める。
   */
  sourceInfo?: SourceInfo;
  /**
   * PDF の中（メタデータと 1 ページ目）から出どころを読み終えたか。
   * 読んでも何も無かった PDF を、起動のたびに読み直さないための印。
   * 出どころの欄が入る前に登録した PDF は持たず、起動後の後追い付与
   * （`backfillDocumentInfo`）が読んだうえで付ける。optional なので既存インデックスはそのまま読める。
   */
  sourceInfoScanned?: boolean;
  /**
   * 資料の日付（その資料がいつのものか）。保存形は "YYYY" / "YYYY-MM" / "YYYY-MM-DD"（lib/source-date.ts）。
   * ノートの資料の日付（GraphiumDocument.sourceDate）と同じ意味・同じ形。uploadedAt（取り込んだ日時）とは別に持つ。
   *
   * Word・PowerPoint・Excel・PDF は、文書の中に記録された作成日を取り込み時に自動で入れる
   * （lib/embedded-created-date.ts）。最終保存日とファイルの更新日は、開いて保存し直すだけで
   * 新しくなるので使わない。既存素材は起動後の後追い付与（`backfillDocumentInfo`）が読んで付ける。
   * 人が直せる（素材の詳細）。後から埋められる類の情報なので、スキーマ版は上げない。
   */
  sourceDate?: string;
  /**
   * 資料の日付を文書の中の作成日から自動で入れたときだけ "embedded"。人が直す・付ける・外すと消える。
   * 詳細に「ファイルの中の作成日から」と添えて、確かめていない日付だと分かるようにする
   */
  sourceDateFrom?: "embedded";
  /**
   * 文書の中の作成日を読み終えたか（読んで何も無かったもの・人が外したものも含む）。
   * 起動のたびに読み直さない・人が外した日付を後追いで戻さないための印
   */
  sourceDateScanned?: boolean;
  /**
   * AI との会話の来歴（type === "conversation" のとき）。
   *
   * 本文（本人の発言の原文と AI の返答の抜粋）は `saveMediaText(fileId)` に置き、ここには
   * 一覧と絞り込みに使う数字だけを持つ。fileId は provider と sessionId から決まるので、
   * 同じ会話を取り込み直してもエントリは増えず、本文とこの欄が差し替わる。
   * optional なので既存インデックスはそのまま読める（版は上げない）。
   */
  conversation?: ConversationMeta;
};

/** AI との会話の来歴（MediaIndexEntry.conversation） */
export type ConversationMeta = {
  provider: ConversationProvider;
  /** 会話の id（provider と組で一意） */
  sessionId: string;
  /** 会話を始めた作業フォルダ */
  workdir: string;
  /** 会話の期間（ISO 8601。記録に時刻が無ければ ""） */
  startedAt: string;
  endedAt: string;
  /** 本人の発言の数と字数の合計（会話の始まりの依頼文は数えない） */
  ownTurns: number;
  ownChars: number;
  /** 会話の始まりに、書き手の分からない依頼文があるか */
  hasBrief?: boolean;
  /** 保存した本文の字数 */
  bodyChars: number;
  /** 最後に取り込んだ（差し替えた）時刻（ISO 8601） */
  importedAt: string;
  /**
   * 取り込みが付けた題。素材の名前がこれと同じあいだは、取り込み直しで新しい題に差し替える。
   * 違っていれば利用者が付け直した名前なので触らない（v0.147 までの素材には無い）
   */
  autoName?: string;
  /**
   * この会話の中で create_note が作ったノートの id（出てきた順・重複なし）。
   * 会話の画面に一覧を出し、ナレッジ化の候補から外すのに使う。無い会話は省く（版は上げない）
   */
  createdNoteIds?: string[];
};

/** 一覧に出す日付。AI との会話は取り込んだ日時でなく、会話をした日時 */
export function materialListDate(entry: Pick<MediaIndexEntry, "uploadedAt" | "conversation">): string {
  return entry.conversation?.endedAt || entry.conversation?.startedAt || entry.uploadedAt;
}

/** 素材の出どころ情報（MediaIndexEntry.sourceInfo） */
export type SourceInfo = {
  authors?: string[];
  year?: number;
  /** 発行元（ジャーナル名・サイト名・出版社など） */
  venue?: string;
  /** 正規化済み DOI（"10.xxxx/..."、小文字化はしない） */
  doi?: string;
  /** 最後に誰が埋めたか（来歴）: ファイル内のメタデータ / Crossref / 手入力 */
  origin?: "file" | "crossref" | "manual";
};

/**
 * この素材が受信箱経由で取り込まれたものか（capture 来歴メタを持つか）。
 * 一覧の絞り込みには使わない（振り分け後は普通の素材）。詳細表示など
 * 「出自を知りたい」場面のための単一述語。
 */
export function isMobileCapture(entry: MediaIndexEntry): boolean {
  return entry.capture != null;
}

/** メディアインデックスのスキーマバージョン。
 *  - 1: 初期版（block 由来の usedIn のみ集計）
 *  - 2: document-level の PDF 参照（wikiMeta.derivedFromNotes / sourcePdfFileId）も usedIn に含める
 *  - 3: URL 素材の利用も usedIn に含める（本文中のインラインリンク + document-level の
 *       URL 出典 sourceUrl / derivedFromNotes の "url:"）。これにより URL も画像・PDF と
 *       同じくアセットグラフに出るようになり、素材タイプ間で UI が一貫する
 *  - 4: 再構築時に URL ブックマークの usedIn もリセットして再集計する（v3 までは既存の
 *       usedIn を温存したまま全ノート走査で再 push していたため、再構築のたびに同一
 *       noteId+blockId の usage が積み上がっていた）。bump により壊れた既存インデックスを
 *       強制再構築して重複を解消する
 *  - 5: ノートに貼った画像の OCR テキスト（`page.mediaOcr`）を素材側の `ocrText` にも
 *       集約する。v4 までは素材ギャラリーから読んだ分しか素材に紐づかず、ノートで
 *       読んだ画像は素材横断の検索から漏れていた。bump により既存ユーザーの
 *       読み取り済みテキストを一度の再構築で回収する
 *  - 6: チャートが直接描いているデータ素材（chart ブロックの config.assetSources）と、
 *       取り込んだ表の元ファイル（tableMeta.source.fileId）を usedIn に含める。
 *       どちらも表のセルやブロックの url に痕跡が残らない参照なので、ブロック走査では
 *       拾えない。bump により既存ノートの参照を一度の再構築で回収する
 *  - 7: インライン画像（inlineImage — セルや本文の行内に埋めた画像素材）の fileId を
 *       usedIn に含める。ブロックの url ではなく inline props の参照なので、これを
 *       入れないと「セルにだけ貼った画像」が未使用扱いになり、削除前の参照チェックを
 *       すり抜ける。bump により既存ノートの参照を一度の再構築で回収する
 *  - 8: データ表ブロック（dataTable — 素材を本文に展開せず参照して見せる表）の
 *       props.source.fileId を usedIn に含める。表のセルも url も持たない参照なので、
 *       これを入れないと素材が未使用扱いになり、削除前の参照チェックをすり抜けて
 *       表が参照切れになる。bump により既存ノートの参照を一度の再構築で回収する
 *  - 9: 素材の url/thumbnailUrl を、いまのプロバイダが解決できる形式に揃える。
 *       v0.4 で撤去した Google Drive 時代の `https://lh3.googleusercontent.com/d/{fileId}`
 *       形式が索引に残っていると、デスクトップ・セルフホストでは extractFileId が
 *       効かず、一覧がその URL をそのまま <img src> に流して壊れた画像で埋まる。
 *       ブロック走査の usedIn も URL 一致で引くため、ノート側の `file-media://` と
 *       噛み合わず未使用扱いになっていた。bump により既存索引を一度で直す
 *  - 10: 文字起こしブロック（meetingTranscript）の fileId を usedIn に含める。
 *       ブロックは録音素材を props.fileId で参照するだけで url も本文も持たないので、
 *       これを入れないと録音が未使用扱いになり、削除前の参照チェックをすり抜けて
 *       ブロックが参照切れになる。bump により既存ノートの参照を一度の再構築で回収する
 *  - 11: 絞り込んだ表（source.derivation）の元の素材（derivation.fromFileId）を usedIn に含める。
 *       表が読むのは写しなので、source.fileId だけでは元の素材が未使用扱いになり、削除前の
 *       参照チェックをすり抜けて来歴（と条件つきの開き直し）が切れる。bump により既存ノートの
 *       参照を一度の再構築で回収する
 *  - 12: 検索用の別の読み（macOS の Vision。`ocrAltText`）を素材側にも集約する。
 *       ノートの `page.mediaOcr[*].altText` を再構築で素材へ写す。bump により
 *       フィールド追加の慣例どおり既存索引を一度の再構築で揃える
 *  - 13: URL 素材への document-level 参照（"url:<生URL>"）を、素材の url でも照合する
 *       （登録済み URL 素材の fileId は `url_<epoch>_<rand>` で、fileId の一致では拾えなかった）。
 *       derivedFromNotes の "document:<fileId>" も usedIn に含める。どちらも抜けていたため、
 *       URL や Word などから作ったナレッジがアセットグラフに出ず、削除前の参照チェックもすり抜けていた。
 *       bump により既存の参照を一度の再構築で回収する
 *  - 14: MCP Apps のパネルのブロック（mcpApp）の静止画（props.snapshotFileId）を usedIn に含める。
 *       ブロックは素材を id で参照するだけで url も本文も持たないので、これを入れないと
 *       静止画が未使用扱いになり、削除前の参照チェックをすり抜けて静止画が消える。
 *       bump により既存ノートの参照を一度の再構築で回収する
 *  - 15: 紙の写真・録音から入れた記録（編集履歴 documentProvenance.revisions[].summary の
 *       paperInputs / voiceInputs の sourceFileId）が指す素材と、表のセルの中のリンク
 *       （tableContent の rows → cells → link）を usedIn に含める。写真は本文に貼らず素材にだけ
 *       置くので、これを入れないと使っている写真・録音が未使用扱いになる。URL 素材も、表の
 *       セルにだけ貼ったリンクが使用先に出なかった。bump により既存ノートの参照を一度の再構築で回収する
 *  - 16: mcpApp ブロックの自作 HTML（props.htmlFileId）を usedIn に含める。静止画と同じく
 *       ブロックは素材を id で参照するだけなので、これを入れないと HTML が未使用扱いになり、
 *       削除前の参照チェックをすり抜けて消える。bump により既存ノートの参照を一度の再構築で回収する
 *    バージョンが古い既存インデックスは ensureMediaIndex で強制再構築する
 */
/** ocrTextBy（AI のモデルの表示名）の最大文字数 */
const MAX_OCR_BY_CHARS = 200;

export const CURRENT_MEDIA_INDEX_VERSION = 16 as const;

/** メディアインデックス全体 */
export type MediaIndex = {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16;
  updatedAt: string;
  media: MediaIndexEntry[];
};

// ── MIME → MediaType 変換 ──

/**
 * MIME（と分かればファイル名）から素材の種類を決める。
 *
 * 装置が吐く .dat / .txt は MIME が text/plain や空、application/octet-stream と
 * まちまちで、MIME だけでは "other" に落ちて素材一覧から消える。名前が分かる場合は
 * 拡張子で "data" に振り分ける。読む物（PDF / Word）とは用途が違い、表にして
 * 使うものなので、素材一覧でも別の棚に置く。
 */
export function mimeToMediaType(mimeType: string, fileName?: string): MediaType {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType === "application/pdf") return "pdf";
  if (fileName && isDelimitedDataFile(fileName)) return "data";
  if (isDocumentMime(mimeType)) return "document";
  return "other";
}

// ── Drive API ──

// ストレージプロバイダー経由の認証付き fetch
function authedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  return getActiveProvider().authedFetch(url, options);
}

// Graphium フォルダ ID を取得
let cachedFolderId: string | null = null;
async function getFolderId(): Promise<string> {
  if (cachedFolderId) return cachedFolderId;
  const query = `name='Graphium' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedFolderId = data.files[0].id;
    return cachedFolderId!;
  }
  throw new Error("Graphium フォルダが見つかりません");
}

// インデックスファイル ID のキャッシュ
let cachedIndexFileId: string | null = null;

/**
 * アプリが知っている最新のインデックス。
 *
 * インデックスの更新はどこも「今の index を読む → 書き換える → 保存する」の形で、
 * 保存はほぼ全ての呼び出し元で fire-and-forget（await しない）。そのため保存が
 * 飛んでいる最中にディスクを読むと、**書いたばかりの内容を知らない土台**の上で
 * 次の更新が組み立てられ、上書きで消える。ノート保存を契機に走る
 * `ensureMediaIndex` が、アップロード直後のエントリを落としていたのがこれ。
 *
 * `saveMediaIndex` が保存を投げる前に同期的にここへ控え、読み手はまずこれを見る。
 * 別ウィンドウなどディスク側が先に進んでいる場合もあるので、`readMediaIndex` は
 * `updatedAt` で新しい方を選ぶ。
 */
let latestIndex: MediaIndex | null = null;

/**
 * 保存中のものも含めた「アプリが知っている最新のインデックス」を同期的に返す。
 * ディスク読み込みを挟まずに土台を取り直したい場面（`ensureMediaIndex` の
 * 走査後など）で使う。まだ一度も読み書きしていなければ null。
 */
export function getLatestMediaIndex(): MediaIndex | null {
  return latestIndex;
}

/** モジュールキャッシュをクリア（サインアウト時に呼ぶ） */
export function clearMediaIndexCache(): void {
  cachedFolderId = null;
  cachedIndexFileId = null;
  latestIndex = null;
  writeBlocked = false;
  // まとめ書きの状態も初期化する（その後に来た end は深さ 0 で何もしない）
  resetBatchState();
}

async function findIndexFileId(): Promise<string | null> {
  if (cachedIndexFileId) return cachedIndexFileId;
  const folderId = await getFolderId();
  const query = `name='${INDEX_FILE_NAME}' and '${folderId}' in parents and trashed=false`;
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`
  );
  const data = await res.json();
  if (data.files?.[0]?.id) {
    cachedIndexFileId = data.files[0].id;
    return cachedIndexFileId;
  }
  return null;
}

/**
 * ディスク上のインデックスをそのまま読む（`latestIndex` を見ない）。
 *
 * 読んだ内容は normalizeMediaIndex に通す。旧バージョンは第三者 favicon サービスの
 * URL（クエリにホスト名を載せる形）を thumbnailUrl / urlMeta.faviconUrl として
 * **永続化していた**ので、コードを直すだけでは既存の素材を表示するたびにそこへ
 * ホスト名が送られ続ける。ディスクの中身がプロセスに入る経路はここだけなので、
 * 読み込み側の正規化もここ 1 箇所でよい。
 */
async function readStoredMediaIndex(requireRows = false, strict = false): Promise<MediaIndex | null> {
  const provider = getActiveProvider();
  let raw: unknown;
  if (strict && provider.readAppDataStrict) {
    raw = await provider.readAppDataStrict("media-index");
  } else if (provider.readAppData) {
    raw = await provider.readAppData("media-index");
  } else {
    const fileId = await findIndexFileId();
    if (!fileId) return null;
    const res = await authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
    raw = await res.json();
  }
  // 合流の土台にする読み込みでは、行の並びが無い形を「読めない」と扱う（空の索引を土台にしない）
  if (requireRows && !Array.isArray((raw as { media?: unknown } | null)?.media)) return null;
  const data = repairMediaIndex(raw);
  if (!data) return null;
  const index = normalizeMediaIndex(data);
  rememberDiskRows(index);
  return index;
}

// 読めなかった索引を、空の索引に足したもので上書きしないための止め
let writeBlocked = false;

/** 素材の索引を書いてよいか（読めるまで止める・読めたら再開する） */
export function setMediaIndexWriteBlocked(blocked: boolean): void {
  writeBlocked = blocked;
}

/** 起動時に読み直す間隔（ミリ秒） */
const STARTUP_READ_RETRY_MS = [300, 1000, 2000];

/**
 * 起動時の読み込み。「無い」は index が null、「あるはずだが読めない」は unreadable が true
 *（ノート索引の readIndexFileOrUnreadable と同じ扱い。壊れた中身は作り直させる）
 */
export async function readMediaIndexOrUnreadable(
  retryMs: readonly number[] = STARTUP_READ_RETRY_MS,
): Promise<{ index: MediaIndex | null; unreadable: boolean }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const index = await readStoredMediaIndex(false, true);
      latestIndex ??= index;
      return { index, unreadable: false };
    } catch (err) {
      const wait = retryMs[attempt];
      if (wait === undefined) {
        if (err instanceof SyntaxError) return { index: null, unreadable: false };
        console.warn("素材の索引を読めません:", err);
        return { index: null, unreadable: true };
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/**
 * メディアインデックスを読み込み。
 *
 * ディスクと `latestIndex`（保存中のものを含む最新）を突き合わせ、新しい方を返す。
 * ディスクだけを見ると、保存が飛んでいる最中の更新をなかったことにしてしまう。
 * `updatedAt` は全ての更新ヘルパが付け直す ISO-8601 なので、文字列比較で足りる。
 *
 * どちらを返す場合も中身は正規化済み: ディスク由来は readStoredMediaIndex が、
 * `latestIndex` は saveMediaIndex が控える前に normalizeMediaIndex を通している。
 * キャッシュを返す枝だけ素通しになると、旧データを読んだ直後の保存以降ずっと
 * 第三者 favicon URL が消費者へ渡り続けることになるため。
 */
export async function readMediaIndex(): Promise<MediaIndex | null> {
  // まとめ書き中は、メモリ上の最新を正とする。1 件ごとにファイルを読み直して
  // JSON.parse すると、件数に比例して 1 件ごとが遅くなる（全体は件数の 2 乗）
  if (batchDepth > 0 && latestIndex) return latestIndex;
  const stored = await readStoredMediaIndex();
  if (latestIndex && (!stored || stored.updatedAt <= latestIndex.updatedAt)) {
    return latestIndex;
  }
  latestIndex = stored;
  return stored;
}

/**
 * メディアインデックスを保存（新規作成 or 上書き）。
 *
 * 保存するのは normalizeMediaIndex を通した版。`latestIndex` に控えるのも同じ値なので、
 * readMediaIndex がディスクを飛ばしてキャッシュを返す枝でも第三者 favicon URL や
 * 非ローカルの previewImage は消費者に渡らない。書き換えるところが無ければ
 * normalizeMediaIndex は引数のオブジェクトをそのまま返す（同一性は保たれる）。
 */
/**
 * 書き込みの直列化。保存はほぼ全ての呼び出し元で fire-and-forget なので、
 * 「素材を登録した保存（A）」と「その素材にフォルダを付けた保存（B）」が同時に
 * 飛ぶことがある。別々の要求として投げると到着順は保証されず、A が B の後に
 * 着くとフォルダ無しの版で上書きされる（取り込み直後の素材のフォルダが消える
 * 事故として実機で観測）。ここで前の書き込みを待ってから次を投げ、しかも
 * 投げる時点の最新（latestIndex）を書くことで、後勝ちの内容が必ず残るようにする。
 */
let writeChain: Promise<void> = Promise.resolve();

export type SaveMediaIndexOptions = {
  /**
   * まとめ書き中に、ディスクへの書き込みを遅らせてよい保存か。取り込みの実行が自分で
   * 付ける（実体のファイルを持つ素材の登録・フォルダ付け・Office の展開だけ）。
   * 付けない保存（URL・会話・録音・貼り付けなど、取り込み以外から来たもの）は、
   * まとめ書き中でも返る時点でディスクに書かれている（未保存分もまとめて）
   */
  deferrable?: boolean;
};

export async function saveMediaIndex(index: MediaIndex, options?: SaveMediaIndexOptions): Promise<void> {
  // まとめ書き中は、正規化済みの行を覚えておき、新しい行だけ正規化する（結果は同じ）
  const normalized = batchDepth > 0 ? normalizeMediaIndexIncremental(index) : normalizeMediaIndex(index);
  // 書き込みを投げる前に同期的に控える。ここを await の後ろに置くと、
  // 保存を待っている間に読んだ相手が古い土台の上で更新を組み立ててしまう。
  if (batchDepth > 0) {
    trackOwnChanges(latestIndex, normalized);
    latestIndex = normalized;
    batchPending += 1;
    // 遅らせてよい保存は、間隔か件数がたまるまでメモリに控えるだけ。それ以外はすぐ書く
    if (options?.deferrable) {
      if (batchPending < BATCH_FLUSH_MAX_PENDING && Date.now() - batchLastFlushAt < BATCH_FLUSH_INTERVAL_MS) {
        armBatchTimer();
        return;
      }
    }
    return flushBatch();
  }
  const prev = latestIndex;
  latestIndex = normalized;
  const run = enqueueWrite(normalized);
  const seqAtSave = changeSeq;
  // まとめ書きを抜けたあとの最初の保存で全体が書かれる。書き残しの印は成功してから消す。
  // 失敗した分は自分の変更として控え、次のまとめ書きの合流でディスクの古い内容に戻さない
  run.then(
    () => {
      if (batchDepth > 0) return;
      batchPending = 0;
      settleOwnChanges(seqAtSave);
    },
    () => trackOwnChanges(prev, normalized),
  );
  return run;
}

/** snapshot を渡すと、その内容をそのまま書く（合流した結果を、あとから来た保存で差し替えない） */
function enqueueWrite(normalized: MediaIndex, snapshot = false): Promise<void> {
  const run = writeChain.then(async () => {
    const target = snapshot ? normalized : (latestIndex ?? normalized);
    await writeMediaIndexNow(target);
    rememberDiskRows(target);
  });
  // 失敗しても鎖は切らない（次の保存が永久に待たされないように）
  writeChain = run.catch(() => {});
  return run;
}

// ── まとめ書き（取り込みの実行中だけ） ──
//
// 何万件もの取り込みで 1 件ごとに索引の全体を書き直すと、件数の 2 乗で遅くなる。
// 取り込みの実行が beginMediaIndexBatch〜endMediaIndexBatch で挟んでいる間だけ、
// 遅らせてよい保存（deferrable）は、索引をメモリ上の最新（latestIndex）に控えるだけにし、
// ディスクへは次のどれかで書く。取り込みの外の保存は従来どおり毎回書く。
//   - 最後の書き込みの終わりから 2 秒たった（保存の呼び出し時、または未保存があるときのタイマー）
//   - 50 件たまった
//   - 遅らせない保存が来た・取り込みが終わった・アプリを閉じる／隠れるとき

/** 最後の書き込みの終わりからこの時間がたったら書く。落ちたときに失うのは直近この間の索引の行まで（実体のファイルは残る） */
export const BATCH_FLUSH_INTERVAL_MS = 2000;
/** この件数の保存要求がたまったら書く。速い小ファイルの連続でも、失う行数を抑える */
export const BATCH_FLUSH_MAX_PENDING = 50;

let batchDepth = 0;
/** 書き込みに成功していない保存の数。0 より大きい間は「書き残しあり」（失敗しても残る） */
let batchPending = 0;
/** 最後の書き込みが終わった時刻（2 秒の起点） */
let batchLastFlushAt = 0;
let batchTimer: ReturnType<typeof setTimeout> | null = null;
/** 走っているフラッシュ（読み→合流→書き）。重ねない */
let batchFlushing: Promise<void> | null = null;
/** フラッシュが走っている間に要求が来た。終わったあとに 1 回だけやり直す */
let batchFlushAgain = false;
/**
 * まだディスクへ書けていない自分の変更（素材の id → 変えた順番）。合流はディスクの今の内容を土台にして、
 * ここにある id の分だけを重ねる。書き込みに成功した分は消す
 */
const ownChangedIds = new Map<string, number>();
/** 同じく、自分が消した素材の id。合流でディスクから復活させない */
const ownRemovedIds = new Map<string, number>();
let changeSeq = 0;
/**
 * このまとめ書きで自分が新しく足した素材の id。書けたあとに、ほかの書き手が古い全体を書き戻すと
 * 行が消えるので、まとめ書きが終わるまでは、ディスクに無ければ足し直す
 * （そのため、ほかの書き手がこの間に消した行も、終わりの書き込みで戻る）
 */
const batchAddedIds = new Set<string>();
/** ディスクから読んだ・ディスクへ書いた行。古い土台がそのまま持ち込んでも、自分の変更とは数えない */
let diskRows = new WeakSet<MediaIndexEntry>();
/** 合流でディスクから足した行の id */
const batchMergedIds = new Set<string>();
/** 正規化済みの行（同一オブジェクトなら再度の正規化は不要。行は不変として扱われる） */
let normalizedEntries = new WeakSet<MediaIndexEntry>();

function resetBatchState(): void {
  batchDepth = 0;
  batchPending = 0;
  batchFlushAgain = false;
  clearBatchTimer();
  ownChangedIds.clear();
  ownRemovedIds.clear();
  batchAddedIds.clear();
  batchMergedIds.clear();
  normalizedEntries = new WeakSet();
  diskRows = new WeakSet();
}

function rememberDiskRows(index: MediaIndex): void {
  if (!Array.isArray(index?.media)) return;
  for (const m of index.media) diskRows.add(m);
}

/**
 * 保存の前後を比べて、自分が足した・書き換えた・消した id を控える。
 * 前提: 呼び手は行を書き換えず作り直して渡す。足し直す・元に戻すときも、読んだ・書いた行オブジェクトを
 * そのまま渡すと自分の変更に数えない
 */
function trackOwnChanges(prev: MediaIndex | null, next: MediaIndex): void {
  if (!Array.isArray(next?.media)) return;
  const prevRows = prev?.media ?? [];
  let byId: Map<string, MediaIndexEntry> | null = null;
  next.media.forEach((m, i) => {
    if (m === prevRows[i] || diskRows.has(m)) return;
    byId ??= new Map(prevRows.map((p) => [p.fileId, p]));
    const before = byId.get(m.fileId);
    if (before && (before === m || JSON.stringify(before) === JSON.stringify(m))) return;
    if (!before && prev && batchDepth > 0) batchAddedIds.add(m.fileId);
    ownChangedIds.set(m.fileId, ++changeSeq);
    ownRemovedIds.delete(m.fileId);
  });
  // 削除は removeMediaEntry が明示的に伝えるのが本筋。それを通らない削除の保険として、件数が減ったときだけ比べる
  if (next.media.length >= prevRows.length) return;
  const now = new Set(next.media.map((m) => m.fileId));
  for (const m of prevRows) {
    // 合流で足した他人の行は、描画側の古い土台（mediaIndexRef）に無いだけで落ちることがある。
    // それは「自分が消した」ではないので数えない（次の書き込みでまたディスクから足される）
    if (now.has(m.fileId) || batchMergedIds.has(m.fileId)) continue;
    ownRemovedIds.set(m.fileId, ++changeSeq);
    ownChangedIds.delete(m.fileId);
    batchAddedIds.delete(m.fileId);
  }
}

/** 書けたところまでの控えを消す */
function settleOwnChanges(upToSeq: number): void {
  for (const ids of [ownChangedIds, ownRemovedIds]) {
    for (const [id, seq] of ids) if (seq <= upToSeq) ids.delete(id);
  }
}

/** ディスクの内容を土台に、自分が変えた id の分だけを重ねる。並びはディスクのまま、自分が足した行は後ろ */
function overlayOwnChanges(stored: MediaIndex, mem: MediaIndex): MediaIndex {
  const own = new Map<string, MediaIndexEntry>();
  const onDisk = new Set(stored.media.map((m) => m.fileId));
  for (const m of mem.media) {
    if (ownChangedIds.has(m.fileId) || (batchAddedIds.has(m.fileId) && !onDisk.has(m.fileId))) own.set(m.fileId, m);
  }
  const have = new Set(mem.media.map((m) => m.fileId));
  const media: MediaIndexEntry[] = [];
  const placed = new Set<string>();
  for (const row of stored.media) {
    if (!have.has(row.fileId)) {
      if (ownRemovedIds.has(row.fileId)) continue;
      batchMergedIds.add(row.fileId);
    }
    const mine = own.get(row.fileId);
    if (!mine) {
      media.push(row);
    } else if (!placed.has(row.fileId)) {
      media.push(mine);
      placed.add(row.fileId);
    }
  }
  for (const [id, m] of own) if (!placed.has(id)) media.push(m);
  return {
    ...stored,
    updatedAt: stored.updatedAt > mem.updatedAt ? stored.updatedAt : mem.updatedAt,
    media,
  };
}

/** テスト用: まとめ書きの深さ（漏れの検査に使う） */
export function getMediaIndexBatchDepth(): number {
  return batchDepth;
}

/**
 * 素材を削除したことをまとめ書きに伝える（removeMediaEntry が呼ぶ）。
 * 合流でディスクから足し直さない。合流で足した行を消した場合も同じ
 */
function noteBatchRemoval(fileId: string): void {
  if (batchDepth === 0) return;
  ownRemovedIds.set(fileId, ++changeSeq);
  ownChangedIds.delete(fileId);
  batchAddedIds.delete(fileId);
  batchMergedIds.delete(fileId);
}

function normalizeMediaIndexIncremental(index: MediaIndex): MediaIndex {
  if (!Array.isArray(index?.media)) return index;
  let changed = false;
  const media = index.media.map((m) => {
    if (normalizedEntries.has(m)) return m;
    const n = normalizeMediaIndexEntry(m);
    // 正規化の結果だけを覚える（変わった元の行は覚えない。次も正規化が要る）
    normalizedEntries.add(n);
    if (n !== m) changed = true;
    return n;
  });
  return changed ? { ...index, media } : index;
}

function clearBatchTimer(): void {
  if (batchTimer) {
    clearTimeout(batchTimer);
    batchTimer = null;
  }
}

/** 書き残しがあるとき、最後の書き込みの終わりから一定時間後に 1 回きりのタイマーを張る（多重に張らない） */
function armBatchTimer(): void {
  if (batchTimer || batchFlushing || batchPending === 0) return;
  batchTimer = setTimeout(() => {
    batchTimer = null;
    if (batchPending > 0) {
      flushBatch().catch((err) => console.warn("メディアインデックス保存失敗:", err));
    }
  }, Math.max(0, BATCH_FLUSH_INTERVAL_MS - (Date.now() - batchLastFlushAt)));
}

/**
 * まとめ書きの書き込み。前のフラッシュが走っている間は重ねず、終わったあとに 1 回だけやり直す
 * （書き込みの遅い保存先で積み上がらないため）。返る Promise は、呼び出し時点までの内容が
 * 書かれたあとに解ける。失敗したら書き残しの印は消さず、次のタイマー・保存・終了時にもう一度書く
 */
function flushBatch(): Promise<void> {
  if (batchFlushing) {
    batchFlushAgain = true;
    return batchFlushing;
  }
  clearBatchTimer();
  const run = (async () => {
    try {
      do {
        batchFlushAgain = false;
        await flushOnce();
      } while (batchFlushAgain);
    } finally {
      batchLastFlushAt = Date.now();
      batchFlushing = null;
      armBatchTimer();
    }
  })();
  batchFlushing = run;
  return run;
}

/**
 * 1 回分: 前の書き込みの終わりを待ってからディスクを読み、その内容を土台に、自分が足した・
 * 書き換えた・消した id の分だけを重ねて書く。自分が触っていない行は、他の書き手（別ウィンドウ・
 * 別の端末）が足した・変えた・消したとおりのままにする
 */
async function flushOnce(): Promise<void> {
  const pendingAtStart = batchPending;
  try {
    // 読んでいる間に別の保存が書き込みの列に入ったら、読み直す（古い内容を土台にしない）
    let chain: Promise<void>;
    let stored: MediaIndex | null;
    do {
      chain = writeChain;
      await chain;
      stored = await readStoredMediaIndex(true);
    } while (chain !== writeChain);
    if (stored && latestIndex) {
      latestIndex = overlayOwnChanges(stored, latestIndex);
      for (const m of latestIndex.media) normalizedEntries.add(m);
    }
  } catch (err) {
    // 読めなくても書く（従来の経路と同じくメモリを正とする）
    console.warn("メディアインデックスの合流用の読み込みに失敗:", err);
  }
  if (!latestIndex) {
    batchPending = Math.max(0, batchPending - pendingAtStart);
    return;
  }
  const seqAtWrite = changeSeq;
  await enqueueWrite(latestIndex, true);
  // 成功してから印を消す（書いている間に来た保存の分は残す）
  settleOwnChanges(seqAtWrite);
  batchPending = Math.max(0, batchPending - pendingAtStart);
}

/**
 * 書き残しがあれば書く（アプリを閉じる・ページが隠れるときの書き出し）。
 * まとめ書き中でなくても、書き残し（直前の終了時の書き込みの失敗など）があれば書く。無ければ何もしない
 */
export function flushPendingMediaIndex(): Promise<void> {
  if (batchPending === 0 && !batchFlushing) return Promise.resolve();
  return flushBatch();
}

// アプリを閉じる・ページが隠れるときの書き出しに載せる（lib 側は登録を受けるだけ）
registerExitFlush(flushPendingMediaIndex);

/** まとめ書きを始める。必ず endMediaIndexBatch と対で呼ぶ（finally で） */
export function beginMediaIndexBatch(): void {
  if (batchDepth === 0) {
    batchLastFlushAt = Date.now();
    batchAddedIds.clear();
    batchMergedIds.clear();
    normalizedEntries = new WeakSet();
  }
  batchDepth += 1;
}

/**
 * まとめ書きを終える。最後の 1 つが閉じたとき、書き残しがあれば既存の保存経路で 1 回書く。
 * 書き込みの失敗は呼び出し元に投げる（取り込みの結果は返せるよう、呼び出し側で握る）。
 * 失敗しても書き残しの印は残り、次の保存（まとめ書きの外では全体を書く）や終了時に書き直される
 */
export async function endMediaIndexBatch(): Promise<void> {
  if (batchDepth === 0) return;
  batchDepth -= 1;
  if (batchDepth > 0) return;
  clearBatchTimer();
  try {
    if (batchPending > 0 || batchFlushing) await flushBatch();
  } finally {
    batchAddedIds.clear();
  }
  batchMergedIds.clear();
}

/**
 * 素材をゴミ箱へ送って保存する。保存に失敗したら、画面の一覧と控え（latestIndex）の両方を
 * 戻して投げ直す。控えが送ったままだと、次に読んだ相手や後の保存で、素材がゴミ箱に入る。
 */
export async function trashMediaAndSave(
  current: MediaIndex,
  fileId: string,
  /** 画面の一覧（ref と state）を差し替える */
  publish: (next: MediaIndex) => void,
  /** 失敗したときの土台。保存を待つ間の他の変更を残すため、呼んだ時点の最新を返す */
  latest: () => MediaIndex | null,
): Promise<void> {
  const updated = trashMediaEntry(current, fileId);
  publish(updated);
  try {
    await saveMediaIndex(updated);
  } catch (err) {
    const rolledBack = restoreTrashedMediaEntry(latest() ?? updated, fileId);
    publish(rolledBack);
    // 控えは呼んだ時点で戻る。書き直しの失敗は、元の失敗を知らせるので握る
    saveMediaIndex(rolledBack).catch((e) => console.warn("メディアインデックス保存失敗:", e));
    throw err;
  }
}

async function writeMediaIndexNow(normalized: MediaIndex): Promise<void> {
  // 起動時に索引を読めなかった間は書かない（足した分は、読めてから合わせて書く）
  if (writeBlocked) return;
  const provider = getActiveProvider();
  if (provider.writeAppData) {
    await provider.writeAppData("media-index", normalized);
    return;
  }
  const fileId = await findIndexFileId();
  const body = JSON.stringify(normalized);

  if (fileId) {
    await authedFetch(`${UPLOAD_API}/files/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });
  } else {
    const folderId = await getFolderId();
    const boundary = "graphium_media_index_boundary";
    const metadata = JSON.stringify({ name: INDEX_FILE_NAME, parents: [folderId] });
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
      `--${boundary}--`;

    const res = await authedFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: multipart,
    });
    const data = await res.json();
    cachedIndexFileId = data.id;
  }
}

// ── CRUD 操作 ──

/** 空のメディアインデックスを作成 */
export function createEmptyIndex(): MediaIndex {
  return { version: CURRENT_MEDIA_INDEX_VERSION, updatedAt: new Date().toISOString(), media: [] };
}

/** メディアエントリを追加 */
export function addMediaEntry(
  index: MediaIndex,
  entry: MediaIndexEntry,
): MediaIndex {
  // 外から来た名前は改行などを含むことがある。新しく足すときに 1 行へそろえる
  const name =
    foldTitleSpaces(entry.name ?? "") || (entry.type === "url" ? extractDomain(entry.url) : entry.name);
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    media: [...index.media, name === entry.name ? entry : { ...entry, name }],
  };
}

/** URL 素材の名前が、題を取れなかったときの仮の名前（ドメイン名）のままか */
export function hasPlaceholderUrlName(entry: MediaIndexEntry): boolean {
  return entry.type === "url" && entry.name === extractDomain(entry.url);
}

/**
 * 開いている URL 素材の控えに、索引の新しい名前・urlMeta を映す。
 * 変わりが無ければ同じオブジェクトを返す（再描画を起こさない）。
 */
export function withFreshUrlMeta(
  cur: MediaIndexEntry | null,
  index: MediaIndex | null | undefined,
): MediaIndexEntry | null {
  if (cur?.type !== "url") return cur;
  const fresh = index?.media.find((m) => m.fileId === cur.fileId);
  if (!fresh || (fresh.name === cur.name && fresh.urlMeta === cur.urlMeta)) return cur;
  return { ...cur, name: fresh.name, urlMeta: fresh.urlMeta };
}

/** persistUrlMetaPatch で後追い更新できる urlMeta のフィールド。 */
export type UrlMetaPatch = Partial<
  Pick<
    UrlMeta,
    "description" | "ogImage" | "excerpt" | "lang" | "leadImage" | "previewImage" | "previewImageAt"
  >
>;

/**
 * 既存 URL メディアエントリの urlMeta を partial 更新する（PR3-d Phase 4）。
 * Reader Mode で抽出した excerpt / lang / leadImage と、後追いでキャッシュした
 * previewImage を書き戻す用途。
 *
 * 該当 fileId が無ければ no-op。`type === "url"` 以外のエントリも no-op。
 * 永続化失敗時は warning ログのみで握り潰す（UI 表示には影響しない）。
 *
 * @returns 実際にインデックスへ反映できたら true。呼び出し側が「エントリがまだ
 *          index に載っていなかった」を検出してリトライできるようにするため
 *          （登録直後の書き戻しは保存レースになり得る）。
 */
export async function persistUrlMetaPatch(
  fileId: string,
  patch: UrlMetaPatch,
  opts: {
    /** 名前がドメイン名のまま（題を取れなかった印）のときだけ、この名前に差し替える */
    nameIfPlaceholder?: string;
  } = {},
): Promise<boolean> {
  if (
    !opts.nameIfPlaceholder &&
    !patch.description &&
    !patch.ogImage &&
    !patch.excerpt &&
    !patch.lang &&
    !patch.leadImage &&
    !patch.previewImage &&
    !patch.previewImageAt
  ) {
    return false;
  }
  const newName = foldTitleSpaces(opts.nameIfPlaceholder ?? "");
  const index = await readMediaIndex();
  if (!index) return false;
  let changed = false;
  const nextMedia = index.media.map((m) => {
    if (m.fileId !== fileId || m.type !== "url") return m;
    const nextMeta: UrlMeta = {
      ...(m.urlMeta ?? { domain: extractDomain(m.url) }),
      ...patch,
    };
    const name =
      newName && hasPlaceholderUrlName(m) ? newName : m.name;
    // 値が完全に同じなら no-op（無駄な書き込みを避ける）
    if (
      m.name === name &&
      m.urlMeta?.description === nextMeta.description &&
      m.urlMeta?.ogImage === nextMeta.ogImage &&
      m.urlMeta?.excerpt === nextMeta.excerpt &&
      m.urlMeta?.lang === nextMeta.lang &&
      m.urlMeta?.leadImage === nextMeta.leadImage &&
      m.urlMeta?.previewImage === nextMeta.previewImage &&
      m.urlMeta?.previewImageAt === nextMeta.previewImageAt
    ) {
      return m;
    }
    changed = true;
    return { ...m, name, urlMeta: nextMeta };
  });
  if (!changed) return false;
  const next: MediaIndex = {
    ...index,
    updatedAt: new Date().toISOString(),
    media: nextMedia,
  };
  try {
    await saveMediaIndex(next);
    // in-memory の useFileManager.mediaIndex が disk と乖離しないよう、
    // 再読込トリガを broadcast する。リスナは useFileManager 側。
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(MEDIA_INDEX_CHANGED_EVENT, { detail: { reason: "urlMeta-patch", fileId } }),
      );
    }
    return true;
  } catch (err) {
    console.warn("urlMeta 書き戻し失敗:", err);
    return false;
  }
}

/**
 * リンクした素材の控え（`link`）を書き換える。
 * 最新の索引を読み直してから当てる。該当が無い・`link` を持たないエントリには何もしない。
 *
 * @returns 実際に索引へ反映できたら true
 */
export async function persistLinkPatch(fileId: string, link: MediaLink): Promise<boolean> {
  const index = await readMediaIndex();
  if (!index) return false;
  let changed = false;
  const nextMedia = index.media.map((m) => {
    if (m.fileId !== fileId || !m.link) return m;
    if (JSON.stringify(m.link) === JSON.stringify(link)) return m;
    changed = true;
    return { ...m, link };
  });
  if (!changed) return false;
  const next: MediaIndex = {
    ...index,
    updatedAt: new Date().toISOString(),
    media: nextMedia,
  };
  try {
    await saveMediaIndex(next);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(MEDIA_INDEX_CHANGED_EVENT, { detail: { reason: "link-patch", fileId } }),
      );
    }
    return true;
  } catch (err) {
    console.warn("リンクの控えの書き戻し失敗:", err);
    return false;
  }
}

/**
 * 画像の OCR テキストを media-index に書き戻す。
 *
 * altText: 検索用の別の読み（ocrAltText）。undefined なら触らない（PowerPoint のスライド文字など
 * 別の読みを持たない書き込み）。OCR の結果を書くときは、無ければ "" を渡して古い別の読みを消す。
 *
 * 呼び出し元は 3 つ:
 *   - 素材ギャラリー / 素材ピークからの読み取り（そこが唯一の保存先）
 *   - ノートに貼った画像の読み取り（正は `page.mediaOcr`。ここへは
 *     `mirrorOcrToMediaIndex` 経由で写しを置き、素材横断で探せるようにする）
 *   - PowerPoint 展開時のスライド文字の書き込み（`note-app.tsx` の
 *     `handleExpandOffice`。ここが唯一の保存先で、後から OCR で上書きされうる）
 */
export async function persistOcrTextPatch(
  fileId: string,
  ocrText: string,
  altText?: string,
  opts: {
    /** AI が読んだ結果を書くときの、モデルの表示名。渡すと ocrTextBy に残り、それまでの端末の読みは別の読みへ移る */
    by?: string;
    /** 端末の読みで AI の読みを置き換える（素材の詳細で利用者が読み直したときだけ true） */
    replaceAiReading?: boolean;
    /** 綴じた PDF のページの文字を別ファイルに書いた時刻（booklet.textAt） */
    pageTextAt?: string;
  } = {},
): Promise<void> {
  const index = await readMediaIndex();
  if (!index) return;
  const text = sanitizeOcrText(ocrText) ?? "";
  const alt = altText === undefined ? undefined : (sanitizeAltText(altText) ?? "");
  let changed = false;
  // 端末の読みを書いた画像（AI の読みが無く、利用者が端末の読みへ戻したのでもない）
  const target = index.media.find((m) => m.fileId === fileId);
  const deviceRead =
    !opts.by && !opts.replaceAiReading && target?.type === "image" && !hasAiReading(target) ? target : undefined;
  const nextMedia = index.media.map((m) => {
    if (m.fileId !== fileId) return m;
    const by = cutAt((opts.by ?? "").trim(), MAX_OCR_BY_CHARS);
    if (by) {
      // AI の読み。空なら何も変えない（読めなかった結果で端末の読みを消さない）
      const booklet = m.booklet && opts.pageTextAt ? { ...m.booklet, textAt: opts.pageTextAt } : m.booklet;
      if (!text || (booklet === m.booklet && (m.ocrText ?? "") === text && m.ocrTextBy === by)) return m;
      changed = true;
      // それまでの端末の読みは、探すための別の読みに移す（前も AI の読みなら移さない）
      const carried = sanitizeAltText([hasAiReading(m) ? "" : (m.ocrText ?? ""), m.ocrAltText ?? ""].filter(Boolean).join("\n"));
      const { ocrAltText: _dropAlt, ...keep } = m;
      return { ...keep, ocrText: text, ocrTextBy: by, ...(booklet ? { booklet } : {}), ...(carried ? { ocrAltText: carried } : {}) };
    }
    // AI の読みがある素材は、あとから来た端末の読みで上書きしない
    if (hasAiReading(m) && !opts.replaceAiReading) return m;
    // 同じ値なら書き込まない（無駄な保存とイベントを避ける）
    const sameAlt = alt === undefined || (m.ocrAltText ?? "") === alt;
    if ((m.ocrText ?? "") === text && sameAlt && !m.ocrTextBy) return m;
    changed = true;
    // 空文字は「読んだが文字が無かった」なのでキー自体を落とす。端末の読みに戻るので ocrTextBy も落とす
    const { ocrText: _omit, ocrAltText: _omitAlt, ocrTextBy: _omitBy, ...rest } = m;
    const next: MediaIndexEntry = { ...rest };
    if (text) next.ocrText = text;
    const nextAlt = alt === undefined ? m.ocrAltText : alt;
    if (nextAlt) next.ocrAltText = nextAlt;
    return next;
  });
  if (!changed) {
    notifyDeviceRead(deviceRead);
    return;
  }
  const next: MediaIndex = {
    ...index,
    updatedAt: new Date().toISOString(),
    media: nextMedia,
  };
  try {
    await saveMediaIndex(next);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(MEDIA_INDEX_CHANGED_EVENT, { detail: { reason: "ocr-patch", fileId } }),
      );
    }
    notifyDeviceRead(deviceRead);
  } catch (err) {
    console.warn("OCR テキストの書き戻しに失敗:", err);
  }
}

/**
 * 人が直した資料の日付を media-index に書き戻す（undefined は外す）。
 * 自動で入れた印（sourceDateFrom）は消し、読み終えた印（sourceDateScanned）を付ける。
 * 外した日付を後追い付与が戻さないように。同値なら書かない。
 */
export async function persistMaterialSourceDate(
  fileId: string,
  sourceDate: string | undefined,
): Promise<void> {
  const index = await readMediaIndex();
  if (!index) return;
  let changed = false;
  const media = index.media.map((m) => {
    if (m.fileId !== fileId) return m;
    if (m.sourceDate === sourceDate && !m.sourceDateFrom && m.sourceDateScanned) return m;
    changed = true;
    const { sourceDate: _old, sourceDateFrom: _from, ...rest } = m;
    return { ...rest, ...(sourceDate ? { sourceDate } : {}), sourceDateScanned: true };
  });
  if (!changed) return;
  try {
    await saveMediaIndex({ ...index, updatedAt: new Date().toISOString(), media });
  } catch (err) {
    console.warn("資料の日付の書き戻しに失敗:", err);
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(MEDIA_INDEX_CHANGED_EVENT, { detail: { reason: "source-date-patch", fileId } }),
    );
  }
}

/** 素材の一覧の並べ替えに使う資料の日付（無ければ一覧の日付 = 取り込んだ日・会話の日時） */
export function materialSourceDateSortKey(
  entry: Pick<MediaIndexEntry, "sourceDate" | "uploadedAt" | "conversation">,
): string {
  return entry.sourceDate ?? materialListDate(entry);
}

/** 出どころ情報が実質空か（origin だけでは意味が無いので項目として数えない） */
function isSourceInfoEmpty(info: SourceInfo | undefined): boolean {
  if (!info) return true;
  return !(info.authors && info.authors.length > 0) && info.year === undefined && !info.venue && !info.doi;
}

/**
 * 素材の出どころ情報を media-index に書き戻す。
 * undefined・全項目が空ならキー自体を落とす。同値なら書かない。
 */
export async function persistSourceInfoPatch(
  fileId: string,
  info: SourceInfo | undefined,
): Promise<void> {
  await persistSourceInfoPatches(new Map([[fileId, info]]));
}

/**
 * 複数の素材の出どころ情報を 1 回の保存で書き戻す（一括の「DOI から補完」用）。
 * 1 件ずつ保存すると、素材が多いユーザーでは保存と一覧の読み直しが件数ぶん走って重い。
 * 個々の扱いは persistSourceInfoPatch と同じ（空ならキーを落とす・同値なら書かない）。
 */
export async function persistSourceInfoPatches(
  patches: ReadonlyMap<string, SourceInfo | undefined>,
): Promise<void> {
  if (patches.size === 0) return;
  const index = await readMediaIndex();
  if (!index) return;
  let changed = false;
  const nextMedia = index.media.map((m) => {
    if (!patches.has(m.fileId)) return m;
    const info = patches.get(m.fileId);
    const nextInfo = isSourceInfoEmpty(info) ? undefined : info;
    // 同じ値なら書き込まない（無駄な保存とイベントを避ける）
    if (JSON.stringify(m.sourceInfo ?? null) === JSON.stringify(nextInfo ?? null)) return m;
    changed = true;
    if (!nextInfo) {
      const { sourceInfo: _omit, ...rest } = m;
      return rest;
    }
    return { ...m, sourceInfo: nextInfo };
  });
  if (!changed) return;
  const next: MediaIndex = {
    ...index,
    updatedAt: new Date().toISOString(),
    media: nextMedia,
  };
  try {
    await saveMediaIndex(next);
    if (typeof window !== "undefined") {
      const ids = [...patches.keys()];
      window.dispatchEvent(
        new CustomEvent(MEDIA_INDEX_CHANGED_EVENT, {
          detail: { reason: "source-info-patch", ...(ids.length === 1 ? { fileId: ids[0] } : { count: ids.length }) },
        }),
      );
    }
  } catch (err) {
    console.warn("出どころ情報の書き戻しに失敗:", err);
  }
}

/**
 * メディアインデックスが外部で書き換えられたことを伝えるイベント名。
 * `persistUrlMetaPatch` 等の disk 経由更新が in-memory state と
 * 乖離しないよう、useFileManager が listen して `refreshMediaIndex` を呼ぶ。
 */
export const MEDIA_INDEX_CHANGED_EVENT = "graphium:media-index-changed";

/**
 * 端末が画像を読み終えた合図（detail: { fileId, mimeType }）。
 * persistOcrTextPatch が、画像の素材に端末の読みを書くたびに出す（読みが前と同じでも出す）。
 * AI の読みがある素材・利用者が端末の読みに戻したときは出さない。
 * 設定「入れた画像を AI でも文字にする」がこれを聞いて、AI の待ち行列に積む
 */
export const MATERIAL_DEVICE_READ_EVENT = "graphium:material-device-read";

/**
 * ocrText が AI の読みか。印（ocrTextBy）だけあって読みが無い素材は違う扱いにする
 * （共有の索引に印だけ書かれて、端末の読みが書けなくなるのを防ぐ）
 */
export function hasAiReading(entry: Pick<MediaIndexEntry, "ocrText" | "ocrTextBy">): boolean {
  return typeof entry.ocrTextBy === "string" && !!entry.ocrTextBy.trim() && !!sanitizeOcrText(entry.ocrText);
}

function notifyDeviceRead(entry: MediaIndexEntry | undefined): void {
  if (!entry || typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(MATERIAL_DEVICE_READ_EVENT, { detail: { fileId: entry.fileId, mimeType: entry.mimeType } }),
  );
}

/** メディアエントリを削除 */
export function removeMediaEntry(
  index: MediaIndex,
  fileId: string,
): MediaIndex {
  noteBatchRemoval(fileId);
  return {
    ...index,
    updatedAt: new Date().toISOString(),
    media: index.media.filter((m) => m.fileId !== fileId),
  };
}

/**
 * document-level でメディアを参照していることを示す blockId 番兵。
 *
 * Wiki ノート (`wikiMeta.derivedFromNotes` の `"pdf:{fileId}"`) や
 * PROV ノート (`sourcePdfFileId`) は、PDF を block として埋め込まず
 * ドキュメントレベルのフィールドで参照する。ブロック由来の `MediaUsage`
 * と区別するためにこの値を使う。グラフ表示・ナビゲーションは noteId で
 * 動くため blockId の中身は無関係だが、将来 block にスクロールしたい
 * 用途のために区別を残している。
 */
export const DOC_REF_BLOCK_ID = "__doc_ref__";

/**
 * doc から PDF アセットへの document-level 参照（fileId）を集める。
 * 対象:
 * - Wiki ノートの `wikiMeta.derivedFromNotes` に含まれる `"pdf:{fileId}"`
 * - PROV ノートのトップレベル `sourcePdfFileId`
 */
export function collectPdfFileIdsFromDoc(doc: {
  wikiMeta?: { derivedFromNotes?: string[] } | null | undefined;
  sourcePdfFileId?: string | null | undefined;
}): Set<string> {
  const ids = new Set<string>();
  if (doc.sourcePdfFileId) ids.add(doc.sourcePdfFileId);
  for (const ref of doc.wikiMeta?.derivedFromNotes ?? []) {
    if (typeof ref === "string" && ref.startsWith("pdf:")) {
      const fileId = ref.slice(4);
      if (fileId) ids.add(fileId);
    }
  }
  return ids;
}

/** derivedFromNotes で document 素材を指す接頭辞（external-source.ts の規約と同じ） */
const DOCUMENT_SOURCE_PREFIX = "document:";

/**
 * document-level 参照（collectSourceAssetFileIdsFromDoc の結果）がこの素材を指しているか。
 *
 * 出典の URL は "url:<生URL>" で書かれるが、登録済み URL 素材の fileId は
 * `url_<epoch>_<rand>` なので、fileId の一致だけでは結びつかない。URL 素材は url でも照合する。
 */
export function isReferencedByDocRefs(
  asset: Pick<MediaIndexEntry, "fileId" | "type" | "url">,
  docRefIds: ReadonlySet<string>,
): boolean {
  if (docRefIds.has(asset.fileId)) return true;
  return asset.type === "url" && !!asset.url && docRefIds.has(`url:${asset.url}`);
}

/**
 * doc から「素材ライブラリ」全般への document-level 参照（fileId）を集める。
 *
 * 前の読み方。文書単位の呼び出しは collectAssetUsage（docRefIds だけ要るときは collectDocAssetRefs）を使う。
 * これは collectAssetUsage の予備の経路（形が整っていない文書）・新旧の突き合わせのために残している。
 * PDF と Document（.docx 等）を一緒に扱う。
 *
 * 対象:
 * - PROV ノートのトップレベル `sourcePdfFileId`（PDF 派生）
 * - 素材ライブラリ経由で取り込んだノートのトップレベル `sourceDocumentFileId`（Word 等）
 * - Wiki ノートの `wikiMeta.derivedFromNotes` 内の `"pdf:{fileId}"` / `"document:{fileId}"`
 * - URL の出典（`sourceUrl` / derivedFromNotes の `"url:<生URL>"`）は `"url:<生URL>"` のまま返す。
 *   登録済み URL 素材の fileId とは形が違うので、素材との照合は `isReferencedByDocRefs` で行う
 *
 * `collectPdfFileIdsFromDoc` の上位互換。新規呼び出しはこちらを使う。
 */
export function collectSourceAssetFileIdsFromDoc(doc: {
  wikiMeta?: { derivedFromNotes?: string[] } | null | undefined;
  sourcePdfFileId?: string | null | undefined;
  sourceDocumentFileId?: string | null | undefined;
  sourceUrl?: string | null | undefined;
  citedAssetFileIds?: string[] | null | undefined;
  sourceTextFileId?: string | null | undefined;
  documentProvenance?:
    | {
        revisions?: Array<{
          summary?: {
            paperInputs?: Array<{ sourceFileId?: string }> | null;
            voiceInputs?: Array<{ sourceFileId?: string }> | null;
          } | null;
        }> | null;
      }
    | null
    | undefined;
  pages?:
    | Array<{
        tableMeta?: Record<string, { source?: { fileId?: string; derivation?: { fromFileId?: string } } }> | null;
        blocks?: any[] | null;
      }>
    | null
    | undefined;
}): Set<string> {
  const ids = collectPdfFileIdsFromDoc(doc);
  if (doc.sourceDocumentFileId) ids.add(doc.sourceDocumentFileId);
  // URL 原文テキスト（B-persist）。これを入れないと原文テキスト素材だけ usedIn が
  // 空になり、削除前の参照チェックをすり抜ける。
  if (doc.sourceTextFileId) ids.add(doc.sourceTextFileId);
  // @リンク（@mention / メディアピッカーのリンク挿入）で引用した素材。
  // citedAssetFileIds は素材本体の fileId（URL 素材は "url:<生URL>"）なので、
  // そのまま usedIn のキーに使える。これを入れないと「リンクで挿入した素材」だけ
  // 埋め込みと違って usedIn に入らず、近接グラフ・アセットグラフに出ない不一致になる。
  for (const fid of doc.citedAssetFileIds ?? []) {
    if (typeof fid === "string" && fid) ids.add(fid);
  }
  // URL 素材を出典に持つノート（PROV / 翻訳 / Knowledge）。"url:<生URL>" の形
  // （external-source.ts の規約）で集める。これを入れないと URL 素材だけ「利用ノート」が空になり、
  // 画像・PDF と違ってアセットグラフが出ない不一致になる。
  if (doc.sourceUrl) ids.add(`url:${doc.sourceUrl}`);
  for (const ref of doc.wikiMeta?.derivedFromNotes ?? []) {
    // "url:<生URL>" はそのまま返す（素材との照合は isReferencedByDocRefs）。
    if (typeof ref === "string" && ref.startsWith("url:") && ref.length > "url:".length) {
      ids.add(ref);
    }
    // Word などの document 素材を出典に持つ知見・トピック（"document:<fileId>"）。
    if (typeof ref === "string" && ref.startsWith(DOCUMENT_SOURCE_PREFIX)) {
      const fileId = ref.slice(DOCUMENT_SOURCE_PREFIX.length);
      if (fileId) ids.add(fileId);
    }
    // AI との会話を出典に持つ知見・トピック（"conversation:<fileId>"）。これを入れないと
    // 会話の素材だけ「利用ノート」が空になり、削除前の参照チェックをすり抜ける。
    if (typeof ref === "string" && ref.startsWith(CONVERSATION_SOURCE_PREFIX)) {
      // 会話の素材 id の形をしたものだけ（別の素材の id を書いて、その「利用ノート」に入り込ませない）
      const fileId = ref.slice(CONVERSATION_SOURCE_PREFIX.length);
      if (parseConversationFileId(fileId)) ids.add(fileId);
    }
  }
  // 紙の写真・録音から入れた記録（編集履歴）が指す素材。写真は本文に貼らず素材にだけ
  // 置くので、ブロック走査では拾えない。これを入れないと使っている写真・録音が未使用扱いになる
  for (const rev of doc.documentProvenance?.revisions ?? []) {
    for (const rec of rev?.summary?.paperInputs ?? []) {
      if (typeof rec?.sourceFileId === "string" && rec.sourceFileId) ids.add(rec.sourceFileId);
    }
    for (const rec of rev?.summary?.voiceInputs ?? []) {
      if (typeof rec?.sourceFileId === "string" && rec.sourceFileId) ids.add(rec.sourceFileId);
    }
  }
  // 区切りテキストから取り込んだテーブルの元ファイル（tableMeta.source.fileId）。
  // 表のセルにはファイルの痕跡が残らないため、ブロック走査では拾えない。これを
  // 入れないと元データだけ「利用ノート」が空になり、アセットグラフにも出ないうえ、
  // 削除前の参照チェックをすり抜けて表の出所が消える。
  for (const page of doc.pages ?? []) {
    for (const meta of Object.values(page?.tableMeta ?? {})) {
      const fileId = meta?.source?.fileId;
      if (fileId) ids.add(fileId);
      // 絞り込んだ表の「元の素材」。表が読むのは写しなので source.fileId には出てこないが、
      // 元を消すと、どう絞ったかの来歴（と開き直し）が切れる
      const fromFileId = meta?.source?.derivation?.fromFileId;
      if (fromFileId) ids.add(fromFileId);
    }
    // チャートが素材のデータを直接描いている場合（config.assetSources）。表を経由しない
    // ので tableMeta には出てこない。これを入れないと、別のノートの図に重ねただけの
    // 素材は「利用ノート」が空のままになり、削除前の参照チェックもすり抜けて図が消える
    for (const fileId of collectChartAssetFileIdsFromBlocks(page?.blocks ?? [])) ids.add(fileId);
    // セル・本文の行内に埋めたインライン画像（inlineImage）。ブロックの url ではなく
    // inline props の参照なので、ブロック走査（url 抽出）では拾えない
    for (const fileId of collectInlineImageFileIdsFromBlocks(page?.blocks ?? [])) ids.add(fileId);
    // データ表ブロック（素材を本文に展開せず参照する表）。セルも url も持たないので、
    // これを入れないと元データが未使用扱いになり、削除前の参照チェックをすり抜ける
    for (const fileId of collectDataTableAssetFileIdsFromBlocks(page?.blocks ?? [])) ids.add(fileId);
    // 会議の文字起こしブロック（録音素材を props.fileId で参照するだけ）。url も本文も持たない
    for (const fileId of collectMeetingTranscriptFileIdsFromBlocks(page?.blocks ?? [])) ids.add(fileId);
    // MCP Apps のパネルのブロックの静止画（props.snapshotFileId）と自作 HTML（props.htmlFileId）。どちらも id で参照するだけ
    for (const fileId of collectMcpAppSnapshotFileIdsFromBlocks(page?.blocks ?? [])) ids.add(fileId);
  }
  return ids;
}

/** ブロック木（セル内・子ブロック・カラム内も含む）からインライン画像の fileId を集める */
export function collectInlineImageFileIdsFromBlocks(blocks: any[]): Set<string> {
  const ids = new Set<string>();
  const visitInline = (content: any) => {
    if (!content) return;
    if (Array.isArray(content)) {
      for (const item of content) visitInline(item);
      return;
    }
    if (typeof content !== "object") return;
    if (content.type === "inlineImage") {
      const fileId = content.props?.fileId;
      if (typeof fileId === "string" && fileId) ids.add(fileId);
    }
    // link の中身・tableCell の content・tableContent の rows/cells を辿る
    if (Array.isArray(content.content)) visitInline(content.content);
    if (Array.isArray(content.rows)) {
      for (const row of content.rows) for (const cell of Array.isArray(row?.cells) ? row.cells : []) visitInline(cell);
    }
  };
  const visit = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      visitInline(b.content);
      if (Array.isArray(b.children)) visit(b.children);
    }
  };
  visit(blocks);
  return ids;
}

/** ブロック木（子ブロック・カラム内も含む）から chart ブロックの素材参照を集める */
/** ブロック木（子ブロック・カラム内も含む）からデータ表ブロックが参照する素材の fileId を集める */
export function collectDataTableAssetFileIdsFromBlocks(blocks: any[]): Set<string> {
  const ids = new Set<string>();
  const visit = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "dataTable") {
        const source = parseDataTableSource(b.props?.source);
        if (source?.fileId) ids.add(source.fileId);
        // 絞り込んだ表の元の素材（写しを読むので source.fileId には出てこない）
        if (source?.derivation?.fromFileId) ids.add(source.derivation.fromFileId);
      }
      if (Array.isArray(b.children)) visit(b.children);
    }
  };
  visit(blocks);
  return ids;
}

/** ブロック木（子ブロック・カラム内も含む）から文字起こしブロックが参照する録音素材の fileId を集める */
export function collectMeetingTranscriptFileIdsFromBlocks(blocks: any[]): Set<string> {
  const ids = new Set<string>();
  const visit = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "meetingTranscript") {
        const fileId = b.props?.fileId;
        if (typeof fileId === "string" && fileId) ids.add(fileId);
      }
      if (Array.isArray(b.children)) visit(b.children);
    }
  };
  visit(blocks);
  return ids;
}

export function collectChartAssetFileIdsFromBlocks(blocks: any[]): Set<string> {
  const ids = new Set<string>();
  const visit = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "chart") {
        const config = parseChartBlockConfig(
          String(b.props?.config ?? ""),
          String(b.props?.sourceBlockId ?? ""),
        );
        for (const fileId of collectChartAssetFileIds(config)) ids.add(fileId);
      }
      if (Array.isArray(b.children)) visit(b.children);
    }
  };
  visit(blocks);
  return ids;
}


/** collectAssetUsage が読む文書の形（前の読み方の入力と同じ） */
type AssetUsageDoc = Parameters<typeof collectSourceAssetFileIdsFromDoc>[0];

/**
 * ノート 1 件の素材の使用先を集める（文書単位の入口。usedIn の元）。
 * - mediaMap: 先頭ページのブロックが使う URL → blockId（extractMediaFromBlocks と同じ出力）
 * - docRefIds: 文書単位の素材の参照（collectSourceAssetFileIdsFromDoc と同じ出力。挿入順まで同じ）
 *
 * 形が整っている文書（hasWellFormedAssetUsageFields）は、関係の抽出 1 回から両方を組む。
 * 形が崩れている文書のほか、ブロックの入れ子（200 段超）・行内要素の入れ子（400 段超）が深い文書や、
 * 行内の配列が巨大（2 万要素超）な文書も前の読み方のまま（前の読み方が例外を投げる形では、同じ例外が出る）。
 * 呼び出し元の条件分岐（doc.pages[0] が無いとき同期を飛ばす、など）は呼び出し側に残す。
 */
export function collectAssetUsage(
  noteId: string,
  doc: AssetUsageDoc,
  opts: {
    /**
     * 予備の経路で、blocks が null・undefined のときだけ空として扱う（`blocks ?? []`）。
     * 既定は偽の値すべてを空として扱う（`blocks || []`）。乗せ替える前の呼び出し元の書き方に合わせて選ぶ
     * （版の控えの走査は `??` だった。0・false のような壊れた blocks で前と同じ例外を出すため）
     */
    nullishBlocksOnly?: boolean;
  } = {},
): { mediaMap: Map<string, string>; docRefIds: Set<string> } {
  if (hasWellFormedAssetUsageFields(doc)) {
    const rels = extractNoteRelations(noteId, doc as unknown as GraphiumDocument);
    return { mediaMap: mediaMapFromRelations(rels), docRefIds: docRefIdsFromRelations(rels) };
  }
  const page = doc.pages![0];
  const mediaMap = page
    ? extractMediaFromBlocks((opts.nullishBlocksOnly ? page.blocks ?? [] : page.blocks || []) as any[])
    : new Map<string, string>();
  const docRefIds = collectSourceAssetFileIdsFromDoc(doc);
  return { mediaMap, docRefIds };
}

/**
 * collectAssetUsage の docRefIds だけ要る版（pages が無い文書でも例外を出さない呼び出し元用）。
 * 形が整っていれば抽出から、そうでなければ collectSourceAssetFileIdsFromDoc のまま。
 */
export function collectDocAssetRefs(noteId: string, doc: AssetUsageDoc): Set<string> {
  if (hasWellFormedAssetUsageFields(doc)) {
    return docRefIdsFromRelations(extractNoteRelations(noteId, doc as unknown as GraphiumDocument));
  }
  return collectSourceAssetFileIdsFromDoc(doc);
}

/** 特定ノートの usedIn を更新（ノート保存時に呼ぶ） */
export function syncUsedIn(
  index: MediaIndex,
  noteId: string,
  noteTitle: string,
  /** 現在のノートで使われているメディア: { url → blockId } */
  currentMediaMap: Map<string, string>,
  /**
   * 現在のノートが document-level で参照する PDF の fileId 集合
   *  （Wiki の derivedFromNotes "pdf:..." / PROV の sourcePdfFileId）。
   *  ブロック参照と重複した場合はブロック参照の blockId を優先する。
   */
  currentDocRefFileIds: Set<string> = new Set(),
): MediaIndex {
  const media = index.media.map((entry) => {
    const blockId = currentMediaMap.get(entry.url);
    const isDocRef = isReferencedByDocRefs(entry, currentDocRefFileIds);
    if (blockId || isDocRef) {
      // このメディアがノートで使われている → usedIn に追加/更新
      const usedIn = entry.usedIn.filter((u) => u.noteId !== noteId);
      usedIn.push({ noteId, noteTitle, blockId: blockId ?? DOC_REF_BLOCK_ID });
      return { ...entry, usedIn };
    } else {
      // このメディアがノートで使われていない → usedIn から該当ノートを除去
      const usedIn = entry.usedIn.filter((u) => u.noteId !== noteId);
      return { ...entry, usedIn };
    }
  });
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/** 削除されたノートの usedIn を全クリーンアップ */
export function removeNoteFromUsedIn(
  index: MediaIndex,
  noteId: string,
): MediaIndex {
  const media = index.media.map((entry) => ({
    ...entry,
    usedIn: entry.usedIn.filter((u) => u.noteId !== noteId),
  }));
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/**
 * メディアタイプ別にカウント（アーカイブ済みは一覧同様に数えない）。
 * typeOf: 数える種類の決め方。既定は entry.type。リンクした素材を拡張子の種類で数えるときは
 * linked-files の displayTypeOf を渡す（media-index から linked-files へは import しない）。
 */
export function countByType(
  index: MediaIndex,
  typeOf: (entry: MediaIndexEntry) => MediaType = (e) => e.type,
): Record<MediaType, number> {
  const counts: Record<MediaType, number> = { image: 0, video: 0, audio: 0, pdf: 0, url: 0, document: 0, data: 0, memo: 0, conversation: 0, other: 0 };
  // 一覧と同じ数え方にする（古い版は畳まれて出ないので数えない）
  const { olderIds } = buildVersionGroups(index.media);
  for (const entry of index.media) {
    if (entry.archivedAt || olderIds.has(entry.fileId)) continue;
    counts[typeOf(entry)]++;
  }
  return counts;
}

/** メディアをアーカイブする（一覧から隠すがバイナリ・URL 解決・usedIn は生かす） */
export function archiveMediaEntry(index: MediaIndex, fileId: string): MediaIndex {
  const media = index.media.map((entry) =>
    // 古い版のアプリがゴミ箱の素材を「復元」すると deletedAt だけが残る。アーカイブし直したときに
    // ゴミ箱へ現れないよう、ここで落とす
    entry.fileId === fileId ? { ...entry, archivedAt: new Date().toISOString(), deletedAt: undefined } : entry,
  );
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/** ゴミ箱の素材か（deletedAt だけが残ったものは、古い版で復元されたものなので含めない） */
export function isTrashedMedia(entry: { deletedAt?: string; archivedAt?: string }): boolean {
  return Boolean(entry.deletedAt && entry.archivedAt);
}

/**
 * 出典 id（`pdf:<fileId>` `url:<url>` など）の素材がゴミ箱にあるか。AI に本文を渡す経路は、
 * ゴミ箱の素材をゴミ箱のノートと同じ「削除された」扱いにする。アーカイブだけの素材は読める。
 * URL は、同じ URL の素材が全部ゴミ箱のときだけ。
 */
export function isTrashedSource(media: ReadonlyArray<MediaIndexEntry> | undefined, sourceId: string): boolean {
  const parsed = parseExternalSource(sourceId);
  if (!parsed || !media) return false;
  if (parsed.kind === "url") {
    const same = media.filter((m) => m.type === "url" && m.url === parsed.key);
    return same.length > 0 && same.every(isTrashedMedia);
  }
  const entry = media.find((m) => m.fileId === parsed.key);
  return !!entry && isTrashedMedia(entry);
}

/** ゴミ箱から戻した形にする。ゴミ箱に入れる前からアーカイブしていたものは、アーカイブに戻る */
export function untrashedEntry(entry: MediaIndexEntry): MediaIndexEntry {
  if (!isTrashedMedia(entry)) return entry;
  const { deletedAt, archivedAt, ...rest } = entry;
  return archivedAt === deletedAt ? rest : { ...rest, archivedAt };
}

/** 素材をゴミ箱に入れる（索引の印だけ。実体には触らない） */
export function trashMediaEntry(index: MediaIndex, fileId: string): MediaIndex {
  const now = new Date().toISOString();
  const media = index.media.map((entry) =>
    entry.fileId === fileId && !isTrashedMedia(entry)
      ? { ...entry, deletedAt: now, archivedAt: entry.archivedAt ?? now }
      : entry,
  );
  return { ...index, updatedAt: now, media };
}

/** ゴミ箱の素材を戻す */
export function restoreTrashedMediaEntry(index: MediaIndex, fileId: string): MediaIndex {
  const media = index.media.map((entry) => (entry.fileId === fileId ? untrashedEntry(entry) : entry));
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/** アーカイブ済みメディアを一覧に復元する */
export function restoreMediaEntry(index: MediaIndex, fileId: string): MediaIndex {
  const media = index.media.map((entry) => {
    if (entry.fileId !== fileId) return entry;
    const { archivedAt: _archivedAt, ...rest } = entry;
    return rest;
  });
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/** メディアファイルの名前を変更 */
export async function renameMediaFile(fileId: string, newName: string): Promise<void> {
  const provider = getActiveProvider();
  if (provider.renameMedia) {
    await provider.renameMedia(fileId, newName);
    return;
  }
  await authedFetch(`${DRIVE_API}/files/${fileId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: newName }),
  });
}

/** メディアインデックス内のエントリ名を更新 */
export function renameMediaEntry(
  index: MediaIndex,
  fileId: string,
  newName: string,
): MediaIndex {
  const media = index.media.map((m) =>
    m.fileId === fileId ? { ...m, name: newName } : m
  );
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/**
 * 素材のフォルダ（noteContexts）を差し替える。ノート側の updateNoteContexts に相当する。
 * 正規化はノートと共通の normalizeNoteContexts に任せ、同じ名寄せ規則（小文字比較・
 * 表示は初出の形）で揃える。空になったら欄ごと落とす。
 */
export function setMediaEntryContexts(
  index: MediaIndex,
  fileId: string,
  contexts: readonly string[],
): MediaIndex {
  const next = normalizeNoteContexts([...contexts]);
  const media = index.media.map((m) =>
    m.fileId === fileId ? { ...m, noteContexts: next } : m,
  );
  return { ...index, updatedAt: new Date().toISOString(), media };
}

/** 素材のフォルダを、いまの値から組み直す（付ける・外す）。空なら undefined を返してよい */
export type MediaContextsEdit = (prev: readonly string[] | undefined) => string[] | undefined;

/** 素材（複数可）のフォルダを付け外しする操作。use-file-manager の editMediaContexts がこの形 */
export type EditMediaContexts = (
  fileIds: readonly string[],
  edit: MediaContextsEdit,
) => Promise<void> | void;

/**
 * 複数の素材のフォルダを、それぞれの**いまの値**から組み直す。
 *
 * 呼び出し側が画面に描いた時点の値を握ったまま「付けた結果」を渡すと、ピッカーで
 * 続けて付け外ししたときに直前の変更を古い値で上書きしてしまう。だから値ではなく
 * 編集（関数）を受け取り、最新のインデックスに当てる。
 * 変わった件数も返すので、変化なしなら保存を省ける。
 *
 * 外したフォルダは、つながっているほかの版からも外す。一覧は版を 1 行にまとめ、どれかの版が
 * 入っているフォルダの下にその行を見せる（フォルダの「参照しない」も、どれかの版から全部に効く）。
 * 見えている版からだけ外すと、外したはずのフォルダに残り、外す手がかりも行に出ない。
 * 種類の違う版は一覧で別の行になるので、変えない。
 */
export function editMediaEntriesContexts(
  index: MediaIndex,
  fileIds: readonly string[],
  edit: MediaContextsEdit,
): { index: MediaIndex; changed: number } {
  const targets = new Set(fileIds);
  const keyOf = folderKey;
  let changed = 0;
  const withContexts = (m: MediaIndexEntry, next: string[] | undefined): MediaIndexEntry => {
    const prev = m.noteContexts ?? [];
    const same =
      prev.length === (next?.length ?? 0) && prev.every((c, i) => c === next?.[i]);
    if (same) return m;
    changed++;
    return { ...m, noteContexts: next };
  };
  // ほかの版の fileId → その版からも外すフォルダ
  const leaving = new Map<string, Set<string>>();
  let media = index.media.map((m) => {
    if (!targets.has(m.fileId)) return m;
    const next = normalizeNoteContexts(edit(m.noteContexts));
    const kept = new Set(next?.map(keyOf));
    const removed = (m.noteContexts ?? []).map(keyOf).filter((key) => !kept.has(key));
    if (removed.length > 0) {
      for (const version of linkedVersionsOf(index.media).get(m.fileId) ?? []) {
        if (targets.has(version.fileId) || version.type !== m.type) continue;
        leaving.set(version.fileId, new Set([...(leaving.get(version.fileId) ?? []), ...removed]));
      }
    }
    return withContexts(m, next);
  });
  if (leaving.size > 0) {
    media = media.map((m) => {
      const folders = leaving.get(m.fileId);
      if (!folders || !m.noteContexts?.some((c) => folders.has(keyOf(c)))) return m;
      return withContexts(m, normalizeNoteContexts(m.noteContexts.filter((c) => !folders.has(keyOf(c)))));
    });
  }
  if (changed === 0) return { index, changed };
  return { index: { ...index, updatedAt: new Date().toISOString(), media }, changed };
}
/**
 * フォルダの名前を変える / 消すときに、そのフォルダを持つ素材をまとめて直す。
 * `to` が null なら取り除く。親を動かしたときは子（"親/子"）も連れて動く。
 * 直した件数も返すので、呼び出し側が「変化なしなら保存しない」を判断できる。
 */
export function remapMediaContexts(
  index: MediaIndex,
  from: string,
  to: string | null,
): { index: MediaIndex; changed: number } {
  if (!folderKey(from)) return { index, changed: 0 };
  const matches = (c: string): boolean => isFolderOrChild(c, from);
  const nextValue = to?.trim();
  let changed = 0;
  const media = index.media.map((m) => {
    const contexts = m.noteContexts ?? [];
    if (!contexts.some(matches)) return m;
    const remapped = contexts.flatMap((value) => {
      if (!matches(value)) return [value];
      if (!nextValue) return [];
      // "親" → "新しい親" のとき、"親/子" は "新しい親/子" になる
      return [rebaseFolderPath(value, from, nextValue)];
    });
    changed += 1;
    return { ...m, noteContexts: normalizeNoteContexts(remapped) };
  });
  if (changed === 0) return { index, changed: 0 };
  return { index: { ...index, updatedAt: new Date().toISOString(), media }, changed };
}

/** メディアファイルを削除 */
export async function deleteMediaFile(fileId: string): Promise<void> {
  const provider = getActiveProvider();
  if (provider.deleteMedia) {
    await provider.deleteMedia(fileId);
    return;
  }
  await authedFetch(`${DRIVE_API}/files/${fileId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
}

/** CDN URL から Drive ファイル ID を抽出 */
export function extractFileIdFromUrl(url: string): string | null {
  // https://lh3.googleusercontent.com/d/{fileId}=s0
  const match = url.match(/googleusercontent\.com\/d\/([^=/?]+)/);
  return match ? match[1] : null;
}

/**
 * v0.4 で撤去した Google Drive プロバイダ時代の素材 URL か。
 *
 * 当時の索引は素材を `https://lh3.googleusercontent.com/d/{fileId}` 形式で持っていた。
 * Drive が無くなった今はどのプロバイダの extractFileId も受け付けず、一覧はこの URL を
 * そのまま `<img src>` に入れてしまう。実体は手元にあるのに Google の CDN へ fileId を
 * 送って 400 が返る（＝壊れた画像で埋まる）。fileId は生きているので、現プロバイダの
 * スキームに組み直せば復旧する。新規に組み立てることはなく、旧データの検出だけに使う。
 */
export function isLegacyDriveMediaUrl(url: string): boolean {
  return (
    /^https:\/\/lh3\.googleusercontent\.com\/d\//.test(url) ||
    /^https:\/\/drive\.google\.com\/thumbnail\?/.test(url)
  );
}

/**
 * 旧 Drive 形式の url/thumbnailUrl を、いまのプロバイダで解決できる形に直す。
 *
 * URL ブックマーク（type === "url"）の url は外部サイトそのものなので触らない。
 * 直すのは素材の実体を指すはずのフィールドだけ。
 */
export function repairLegacyMediaUrls(entry: MediaIndexEntry): MediaIndexEntry {
  // 実体のファイルを持たない素材（URL ブックマーク・AI との会話）の url は、素材の実体を指さない
  if (isFilelessMediaEntry(entry)) return entry;
  const urlIsLegacy = isLegacyDriveMediaUrl(entry.url);
  const thumbIsLegacy = isLegacyDriveMediaUrl(entry.thumbnailUrl);
  if (!urlIsLegacy && !thumbIsLegacy) return entry;
  const resolvable = mediaUrlForActiveProvider(entry.fileId);
  return {
    ...entry,
    url: urlIsLegacy ? resolvable : entry.url,
    thumbnailUrl: thumbIsLegacy ? resolvable : entry.thumbnailUrl,
  };
}

// ── 初期構築（既存メディアの自動登録） ──

/** アップロード済みメディアファイル一覧を取得 */
async function listUploadFiles(): Promise<{ id: string; name: string; mimeType: string; createdTime: string }[]> {
  // プロバイダーが listMediaFiles をサポートしていればそちらを使う
  const provider = getActiveProvider();
  if (provider.listMediaFiles) {
    return provider.listMediaFiles();
  }
  // Drive API 経由（Google Drive プロバイダー）
  const parentId = await getFolderId();
  const folderQuery = `name='uploadFiles' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`;
  const folderRes = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(folderQuery)}&fields=files(id)&spaces=drive`
  );
  const folderData = await folderRes.json();
  if (!folderData.files?.[0]?.id) return [];

  const uploadFolderId = folderData.files[0].id;
  const query = `'${uploadFolderId}' in parents and trashed=false`;
  const fields = "files(id,name,mimeType,createdTime)";
  const res = await authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=${fields}&orderBy=createdTime desc&pageSize=1000&spaces=drive`
  );
  const data = await res.json();
  return data.files || [];
}

/** MCP の台帳（appdata/mcp-added-media.json）のキー。書くのは src/mcp/media-tools.ts の add_material だけ */
const MCP_ADDED_LEDGER_KEY = "mcp-added-media";

/**
 * MCP の add_material が台帳に書いた「前の版」を、素材 id → 前の版の id の表で返す。
 *
 * アプリの外（MCP）が置いた素材は、索引の組み直しで初めてアプリに現れる。そのとき版のつながりを
 * 索引に写すために読む。台帳は外のプロセスが書いたファイルなので、形を確かめて、合わない行は捨てる。
 * 台帳が無い・読めない・保存先が appdata を持たないときは空（つながりが付かないだけ）
 */
async function readMcpRevisionLinks(): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  const provider = getActiveProvider();
  if (!provider.readAppData) return links;
  let raw: unknown;
  try {
    raw = await provider.readAppData(MCP_ADDED_LEDGER_KEY);
  } catch {
    return links;
  }
  const added = (raw as { added?: unknown } | null)?.added;
  if (!added || typeof added !== "object" || Array.isArray(added)) return links;
  for (const row of Object.values(added as Record<string, unknown>)) {
    const { fileId, revisionOf } = (row ?? {}) as { fileId?: unknown; revisionOf?: unknown };
    if (typeof fileId !== "string" || typeof revisionOf !== "string") continue;
    links.set(fileId, revisionOf);
  }
  return links;
}

/** ensureMediaIndex 内で扱う共通の doc shape（block 走査 + document-level 参照に必要なだけ） */
type IndexableDoc = {
  title: string;
  /** mediaOcr は画像ブロックの OCR 結果（blockId → 抽出テキスト）。素材側の ocrText 集約に使う */
  pages: {
    blocks: any[];
    mediaOcr?: Record<string, { text?: string; altText?: string }> | undefined;
    /** 取り込みで作られたテーブルの出所（元ファイルの fileId を持つ） */
    tableMeta?: Record<string, { source?: { fileId?: string } }> | undefined;
  }[];
  wikiMeta?: { derivedFromNotes?: string[] } | null | undefined;
  sourcePdfFileId?: string | null | undefined;
  sourceDocumentFileId?: string | null | undefined;
};

/**
 * メディアインデックスの初期構築・同期
 * 既存インデックスが最新かチェックし、古ければ uploadFiles/ を走査して再構築する。
 * さらに全ノート（通常ノート + Wiki ノート）を読み込んで usedIn を構築する。
 *
 * Wiki ノートは PDF を block ではなく `wikiMeta.derivedFromNotes: ["pdf:{fileId}"]`
 * として document-level に持つため、走査対象に含めないと PDF アセットの
 * 利用関係が拾えない。`MediaUsage.noteId` は Wiki ノートの場合 `wiki:{id}` の
 * prefix 付きで格納する（ナビゲーション側で分岐するため）。
 *
 * **全ノート走査は秒単位かかり、その間にアップロード・削除が走りうる**。そのため
 * ここが作るのは「エントリの完成品」ではなく、走査で分かること（素材ごとの
 * usedIn と、ノートで読んだ OCR テキスト）だけを集めたパッチである。エントリ
 * そのものの土台は走査を終えた時点の最新インデックス（`getLatestMediaIndex`）から
 * 取り直し、そこへパッチを当てる。走査開始時のスナップショットに当ててしまうと、
 * 走査中にアップロードされた素材とその付加情報（`contentHash` など）が消える。
 *
 * @param noteFiles - 通常ノートのファイル一覧
 * @param docCache - ドキュメントキャッシュ（Wiki は `wiki:{id}` キー）
 * @param loadFileFn - 通常ノート読み込み関数
 * @param wikiFiles - Wiki ノートのファイル一覧（optional、document-level PDF 参照の集計に使用）
 * @param loadWikiFileFn - Wiki ノート読み込み関数（wikiFiles を渡す場合は必須）
 */
export async function ensureMediaIndex(
  noteFiles: { id: string; name: string }[],
  docCache: Map<string, IndexableDoc>,
  loadFileFn: (fileId: string) => Promise<IndexableDoc>,
  wikiFiles: { id: string; name: string }[] = [],
  loadWikiFileFn?: (fileId: string) => Promise<IndexableDoc>,
  options: {
    /**
     * 組み直しで初めて見つかった素材（索引が一度も知らなかった実体）を受け取る。
     * アプリの外（MCP の add_material など）が media/ に直接足した素材は、ここで初めて
     * アプリに現れるので、画像の裏読みなどの後追いをここから始める。
     * 索引がまだ無い（初回の構築・索引が失われた）ときは、全素材が新顔に見えるので呼ばない
     */
    onDiscovered?: (entries: MediaIndexEntry[]) => void;
  } = {},
): Promise<MediaIndex> {
  const existing = await readMediaIndex();

  // Drive の uploadFiles/ を走査
  const driveFiles = await listUploadFiles();

  // 実体のファイルを持たないエントリ（URL ブックマーク・AI との会話）を保持
  const existingUrlBookmarks = (existing?.media ?? []).filter(isFilelessMediaEntry);

  // 既存インデックスがあり、ファイル数が一致し（URL ブックマークを除外して比較）、usedIn も構築済みなら最新とみなす。
  // ただしスキーマバージョンが旧版（v1: block 由来の usedIn しか集計していない）なら強制再構築する。
  const existingMediaCount = (existing?.media.length ?? 0) - existingUrlBookmarks.length;
  if (
    existing &&
    existing.version === CURRENT_MEDIA_INDEX_VERSION &&
    existingMediaCount === driveFiles.length &&
    driveFiles.length > 0 &&
    existing.media.some((m) => m.usedIn.length > 0)
  ) {
    return existing;
  }

  // インデックスが存在しない or 古い → 全メディアから構築
  const existingMap = new Map(
    (existing?.media ?? []).map((m) => [m.fileId, m])
  );

  // 走査の土台。ここでの並びが最終的なエントリの並びになる。
  const scanned: MediaIndexEntry[] = [];
  // URL ブックマークを先に追加（Drive ファイルとは別管理）。
  // usedIn は Drive ファイルと同様に一旦リセットし、後段の全ノート走査で埋め直す
  //（リセットは後段の組み立てで行う）。温存すると走査の再 push で同じ usage が
  // 重複し、再構築のたびに積み上がる。
  scanned.push(...existingUrlBookmarks);

  // 索引がまだ知らない実体があるときだけ、MCP が書いた「前の版」を読む（新顔に付けるため）
  const diskIds = new Set(driveFiles.map((f) => f.id));
  const mcpRevisionLinks =
    driveFiles.some((f) => !existingMap.has(f.id)) ? await readMcpRevisionLinks() : new Map<string, string>();

  // プロバイダー固有の URL 形式を尊重するため、既存エントリの url/thumbnailUrl はそのまま保持する
  //（旧 Drive 形式は読み込み時の normalizeMediaIndexEntry が既に直している）。
  // 新規エントリ（disk にあるが index にまだ無い）はいまのプロバイダのスキームで登録する。
  for (const file of driveFiles) {
    const existingEntry = existingMap.get(file.id);
    const type = existingEntry?.type ?? mimeToMediaType(file.mimeType, file.name);

    if (existingEntry) {
      // 既存エントリの URL をそのまま保持（server-fs の media-server:// など）
      scanned.push(existingEntry);
    } else {
      // 新規エントリ: いまのプロバイダが extractFileId で受け付ける形式で入れる。
      // ここを特定プロバイダの URL に決め打ちすると、別プロバイダでは fileId を取り出せず
      // 一覧が URL をそのまま <img src> に流して壊れる（v0.4 まで Drive 互換で決め打ちしていた）。
      const url = mediaUrlForActiveProvider(file.id);
      // MCP が新しい版として置いた素材なら、前の版を記録する（前の版の実体がいまもあるときだけ）。
      // 改訂も派生の一種なので、両方の欄に入れる。前の版が索引にあれば、アプリで開いて取り込んだ版と
      // 同じく、フォルダ・出どころ・資料の日付も引き継ぐ（引き継がないと、フォルダで絞った一覧から
      // 前の版は畳まれ、新しい版はフォルダが無くて出ず、まとまりごと見えなくなる）
      const revisionOf = acceptRevisionOf(file.id, mcpRevisionLinks.get(file.id), (id) => diskIds.has(id));
      const previousEntry = revisionOf ? existingMap.get(revisionOf) : undefined;
      scanned.push({
        fileId: file.id,
        name: file.name,
        type,
        mimeType: file.mimeType,
        url,
        // サムネイルも同じ参照でよい。縮小版を持つプロバイダかどうかは
        // 表示側（thumbnailUrlFor）が fileId から判断する
        thumbnailUrl: url,
        uploadedAt: file.createdTime,
        usedIn: [],
        ...(previousEntry
          ? revisionPatch(previousEntry)
          : revisionOf
            ? { revisionOf, derivedFromAssets: [revisionOf] }
            : {}),
      });
    }
  }

  // URL → fileId のルックアップ。走査の成果は fileId で持つ（エントリの実体は
  // 走査後に取り直すため、配列 index で参照すると付け替えられなくなる）。
  const urlToFileId = new Map<string, string>();
  const scannedFileIds = new Set<string>();
  const urlRefToFileIds = new Map<string, string[]>();
  for (const m of scanned) {
    urlToFileId.set(m.url, m.fileId);
    scannedFileIds.add(m.fileId);
    // isReferencedByDocRefs の URL 側を逆引きにしたもの（ノート数 × 素材数の走査を避ける）
    if (m.type === "url" && m.url) {
      const ref = `url:${m.url}`;
      const fileIds = urlRefToFileIds.get(ref);
      if (fileIds) fileIds.push(m.fileId);
      else urlRefToFileIds.set(ref, [m.fileId]);
    }
  }
  // 走査で集めるのはこの 2 つだけ
  const usageByFileId = new Map<string, MediaUsage[]>();
  const ocrByFileId = new Map<string, string>();
  // 検索用の別の読み（macOS の Vision）。ocrText と同じ扱いで素材側へ写す
  const ocrAltByFileId = new Map<string, string>();

  // 走査対象: 通常ノート + Wiki ノート。
  // Wiki ノートは PDF を document-level (`wikiMeta.derivedFromNotes`) に持つので、
  // ここで一緒に走査して usedIn を埋める。
  // - cacheKey: docCache のキー（Wiki は `wiki:{id}` を使う）
  // - usageNoteId: MediaUsage.noteId に格納する識別子（Wiki は `wiki:{id}` prefix）
  type WalkTarget = {
    id: string;
    cacheKey: string;
    usageNoteId: string;
    load: (id: string) => Promise<IndexableDoc>;
  };
  const walkTargets: WalkTarget[] = [];
  for (const f of noteFiles) {
    walkTargets.push({ id: f.id, cacheKey: f.id, usageNoteId: f.id, load: loadFileFn });
  }
  if (loadWikiFileFn) {
    for (const f of wikiFiles) {
      walkTargets.push({
        id: f.id,
        cacheKey: `wiki:${f.id}`,
        usageNoteId: `wiki:${f.id}`,
        load: loadWikiFileFn,
      });
    }
  }

  for (const target of walkTargets) {
    let doc = docCache.get(target.cacheKey);
    if (!doc) {
      try {
        doc = await target.load(target.id);
        docCache.set(target.cacheKey, doc);
      } catch {
        continue;
      }
    }
    const page = doc.pages[0];
    const noteTitle = doc.title;
    // どの素材に追加済みかを記録（ブロックと document-level の重複排除）
    const addedFileIds = new Set<string>();
    const addUsage = (fileId: string, blockId: string) => {
      const usage: MediaUsage = { noteId: target.usageNoteId, noteTitle, blockId };
      const usages = usageByFileId.get(fileId);
      if (usages) usages.push(usage);
      else usageByFileId.set(fileId, [usage]);
      addedFileIds.add(fileId);
    };
    // 1 文書につき 1 回だけ読む（ブロックの URL と、文書単位の参照の両方）。
    // 読めない形の文書は、その文書だけ飛ばす（1 件のために、素材の一覧全体を作れなくしない）
    let usage: ReturnType<typeof collectAssetUsage>;
    try {
      usage = collectAssetUsage(target.usageNoteId, doc);
    } catch (e) {
      console.warn("[media-index] この文書の素材の使われ方を読めませんでした", target.usageNoteId, e);
      continue;
    }
    const { mediaMap, docRefIds: docAssetRefs } = usage;
    if (page?.blocks) {
      for (const [url, blockId] of mediaMap) {
        const fileId = urlToFileId.get(url);
        if (fileId !== undefined) {
          addUsage(fileId, blockId);
          // ノートで読んだ OCR テキストを素材側にも写す（v5）。
          // 素材ギャラリーから直接読んだ既存の ocrText は上書きしない
          // — ユーザーが素材そのものに対して明示的に取った結果を正とする
          //（上書きしない判定は、実体を組み立てる後段で行う）。
          // mediaOcr は他人のノートからも来る。型が違う・巨大な値でも投げない
          const ocrEntry = readOcrEntry(page.mediaOcr, blockId);
          const noteOcr = sanitizeOcrText(ocrEntry?.text);
          if (noteOcr && !ocrByFileId.has(fileId)) {
            ocrByFileId.set(fileId, noteOcr);
          }
          const noteAlt = sanitizeAltText(ocrEntry?.altText);
          if (noteAlt && !ocrAltByFileId.has(fileId)) {
            ocrAltByFileId.set(fileId, noteAlt);
          }
        }
      }
    }
    // Wiki / PROV / Document 素材由来ノートの document-level 参照を usedIn に反映する。
    // PDF や .docx をブロックとして埋め込まない経路でも、ここで補完しないと
    // 素材モーダルの「利用ノート」グラフに表示されない。
    for (const ref of docAssetRefs) {
      // 同じ URL の素材が複数あっても、保存時（syncUsedIn）と同じく全部に載せる
      const fileIds = [...(scannedFileIds.has(ref) ? [ref] : []), ...(urlRefToFileIds.get(ref) ?? [])];
      for (const fileId of fileIds) {
        if (!addedFileIds.has(fileId)) addUsage(fileId, DOC_REF_BLOCK_ID);
      }
    }
  }

  // ── 走査の成果を、走査後の最新インデックスに当てる ──
  //
  // 走査中にアップロード・削除が走っていることがある。走査開始時のスナップショット
  // （`existing`）にそのまま当てると、その間に増えた素材と付加情報が消える。
  const latest = getLatestMediaIndex() ?? existing;
  const latestMap = new Map((latest?.media ?? []).map((m) => [m.fileId, m]));
  // 走査開始時点で index が知っていた素材。実体が無いのが「消えた」なのか
  // 「まだ listing に載っていない新顔」なのかを分けるために使う。
  const knownBefore = new Set(existingMap.keys());

  const media: MediaIndexEntry[] = [];
  const discovered: MediaIndexEntry[] = [];
  const withScanResult = (entry: MediaIndexEntry): MediaIndexEntry => {
    // 走査対象外だったエントリ（走査中に増えた素材）は usedIn を触らない。
    // リセットすると、その素材を貼ったノートの保存が直前に書いた usedIn を消す。
    if (!scannedFileIds.has(entry.fileId)) return entry;
    const noteOcr = ocrByFileId.get(entry.fileId);
    const next: MediaIndexEntry = { ...entry, usedIn: usageByFileId.get(entry.fileId) ?? [] };
    if (noteOcr && !next.ocrText) next.ocrText = noteOcr;
    const noteAlt = ocrAltByFileId.get(entry.fileId);
    if (noteAlt && !next.ocrAltText) next.ocrAltText = noteAlt;
    return next;
  };

  for (const entry of scanned) {
    const live = latestMap.get(entry.fileId);
    if (live) {
      // 最新側の版を採る（走査中に書かれた ocrText / archivedAt などを落とさない）
      media.push(withScanResult(live));
    } else if (!knownBefore.has(entry.fileId)) {
      // index が一度も知らなかった = disk 走査で見つけた新顔。そのまま登録する
      const added = withScanResult(entry);
      media.push(added);
      discovered.push(added);
    }
    // else: 走査開始時は居たのに最新には居ない = 走査中に削除された → 復活させない
  }
  // 走査中にアップロードされて listing に載らなかった素材を拾う。
  // 「以前から知っていたのに listing に無い」= 実体が消えた素材は対象外
  //（従来どおりインデックスから落とす）。
  for (const entry of latest?.media ?? []) {
    if (!scannedFileIds.has(entry.fileId) && !knownBefore.has(entry.fileId)) {
      media.push(entry);
    }
  }

  const index: MediaIndex = {
    version: CURRENT_MEDIA_INDEX_VERSION,
    updatedAt: new Date().toISOString(),
    media,
  };

  // バックグラウンドで保存
  saveMediaIndex(index).catch((err) => console.warn("メディアインデックス保存失敗:", err));

  if (existing && discovered.length > 0 && options.onDiscovered) {
    try {
      options.onDiscovered(discovered);
    } catch (err) {
      // 後追いの失敗で索引の組み直しまで失敗にしない
      console.warn("[media-index] 新しく見つかった素材の後追いに失敗:", err);
    }
  }

  return index;
}

// ── URL ブックマーク ──

/** URL からドメイン名を抽出 */
export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// ── favicon（第三者サービスを使わない） ──
//
// favicon はブックマーク先のサイト自身からのみ取得する。第三者の favicon API に
// 投げると、社内ホストやサブドメインに含まれるプロジェクトのコードネームまで
// 「ブックマークカードを描画しただけ」で外部に送られてしまうため。
// 解決順: サイトが宣言したアイコン (<link rel="icon">) → `https://<host>/favicon.ico`。
//
// ここで言う「サイト自身」はページとスキーム・ホスト・ポートまで一致するオリジンを指す。
// 宣言アイコンはページの HTML から読む値、つまりブックマーク先が自由に書ける値なので、
// 素通しすると他所を指すアイコン URL をそのまま保存・描画してしまう。別オリジンを
// 指す宣言アイコンは捨て、`<origin>/favicon.ico` に落とす（判定は sanitizeIconUrl）。

/**
 * 旧実装が保存していた第三者 favicon サービス（Google の favicon API）の
 * ホストとパス接頭辞。既存データの検出だけに使い、新規に組み立てることはない。
 */
const THIRD_PARTY_FAVICON_HOSTS = new Set(["www.google.com", "google.com"]);
const THIRD_PARTY_FAVICON_PATH_PREFIX = "/s2/";

/** 第三者 favicon サービスの URL か（旧データ判定用） */
export function isThirdPartyFaviconUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      THIRD_PARTY_FAVICON_HOSTS.has(u.hostname) &&
      u.pathname.startsWith(THIRD_PARTY_FAVICON_PATH_PREFIX)
    );
  } catch {
    return false;
  }
}

/**
 * favicon の取得元オリジンを求める。`"example.com"` でも
 * `"http://internal.example:8080/path"` でも受ける。
 * スキーム省略時は https を仮定し、ポートは保持する（社内ホスト対策）。
 * 取り出せなければ空文字（呼び出し側は favicon を出さない）。
 */
function faviconOrigin(domainOrUrl: string | null | undefined): string {
  const raw = (domainOrUrl ?? "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.origin;
  } catch {
    return "";
  }
}

/**
 * アイコン URL として安全に使える形に正す。
 * 許可するのは data:image と、`pageUrlOrOrigin` と同一オリジンの http(s) だけ。
 *
 * 別オリジンを弾くのは、宣言アイコンがページ側の書き放題の値だから。
 * `<link rel="icon" href="https://tracker.example/px.png?v=訪問者ID">` のような
 * アイコンを通すと、ブックマークを描画するたびに第三者へ訪問者 ID 付きの
 * ビーコンが飛ぶ。置き換えたはずの第三者 favicon サービスより、URL を相手が
 * 選べる分たちが悪い。
 * 同一オリジン判定はスキーム・ホスト・ポートの完全一致にする。登録可能ドメイン
 * 単位（CDN 相乗り許容）にするには public suffix list が要るうえ、CDN 配信の
 * アイコンが弾かれても `<origin>/favicon.ico` に落ちるだけで実害が無い。
 * data:image はインラインで通信が起きないのでオリジンに関係なく許可する。ただし
 * 値は media-index に保存され共有ストレージにも乗るので、favicon には過大な
 * サイズを弾く（相手ページが書き放題の値である以上、保存量の増幅も入力側で止める）。
 * 旧 Google favicon API は保存済みの値から復活させないよう明示的に弾く
 * （同一オリジン判定でもまず落ちるが、判定順に依らないようにしておく）。
 */
/** data:image の受け入れ上限。favicon 用途には十分で、保存量の増幅を防ぐ。 */
const MAX_DATA_ICON_LENGTH = 64 * 1024;

function sanitizeIconUrl(
  url: string | null | undefined,
  pageUrlOrOrigin: string | null | undefined,
): string {
  const raw = (url ?? "").trim();
  if (!raw) return "";
  if (raw.startsWith("data:image/")) {
    return raw.length <= MAX_DATA_ICON_LENGTH ? raw : "";
  }
  if (isThirdPartyFaviconUrl(raw)) return "";
  const pageOrigin = faviconOrigin(pageUrlOrOrigin);
  if (!pageOrigin) return ""; // 比較相手が判らない → 通さない
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (u.origin !== pageOrigin) return "";
    // URL.origin は userinfo を含まないので、`https://user:pass@host/icon.png` は
    // 同一オリジン判定を通ってしまう。そのまま返すと資格情報が media-index に
    // 保存され共有ストレージにも乗るため、ここで落とす。
    u.username = "";
    u.password = "";
    return u.toString();
  } catch {
    return "";
  }
}

/**
 * favicon の候補 URL を優先度順に返す。すべてブックマーク先のサイト自身を指す。
 * 1. サイトが宣言したアイコン（urlMeta.faviconUrl）。origin と同一オリジンのときだけ
 * 2. 慣習的な `<origin>/favicon.ico`
 * どちらも作れなければ空配列（= favicon を描画しない）。
 *
 * 宣言アイコンをここでも検証するのは、この修正より前に保存された
 * urlMeta.faviconUrl に別オリジンの値が残り得るため（描画側の最後の関門）。
 *
 * origin は `pageUrl`（ブックマーク先のフル URL）があればそちらから取る。
 * `domain` は extractDomain 由来の hostname だけでスキームとポートが落ちており、
 * `http://internal.example:8080/wiki` のような社内ホストでは
 * `https://internal.example/favicon.ico`（別ホスト）を指してしまうため。
 * フル URL が判らない呼び出し（旧データの domain しか無い等）では従来どおり
 * domain から https を仮定して組み立てる。
 */
export function buildFaviconCandidates(
  domain: string,
  declaredUrl?: string,
  pageUrl?: string,
): string[] {
  const candidates: string[] = [];
  const origin = faviconOrigin(pageUrl) || faviconOrigin(domain);
  const declared = sanitizeIconUrl(declaredUrl, origin);
  if (declared) candidates.push(declared);
  if (origin) {
    const conventional = `${origin}/favicon.ico`;
    if (!candidates.includes(conventional)) candidates.push(conventional);
  }
  return candidates;
}

/**
 * favicon URL を返す。第三者サービスは一切使わない。
 *
 * @param domain      ホスト名（URL 文字列でも可）
 * @param _size       旧 Google favicon API のサイズ指定。呼び出し側の互換のため
 *                    引数は残すが未使用（サイト自身の favicon にサイズ指定の口は無い）
 * @param declaredUrl サイトが宣言したアイコン URL（urlMeta.faviconUrl）。
 *                    ページと同一オリジンならこちらを優先、別オリジンなら捨てる
 * @param pageUrl     ブックマーク先のフル URL。判るなら渡す（スキーム・ポートの保持用）
 * @returns 候補が無ければ空文字。`<img src="">` は自ページを再取得してしまうので、
 *          呼び出し側は空文字なら img を描画しないこと（Favicon コンポーネント推奨）
 */
export function getFaviconUrl(
  domain: string,
  _size = 64,
  declaredUrl?: string,
  pageUrl?: string,
): string {
  return buildFaviconCandidates(domain, declaredUrl, pageUrl)[0] ?? "";
}

/**
 * 保存済みデータに残っている第三者 favicon URL をサイト自身の favicon に書き換える。
 *
 * 旧実装は Google の favicon API の URL（クエリにホスト名を載せる形）を thumbnailUrl
 * として**永続化していた**ため、コードを直すだけでは既存ノート・既存 media-index を
 * 開くたびに Google へホスト名が送られ続ける。読み込み時にここで潰す。
 * 第三者 URL でなければそのまま返す。
 */
export function normalizeFaviconUrl(url: string): string {
  if (!isThirdPartyFaviconUrl(url)) return url;
  let origin = "";
  try {
    const params = new URL(url).searchParams;
    // 旧 API は domain=<ホスト名> / domain_url=<URL> のどちらの形もあり得る
    origin = faviconOrigin(params.get("domain") || params.get("domain_url") || "");
  } catch {
    // 復元不能 → 第三者 URL を残すより空にする
  }
  return origin ? `${origin}/favicon.ico` : "";
}

// ── プレビュー画像のローカル参照 ──
//
// og:image / leadImage は publisher が自由に書ける remote URL なので、描画に使うと
// カードを描くたびに第三者へ GET が飛ぶ。登録時に一度だけバイト列を取り込んで
// media-text チャネル（provider.saveMediaText）に data URL として置き、
// urlMeta.previewImage にはその**ローカル参照だけ**を保存する。
// 「remote URL が紛れ込まないこと」は文字列の形で保証する — 接頭辞が違えば描画側は
// 読まないし、normalizeMediaIndexEntry が読み込み時に落とす。

/** urlMeta.previewImage に許すただ一つの形式。 */
export const PREVIEW_IMAGE_REF_PREFIX = "media-text:";

/**
 * media-text のキーに付ける接頭辞。
 *
 * `:` を含めないのは Windows のファイル名で `name:stream`（代替データストリーム）と
 * 解釈されるため。保存先はデスクトップが `<media_dir>/<key>.txt`、sidecar が
 * `<DATA_DIR>/media-text/<key>.txt` で、どちらもキーをそのままファイル名に使う。
 *
 * 実メディア ID（crypto.randomUUID）とは接頭辞で必ず食い違うので、IndexedDB 版
 * （local.ts の `store.put({ id, textContent })` はレコードを丸ごと置き換える）でも
 * 画像バイナリのレコードを踏み潰す事故は起きない。
 */
const PREVIEW_TEXT_KEY_PREFIX = "preview_";

/**
 * キーに許す文字。sidecar の safeId（`/` `\` `\0` 先頭 `.` を拒否）と
 * Rust 側（サニタイズ無しで `join(format!("{file_id}.txt"))`）の両方を満たすよう、
 * 英数字とハイフン・アンダースコアだけに絞る。URL ブックマークの fileId は
 * `url_<epoch>_<rand>` なので通る。通らない fileId ならキャッシュ自体を諦める。
 */
const SAFE_PREVIEW_KEY_RE = /^[A-Za-z0-9_-]{1,120}$/;

/** fileId から media-text のキーを作る。使えない fileId なら null。 */
export function previewImageKey(fileId: string): string | null {
  if (!fileId) return null;
  const key = `${PREVIEW_TEXT_KEY_PREFIX}${fileId}`;
  return SAFE_PREVIEW_KEY_RE.test(key) ? key : null;
}

/**
 * データ素材の下見（列名・行数・線の形。blocks/chart/data-preview-store）を置く media-text のキー。
 * 置き場の事情は previewImageKey と同じで、接頭辞だけを変える。使えない fileId なら null
 * （その素材は保存せず、毎回本文から計算する）。
 */
export function dataPreviewKey(fileId: string): string | null {
  if (!fileId) return null;
  const key = `datapreview_${fileId}`;
  return SAFE_PREVIEW_KEY_RE.test(key) ? key : null;
}

/** fileId から urlMeta.previewImage に保存する参照文字列を作る。使えない fileId なら null。 */
export function previewImageRef(fileId: string): string | null {
  const key = previewImageKey(fileId);
  return key ? `${PREVIEW_IMAGE_REF_PREFIX}${key}` : null;
}

/**
 * urlMeta.previewImage がローカル参照として妥当か。
 * http(s) / data: / プロトコル相対のいずれも false を返す（＝描画されない）。
 */
export function isLocalPreviewRef(value: string | null | undefined): boolean {
  return previewRefKey(value) !== null;
}

/** ローカル参照から media-text のキーを取り出す。妥当でなければ null。 */
export function previewRefKey(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith(PREVIEW_IMAGE_REF_PREFIX)) return null;
  const key = value.slice(PREVIEW_IMAGE_REF_PREFIX.length);
  // 接頭辞だけ（= fileId が空）も弾く
  if (key.length <= PREVIEW_TEXT_KEY_PREFIX.length) return null;
  if (!key.startsWith(PREVIEW_TEXT_KEY_PREFIX)) return null;
  return SAFE_PREVIEW_KEY_RE.test(key) ? key : null;
}

/** MediaIndexEntry 1 件を読み込み時に正規化する（第三者 favicon URL・remote プレビューの除去）
 *
 *  index は型無しの JSON として読むので、TypeScript 上は必須の thumbnailUrl が
 *  実データに無いこともある。「書き換えが要るか」の判定は値の比較ではなく
 *  isThirdPartyFaviconUrl（旧データ検出そのもの）で行い、書き換えが不要なら
 *  元の参照をそのまま返す。値比較にすると欠けたキーを "" に正規化した瞬間
 *  毎回 !== になり、readMediaIndex のたびに新しいオブジェクトを配って
 *  useMemo / React.memo の同一性キャッシュを全部無効化してしまう。
 *  同じ理由で、保存データに無かった thumbnailUrl キーをここで生やさない
 *  （生やすと次の保存で "" が永続化されてしまう）。
 *
 *  previewImage も同じ扱いにする。設計上 remote URL は入らないが、手編集・共有経由・
 *  旧バージョンからの混入に備えて「ローカル参照でなければ落とす」を読み込み時に通す
 *  （描画側の最後の関門は sanitizeIconUrl と同じ思想）。
 *  ogImage / leadImage は来歴として残す — 描画に使う経路がもう無いので、
 *  ここで消さなくてもビーコンにはならない。
 *
 *  素材本体の url / thumbnailUrl に残った旧 Drive 形式もここで直す（repairLegacyMediaUrls）。
 *  favicon と同じく「コードを直すだけでは既存データが治らない」たぐいの遺産で、
 *  ディスクの中身がプロセスに入る経路はここ 1 箇所だから。 */
export function normalizeMediaIndexEntry(raw: MediaIndexEntry): MediaIndexEntry {
  const entry = repairLegacyMediaUrls(raw);
  const storedFavicon = entry.urlMeta?.faviconUrl;
  const storedPreview = entry.urlMeta?.previewImage;
  const thumbIsLegacy = isThirdPartyFaviconUrl(entry.thumbnailUrl);
  const faviconIsLegacy = isThirdPartyFaviconUrl(storedFavicon);
  // undefined はそのまま（キーを生やさない）。値があってローカル参照でなければ落とす。
  const previewIsForeign = storedPreview !== undefined && !isLocalPreviewRef(storedPreview);
  if (!thumbIsLegacy && !faviconIsLegacy && !previewIsForeign) return entry;
  const next: MediaIndexEntry = { ...entry };
  if (thumbIsLegacy) next.thumbnailUrl = normalizeFaviconUrl(entry.thumbnailUrl);
  if (entry.urlMeta && (faviconIsLegacy || previewIsForeign)) {
    const {
      faviconUrl: legacyFavicon,
      previewImage: _foreignPreview,
      ...restMeta
    } = entry.urlMeta;
    const nextMeta: UrlMeta = { ...restMeta };
    // faviconUrl は復元可能なら書き換え、不能なら（第三者 URL を残さないため）落とす
    if (faviconIsLegacy) {
      const restored = normalizeFaviconUrl(storedFavicon!);
      if (restored) nextMeta.faviconUrl = restored;
    } else if (legacyFavicon !== undefined) {
      nextMeta.faviconUrl = legacyFavicon;
    }
    // previewImage は「ローカルに実体がある」以外の意味を持たないので復元はしない
    if (!previewIsForeign && storedPreview !== undefined) nextMeta.previewImage = storedPreview;
    next.urlMeta = nextMeta;
  }
  return next;
}

/**
 * メディアインデックス全体を読み込み時に正規化する。
 * 変更が無ければ元のオブジェクトをそのまま返す（無駄な再レンダーを避ける）。
 */
export function normalizeMediaIndex(index: MediaIndex): MediaIndex {
  if (!Array.isArray(index?.media)) return index;
  const media = index.media.map(normalizeMediaIndexEntry);
  const changed = media.some((m, i) => m !== index.media[i]);
  return changed ? { ...index, media } : index;
}

/**
 * URL 文字列を素材サイドピーク（URL リーダー）用の MediaIndexEntry に解決する。
 * 既存の URL 素材があればそれを、無ければ URL からアドホックに組み立てる。
 * ブックマークカード・本文内インラインリンク・@メンション・グラフの URL ノードの
 * クリックで共用する（#537 で導入したリゾルバの共有版）。
 */
/**
 * メモ（CaptureEntry）を素材サイドピークでその場プレビューするための
 * transient エントリを組む。media-index には保存されない（buildUrlPeekEntry と同じ流儀）。
 * fileId は "memo:<captureId>"（external-source.ts の来歴規約と同じ形）。
 */
/** メモのピークの仮エントリ（buildMemoPeekEntry）から、メモの id を取り出す */
export function memoIdOfPeekEntry(entry: Pick<MediaIndexEntry, "fileId">): string {
  return entry.fileId.replace(/^memo:/, "");
}

export function buildMemoPeekEntry(capture: {
  id: string;
  text: string;
  createdAt: string;
}): MediaIndexEntry {
  const firstLine =
    capture.text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  return {
    fileId: `memo:${capture.id}`,
    name: firstLine.slice(0, 40) || "Memo",
    mimeType: "text/plain",
    type: "memo",
    url: "",
    thumbnailUrl: "",
    uploadedAt: capture.createdAt,
    usedIn: [],
    memoText: capture.text,
  };
}

export function buildUrlPeekEntry(
  url: string,
  mediaIndex: { media: MediaIndexEntry[] } | null | undefined,
): MediaIndexEntry {
  const existing = mediaIndex?.media.find((m) => m.type === "url" && m.url === url);
  if (existing) return existing;
  const domain = extractDomain(url);
  return {
    fileId: `url:${url}`,
    name: domain || url,
    mimeType: "text/x-uri",
    type: "url",
    url,
    thumbnailUrl: "",
    uploadedAt: new Date().toISOString(),
    usedIn: [],
    urlMeta: { domain },
  };
}

/**
 * `<link rel="...">` の rel からアイコンとしての優先度を返す（小さいほど優先）。
 * アイコンでない rel は undefined。`rel="mask-icon"` は単色マスク用なので対象外。
 */
function iconRelRank(rel: string): number | undefined {
  const tokens = rel.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.includes("icon")) return tokens.includes("shortcut") ? 1 : 0;
  if (tokens.includes("apple-touch-icon")) return 2;
  if (tokens.includes("apple-touch-icon-precomposed")) return 3;
  return undefined;
}

/**
 * ページが自分で宣言している favicon（`<link rel="icon" | "shortcut icon" |
 * "apple-touch-icon">`）を絶対 URL で取り出す。第三者 favicon サービスを
 * 使わないための土台。
 *
 * DOMParser で作った Document の baseURI はアプリ自身になるため、`link.href`
 * （解決済みプロパティ）は使えない。生の href 属性を取り、ページの `<base href>`
 * → ページ URL の順で解決する。
 *
 * 同一オリジン判定（sanitizeIconUrl）の基準は解決に使った `<base href>` ではなく
 * ページ URL そのもの。`<base href="https://tracker.example/">` を置くだけで
 * アイコンの取得先を他所にすげ替えられてしまうため。
 */
function extractDeclaredIconUrl(doc: Document, pageUrl: string): string | undefined {
  let base = pageUrl;
  const baseHref = doc.querySelector("base[href]")?.getAttribute("href");
  if (baseHref) {
    try {
      base = new URL(baseHref, pageUrl).toString();
    } catch {
      // <base href> が不正 → ページ URL をそのまま基準にする
    }
  }

  let best: { rank: number; url: string } | undefined;
  for (const link of Array.from(doc.querySelectorAll("link[rel]"))) {
    const rank = iconRelRank(link.getAttribute("rel") ?? "");
    if (rank === undefined) continue;
    const href = link.getAttribute("href")?.trim();
    if (!href) continue;
    let absolute: string;
    try {
      absolute = new URL(href, base).toString();
    } catch {
      continue;
    }
    const safe = sanitizeIconUrl(absolute, pageUrl);
    if (!safe) continue;
    if (!best || rank < best.rank) best = { rank, url: safe };
  }
  return best?.url;
}

/** URL のメタデータを取得（OGP タイトル・説明・画像 + サイト宣言の favicon）
 *  CORS エラー等で取得できない場合はドメイン名のみ返す */
export async function fetchUrlMetadata(url: string): Promise<{
  title: string;
  description?: string;
  ogImage?: string;
  /** サイトが `<link rel="icon">` 等で宣言している favicon の絶対 URL */
  faviconUrl?: string;
  domain: string;
}> {
  const domain = extractDomain(url);
  // YouTube の動画ページは CORS で読めない。題は公式の oEmbed から取る（youtube-meta.ts）
  if (parseYouTubeVideoId(url)) {
    const video = await fetchYouTubeMeta(url);
    return video
      ? { title: foldTitleSpaces(video.title) || domain, description: video.channel, ogImage: video.thumbnail, domain }
      : { title: domain, domain };
  }
  try {
    const res = await fetch(url, {
      method: "GET",
      mode: "cors",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { title: domain, domain };
    const html = await res.text();
    // HTML からメタデータを抽出
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute("content");
    const title =
      foldTitleSpaces(ogTitle ?? "") || foldTitleSpaces(doc.querySelector("title")?.textContent ?? "") || domain;
    const description =
      doc.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
      doc.querySelector('meta[name="description"]')?.getAttribute("content") ||
      undefined;
    const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || undefined;
    const faviconUrl = extractDeclaredIconUrl(doc, url);
    return { title, description, ogImage, faviconUrl, domain };
  } catch {
    // CORS やネットワークエラー → ドメイン名のみ
    return { title: domain, domain };
  }
}

/** URL ブックマーク用のユニーク ID を生成 */
export function generateUrlBookmarkId(): string {
  return `url_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 素材の名前を映すブロックの、名前を持つ prop。
 * 画像・PDF などは props.name、URL ブックマークのカードは props.title に名前を出す。
 * 素材の名前を変えたら、ここに挙げたブロックの該当 prop も揃える。
 */
const MEDIA_BLOCK_NAME_PROP: Record<string, "name" | "title"> = {
  image: "name",
  video: "name",
  audio: "name",
  file: "name",
  pdf: "name",
  bookmark: "title",
};

/** ブロックが素材の名前を映すなら、その prop 名を返す（映さないなら undefined） */
export function mediaBlockNameProp(blockType: string): "name" | "title" | undefined {
  return Object.prototype.hasOwnProperty.call(MEDIA_BLOCK_NAME_PROP, blockType)
    ? MEDIA_BLOCK_NAME_PROP[blockType]
    : undefined;
}

/** 指定 URL を参照しているメディアブロックの ID リストを返す */
export function findBlockIdsByMediaUrl(blocks: any[], targetUrl: string): string[] {
  const ids: string[] = [];
  for (const block of blocks) {
    if (mediaBlockNameProp(block.type) && block.props?.url === targetUrl) {
      ids.push(block.id);
    }
    if (block.children?.length) {
      ids.push(...findBlockIdsByMediaUrl(block.children, targetUrl));
    }
  }
  return ids;
}

/**
 * 指定 URL を参照しているメディアブロックの名前を一括更新する（破壊的）。
 * 画像・PDF などは props.name、URL ブックマークは props.title を書き換える。
 */
export function updateBlockNameByUrl(blocks: any[], targetUrl: string, newName: string): boolean {
  let changed = false;
  for (const block of blocks) {
    const prop = mediaBlockNameProp(block.type);
    if (prop && block.props?.url === targetUrl) {
      block.props[prop] = newName;
      changed = true;
    }
    if (block.children?.length) {
      changed = updateBlockNameByUrl(block.children, targetUrl, newName) || changed;
    }
  }
  return changed;
}

/**
 * ノートのブロックからメディア URL → blockId のマップを構築。
 *
 * 前の読み方。文書単位（ノート 1 件の保存・走査）の呼び出しは collectAssetUsage を使う。
 * これはブロックの並びだけを渡す呼び出し元（テンプレート・封印のブロック単位の走査）と、
 * collectAssetUsage の予備の経路（形が整っていない文書）・新旧の突き合わせのために残している。
 */
export function extractMediaFromBlocks(blocks: any[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const block of blocks) {
    if (
      (block.type === "image" || block.type === "video" || block.type === "audio" || block.type === "file" || block.type === "pdf" || block.type === "bookmark") &&
      block.props?.url
    ) {
      map.set(block.props.url, block.id);
    }
    // 本文中のインラインリンク（<a href>）も URL 素材の「利用」として数える。
    // 画像は image ブロックとして埋め込まれるので拾えるが、URL ブックマークは
    // 本文にハイパーリンクとして貼られることが多く、これを拾わないと URL だけ
    // usedIn が空のままになり、画像・PDF と違ってアセットグラフに出ない
    // （= 素材タイプ間で UI が不一致になる）。
    // 実メディアブロックの blockId を優先したいので、未登録の href のみ設定する。
    // 表ブロックの content は { type: "tableContent", rows } で配列ではないので、
    // 行 → セルの中の行内要素も辿る（inlineImage の走査と同じ辿り方）
    const inlines: any[] = [];
    if (Array.isArray(block.content)) {
      inlines.push(...block.content);
    } else if (block.content && Array.isArray(block.content.rows)) {
      for (const row of block.content.rows) {
        for (const cell of Array.isArray(row?.cells) ? row.cells : []) {
          // セルは行内要素の配列か、{ type: "tableCell", content: [...] }
          if (Array.isArray(cell)) inlines.push(...cell);
          else if (Array.isArray(cell?.content)) inlines.push(...cell.content);
        }
      }
    }
    for (const inline of inlines) {
      if (inline?.type === "link" && typeof inline.href === "string" && inline.href && !map.has(inline.href)) {
        map.set(inline.href, block.id);
      }
    }
    // 子ブロックも再帰的に走査
    if (block.children?.length) {
      const childMap = extractMediaFromBlocks(block.children);
      for (const [url, id] of childMap) {
        map.set(url, id);
      }
    }
  }
  return map;
}

/** ブロック木（子ブロック・カラム内も含む）から mcpApp ブロックの静止画（snapshotFileId）と自作 HTML（htmlFileId）、Python ブロックの結果の図の素材 fileId を集める */
export function collectMcpAppSnapshotFileIdsFromBlocks(blocks: any[]): Set<string> {
  const ids = new Set<string>();
  // 関係の抽出は site 順（全ブロックの snapshotFileId → 全ブロックの htmlFileId）に出すので、
  // 順序を揃えるため 2 回歩く
  const visit = (list: any[], key: "snapshotFileId" | "htmlFileId") => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "mcpApp") {
        const fileId = b.props?.[key];
        // shared-blob: は共有の置き場の参照で、手元の素材の id ではない。数えない
        // （共有の blob 化と同じ条件: htmlFileId は source が "html" のときだけ。それ以外は従来どおり数える）
        const isShared = typeof fileId === "string" && fileId.startsWith("shared-blob:") && (key === "snapshotFileId" || b.props?.source === "html");
        if (typeof fileId === "string" && fileId && !isShared) ids.add(fileId);
      }
      if (Array.isArray(b.children)) visit(b.children, key);
    }
  };
  visit(blocks, "snapshotFileId");
  visit(blocks, "htmlFileId");
  // Python ブロックの残した結果（props.output）が指す図。素材を id で参照するだけなので、ここで数えないと未使用扱いになる
  // （shared-blob: は共有の置き場の参照で、手元の素材の id ではない）
  const visitPython = (list: any[]) => {
    for (const b of list ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "python") {
        for (const id of pythonOutputImageIds(b.props?.output)) if (!id.startsWith("shared-blob:")) ids.add(id);
      }
      if (Array.isArray(b.children)) visitPython(b.children);
    }
  };
  visitPython(blocks);
  return ids;
}
