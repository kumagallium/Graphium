// 送る側（iPad・iPhone のアプリ）: 残したメモ・写真を、パソコンの受信フォルダ
// <root>/Inbox/ へ書く。
//
// 送り先の設定は受け取り（config.ts の graphium-inbox-root）と別のキーに持つ。
// 書き込みは Rust の inbox_write（上書きしない・root は作らない）。

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { buildMemoCaptureFile } from "./capture-file";
import { normalizeCaptureName } from "./push/naming";

const OUTBOX_ROOT_KEY = "graphium-outbox-root";

/** 送り先の変更の同一タブ内通知（storage イベントは他タブにしか飛ばない）。 */
export const OUTBOX_CONFIG_EVENT = "graphium-outbox-config-changed";

/** 送るファイルの上限。base64 にして IPC で運ぶので、大きすぎるとアプリが固まる。 */
export const OUTBOX_MAX_BYTES = 200 * 1024 * 1024;

/** 同じ名前が先にあるときに、連番を上げて試す回数。 */
const MAX_NAME_ATTEMPTS = 20;

/** 上限を超えるファイルは送らない。 */
export class OutboxTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`outbox-file-too-large: ${bytes} bytes, limit ${OUTBOX_MAX_BYTES}`);
    this.name = "OutboxTooLargeError";
  }
}

/** 送り先のフォルダ（未設定なら null）。 */
export function getOutboxRoot(): string | null {
  try {
    return localStorage.getItem(OUTBOX_ROOT_KEY);
  } catch {
    return null;
  }
}

/** 送り先を保存する。空文字/null は設定解除。 */
export function setOutboxRoot(path: string | null): void {
  try {
    if (path === null || path.trim() === "") {
      localStorage.removeItem(OUTBOX_ROOT_KEY);
    } else {
      localStorage.setItem(OUTBOX_ROOT_KEY, path);
    }
  } catch {
    // localStorage 不可の環境では黙って無視
  }
  try {
    window.dispatchEvent(new CustomEvent(OUTBOX_CONFIG_EVENT));
  } catch {
    // window 不在（テスト等）は無視
  }
}

/** 送り先を反応的に読む hook。 */
export function useOutboxRoot(): string | null {
  const [root, setRoot] = useState(getOutboxRoot);
  useEffect(() => {
    const handler = () => setRoot(getOutboxRoot());
    window.addEventListener(OUTBOX_CONFIG_EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(OUTBOX_CONFIG_EVENT, handler);
      window.removeEventListener("storage", handler);
    };
  }, []);
  return root;
}

// 大きな配列を一度に String.fromCharCode へ展開するとスタックが溢れるので、小分けにする。
// 区切りは 3 の倍数にする（途中の塊に = の詰め物が入らない）。
const BASE64_CHUNK = 3 * 8192;

function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK))));
  }
  return parts.join("");
}

/**
 * いま送ってよい送り先。この端末の受信フォルダと同じ場所なら送らない（自分の送ったものを
 * 自分で取り込んで片付け、パソコンに届かなくなる）。設定画面でも断るが、受信フォルダを
 * 後から同じ場所に変えた場合はここで止める。
 */
export function activeOutboxRoot(inboxRoot: string | null): string | null {
  const root = getOutboxRoot();
  if (!root) return null;
  const trim = (p: string) => p.replace(/(?<!\/)\/+$/, "");
  return inboxRoot && trim(inboxRoot) === trim(root) ? null : root;
}

// 送信は 1 本ずつ。動画を何本も選んだとき、base64 の写しを同時に持ってメモリを使い切らない
let sendChain: Promise<unknown> = Promise.resolve();

/** ファイルを <root>/Inbox/ に書き、書いた名前を返す（前の送信が終わってから始める）。 */
export function sendFileToInbox(
  root: string,
  file: File,
  opts: { when?: Date; folder?: string } = {},
): Promise<string> {
  const run = sendChain.then(() => sendFileNow(root, file, opts));
  sendChain = run.catch(() => {});
  return run;
}

async function sendFileNow(
  root: string,
  file: File,
  opts: { when?: Date; folder?: string } = {},
): Promise<string> {
  if (file.size > OUTBOX_MAX_BYTES) throw new OutboxTooLargeError(file.size);
  const when = opts.when ?? new Date();
  const dataBase64 = toBase64(new Uint8Array(await file.arrayBuffer()));
  for (let seq = 1; ; seq++) {
    const name = normalizeCaptureName({
      mime: file.type,
      originalName: file.name,
      when,
      seq,
      folder: opts.folder,
    });
    try {
      await invoke("inbox_write", { root, name, dataBase64 });
      return name;
    } catch (e) {
      if (seq >= MAX_NAME_ATTEMPTS || !String(e).startsWith("inbox-file-exists")) throw e;
    }
  }
}

/** メモを捕獲ファイルにして送る。createdAt は端末に保存したメモと同じ値を渡す。 */
export async function sendMemoToInbox(
  root: string,
  memo: { text: string; createdAt: string; folder?: string },
): Promise<string> {
  const when = new Date(memo.createdAt);
  return sendFileToInbox(root, buildMemoCaptureFile(memo.text, when, memo.folder), { when });
}
