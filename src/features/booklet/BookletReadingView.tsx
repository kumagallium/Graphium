// 綴じた PDF の「AI で読む」の欄（見た目だけ）。素材の詳細に出る。
// 画像の「AI で読む」と同じ並び: 読んだモデル → 読んだ文字 → 押すところ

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
  onRead: () => void;
  onStop: () => void;
};

const link = "text-[11px] text-muted-foreground underline hover:text-foreground";

export function BookletReadingView({ total, read, pending, text, model, error, canRead, onRead, onStop }: BookletReadingViewProps) {
  const t = useT();
  const rest = total - read;
  return (
    <div className="text-xs text-muted-foreground" data-testid="booklet-reading">
      {read > 0 && (
        <span className="mb-0.5 block text-[11px]">
          {model ? `${t("ocr.readByAi", { model })} · ` : ""}{t("booklet.readCount", { read: String(read), total: String(total) })}
        </span>
      )}
      {text && (
        <details>
          <summary className="cursor-pointer text-[11px]">{t("booklet.readText")}</summary>
          <span className="block whitespace-pre-wrap break-words">{text}</span>
        </details>
      )}
      {pending > 0 ? (
        <span className="mt-1 flex items-center gap-2 text-[11px]">
          <span role="status">{t("booklet.reading", { n: String(pending) })}</span>
          <button onClick={onStop} className={link}>{t("booklet.stopReading")}</button>
        </span>
      ) : canRead ? (
        <button onClick={onRead} className={`mt-1 ${link}`} data-tooltip={t("booklet.readHelp")}>
          {read === 0 ? t("booklet.read", { n: String(total) }) : rest > 0 ? t("booklet.readRest", { n: String(rest) }) : t("booklet.readAgain", { n: String(total) })}
        </button>
      ) : null}
      {error && pending === 0 && <span role="alert" className="mt-1 block text-[11px] text-destructive">{error}</span>}
    </div>
  );
}
