// 届いたクリップ 1 件を、URL 素材とメモへ振り分ける。
//
// 書き込みはすべて依存注入（note-app が既存のハンドラを渡す）。ここは順番と分岐だけを持つ:
//   1. URL 素材を探す（DOI → 正規化 URL）。無ければ「Web clips」フォルダに登録する
//   2. 範囲を選んでいればメモを作る（出典＝URL 素材・作成時刻＝クリップした時刻）
//
// ノートは作らない（v0.112.0〜は URL ごとのノートへ引用を足していたが、使うほど中身の薄い
// ノートが増えるので外した）。メモは URL 素材に付くので、素材のピークでページごとに読める。
// 前の版が作ったノートは利用者のデータなので、そのまま残す。

import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import type { CaptureEntry, MemoSourceAsset } from "../mobile-capture/capture-store";
import { buildClipMemoText, clipTitle, findClipUrlEntry, normalizeClipUrl, type WebClip } from "./clip-note";

export type ProcessClipDeps = {
  /** いまの素材索引（登録直後の分も見えるよう、呼ぶたびに最新を返す） */
  getMediaIndex: () => Pick<MediaIndex, "media"> | null;
  /** URL 素材を登録する（handleAddUrlBookmark） */
  addUrlEntry: (entry: MediaIndexEntry) => void;
  /** メモを作り、作ったメモを返す */
  createMemo: (args: { text: string; createdAt: string; sourceAsset: MemoSourceAsset; folder: string }) => Promise<CaptureEntry>;
  /** 新しい URL 素材の id・ドメイン・favicon */
  newUrlEntryId: () => string;
  domainOf: (url: string) => string;
  faviconOf: (domain: string, url: string) => string;
};

export type ProcessClipResult = {
  /** メモが付いた URL 素材 */
  fileId: string;
  /** 知らせに出す名前（URL 素材の名前） */
  title: string;
  memoId?: string;
  /** URL 素材を新しく登録したか */
  createdEntry: boolean;
};

/**
 * 1 回の見張りの中で登録した URL 素材（照合のキー → 素材）。
 * 依存が返す索引は React の state 由来のことがあり、同じ回のうちは登録したばかりの素材が
 * まだ見えない。覚えておかないと、同じページの 2 件目で素材を二重に登録する
 */
export type ClipRunMemory = Map<string, MediaIndexEntry>;

function runKeys(clip: Pick<WebClip, "url" | "doi">): string[] {
  const keys = [`url:${normalizeClipUrl(clip.url)}`];
  if (clip.doi) keys.push(`doi:${clip.doi.toLowerCase()}`);
  return keys;
}

export async function processClip(
  clip: WebClip,
  folder: string,
  deps: ProcessClipDeps,
  run: ClipRunMemory = new Map(),
): Promise<ProcessClipResult> {
  const title = clipTitle(clip);
  const keys = runKeys(clip);

  // 1. URL 素材
  let entry = keys.map((k) => run.get(k)).find(Boolean) ?? findClipUrlEntry(deps.getMediaIndex(), clip);
  let createdEntry = false;
  if (!entry) {
    const domain = deps.domainOf(clip.url);
    entry = {
      fileId: deps.newUrlEntryId(),
      name: title,
      type: "url",
      mimeType: "text/x-uri",
      url: clip.url,
      thumbnailUrl: deps.faviconOf(domain, clip.url),
      uploadedAt: clip.clippedAt,
      usedIn: [],
      urlMeta: { domain },
      noteContexts: [folder],
      ...(clip.doi ? { webClip: { doi: clip.doi } } : {}),
    };
    deps.addUrlEntry(entry);
    createdEntry = true;
  }
  // ゴミ箱の素材に当たったら戻す（索引への追加側が同じ URL を見つけて戻す）
  else if (entry.deletedAt && entry.archivedAt) deps.addUrlEntry(entry);
  for (const k of keys) run.set(k, entry);

  // 2. メモ（範囲を選ばずにクリップしたときは、ページを素材として残すだけ）
  const text = clip.text?.trim();
  const memo = text
    ? await deps.createMemo({
        text: buildClipMemoText(clip),
        createdAt: clip.clippedAt,
        sourceAsset: { fileId: entry.fileId, type: "url" },
        folder,
      })
    : undefined;

  return { fileId: entry.fileId, title: entry.name || title, ...(memo ? { memoId: memo.id } : {}), createdEntry };
}
