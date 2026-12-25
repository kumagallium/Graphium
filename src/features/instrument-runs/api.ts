// sidecar の /api/instrument（server/routes/instrument.ts）を呼ぶ。アプリ向けの口だけ使う。

import { apiBase } from "../../lib/platform";
import { serverAuthHeaders } from "../../lib/storage/providers/server-fs";
import type { InstrumentDevice, InstrumentRun } from "./types";
import { object } from "../../lib/document-shape";
import { isPlainObject, num, str } from "../../lib/shape";
import { storedRecord, storedRecords, type RecordShape } from "../../lib/stored-shape";

// 一覧と取り込みが文字列として使う欄。parameters は文字列・数・真偽の値だけ残す
const RUN_SHAPE: RecordShape = {
  required: ["id"],
  fixes: {
    deviceId: str,
    deviceName: str,
    series: str,
    title: str,
    status: str,
    startedAt: str,
    endedAt: str,
    parameters: (v) => {
      if (!isPlainObject(v)) return undefined;
      object(Object.fromEntries(Object.keys(v).map((k) => [k, (x: unknown) => (["string", "number", "boolean"].includes(typeof x) ? x : undefined)])))(v);
      return v;
    },
    table: str,
    tableChars: num,
    note: str,
    idempotencyKey: str,
    receivedAt: str,
    updatedAt: str,
  },
  defaults: {
    deviceId: () => "",
    deviceName: () => "",
    series: () => "",
    title: () => "",
    status: () => "unknown",
    parameters: () => ({}),
    receivedAt: () => "",
  },
};

/** 読み取りは失敗しても投げない（通信の失敗・sidecar の無い環境・壊れた応答は null） */
async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${apiBase()}${path}`, { headers: serverAuthHeaders() });
    if (!res.ok) return null;
    // 静的配信の SPA フォールバックが index.html を返す環境を弾く
    if (!(res.headers?.get("content-type") ?? "").includes("application/json")) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** 受け取り待ちの実行。sidecar が無い環境（Pages 版・Vercel）では null */
export async function fetchInstrumentInbox(): Promise<InstrumentRun[] | null> {
  const body = await getJson<{ runs?: InstrumentRun[] }>("/instrument/inbox");
  if (!body) return null;
  // 一覧は要約だけ（パラメーター・メモ・結果の表は取り込むときに fetchInstrumentRun で読む）
  return storedRecords<InstrumentRun>(body.runs, RUN_SHAPE);
}

/** 1 件を結果の表つきで読む（取り込むときだけ）。読めなければ null */
export async function fetchInstrumentRun(id: string): Promise<InstrumentRun | null> {
  const body = await getJson<{ run?: InstrumentRun }>(`/instrument/inbox/${encodeURIComponent(id)}`);
  return storedRecord<InstrumentRun>(body?.run, RUN_SHAPE) ?? null;
}

/**
 * 受け取り待ちから消す（取り込んだ・見送った）。
 * rev は読んだときの版（runRev）。そのあと装置が同じ鍵で置き換えていたら消さずに残す（409 は失敗にしない）。
 */
export async function removeInstrumentRun(id: string, rev?: string): Promise<void> {
  const query = rev ? `?rev=${encodeURIComponent(rev)}` : "";
  const res = await fetch(`${apiBase()}/instrument/inbox/${encodeURIComponent(id)}${query}`, {
    method: "DELETE",
    headers: serverAuthHeaders(),
  });
  if (res.status === 409) return;
  if (!res.ok) throw new Error(`remove run failed: ${res.status}`);
}

/** 登録した装置。sidecar が無ければ null */
export async function fetchInstrumentDevices(): Promise<InstrumentDevice[] | null> {
  const body = await getJson<{ devices?: InstrumentDevice[] }>("/instrument/devices");
  if (!body) return null;
  return Array.isArray(body.devices) ? body.devices : [];
}

/** 装置を登録する。合言葉はこの戻り値でだけ受け取れる（サーバーはハッシュしか持たない） */
export async function registerInstrumentDevice(
  name: string,
): Promise<{ device: InstrumentDevice; token: string } | { error: string }> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/instrument/devices`, {
      method: "POST",
      headers: { ...serverAuthHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  const body = (await res.json().catch(() => ({}))) as { device?: InstrumentDevice; token?: string; error?: string };
  if (!res.ok || !body.device || !body.token) return { error: body.error ?? `HTTP ${res.status}` };
  return { device: body.device, token: body.token };
}

/** 装置を消す（合言葉は使えなくなり、その装置の受け取り待ちも消える） */
export async function deleteInstrumentDevice(id: string): Promise<void> {
  const res = await fetch(`${apiBase()}/instrument/devices/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: serverAuthHeaders(),
  });
  if (!res.ok) throw new Error(`delete device failed: ${res.status}`);
}

/** 装置が送る先の URL（設定画面に出す） */
export function instrumentRunsUrl(): string {
  const base = apiBase();
  const absolute = /^https?:\/\//.test(base) ? base : `${window.location.origin}${base}`;
  return `${absolute}/instrument/runs`;
}
