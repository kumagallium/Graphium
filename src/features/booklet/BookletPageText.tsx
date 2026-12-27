// 素材の全画面の右パネル「ページの文字」（中身）。左の PDF でいま見ているページの文字を出す。

import { BookletPageTextView } from "./BookletPageTextView";
import { usePageTexts, type BookletEntry } from "./use-page-texts";

export function BookletPageText({ entry, page }: { entry: BookletEntry; page: number }) {
  const { texts, total, unread, pending, error, canRead, readPages, stop } = usePageTexts(entry);
  const shown = texts.get(page);
  return (
    <BookletPageTextView
      page={page} total={total} read={total - unread.length} text={shown?.text} model={shown?.by}
      pending={pending} error={error} canRead={canRead}
      onReadPage={() => void readPages([page])} onReadRest={() => void readPages(unread)} onStop={stop}
      onCopy={(text) => navigator.clipboard.writeText(text)}
    />
  );
}
