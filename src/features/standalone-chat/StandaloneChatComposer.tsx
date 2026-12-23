// ノートに紐づかないチャットの入力欄。
//
// 一覧の先頭（「新しいチャット」をここから始める）と、会話画面の下（続きを送る）の
// 2 か所で同じ部品を使う。開いた一覧の入力欄が、そのまま会話画面の下へ移ったように
// 見えるよう、見た目は 1 つに揃える。送信・停止・エラー表示・渡す範囲チップ・
// Web 検索未設定の警告までをここで持ち、AI 呼び出しと保存は呼び出し側に任せる。

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { composeIntoInput } from "../mcp-apps/panel-message";
import { Square, Send } from "lucide-react";
import { Button } from "@ui/button";
import { Textarea } from "@ui/form-field";
import { GroundingScopeChip } from "../composer/GroundingScopeChip";
import { WebSearchMissingHint } from "../composer/WebSearchMissingHint";
import { useWebSearchAvailability } from "../composer/use-web-search-availability";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useT } from "../../i18n";
import type { GroundingScope } from "../../lib/grounding-scope";
import { DEFAULT_STANDALONE_CHAT_SCOPE, STANDALONE_CHAT_SCOPES } from "./scope";
import { FolderScopeChip } from "./FolderScopeChip";
import type { FolderNode } from "../note-context/folder-tree-model";
import {
  ChatImageAttachButton,
  ChatImageDropOverlay,
  ChatImageNotices,
  PendingChatImageStrip,
  UploadingChatFileChips,
  useChatImageInput,
  useChatModelAcceptsImages,
  type ChatAttachedAsset,
} from "../chat-images";
import { ChatMentionMenu, useChatMention } from "../ai-assistant/chat-mention";
import { hiddenKnowledgeKinds } from "../settings/store";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { VoiceInputButton } from "../voice-input/VoiceInputButton";
import { appendVoiceText } from "../voice-input/clean-text";
import type { ChatImageRef } from "../../lib/document-types";
import { AiExcludedSourcesNote } from "../source-trust/ExcludedSourcesNote";

/** 探すフォルダのチップに渡す値一式（未指定ならチップを出さない） */
export type FolderScopeControl = {
  value?: string;
  onChange: (folder: string | undefined) => void;
  folders: readonly FolderNode[];
};

/**
 * 会話に添えるもの（ノート・ナレッジ・素材）を入力欄から足す口一式。未指定なら @ もファイルの受け取りも出さない
 * （画像だけは従来どおり受ける）。使い方（help）の範囲では何も添えられない（渡らないので、受けない）
 */
export type ChatAttachControl = {
  /** @ の候補のもと。無ければ @ のメニューは出ない */
  noteIndex?: GraphiumIndex | null;
  /** 素材の索引。素材の候補を出すのに使う */
  mediaIndex?: MediaIndex | null;
  /** いま添えているもの（候補から除く） */
  attachedNoteIds: readonly string[];
  attachedAssetIds: readonly string[];
  onAttachNote: (noteId: string) => void;
  /** @ で素材を選んだとき・文書を素材に入れ終えたとき */
  /** key は文書を入れ始めた時点の targetKey（@ で選んだときは渡らない）。いまの添える先と違えば添えない */
  onAttachAsset: (asset: ChatAttachedAsset, targetKey?: string) => void;
  /** いまの添える先を表すキー（開いている会話の id、下書きなら下書きの世代を含む文字列） */
  targetKey: string;
  /** 入力欄に落とした・ボタンで選んだ文書を素材に入れる（既存の素材の登録。同じ中身は登録し直さない） */
  onUploadAsset?: (file: File) => Promise<{ fileId: string; entry: MediaIndexEntry }>;
};

export function StandaloneChatComposer({
  onSend,
  loading = false,
  onStop,
  error,
  failure,
  aiConfigured = true,
  scope = DEFAULT_STANDALONE_CHAT_SCOPE,
  onScopeChange,
  folderScope,
  autoFocus = false,
  imagesAccepted,
  composeRef,
  attach,
}: {
  /** images は保存済みの画像の参照（入力欄が送る直前に保存する） */
  onSend: (text: string, images?: ChatImageRef[]) => void;
  /** 応答待ち。入力を止め、onStop があれば送信ボタンを停止に置き換える */
  loading?: boolean;
  onStop?: () => void;
  error?: string;
  /** 失敗の案内（ChatFailureNotice など）。渡されたときは赤い error 枠の代わりにこれを出す */
  failure?: ReactNode;
  /** AI 未設定のときは送信が成立せず（onSend 側でエラー表示のみ）、入力を消さない */
  aiConfigured?: boolean;
  /** 渡す範囲（外部参照 / 内部参照）。値は呼び出し側が持つ */
  scope?: GroundingScope;
  /** チップで渡す範囲を切り替えたとき。未指定ならチップを出さない */
  onScopeChange?: (scope: GroundingScope) => void;
  /** 探すフォルダ（渡す範囲とは別の軸）。未指定ならチップを出さない */
  folderScope?: FolderScopeControl;
  /** 一覧の先頭に置くときは開いた直後から打てるようにする */
  autoFocus?: boolean;
  /** 使う AI が画像を見られるか（Storybook 用の差し込み）。未指定なら画像を添えたときに調べる */
  imagesAccepted?: boolean;
  /** MCP Apps のパネルの「チャットで続ける」を入力欄に入れる口（入れるだけで送らない）。親が受け口を持つ */
  composeRef?: MutableRefObject<((text: string) => void) | null>;
  /** @ でノート・素材を選ぶ・文書を素材に入れて添える口。未指定なら画像だけ受ける */
  attach?: ChatAttachControl;
}) {
  const t = useT();
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // 声の入力: 空ならそのまま、あれば空白でつないで末尾に足す。入れたら欄に戻してカーソルを末尾へ（送信はしない）
  const handleVoiceText = useCallback((text: string) => {
    setInput((cur) => appendVoiceText(cur, text));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);
  // パネルから来た本文を入れる（空ならそのまま・あれば改行を挟んで末尾）。入れたらフォーカスして末尾へ
  useEffect(() => {
    if (!composeRef) return;
    composeRef.current = (text) => {
      setInput((cur) => composeIntoInput(cur, text));
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    };
    return () => {
      composeRef.current = null;
    };
  }, [composeRef]);
  // 使い方（help）は利用者の記録を読まないので、添えるものも受けない
  const attachOn = !!attach && scope !== "help";
  const documents = useMemo(
    () =>
      attachOn && attach?.onUploadAsset
        ? { upload: attach.onUploadAsset, targetKey: attach.targetKey, onAttached: attach.onAttachAsset }
        : undefined,
    [attachOn, attach?.onUploadAsset, attach?.onAttachAsset, attach?.targetKey],
  );
  const imageInput = useChatImageInput({ disabled: loading, documents });
  const attachedIds = useMemo(
    () => new Set([...(attach?.attachedNoteIds ?? []), ...(attach?.attachedAssetIds ?? [])]),
    [attach?.attachedNoteIds, attach?.attachedAssetIds],
  );
  // @ の候補（動き・見た目・キー操作はノートのチャットと共通。chat-mention.tsx）
  const mention = useChatMention({
    noteIndex: attachOn ? attach?.noteIndex : undefined,
    mediaIndex: attach?.mediaIndex,
    attachedIds,
    hiddenKinds: hiddenKnowledgeKinds(),
    input,
    setInput,
    textareaRef,
    onPick: (s) => {
      if (!attach) return;
      if (s.source === "asset") attach.onAttachAsset({ fileId: s.id, name: s.title, type: s.assetType ?? "document" });
      else attach.onAttachNote(s.id);
    },
  });
  const mentionOn = attachOn && !!attach?.noteIndex;
  const detectedAccepts = useChatModelAcceptsImages(imagesAccepted === undefined && imageInput.images.length > 0);
  const textOnlyModel = imageInput.images.length > 0 && (imagesAccepted ?? detectedAccepts) === false;
  // 外部参照なのに Web 検索手段が無い構成への警告（ai-assistant/panel.tsx と同じ付属品）
  const webSearch = useWebSearchAvailability(!!onScopeChange && scope === "external");
  const [webSearchHintDismissed, setWebSearchHintDismissed] = useState(false);

  const handleInputChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      setInput(e.target.value);
      mention.onTextChange(e.target.value, e.target.selectionStart);
    },
    [mention.onTextChange],
  );

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || loading || imageInput.busy) return;
    // AI 未設定のときは onSend 側でメッセージを積まずエラー表示だけ行うため、
    // 入力を消すと質問がどこにも残らない（ai-assistant/panel.tsx と同じ判定順）。
    // 画像も保存しない（送られない画像を保存先に残さない）
    if (!aiConfigured) {
      onSend(trimmed);
      return;
    }
    // 画像は送る前に保存する。失敗したら文章も画像も入力欄に残す（エラーは入力欄の上に出る）
    const refs = await imageInput.commit();
    if (refs === null) return;
    onSend(trimmed, refs.length > 0 ? refs : undefined);
    setInput("");
    imageInput.clear();
    mention.close();
  }, [input, loading, onSend, aiConfigured, imageInput, mention.close]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // IME 変換確定の Enter は送信扱いにしない（共通ガード。src/lib/ime-enter.ts 参照）
      if (isImeKey(e)) return;
      // @ のメニューが開いているとき（↑↓・Enter・Tab・Esc）
      if (mention.onKeyDown(e)) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void handleSend();
      }
    },
    [isImeKey, mention.onKeyDown, handleSend],
  );

  return (
    <div className="relative w-full min-w-0" {...imageInput.dropHandlers}>
      <ChatImageDropOverlay visible={imageInput.dragging} withFiles={!!documents} />
      {/* 「参照しない」で AI に渡らない資料があることを、送る前から見えるようにする（0 件なら出ない） */}
      <AiExcludedSourcesNote className="-mt-2 mb-1.5" />
      {failure ? (
        <div className="mb-2">{failure}</div>
      ) : error && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-2 text-xs text-destructive mb-2">
          {error}
        </div>
      )}
      {/* 外部参照なのに Web 検索手段が無い構成への警告。入力の直上に出し、× で閉じられる */}
      {onScopeChange && scope === "external" && webSearch === "missing" && !webSearchHintDismissed && (
        <div className="mb-2">
          <WebSearchMissingHint onDismiss={() => setWebSearchHintDismissed(true)} />
        </div>
      )}
      <ChatImageNotices error={imageInput.error} textOnlyModel={textOnlyModel} />
      {/* @ の候補メニュー（ノート・ナレッジ・素材） */}
      {mention.open && (
        <ChatMentionMenu suggestions={mention.suggestions} selectedIdx={mention.selectedIdx} onPick={mention.pick} />
      )}
      {/* 素材に入れている途中のファイル（入れ終えると上の引用チップに並ぶ） */}
      <UploadingChatFileChips files={imageInput.uploading} />
      <PendingChatImageStrip images={imageInput.images} onRemove={imageInput.remove} />
      <div className="flex gap-2">
        <Textarea
          ref={textareaRef}
          value={input}
          onChange={handleInputChange}
          {...compositionHandlers}
          onKeyDown={handleKeyDown}
          onPaste={imageInput.onPaste}
          placeholder={mentionOn ? `${t("standaloneChat.placeholder")}  ${t(attach?.mediaIndex ? "aiChat.mentionHintAssets" : "aiChat.mentionHint")}` : t("standaloneChat.placeholder")}
          disabled={loading}
          rows={2}
          autoFocus={autoFocus}
          className="flex-1 text-xs resize-none"
        />
        {loading && onStop ? (
          <Button
            size="sm"
            variant="outline"
            onClick={onStop}
            data-tooltip={t("standaloneChat.stop")}
            aria-label={t("standaloneChat.stop")}
            className="self-end"
          >
            <Square size={12} className="fill-current" />
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => void handleSend()}
            disabled={loading || imageInput.busy || !input.trim()}
            className="self-end"
          >
            <Send size={12} />
          </Button>
        )}
      </div>
      {/* 画像・声のボタンの右に渡す範囲チップ（ノート内チャットの右パネルと同じ置き場）。
          ピーク（320px 級）ではチップが縮まないので 2 行目に折り返す */}
      <div className="text-xs text-muted-foreground mt-2 flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-1.5">
          <ChatImageAttachButton onFiles={(files) => void imageInput.addFiles(files)} disabled={loading} withFiles={!!documents} />
          <VoiceInputButton onText={handleVoiceText} disabled={loading} className="-ml-1" />
        </span>
        {(onScopeChange || folderScope) && (
          <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* どのフォルダから探すか → どこまで探すか、の順に読めるよう、フォルダを左に置く */}
            {folderScope && (
              <FolderScopeChip value={folderScope.value} onChange={folderScope.onChange} folders={folderScope.folders} />
            )}
            {onScopeChange && (
              <GroundingScopeChip value={scope} onChange={onScopeChange} scopes={STANDALONE_CHAT_SCOPES} />
            )}
          </span>
        )}
      </div>
    </div>
  );
}
