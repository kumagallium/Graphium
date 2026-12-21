// 署名の実行・時刻証明の取り付け・一覧の要約。画面側で動く。
//
// 署名 = ①版を残す → ②封筒を作って保存 → ③RFC 3161 の受領書を付ける、の順。
// ①③が失敗しても署名は成立させる（版は無し・受領書は確定待ちとして残し、あとで付け直す）。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { apiBase } from "../../lib/platform";
import { t } from "../../i18n";
import { computePageHash } from "../document-provenance/diff";
import type { InkStroke } from "../ink/ink-model";
import { getGeneratorInfo } from "../prov-export/generator-info";
import { takeSnapshot } from "../version-snapshots/snapshot-store";
import { sha256HexOfText } from "../version-seal/manifest";
import { defaultPost, isBackedOff, loadReceiptBytes, type PostJson } from "../version-seal/receipts";
import { base64ToBytes, verifyTimeStampResponse } from "../version-seal/rfc3161";
import { DEFAULT_TSA_ID, findTsa } from "../version-seal/tsa-registry";
import {
  addSignature,
  listSignatures,
  loadSignatureText,
  signatureReceiptKey,
  supportsSignatures,
  updateSignatureRecord,
} from "./signature-store";
import {
  SIGNATURE_FORMAT,
  type SignatureManifest,
  type SignatureRecord,
  type SignatureRole,
} from "./types";

export type SignatureProofResult =
  | { status: "confirmed"; genTime: Date }
  | { status: "pending"; message: string }
  /** この環境（sidecar の無い Web 版など）では送れない */
  | { status: "unsupported" };

export type SignNoteResult =
  | { status: "signed"; record: SignatureRecord; proof: SignatureProofResult }
  /** この保存先は署名を置けない */
  | { status: "unsupported" };

export interface SignNoteInput {
  noteId: string;
  doc: GraphiumDocument;
  title: string;
  role: SignatureRole;
  signerName: string;
  strokes: readonly InkStroke[];
  inkSize: { width: number; height: number };
}

interface ProofOpts {
  post?: PostJson;
  now?: () => Date;
}

/** 内容のハッシュ（版と同じ計算） */
export async function contentHashOf(doc: GraphiumDocument): Promise<string> {
  const page = doc.pages[0];
  return page ? computePageHash(page) : "";
}

/** 版のラベル（例「署名: 山田（確認者）」） */
export function signatureLabel(name: string, role: SignatureRole): string {
  return t("signature.snapshotLabel", { name, role: t(`signature.role.${role}`) });
}

/** ノートに署名する */
export async function signNote(
  provider: StorageProvider,
  input: SignNoteInput,
  opts: ProofOpts = {},
): Promise<SignNoteResult> {
  if (!supportsSignatures(provider)) return { status: "unsupported" };
  const name = input.signerName.trim();
  const id = crypto.randomUUID();
  const now = opts.now ?? (() => new Date());

  // ① 版を残す（同じ中身の版があっても force で必ず新しく残し、その id を記録に入れる）。
  // 残せなくても署名は成立させる
  let snapshotId: string | undefined;
  try {
    const res = await takeSnapshot(
      provider,
      input.noteId,
      input.doc,
      signatureLabel(name, input.role),
      undefined,
      true,
    );
    snapshotId = res.meta.id;
  } catch (e) {
    console.error("署名に添える版を残せませんでした:", e);
  }

  // ② 封筒（JSON.stringify は 1 回だけ。この文字列をそのまま保存・ハッシュする）
  const contentHash = await contentHashOf(input.doc);
  const manifest: SignatureManifest = {
    format: SIGNATURE_FORMAT,
    id,
    noteId: input.noteId,
    title: input.title,
    signedAt: now().toISOString(),
    signer: { name },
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
  const text = JSON.stringify(manifest);
  const sigHash = await sha256HexOfText(text);
  const record: SignatureRecord = {
    id,
    noteId: input.noteId,
    signedAt: manifest.signedAt,
    signerName: name,
    role: input.role,
    contentHash,
    sigHash,
    ...(snapshotId ? { snapshotId } : {}),
  };
  await addSignature(provider, record, text);

  // ③ 時刻証明
  const proof = await attachSignatureProof(provider, record.noteId, id, opts);
  const latest = (await listSignatures(provider, record.noteId)).find((r) => r.id === id);
  return { status: "signed", record: latest ?? record, proof };
}

/** 署名に RFC 3161 の受領書を付ける。既に確定していれば何もしない */
export async function attachSignatureProof(
  provider: StorageProvider,
  noteId: string,
  id: string,
  opts: ProofOpts = {},
): Promise<SignatureProofResult> {
  if (!provider.writeAppData) return { status: "unsupported" };
  const tsa = findTsa(DEFAULT_TSA_ID);
  if (!tsa) return { status: "unsupported" };
  const record = (await listSignatures(provider, noteId)).find((r) => r.id === id);
  if (!record) return { status: "pending", message: "署名の記録が見つかりません" };
  const text = await loadSignatureText(provider, id);
  const nowIso = () => (opts.now?.() ?? new Date()).toISOString();

  const markPending = async (message: string): Promise<SignatureProofResult> => {
    await updateSignatureRecord(provider, noteId, id, (r) => ({
      ...r,
      receipt: {
        endpoint: tsa.url,
        status: "pending",
        updatedAt: nowIso(),
        failures: (r.receipt?.failures ?? 0) + 1,
      },
    }));
    return { status: "pending", message };
  };

  if (text === null) return markPending("署名の封筒が見つかりません");
  const data = new TextEncoder().encode(text);

  // 確定済みなら、保存済みの受領書を確かめ直して返す
  if (record.receipt?.status === "confirmed") {
    const bytes = await loadReceiptBytes(provider, signatureReceiptKey(id));
    if (bytes) {
      const v = await verifyTimeStampResponse(bytes, data, [tsa.rootPem]);
      if (v.ok && v.genTime) return { status: "confirmed", genTime: v.genTime };
    }
  }

  let res: { status: number; json: unknown };
  try {
    res = await (opts.post ?? defaultPost)(`${apiBase()}/seal/rfc3161`, {
      hash: record.sigHash,
      tsa: tsa.id,
    });
  } catch (e) {
    return markPending(e instanceof Error ? e.message : String(e));
  }
  // ルートが無い（Web 版の静的配信など）なら、この環境では付けられない
  if (res.status === 404 || res.status === 405) return { status: "unsupported" };
  const body = res.json as { tsr?: unknown; message?: unknown } | null;
  if (res.status !== 200 || typeof body?.tsr !== "string") {
    return markPending(typeof body?.message === "string" ? body.message : `HTTP ${res.status}`);
  }
  let verified: Awaited<ReturnType<typeof verifyTimeStampResponse>>;
  try {
    verified = await verifyTimeStampResponse(base64ToBytes(body.tsr), data, [tsa.rootPem]);
  } catch (e) {
    return markPending(e instanceof Error ? e.message : String(e));
  }
  if (!verified.ok || !verified.genTime) {
    // 検証できない受領書は保存しない
    return markPending(verified.message ?? "受領書を検証できませんでした");
  }
  await provider.writeAppData(signatureReceiptKey(id), body.tsr);
  await updateSignatureRecord(provider, noteId, id, (r) => ({
    ...r,
    receipt: { endpoint: tsa.url, status: "confirmed", updatedAt: nowIso() },
  }));
  return { status: "confirmed", genTime: verified.genTime };
}

/** 一覧に出す署名ごとの状態 */
export interface SignatureSummary extends SignatureRecord {
  /** 署名したときの内容と、今の内容が違う */
  changed: boolean;
  /** 受領書を封筒の文字列で検証できたときの時刻（ISO） */
  provenAt?: string;
  /** 封筒が無い・sigHash が合わない */
  problem: boolean;
  /** 時刻証明が確定待ち */
  pending: boolean;
  /** 段 2: どこの署名か（省略は端末の署名）。共有フォルダの署名は封筒から検証した結果 */
  origin?: "local" | "shared";
  /** 共有の署名: 共有エントリ（封筒）の id */
  entryId?: string;
  /** 共有の署名: 封筒の中の署名の id。端末の署名と同じ署名かの照合に使う */
  dedupeId?: string;
  /** 共有の署名: 自分のメールアドレスで置かれたもの（自己申告。取り下げの対象の判定に使う） */
  mine?: boolean;
  /** 取り下げを出してよいか（省略は出す）。共有では自分の署名だけ true */
  canWithdraw?: boolean;
  /** 問題ありの理由（共有の署名） */
  problemReason?: string;
  /** 共有済みのノートなのに、この署名は共有先に出ていない */
  notOnShared?: boolean;
}

/** 署名の記録に、今の内容との差・時刻証明・封筒の整合の状態を付けて返す */
export async function summarizeSignatures(
  provider: StorageProvider,
  noteId: string,
  currentDoc: GraphiumDocument | null,
): Promise<SignatureSummary[]> {
  const records = await listSignatures(provider, noteId);
  if (records.length === 0) return [];
  const currentHash = currentDoc ? await contentHashOf(currentDoc) : null;
  const tsa = findTsa(DEFAULT_TSA_ID);
  const out: SignatureSummary[] = [];
  for (const record of records) {
    const text = await loadSignatureText(provider, record.id);
    const problem = text === null || (await sha256HexOfText(text)) !== record.sigHash;
    let provenAt: string | undefined;
    // 封筒が合わなければ、受領書の時刻も信じない
    if (!problem && record.receipt?.status === "confirmed" && tsa) {
      const bytes = await loadReceiptBytes(provider, signatureReceiptKey(record.id));
      if (bytes) {
        try {
          const v = await verifyTimeStampResponse(bytes, new TextEncoder().encode(text!), [tsa.rootPem]);
          if (v.ok && v.genTime) provenAt = v.genTime.toISOString();
        } catch {
          // 壊れた受領書は時刻に数えない
        }
      }
    }
    out.push({
      ...record,
      changed: currentHash !== null && currentHash !== record.contentHash,
      ...(provenAt ? { provenAt } : {}),
      problem,
      pending: !provenAt && record.receipt?.status === "pending",
    });
  }
  return out;
}

// このセッション（ページを開いている間）にもう試した署名。同じ署名を何度も叩かない
const triedThisSession = new Set<string>();

/** テスト用: 試した記録を忘れる */
export function __resetSignatureRetryForTest() {
  triedThisSession.clear();
}

/**
 * 確定待ち（と、まだ受領書の無い）署名の時刻証明を付け直す。通知は出さない。
 * 失敗が 5 回続いた署名は 7 日に 1 回へ控える（isBackedOff と同じ考え方）。
 * 何か変わったら true。
 */
export async function retryPendingSignatureProofs(
  provider: StorageProvider,
  noteId: string,
  opts: ProofOpts = {},
): Promise<boolean> {
  if (!supportsSignatures(provider)) return false;
  const records = await listSignatures(provider, noteId);
  let changed = false;
  for (const r of records) {
    if (r.withdrawnAt || r.receipt?.status === "confirmed") continue;
    if (triedThisSession.has(r.id)) continue;
    if (
      r.receipt &&
      isBackedOff(
        {
          kind: "rfc3161",
          endpoint: r.receipt.endpoint,
          status: "pending",
          receiptKey: "",
          updatedAt: r.receipt.updatedAt,
          failures: r.receipt.failures,
        },
        opts.now?.(),
      )
    ) {
      continue;
    }
    triedThisSession.add(r.id);
    try {
      const res = await attachSignatureProof(provider, noteId, r.id, opts);
      if (res.status !== "unsupported") changed = true;
    } catch (e) {
      console.error("署名の時刻証明の付け直しに失敗:", e);
    }
  }
  return changed;
}

/** 封筒から手書きの筆跡を読む（一覧に絵を出すため。読めなければ null） */
export async function loadSignatureInk(
  provider: StorageProvider,
  id: string,
): Promise<SignatureManifest["ink"] | null> {
  const text = await loadSignatureText(provider, id);
  if (text === null) return null;
  try {
    const m = JSON.parse(text) as Partial<SignatureManifest> | null;
    if (m?.format !== SIGNATURE_FORMAT || !m.ink || !Array.isArray(m.ink.strokes)) return null;
    return m.ink;
  } catch {
    return null;
  }
}
