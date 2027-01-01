// チャットの入力欄に添える画像（送る前の分）の状態。
//
// ノートのチャット（ai-assistant/panel.tsx）とノートなしのチャット
// （standalone-chat/StandaloneChatComposer.tsx）の両方で同じものを使う。
// 送る前の画像は縮小した data URL のままメモリに持ち、保存（media-text）は送るときに
// commit() で行う。保存に失敗したら入力欄の文章も画像も残したまま知らせる
// （呼び出し側は commit が参照を返したときだけ入力欄を空にする）。

import { useCallback, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { useT } from "../../i18n";
import type { ChatImageRef } from "../../lib/document-types";
import { getActiveProvider } from "../../lib/storage/registry";
import { encodeChatImage, isAcceptableImageFile, MAX_IMAGES_PER_MESSAGE, type EncodedChatImage } from "./encode";
import { savePendingChatImages } from "./storage";
import { chatDragKindOf, chatFileKindOf } from "./attach-kind";

export type PendingChatImage = EncodedChatImage & {
  id: string;
  name?: string;
};

/**
 * ドラッグ中のものを入力欄で受け取るか。
 * 画像だけのときは受け取る。documents が有効なら、PDF・Word・Excel・PowerPoint・区切りテキストも受け取る。
 * ドラッグの間は MIME でしか種類が分からないので、MIME が空・知らない種類のもの（動画・音声・
 * フォルダ・見分けられないもの）が 1 つでも混ざれば受け取らず、画面全体の取り込み（投入口）に任せる
 */
function isAcceptableDrag(e: DragEvent, withDocuments: boolean): boolean {
  const dt = e.dataTransfer;
  if (!dt || !Array.from(dt.types ?? []).includes("Files")) return false;
  const items = Array.from(dt.items ?? []).filter((i) => i.kind === "file");
  if (items.length === 0) return false;
  return items.every((i) => {
    const kind = chatDragKindOf(i.type);
    return kind === "image" || (withDocuments && kind === "document");
  });
}

/** 素材に入れたファイル（会話に添える相手） */
export type ChatAttachedAsset = {
  fileId: string;
  name: string;
  /** MediaType（pdf / document / data） */
  type: string;
};

/**
 * 文書を素材に入れて会話に添える口。渡すと入力欄は画像のほかに PDF・Word・Excel・PowerPoint・区切りテキストも受ける。
 * upload は既存の素材の登録（同じ中身が既にあれば登録し直さず既存を返す）、onAttached は入れ終えたときに呼ぶ。
 * targetKey は「いまの添える先」（会話の id など）。入れ始めた時点のキーを onAttached に渡し返すので、
 * 入れている間に会話が変わったかを受け取り側が判定できる
 */
export type ChatDocumentIntake = {
  upload: (file: File) => Promise<{ fileId: string; entry: { name: string; type: string } }>;
  targetKey: string;
  onAttached: (asset: ChatAttachedAsset, targetKey: string) => void;
};

/** 素材に入れている途中のファイル（チップに「入れています」を出す） */
export type UploadingChatFile = { id: string; name: string };

export function useChatImageInput(
  opts: {
    disabled?: boolean;
    documents?: ChatDocumentIntake;
    /** 最初から並べておく画像（前の書きかけを戻すとき） */
    initialImages?: readonly PendingChatImage[];
  } = {},
) {
  const t = useT();
  const [images, setImages] = useState<PendingChatImage[]>(() => [...(opts.initialImages ?? [])]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // 縮小中の枚数。縮小中は送れない（送った後に画像だけ入力欄へ残るのを防ぐ）
  const [encoding, setEncoding] = useState(0);
  const [saving, setSaving] = useState(false);
  // 素材に入れている途中の文書
  const [uploading, setUploading] = useState<UploadingChatFile[]>([]);
  const documentsRef = useRef(opts.documents);
  documentsRef.current = opts.documents;
  // 子要素をまたぐと dragleave が連続で来るので、入った回数で数える
  const dragDepth = useRef(0);
  // 上限の数え方: 並んでいる枚数＋縮小中の枚数。連続で貼ったときも正しく数えるため ref で持つ
  const countRef = useRef(opts.initialImages?.length ?? 0);
  // clear() のたびに進める。古い世代の縮小が後から終わっても並べない
  const generationRef = useRef(0);

  const addImages = useCallback(
    async (files: readonly File[]) => {
      if (opts.disabled || files.length === 0) return;
      setError(null);
      const generation = generationRef.current;
      for (const file of files) {
        if (countRef.current >= MAX_IMAGES_PER_MESSAGE) {
          setError(t("chatImages.tooMany", { max: String(MAX_IMAGES_PER_MESSAGE) }));
          return;
        }
        countRef.current += 1;
        setEncoding((n) => n + 1);
        const encoded = await encodeChatImage(file);
        setEncoding((n) => Math.max(0, n - 1));
        if (generation !== generationRef.current) return; // 送信・取り消しで空にされた後
        if (typeof encoded === "string") {
          countRef.current -= 1;
          setError(
            t(
              encoded === "not-image"
                ? "chatImages.notImage"
                : encoded === "too-large"
                  ? "chatImages.tooLarge"
                  : "chatImages.unreadable",
            ),
          );
          continue;
        }
        // 貼り付けの画像は "image.png" という仮の名前しか持たないので名前に使わない
        const name = file.name && !/^image\.(png|jpe?g|gif|webp)$/i.test(file.name) ? file.name : undefined;
        setImages((prev) => [...prev, { ...encoded, id: crypto.randomUUID(), ...(name ? { name } : {}) }]);
      }
    },
    [opts.disabled, t],
  );

  /** 文書を 1 件ずつ素材に入れて、入れ終えたものから会話に添える。失敗したら知らせて次へ（入力した文章は触らない） */
  const addDocuments = useCallback(
    async (files: readonly File[]) => {
      const docs = documentsRef.current;
      if (!docs || files.length === 0) return;
      // 添える先は入れ始めた時点のもので固定する（入れている間に会話が変わっても別の会話に付けない）
      const startKey = docs.targetKey;
      const queued = files.map((file) => ({ file, id: crypto.randomUUID() }));
      setUploading((prev) => [...prev, ...queued.map((q) => ({ id: q.id, name: q.file.name }))]);
      for (const { file, id } of queued) {
        try {
          const saved = await docs.upload(file);
          docs.onAttached({ fileId: saved.fileId, name: saved.entry.name, type: saved.entry.type }, startKey);
        } catch {
          setError(t("chatFiles.putFailed", { name: file.name }));
        } finally {
          setUploading((prev) => prev.filter((u) => u.id !== id));
        }
      }
    },
    [t],
  );

  /**
   * 落とした・選んだファイルを種類で振り分ける。画像は縮めて添える。documents があれば、
   * 文書は素材に入れて添える。それ以外は受け付けない（知らせる）
   */
  const addFiles = useCallback(
    async (files: readonly File[]) => {
      if (opts.disabled || files.length === 0) return;
      if (!opts.documents) return addImages(files);
      const images: File[] = [];
      const documents: File[] = [];
      let unsupported = false;
      for (const file of files) {
        const kind = chatFileKindOf(file);
        if (kind === "image") images.push(file);
        else if (kind === "document") documents.push(file);
        else unsupported = true;
      }
      setError(null);
      // それぞれ最初の await までは同期で走る（画像側が知らせを消す）ので、受け付けない種類の知らせはその後に出す
      const work = Promise.all([addImages(images), addDocuments(documents)]);
      if (unsupported) setError(t("chatFiles.unsupported"));
      await work;
    },
    [opts.disabled, opts.documents, addImages, addDocuments, t],
  );

  const remove = useCallback((id: string) => {
    setImages((prev) => {
      if (!prev.some((i) => i.id === id)) return prev;
      countRef.current = Math.max(0, countRef.current - 1);
      return prev.filter((i) => i.id !== id);
    });
    setError(null);
  }, []);

  const clear = useCallback(() => {
    generationRef.current += 1;
    countRef.current = 0;
    setImages([]);
    setEncoding(0);
    setError(null);
  }, []);

  /**
   * 送る直前に呼ぶ。画像を保存して参照を返す（画像が無ければ空配列）。
   * 保存に失敗したらエラーを出して null を返す（入力欄は呼び出し側が残す）。
   */
  const commit = useCallback(async (): Promise<ChatImageRef[] | null> => {
    if (images.length === 0) return [];
    setSaving(true);
    try {
      return await savePendingChatImages(getActiveProvider(), images);
    } catch {
      setError(t("chatImages.saveFailed"));
      return null;
    } finally {
      setSaving(false);
    }
  }, [images, t]);

  /**
   * 入力欄の onPaste。画像だけのクリップボード（スクリーンショット・画像のコピー）のときに
   * 受け取る。表計算や文書からのコピーは文字と一緒に画像も載ることが多いので、
   * 文字があれば文字の貼り付けを優先する
   */
  const onPaste = useCallback(
    (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => isAcceptableImageFile(f));
      if (files.length === 0) return;
      if ((e.clipboardData?.getData("text/plain") ?? "").trim()) return;
      e.preventDefault();
      void addFiles(files);
    },
    [addFiles],
  );

  /**
   * 入力欄を包む要素に付ける。画像（documents があれば文書も）のファイルだけのドラッグを受け取り、
   * 画面全体の取り込み（投入口）には渡さない。それ以外が混ざるドラッグはこれまでどおり取り込みへ
   */
  const withDocuments = !!opts.documents;
  const dropHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (opts.disabled || !isAcceptableDrag(e, withDocuments)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => {
      if (opts.disabled || !isAcceptableDrag(e, withDocuments)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent) => {
      if (!isAcceptableDrag(e, withDocuments)) return;
      e.stopPropagation();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!isAcceptableDrag(e, withDocuments)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDragging(false);
      if (opts.disabled) return;
      void addFiles(Array.from(e.dataTransfer.files));
    },
  };

  return {
    images,
    error,
    setError,
    dragging,
    /** 縮小中・保存中・素材に入れている途中（送信ボタンを止める） */
    busy: encoding > 0 || saving || uploading.length > 0,
    /** 素材に入れている途中の文書 */
    uploading,
    addFiles,
    remove,
    clear,
    commit,
    onPaste,
    dropHandlers,
  };
}

export type ChatImageInput = ReturnType<typeof useChatImageInput>;
