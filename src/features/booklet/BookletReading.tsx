// 綴じた PDF を AI で文字にする欄（中身）。素材の詳細と、PDF ができた直後の画面に出る。1 ページずつ、画像と同じ待ち行列で読む。
// 欄を閉じても読み続け、開き直すと続きの進みが出る。

import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { useOptionalAiAvailable } from "../ai-assistant/store";
import { MEDIA_INDEX_CHANGED_EVENT, readMediaIndex, type MediaIndexEntry } from "../asset-browser/media-index";
import { AiReadExcludedError, AiReadFullError } from "../media-ocr/ai-read-errors";
import { AiReadTimeoutError } from "../media-ocr/ai-read";
import { queueAiReadByUser } from "../media-ocr/ai-read-entry";
import { cancelAiReads, lastAiReadError, pendingAiReads, subscribeAiReadQueue } from "../media-ocr/ai-read-queue";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { mediaAiBlockReason } from "../source-trust/ai-gate";
import { BookletReadingView } from "./BookletReadingView";
import { readingsOf, unreadPages } from "./page-reading";

export type BookletEntry = MediaIndexEntry & { booklet: { pages: number } };

export function BookletReading({ entry, prominent }: { entry: BookletEntry; prominent?: boolean }) {
  const t = useT();
  const aiAvailable = useOptionalAiAvailable(() => false);
  const { fileId } = entry;
  const [latest, setLatest] = useState(entry);
  const [pending, setPending] = useState(() => pendingAiReads(fileId));
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let alive = true;
    setLatest(entry);
    setBlocked(false);
    // 渡された entry は開いたときのもの。読みは裏で増えるので、索引から引き直す
    const reload = () => void readMediaIndex().then((index) => {
      const found = index?.media.find((m) => m.fileId === fileId);
      if (alive && found) setLatest(found as typeof entry);
    }).catch(() => {});
    const onQueue = () => setPending(pendingAiReads(fileId));
    onQueue();
    reload();
    const off = subscribeAiReadQueue(onQueue);
    window.addEventListener(MEDIA_INDEX_CHANGED_EVENT, reload);
    return () => { alive = false; off(); window.removeEventListener(MEDIA_INDEX_CHANGED_EVENT, reload); };
    // entry は親が描き直すたびに新しい参照で来る。そのたびに開いたときの中身へ戻すと、文字の欄が消えて閉じる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  const total = entry.booklet.pages;
  const readings = readingsOf(latest);
  const unread = unreadPages(total, readings);
  const failure = lastAiReadError(fileId);
  const error = blocked || failure instanceof AiReadExcludedError ? t("trust.materialBlocked")
    : failure === undefined ? null
    : failure instanceof AiReadFullError ? t("booklet.readFull")
    : failure instanceof AiReadTimeoutError ? t("ocr.aiTimeout")
    : failure instanceof CleanupMessageError ? failure.message
    : t("ocr.aiFailed");

  const read = async () => {
    // 「参照しない」の PDF は 1 ページも積まない（送る直前にも、ページごとに見る）
    if (await mediaAiBlockReason(fileId)) { setBlocked(true); return; }
    setBlocked(false);
    const pages = unread.length > 0 ? unread : Array.from({ length: total }, (_, i) => i + 1);
    queueAiReadByUser(pages.map((page) => ({ fileId, mimeType: "application/pdf", page })));
  };

  return (
    <BookletReadingView
      total={total} read={total - unread.length} pending={pending} error={error} canRead={aiAvailable} prominent={prominent}
      text={readings.size > 0 ? latest.ocrText : undefined} model={readings.size > 0 ? latest.ocrTextBy?.slice(0, 200) : undefined}
      onRead={() => void read()} onStop={() => cancelAiReads(fileId)}
    />
  );
}
