// ──────────────────────────────────────────────
// 共有フォルダ側に既にある「この版が知らない欄」を、再共有・更新で消さないための部品（純関数）
//
// 共有フォルダには 1 件 1 ファイルで { entry（封筒）, body_base64（本文）} を置く。封筒も本文も
// JSON を素通しするので、新しい版のアプリが足した欄はファイルに入ったまま読める。ところが書く側は
// 封筒（再共有）や本文（再共有・他人の写しからの更新）を組み直すので、組み直しに書いていない欄は
// 書くたびに消える。ここでは、共有側に既にあった「知らない欄」を、組み直したものへ写す。
//
// 写すのは共有フォルダ側に既にあったものだけ。手元の文書の知らない欄・2 ページ目以降は、
// 今までどおり共有へ出さない（prepareEntryDoc の withoutUnknownFields）。
// 知っている欄の扱いは変えない（再共有で extra.updatedBy が落ちる等は今のまま）。
// ──────────────────────────────────────────────

import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import type { GraphiumDocument } from "../../lib/document-types";
import { carryUnknownFields } from "../../lib/document-unknown-fields";
import type { BlobRef, SharedEntry, SharedEntryType } from "../../lib/storage/shared";

/**
 * この版のアプリが知っている、封筒の直下の欄。
 * 型に欄を足したら、ここにも足す（足し忘れると型エラーになる）。ここに無い欄が「知らない欄」。
 */
export const KNOWN_ENTRY_KEYS: Record<keyof SharedEntry, true> = {
  id: true,
  type: true,
  author: true,
  created_at: true,
  updated_at: true,
  hash: true,
  prov: true,
  history: true,
  version: true,
  supersedes: true,
  superseded_by: true,
  attestations: true,
  status: true,
  unshared_at: true,
  unshared_by: true,
  extra: true,
};

/** この版のアプリが知っている、封筒の prov の直下の欄（型に欄を足すと型エラーになる） */
export const KNOWN_PROV_KEYS: Record<keyof SharedEntry["prov"], true> = {
  derived_from: true,
  local_origin: true,
};

/**
 * この版のアプリが封筒の extra に書くキー。種別ごとに挙げる（extra は型が無いので手で挙げる）。
 * 種別ごとに分けるのは、ほかの種別でしか書かないキーまで「知っている」に入れると、新しい版が
 * 同じ名前のキーをこの種別に足したとき、再共有で落としてしまうため。
 *
 * extra に新しいキーを書く箇所を足したら、その種別の一覧にも足す。
 * 足し忘れると、そのキーを書かなかった再共有で、前の版の値が「知らない欄」として残る。
 * 番人のテスト（share-keep-unknown-fields.test.ts）が、共有・更新で書かれる extra のキーを照合する。
 */
export const KNOWN_EXTRA_KEYS_BY_TYPE: Record<SharedEntryType, Record<string, true>> = {
  note: {
    title: true,
    noteContexts: true,
    planRow: true,
    adoptedProposals: true,
    blobs: true,
    acceptsUpdates: true,
    bodyHash: true,
    checklist: true,
    updatedBy: true,
  },
  knowledge: {
    title: true,
    wikiKind: true,
    adoptedProposals: true,
    blobs: true,
    bodyHash: true,
  },
  proposal: {
    title: true,
    target: true,
    targetHash: true,
    targetTitle: true,
    message: true,
    baseRef: true,
    blobs: true,
    bodyHash: true,
  },
  "data-manifest": {
    title: true,
    description: true,
    media_type: true,
    mime_type: true,
    original_filename: true,
    blobs: true,
    noteContexts: true,
  },
  reference: {
    title: true,
    url: true,
    domain: true,
    description: true,
    noteContexts: true,
  },
  // 下の 3 つは、同じ id へ封筒を組み直して書く経路が無い（テンプレート・コメントは毎回新しい id、
  // コメントの編集は既存の封筒を広げて書く）。一覧は、経路を足すときのために置いておく
  template: {
    title: true,
    description: true,
    stepCount: true,
    labelCount: true,
    pageTitle: true,
    sourceNote: true,
    blobs: true,
  },
  comment: {
    target: true,
    targetHash: true,
    blockId: true,
    blockText: true,
    parentId: true,
  },
  // 署名: 自分の封筒を更新するのは受領書の取り付けと取り下げだけ（extra を広げて書く）
  signature: {
    target: true,
    targetHash: true,
    targetTitle: true,
    role: true,
    signedAt: true,
    sigHash: true,
    receipt: true,
    withdrawnAt: true,
    blobs: true,
  },
  report: {},
};

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * existing の直下の欄のうち、known に無く、built にも無いものを取り出す。
 * `__proto__` という名前の欄は写さない（素のオブジェクトに書けない）
 */
function pickCarry(
  existing: Record<string, unknown>,
  known: Record<string, true>,
  built: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(existing)) {
    if (hasOwn(known, key) || hasOwn(built, key)) continue;
    if (key === "__proto__") continue;
    out[key] = existing[key];
  }
  return out;
}

/**
 * 組み直した封筒（built）に、共有側に既にあった封筒（existing）の「知らない欄」を写して返す。
 * 対象は、封筒の直下・prov の直下・extra の直下。
 * - built に同じ名前の欄があれば上書きしない（組み直した値が正）
 * - 写した欄は、その階層の既存の欄の後ろに付く
 * - built に extra が無く、写す extra の欄があるときは、写した欄だけの extra を作る
 * - 写すものが無ければ built をそのまま返す（同じ参照）
 */
export function carryUnknownEntryFields(built: SharedEntry, existing: SharedEntry | undefined): SharedEntry {
  if (!isRecord(existing)) return built;
  const builtRecord = built as unknown as Record<string, unknown>;

  const top = pickCarry(existing, KNOWN_ENTRY_KEYS, builtRecord);

  let prov: SharedEntry["prov"] | undefined;
  if (isRecord(existing.prov) && isRecord(built.prov)) {
    const carried = pickCarry(existing.prov, KNOWN_PROV_KEYS, built.prov);
    if (Object.keys(carried).length > 0) prov = { ...built.prov, ...carried };
  }

  let extra: Record<string, unknown> | undefined;
  if (isRecord(existing.extra)) {
    const knownExtra = hasOwn(KNOWN_EXTRA_KEYS_BY_TYPE, built.type) ? KNOWN_EXTRA_KEYS_BY_TYPE[built.type] : {};
    const carried = pickCarry(existing.extra, knownExtra, isRecord(built.extra) ? built.extra : {});
    if (Object.keys(carried).length > 0) extra = { ...(built.extra ?? {}), ...carried };
  }

  if (Object.keys(top).length === 0 && !prov && !extra) return built;
  return {
    ...built,
    ...top,
    ...(prov ? { prov } : {}),
    ...(extra ? { extra } : {}),
  };
}

/**
 * 共有側に既にあった本文（パース済み）から、知らない欄と 2 ページ目以降を entryDoc へ写して返す。
 * 写すのは、共有側の本文の版と entryDoc の版が、どちらも数値で等しいとき。
 * ただし 6 と 7 は同じ形（7 は「v0.195.0 より後に足した形を含む」印で、形は 6 と同じ。lib/document-version.ts）
 * なので、どちらも 6〜7 なら等しいとみなして写し、番号は写したあとの本文から付け直す。
 * それ以外で違うとき（共有側が新しい・古い・版が無い）は entryDoc をそのまま返す
 * （版の違う形の中身を混ぜない。新しい版の番号を古い形の本文に付けない）。
 * 写すものが無ければ同じ参照。パースできなかったときは、呼び出し側が undefined などを渡す
 */
export function carrySharedBodyUnknownFields(entryDoc: GraphiumDocument, existingDoc: unknown): GraphiumDocument {
  if (!isRecord(existingDoc)) return entryDoc;
  const existingVersion = existingDoc.version;
  const builtVersion = (entryDoc as { version?: unknown }).version;
  if (typeof existingVersion !== "number" || typeof builtVersion !== "number") return entryDoc;
  const sameShape =
    existingVersion === builtVersion || (isWritableShapeVersion(existingVersion) && isWritableShapeVersion(builtVersion));
  if (!sameShape) return entryDoc;
  // 形の崩れた文書は混ぜない（直す前と同じく、手元の文書だけで書く）:
  // 手元の文書にページの配列が無い／共有側のページに、オブジェクトでないものが混ざっている
  if (!Array.isArray((entryDoc as { pages?: unknown }).pages)) return entryDoc;
  const existingPages = existingDoc.pages;
  if (existingPages !== undefined && !(Array.isArray(existingPages) && existingPages.every(isRecord))) return entryDoc;
  // 写したあとの本文から番号を付け直す（2 ページ目以降を写すと、そこに 7 の形があることもある）
  return stampDocumentVersion(carryUnknownFields(entryDoc, existingDoc as unknown as GraphiumDocument));
}

/** 6 か 7（同じ形。番号は本文から付ける） */
function isWritableShapeVersion(v: number): boolean {
  return v >= BASE_DOCUMENT_VERSION && v <= MAX_DOCUMENT_VERSION;
}

/**
 * 既存の封筒の extra.blobs のうち、書く本文（bodyJson）がまだ指しているものを、blobs に無い hash だけ
 * 後ろに足して返す。共有側の本文から写したページ・欄が指す blob を、封筒から落とさないために使う
 * （封筒から落ちると、共有をやめるときの掃除が、まだ指されている blob を消しうる）。
 * 本文が指さなくなった blob は足さない（足すと、いつまでも掃除されない）。
 * 形の合わない要素（hash が文字列でない）は無視する。足すものが無ければ blobs をそのまま返す
 */
export function mergeCarriedBlobs(blobs: BlobRef[], existing: SharedEntry | undefined, bodyJson: string): BlobRef[] {
  const raw: unknown = isRecord(existing) && isRecord(existing.extra) ? existing.extra.blobs : undefined;
  if (!Array.isArray(raw)) return blobs;
  const out = [...blobs];
  for (const b of raw) {
    if (!b || typeof b !== "object" || typeof (b as { hash?: unknown }).hash !== "string") continue;
    const hash = (b as BlobRef).hash;
    if (!hash || !bodyJson.includes(hash)) continue;
    if (!out.some((x) => x.hash === hash)) out.push(b as BlobRef);
  }
  return out.length === blobs.length ? blobs : out;
}
