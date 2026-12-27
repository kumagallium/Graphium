// 綴じた PDF のページごとの文字と、読んでいる最中の進み。詳細の欄と、右パネルの「ページの文字」が使う。
// 1 ページずつ、画像と同じ待ち行列で読む。画面を閉じても読み続け、開き直すと続きの進みが出る。

import { useCallback, useEffect, useState } from "react";
import { useT } from "../../i18n";
import { useOptionalAiAvailable } from "../ai-assistant/store";
import { MEDIA_INDEX_CHANGED_EVENT, readMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { AiReadExcludedError } from "../media-ocr/ai-read-errors";
import { AiReadTimeoutError } from "../media-ocr/ai-read";
import { queueAiReadByUser } from "../media-ocr/ai-read-entry";
import { cancelAiReads, lastAiReadError, pendingAiReads, subscribeAiReadQueue } from "../media-ocr/ai-read-queue";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { mediaAiBlockReason } from "../source-trust/ai-gate";
import { unreadPages } from "./page-reading";
import { pageTextsInIndex, type PageTexts } from "./page-text-format";
import { loadPageTexts } from "./page-text-store";

export type BookletEntry = MediaIndexEntry & { booklet: { pages: number } };

export function usePageTexts(entry: BookletEntry) {
  const t = useT();
  const canRead = useOptionalAiAvailable(() => false);
  const { fileId } = entry;
  // どの PDF の文字かを一緒に持つ（別の PDF に替わった直後に、前の文字を出さない）
  const [loaded, setLoaded] = useState<{ fileId: string; texts: PageTexts } | null>(null);
  const [pending, setPending] = useState(() => pendingAiReads(fileId));
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let alive = true;
    let latest = 0;
    setBlocked(false);
    // 渡された entry は開いたときのもの。文字は裏で増えるので、索引から引き直す
    const reload = async () => {
      const mine = ++latest;
      const found = (await readMediaIndex().catch(() => null))?.media.find((m) => m.fileId === fileId);
      const texts = await loadPageTexts(found ?? entry);
      if (alive && mine === latest) setLoaded({ fileId, texts });
    };
    const onQueue = () => setPending(pendingAiReads(fileId));
    onQueue();
    void reload();
    const onIndex = () => void reload();
    const off = subscribeAiReadQueue(onQueue);
    window.addEventListener(MEDIA_INDEX_CHANGED_EVENT, onIndex);
    return () => { alive = false; off(); window.removeEventListener(MEDIA_INDEX_CHANGED_EVENT, onIndex); };
    // entry は親が描き直すたびに新しい参照で来る。そのたびに読み直すと、画面が作り直される
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  const texts = loaded?.fileId === fileId ? loaded.texts : pageTextsInIndex(entry);
  const total = entry.booklet.pages;
  const unread = unreadPages(total, texts);
  const failure = lastAiReadError(fileId);
  const error = blocked || failure instanceof AiReadExcludedError ? t("trust.materialBlocked")
    : failure === undefined ? null
    : failure instanceof AiReadTimeoutError ? t("ocr.aiTimeout")
    : failure instanceof CleanupMessageError ? failure.message
    : t("ocr.aiFailed");

  const readPages = useCallback(async (pages: number[]) => {
    // 「参照しない」の PDF は 1 ページも積まない（送る直前にも、ページごとに見る）
    if (await mediaAiBlockReason(fileId)) { setBlocked(true); return; }
    setBlocked(false);
    queueAiReadByUser(pages.map((page) => ({ fileId, mimeType: "application/pdf", page })));
  }, [fileId]);

  return { texts, total, unread, pending, error, canRead, readPages, stop: () => cancelAiReads(fileId) };
}
