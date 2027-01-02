// ノートに紐づかないチャットの画面（子ナビ + 会話）。
//
// 左サイドバーの「チャット」を開いた本文領域を、左列の子ナビ（StandaloneChatNav）と
// 右の会話（StandaloneChatView）の 2 列にする。ChatGPT / Claude のチャット画面と同じ
// 並びで、一覧 → ピーク → 全画面の往復は無い。会話が選ばれていないときは
// 「新しいチャット」として入力欄が中央に出る（StandaloneChatView の空状態）。
//
// 狭い画面（md 未満）では 1 列ずつ: 子ナビを出し、選ぶと会話に切り替わり、戻るで子ナビへ。
// 表示だけを受け持ち、読み込み・保存・AI 呼び出しは呼び出し側（props）が行う。
//
// デスクトップの幅（md 以上）では、会話の右に全体グラフを並べられる（renderGraph）。
// AI が答えに使ったページがグラフで光る。開閉はヘッダーのボタンで、端末ごとに覚える。
// 窓が狭くても出せる（グラフは枠に合わせて縮む）。まだ選んでいないときは、窓の幅によらず
// 閉じて始める（まず会話と入力欄だけを見せる。使うときは右上のボタンで開く）。

import { useEffect, useState, type ReactNode } from "react";
import { PanelLeft, Waypoints } from "lucide-react";
import { ListBackTitle } from "../../components/ListBackTitle";
import { useIsDesktop } from "../../hooks/use-media-query";
import { useT } from "../../i18n";
import { ResizeHandle } from "../../components/ResizeHandle";
import { CHAT_GRAPH_PANEL_DEFAULT_WIDTH, useChatGraphPanelWidth } from "../../hooks/use-resizable-width";
import type { GroundingScope } from "../../lib/grounding-scope";
import type { SourceLinkHandlers } from "../ai-assistant/panel";
import { StandaloneChatNav } from "./StandaloneChatNav";
import { StandaloneChatView } from "./StandaloneChatView";
import { DEFAULT_STANDALONE_CHAT_SCOPE, toStandaloneChatScope } from "./scope";
import type { FolderNode } from "../note-context/folder-tree-model";
import type { StandaloneChat, StandaloneChatSummary } from "./types";
import type { ChatAppPanel, ChatImageRef } from "../../lib/document-types";
import type { ChatAttachControl } from "./StandaloneChatComposer";

const GRAPH_OPEN_KEY = "graphium.standaloneChat.graphOpen";

/** 覚えている開閉。まだ選んでいなければ null（閉じて始める） */
function readGraphOpen(): boolean | null {
  try {
    const v = localStorage.getItem(GRAPH_OPEN_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

function writeGraphOpen(open: boolean) {
  try {
    localStorage.setItem(GRAPH_OPEN_KEY, open ? "1" : "0");
  } catch {
    // 覚えられなくても表示は続ける
  }
}

export function StandaloneChatWorkspace({
  chats,
  activeChatId,
  activeChat,
  loading,
  error,
  failure,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onRenameChat,
  onSend,
  onStop,
  onScopeChange,
  folders,
  onFolderChange,
  onBack,
  aiConfigured = true,
  needsAiSetup,
  attachedNotes,
  onRemoveAttachedNote,
  attachedAssets,
  onRemoveAttachedAsset,
  attach,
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
  now,
  renderGraph,
  onGraphVisibleChange,
  navInSidebar = false,
  draftScopeRequest,
}: {
  chats: StandaloneChatSummary[];
  /** 選択中の会話 id。null なら「新しいチャット」（まだ保存されていない） */
  activeChatId: string | null;
  /** 選択中の会話の全文。id があるのに null なら読み込み中 */
  activeChat: StandaloneChat | null;
  loading: boolean;
  error?: string;
  /** 失敗の案内。渡されたときは赤い error 枠の代わりに入力欄の上へ出す */
  failure?: ReactNode;
  onSelectChat: (chatId: string) => void;
  onNewChat: () => void;
  onDeleteChat?: (chatId: string) => void;
  /** 一覧から会話の題を変える */
  onRenameChat?: (chatId: string, title: string) => void;
  /** 送信。会話が無い（新しいチャット）ときは呼び出し側が会話を作ってから送る */
  onSend: (text: string, scope: GroundingScope, folder: string | undefined, images?: ChatImageRef[]) => void;
  onStop?: () => void;
  /** 選択中の会話の渡す範囲を変えたとき。未選択時の値はこの部品が持つ */
  onScopeChange: (scope: GroundingScope) => void;
  /** サイドバーと同じフォルダツリー。渡すと「探すフォルダ」のチップを出す */
  folders?: readonly FolderNode[];
  /** 選択中の会話の探すフォルダを変えたとき。未選択時の値はこの部品が持つ */
  onFolderChange?: (folder: string | undefined) => void;
  /** 見出しの「← 戻る」（直前のノートの画面に戻る） */
  onBack?: () => void;
  aiConfigured?: boolean;
  needsAiSetup?: boolean;
  /** empty は本文が空のノート（「このノート」の中身に数えない） */
  attachedNotes?: { id: string; title: string; isWiki?: boolean; empty?: boolean }[];
  onRemoveAttachedNote?: (id: string) => void;
  /** 会話（まだ無いときは送る前の下書き）に添えた素材 */
  attachedAssets?: { id: string; title: string; assetType?: string }[];
  onRemoveAttachedAsset?: (id: string) => void;
  /** 入力欄の @ とファイルの受け取り。会話が無いうちの添付は呼び出し側が下書きとして持つ */
  attach?: ChatAttachControl;
  onSaveAsAnswer?: (question: string, answer: string) => Promise<string | null>;
  onInsertToNote?: (answer: string) => void | Promise<void>;
  /** 回答の提案から計画ノート＋行ごとの工程ノートを作る */
  onCreatePlanNote?: (question: string, answer: string) => void;
  /** チャットに描いたパネルを新しいノートに残す（渡さなければボタンを出さない） */
  onKeepAppPanel?: (panel: ChatAppPanel) => Promise<void>;
  /** 回答の中の Mermaid の図を新しいノートに残す（渡さなければボタンを出さない） */
  onKeepDiagram?: (source: string, title: string | null) => Promise<void>;
  /** 回答の中の ```html を動かして見たあと、新しいノートに残す（渡さなければボタンを出さない） */
  onKeepHtml?: (source: string, title: string | null) => Promise<void>;
  onKeepPython?: (code: string) => Promise<void>;
  onResend?: (text: string, rewindIndex: number) => void;
  /** 送れなかった「編集して再実行」の文。同じ会話の入力欄に戻す */
  unsentEdit?: { chatId: string; text: string };
  onFork?: (index: number) => void;
  onOpenWiki?: (wikiId: string) => void;
  sourceLinks?: SourceLinkHandlers;
  /** 子ナビの日付グループの基準時刻（ストーリー用） */
  now?: Date;
  /** 会話の右に並べるグラフ（StandaloneChatGraph）。並べているときだけ呼ぶ。閉じる関数と、
   *  いま効いている渡す範囲・探すフォルダ（会話が無いうちはこの部品が持つ値）を受け取る */
  renderGraph?: (close: () => void, ctx: { scope: GroundingScope; folder: string | undefined }) => ReactNode;
  /** グラフを並べているかが変わったとき（呼び出し側はこのときだけグラフのデータを組む） */
  onGraphVisibleChange?: (visible: boolean) => void;
  /** 会話一覧を左のサイドバー（FileSidebar の chatNav）に出しているか。true のとき、
   *  広い画面ではこの画面の子ナビと開閉ボタンを出さない（会話とグラフの幅を空ける） */
  navInSidebar?: boolean;
  /** 新しいチャットの渡す範囲を外から決める（左ナビの「使い方を聞く」）。nonce が変わるたびに効く */
  draftScopeRequest?: { scope: GroundingScope; nonce: number };
}) {
  const t = useT();
  // 横のグラフの幅。ドラッグで変えられる（覚える・ダブルクリックで既定に戻す）
  const graphResize = useChatGraphPanelWidth();
  const isDesktop = useIsDesktop();
  const [navOpen, setNavOpen] = useState(true);
  // 狭い画面での表示面。会話が外から選ばれたら（⌘K・URL）会話面に切り替える
  const [mobilePane, setMobilePane] = useState<"nav" | "chat">(activeChatId ? "chat" : "nav");
  useEffect(() => {
    if (activeChatId) setMobilePane("chat");
  }, [activeChatId]);
  // まだ会話が無いときの渡す範囲。会話ができたら会話側（StandaloneChat.scope）が持つ
  const [draftScope, setDraftScope] = useState<GroundingScope>(DEFAULT_STANDALONE_CHAT_SCOPE);
  useEffect(() => {
    if (draftScopeRequest) setDraftScope(draftScopeRequest.scope);
  }, [draftScopeRequest]);
  // 添えたものを × で外したら「このノート」は成り立たないので、表示も送信もここで読み替える
  const hasAttachments = (attachedNotes?.some((n) => !n.empty) ?? false) || (attachedAssets?.length ?? 0) > 0;
  const scope = toStandaloneChatScope(activeChat ? activeChat.scope : draftScope, hasAttachments);
  const handleScopeChange = (next: GroundingScope) => {
    if (activeChat) onScopeChange(next);
    else setDraftScope(next);
  };
  // 探すフォルダも同じ持ち方（会話が無いうちはここ、できたら StandaloneChat.folder）
  const [draftFolder, setDraftFolder] = useState<string | undefined>(undefined);
  const folder = activeChat ? activeChat.folder : draftFolder;
  const handleFolderChange = (next: string | undefined) => {
    if (activeChat) onFolderChange?.(next);
    else setDraftFolder(next);
  };

  // 一覧をサイドバーに出しているなら、広い画面では自前の子ナビを出さない
  const ownNav = !(isDesktop && navInSidebar);
  const showNav = !ownNav ? false : isDesktop ? navOpen : mobilePane === "nav";
  const showChat = isDesktop || mobilePane === "chat";

  // 全体グラフを並べる（デスクトップの幅で、呼び出し側がグラフを渡したときだけ）
  const [chosenOpen, setChosenOpen] = useState(readGraphOpen);
  // 開閉を選ぶまでは閉じて始める（最初は会話と入力欄だけ）
  const graphOpen = chosenOpen ?? false;
  const setGraphOpen = (open: boolean) => {
    setChosenOpen(open);
    writeGraphOpen(open);
  };
  const canShowGraph = !!renderGraph && isDesktop;
  const showGraph = canShowGraph && graphOpen;
  useEffect(() => {
    onGraphVisibleChange?.(showGraph);
  }, [showGraph, onGraphVisibleChange]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-background">
      {/* ヘッダー: 子ナビの開閉 + 戻ると画面名（他の一覧画面と同じ高さ・余白） */}
      <div className="flex items-center gap-3 px-4 md:px-6 py-4 border-b border-border">
        {isDesktop && ownNav && (
          <button
            onClick={() => setNavOpen((v) => !v)}
            aria-pressed={navOpen}
            aria-label={navOpen ? t("standaloneChat.hideNav") : t("standaloneChat.showNav")}
            data-tooltip={navOpen ? t("standaloneChat.hideNav") : t("standaloneChat.showNav")}
            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
          >
            <PanelLeft size={16} />
          </button>
        )}
        {/* 狭い画面で会話を開いているあいだは、会話側の「戻る」（一覧へ）だけにする */}
        <ListBackTitle onBack={onBack} title={t("sidebar.chat")} hideBack={!isDesktop && mobilePane === "chat"} />
        {canShowGraph && (
          <button
            onClick={() => setGraphOpen(!graphOpen)}
            aria-pressed={graphOpen}
            aria-label={graphOpen ? t("standaloneChat.hideGraph") : t("standaloneChat.showGraph")}
            data-tooltip={graphOpen ? t("standaloneChat.hideGraph") : t("standaloneChat.showGraph")}
            className={`ml-auto p-1 rounded transition-colors ${
              graphOpen
                ? "text-foreground bg-muted/60"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
            }`}
          >
            <Waypoints size={16} />
          </button>
        )}
      </div>

      <div className="flex-1 flex min-h-0">
        {showNav && (
          <aside className={`${isDesktop ? "w-60 shrink-0 border-r border-border" : "flex-1"} min-h-0 bg-secondary/30`}>
            <StandaloneChatNav
              chats={chats}
              activeChatId={activeChatId}
              onSelect={(id) => {
                onSelectChat(id);
                setMobilePane("chat");
              }}
              onNew={() => {
                // 「+ 新しいチャット」はいつもの範囲で始める（「使い方を聞く」で選んだ help を持ち越さない）
                setDraftScope(DEFAULT_STANDALONE_CHAT_SCOPE);
                onNewChat();
                setMobilePane("chat");
              }}
              onDelete={onDeleteChat}
              onRename={onRenameChat}
              now={now}
            />
          </aside>
        )}
        {showChat && (
          <div className="flex-1 min-w-0 flex">
            <StandaloneChatView
              chatId={activeChat?.id ?? undefined}
              title={activeChat?.title}
              messages={activeChat?.messages ?? []}
              loading={loading}
              error={error}
              failure={failure}
              attachedNotes={attachedNotes}
              onRemoveAttachedNote={onRemoveAttachedNote}
              attachedAssets={attachedAssets}
              onRemoveAttachedAsset={onRemoveAttachedAsset}
              attach={attach}
              onSend={(text, images) => onSend(text, scope, folder, images)}
              onStop={onStop}
              // 狭い画面だけ戻るを出し、子ナビへ戻す。デスクトップは子ナビが隣にあるので不要
              onBack={isDesktop ? undefined : () => setMobilePane("nav")}
              aiConfigured={aiConfigured}
              needsAiSetup={needsAiSetup}
              onSaveAsAnswer={onSaveAsAnswer}
              onInsertToNote={onInsertToNote}
              onCreatePlanNote={onCreatePlanNote}
              onKeepAppPanel={onKeepAppPanel}
              onKeepDiagram={onKeepDiagram}
              onKeepHtml={onKeepHtml}
              onKeepPython={onKeepPython}
              onResend={onResend}
              unsentEdit={unsentEdit && unsentEdit.chatId === activeChat?.id ? unsentEdit : undefined}
              onFork={onFork}
              onOpenWiki={onOpenWiki}
              sourceLinks={sourceLinks}
              scope={scope}
              onScopeChange={handleScopeChange}
              // 使い方と「このノート」は探さないので、探すフォルダのチップは出さない（選んだ値は会話に残る）
              folderScope={
                folders && scope !== "help" && scope !== "notes" ? { value: folder, onChange: handleFolderChange, folders } : undefined
              }
            />
          </div>
        )}
        {showGraph && (
          // 会話を主にして、グラフは右に 4 割ほど（広すぎても狭すぎても読みにくいので上下限つき）。
          // 狭い窓でも出せるよう下限は 280px（グラフは枠に合わせて縮む）
          // 幅は左端のつまみで変えられる（ノートの右パネルと同じ操作）
          <aside
            className="relative shrink-0 border-l border-border min-h-0"
            style={{ width: graphResize.widthStyle ?? CHAT_GRAPH_PANEL_DEFAULT_WIDTH }}
          >
            <ResizeHandle
              handleProps={graphResize.handleProps}
              isResizing={graphResize.isResizing}
              label={t("sidePeek.resizeHandle")}
            />
            {renderGraph!(() => setGraphOpen(false), { scope, folder: scope === "notes" ? undefined : folder })}
          </aside>
        )}
      </div>
    </div>
  );
}
