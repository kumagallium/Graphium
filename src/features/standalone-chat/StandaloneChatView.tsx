// ノートに紐づかないチャット（standalone chat）1 件の会話画面
//
// 表示だけを受け持つ純粋な部品。AI 呼び出し・保存は呼び出し側（props 経由）で行う。
// メッセージの見た目は src/features/ai-assistant/panel.tsx の ChatBubble を再利用する。
// ナレッジに残す・編集&再実行・回答の再生成・分岐は文書に依存しないので配線する。
// 「ノートに反映」は、ノートを 1 件だけ添えているときに呼び出し側が渡す（開いてから入れる）。
// 置換・派生・「ナレッジにする」（候補ピッカー）は文書に紐づく／未対応のため渡さない。

import { useDockAvoid } from "../note-tools/NoteToolsDock";
import { useEffect, useCallback, useRef, type ReactNode } from "react";
import { Bot, X } from "lucide-react";
import { stripAttachmentSuffix } from "../ai-assistant/attachment-suffix";
import { MentionAssetIcon } from "../ai-assistant/chat-mention";
import { NavBackButton } from "../../components/NavBackButton";
import { ManualLinks } from "../app-help/ManualLinks";
import { ChatBubble, type SourceLinkHandlers } from "../ai-assistant/panel";
import { ThinkingIndicator } from "../ai-assistant/agent-progress";
import { useT } from "../../i18n";
import type { ChatAppPanel, ChatImageRef, ChatMessage } from "../../lib/document-types";
import type { GroundingScope } from "../../lib/grounding-scope";
import { StandaloneChatComposer, type ChatAttachControl, type FolderScopeControl } from "./StandaloneChatComposer";
import { DEFAULT_STANDALONE_CHAT_SCOPE, standaloneChatScopes } from "./scope";
import { AiSetupCard } from "../ai-assistant/AiSetupCard";

/** 使い方（help）の空の会話に出す、押すとそのまま送れる例 */
const HELP_EXAMPLE_KEYS = [
  "standaloneChat.helpExample1",
  "standaloneChat.helpExample2",
  "standaloneChat.helpExample3",
] as const;

export function StandaloneChatView({
  chatId,
  title,
  messages,
  loading,
  error,
  failure,
  attachedNotes,
  onRemoveAttachedNote,
  attachedAssets,
  onRemoveAttachedAsset,
  attach,
  onSend,
  onStop,
  onBack,
  aiConfigured = true,
  needsAiSetup = false,
  onSaveAsAnswer,
  onInsertToNote,
  onCreatePlanNote,
  onKeepAppPanel,
  onKeepDiagram,
  onKeepHtml,
  onKeepPython,
  onResend,
  unsentEdit,
  onFork,
  onOpenWiki,
  sourceLinks,
  scope = DEFAULT_STANDALONE_CHAT_SCOPE,
  onScopeChange,
  folderScope,
}: {
  /** 会話の id（実行中の経過表示を引くのに使う） */
  chatId?: string;
  title?: string;
  messages: ChatMessage[];
  loading: boolean;
  error?: string;
  /** 失敗の案内。渡されたときは赤い error 枠の代わりに入力欄の上へ出す */
  failure?: ReactNode;
  attachedNotes?: { id: string; title: string; isWiki?: boolean; empty?: boolean }[];
  onRemoveAttachedNote?: (id: string) => void;
  /** 会話に添えた素材（チップ。ノートのチャットの素材チップと同じアイコン） */
  attachedAssets?: { id: string; title: string; assetType?: string }[];
  onRemoveAttachedAsset?: (id: string) => void;
  /** 入力欄の @ とファイルの受け取り（ノート・素材を会話に添える口）。未指定なら画像だけ受ける */
  attach?: ChatAttachControl;
  /** images は保存済みの画像の参照（入力欄が送る直前に保存する） */
  onSend: (text: string, images?: ChatImageRef[]) => void;
  onStop?: () => void;
  /** 戻るボタン。子ナビが隣にあるデスクトップでは渡さない（ボタンを出さない） */
  onBack?: () => void;
  /** AI が設定されているか（使い方の例を出すかどうか） */
  aiConfigured?: boolean;
  /** AI は使えるがモデルが未登録。空の会話では入力欄の代わりに、つなぐ案内を出す */
  needsAiSetup?: boolean;
  /** この回答をナレッジ層の「回答」ページとして保存する。成功したら新規ページ id を返す */
  onSaveAsAnswer?: (question: string, answer: string) => Promise<string | null>;
  /** 答えを添えたノートへ入れる（ノートを 1 件だけ添えているときに渡す） */
  onInsertToNote?: (answer: string) => void | Promise<void>;
  /** 回答の提案から計画ノート＋行ごとの工程ノートを作る */
  onCreatePlanNote?: (question: string, answer: string) => void;
  /** チャットに描いたパネルを、題「{tool} — {server}」の新しいノートに残す（渡さなければボタンを出さない） */
  onKeepAppPanel?: (panel: ChatAppPanel) => Promise<void>;
  /** 回答の中の Mermaid の図を新しいノートに残す（題は回答の最初の見出し。無ければ null。渡さなければボタンを出さない） */
  onKeepDiagram?: (source: string, title: string | null) => Promise<void>;
  /** 回答の中の ```html を動かして見たあと、新しいノートに残す（題は回答の最初の見出し。無ければ null） */
  onKeepHtml?: (source: string, title: string | null) => Promise<void>;
  /** 回答の ```python を、Python ブロックのノートにする（動かさない） */
  onKeepPython?: (code: string) => Promise<void>;
  /** 「編集&再実行」「回答の再生成」共通の巻き戻し送信。rewindIndex 以降を捨てて text から送り直す */
  onResend?: (text: string, rewindIndex: number) => void;
  /** 送れなかった「編集して再実行」の文。渡されるたびに下の入力欄へ入れる */
  unsentEdit?: { text: string };
  /** index までを引き継いだ新しい会話に分岐する */
  onFork?: (index: number) => void;
  /** 保存した回答ページを開く。ChatBubble が保存後の「開く」導線に使う */
  onOpenWiki?: (wikiId: string) => void;
  /** [Source: "title"] 引用のリンク化（Wiki / ノート / 素材）。panel.tsx の useSourceLinks と
   *  同じ組み立て。未指定ならプレーンテキストのまま（panel.tsx 側の従来挙動を変えない） */
  sourceLinks?: SourceLinkHandlers;
  /** 渡す範囲。「このノート」は添えたノート・素材があるときだけ選べる。値は呼び出し側が会話ごとに持つ */
  scope?: GroundingScope;
  /** チップで渡す範囲を切り替えたとき。未指定ならチップを出さない（旧来の表示） */
  onScopeChange?: (scope: GroundingScope) => void;
  /** 探すフォルダ（渡す範囲とは別の軸）。未指定ならチップを出さない */
  folderScope?: FolderScopeControl;
}) {
  const t = useT();
  const dockAvoidRef = useDockAvoid();
  // パネルの「チャットで続ける」を、下の入力欄（StandaloneChatComposer）に入れる受け口（入れるだけで送らない）
  const composeRef = useRef<((text: string) => void) | null>(null);
  const handleComposeFromPanel = useCallback((text: string) => {
    composeRef.current?.(text);
  }, []);

  const scopeOptions = standaloneChatScopes(
    (attachedNotes?.some((n) => !n.empty) ?? false) || (attachedAssets?.length ?? 0) > 0,
  );
  useEffect(() => {
    if (unsentEdit) composeRef.current?.(unsentEdit.text);
  }, [unsentEdit]);

  const firstQuestion = stripAttachmentSuffix(messages.find((m) => m.role === "user")?.content ?? "");
  const displayTitle = title || firstQuestion || t("standaloneChat.newChatTitle");
  // まだ何も話していない（読み込み中でもない）= 新しいチャットの空状態
  const isEmpty = messages.length === 0 && !loading;

  // ルートの w-full min-w-0 は、ピークが display:flex の枠に入れるため必要。
  // 幅指定が無いと中身の幅にすぼまって左に寄る（全画面側は元から幅いっぱいなので影響しない）
  return (
    <div className="flex flex-col h-full w-full min-w-0 bg-background">
      {/* ヘッダー */}
      <div className="px-3 py-2 border-b border-border flex items-center gap-2">
        {onBack && <NavBackButton onBack={onBack} canGoBack />}
        <span className="text-sm font-semibold text-foreground truncate">{displayTitle}</span>
      </div>

      {/* 引用チップ */}
      {((attachedNotes && attachedNotes.length > 0) || (attachedAssets && attachedAssets.length > 0)) && (
        <div className="px-3 py-2 border-b border-border flex flex-wrap gap-1">
          {(attachedNotes ?? []).map((note) => (
            <span
              key={note.id}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs max-w-[200px] bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300"
            >
              {note.isWiki && <Bot size={11} aria-hidden className="shrink-0" />}
              <span className="truncate">{note.title}</span>
              {onRemoveAttachedNote && (
                <button
                  onClick={() => onRemoveAttachedNote(note.id)}
                  className="shrink-0 hover:text-destructive"
                  aria-label={t("standaloneChat.removeAttachment", { title: note.title })}
                  data-tooltip={t("standaloneChat.removeAttachment", { title: note.title })}
                >
                  <X size={9} />
                </button>
              )}
            </span>
          ))}
          {(attachedAssets ?? []).map((asset) => (
            <span
              key={asset.id}
              data-testid="attached-asset-chip"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs max-w-[200px] bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300"
            >
              <MentionAssetIcon assetType={asset.assetType} size={9} className="shrink-0" />
              <span className="truncate">{asset.title}</span>
              {onRemoveAttachedAsset && (
                <button
                  onClick={() => onRemoveAttachedAsset(asset.id)}
                  className="shrink-0 hover:text-destructive"
                  aria-label={t("standaloneChat.removeAttachment", { title: asset.title })}
                  data-tooltip={t("standaloneChat.removeAttachment", { title: asset.title })}
                >
                  <X size={9} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* 空の会話（新しいチャット）: 入力欄を中央に出す。ChatGPT / Claude と同じく、
          最初の 1 通を送ると下の入力欄に切り替わる（送信後は messages が立つ） */}
      {isEmpty && needsAiSetup ? (
        <div className="flex-1 overflow-y-auto px-3 py-2 flex items-center justify-center">
          <div className="w-full max-w-[24rem]">
            <AiSetupCard />
          </div>
        </div>
      ) : isEmpty ? (
        <div className="flex-1 overflow-y-auto px-3 py-2 flex items-center justify-center">
          <div className="w-full max-w-[46rem] -mt-10">
            {/* 題はヘッダーに「新しいチャット」と出ているので、ここは呼びかけの 1 行だけ */}
            <div className="text-base font-semibold text-foreground mb-4">
              {scope === "help" ? t("standaloneChat.helpStartHint") : t("standaloneChat.startHint")}
            </div>
            <StandaloneChatComposer
              onSend={onSend}
              loading={loading}
              onStop={onStop}
              error={error}
            failure={failure}
              scope={scope}
              onScopeChange={onScopeChange}
              scopes={scopeOptions}
              folderScope={folderScope}
              attach={attach}
              autoFocus
            />
            {/* 使い方: 何を聞けばよいか迷わないよう、押すとそのまま送れる例を出す */}
            {scope === "help" && aiConfigured && (
              <div className="mt-3 flex flex-wrap gap-2">
                {HELP_EXAMPLE_KEYS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSend(t(key))}
                    disabled={loading}
                    className="px-3 py-1 rounded-full border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors disabled:opacity-50"
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            )}
            {scope === "help" && <ManualLinks />}
          </div>
        </div>
      ) : (
      <>
      {/* メッセージ一覧 */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        {/* 会話の列は読みやすい幅で止める。ChatBubble は右パネル（320px 級）向けの作りで、
            全画面の幅いっぱいに広げると本文と操作ボタンが左右に離れて浮いて見える。 */}
        <div className="mx-auto w-full max-w-[46rem] space-y-3">
        {messages.map((msg, i) => (
          <ChatBubble
            key={i}
            message={msg}
            busy={loading}
            onInsert={msg.role === "assistant" ? onInsertToNote : undefined}
            onMakePlan={
              onCreatePlanNote && i > 0 && msg.role === "assistant" && messages[i - 1]?.role === "user"
                ? () => onCreatePlanNote(messages[i - 1].content, msg.content)
                : undefined
            }
            onSaveAsAnswer={
              onSaveAsAnswer && i > 0 && msg.role === "assistant"
                ? () => {
                    const userMsg = messages[i - 1];
                    return userMsg?.role === "user"
                      ? onSaveAsAnswer(userMsg.content, msg.content)
                      : Promise.resolve(null);
                  }
                : undefined
            }
            onEditResend={
              onResend && msg.role === "user" ? (newText) => onResend(newText, i) : undefined
            }
            onRegenerate={
              onResend && msg.role === "assistant" && messages[i - 1]?.role === "user"
                ? () => onResend(messages[i - 1].content, i - 1)
                : undefined
            }
            onFork={onFork && msg.role === "assistant" ? () => onFork(i) : undefined}
            onOpenWiki={onOpenWiki}
            sourceLinks={sourceLinks}
            onComposeMessage={handleComposeFromPanel}
            onKeepAppPanel={onKeepAppPanel}
            onKeepDiagram={onKeepDiagram}
            onKeepHtml={onKeepHtml}
            onKeepPython={onKeepPython}
            keepHtmlKind="newNote"
            streaming={loading && i === messages.length - 1}
          />
        ))}
        {loading && <ThinkingIndicator chatId={chatId} since={messages[messages.length - 1]?.timestamp} />}
        </div>
      </div>

      {/* 入力エリア — 一覧の先頭に置いた入力欄（StandaloneChatComposer）と同じ部品 */}
      <div className="border-t border-border p-3">
        {/* 右下の丸（メモ・素材に入れる入口）が送信ボタンに重なる幅のときは、丸がこの上へよける */}
        <div ref={dockAvoidRef} className="mx-auto w-full max-w-[46rem]">
          <StandaloneChatComposer
            onSend={onSend}
            loading={loading}
            onStop={onStop}
            error={error}
            failure={failure}
            scope={scope}
            onScopeChange={onScopeChange}
            scopes={scopeOptions}
            folderScope={folderScope}
            attach={attach}
            composeRef={composeRef}
          />
        </div>
      </div>
      </>
      )}
    </div>
  );
}
