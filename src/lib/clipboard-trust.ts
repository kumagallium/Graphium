// 「このアプリがコピーしたもの」を見分ける印と、外から来た HTML の印外し。
//
// 外のページもクリップボードに書けるので、コピー・切り取り・ドラッグのときに印を添え、印が合うときだけ
// ブロックの形のまま受け取る。合わない HTML は data-* を外し、解析した結果も
// 標準の型のブロックだけにする（markdown-block-allowlist.ts）。
//
// 印は中身に結びつける。端末ごとの鍵で「出どころの種類 + 中身の文字列」の HMAC-SHA-256 を取る。
// クリップボードの自作の種類は、Chromium ではほかのページも読める。中身によらない値だと、
// 読んだページが別の中身に付け直せるので、印が合った中身そのものだけを使う（ほかの形は読まない）。
//
// 出どころは 2 種類:
//   own    … 自分のノートを描く画面で作った中身。そのまま受け取る
//   shared … 他人の中身（共有ノート・共有テンプレート）を描く画面で作った中身。ブロックの形は残し、
//            取り込みと同じ関所を通す（MCP の画面は、開くまで読み込まない）
// 別の端末・別のブラウザのプロファイルで作った中身は鍵が違うので、外から来たものと同じ扱いになる。
//
// ドラッグの出どころ（どのエディタから始まったか）は lib/drag-session.ts が決める。
// 貼り付けを処理している間の出どころの控えは lib/insert-scope.ts。

import { bytesToHex, hmacSha256, utf8Bytes } from "./sha256-sync";

/** クリップボード・ドラッグに添える印の種類の名前 */
export const CLIP_MARK_MIME = "application/x-graphium-clip";
/**
 * 文字を選んで掴んだドラッグの中身を、印と一緒に運ぶ種類の名前。
 * この形のドラッグは blocknote/html を持たない（足すと、BlockNote がブロックのドラッグとして扱う）
 */
export const CLIP_BODY_MIME = "application/x-graphium-clip-body";
const BLOCKS_MIME = "blocknote/html";
const KEY_STORAGE = "graphium:clip-key";
const KEY_RE = /^[0-9a-f]{64}$/;
const MARK_RE = /^(own|shared):[0-9a-f]{64}$/;

export type ClipOrigin = "own" | "shared";

/** 印が合った中身。html は確かめた文字列そのもの（貼る側はこれだけを使う） */
export type TrustedClip = { origin: ClipOrigin; html: string };

let memoryKey: string | null = null;

/** 印に使う 256 bit の鍵（1 度だけ作って保存し、使い回す） */
function deviceKey(): Uint8Array {
  try {
    const saved = localStorage.getItem(KEY_STORAGE);
    if (saved && KEY_RE.test(saved)) return utf8Bytes(saved);
  } catch {
    // localStorage が使えなければ、この表示の間だけの鍵にする
  }
  if (!memoryKey) memoryKey = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  try {
    localStorage.setItem(KEY_STORAGE, memoryKey);
  } catch {
    // 保存できなくても、同じ表示の中の貼り付けは成り立つ
  }
  return utf8Bytes(memoryKey);
}

function markFor(origin: ClipOrigin, body: string): string {
  return `${origin}:${bytesToHex(hmacSha256(deviceKey(), utf8Bytes(`${origin}\n${body}`)))}`;
}

/** 長さと、どこで違ったかを時間に出さない比較 */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function verify(data: DataTransfer, body: string): TrustedClip | null {
  const mark = data.getData(CLIP_MARK_MIME);
  if (!body || !MARK_RE.test(mark)) return null;
  const origin = mark.slice(0, mark.indexOf(":")) as ClipOrigin;
  return sameText(markFor(origin, body), mark) ? { origin, html: body } : null;
}

/**
 * コピー・切り取りの中身に、出どころの印を添える。
 * 印の対象は blocknote/html。置いた文字列が手元にあれば blocks に渡す（無ければ、置いてあるものを読む）。
 * 対象が無ければ付けない
 */
export function setClipMark(
  data: DataTransfer | null | undefined,
  origin: ClipOrigin = "own",
  blocks?: string,
): void {
  if (!data) return;
  const body = blocks ?? data.getData(BLOCKS_MIME);
  if (body) data.setData(CLIP_MARK_MIME, markFor(origin, body));
}

/**
 * ドラッグの中身に、出どころの印を添える（dragstart の中で呼ぶ。出どころは lib/drag-session.ts が決める）。
 * ブロックを掴んだドラッグは blocknote/html を対象にする。文字を選んだドラッグは、text/html が
 * エディタの置いたクリップボード用の HTML のとき（fromSelection）だけ、その写しを対象にする
 * （ブラウザが画面の要素から作った HTML には付けない）。
 * 返り値は、印の対象にした中身（付けなければ null）
 */
export function setDragMark(event: DragEvent, origin: ClipOrigin, fromSelection = true): string | null {
  const data = event.dataTransfer;
  if (!data) return null;
  let body = data.getData(BLOCKS_MIME);
  if (!body) {
    body = fromSelection ? data.getData("text/html") : "";
    if (!body) return null;
    data.setData(CLIP_BODY_MIME, body);
  }
  data.setData(CLIP_MARK_MIME, markFor(origin, body));
  return body;
}

/**
 * 貼り付けの中身の印を確かめる。合えば出どころと blocknote/html を返す。
 * 合わなければ null（外から来たものとして扱う）
 */
export function readTrustedClip(data: DataTransfer | null | undefined): TrustedClip | null {
  return data ? verify(data, data.getData(BLOCKS_MIME)) : null;
}

/**
 * ドロップの中身の印を確かめる。合えば出どころと、確かめた HTML を返す。
 * text/html は確かめていないので、ドラッグの中身を HTML から読む受け手は、返した HTML を読む
 */
export function readTrustedDrag(data: DataTransfer | null | undefined): TrustedClip | null {
  return data ? verify(data, data.getData(BLOCKS_MIME) || data.getData(CLIP_BODY_MIME)) : null;
}

/** セルの中の画像を掴んだドラッグの中身（features/inline-image/spec.tsx の JSON）に添える印の種類の名前 */
export const IMAGE_DRAG_MARK_MIME = "application/x-graphium-inline-image-mark";

function imageMarkFor(body: string): string {
  return bytesToHex(hmacSha256(deviceKey(), utf8Bytes(`image\n${body}`)));
}

/** セルの中の画像を掴んだドラッグの中身に、このアプリが置いた印を添える */
export function setImageDragMark(data: DataTransfer | null | undefined, body: string): void {
  if (data && body) data.setData(IMAGE_DRAG_MARK_MIME, imageMarkFor(body));
}

/** セルの中の画像のドラッグの中身が、このアプリの置いたものか（別のタブから来たドラッグを見分ける） */
export function hasImageDragMark(data: DataTransfer | null | undefined, body: string): boolean {
  if (!data || !body) return false;
  const mark = data.getData(IMAGE_DRAG_MARK_MIME);
  return KEY_RE.test(mark) && sameText(imageMarkFor(body), mark);
}

/**
 * 木の中の要素の data-* 属性をすべて外す（外から来た HTML のブロックの型・props の印を信じない）。
 * 読み込みもスクリプトも起こさない別の文書に使う（foreign-html.ts）。
 */
export function removeDataAttributes(root: Element): void {
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const { name } of Array.from(el.attributes)) {
      if (name.startsWith("data-")) el.removeAttribute(name);
    }
  }
}
