// 綴じた PDF を AI で文字にする欄（中身）。素材の詳細と、PDF ができた直後の画面に出る。

import { BookletReadingView } from "./BookletReadingView";
import { usePageTexts, type BookletEntry } from "./use-page-texts";

export type { BookletEntry };

export function BookletReading({ entry, prominent, onOpenText }: { entry: BookletEntry; prominent?: boolean; onOpenText?: () => void }) {
  const { texts, total, unread, pending, error, canRead, readPages, stop } = usePageTexts(entry);
  const read = () => readPages(unread.length > 0 ? unread : Array.from({ length: total }, (_, i) => i + 1));
  return (
    <BookletReadingView
      total={total} read={total - unread.length} pending={pending} error={error} canRead={canRead} prominent={prominent}
      model={[...texts.values()].pop()?.by}
      onRead={() => void read()} onStop={stop} onOpenText={onOpenText}
    />
  );
}
