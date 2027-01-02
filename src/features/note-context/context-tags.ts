// ユーザーが手で付ける「文脈ラベル」（noteContexts）の正規化・集計ユーティリティ。
//
// 文脈ラベルは PROV ブロックラベル（procedure/material/…, features/context-label/）とは
// 別軸の概念。混同を避けるため features/note-context/ に分離している。
// - source of truth: GraphiumDocument.noteContexts（ノート直下・配列・複数可）
// - index mirror: NoteIndexEntry.noteContexts（buildIndexEntry で normalize してから流す）
//
// 表記揺れ（"lab" / "Lab"）は「小文字比較で名寄せ・表示は初出の形」で吸収する。
// 正規化キーを別途永続化はしない（1 つ以上のノートが持つ値だけが実体化する設計）。

import { cleanFolderPath, folderKey } from "../../lib/folder-path";

/**
 * 文脈ラベル配列を正規化する。
 * - 文字列以外を除去
 * - 前後と "/" まわりの空白・空の段を落とし、空文字は除去
 * - 小文字比較で重複除去（表示は初出の形を保持）
 * - 1 つも残らなければ undefined（「未分類」）
 */
export function normalizeNoteContexts(
  input: readonly unknown[] | undefined | null,
): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const value = cleanFolderPath(raw);
    if (!value) continue;
    const key = folderKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result.length > 0 ? result : undefined;
}

/**
 * 既存ノートの文脈ラベルを集計し、サジェスト候補（値 + 件数）を返す。
 * 小文字比較で名寄せし、表示名は最頻出の表記を採用する。件数降順 → 名前昇順でソート。
 */
export function aggregateNoteContexts(
  entries: readonly { noteContexts?: string[] }[],
): { value: string; count: number }[] {
  // key(小文字) → { displayCounts: 表記別出現数, total: 名寄せ後の合計 }
  const buckets = new Map<string, { displayCounts: Map<string, number>; total: number }>();
  for (const entry of entries) {
    const contexts = normalizeNoteContexts(entry.noteContexts);
    if (!contexts) continue;
    for (const value of contexts) {
      const key = folderKey(value);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { displayCounts: new Map(), total: 0 };
        buckets.set(key, bucket);
      }
      bucket.total += 1;
      bucket.displayCounts.set(value, (bucket.displayCounts.get(value) ?? 0) + 1);
    }
  }
  const result: { value: string; count: number }[] = [];
  for (const bucket of buckets.values()) {
    // 最頻出の表記を代表表示名にする
    let display = "";
    let best = -1;
    for (const [value, count] of bucket.displayCounts) {
      if (count > best) {
        best = count;
        display = value;
      }
    }
    result.push({ value: display, count: bucket.total });
  }
  result.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "ja"));
  return result;
}

/**
 * 「＋ フォルダ」の候補。使われているフォルダ（件数つき）に、中身がまだ無いフォルダの定義を
 * 件数 0 で足す。名寄せは小文字比較で、使われている方の表記を残す。
 */
export function folderSuggestions(
  entries: readonly { noteContexts?: string[] }[],
  emptyFolders: readonly string[] = [],
): { value: string; count: number }[] {
  const result = aggregateNoteContexts(entries);
  const seen = new Set(result.map((r) => folderKey(r.value)));
  for (const raw of emptyFolders) {
    const value = cleanFolderPath(raw);
    const key = folderKey(value);
    if (!value || seen.has(key)) continue;
    seen.add(key);
    result.push({ value, count: 0 });
  }
  return result;
}

/**
 * ノートに文脈ラベルを 1 つ追加した結果を返す（イミュータブル）。
 * 既に（小文字比較で）存在する場合はそのまま返す。正規化も同時に行う。
 */
export function addNoteContext(
  current: readonly string[] | undefined,
  value: string,
): string[] | undefined {
  return normalizeNoteContexts([...(current ?? []), value]);
}

/**
 * ノートから文脈ラベルを 1 つ除去した結果を返す（イミュータブル・小文字比較）。
 * 空になったら undefined を返す。
 */
export function removeNoteContext(
  current: readonly string[] | undefined,
  value: string,
): string[] | undefined {
  const key = folderKey(value);
  return normalizeNoteContexts((current ?? []).filter((c) => folderKey(c) !== key));
}

/**
 * 付いている文脈ラベルの 1 つを別の名前に差し替えた結果を返す（イミュータブル・小文字比較）。
 * 並び順は保つ。差し替え先が既に付いていれば 1 つに畳む。`from` が付いていなければ
 * 何も足さない（一括で直すとき、持っていない対象に新しい名前を付けないため）。
 *
 * ピッカーで作ったばかりのフォルダの打ち間違いを直す用途。外す→付けるを 2 回に分けると、
 * 呼び出し側が描画時点の値を握っている場合に 2 回目が 1 回目を上書きするので、1 回で渡す。
 */
export function replaceNoteContext(
  current: readonly string[] | undefined,
  from: string,
  to: string,
): string[] | undefined {
  const fromKey = folderKey(from);
  const list = current ?? [];
  if (!list.some((c) => folderKey(c) === fromKey)) return normalizeNoteContexts(list);
  return normalizeNoteContexts(list.map((c) => (folderKey(c) === fromKey ? to : c)));
}

/**
 * 文脈名から安定した色を決める（名前ハッシュ）。PROV ラベル（LABEL_HEX）とは別パレット。
 * ユーザーが色を選ぶ概念は v1 では出さない（段階的開示）。HSL で彩度・明度を固定し
 * 色相だけ名前から決めることで、design.md のトーン（淡い background + 濃いテキスト）に収める。
 *
 * 逐次 `% 360` の素朴なハッシュだと「実験A/実験B/実験C」のような 1 文字違いのタグが
 * hue 205/206/207 とほぼ同色になり、全体グラフの文脈色分けで区別できなかった。
 * murmur3 finalizer で攪拌してから 360 に折り畳み、似た名前でも色相を離す。
 */
export function noteContextHue(value: string): number {
  let hash = 0;
  const key = folderKey(value);
  for (let i = 0; i < key.length; i++) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0;
  }
  // avalanche（murmur3 finalizer）: 下位ビットの差を全ビットに波及させる
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  hash ^= hash >>> 16;
  return ((hash % 360) + 360) % 360;
}
