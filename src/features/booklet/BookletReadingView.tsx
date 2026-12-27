// 綴じた PDF の「AI で文字にする」の欄（見た目だけ）。素材の詳細と、PDF ができた直後の画面に出る。
// 画像の「AI で文字にする」と同じ並び: モデル → 文字 → 押すところ

import { ScanText } from "lucide-react";
import { Button } from "@/ui/button";
import { useT } from "../../i18n";

export type BookletReadingViewProps = {
  total: number;
  /** 読み終えたページ数 */
  read: number;
  /** 読むのを待っているページ数（読んでいる最中の 1 ページを含む）。0 なら動いていない */
  pending: number;
  text?: string;
  model?: string;
  error?: string | null;
  canRead: boolean;
  /** PDF ができた直後の画面。ボタンを大きく出し、AI に送ることを隠さず書く */
  prominent?: boolean;
  onRead: () => void;
  onStop: () => void;
  /** 右パネルの「ページの文字」を開く。あるときは、この欄に全文を出さない */
  onOpenText?: () => void;
};

const link = "text-[11px] text-muted-foreground underline hover:text-foreground";

export function BookletReadingView({ total, read, pending, text, model, error, canRead, prominent = false, onRead, onStop, onOpenText }: BookletReadingViewProps) {
  const t = useT();
  const rest = total - read;
  const label = read === 0 ? t("booklet.read", { n: String(total) }) : rest > 0 ? t("booklet.readRest", { n: String(rest) }) : t("booklet.readAgain", { n: String(total) });
  // できた直後の画面では、終わったあとの「し直す」を勧めない
  const offer = canRead && !(prominent && rest === 0);
  // できた直後の画面で出すものが無いとき（AI をつないでいないなど）は、欄ごと出さない
  if (prominent && !offer && read === 0 && pending === 0 && !error) return null;
  return (
    <div className={`text-xs text-muted-foreground ${prominent ? "border-b border-border pb-4" : ""}`} data-testid="booklet-reading">
      {read > 0 && (
        <span className={`block text-[11px] ${prominent ? "mb-2" : "mb-0.5"}`}>
          {model ? `${t("ocr.readByAi", { model })} · ` : ""}{t("booklet.readCount", { read: String(read), total: String(total) })}
        </span>
      )}
      {text && !prominent && onOpenText && (
        <Button variant="outline" size="sm" className="my-1.5" onClick={onOpenText}><ScanText />{t("booklet.openText")}</Button>
      )}
      {text && !prominent && !onOpenText && (
        <details>
          <summary className="cursor-pointer text-[11px]">{t("booklet.readText")}</summary>
          <span className="block whitespace-pre-wrap break-words">{text}</span>
        </details>
      )}
      {pending > 0 ? (
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px]">
          <span role="status">{t("booklet.reading", { n: String(pending) })}</span>
          <button onClick={onStop} className={`shrink-0 whitespace-nowrap ${link}`}>{t("booklet.stopReading")}</button>
        </span>
      ) : !offer ? null : prominent ? (
        <Button variant="outline" size="sm" onClick={onRead}><ScanText />{label}</Button>
      ) : (
        <button onClick={onRead} className={`mt-1 ${link}`} data-tooltip={t("booklet.readHelp")}>
          {label}
        </button>
      )}
      {prominent && (pending > 0 || offer) && <p className="mt-1.5">{t(pending > 0 ? "booklet.readKeepsGoing" : "booklet.readHelp")}</p>}
      {error && pending === 0 && <span role="alert" className="mt-1 block text-[11px] text-destructive">{error}</span>}
    </div>
  );
}
