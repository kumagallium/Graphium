// 共有フォルダに置く「ノートへの署名」（段 2）。
//
// 共有フォルダのノートは持ち主しか書き換えない（author-owned。アプリの操作での話で、共有フォルダに
// 書ける人はファイルを直接書き換え・削除できる）。署名は対象の封筒に書き足さず、署名した人
// それぞれの封筒として signatures/ に 1 通ずつ置き、extra.target で対象に結び付ける
// （コメント・提案と同じ方式）。持ち主も相手も同じ操作で署名できる。
//
// 封筒の中身:
//   body  = 段 1 と同じ署名の封筒の文字列（graphium-signature/1。JSON.stringify を 1 回だけ）
//           noteId は対象の共有エントリ id、document は署名した時点の共有ノートの本文
//   extra = SharedSignatureExtra（一覧用の要約。**信じない**。読む側は本文から確かめ直す）
//
// 脅威: 共有フォルダに書ける他人は、signatures/ に任意の JSON を置ける。author.email も自己申告。
// そこで読む側は、extra も author も信じず、次をすべて本文から確かめる:
//   ① 本文の大きさの上限  ② sha256(body) === extra.sigHash  ③ 封筒の形式・noteId === extra.target
//   ④ 封筒の署名者名 === エントリの author.name（両側 trim）  ⑤ 役割の一致
//   ⑥ 封筒の contentHash が document から再計算できる
//   ⑦ 受領書があれば verifyTimeStampResponse(tsr, body のバイト列, [局のルート])  ⑧ 筆跡の上限
// どれか合わなければ「問題あり」にし、証明の時刻は出さない。
// 受領書の付け直し・取り下げのような「書く操作」は、この端末が置いた署名にだけ行う（placed-signatures.ts）。
//
// 約束しないこと: 本人確認（名前は自己申告。共有フォルダに書ける人は名前を名乗れる）。

import type { AuthorIdentity } from "../document-provenance/types";
import type { GraphiumDocument } from "../../lib/document-types";
import {
  LocalFolderSharedProvider,
  newSharedId,
  type SharedEntry,
} from "../../lib/storage/shared";
import { apiBase } from "../../lib/platform";
import { getGeneratorInfo } from "../prov-export/generator-info";
import { sha256HexOfText } from "../version-seal/manifest";
import { defaultPost, type PostJson } from "../version-seal/receipts";
import { MAX_TSR_BYTES, base64ToBytes, verifyTimeStampResponse } from "../version-seal/rfc3161";
import { DEFAULT_TSA_ID, findTsa } from "../version-seal/tsa-registry";
import {
  contentHashOf,
  type SignatureProofResult,
  type SignatureSummary,
} from "../note-signature/signature-actions";
import type { SignatureInk } from "../note-signature/NoteSignaturesPanel";
import {
  SIGNATURE_FORMAT,
  SIGNATURE_ROLES,
  type SignatureManifest,
  type SignatureRole,
} from "../note-signature/types";
import type { InkStroke } from "../ink/ink-model";
import { isPlacedHere, rememberPlacedSignature } from "./placed-signatures";
import { readSharedEntryBodyUncached } from "./shared-library-store";

/** 共有の署名の封筒の extra。一覧用の要約で、検証の根拠にはしない */
export type SharedSignatureExtra = {
  /** 対象の共有エントリ id */
  target: string;
  /**
   * 署名したときの対象エントリの hash。**参考値**（判定には使わない）。
   * 「署名後に変更あり」は、対象の今の本文の contentHash と封筒の contentHash の比較だけで決める
   * （extra は他人が自由に書けるので、hash を同じに見せかけられる）
   */
  targetHash: string;
  targetTitle: string;
  role: SignatureRole;
  signedAt: string;
  /** 封筒の文字列（body）の SHA-256（hex） */
  sigHash: string;
  /** 署名した人の端末で取った時刻証明（RFC 3161）。取れていなければ無い */
  receipt?: { endpoint: string; tsr: string };
  /** 取り下げた時刻。封筒は消さない */
  withdrawnAt?: string;
  /** 署名した時点の本文が指す blob（対象の extra.blobs の写し。blob の後始末が数える） */
  blobs?: unknown[];
};

/** write / read だけを使う（テストと Storybook から差し替えられる） */
export type SharedSignatureProvider = {
  read(id: string): Promise<{ entry: SharedEntry; body: Uint8Array }>;
  write(entry: SharedEntry, content: Uint8Array): Promise<void>;
};

/** 封筒の本文の上限（署名した時点のノート全文を含むので、ノートの上限に合わせて大きめ） */
export const SHARED_SIGNATURE_MAX_BODY_BYTES = 5 * 1024 * 1024;
/** 1 つの対象について読む署名の上限（他人が大量に置いても画面が固まらないように） */
export const SHARED_SIGNATURES_MAX_PER_TARGET = 200;
/** 1 回開くごとに受領書を付け直す署名の上限 */
export const SHARED_SIGNATURE_RETRY_MAX = 5;
/** 受領書（base64）の文字数の上限（MAX_TSR_BYTES の base64 長） */
const MAX_TSR_BASE64_CHARS = Math.ceil((MAX_TSR_BYTES * 4) / 3) + 8;

/** 筆跡の上限（他人が置いたデータを描く前に掛ける） */
export const SIGNATURE_INK_LIMITS = {
  strokes: 300,
  pointsPerStroke: 5000,
  totalPoints: 20000,
  /** 紙の幅・高さの下限と上限（CSS px） */
  paperMin: 40,
  paper: 4000,
  /** 紙の縦横比の上限（長い辺 / 短い辺） */
  aspect: 100,
  /** 点の座標の絶対値 */
  coordinate: 100000,
  /** 線の基準の太さ */
  penWidth: 100,
} as const;

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9\s.,%]+\))$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * 封筒の筆跡を、描いてよい形に整える。上限を超えたもの・形の違うものは null（描かない）。
 * 点の数・線の数・紙の大きさ（下限・上限・縦横比）に上限を掛け、座標や筆圧の異常値は受け付けない。
 */
export function sanitizeSignatureInk(raw: unknown): SignatureInk | null {
  if (!isRecord(raw)) return null;
  const { width, height, strokes } = raw;
  const L = SIGNATURE_INK_LIMITS;
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return null;
  if (width < L.paperMin || height < L.paperMin || width > L.paper || height > L.paper) return null;
  if (Math.max(width, height) / Math.min(width, height) > L.aspect) return null;
  if (!Array.isArray(strokes) || strokes.length > L.strokes) return null;
  const out: InkStroke[] = [];
  let total = 0;
  for (const s of strokes) {
    if (!isRecord(s)) return null;
    const { color, width: w, points } = s;
    if (typeof color !== "string" || color.length > 40 || !COLOR_RE.test(color)) return null;
    if (!isFiniteNumber(w) || w <= 0 || w > L.penWidth) return null;
    if (!Array.isArray(points) || points.length > L.pointsPerStroke) return null;
    total += points.length;
    if (total > L.totalPoints) return null;
    const pts: InkStroke["points"] = [];
    for (const p of points) {
      if (!isRecord(p)) return null;
      const { x, y, p: pr } = p;
      if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(pr)) return null;
      if (Math.abs(x) > L.coordinate || Math.abs(y) > L.coordinate) return null;
      pts.push({ x, y, p: Math.min(1, Math.max(0, pr)) });
    }
    out.push({ color, width: w, points: pts });
  }
  return { strokes: out, width, height };
}

// ── 読む側の検証 ──

export type SharedSignatureProblem =
  | "unreadable"
  | "tampered"
  | "too-large"
  | "hash"
  | "format"
  | "target"
  | "name"
  | "role"
  | "content"
  | "receipt"
  | "ink";

/** 「中身が合わない」ではなく「読めなかった・大きすぎる」だけの理由（信頼できないとは言わない） */
export function isUnreadableProblem(reason: string | undefined): boolean {
  return reason === "unreadable" || reason === "too-large";
}

export type SharedSignatureCheck =
  | { ok: true; manifest: SignatureManifest; ink: SignatureInk; provenAt?: string }
  | { ok: false; reason: SharedSignatureProblem };

/** extra を型に寄せて読む（欠けていても落ちない。信じる材料にはしない） */
export function readSharedSignatureExtra(entry: SharedEntry): Partial<SharedSignatureExtra> {
  const x = entry?.extra;
  if (!isRecord(x)) return {};
  const receipt =
    isRecord(x.receipt) && typeof x.receipt.endpoint === "string" && typeof x.receipt.tsr === "string"
      ? { endpoint: x.receipt.endpoint, tsr: x.receipt.tsr }
      : undefined;
  return {
    ...(typeof x.target === "string" ? { target: x.target } : {}),
    ...(typeof x.targetHash === "string" ? { targetHash: x.targetHash } : {}),
    ...(typeof x.targetTitle === "string" ? { targetTitle: x.targetTitle } : {}),
    ...(SIGNATURE_ROLES.includes(x.role as SignatureRole) ? { role: x.role as SignatureRole } : {}),
    ...(typeof x.signedAt === "string" ? { signedAt: x.signedAt } : {}),
    ...(typeof x.sigHash === "string" ? { sigHash: x.sigHash } : {}),
    ...(receipt ? { receipt } : {}),
    ...(typeof x.withdrawnAt === "string" && x.withdrawnAt ? { withdrawnAt: x.withdrawnAt } : {}),
    ...(Array.isArray(x.blobs) ? { blobs: x.blobs } : {}),
  };
}

/** 署名者名の比較は、両側を trim してから */
const sameName = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && a.trim() !== "" && a.trim() === b.trim();

/**
 * 他人が置いた署名の封筒を、本文から確かめる。extra は「どれと突き合わせるか」にだけ使い、
 * 信じない。受領書の時刻は、ここまで全部通ったときだけ返す。
 *
 * @param verified 共有ストアが「エントリの hash と本文が合う」と確かめたか
 */
export async function checkSharedSignature(
  entry: SharedEntry,
  body: Uint8Array,
  verified = true,
): Promise<SharedSignatureCheck> {
  if (!verified) return { ok: false, reason: "tampered" };
  if (body.byteLength > SHARED_SIGNATURE_MAX_BODY_BYTES) return { ok: false, reason: "too-large" };
  const extra = readSharedSignatureExtra(entry);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return { ok: false, reason: "format" };
  }
  if (!extra.sigHash || (await sha256HexOfText(text)) !== extra.sigHash) {
    return { ok: false, reason: "hash" };
  }
  let manifest: SignatureManifest;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || parsed.format !== SIGNATURE_FORMAT) return { ok: false, reason: "format" };
    manifest = parsed as unknown as SignatureManifest;
  } catch {
    return { ok: false, reason: "format" };
  }
  if (typeof manifest.id !== "string" || !manifest.id || typeof manifest.signedAt !== "string") {
    return { ok: false, reason: "format" };
  }
  if (!extra.target || manifest.noteId !== extra.target) return { ok: false, reason: "target" };
  if (!isRecord(manifest.signer) || !sameName(manifest.signer.name, entry.author?.name)) {
    return { ok: false, reason: "name" };
  }
  if (!SIGNATURE_ROLES.includes(manifest.role) || manifest.role !== extra.role) {
    return { ok: false, reason: "role" };
  }
  // 封筒の contentHash が、封筒の中の本文から計算し直した値と合うこと（「署名後に変更あり」の根拠）
  try {
    if (
      !isRecord(manifest.document) ||
      !Array.isArray((manifest.document as { pages?: unknown }).pages) ||
      typeof manifest.contentHash !== "string" ||
      (await contentHashOf(manifest.document)) !== manifest.contentHash
    ) {
      return { ok: false, reason: "content" };
    }
  } catch {
    return { ok: false, reason: "content" };
  }
  const ink = sanitizeSignatureInk(manifest.ink);
  if (!ink) return { ok: false, reason: "ink" };

  let provenAt: string | undefined;
  if (extra.receipt) {
    const tsa = findTsa(DEFAULT_TSA_ID);
    if (!tsa || extra.receipt.tsr.length > MAX_TSR_BASE64_CHARS) return { ok: false, reason: "receipt" };
    try {
      const v = await verifyTimeStampResponse(base64ToBytes(extra.receipt.tsr), body, [tsa.rootPem]);
      if (!v.ok || !v.genTime) return { ok: false, reason: "receipt" };
      provenAt = v.genTime.toISOString();
    } catch {
      return { ok: false, reason: "receipt" };
    }
  }
  return { ok: true, manifest, ink, ...(provenAt ? { provenAt } : {}) };
}

export type SharedSignatureBodyReader = (
  entry: SharedEntry,
) => Promise<{ body: Uint8Array; verified: boolean }>;

/**
 * 検証結果の要約。**document を持たない**（キャッシュに全文を溜めないため）。
 * 「署名した時点の内容を開く」ときだけ、封筒を読み直して検証し直す。
 */
export type SharedSignatureDigest =
  | {
      ok: true;
      manifestId: string;
      signedAt: string;
      contentHash: string;
      ink: SignatureInk;
      provenAt?: string;
    }
  | { ok: false; reason: SharedSignatureProblem };

// 同じ版の同じ封筒を何度も検証し直さない（SHA-256・受領書の検証・全文のハッシュは軽くない）。
// 結果は「エントリの id・hash と本文」だけで決まるので、id|hash|verified をキーに小さく覚える
const CHECK_CACHE_MAX = 200;
const digestCache = new Map<string, Promise<SharedSignatureDigest>>();

/** テスト用: 検証の控えを忘れる */
export function __resetSharedSignatureCacheForTest(): void {
  digestCache.clear();
  triedThisSession.clear();
}

/** テスト用: 控えの数 */
export function __sharedSignatureCacheSizeForTest(): number {
  return digestCache.size;
}

async function digestOf(entry: SharedEntry, body: Uint8Array, verified: boolean): Promise<SharedSignatureDigest> {
  let check: SharedSignatureCheck;
  try {
    check = await checkSharedSignature(entry, body, verified);
  } catch {
    return { ok: false, reason: "format" };
  }
  if (!check.ok) return check;
  return {
    ok: true,
    manifestId: check.manifest.id,
    signedAt: check.manifest.signedAt,
    contentHash: check.manifest.contentHash,
    ink: check.ink,
    ...(check.provenAt ? { provenAt: check.provenAt } : {}),
  };
}

/** 封筒を読んで検証する（結果の要約だけを覚える）。読めなければ unreadable */
export async function loadSharedSignatureDigest(
  entry: SharedEntry,
  read: SharedSignatureBodyReader = readSharedEntryBodyUncached,
): Promise<SharedSignatureDigest> {
  let content: { body: Uint8Array; verified: boolean };
  try {
    content = await read(entry);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  const key = `${entry.id}|${entry.hash}|${content.verified}`;
  let hit = digestCache.get(key);
  if (!hit) {
    hit = digestOf(entry, content.body, content.verified);
    digestCache.set(key, hit);
    if (digestCache.size > CHECK_CACHE_MAX) {
      const oldest = digestCache.keys().next().value;
      if (oldest !== undefined) digestCache.delete(oldest);
    }
  }
  return hit;
}

/** 対象に付いた署名の封筒だけを取り出す（本文は読まない。署名した順。壊れた欄は飛ばす／空として扱う） */
export function signatureEntriesFor(
  targetId: string,
  entries: readonly SharedEntry[],
): SharedEntry[] {
  if (!targetId) return [];
  const created = (e: SharedEntry): string => (typeof e.created_at === "string" ? e.created_at : "");
  return entries
    .filter(
      (e) =>
        isRecord(e) &&
        typeof e.id === "string" &&
        e.type === "signature" &&
        readSharedSignatureExtra(e).target === targetId,
    )
    .sort((a, b) => created(a).localeCompare(created(b)) || a.id.localeCompare(b.id));
}

/** 表示に使う文字列の長さを抑える（他人が置いた値） */
const clip = (s: string | undefined, max: number): string => (typeof s === "string" ? s : "").slice(0, max);

export interface SummarizeSharedOptions {
  target: SharedEntry;
  entries: readonly SharedEntry[];
  /** 今の共有ノートの本文（「署名後に変更あり」の判定用。読めなければ判定しない） */
  currentDoc?: GraphiumDocument | null;
  /** 自分（取り下げを出せる相手の判定）。未登録なら null */
  identity?: AuthorIdentity | null;
  read?: SharedSignatureBodyReader;
}

/**
 * 共有フォルダの署名を、一覧に出す形にする（検証つき）。
 * 上限（200 件）で切るときは、この端末が置いたものを先に読み、残りは署名した順。切った数は omitted。
 * 1 件の例外で全体は落とさない（その 1 件を「問題あり」にする）。
 */
export async function summarizeSharedSignatures(
  opts: SummarizeSharedOptions,
): Promise<{ summaries: SignatureSummary[]; inks: Record<string, SignatureInk | null>; omitted: number }> {
  const { target, identity } = opts;
  const found = signatureEntriesFor(target.id, opts.entries);
  if (found.length === 0) return { summaries: [], inks: {}, omitted: 0 };
  // この端末が置いたものを先に（安定ソートなので、それぞれの中は署名した順のまま）
  const ordered = [...found.filter((e) => isPlacedHere(e.id)), ...found.filter((e) => !isPlacedHere(e.id))];
  const picked = ordered.slice(0, SHARED_SIGNATURES_MAX_PER_TARGET);
  const omitted = ordered.length - picked.length;
  let currentContentHash: string | null = null;
  if (opts.currentDoc) {
    try {
      currentContentHash = await contentHashOf(opts.currentDoc);
    } catch {
      currentContentHash = null;
    }
  }
  const summaries: SignatureSummary[] = [];
  const inks: Record<string, SignatureInk | null> = {};
  for (const entry of picked) {
    try {
      const extra = readSharedSignatureExtra(entry);
      const digest = await loadSharedSignatureDigest(entry, opts.read);
      const withdrawnAt = extra.withdrawnAt ? clip(extra.withdrawnAt, 64) : undefined;
      const mine = !!identity?.email && entry.author?.email === identity.email;
      const base = {
        noteId: target.id,
        signerName: clip(entry.author?.name, 80),
        role: extra.role ?? ("witness" as SignatureRole),
        signedAt: clip(extra.signedAt, 64),
        sigHash: clip(extra.sigHash, 64),
        ...(withdrawnAt ? { withdrawnAt } : {}),
        origin: "shared" as const,
        entryId: entry.id,
        mine,
        canWithdraw: mine && !withdrawnAt,
        pending: false,
      };
      if (!digest.ok) {
        // 問題ありの行は、時刻の証明も「署名後の変更」も出さない
        summaries.push({
          ...base,
          id: entry.id,
          contentHash: "",
          changed: false,
          problem: true,
          problemReason: digest.reason,
        });
        inks[entry.id] = null;
        continue;
      }
      // 署名後に変更あり: 対象の今の本文と、封筒の本文のハッシュだけで決める
      // （extra.targetHash は他人が自由に書けるので使わない）
      const changed = currentContentHash !== null && currentContentHash !== digest.contentHash;
      summaries.push({
        ...base,
        id: entry.id,
        dedupeId: digest.manifestId,
        signedAt: clip(digest.signedAt, 64),
        contentHash: digest.contentHash,
        changed,
        problem: false,
        // 受領書が付いていなければ、この端末が置いたものだけ、次に開いたとき付け直す
        pending: !digest.provenAt && !extra.receipt && isPlacedHere(entry.id),
        ...(digest.provenAt ? { provenAt: digest.provenAt } : {}),
      });
      inks[entry.id] = digest.ink;
    } catch (e) {
      console.error("共有の署名の読み込みに失敗（この 1 件だけ問題あり）:", e);
      summaries.push({
        noteId: target.id,
        signerName: "",
        role: "witness",
        signedAt: "",
        sigHash: "",
        origin: "shared",
        entryId: typeof entry.id === "string" ? entry.id : "",
        id: typeof entry.id === "string" ? entry.id : "",
        contentHash: "",
        changed: false,
        problem: true,
        problemReason: "format",
        pending: false,
      });
    }
  }
  summaries.sort((a, b) => a.signedAt.localeCompare(b.signedAt));
  return { summaries, inks, omitted };
}

/**
 * 封筒の中の「署名した時点の本文」を返す。キャッシュには持たないので、開くたびに封筒を読み直して
 * 検証し直す（通らなければ null）。
 */
export async function loadSignedDocument(
  entry: SharedEntry,
  read: SharedSignatureBodyReader = readSharedEntryBodyUncached,
): Promise<GraphiumDocument | null> {
  try {
    const { body, verified } = await read(entry);
    const check = await checkSharedSignature(entry, body, verified);
    return check.ok ? check.manifest.document : null;
  } catch {
    return null;
  }
}

// ── 書く側（署名・受領書の取り付け・取り下げ） ──

export type SharedSignatureResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

function providerFor(
  root: string,
  author: AuthorIdentity,
  override?: SharedSignatureProvider,
): SharedSignatureProvider {
  return override ?? new LocalFolderSharedProvider(root, { email: author.email });
}

/** identity 未登録では共有ストレージに書けない（author-owned の前提が立たない） */
function assertIdentity(author: AuthorIdentity | null | undefined): string | null {
  if (!author || !author.email || !author.email.trim() || !author.name || !author.name.trim()) {
    return "Author identity is not configured. Set your name and email in Settings → Shared storage.";
  }
  return null;
}

const toError = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface SignSharedInput {
  root: string;
  /** 署名する人（設定の「あなたの名前」）。封筒の署名者名にもこの名前を使う */
  author: AuthorIdentity;
  /** 署名する対象の共有エントリ（署名時の hash・題・blob を控える） */
  target: SharedEntry;
  /** 署名した時点の共有ノートの本文（封筒に入れる） */
  doc: GraphiumDocument;
  title: string;
  role: SignatureRole;
  strokes: readonly InkStroke[];
  inkSize: { width: number; height: number };
  /** 手元で署名した同じ署名を共有にも置くとき、その署名の id と時刻を引き継ぐ */
  manifestId?: string;
  signedAt?: string;
  post?: PostJson;
  now?: () => Date;
  __provider?: SharedSignatureProvider;
}

/** 共有ノートに署名する（封筒を置き、署名した人の端末で時刻証明を取る） */
export async function signSharedEntry(
  input: SignSharedInput,
): Promise<SharedSignatureResult<{ entry: SharedEntry; proof: SignatureProofResult }>> {
  const identityError = assertIdentity(input.author);
  if (identityError) return { ok: false, error: identityError };
  if (input.target.type === "signature" || input.target.type === "comment") {
    return { ok: false, error: "This entry cannot be signed." };
  }
  try {
    const now = (input.now ?? (() => new Date()))().toISOString();
    const contentHash = await contentHashOf(input.doc);
    const manifest: SignatureManifest = {
      format: SIGNATURE_FORMAT,
      id: input.manifestId ?? crypto.randomUUID(),
      noteId: input.target.id,
      title: input.title,
      signedAt: input.signedAt ?? now,
      signer: { name: input.author.name.trim() },
      role: input.role,
      contentHash,
      document: input.doc,
      ink: {
        strokes: input.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })),
        width: input.inkSize.width,
        height: input.inkSize.height,
      },
      generator: getGeneratorInfo(),
    };
    // JSON.stringify は 1 回だけ。この文字列をそのまま body にし、ハッシュする
    const text = JSON.stringify(manifest);
    const body = new TextEncoder().encode(text);
    if (body.byteLength > SHARED_SIGNATURE_MAX_BODY_BYTES) {
      return { ok: false, error: "The note is too large to sign in the shared folder." };
    }
    // 署名した時点の本文が指す画像（blob）。後始末（共有解除の GC）が数えられるよう、対象の写しを載せる
    const targetBlobs = isRecord(input.target.extra) && Array.isArray(input.target.extra.blobs)
      ? input.target.extra.blobs
      : undefined;
    const extra: SharedSignatureExtra = {
      target: input.target.id,
      targetHash: input.target.hash,
      targetTitle: input.title,
      role: input.role,
      signedAt: manifest.signedAt,
      sigHash: await sha256HexOfText(text),
      ...(targetBlobs && targetBlobs.length > 0 ? { blobs: targetBlobs } : {}),
    };
    const entry: SharedEntry = {
      id: newSharedId(),
      type: "signature",
      author: input.author,
      created_at: now,
      updated_at: now,
      hash: "", // provider.write が再計算する
      prov: { derived_from: [input.target.id] },
      extra: extra as unknown as Record<string, unknown>,
    };
    const provider = providerFor(input.root, input.author, input.__provider);
    await provider.write(entry, body);
    // この端末が置いた署名として覚える（受領書の付け直しは、これに載っているものだけ）
    rememberPlacedSignature(entry.id);
    const proof = await attachSharedSignatureProof({
      root: input.root,
      author: input.author,
      id: entry.id,
      post: input.post,
      now: input.now,
      __provider: input.__provider,
    });
    return { ok: true, entry, proof };
  } catch (e) {
    return { ok: false, error: toError(e) };
  }
}

/**
 * 自分の封筒を 1 欄だけ変えて書く。書く直前に最新を読み直してから変え、書いたあとに読み戻して
 * 変えた欄が残っているかを確かめる（他の更新と重なって消えていたら、読み直して 1 回やり直す）。
 * 受領書の付与が withdrawnAt を消さない・取り下げが receipt を消さないための作法。
 */
async function updateOwnEntryField(
  provider: SharedSignatureProvider,
  id: string,
  myEmail: string,
  change: (extra: Record<string, unknown>) => Record<string, unknown>,
  applied: (extra: Record<string, unknown>) => boolean,
  now: () => Date,
): Promise<SharedSignatureResult<{ entry: SharedEntry }>> {
  let last: SharedEntry | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { entry, body } = await provider.read(id);
    if (entry.type !== "signature") return { ok: false, error: `Not a signature entry: ${id}` };
    if (entry.author?.email !== myEmail) return { ok: false, error: "You can only change your own signature." };
    const extra = isRecord(entry.extra) ? entry.extra : {};
    if (applied(extra)) return { ok: true, entry };
    await provider.write(
      { ...entry, updated_at: now().toISOString(), hash: "", extra: change(extra) },
      body,
    );
    const back = await provider.read(id);
    last = back.entry;
    if (applied(isRecord(back.entry.extra) ? back.entry.extra : {})) return { ok: true, entry: back.entry };
  }
  return { ok: false, error: `The update to ${last?.id ?? id} was overwritten by another change. Try again.` };
}

export interface AttachSharedProofInput {
  root: string;
  author: AuthorIdentity;
  /** 署名の封筒（共有エントリ）の id。この端末が置いた自分の署名だけ */
  id: string;
  post?: PostJson;
  now?: () => Date;
  __provider?: SharedSignatureProvider;
}

/**
 * 自分の署名に受領書（RFC 3161）を付けて、封筒の extra.receipt に入れる。
 * 段 1 の attachSignatureProof と同じ流れ・同じ検証。検証を通らない受領書は置かない。
 * 取れなかったときは受領書なしのまま（次に開いたとき付け直す）。
 *
 * この端末が置いた署名にだけ動く（author.email は自己申告で、他人が自分のメールを名乗って置いた
 * エントリのために、外へ送ったり共有フォルダへ書いたりしない）。送る前に封筒を完全に検証する。
 */
export async function attachSharedSignatureProof(
  input: AttachSharedProofInput,
): Promise<SignatureProofResult> {
  const tsa = findTsa(DEFAULT_TSA_ID);
  if (!tsa) return { status: "unsupported" };
  if (!isPlacedHere(input.id)) return { status: "pending", message: "Not placed from this device" };
  const provider = providerFor(input.root, input.author, input.__provider);
  const now = input.now ?? (() => new Date());
  let existing: { entry: SharedEntry; body: Uint8Array };
  try {
    existing = await provider.read(input.id);
  } catch (e) {
    return { status: "pending", message: toError(e) };
  }
  const { entry, body } = existing;
  const extra = readSharedSignatureExtra(entry);
  if (entry.type !== "signature" || entry.author?.email !== input.author.email) {
    return { status: "pending", message: "Not your signature" };
  }
  // 封筒を完全に検証する（受領書だけは、これから付けるので外して見る）
  const withoutReceipt: SharedEntry = {
    ...entry,
    extra: { ...(isRecord(entry.extra) ? entry.extra : {}), receipt: undefined },
  };
  const check = await checkSharedSignature(withoutReceipt, body, true);
  if (!check.ok) return { status: "pending", message: `The signature envelope is not valid (${check.reason})` };
  if (extra.receipt) {
    try {
      const v = await verifyTimeStampResponse(base64ToBytes(extra.receipt.tsr), body, [tsa.rootPem]);
      if (v.ok && v.genTime) return { status: "confirmed", genTime: v.genTime };
    } catch {
      // 壊れた受領書は取り直す
    }
  }
  let res: { status: number; json: unknown };
  try {
    res = await (input.post ?? defaultPost)(`${apiBase()}/seal/rfc3161`, {
      hash: extra.sigHash,
      tsa: tsa.id,
    });
  } catch (e) {
    return { status: "pending", message: toError(e) };
  }
  // ルートが無い（Web 版の静的配信など）なら、この環境では付けられない
  if (res.status === 404 || res.status === 405) return { status: "unsupported" };
  const json = res.json as { tsr?: unknown; message?: unknown } | null;
  if (res.status !== 200 || typeof json?.tsr !== "string") {
    return {
      status: "pending",
      message: typeof json?.message === "string" ? json.message : `HTTP ${res.status}`,
    };
  }
  if (json.tsr.length > MAX_TSR_BASE64_CHARS) {
    return { status: "pending", message: "The receipt is too large" };
  }
  const tsr = json.tsr;
  let verified: Awaited<ReturnType<typeof verifyTimeStampResponse>>;
  try {
    verified = await verifyTimeStampResponse(base64ToBytes(tsr), body, [tsa.rootPem]);
  } catch (e) {
    return { status: "pending", message: toError(e) };
  }
  if (!verified.ok || !verified.genTime) {
    // 検証できない受領書は置かない
    return { status: "pending", message: verified.message ?? "The receipt could not be verified" };
  }
  try {
    // 通信している間に取り下げられていても消さない: 書く直前に読み直して receipt の 1 欄だけ変える
    const written = await updateOwnEntryField(
      provider,
      input.id,
      input.author.email,
      (x) => ({ ...x, receipt: { endpoint: tsa.url, tsr } }),
      (x) => isRecord(x.receipt) && x.receipt.tsr === tsr,
      now,
    );
    if (!written.ok) return { status: "pending", message: written.error };
  } catch (e) {
    return { status: "pending", message: toError(e) };
  }
  return { status: "confirmed", genTime: verified.genTime };
}

// このセッションにもう試した署名。同じ署名を何度も叩かない（段 1 の triedThisSession と同じ考え方）
const triedThisSession = new Set<string>();

/**
 * この端末が置いた自分の署名で、受領書の無いものに受領書を付け直す。通知は出さない。
 * 何か変わったら true。1 回に最大 5 件。他人の署名・取り下げ済みの署名・この端末が置いていない署名
 * （author.email が同じでも）には触らない。
 */
export async function retrySharedSignatureProofs(input: {
  root: string;
  author: AuthorIdentity;
  targetId: string;
  entries: readonly SharedEntry[];
  post?: PostJson;
  now?: () => Date;
  __provider?: SharedSignatureProvider;
}): Promise<boolean> {
  if (assertIdentity(input.author)) return false;
  let changed = false;
  let tried = 0;
  for (const e of signatureEntriesFor(input.targetId, input.entries)) {
    if (tried >= SHARED_SIGNATURE_RETRY_MAX) break;
    if (!isPlacedHere(e.id) || e.author?.email !== input.author.email) continue;
    const extra = readSharedSignatureExtra(e);
    if (extra.withdrawnAt || extra.receipt) continue;
    if (triedThisSession.has(e.id)) continue;
    triedThisSession.add(e.id);
    tried++;
    try {
      const res = await attachSharedSignatureProof({ ...input, id: e.id });
      if (res.status === "confirmed") changed = true;
    } catch (err) {
      console.error("共有の署名の時刻証明の付け直しに失敗:", err);
    }
  }
  return changed;
}

/**
 * 自分の署名を取り下げる（extra.withdrawnAt を入れる更新。封筒は消さない）。
 * アプリの操作では他人の署名は取り下げられない（共有フォルダに書ける人がファイルを直接書き換えることは
 * 防げない）。書く直前に最新を読み直し、withdrawnAt の 1 欄だけ変える（受領書を消さない）。
 */
export async function withdrawSharedSignature(input: {
  root: string;
  author: AuthorIdentity;
  id: string;
  now?: () => Date;
  __provider?: SharedSignatureProvider;
}): Promise<SharedSignatureResult> {
  const identityError = assertIdentity(input.author);
  if (identityError) return { ok: false, error: identityError };
  try {
    const provider = providerFor(input.root, input.author, input.__provider);
    const now = input.now ?? (() => new Date());
    const stamp = now().toISOString();
    const res = await updateOwnEntryField(
      provider,
      input.id,
      input.author.email,
      (x) => ({ ...x, withdrawnAt: stamp }),
      (x) => typeof x.withdrawnAt === "string" && x.withdrawnAt !== "",
      now,
    );
    return res.ok ? { ok: true } : res;
  } catch (e) {
    return { ok: false, error: toError(e) };
  }
}
