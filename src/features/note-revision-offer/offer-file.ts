// ノートの改訂の案（MCP の propose_note_revision が置き、アプリが見せて取り込む）の置き方。
// MCP とアプリの両方が使う。React に依存しない。
//
// なぜ「案」にするか:
//   MCP がノートのファイルを直接書き換えると、Graphium が起動中は開いているエディタの自動保存が
//   上書きし返す（set_source_date が起動中を断るのはこのため）。また、取り込んだページに仕込まれた
//   指示で外の AI がノートを書き換えることも起きうる。そこで MCP は案を受け取り待ちに置くだけにし、
//   ノートが変わるのは、利用者がアプリで差分を見て「取り込む」を押したときだけにする。
//
// 置き場所: appdata/note-revision-offer-<id>.json（1 つの案が 1 つのファイル）。
// Tauri・sidecar の既存の readAppData / listAppDataKeys / deleteAppData で読めるので、Rust に口を足さない。
//
// 中身: 案を作った時点のノート（base）と、直しを当てた後のノート（proposed）の題と 1 ページ目のブロック。
// アプリは base・いまのノート・proposed の 3 者で比べる（proposal-diff）。案を置いた後に利用者が
// 書き足したところは「手元だけの変更」として残り、案の側の変更だけが取り込みの候補になる。

import { sanitizeOfferText } from "../material-offer/offer-file";

/** 一覧を取る prefix（キーの頭） */
export const REVISION_OFFER_PREFIX = "note-revision-offer-";

/** 選ばないまま、この日数が過ぎた案は消す */
export const REVISION_OFFER_EXPIRE_DAYS = 14;
/** 待っていられる案の数（溜まり続けないように。超えたら MCP が断る） */
export const REVISION_OFFER_MAX_PENDING = 50;
/** 1 つのノートに待っていられる案の数（1 つのノートへの案で全体の枠を埋めさせない） */
export const REVISION_OFFER_MAX_PER_NOTE = 5;
/** 1 つの案のファイルの大きさの上限（文字数）。ノート 2 枚ぶんを持つので、ふつうのノートの数倍まで */
export const REVISION_OFFER_MAX_CHARS = 2 * 1024 * 1024;
/** ブロックの入れ子の深さと数の上限（読むときの再帰で固まらないように） */
const MAX_BLOCK_DEPTH = 40;
const MAX_BLOCKS = 20_000;
/** ブロックの id の形（BlockNote の uuid）。CSS のセレクタや検索に入るので、この形だけを通す */
export const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export type RevisionOfferPage = {
  title: string;
  /** 1 ページ目のブロック（BlockNote の形） */
  blocks: unknown[];
};

export type RevisionOfferSummary = {
  replaced: number;
  inserted: number;
  deleted: number;
  titleChanged: boolean;
};

/** 案が足すブロックの中の「@題」が指すノート（参考文献の一覧の行） */
export type RevisionOfferLink = { blockId: string; noteId: string };
const MAX_OFFER_LINKS = 200;

export type NoteRevisionOffer = {
  version: 1;
  id: string;
  noteId: string;
  /** 案を出したアプリの名前（画面の「どこから」） */
  client: string;
  /** 案を書いたモデル（AI が名乗ったときだけ） */
  model?: string;
  /** 直した理由（AI が添えたときだけ。画面にそのまま出すので短く） */
  reason?: string;
  offeredAt: string;
  base: RevisionOfferPage;
  proposed: RevisionOfferPage;
  summary: RevisionOfferSummary;
  /** 取り込んだときに記録するつながり（無い案もある） */
  links?: RevisionOfferLink[];
};

export function revisionOfferKey(id: string): string {
  return `${REVISION_OFFER_PREFIX}${id}`;
}

/** listAppDataKeys(REVISION_OFFER_PREFIX) の結果から id だけを取り出す */
export function revisionOfferIdsFromKeys(keys: string[]): string[] {
  return keys
    .filter((k) => k.startsWith(REVISION_OFFER_PREFIX))
    .map((k) => k.slice(REVISION_OFFER_PREFIX.length))
    .filter((id) => /^[A-Za-z0-9-]{1,100}$/.test(id));
}

/** 期限切れか（offeredAt が読めないものも切れた扱いにして片付ける） */
export function isRevisionOfferExpired(offer: Pick<NoteRevisionOffer, "offeredAt">, now: number = Date.now()): boolean {
  const t = Date.parse(offer.offeredAt);
  if (!Number.isFinite(t)) return true;
  return now - t > REVISION_OFFER_EXPIRE_DAYS * 24 * 60 * 60 * 1000;
}

/** 画面に出す文から、制御文字と書式文字（RTL の上書き・ゼロ幅など）を落とす。素材の案内と同じ規則 */
export const sanitizeRevisionText = sanitizeOfferText;

/**
 * ブロックの木が読める形か。ブロックはオブジェクトで、uuid の形の id を持つものだけ
 * （差分と取り込みが id で対応付け、id は CSS のセレクタにも入るため）。深さと数にも上限を置く
 */
function blocksAreSafe(blocks: unknown[]): boolean {
  let count = 0;
  const walk = (list: unknown[], depth: number): boolean => {
    if (depth > MAX_BLOCK_DEPTH) return false;
    for (const b of list) {
      count += 1;
      if (count > MAX_BLOCKS) return false;
      if (!b || typeof b !== "object" || Array.isArray(b)) return false;
      const block = b as { id?: unknown; children?: unknown };
      if (typeof block.id !== "string" || !BLOCK_ID_PATTERN.test(block.id)) return false;
      if (block.children !== undefined) {
        if (!Array.isArray(block.children)) return false;
        if (!walk(block.children, depth + 1)) return false;
      }
    }
    return true;
  };
  return walk(blocks, 0);
}

/** 媒体のブロック（画像・動画・音声・ファイル・PDF） */
const OFFER_MEDIA_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);
/** 案が新しく持ち込んでよい媒体の参照（MCP が書く形だけ。素材 id は uuid の文字だけ） */
const OFFER_NEW_MEDIA_URL = /^file-media:\/\/[A-Za-z0-9_-]{1,100}$/;

function mediaUrls(blocks: unknown[]): string[] {
  const out: string[] = [];
  const walk = (list: unknown[]) => {
    for (const raw of list) {
      const b = raw as Record<string, any>;
      if (OFFER_MEDIA_TYPES.has(b?.type)) out.push(typeof b.props?.url === "string" ? b.props.url : "");
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/**
 * 案が、元のノートに無い媒体の参照を持ち込んでいないか。
 * appdata は MCP 以外も書けるので、外の URL の画像（開くたびに外へ通信する）を案に混ぜられる。
 * 元のノートにあった参照と、MCP が書く file-media://<素材 id> だけを通す（差分の表示では url を出さないため、ここで止める）
 */
export function offerBringsForeignMedia(base: RevisionOfferPage, proposed: RevisionOfferPage): boolean {
  const known = new Set(mediaUrls(base.blocks));
  return mediaUrls(proposed.blocks).some((url) => url !== "" && !known.has(url) && !OFFER_NEW_MEDIA_URL.test(url));
}

function readPage(raw: unknown): RevisionOfferPage | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.title !== "string" || p.title.length > 500) return null;
  if (!Array.isArray(p.blocks) || !blocksAreSafe(p.blocks)) return null;
  return { title: p.title, blocks: p.blocks };
}

/** 読んだ JSON が、このアプリより新しい形の案か（古いアプリは消さずに残す） */
export function isNewerRevisionOffer(raw: unknown): boolean {
  const v = (raw as { version?: unknown } | null)?.version;
  return typeof v === "number" && v > 1;
}

/** 案の宛先のノート id だけを読む（ほかのノート宛ての案を、中身を持たずに覚えるため） */
export function revisionOfferNoteId(raw: unknown): string | null {
  const n = (raw as { noteId?: unknown } | null)?.noteId;
  return typeof n === "string" && n.length > 0 && n.length <= 200 ? n : null;
}

/** 形の合わないつながりだけを捨てる（つながりが無くても、題から開けるので、案ごと断らない） */
function readLinks(raw: unknown): RevisionOfferLink[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OFFER_LINKS).flatMap((l: any) =>
    typeof l?.blockId === "string" && BLOCK_ID_PATTERN.test(l.blockId) && typeof l.noteId === "string" && l.noteId.length > 0 && l.noteId.length <= 200
      ? [{ blockId: l.blockId, noteId: l.noteId }]
      : [],
  );
}

function readCount(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10_000 ? v : null;
}

/**
 * 読んだ JSON が案の形か（壊れた・古い形・あり得ない値のものは null）。
 * appdata は MCP 以外も書けるので、ここでも長さ・日時・形を確かめる
 */
export function parseNoteRevisionOffer(raw: unknown, now: number = Date.now()): NoteRevisionOffer | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (m.version !== 1) return null;
  const str = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
  if (!str(m.id, 100) || !str(m.noteId, 200) || !str(m.client, 60) || !str(m.offeredAt, 40)) return null;
  if (!/^[A-Za-z0-9-]{1,100}$/.test(m.id as string)) return null;
  if (m.model !== undefined && !str(m.model, 120)) return null;
  if (m.reason !== undefined && !str(m.reason, 500)) return null;
  // 先の日時は期限切れにならないので受け付けない（時計のずれは 1 日まで許す）
  const t = Date.parse(m.offeredAt as string);
  if (!Number.isFinite(t) || t > now + 24 * 60 * 60 * 1000) return null;
  const base = readPage(m.base);
  const proposed = readPage(m.proposed);
  if (!base || !proposed) return null;
  if (offerBringsForeignMedia(base, proposed)) return null;
  const s = (m.summary ?? {}) as Record<string, unknown>;
  const replaced = readCount(s.replaced);
  const inserted = readCount(s.inserted);
  const deleted = readCount(s.deleted);
  if (replaced === null || inserted === null || deleted === null || typeof s.titleChanged !== "boolean") return null;
  const links = readLinks(m.links);
  return {
    version: 1,
    id: m.id as string,
    noteId: m.noteId as string,
    client: sanitizeRevisionText(m.client as string),
    ...(m.model !== undefined ? { model: sanitizeRevisionText(m.model as string) } : {}),
    ...(m.reason !== undefined ? { reason: sanitizeRevisionText(m.reason as string) } : {}),
    offeredAt: m.offeredAt as string,
    base,
    proposed,
    summary: { replaced, inserted, deleted, titleChanged: s.titleChanged },
    ...(links.length ? { links } : {}),
  };
}

/** 版の記録に出す「誰が書いた案か」（例: "Claude / claude-opus-5-5"） */
export function revisionOfferAgentLabel(offer: Pick<NoteRevisionOffer, "client" | "model">): string {
  return offer.model ? `${offer.client} / ${offer.model}` : offer.client;
}
