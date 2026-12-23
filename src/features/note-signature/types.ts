// ノートへの署名（手書き）の型定義。
//
// 署名 = 利用者が手書きで名前を書き、その時点のノートの全文と一緒に「署名の封筒」に焼き付けること。
// 封筒は自己完結の JSON で、単体で検証できる（段 2 で共有フォルダにも置く）。
// 約束するのは「署名した時点の内容との結び付き」と、時刻証明を付けたときの「日付をさかのぼれない」だけ。
// 本人確認は行わない（名前は自己申告）。
//
// 保存はすべて appData（listFiles を通らない内部チャネル）。キーに `:` は使わない。

import type { GraphiumDocument } from "../../lib/document-types";
import type { InkStroke } from "../ink/ink-model";

/** 署名の封筒の形式名。中身の構造を変えたら数字を上げる */
export const SIGNATURE_FORMAT = "graphium-signature/1";

/** 署名の役割（実施者・確認者・立会人） */
export type SignatureRole = "author" | "reviewer" | "witness";

export const SIGNATURE_ROLES: readonly SignatureRole[] = ["author", "reviewer", "witness"];

/**
 * 署名の封筒の中身。
 * このオブジェクトを JSON.stringify した文字列を 1 回だけ作り、その UTF-8 バイト列の
 * SHA-256（hex）を sigHash とする。保存・書き出しとも同じ文字列を使い、パースし直して
 * 書き戻さない（キー順が変わるとハッシュが変わるため。SealManifest と同じ作法）。
 */
export interface SignatureManifest {
  format: typeof SIGNATURE_FORMAT;
  id: string;
  noteId: string;
  title: string;
  /** 署名した時刻（端末時刻。正は時刻証明の受領書の時刻） */
  signedAt: string;
  /** 署名した人（自己申告。証明の対象ではない参考値） */
  signer: { name: string };
  role: SignatureRole;
  /** 署名した時点の内容のハッシュ（版と同じ計算: computePageHash(doc.pages[0])） */
  contentHash: string;
  /** 署名した時点のノート全文 */
  document: GraphiumDocument;
  /** 手書きの筆跡と、書いた紙の大きさ（CSS px） */
  ink: { strokes: InkStroke[]; width: number; height: number };
  /** 署名したときの生成の版。古い記録には無い */
  generator?: { appVersion: string; projectionVersion: number };
}

/** 署名の時刻証明（RFC 3161）の状態 */
export interface SignatureReceipt {
  /** 送り先（TSA）の URL */
  endpoint: string;
  status: "pending" | "confirmed";
  updatedAt: string;
  /**
   * 続けて失敗した回数。成功したら消える。
   * 5 回続いたら、付け直しを 7 日に 1 回へ控える（止まった局を叩き続けない）
   */
  failures?: number;
}

/** 一覧用の軽い記録（signature-index-<noteId> に置く） */
export interface SignatureRecord {
  id: string;
  noteId: string;
  signedAt: string;
  signerName: string;
  role: SignatureRole;
  contentHash: string;
  /** 封筒の文字列の SHA-256（hex）。時刻証明の対象 */
  sigHash: string;
  /** 署名と同時に残した版（無ければ版を残せなかった） */
  snapshotId?: string;
  receipt?: SignatureReceipt;
  /** 取り下げた時刻。封筒と受領書は消さない */
  withdrawnAt?: string;
}
