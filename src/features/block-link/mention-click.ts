// @メンション（青文字の @ラベル）をクリックしたときの「行き先の解決」と「ピークへの振り分け」。
//
// メインエディタ（note-app）とサイドピーク（index-table/side-peek）は同じクリックを
// それぞれ別に実装していて、片方だけ直す移植漏れを繰り返していた。サイドピークでは
// データ素材（data: = .txt / .csv / .dat）と画像（image:）が開かず、表の中の @素材 が
// 同じ表の別リンク（ノート）へ飛んでいた。解決と振り分けをここに集め、どちらの
// エディタも同じ関数を通す。

import { isTrashedMedia } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import {
  buildUrlPeekEntry,
  type MediaIndex,
  type MediaIndexEntry,
} from "../asset-browser/media-index";
import { parseExternalSource } from "../network-graph/external-source";
import { MENTIONABLE_ASSET_TYPES, resolveMentionTargetFromLinks } from "./mention-menu";
import { isSafeStorageId } from "../../lib/storage/safe-id";
import type { MaterialFocus } from "../asset-browser/pdf-quote-anchor";
import { normalizeNfc } from "../../lib/normalize-text";
import { isWikiMentionOf } from "./wiki-mention-label";

/** リンク記録のうち、解決に使う部分だけ */
type LinkLike = {
  sourceBlockId: string;
  targetNoteId?: string;
  type?: string;
  /** 表のセルに入れた @リンクの行（mention-insert.ts の recordMentionLink が控える） */
  sourceRowIdentity?: string;
  /** 出典つきナレッジページの引用から作ったリンクに控えた、資料の一節 */
  targetQuote?: string;
};

/** 素材一覧の要素のうち、解決に使う部分だけ */
type AssetLike = Pick<MediaIndexEntry, "fileId" | "name" | "type" | "deletedAt" | "archivedAt">;

/** クリックされた @メンションの文脈 */
export type MentionAt = {
  /** 先頭の @ を除いた表示テキスト */
  mentionText: string;
  /** メンションが属するブロック ID（DOM の data-id）。表ならその表ブロック */
  blockId: string | null;
  /** 表のセル内か（表は 1 ブロックに全セルのメンションのリンクが並ぶ） */
  inTableCell: boolean;
  /** 表のセル内なら、その行の tableRowIdentity（先頭セルの印）。未採番の行・表の外は null */
  rowIdentity: string | null;
};

/**
 * クリックされた要素が @メンション（エディタ内の青文字 `@ラベル`）なら、その文脈を返す。
 * 見出しへの参照（`@#`）とエディタ外の青文字は null。
 *
 * 青文字の内側に別のスタイルの span が重なることがあり、そのときクリックの target は
 * 内側の span になる。表の先頭列は保存のたびに行の同一性（tableRowIdentity）が
 * 付くので必ずこうなる — target 自身だけを見ていた頃は、先頭列の @メンションが
 * どの表でも押せなかった。外側の青文字まで遡って見る。
 */
export function readMentionAt(el: HTMLElement): MentionAt | null {
  const span = el.closest<HTMLElement>('[data-style-type="textColor"][data-value="blue"]');
  if (!span || !span.closest(".bn-editor")) return null;
  const text = span.textContent?.trim();
  if (!text || !text.startsWith("@") || text.startsWith("@#")) return null;
  const row = span.closest("tr");
  return {
    mentionText: text.slice(1),
    blockId: span.closest("[data-id]")?.getAttribute("data-id") ?? null,
    inTableCell: span.closest("td, th") !== null,
    rowIdentity:
      row?.cells[0]?.querySelector("[data-row-identity]")?.getAttribute("data-row-identity") ?? null,
  };
}

/**
 * 表のセルのメンションで使うリンクを選ぶ。その行に紐づけたリンクを先に並べ、
 * 別の行に紐づいたリンクは外す。行の記録が無いリンク（これより前に作ったもの）は
 * どの行からも候補に残す — 従来どおりブロック単位で解決できるように。
 */
function linksForRow<T extends LinkLike>(links: ReadonlyArray<T>, rowIdentity: string | null): T[] {
  const own = rowIdentity ? links.filter((l) => l.sourceRowIdentity === rowIdentity) : [];
  const unbound = links.filter((l) => !l.sourceRowIdentity);
  return [...own, ...unbound];
}

/**
 * 素材名に一致する素材の外部ソース ID（"data:<fileId>" 等）をすべて返す。
 * macOS のファイル名は NFD で来ることがあるため NFC にそろえて比べる。
 * 装置の出力（data.txt 等）は同名の別ファイルが普通にあるので、1 件に決め打ちしない。
 * ゴミ箱でないものがあればそれだけを返し、無ければゴミ箱のものを返す。
 */
export function assetIdsForName(
  media: ReadonlyArray<AssetLike> | null | undefined,
  name: string,
): string[] {
  if (!media) return [];
  const nfc = normalizeNfc(name);
  const named = media.filter((m) => MENTIONABLE_ASSET_TYPES.includes(m.type) && normalizeNfc(m.name) === nfc);
  const alive = named.filter((m) => !isTrashedMedia(m));
  return (alive.length > 0 ? alive : named)
    .map((m) => `${m.type}:${m.fileId}`);
}

/**
 * タイトルからノート・知見を逆引きする（リンク記録の無い旧データや手で打った @タイトル 向け）。
 * インデックスに無ければファイル一覧、最後に 🤖 を剥がした知見タイトルで探す。
 */
export function findNoteByTitle(
  title: string,
  noteIndex: GraphiumIndex | null | undefined,
  files?: ReadonlyArray<{ id: string; name: string }>,
): { noteId: string; isWiki: boolean } | null {
  const found = noteIndex?.notes.find((n) => n.title === title);
  if (found) return { noteId: found.noteId, isWiki: found.source === "ai" };
  const file = files?.find((f) => f.name.replace(/\.(graphium|provnote)\.json$/, "") === title);
  if (file) return { noteId: file.id, isWiki: false };
  const cleanName = title.replace(/^🤖\s*/, "");
  const wikiEntry = noteIndex?.notes.find(
    (n) => n.source === "ai" && (n.title === title || n.title === cleanName || isWikiMentionOf(title, n.title)),
  );
  if (wikiEntry) return { noteId: wikiEntry.noteId, isWiki: true };
  return null;
}

export type MentionClickInput = MentionAt & {
  /** そのエディタの linkStore.getAllLinks() */
  links: ReadonlyArray<LinkLike>;
  noteIndex: GraphiumIndex | null | undefined;
  /** 素材一覧（mediaIndex.media） */
  media: ReadonlyArray<AssetLike> | null | undefined;
  /** ノートのファイル一覧（タイトル逆引きの予備。持っていない画面では省略） */
  files?: ReadonlyArray<{ id: string; name: string }>;
  /** このノートが @ で引用した素材の fileId。リンク記録の無い同名素材を選ぶ決め手 */
  citedAssetFileIds?: readonly string[];
  /** 知見の派生元（wikiMeta.derivedFromNotes）。どれにも一致しない引用文の行き先 */
  derivedFromNotes?: readonly string[];
};

/**
 * クリックされた @ラベル の行き先を、ピークにそのまま渡せる ID で返す。
 *   - ノートの素 ID / "wiki:<id>"（知見）
 *   - 外部ソース ID（"data:<fileId>" / "pdf:<fileId>" / "url:<url>" など）
 * 解決できなければ null。
 */
export function resolveMentionClickTarget(input: MentionClickInput): string | null {
  const { mentionText, media } = input;

  // 1) 挿入時に記録したリンク。同名のノート・素材があっても厳密な ID に届く。
  //    表のセルは行で絞る（同じ表に同じラベルが並んでも、その行のリンクが採られる）
  const links = input.inTableCell ? linksForRow(input.links, input.rowIdentity) : input.links;
  const fromLinks = resolveMentionTargetFromLinks(
    input.blockId,
    mentionText,
    links,
    input.noteIndex,
    (name) => assetIdsForName(media, name),
    { inTableCell: input.inTableCell },
  );
  if (fromLinks) {
    if (parseExternalSource(fromLinks.noteId)) return fromLinks.noteId;
    // リンク先 id はそのままノートの読み書きに使われる。他人のノートをフォークして持ち込まれた
    // 細工（`../` や絶対パス）は行き先にしない（下のタイトル・素材名の逆引きへ進む）
    if (isSafeStorageId(fromLinks.noteId)) {
      return fromLinks.isWiki ? `wiki:${fromLinks.noteId}` : fromLinks.noteId;
    }
  }

  // 2) タイトルの逆引き
  const note = findNoteByTitle(mentionText, input.noteIndex, input.files);
  if (note) return note.isWiki ? `wiki:${note.noteId}` : note.noteId;

  // 3) 素材名の逆引き（リンク記録の無い @素材名）。同名が複数あれば、このノートが
  //    引用した素材を優先する
  const assetIds = assetIdsForName(media, mentionText);
  if (assetIds.length > 0) {
    const cited = input.citedAssetFileIds ?? [];
    return (
      assetIds.find((id) => cited.includes(parseExternalSource(id)?.key ?? "")) ?? assetIds[0]
    );
  }

  // 4) 知見の引用文（ノートにも素材にも一致しない）→ 派生元の文書・PDF。
  //    再生成で改名された旧タイトルの引用や、文書から抜いた引用文はここで源泉へ橋渡しする
  for (const sourceId of input.derivedFromNotes ?? []) {
    const ext = parseExternalSource(sourceId);
    if (
      (ext?.kind === "document" || ext?.kind === "pdf") &&
      media?.some((m) => m.fileId === ext.key)
    ) {
      return sourceId;
    }
  }
  return null;
}

/**
 * クリックした @資料 のリンク記録に一節が控えてあれば、PDF をその一節の位置で開くための focus を返す。
 * トピック・問答・要約の本文の引用（`[[source:<id>|<一節>]]`）から作ったリンクだけが一節を持つ。
 * PDF 以外の行き先・一節の無いリンクは undefined（今までどおり素材を頭から開く）。
 */
export function mentionClickFocus(
  input: Pick<MentionClickInput, "blockId" | "links">,
  targetId: string,
): MaterialFocus | undefined {
  if (!input.blockId || parseExternalSource(targetId)?.kind !== "pdf") return undefined;
  const quote = input.links.find(
    (l) => l.sourceBlockId === input.blockId && l.targetNoteId === targetId && l.targetQuote,
  )?.targetQuote;
  if (!quote) return undefined;
  return { key: `mention:${input.blockId}:${Date.now()}`, quote: { exact: quote.replace(/\s+/g, " ").trim() } };
}

export type PeekOpeners = {
  /** ノート・知見（"wiki:<id>"）をピークで開く */
  openNote: (peekId: string) => void;
  /** 素材（PDF・文書・データ・画像・URL）をピークで開く。素材ピークの無い画面では省略。
   *  focus は PDF を開いたときに見せる場所（引用の一節） */
  openMaterial?: (entry: MediaIndexEntry, focus?: MaterialFocus) => void;
  /** openMaterial が無い画面での URL の開き先（外部ブラウザ等）。省略時は開かない */
  openUrlFallback?: (url: string) => void;
  /** メモ（memo:<captureId>）を開く */
  openMemo?: (captureId: string) => void;
};

/**
 * 行き先 ID（ノートの素 ID / wiki: / 外部ソース ID）をピークへ振り分ける。開けたら true。
 * chat: / shared: のように開ける実体の無い ID と、素材一覧に無い素材は false（何もしない）。
 */
export function openPeekTarget(
  id: string,
  mediaIndex: MediaIndex | null | undefined,
  openers: PeekOpeners,
  /** PDF を開いたときに見せる場所（mentionClickFocus） */
  focus?: MaterialFocus,
): boolean {
  const ext = parseExternalSource(id);
  if (!ext) {
    openers.openNote(id);
    return true;
  }
  switch (ext.kind) {
    case "url":
      if (openers.openMaterial) {
        // 素材の一覧から @リンクで入れた URL 系の素材（リンクした素材を含む）は、鍵が URL ではなく fileId。
        // URL で引くと見つからず、URL を取りに行く画面（http(s) 以外は失敗）が開いてしまう。fileId で引く
        const byFileId = mediaIndex?.media.find((m) => m.type === "url" && m.fileId === ext.key);
        openers.openMaterial(byFileId ?? buildUrlPeekEntry(ext.key, mediaIndex ?? null));
        return true;
      }
      if (openers.openUrlFallback) {
        openers.openUrlFallback(ext.key);
        return true;
      }
      return false;
    case "pdf":
    case "document":
    case "conversation":
    case "data":
    case "image": {
      const entry = mediaIndex?.media.find((m) => m.fileId === ext.key);
      if (!entry || !openers.openMaterial) return false;
      if (ext.kind === "pdf" && focus) openers.openMaterial(entry, focus);
      else openers.openMaterial(entry);
      return true;
    }
    case "memo":
      if (!openers.openMemo) return false;
      openers.openMemo(ext.key);
      return true;
    default:
      // chat: は元チャットへの参照キーを持たず、shared: は引用カード側の導線で開く
      return false;
  }
}
