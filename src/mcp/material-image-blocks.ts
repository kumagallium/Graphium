// MCP から、ノートの本文に素材の画像を差し込むための部品。
// propose_note_revision（既存のノートへの案）と create_note（新しいノート）が使う。
//
// 書き方: 本文の Markdown の中に、行だけの `![説明](material:<素材 id>)` を書く。
// その位置に、素材を指す画像ブロック（type: "image"）が入る。説明は画像の下の説明文（caption）になる。
// 素材は先に add_material で置き、返りの id を使う。
//
// 守りの前提（攻撃者目線。ARCHITECTURE §6.1）:
//   - 外の URL の画像は受けない。ノートを開くたびに外へ読みに行く（開いたことが相手に伝わる）ため。
//     手元の素材（media/）だけを指せる。行だけの `![..](https://..)` は、改訂案では断り、素材にしてから指すよう返す。
//     create_note では画像にせず、ほかの本文と同じ変換に渡す（リンクの文字になる。Web から写した本文の保存を失敗させない）
//   - 素材 id はファイル名の一部なので、区切り文字・`..` を含むものは断る（validateMediaId）
//   - 存在しない素材・画像でない素材・アーカイブした素材は、案・ノートを書く前に断る（壊れた画像を残さない）
//   - URL は file-media://<id> にする。デスクトップ版（filesystem の保存先）が読む形で、アプリで画像を貼ったときと同じ。
//     改訂案を取り込めるのもデスクトップ版だけ（use-note-revision-offers.ts の getStore）。
//     セルフホスト版（server-fs）は media-server:// しか読まないので、この画像は出ない（デスクトップ版で貼った画像と同じ制約）

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sanitizeOfferText } from "../features/material-offer/offer-file";
import type { Block } from "./markdown-to-blocks";
import { findMediaDataFile, guessMimeType, mediaDir, validateMediaId } from "./media-tools";
import { isMediaTrashed, readMediaIndex } from "./sources";
import { idKey, isMediaExcluded } from "./trust";

export class MaterialImageError extends Error {}

/** 素材の画像 1 つ（ブロックにするのに要るもの） */
export type MaterialImage = { id: string; name: string; mimeType: string };

/** 素材 id → 画像の情報。使えない素材なら MaterialImageError を投げる */
export type MaterialImageResolver = (id: string, where: string) => MaterialImage;

/** 説明（caption）の長さの上限 */
export const MAX_IMAGE_CAPTION = 500;
/** 1 回の呼び出しで差し込める画像の数 */
export const MAX_IMAGES_PER_CALL = 20;

/** 行だけの画像の書き出し（頭の空白は 3 つまで。4 つ以上はコードの字下げになる） */
const IMAGE_LINE_START = /^ {0,3}!\[/;
const MATERIAL_REF = /^material:(.+)$/i;
/** 素材 id の形（add_material が返す uuid・アプリが付ける id の文字） */
const MATERIAL_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** 画像の名前（差分に出る）の長さの上限 */
const MAX_IMAGE_NAME = 200;
/** コードの囲みの開き（app-panel-blocks.ts と同じ規則） */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/**
 * 行だけの `![説明](指す先)` を読む。そうでない行は null。
 * 1 本の正規表現にすると長い空白で 2 乗の時間が掛かるので、端から切り出す。
 * 説明の中の角括弧は、対になっていれば通す（`![図[1]](…)`）。対でないものは、1 行に画像が 2 つある行など
 */
function parseImageLine(line: string): { caption: string; target: string } | null {
  const start = IMAGE_LINE_START.exec(line);
  if (!start) return null;
  const rest = line.slice(start[0].length).trimEnd();
  if (!rest.endsWith(")")) return null;
  const sep = rest.lastIndexOf("](");
  if (sep < 0) return null;
  const caption = rest.slice(0, sep);
  let depth = 0;
  for (const ch of caption) {
    if (ch === "[") depth += 1;
    else if (ch === "]" && --depth < 0) return null;
  }
  if (depth !== 0) return null;
  let target = rest.slice(sep + 2, -1).trim();
  if (target.includes(")")) return null;
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1).trim();
  return { caption, target };
}

/** media/ の素材を、画像として使えるか確かめて読む */
export function vaultMaterialImageResolver(root: string): MaterialImageResolver {
  return (id, where) => {
    const bad = validateMediaId(id);
    if (bad) throw new MaterialImageError(`${where}: 素材 id が正しくありません（${bad}）`);
    // 素材 id は uuid の文字だけ。`<id>.png` のようなファイル名の形を通すと、索引・メタを id で引けず、
    // アーカイブの検査を素通りする（実体探しの旧形式の逃げ道に当たるため）
    if (!MATERIAL_ID.test(id)) {
      throw new MaterialImageError(`${where}: 素材 id が正しくありません（add_material の返りの id をそのまま使ってください）`);
    }
    const dir = mediaDir(root);
    const notFound = () =>
      new MaterialImageError(`${where}: 素材 ${id} が見つかりません（add_material の返りの id を使ってください）`);
    // 「参照しない」とゴミ箱の素材は、存在しない id と同じ応答にする（名前も種類も返さない。get_media_file と揃える）
    if (isMediaExcluded(id, root) || isMediaTrashed(id, root)) throw notFound();
    // 実体は、フォルダの一覧と表記まで同じ名前だけを当てる（findMediaDataFile）。大文字にした id などは、無い id と同じ応答にする
    if (!findMediaDataFile(dir, id)) throw notFound();
    // 索引は id の表記をそろえて引く（表記だけ違う項目がアーカイブ済みなら、それも断る）
    const key = idKey(id);
    const matches = [...readMediaIndex(root).values()].filter((m) => typeof m.fileId === "string" && idKey(m.fileId) === key);
    const entry = matches.find((m) => m.fileId === id);
    if (matches.some((m) => m.archivedAt)) throw new MaterialImageError(`${where}: 素材 ${id} はアーカイブされています`);
    let meta: { name?: unknown; mimeType?: unknown } = {};
    const metaPath = join(dir, `${id}.meta.json`);
    if (existsSync(metaPath)) {
      try {
        meta = JSON.parse(readFileSync(metaPath, "utf8")) ?? {};
      } catch {
        meta = {};
      }
    }
    // 名前は add_material で外から来た値。差分に出るので、改行・書式文字を除いて短くする（表示の偽装を防ぐ）
    const rawName =
      (typeof meta.name === "string" && meta.name) || (typeof entry?.name === "string" && entry.name) || id;
    const name = sanitizeOfferText(rawName).trim().slice(0, MAX_IMAGE_NAME) || id;
    const mimeType =
      (typeof meta.mimeType === "string" && meta.mimeType) ||
      (typeof entry?.mimeType === "string" && entry.mimeType) ||
      guessMimeType(name);
    if (!mimeType.toLowerCase().startsWith("image/")) {
      throw new MaterialImageError(`${where}: 素材 ${id}（${name}）は画像ではありません（${mimeType}）`);
    }
    return { id, name, mimeType };
  };
}

/** 素材の画像ブロック。props は BlockNote の image ブロックと同じ並び */
export function materialImageBlock(image: MaterialImage, caption: string): Block {
  return {
    id: randomUUID(),
    type: "image",
    props: {
      backgroundColor: "default",
      textAlignment: "left",
      name: image.name,
      url: `file-media://${image.id}`,
      caption,
      showPreview: true,
    },
    children: [],
  } as unknown as Block;
}

/**
 * Markdown を、行だけの `![説明](material:<id>)` で画像ブロックに差し替えながらブロックにする。
 * count は呼び出し全体で差し込んだ数（上限を数える）。
 * others は、行だけの画像が素材以外（外の URL など）を指すときの扱い。refuse は断る、keep は画像にせず toBlocks に渡す
 */
export function markdownWithImagesToBlocks(
  markdown: string,
  resolve: MaterialImageResolver,
  where: string,
  toBlocks: (md: string) => Block[],
  count: { images: number },
  others: "refuse" | "keep" = "refuse",
): Block[] {
  const out: Block[] = [];
  let chunk: string[] = [];
  let fence: { char: string; len: number } | null = null;
  const flush = () => {
    if (chunk.length === 0) return;
    const text = chunk.join("\n");
    chunk = [];
    if (text.trim()) for (const block of toBlocks(text)) out.push(block);
  };
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    // コードの囲みの中は、ただの文字として残す
    const f = FENCE_OPEN.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && line.trim() === f[1]) fence = null;
      chunk.push(line);
      continue;
    }
    if (f) {
      fence = { char: f[1][0], len: f[1].length };
      chunk.push(line);
      continue;
    }
    const m = parseImageLine(line);
    if (!m) {
      chunk.push(line);
      continue;
    }
    const ref = MATERIAL_REF.exec(m.target);
    if (!ref) {
      if (others === "keep") {
        chunk.push(line);
        continue;
      }
      throw new MaterialImageError(
        `${where}: 画像は Graphium の素材だけを指せます（外の URL は不可）。add_material で素材にしてから ![説明](material:<id>) と書いてください`,
      );
    }
    count.images += 1;
    if (count.images > MAX_IMAGES_PER_CALL) {
      throw new MaterialImageError(`${where}: 画像が多すぎます（1 回 ${MAX_IMAGES_PER_CALL} 枚まで）`);
    }
    const caption = sanitizeOfferText(m.caption).trim();
    if (caption.length > MAX_IMAGE_CAPTION) {
      throw new MaterialImageError(`${where}: 画像の説明が長すぎます（${MAX_IMAGE_CAPTION} 文字まで）`);
    }
    const image = resolve(ref[1].trim(), where);
    flush();
    out.push(materialImageBlock(image, caption));
  }
  flush();
  return out;
}
