// 綴じた PDF の「ページの文字」（見た目だけ）。素材の全画面の右パネルに出す。
// 左の PDF でいま見ているページの文字だけを出す。全ページをつなげて出さないのは、
// 元のページと見比べられず、数十〜数百ページでは目当てのページも探せないため。

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/ui/button";
import { IconButton } from "@/ui/icon-button";
import { useT } from "../../i18n";
import { buildMarkdownComponents } from "../ai-assistant/panel";

export type BookletPageTextViewProps = {
  /** いま見ているページ（1 始まり） */
  page: number;
  total: number;
  /** 文字にし終えたページ数 */
  read: number;
  /** このページの文字。undefined はまだ文字にしていない、空文字は文字の無いページ */
  text?: string;
  model?: string;
  /** 待っているページ数（いまの 1 ページを含む）。0 なら動いていない */
  pending: number;
  error?: string | null;
  canRead: boolean;
  onReadPage: () => void;
  onReadRest: () => void;
  onStop: () => void;
  onCopy: (text: string) => Promise<void> | void;
};

const components = buildMarkdownComponents(undefined);

export function BookletPageTextView({ page, total, read, text, model, pending, error, canRead, onReadPage, onReadRest, onStop, onCopy }: BookletPageTextViewProps) {
  const t = useT();
  const [copied, setCopied] = useState<number | null>(null);
  const rest = total - read;
  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-testid="booklet-page-text">
      <div className="flex h-9 shrink-0 items-center justify-between px-3">
        <span className="font-medium tabular-nums text-foreground">{t("booklet.pageOf", { page: String(page), total: String(total) })}</span>
        {text && (
          <IconButton size="sm" aria-label={t(copied === page ? "booklet.copied" : "booklet.copyPage")} onClick={() => void Promise.resolve(onCopy(text)).then(() => setCopied(page), () => {})}>
            {copied === page ? <Check /> : <Copy />}
          </IconButton>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-4 text-sm leading-relaxed text-foreground">
        {text ? (
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
        ) : text === "" ? (
          <p className="text-xs text-muted-foreground">{t("booklet.pageBlank")}</p>
        ) : (
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>{t("booklet.pageUnread")}</p>
            {canRead && pending === 0 && <Button variant="outline" size="sm" onClick={onReadPage}>{t("booklet.readThisPage")}</Button>}
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-1 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
        {/* 右端はアプリの「＋」ボタンが重なるので、押すところを左に寄せて空ける */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pr-14">
          {pending > 0 ? (
            <>
              <span role="status">{t("booklet.reading", { n: String(pending) })}</span>
              <button type="button" onClick={onStop} className="shrink-0 whitespace-nowrap underline hover:text-foreground">{t("booklet.stopReading")}</button>
            </>
          ) : (
            <>
              <span>{t("booklet.pagesDone", { n: String(read) })}</span>
              {canRead && rest > 0 && <button type="button" onClick={onReadRest} className="underline hover:text-foreground">{t("booklet.readRest", { n: String(rest) })}</button>}
            </>
          )}
        </div>
        {text && model && <p className="truncate">{t("ocr.readByAi", { model })}</p>}
        {error && pending === 0 && <p role="alert" className="text-destructive">{error}</p>}
      </div>
    </div>
  );
}
