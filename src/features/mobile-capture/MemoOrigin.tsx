// メモのカードの下に出す「出どころ」の段。引用した文と、元の資料への戻り口を並べる。
// 押す前に、どこが開くか（引用した文・ページ・先頭・ノート）を言葉で示す。

import { useT } from "../../i18n";
import type { CaptureEntry } from "./capture-store";
import { memoLanding, memoQuoteText, memoRepeatsQuote, type MemoLanding } from "./memo-landing";
import type { MemoSourceView } from "./memo-source";
import { memoTargetIcon } from "./MemoTargetChip";

const LANDING_KEY = {
  quote: "memoOrigin.openQuote",
  page: "memoOrigin.openPage",
  top: "memoOrigin.openTop",
  asset: "memoOrigin.openAsset",
  note: "memoOrigin.openNote",
  assetMissing: "memoOrigin.assetMissing",
  noteMissing: "memoOrigin.noteMissing",
} as const satisfies Record<MemoLanding, string>;

export function MemoOrigin({
  memo,
  sources,
  onOpen,
}: {
  memo: Pick<CaptureEntry, "text" | "sourceAsset" | "editHistory">;
  /** 付け先（具体的なものから順。memoSources の結果） */
  sources: MemoSourceView[];
  onOpen?: (source: MemoSourceView) => void;
}) {
  const t = useT();
  if (sources.length === 0) return null;
  const quote = memoQuoteText(memo);
  return (
    <div className="mt-4 border-t border-border pt-3 text-xs" data-test="memoOrigin">
      {quote && !memoRepeatsQuote(memo.text, quote) && (
        <figure className="mb-3">
          <figcaption className="mb-1 text-muted-foreground">{t("memoOrigin.quoteLabel")}</figcaption>
          <blockquote className="whitespace-pre-wrap border-l-2 border-border pl-3 text-sm leading-relaxed text-foreground">
            {quote}
          </blockquote>
        </figure>
      )}
      <ul className="space-y-1">
        {sources.map((source, i) => {
          const Icon = memoTargetIcon(source.kind, source.assetType);
          const landing = memoLanding(source);
          const page = source.page === undefined ? null : t("memoTarget.page", { page: String(source.page) });
          const action = t(LANDING_KEY[landing], { page: String(source.page ?? "") });
          const body = (
            <>
              <span className="flex min-w-0 max-w-full items-center gap-1.5">
                <Icon size={12} className="shrink-0" aria-hidden />
                <span className="truncate">{source.label}</span>
                {/* 「p.3 を開く」と書くときは、ページを二度書かない */}
                {page && landing !== "page" && <span className="shrink-0 tabular-nums">{page}</span>}
              </span>
              <span className={source.open && onOpen ? "shrink-0 text-primary group-hover:underline" : "shrink-0"}>
                {action}
              </span>
            </>
          );
          // 名前が長くても行き先の言葉は切らない。並ばない幅では次の行へ送る
          const row = "flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 py-1 text-left text-muted-foreground";
          return (
            <li key={i}>
              {source.open && onOpen ? (
                <button type="button" className={`group ${row}`} onClick={() => onOpen(source)}>
                  {body}
                </button>
              ) : (
                <div className={row}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
