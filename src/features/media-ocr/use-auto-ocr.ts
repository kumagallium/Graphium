// 貼られた画像を自動で読み取る hook。
//
// 「読む」操作を毎回ユーザーにさせると、結局ほとんどの画像は読まれないまま残る。
// 一方で、ノートを開いただけで既存の画像を一斉に読み始めると重いので、対象は
// 「このノートを開いている間に新しく入った画像」だけに絞る。
// 進行状況は OcrToast で見せる（裏で勝手に走っていると不安なため）。

import { capOcrText, sanitizeAltText, sanitizeOcrText } from "../../lib/ocr-text";
import { useCallback, useRef, useState } from "react";
import { useMediaOcrStore } from "./store";
import { runOcrForImage } from "./run-ocr";
import { OCR_CAPABLE_BLOCK_TYPES } from "./collect";
import { takePendingOcrFile } from "./pending-files";
import { waitForDragIdle } from "./drag-idle";
import { mirrorOcrToMediaIndex } from "./mirror-to-media-index";
import { assetIdOf, isSameImage, swapReading, type RemovedReadings } from "./replaced-images";
import { getLatestMediaIndex } from "../asset-browser/media-index";
import { isLocalMediaRef } from "../asset-browser/local-media-ref";
import type { OcrToastState } from "./OcrToast";

type ImageTarget = { id: string; url: string };

/**
 * この起動中に読み終えた素材。文字が見つからなかったものも含めて覚える。
 *
 * 同じ画像でも、テーブルへ出し入れすると画像ブロックが作り直されて id が変わる。
 * ブロック id だけで見ていると、そのたびに同じ素材を読み直してしまう
 * （「出し入れごとに毎回 文字認識が走る」と報告された）。
 */
const scannedAssetIds = new Set<string>();

/** 控えた「読み終えた素材」を捨てる（保存先を切り替えたときとテストの掃除用） */
export function clearScannedAssets(): void {
  scannedAssetIds.clear();
}

/** 素材インデックスのエントリ（無ければ null） */
function assetEntryOf(assetId: string) {
  return getLatestMediaIndex()?.media.find((m) => m.fileId === assetId) ?? null;
}

/**
 * ライブラリに前からある素材か（アップロードがこの操作より十分前）。
 *
 * 自動 OCR は「貼られたまま読まれず残る」のを防ぐためのもので、対象は外から
 * 新しく持ち込まれた画像。素材ライブラリから選んで挿した画像まで読み始めると、
 * 「すでにあるものに毎回 OCR が走る」体験になる（実際に報告された）。
 * 既存素材を文字で引きたいときは素材ギャラリーの一括読み取りを使う。
 */
const EXISTING_ASSET_AGE_MS = 60_000;

function isPreexistingAsset(entry: { uploadedAt?: string } | null): boolean {
  const at = entry?.uploadedAt ? Date.parse(entry.uploadedAt) : NaN;
  return Number.isFinite(at) && Date.now() - at > EXISTING_ASSET_AGE_MS;
}

/** ブロックツリーから画像ブロック（url のあるもの）を再帰的に集める */
function collectImageBlocks(blocks: any[], out: ImageTarget[] = []): ImageTarget[] {
  for (const b of blocks ?? []) {
    if (b?.type && OCR_CAPABLE_BLOCK_TYPES.has(b.type)) {
      const url = typeof b.props?.url === "string" ? b.props.url : "";
      if (url && b.id) out.push({ id: b.id, url });
    }
    if (b?.children?.length) collectImageBlocks(b.children, out);
  }
  return out;
}

export function useAutoImageOcr({
  editorRef,
  noteKey,
  openedBlocks,
  enabled = true,
}: {
  editorRef: React.RefObject<any>;
  /** 開いているノートの識別子。変わったら「既知の画像」を取り直す */
  noteKey: string;
  /** ノートを開いた時点の本文 */
  openedBlocks?: any[];
  enabled?: boolean;
}) {
  const store = useMediaOcrStore();
  const [toast, setToast] = useState<OcrToastState>(null);
  /** 見たことのある画像ブロック（id → そのときの url） */
  const knownRef = useRef<Map<string, string> | null>(null);
  const removedRef = useRef<RemovedReadings>(new Map());
  const noteKeyRef = useRef(noteKey);
  const openedRef = useRef(openedBlocks);
  const runningRef = useRef(0);

  // ノートが切り替わったら既知の画像を捨てる。持ち越すと、次のノートの既存画像を
  // 「新しく貼られた」と誤認して一斉に読み始めてしまう。
  if (noteKeyRef.current !== noteKey) {
    noteKeyRef.current = noteKey;
    knownRef.current = null;
    removedRef.current = new Map();
    openedRef.current = openedBlocks;
  }

  const runAll = useCallback(
    async (targets: ImageTarget[]) => {
      runningRef.current += targets.length;
      setToast({ running: runningRef.current, chars: 0, empty: 0 });
      let chars = 0;
      let empty = 0;
      // 読み取り自体の失敗（エンジンが起動しない・タイムアウト等）。文字が無かった
      // 画像（empty）と混ぜると「文字は見つかりませんでした」と出て、壊れていることが伝わらない
      let failed = 0;
      for (const target of targets) {
        try {
          // ドラッグ中は重い読み込み（画像の読み戻し・ワーカー起動）を始めない。
          // WKWebView でドラッグ配送と大容量 IPC が重なると UI 全体が固まるため
          await waitForDragIdle();
          // 貼付直後なら File 実体が預けてあるので、URL の読み戻し（デスクトップ
          // では invoke の Base64 往復）を跳ばして直接渡す
          const source = takePendingOcrFile(target.url) ?? target.url;
          // タイムアウト（宙吊り検知）と worker の作り直しは recognizeImage 側が
          // 持つ（lib/ocr.ts）。ここでは失敗として数えて先へ進むだけでよい
          const result = await runOcrForImage(source);
          // 手書きだけで PP-OCR が空でも、別の読み（検索用）があればエントリを残す
          if (result.text || result.altText) {
            // 読んでいる間に差し替えられていたら、このブロックの文字ではない
            const now = knownRef.current?.get(target.id);
            if (now === undefined || isSameImage(now, target.url)) store.setEntry(target.id, result);
            // 素材側にも写して、素材ギャラリー・Cmd+K から同じ文字で引けるようにする
            mirrorOcrToMediaIndex(target.url, result.text, result.altText ?? "");
            chars += result.text.replace(/\s/g, "").length;
          } else {
            empty += 1;
          }
        } catch (e) {
          console.warn("自動 OCR に失敗:", e);
          failed += 1;
        } finally {
          // 文字が無かった・失敗した素材も控える（同じ画像を運ぶたびに読み直さない）
          const assetId = assetIdOf(target.url);
          if (assetId) scannedAssetIds.add(assetId);
          runningRef.current = Math.max(0, runningRef.current - 1);
          setToast((prev) =>
            prev ? { ...prev, running: runningRef.current } : prev,
          );
        }
      }
      setToast({ running: 0, chars, empty, failed });
    },
    [store],
  );

  /** エディタの変更ごとに呼ぶ。新しく入った画像・差し替えた画像があれば読み取りを始める。 */
  const scan = useCallback(() => {
    if (!enabled) return;
    const editor = editorRef.current;
    if (!editor?.document) return;

    const images = collectImageBlocks(editor.document);
    if (knownRef.current === null) {
      // ノートを開いてから最初の変更。今ある画像は「貼られたばかり」ではないので走らせない。
      // 開いただけでは呼ばれないので、この変更でもう差し替わった画像だけは、開いた時点の url と比べる
      const opened = new Map(collectImageBlocks(openedRef.current ?? []).map((i) => [i.id, i.url]));
      knownRef.current = new Map(images.map((i) => [i.id, opened.get(i.id) ?? i.url]));
    }
    const known = knownRef.current;

    const candidates: ImageTarget[] = [];
    for (const image of images) {
      const before = known.get(image.id);
      known.set(image.id, image.url);
      if (before !== undefined) {
        if (isSameImage(before, image.url)) continue;
        // 差し替えた画像に、前の画像の文字を残さない。取り消しで前の画像に戻ったら、その文字を戻す
        const reading = store.getEntry(image.id);
        const swapped = swapReading(removedRef.current, image.id, before, image.url, reading);
        if (reading || swapped) store.setEntry(image.id, swapped ?? null);
        if (swapped) continue;
      } else if (store.getEntry(image.id)) {
        continue;
      }
      // 外部ホストの画像は読まない。Tesseract は渡された URL を自分で取りに行くので、
      // ここで渡すと本文の描画をゲートで止めている意味が消える。ローカルへ取り込まれたら
      // url が変わるので、そこで読み取りが走る
      if (isLocalMediaRef(image.url)) candidates.push(image);
    }
    // ブロックが作り直されただけ・素材ライブラリから挿しただけの画像は読まない。
    // 素材側に結果が残っていればそれを写し、読んだ実績がある（文字が無かった）もの・
    // 前からライブラリにある素材は黙って飛ばす
    const fresh: ImageTarget[] = [];
    for (const target of candidates) {
      const assetId = assetIdOf(target.url);
      if (assetId) {
        const entry = assetEntryOf(assetId);
        // 素材索引の JSON から来る値。文字列でなければ無視し、長すぎれば切る
        // （正常な値は前後の空白を含めて従来のまま）
        const cachedText = sanitizeOcrText(entry?.ocrText) ? capOcrText(entry!.ocrText as string) : "";
        // 表示用の文字が無く、検索用の別の読みだけがある素材（手書きだけの画像など）も写す
        const cached = cachedText || sanitizeAltText(entry?.ocrAltText) ? true : null;
        if (cached) {
          store.setEntry(target.id, {
            text: cachedText,
            // 素材側には読み取り時の確度・言語を残していない（表示は 0 で省かれる）
            confidence: 0,
            lang: "",
            extractedAt: new Date().toISOString(),
            // 検索用の別の読みも素材側から写す（表示には使わない）
            ...(sanitizeAltText(entry?.ocrAltText) ? { altText: sanitizeAltText(entry?.ocrAltText), altEngine: "apple-vision" } : {}),
          });
          continue;
        }
        if (scannedAssetIds.has(assetId)) continue;
        if (isPreexistingAsset(entry)) continue;
      }
      fresh.push(target);
    }
    if (fresh.length > 0) void runAll(fresh);
  }, [enabled, editorRef, store, runAll]);

  return { scan, toast };
}
