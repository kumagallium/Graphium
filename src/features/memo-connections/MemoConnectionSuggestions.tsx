// 右パネルのメモの並びの下に出す「関連メモ」の段（見た目だけの部品）。
// いま開いているノート・素材に付けたメモ（own）に対して、ほかの場所で書いたメモ（candidate）を少数だけ並べる。
// - 探しに行く場所ではなく、目に入る場所。通知・件数の印は出さず、色も控えめにする
// - 相手のメモは原文をそのまま見せる（AI の一言は、押して選び直したときだけ、AI と明示して添える）
// - 「つなげる」は押すだけで完結する。一言はつなげたあとにだけ現れ、書かなくてもよい
// 候補の選び方・保存先は持たない（呼び出し側が渡す）。

import { useState, type KeyboardEvent } from "react";
import { FileText, Spline } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDateTime } from "../../lib/format-datetime";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useT } from "../../i18n";

/** 候補 1 件 = 開いている側のメモ（own）と、相手のメモ（candidate）の組 */
export type MemoConnectionCandidate = {
  /** 組のキー（own と candidate の id から呼び出し側が作る） */
  key: string;
  /** 開いているノート・素材に付けたメモ */
  own: { id: string; text: string };
  /** 相手のメモ（ほかの場所で書いたもの） */
  /** kind = "note" なら相手はノート（text は題、createdAt は更新日時） */
  candidate: { id: string; kind?: "note"; text: string; createdAt: string; sourceLabel?: string };
  /** AI が選んだときの、似ている点の一言（AI 由来の候補だけ） */
  reason?: string;
  /** どこから来た候補か（near = 埋め込みの近い順・spread = 散らして拾った相手・ai）。記録用で画面には出さない */
  origin?: "near" | "spread" | "ai";
};

/** 残した組。note は本人の一言（無くてもよい） */
export type SavedMemoConnection = { note?: string };

export type MemoConnectionSuggestionsProps = {
  candidates: readonly MemoConnectionCandidate[];
  /** 残した組（キー → 記録）。無いキーは残していない */
  saved: Readonly<Record<string, SavedMemoConnection>>;
  /** 残す・外す（残していれば外す） */
  onToggle: (key: string) => void;
  /** 一言を書く・消す（空文字で消す） */
  onNoteChange: (key: string, note: string) => void;
  /** 相手のメモを開く（任意） */
  onOpen?: (candidateId: string) => void;
  /**
   * 開いている側のメモ（組の相手）をいつ添えるか。
   * - "kept"（既定）: 残したあとだけ。残す前は「つなげる」ボタンのツールチップで分かる
   * - "always": いつも（すぐ上に同じメモが並ぶ場所では繰り返しになる）
   * - "never": 出さない（メモが 1 件だけの場所）
   */
  showOwn?: "kept" | "always" | "never";
  /**
   * 置き方。
   * - "section"（既定）: 見出しつきの独立した段
   * - "inline": 1 件のメモのすぐ下に、字下げして並べる（どのメモへの候補かが位置で分かる。
   *   組の相手の枠は出さない）
   */
  variant?: "section" | "inline";
  /**
   * 最初から見せる、残していない候補の数（省略時は全部見せる）。
   * 超えたぶんは「ほか n 件」を押すと出る。残した組は数に入れず、いつも見せる
   */
  collapseAfter?: number;
  /** 見出しの差し替え（省略時は「関連メモ」。相手にノートがあれば「関連メモ・ノート」） */
  heading?: string;
  className?: string;
};

/** 先頭の 1 行（空行は飛ばす） */
function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
}

export function NoteField({
  note,
  onCommit,
  variant = "plain",
}: {
  note: string | undefined;
  onCommit: (note: string) => void;
  /** edge = つなげたメモの一覧で、線の上に置く丸い札の形 */
  variant?: "plain" | "edge";
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note ?? "");
  const { compositionHandlers, isImeKey } = useImeEnterGuard();

  if (editing) {
    const commit = () => {
      onCommit(draft.trim());
      setEditing(false);
    };
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // 右パネルの外側（素材の全画面など）を Esc で閉じさせない
          if (e.key === "Escape") e.stopPropagation();
          // 変換の確定・取り消しのキーでは閉じない。WebKit（デスクトップ版）は確定の Enter が
          // isComposing=false で届くので、共通のガードで見分ける（lib/ime-enter.ts）
          if (isImeKey(e)) return;
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setDraft(note ?? "");
            setEditing(false);
          }
        }}
        {...compositionHandlers}
        placeholder={t("memoConnection.notePlaceholder")}
        aria-label={t("memoConnection.addNote")}
        className={cn(
          "w-full border bg-transparent text-xs text-foreground placeholder:text-text-tertiary focus:outline-none focus:border-primary",
          variant === "edge" ? "rounded-2xl border-primary/40 px-2.5 py-0.5" : "mt-1.5 rounded-md border-border-subtle px-2 py-1",
        )}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setDraft(note ?? "");
        setEditing(true);
      }}
      className={cn(
        "block max-w-full text-left text-xs",
        variant === "edge"
          ? cn(
              "rounded-2xl border px-2.5 py-0.5 transition-colors duration-200",
              note
                ? "border-transparent bg-primary/10 text-foreground hover:bg-primary/15"
                : "border-dashed border-border text-text-tertiary hover:border-primary/40 hover:text-foreground",
            )
          : cn("mt-1.5", note ? "text-foreground" : "text-text-tertiary hover:text-foreground"),
      )}
      data-tooltip={note ? t("memoConnection.editNote") : undefined}
    >
      {note || t("memoConnection.addNote")}
    </button>
  );
}

export function MemoConnectionSuggestions({
  candidates,
  saved,
  onToggle,
  onNoteChange,
  onOpen,
  showOwn = "kept",
  variant = "section",
  collapseAfter,
  heading: headingOverride,
  className,
}: MemoConnectionSuggestionsProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  if (candidates.length === 0) return null;
  const inline = variant === "inline";
  const heading =
    headingOverride ??
    t(candidates.some((c) => c.candidate.kind === "note") ? "memoConnection.headingWithNotes" : "memoConnection.heading");

  // 畳むのは残していない候補だけ。開いたあとに残しても並びが動かないよう、元の順のまま隠す・見せるを決める
  let freshSeen = 0;
  let hiddenCount = 0;
  const visible = candidates.filter((c) => {
    if (saved[c.key] !== undefined) return true;
    freshSeen += 1;
    if (collapseAfter === undefined || expanded || freshSeen <= collapseAfter) return true;
    hiddenCount += 1;
    return false;
  });
  const collapsible = collapseAfter !== undefined && freshSeen > collapseAfter;

  return (
    <section
      className={cn("flex flex-col", inline && "mt-2 gap-1.5", className)}
      aria-label={heading}
      // メモの行が押せる場所でも、候補の操作で行を開かない
      onClick={inline ? (e) => e.stopPropagation() : undefined}
    >
      {inline ? (
        <div className="flex items-center gap-1 text-[10px] text-text-tertiary">
          <Spline size={10} className="shrink-0" />
          {heading}
        </div>
      ) : (
        // NoteMemosSection の段の見出しと同じ大きさ・色。件数は出さない
        <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold text-text-tertiary">
          {heading}
        </div>
      )}
      {visible.map(({ key, own, candidate, reason }) => {
        const record = saved[key];
        const kept = record !== undefined;
        const ownVisible = !inline && (showOwn === "always" || (showOwn === "kept" && kept));
        const keepUsage = kept
          ? t("reaction.remove")
          : t("memoConnection.keepWith", { text: firstLine(own.text) });
        const keepClick = () => onToggle(key);
        return (
          <div
            key={key}
            className={cn(
              "text-xs leading-[1.55]",
              inline
                ? "border-l-2 border-l-border-subtle py-0.5 pl-2.5 text-text-secondary"
                : "border-b border-border-subtle border-l-2 border-l-transparent py-2.5 pr-3 pl-2.5 text-foreground",
              kept && (inline ? "border-l-primary/50 text-foreground" : "border-l-primary/50 bg-accent/40"),
            )}
          >
            {ownVisible && (
              <span
                className="mb-1 inline-flex max-w-full items-center gap-1 rounded-full border border-border-subtle px-1.5 py-px text-[10px] text-text-tertiary"
                data-tooltip={own.text}
              >
                <Spline size={9} className="shrink-0" />
                <span className="truncate">{firstLine(own.text)}</span>
              </span>
            )}
            <p
              className={cn(
                "m-0 whitespace-pre-wrap break-words",
                // 字下げの形は場所を取らないよう 2 行まで。残したものは全文を見せる
                inline ? (kept ? "" : "line-clamp-2") : "line-clamp-3",
                onOpen && "cursor-pointer rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
              {...(onOpen
                ? {
                    role: "button",
                    tabIndex: 0,
                    onClick: () => onOpen(candidate.id),
                    onKeyDown: (e: KeyboardEvent) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      onOpen(candidate.id);
                    },
                  }
                : {})}
            >
              {candidate.kind === "note" && <FileText size={11} className="mr-1 inline align-[-1px] text-text-tertiary" aria-hidden />}
              {candidate.text}
            </p>
            {reason && (
              <p className="m-0 mt-0.5 text-xs text-text-tertiary">
                {t("memoConnection.aiReasonPrefix")}: {reason}
              </p>
            )}
            <div className={cn("flex items-center justify-between gap-2 text-[10px] text-text-tertiary", !inline && "mt-1")}>
              <span className="inline-flex min-w-0 items-center gap-2">
                {candidate.sourceLabel && <span className="truncate">{candidate.sourceLabel}</span>}
                <span className="whitespace-nowrap">{formatDateTime(candidate.createdAt)}</span>
              </span>
              <span className="-mr-1.5 inline-flex shrink-0 items-center gap-0.5">
                {/* 文字のボタン（アイコンは小さいと読めず、鎖は URL のリンクに見えるため。2026-12-04 に決定） */}
                <button
                  type="button"
                  aria-pressed={kept}
                  data-tooltip={t("memoConnection.keep")}
                  data-tooltip-usage={keepUsage}
                  className={cn(
                    "mr-1.5 h-7 rounded-lg px-2 text-[11px] text-text-tertiary transition-colors duration-200 hover:bg-accent hover:text-accent-foreground",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    kept && "bg-accent text-primary hover:text-primary",
                  )}
                  onClick={keepClick}
                >
                  {kept ? t("memoConnection.keptShort") : t("memoConnection.keepShort")}
                </button>
              </span>
            </div>
            {kept && <NoteField note={record.note} onCommit={(note) => onNoteChange(key, note)} />}
          </div>
        );
      })}
      {collapsible && (
        <button
          type="button"
          aria-expanded={expanded}
          className={cn(
            "self-start rounded-md text-[10px] text-text-tertiary hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            inline ? "pl-3" : "px-3 py-1.5",
          )}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? t("memoConnection.less") : t("memoConnection.more", { count: String(hiddenCount) })}
        </button>
      )}
    </section>
  );
}
