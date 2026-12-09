// チャットの回答の中の ```html（言語 html / htm）のコードブロック
//
// 1 行のカードにして、コードは畳む（「コードを見る」で開く。高さは 240px ほどで止めて中でスクロール）。
// カードの下に「実行して見る」を付ける。押したときだけ枠を出す。
// 例外の自動実行: チャットで直接頼んだ（ブロックへ下書きを届ける先が無い）とき、いま書き終えた回答の
// 名前の書き置きがある最後の HTML は、押さなくても動かす（fresh-html.ts の目印がある間。カードが作り直されても動き直す。
// 「止める」を押すと目印が消え、動き直さない。開き直した会話では動かさない）。
// 動かしたあとに「ノートに残す」（ノートの横のチャット）／「新しいノートに」（ノートなしのチャット）を出す。
// 名前の書き置き（graphium-block）のある HTML は、カスタムブロックとして残す（文言も変える）。
// 書いている途中（streaming）は、カードに「HTML を書いています…」だけ出す（実行・残すは出さない）。
// ブロックへ下書きとして届いている間は、「ブロックに下書きを出しました」と「ブロックを見る」を出す。

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppWindow, Check, Loader2, NotebookPen } from "lucide-react";
import { useT } from "../../i18n";
import { HtmlPreviewRunner } from "./HtmlPreviewRunner";
import { parseBlockManifest } from "../custom-blocks/html-block";
import { styledCustomBlockHtml } from "../custom-blocks/base-style";
import { isCustomBlockHtml } from "../../blocks/mcp-app/html-keep";
import { dismissFreshHtml, isFreshHtml } from "./fresh-html";

export type KeepHtmlKind = "note" | "newNote";

/**
 * ノートの同じ名前のカスタムブロックを、この HTML で置き換える口（ノートの横のチャットだけが渡す）。
 * nameFor は描画のたびに呼ぶ表示の判定だけ（置き換え先がちょうど 1 つならその名前、無ければ null）。
 * 実際の置き換え先は run が押した時点の文書から決め直す
 */
export type HtmlReplaceHandlers = {
  nameFor: (source: string) => string | null;
  run: (source: string) => Promise<void>;
};

/**
 * ブロックへ届けた下書きの口（ノートの横のチャットだけが渡す）。
 * blockFor: この HTML が下書きとして出ているブロックの id（無ければ null）。subscribe は下書きの増減を知らせる。
 * show: そのブロックが見えるようにスクロールする
 */
export type HtmlDraftHandlers = {
  subscribe: (listener: () => void) => () => void;
  blockFor: (source: string) => string | null;
  show: (blockId: string) => void;
};

export function ChatHtmlPreview({
  source,
  onKeep,
  keepKind = "note",
  replace,
  draft,
  streaming,
}: {
  source: string;
  /** 動かした HTML をノートに残す。渡さなければボタンを出さない */
  onKeep?: (source: string) => Promise<void>;
  keepKind?: KeepHtmlKind;
  /** 同じ名前のカスタムブロックの置き換え（渡さなければ出さない） */
  replace?: HtmlReplaceHandlers;
  /** ブロックへ届けた下書きの口（渡さなければ「届けた」表示は出ない） */
  draft?: HtmlDraftHandlers;
  /** この回答がまだ書き終わっていない */
  streaming?: boolean;
}) {
  const t = useT();
  // 表示の判定だけ。書き置きの無い HTML・置き換え先が 1 つでないときは null
  const replaceName = onKeep && replace ? replace.nameFor(source) : null;
  // 名前の書き置きのある HTML だけ、既定の見た目を差し込んで動かす（残す前と残した後で同じ見た目。普通の HTML は今までどおり）
  const frameHtml = useMemo(() => (isCustomBlockHtml(source) ? styledCustomBlockHtml(source) : undefined), [source]);
  const name = useMemo(() => parseBlockManifest(source)?.name?.trim() || t("htmlPreview.cardName"), [source, t]);
  const [codeOpen, setCodeOpen] = useState(false);
  // 下書きとして出ているブロック（無ければ null）。下書きの増減で描き直す
  const deliveredTo = useSyncExternalStore(
    draft?.subscribe ?? NO_SUBSCRIBE,
    () => (draft ? draft.blockFor(source) : null),
    () => null,
  );
  // 書き終えたばかりの、チャットで直接頼んだ回答の HTML は、押さなくても動かす（目印がある間は、作り直されても動かす）
  const [autoRun, setAutoRun] = useState(false);
  useEffect(() => {
    if (streaming || deliveredTo || !isCustomBlockHtml(source)) return;
    if (isFreshHtml(source)) setAutoRun(true);
  }, [streaming, deliveredTo, source]);
  // 動いていたものを利用者が止めたら、目印を消す（動き直さない）。動き始める前の false では消さない
  const wasRunning = useRef(false);
  const onRunningChange = useCallback(
    (running: boolean) => {
      if (wasRunning.current && !running) {
        dismissFreshHtml(source);
        setAutoRun(false);
      }
      wasRunning.current = running;
    },
    [source],
  );
  return (
    <div className="my-1.5" data-test="chat-html-preview">
      <div className="flex min-h-[26px] flex-wrap items-center gap-1.5 rounded border border-border bg-background/60 px-2 py-0.5" data-test="chat-html-card">
        <AppWindow size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" />
        <span className="min-w-0 max-w-full truncate text-xs font-medium text-foreground">{name}</span>
        {streaming && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
            <Loader2 size={10} className="animate-spin" />
            {t("htmlPreview.writing")}
          </span>
        )}
        <button
          type="button"
          onClick={() => setCodeOpen((v) => !v)}
          aria-expanded={codeOpen}
          className="ml-auto rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          data-test="chat-html-code-toggle"
        >
          {codeOpen ? t("htmlPreview.hideCode") : t("htmlPreview.viewCode")}
        </button>
      </div>
      {codeOpen && (
        <pre className="mt-1 max-h-[240px] overflow-auto rounded bg-background/60 p-2 text-xs font-mono" data-test="chat-html-code">
          <code className="language-html">{source}</code>
        </pre>
      )}
      {!streaming && deliveredTo && (
        <div className="mt-1 flex items-center gap-2 px-1 text-xs text-primary" data-test="chat-html-delivered">
          <span role="status" className="flex items-center gap-1">
            <Check size={10} />
            {t("htmlPreview.draftDelivered")}
          </span>
          <button
            type="button"
            onClick={() => draft?.show(deliveredTo)}
            className="rounded px-1.5 py-0.5 text-xs text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
            data-test="chat-html-show-block"
          >
            {t("htmlPreview.draftShow")}
          </button>
        </div>
      )}
      {!streaming && (
        <HtmlPreviewRunner
          html={source}
          frameHtml={frameHtml}
          autoRun={autoRun}
          onRunningChange={onRunningChange}
          extra={
            onKeep ? (
              <>
                <KeepHtmlButton onKeep={() => onKeep(source)} kind={keepKind} asBlock={parseBlockManifest(source) !== null} />
                {replace && replaceName && <ReplaceHtmlButton name={replaceName} onReplace={() => replace.run(source)} />}
                {/* 回答全体を入れるボタンは回答のいちばん下にある（長い回答では見えないので、ここで場所を知らせる） */}
                {keepKind === "note" && (
                  <span className="text-[11px] text-muted-foreground/80" data-test="chat-html-insert-hint">
                    {t("htmlPreview.answerInsertHint")}
                  </span>
                )}
              </>
            ) : undefined
          }
        />
      )}
    </div>
  );
}

const NO_SUBSCRIBE = () => () => {};

/** 「ノートに残す」。押したあとは「残しました」（このセッションの間だけ覚える。KeepPanelButton と同じ作り） */
/** asBlock: 名前の書き置きのある HTML（カスタムブロックとして残す） */
function KeepHtmlButton({ onKeep, kind, asBlock }: { onKeep: () => Promise<void>; kind: KeepHtmlKind; asBlock: boolean }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "kept" | "failed">("idle");
  if (state === "kept") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("htmlPreview.kept")}
      </span>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          try {
            await onKeep();
            setState("kept");
          } catch {
            setState("failed");
          }
        }}
        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors disabled:opacity-50"
      >
        {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
        {asBlock
          ? kind === "newNote"
            ? t("htmlPreview.keepAsBlockInNewNote")
            : t("htmlPreview.keepAsBlockInNote")
          : kind === "newNote"
            ? t("htmlPreview.keepInNewNote")
            : t("htmlPreview.keepInNote")}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("htmlPreview.keepFailed")}
        </span>
      )}
    </div>
  );
}

/** 「「{name}」を置き換える」。押したあとは「置き換えました」（KeepHtmlButton と同じ作り） */
function ReplaceHtmlButton({ name, onReplace }: { name: string; onReplace: () => Promise<void> }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  if (state === "done") {
    return (
      <span className="mt-1 flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium" role="status">
        <Check size={10} />
        {t("htmlPreview.replaced")}
      </span>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-2">
      <button
        type="button"
        disabled={state === "busy"}
        data-test="chatHtmlReplace"
        onClick={async () => {
          setState("busy");
          try {
            await onReplace();
            setState("done");
          } catch {
            setState("failed");
          }
        }}
        className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-background/60 transition-colors disabled:opacity-50"
      >
        {state === "busy" ? <Loader2 size={10} className="animate-spin" /> : <NotebookPen size={10} />}
        {t("htmlPreview.replaceBlock", { name })}
      </button>
      {state === "failed" && (
        <span className="text-xs text-destructive" role="alert">
          {t("htmlPreview.replaceFailed")}
        </span>
      )}
    </div>
  );
}
