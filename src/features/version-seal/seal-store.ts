// 版の封印の保存と、アプリ内での検証。
//
// appData のキー（`:` を使わない。listAppDataKeys / deleteAppData の規則にも収まる）:
//   seal-<snapshotId>                 → 封印ファイルの文字列（正本。パースし直して書き戻さない）
//   seal-receipt-<snapshotId>-<n>     → 時刻証明の受領書（base64）
// 版のメタ（snapshot-index:<noteId>）には要約（SnapshotSeal）だけを足す。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import {
  listSnapshots,
  loadSnapshot,
  loadSnapshotFile,
  updateSnapshotMeta,
} from "../version-snapshots/snapshot-store";
import { repairDocumentShape } from "../../lib/document-shape";
import type { SnapshotMeta } from "../version-snapshots/types";
import {
  buildSealManifest,
  collectBlockMediaNames,
  collectSealMediaRefs,
  hashSealMedia,
  parseSealManifest,
  sha256HexOfBytes,
  sha256HexOfText,
  SEAL_MEDIA_MAX_BYTES,
  type MediaInfoLookup,
  type ReadMediaForSeal,
} from "./manifest";
import type { SealAuthor, SealManifest, SnapshotSeal } from "./types";

export const sealKey = (snapshotId: string) => `seal-${snapshotId}`;
export const receiptKey = (snapshotId: string, n: number) => `seal-receipt-${snapshotId}-${n}`;

/** 封印できない版を封印しようとしたとき */
export class NotSealableError extends Error {
  constructor(reason: "not_found" | "auto_snapshot" | "no_document" | "unsupported") {
    super(`この版は封印できません（${reason}）`);
    this.name = "NotSealableError";
    this.reason = reason;
  }
  reason: "not_found" | "auto_snapshot" | "no_document" | "unsupported";
}

/** 封印できる版か（人が残した版だけ。AI が自動で残した版は対象外） */
export function isSealable(meta: SnapshotMeta): boolean {
  return meta.origin === undefined;
}

/** プロバイダの素材読み出しを封印用の形に包む */
export function makeMediaReader(provider: StorageProvider): ReadMediaForSeal {
  return async (fileId, maxBytes) => {
    if (provider.readMediaBytes) {
      const bytes = await provider.readMediaBytes(fileId, maxBytes);
      if (bytes) return { bytes };
    }
    // 原文テキスト（URL の Reader 抽出結果など）はバイナリと別チャネルに置かれている
    if (provider.loadMediaText) {
      const text = await provider.loadMediaText(fileId);
      if (typeof text === "string") {
        const bytes = new TextEncoder().encode(text);
        return bytes.byteLength > maxBytes ? { tooLarge: true } : { bytes };
      }
    }
    // readMediaBytes は上限超えでも未存在でも undefined なので、ここでは区別できない。
    // 上限超えかどうかは呼び出し側が上限なしで読み直さずに「読めなかった」とする
    return null;
  };
}

export interface SealSnapshotOptions {
  noteId: string;
  snapshotId: string;
  author: SealAuthor | null;
  /** 生成の版（渡したときだけ記録に入る） */
  generator?: { appVersion: string; projectionVersion: number };
  /** 素材の名前・MIME を引く（素材インデックス）。無ければ名前なしで入れる */
  lookupMedia?: MediaInfoLookup;
  /** テスト用 */
  readMedia?: ReadMediaForSeal;
  now?: () => Date;
  maxMediaBytes?: number;
}

export type SealSnapshotResult =
  | { status: "sealed"; meta: SnapshotMeta; manifest: SealManifest }
  | { status: "already_sealed"; meta: SnapshotMeta };

/** 版の封印のうち、通し番号が最後のもの（連鎖の直前） */
function lastSealed(metas: SnapshotMeta[]): SnapshotMeta | undefined {
  const sealed = metas
    .filter((m) => m.seal)
    .sort((a, b) => a.seal!.sealIndex - b.seal!.sealIndex);
  return sealed[sealed.length - 1];
}

/**
 * 版を封印する。
 * 1) 版の全文と素材のハッシュから封印ファイルを作る
 * 2) ノートの書き込みの列（ロック）の中で、まだ封印されていないことと連鎖を確かめ直してから、
 *    封印ファイル → 版のメタの順に書く（メタだけ進んで封印ファイルが無い、という状態を作らない。
 *    同じ版を同時に封印しても、負けた側が勝った側の封印ファイルを上書きしない）
 * 時刻証明は別の段（受領書の追加）で行う。封印そのものはオフラインでも成立させる。
 */
export async function sealSnapshot(
  provider: StorageProvider,
  opts: SealSnapshotOptions,
): Promise<SealSnapshotResult> {
  if (!provider.readAppData || !provider.writeAppData) throw new NotSealableError("unsupported");
  const metas = await listSnapshots(provider, opts.noteId);
  const meta = metas.find((m) => m.id === opts.snapshotId);
  if (!meta) throw new NotSealableError("not_found");
  if (meta.seal) return { status: "already_sealed", meta };
  if (!isSealable(meta)) throw new NotSealableError("auto_snapshot");
  // 固定するのは版のファイルそのまま（整えた写しを証拠にしない）
  const doc = await loadSnapshotFile(provider, meta.id);
  if (!doc) throw new NotSealableError("no_document");

  const extract = (url: string) => provider.extractFileId(url);
  const refs = collectSealMediaRefs(doc, extract);
  const blockNames = collectBlockMediaNames(doc, extract);
  const lookup: MediaInfoLookup = (fileId) => {
    const info = opts.lookupMedia?.(fileId);
    const name = info?.name ?? blockNames.get(fileId);
    return info || name ? { ...info, ...(name ? { name } : {}) } : undefined;
  };
  const media = await hashSealMedia(
    refs,
    opts.readMedia ?? makeMediaReader(provider),
    lookup,
    opts.maxMediaBytes ?? SEAL_MEDIA_MAX_BYTES,
  );

  const sealedAt = (opts.now?.() ?? new Date()).toISOString();
  // 連鎖の番号はメタを書く直前に決め直す（並んだ封印が同じ番号を取らないように）
  const prev = lastSealed(metas);
  const sealIndex = (prev?.seal?.sealIndex ?? 0) + 1;
  const { text, sealHash, manifest } = await buildSealManifest({
    noteId: opts.noteId,
    snapshotId: meta.id,
    version: meta.version,
    label: meta.label,
    snapshotSavedAt: meta.savedAt,
    sealedAt,
    sealIndex,
    prevSealHash: prev?.seal?.sealHash ?? null,
    author: opts.author,
    generator: opts.generator,
    document: doc,
    media,
  });

  const writeAppData = provider.writeAppData;
  const seal: SnapshotSeal = { sealedAt, sealHash, sealIndex, receipts: [] };
  let conflict = false;
  const updated = await updateSnapshotMeta(
    provider,
    opts.noteId,
    meta.id,
    (m, all) => {
      if (m.seal) return null;
      // 待っている間に別の封印が進んでいたら、連鎖が食い違うのでやり直してもらう
      const latest = lastSealed(all);
      if ((latest?.seal?.sealHash ?? null) !== (prev?.seal?.sealHash ?? null)) {
        conflict = true;
        return null;
      }
      return { ...m, seal };
    },
    () => writeAppData(sealKey(meta.id), text),
  );
  if (!updated) throw new NotSealableError("not_found");
  if (conflict) throw new Error("ほかの封印と重なりました。もう一度お試しください");
  if (!updated.seal || updated.seal.sealHash !== sealHash) {
    return { status: "already_sealed", meta: updated };
  }
  return { status: "sealed", meta: updated, manifest };
}

/** 保存済みの封印ファイルの文字列（無ければ null） */
export async function loadSealText(
  provider: StorageProvider,
  snapshotId: string,
): Promise<string | null> {
  const raw = await provider.readAppData?.(sealKey(snapshotId));
  return typeof raw === "string" ? raw : null;
}

export type MediaCheck = {
  fileId: string;
  name?: string;
  /** same: 今の素材と封印時の中身が同じ / changed: 変わった / missing: 読めない / skipped: 封印時にハッシュを取れなかった */
  status: "same" | "changed" | "missing" | "skipped";
};

/**
 * 版のファイルの本文と、封印に入っている固定時の文書の照合結果。
 * same: 同じ / changed: 違う・版のファイルが読めない / unverifiable: 封印に文書が無く比べられない
 */
export type BodyCheck = "same" | "changed" | "unverifiable";

/** 封印に入っている固定時の文書（無い・形が違うときは null） */
function sealedDocumentOf(manifest: SealManifest | null): GraphiumDocument | null {
  const doc = manifest?.document as GraphiumDocument | null | undefined;
  return doc && typeof doc === "object" && Array.isArray(doc.pages) ? doc : null;
}

/**
 * 画面に出す版・戻す版が固定した中身のままかを見る。版のファイルだけが書き換わると
 * 封印ファイルのハッシュは合ったままになるため。比べ方は封印ファイルを作るときと同じ
 * （JSON.stringify した文字列の SHA-256）
 */
async function checkSealedBody(
  provider: StorageProvider,
  snapshotId: string,
  manifest: SealManifest | null,
): Promise<BodyCheck> {
  const sealed = sealedDocumentOf(manifest);
  if (!sealed) return "unverifiable";
  let current: GraphiumDocument | null;
  try {
    current = await loadSnapshotFile(provider, snapshotId);
  } catch {
    current = null;
  }
  if (!current) return "changed";
  const [a, b] = await Promise.all([
    sha256HexOfText(JSON.stringify(current)),
    sha256HexOfText(JSON.stringify(sealed)),
  ]);
  return a === b ? "same" : "changed";
}

/**
 * 版の全文を読む。封印した版は、封印に入っている固定時の文書を正本にする
 * （版のファイルが書き換わっていても固定した中身が出る）。
 * 封印側を使うのは、版のメタの sealHash と封印ファイルが合うときだけ
 * （封印ファイルだけが書き換わった場合に、その中身を出さないため）。
 * それ以外（封印が無い・読めない・合わない・文書が無い）は版のファイルを使う
 */
export async function loadSnapshotPreferringSeal(
  provider: StorageProvider,
  snapshotId: string,
): Promise<GraphiumDocument | null> {
  let sealed: GraphiumDocument | null = null;
  try {
    const text = await loadSealText(provider, snapshotId);
    const manifest = text === null ? null : parseSealManifest(text);
    if (text !== null && manifest?.snapshotId === snapshotId) {
      const meta = (await listSnapshots(provider, manifest.noteId)).find((m) => m.id === snapshotId);
      if (meta?.seal && (await sha256HexOfText(text)) === meta.seal.sealHash) {
        sealed = sealedDocumentOf(manifest);
      }
    }
  } catch {
    sealed = null;
  }
  // 固定した文書も整えない生の形なので、画面に出す写しはノートの読み込みと同じ整えに通す
  return sealed
    ? (repairDocumentShape(structuredClone(sealed) as any) as unknown as GraphiumDocument)
    : loadSnapshot(provider, snapshotId);
}

export interface LocalSealCheck {
  /** 封印ファイルが見つかったか */
  found: boolean;
  /** 封印ファイルの SHA-256 がメタの sealHash と一致するか */
  manifestIntact: boolean;
  /** 封印ファイルの中身（形式が正しいときだけ） */
  manifest: SealManifest | null;
  /** 版のファイルの本文が固定時の文書と同じか */
  body: BodyCheck;
  media: MediaCheck[];
}

/** 1 つの封印をアプリ内で照合する（時刻証明の照合は受領書の側で行う） */
export async function checkSealLocally(
  provider: StorageProvider,
  meta: SnapshotMeta,
  readMedia: ReadMediaForSeal = makeMediaReader(provider),
): Promise<LocalSealCheck> {
  if (!meta.seal) return { found: false, manifestIntact: false, manifest: null, body: "unverifiable", media: [] };
  const text = await loadSealText(provider, meta.id);
  if (text === null) return { found: false, manifestIntact: false, manifest: null, body: "unverifiable", media: [] };
  const manifestIntact = (await sha256HexOfText(text)) === meta.seal.sealHash;
  const manifest = parseSealManifest(text);
  const media: MediaCheck[] = [];
  for (const m of manifest?.media ?? []) {
    if (!m.sha256) {
      media.push({ fileId: m.fileId, name: m.name, status: "skipped" });
      continue;
    }
    let res: Awaited<ReturnType<ReadMediaForSeal>> = null;
    try {
      res = await readMedia(m.fileId, Number.MAX_SAFE_INTEGER);
    } catch {
      res = null;
    }
    if (!res || !("bytes" in res)) {
      media.push({ fileId: m.fileId, name: m.name, status: "missing" });
      continue;
    }
    const now = `sha256:${await sha256HexOfBytes(res.bytes)}`;
    media.push({ fileId: m.fileId, name: m.name, status: now === m.sha256 ? "same" : "changed" });
  }
  const body = await checkSealedBody(provider, meta.id, manifest);
  return { found: true, manifestIntact, manifest, body, media };
}

export type ChainProblem =
  /** 封印ファイルが見つからない */
  | { kind: "missing_file"; sealIndex: number; snapshotId: string }
  /** 封印ファイルの中身がメタのハッシュと合わない */
  | { kind: "tampered"; sealIndex: number; snapshotId: string }
  /** 通し番号に抜けがある（間の封印が消された） */
  | { kind: "gap"; afterIndex: number; beforeIndex: number }
  /** 直前の封印のハッシュと、次の封印が覚えているハッシュが合わない */
  | { kind: "link_mismatch"; sealIndex: number };

/**
 * ノートの封印の連鎖を確かめる。
 * いちばん新しい封印を消された場合は分からない（後ろに証人がいないため）。
 */
export async function checkSealChain(
  provider: StorageProvider,
  noteId: string,
): Promise<{ count: number; problems: ChainProblem[] }> {
  const sealed = (await listSnapshots(provider, noteId))
    .filter((m) => m.seal)
    .sort((a, b) => a.seal!.sealIndex - b.seal!.sealIndex);
  const problems: ChainProblem[] = [];
  let prevIndex = 0;
  let prevHash: string | null = null;
  for (const m of sealed) {
    const s = m.seal!;
    if (s.sealIndex !== prevIndex + 1) {
      problems.push({ kind: "gap", afterIndex: prevIndex, beforeIndex: s.sealIndex });
    }
    const text = await loadSealText(provider, m.id);
    if (text === null) {
      problems.push({ kind: "missing_file", sealIndex: s.sealIndex, snapshotId: m.id });
    } else {
      if ((await sha256HexOfText(text)) !== s.sealHash) {
        problems.push({ kind: "tampered", sealIndex: s.sealIndex, snapshotId: m.id });
      }
      const manifest = parseSealManifest(text);
      // 抜けの直後は直前のハッシュを知らないので、つながりの照合はしない
      if (manifest && s.sealIndex === prevIndex + 1 && manifest.prevSealHash !== prevHash) {
        problems.push({ kind: "link_mismatch", sealIndex: s.sealIndex });
      }
    }
    prevIndex = s.sealIndex;
    prevHash = s.sealHash;
  }
  return { count: sealed.length, problems };
}
