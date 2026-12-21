// 共有エントリの全画面表示。個人のノートと同じ場所・同じ幅で読み取り専用に読む。
//
// なぜ詳細パネル（サイドピーク）と別に用意するか:
//   共有ノートは「ちらっと確認する」だけでなく「腰を据えて読む・コメントで返す」
//   対象でもある。個人のノートがサイドピークと全画面の両方を持つのと同じ鏡にして、
//   一覧からの入り方（クリック = サイドピーク / ダブルクリック = 全画面）を揃える。
//
// 守っていること:
//   - 読み取り専用。ここから共有フォルダの本文を書き換える口は持たない
//     （コメントだけは別エントリとして書ける）
//   - 見出し・メタ・操作・履歴・逆引き・段落の指定は詳細パネルと同じ部品を使う
//     （shared-entry-parts / use-shared-preview-anchor）。二重に持たない
//   - 右レールは個人のノートの右レールと同じ作り（アイコン縦列 + 幅可変パネル）
//
// 設計詳細: docs/internal/team-shared-storage-design.md §22 B

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, GitCompareArrows, History, Link2, MessageSquare, Network, PenLine, Waypoints, X } from "lucide-react";
import type { AuthorIdentity } from "../document-provenance/types";
import type { ChatMessage, GraphiumDocument, TableMeta } from "../../lib/document-types";
import {
  LocalFolderSharedProvider,
  type BlobRef,
  type SharedEntry,
} from "../../lib/storage/shared";
import { Breadcrumb } from "../../components/Breadcrumb";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useResizableWidth } from "../../hooks/use-resizable-width";
import { formatDate } from "../../lib/format-datetime";
import { useT } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { StepFlowView } from "../network-graph/step-flow-view";
import { NetworkGraphPanel } from "../network-graph";
import { buildSharedEntryGraph } from "./shared-entry-graph";
import { SharedEntryComments } from "./SharedEntryComments";
import {
  SharedEntryBody,
  useSharedEntryBodyText,
  type SharedEntryBodyReader,
} from "./SharedEntryBody";
import {
  ProposalMeta,
  PlanRowMeta,
  PlanRecordsSection,
  ReverseLinksSection,
  SharedEntryActions,
  SharedEntryHistory,
  SharedEntryMeta,
  sharedEntryTitle,
  sharedEntryTypeLabel,
} from "./shared-entry-parts";
import { proposalEntriesFor, readProposalExtra } from "./share-proposal";
import { findPlanRecords } from "./plan-row-ref";
import {
  previewHasBlocks,
  resolveClickedBlockId,
  useSharedPreviewAnchor,
} from "./use-shared-preview-anchor";
// barrel（../ai-assistant）は循環するので実ファイルを指す
import { AiAssistantProvider, useAiAssistant } from "../ai-assistant/store";
import { blocksToMarkdown } from "../markdown-export/blocks-to-markdown";
import { SharedNoteChatPanel, type SharedNoteChatDeps } from "./SharedNoteChatPanel";
import { supportsSharedChat } from "./shared-chat";
import { getSharedEntryRoot, useSharedLibrary } from "./shared-library-store";
import {
  buildReverseLinks,
  useSharedProjection,
  type SharedProjection,
} from "./shared-projection";
import { countCommentsFor } from "./shared-comments";
import {
  isUpdatedSince,
  markSeen,
  newCommentCount,
  readSeenStore,
} from "./shared-seen";
import { type HashStatus } from "./hash-badge";
import {
  AcceptsUpdatesBadge,
  ConflictCopiesNotice,
  SharedNoteUpdatePanel,
  useSharedNoteVersions,
  readUpdatedByName,
  type SharedNoteUpdateOps,
} from "./SharedNoteUpdates";
import { canUpdateSharedNote } from "./update-shared-note";
import { ProposalDiffPanel } from "./ProposalDiffPanel";
import { useProposalDiff } from "./use-proposal-diff";
import type { ProposalDiffInput } from "./proposal-diff";
import { SignNoteDialog } from "../note-signature/SignNoteDialog";
import { NoteSignaturesBadge } from "../note-signature/NoteSignaturesBadge";
import { NoteSignaturesPanel } from "../note-signature/NoteSignaturesPanel";
import { useSharedNoteSignatures } from "./use-shared-signatures";
import { useSignedDocumentViewer } from "./SignedDocumentModal";
import type { SharedSignatureProvider } from "./shared-signatures";
import type { PostJson } from "../version-seal/receipts";

/**
 * 右レールに出すパネル。既定はコメント（読んですぐ返せる状態で開く）。
 * 「差分」は変更の提案（type === "proposal"）のときだけ出る —— 提案は
 * 「元のノートとの違い」が中身そのものなので、提案では差分を先に開く。
 * 「逆引き」と「グラフ」は同じ材料の別の見方（題名の一覧 / 隣接の図）。
 */
export type SharedNoteRailTab =
  | "comments"
  | "chat"
  | "version"
  | "process"
  | "links"
  | "graph"
  | "diff";
type RailTab = SharedNoteRailTab;

// 全画面の右パネルは本文を読みながら使うので、サイドピーク（共有の幅記憶）とは
// 別のキーで覚える。既定はサイドピークより細い（本文の幅を優先する）
const RAIL_WIDTH_STORAGE_KEY = "graphium-shared-note-panel-width";
const RAIL_MIN_WIDTH = 280;
const RAIL_MAX_WIDTH = 640;
/** 本文側に最低限残す幅 px（use-resizable-width の containerReserve と同じ意味） */
const RAIL_CONTAINER_RESERVE = 360;

export type SharedNoteViewProps = {
  entry: SharedEntry;
  /** 現在のユーザー identity（未登録時は null）。自分作の判定とコメント投稿に使う */
  currentIdentity: AuthorIdentity | null;
  /** Settings の shared root path（コメントの書き込み先・hash 検証に使う） */
  sharedRoot: string;
  /** パンくず「ライブラリ」から一覧へ戻る */
  onBack: () => void;
  /** 逆引きの行から別の共有エントリへ移る */
  onOpenEntry?: (id: string) => void;
  onForkNote: (sharedId: string) => Promise<void>;
  onForkKnowledge: (sharedId: string) => Promise<void>;
  onUnshare: (entry: SharedEntry) => Promise<void>;
  /** テンプレートから新規ノート（未指定なら操作を出さない） */
  onCreateNoteFromTemplate?: (sharedId: string) => Promise<unknown>;
  /**
   * 共有ノート内の画像・ファイルを自分の素材として取り込む。
   * 全画面では取り込みの導線を持たない（一覧の素材タブが担当）が、
   * 呼び出し側が Library と同じ props 一式を渡せるよう受け口だけ揃えておく。
   */
  onImportBlob?: (parent: SharedEntry, blob: BlobRef) => Promise<void>;
  /** DI: 本文の取り寄せ（既定は共有ストア経由） */
  readEntryBody?: SharedEntryBodyReader;
  /** DI: 共有エントリ一覧（コメント封筒・逆引きの題名に使う。既定は共有ストア） */
  entries?: readonly SharedEntry[];
  /** DI: 共有ノートの投影（プロセス・逆引きの元。既定は投影ストア） */
  projection?: SharedProjection;
  /** 既読を記録したことの通知（一覧の印を消すため） */
  onSeenRecorded?: () => void;
  /**
   * 最初に開いておく右パネル（既定はコメント）。実アプリでは指定しない
   * —— Storybook / テストで各パネルを直接描くための入口。
   */
  initialRailTab?: RailTab;
  /**
   * AI バックエンドが使えるか（バックエンド到達 + モデル登録済み）。
   * false なら「AI に質問」のタブ自体を出さない。押せるのに動かない口を作らない
   * ——素材ビュー（AssetGalleryView の同名 prop）と同じ扱い。
   */
  aiAvailable?: boolean;
  /** AI との会話を手元の Knowledge に取り込む（未指定なら取り込みボタンを出さない） */
  onIngestChat?: (messages: ChatMessage[]) => void;
  /** DI: チャットの実行環境（Storybook / テスト用。既定は実物） */
  chatDeps?: SharedNoteChatDeps;
  /**
   * DI: 差分タブの材料（base / mine / theirs）をまるごと差し替える。
   * 渡された時点で共有フォルダにも blob にも触らない（Storybook / テスト用）。
   */
  proposalDiff?: ProposalDiffInput;
  /**
   * 「このノートに取り込む」（§25b B-6）。提案を読んだその場から取り込みを
   * 始めるための入口。**ここでは取り込まない** —— 呼び出し側が宛先の手元ノートを
   * 解決してそこへ移り、右レールの「提案」タブを開く。
   *
   * このビューが共有フォルダに書かない、という不変条件はこれで保たれる
   * （取り込みの実処理はエディタのある編集画面にしか置けない）。
   * 未指定なら取り込みのボタンを出さない（読むだけの画面のまま）。
   */
  onAdoptInNote?: (input: { proposalId: string; targetId: string }) => void;
  /** DI: 「他の人の更新」「前の版」の読み書き（Storybook / テスト用。既定は実物） */
  updateOps?: SharedNoteUpdateOps;
  /** DI: 署名の書き込み先・時刻証明の送り先（Storybook / テスト用。既定は実物） */
  signatureDeps?: { post?: PostJson; provider?: SharedSignatureProvider };
};

/**
 * 共有エントリの全画面。
 *
 * AiAssistantProvider をビュー全体に張るのは、タブを切り替えても会話が消えない
 * ようにするため（パネルだけを包むと chat タブを閉じた瞬間に store ごと消える）。
 * entry.id を key にして、別のエントリへ移ったら会話も作り直す。
 * SharedEntryBody 内側の読み取り専用 Provider（aiAvailable=false）はそのまま残す
 * ——入れ子でよい。外側がこのビューの会話、内側はプレビューのエディタ用。
 */
export function SharedNoteView(props: SharedNoteViewProps) {
  return (
    <AiAssistantProvider key={props.entry.id} aiAvailable={!!props.aiAvailable}>
      <SharedNoteViewInner {...props} />
    </AiAssistantProvider>
  );
}

function SharedNoteViewInner({
  entry,
  currentIdentity,
  sharedRoot,
  onBack,
  onOpenEntry,
  onForkNote,
  onForkKnowledge,
  onUnshare,
  onCreateNoteFromTemplate,
  readEntryBody,
  entries,
  projection,
  onSeenRecorded,
  initialRailTab,
  aiAvailable,
  onIngestChat,
  chatDeps,
  proposalDiff,
  onAdoptInNote,
  updateOps,
  signatureDeps,
}: SharedNoteViewProps) {
  const uiT = useT();
  const aiAssistant = useAiAssistant();
  // 提案は「元のノートとの違い」が中身そのものなので、既定で差分を開く。
  // 他の種別はこれまでどおりコメント（読んですぐ返せる状態で開く）
  const [railTab, setRailTab] = useState<RailTab | null>(
    initialRailTab ?? (entry.type === "proposal" ? "diff" : "comments"),
  );
  const [hashStatus, setHashStatus] = useState<HashStatus>("unknown");
  const [busy, setBusy] = useState(false);

  const { body, bodyError } = useSharedEntryBodyText(entry, readEntryBody);
  const preview = useSharedPreviewAnchor(entry.type);
  const railResize = useResizableWidth({
    storageKey: RAIL_WIDTH_STORAGE_KEY,
    min: RAIL_MIN_WIDTH,
    max: RAIL_MAX_WIDTH,
    containerReserve: RAIL_CONTAINER_RESERVE,
  });

  const snapshot = useSharedLibrary();
  const allEntries = entries ?? snapshot.entries;
  const storeProjection = useSharedProjection();
  const activeProjection = projection ?? storeProjection;

  const title = sharedEntryTitle(entry, uiT);
  const isMine =
    !!currentIdentity && entry.author?.email === currentIdentity.email;

  // 順番に更新（作者が受け付けを入れたノート）。印は誰が見ても出す。
  // 前の版と競合コピーは、このエントリがある共有フォルダから読む
  const entryRoot = getSharedEntryRoot(entry.id) ?? sharedRoot;
  const acceptsUpdates = canUpdateSharedNote(entry);
  const updatedByName = readUpdatedByName(entry);
  const noteVersions = useSharedNoteVersions(entry, entryRoot, updateOps);

  // 「更新あり」「新着コメント N」は開いた瞬間の控えで判定する。
  // 下の markSeen が控えを進めてしまうので、進む前の値を握っておく
  const [seenAtOpen] = useState(() => readSeenStore());
  // 自分で戻した・切り替えた版の hash。自分の書き込みを「更新あり」にしない
  const [selfWrittenHash, setSelfWrittenHash] = useState<string | null>(null);
  const commentTotal = useMemo(
    () => countCommentsFor(entry.id, allEntries),
    [entry.id, allEntries],
  );
  const wasUpdated =
    entry.hash !== selfWrittenHash &&
    isUpdatedSince(entry, currentIdentity?.email ?? null, seenAtOpen);
  const newComments = newCommentCount(entry.id, commentTotal, seenAtOpen);

  // 開いた＝読んだ、とみなして控えを更新する（一覧の印を消す）。
  // 通知の関数は毎レンダー作り直されうるので条件に混ぜない
  const onSeenRecordedRef = useRef(onSeenRecorded);
  onSeenRecordedRef.current = onSeenRecorded;
  useEffect(() => {
    markSeen(entry.id, entry.hash, commentTotal);
    onSeenRecordedRef.current?.();
  }, [entry.id, entry.hash, commentTotal]);

  const verifyHash = useCallback(async () => {
    setHashStatus("verifying");
    try {
      const provider = new LocalFolderSharedProvider(getSharedEntryRoot(entry.id) ?? sharedRoot);
      setHashStatus((await provider.verifyHash(entry.id)) ? "ok" : "mismatch");
    } catch {
      setHashStatus("error");
    }
  }, [sharedRoot, entry.id]);

  // 失敗の通知は呼び出し元のハンドラが出す（Library の handleFork と同じ作法）
  const handleFork = useCallback(async () => {
    setBusy(true);
    try {
      if (entry.type === "knowledge") await onForkKnowledge(entry.id);
      else await onForkNote(entry.id);
    } catch {
      // 失敗表示は呼び出し元
    } finally {
      setBusy(false);
    }
  }, [entry.id, entry.type, onForkNote, onForkKnowledge]);

  const handleCreateFromTemplate = useCallback(async () => {
    if (!onCreateNoteFromTemplate) return;
    setBusy(true);
    try {
      await onCreateNoteFromTemplate(entry.id);
    } catch {
      // 失敗表示は呼び出し元
    } finally {
      setBusy(false);
    }
  }, [entry.id, onCreateNoteFromTemplate]);

  const handleUnshare = useCallback(async () => {
    const confirmed = await confirmAction(
      uiT("library.unshareConfirm", { title }) +
        "\n\n" +
        uiT("share.unshareConfirmBody"),
      { destructive: true },
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      await onUnshare(entry);
    } finally {
      setBusy(false);
    }
  }, [entry, onUnshare, title, uiT]);

  // ── 署名（共有ノートだけ。持ち主も相手も同じ操作で、自分の署名を共有フォルダに置く）──
  const signatures = useSharedNoteSignatures({
    entry,
    entries: allEntries,
    identity: currentIdentity,
    root: entryRoot,
    title,
    readEntryBody,
    enabled: entry.type === "note",
    post: signatureDeps?.post,
    __provider: signatureDeps?.provider,
  });
  const signedViewer = useSignedDocumentViewer({
    getTarget: () => entry,
    findEntry: (id) => allEntries.find((e) => e.id === id),
    read: readEntryBody,
    onFail: () => undefined,
  });

  const reverseLinks = useMemo(
    () => buildReverseLinks(activeProjection).get(entry.id),
    [activeProjection, entry.id],
  );
  const entryById = useMemo(() => {
    const map = new Map<string, SharedEntry>();
    for (const e of allEntries) map.set(e.id, e);
    return map;
  }, [allEntries]);
  // このエントリへの「変更の提案」は投影ではなく封筒から数える（A-7）。
  // 投影は本文を読めた分しか埋まらないが、提案は extra.target だけで分かる
  const proposalIds = useMemo(
    () => proposalEntriesFor(entry.id, allEntries).map((e) => e.id),
    [entry.id, allEntries],
  );
  // この計画の行の記録（封筒の extra.planRow から数える。plan-row-ref.ts）
  const planRecordCount = useMemo(
    () => (entry.type === "note" ? findPlanRecords([entry.id], allEntries).length : 0),
    [entry.id, entry.type, allEntries],
  );
  const hasReverseLinks =
    (reverseLinks?.cites.length ?? 0) +
      (reverseLinks?.forks.length ?? 0) +
      (reverseLinks?.templates.length ?? 0) +
      proposalIds.length +
      planRecordCount >
    0;
  // 逆引きの行と隣接グラフのノードで同じ題名を出す（一覧に無い相手は null）
  const entryTitleById = useCallback(
    (id: string) => {
      const hit = entryById.get(id);
      return hit ? sharedEntryTitle(hit, uiT) : null;
    },
    [entryById, uiT],
  );
  // 逆引きと同じ材料を図で見る。中心はこのエントリ、隣接は 提案 / 引用 /
  // 派生版 / テンプレート由来。組み立ては純関数（shared-entry-graph.ts）
  const entryGraph = useMemo(
    () =>
      buildSharedEntryGraph({
        entryId: entry.id,
        entryTitle: title,
        links: reverseLinks,
        entries: allEntries,
        titleOf: entryTitleById,
      }),
    [entry.id, title, reverseLinks, allEntries, entryTitleById],
  );

  // 手順は投影から引く（本文を読めた共有ノートにだけ載る）
  const processProjection = activeProjection.entries[entry.id] ?? null;
  const processGraph = processProjection?.process?.graph ?? null;
  // StepFlowView を作り直すための key。id だけだと、共有ノートが更新されて同じ id の
  // まま別の手順構成に入れ替わったときに同じインスタンスが再利用され、新旧のノードが
  // 混ざって ELK が走らないまま全ノードが原点に重なる（ProcessGalleryView と同じ罠）。
  // 投影は元にした hash を持っているので、それが変われば作り直す
  const processKey = `${entry.id}:${processProjection?.hash ?? entry.hash}`;

  // 「AI に質問」を出す条件。AI が使えないとき・中身を持たない type
  // （素材の manifest / 指摘の封筒）では、タブごと出さない
  const chatAvailable = !!aiAvailable && supportsSharedChat(entry.type);

  // 「差分」を出す条件。変更の提案のときだけ（他の種別には比べる相手がいない）
  const isProposal = entry.type === "proposal";
  const diffState = useProposalDiff({
    entry,
    body,
    entries: allEntries,
    readEntryBody,
    override: proposalDiff,
  });

  // 提案の宛先エントリ（共有ライブラリから解決）。一覧に無ければ null
  const proposalTarget = useMemo(
    () => (isProposal ? (entryById.get(readProposalExtra(entry)?.target ?? "") ?? null) : null),
    [isProposal, entryById, entry],
  );
  /**
   * 「このノートに取り込む」を出す条件（§25b B-6）。
   *
   * 変更の提案で、かつ **宛先のノートの作者が自分** のときだけ。他人の提案を横から
   * 取り込む導線は作らない（取り込めるのは自分のノートだけ）。宛先が一覧に無い
   * ときは作者が分からないので出さない —— 押せるのに何も起きない口を作らない。
   */
  const canAdoptInNote =
    !!onAdoptInNote &&
    isProposal &&
    !!currentIdentity?.email &&
    proposalTarget?.author?.email === currentIdentity.email;

  // 押すだけ。宛先の手元ノートの解決も遷移も呼び出し側（note-app）の仕事
  const handleAdoptInNote = useCallback(() => {
    const targetId = readProposalExtra(entry)?.target;
    if (!targetId) return;
    onAdoptInNote?.({ proposalId: entry.id, targetId });
  }, [entry, onAdoptInNote]);

  // 提案でないエントリへ移ったのに差分タブが開いたままにならないようコメントへ戻す
  // （AI が使えなくなったときの手当てと同じ）
  useEffect(() => {
    if (railTab === "diff" && !isProposal) setRailTab("comments");
  }, [railTab, isProposal]);

  // AI が使えなくなった（モデルの登録が外れた等）ときに、見出しも中身も無い
  // パネルが開いたままにならないようコメントへ戻す（素材ビューの graph と同じ手当て）
  useEffect(() => {
    if (railTab === "chat" && !chatAvailable) setRailTab("comments");
  }, [railTab, chatAvailable]);

  // 段落を AI への引用にするときの表の名前解決。プレビューは全ページを 1 本に
  // 連結して描くので、表の名前もページ横断で 1 つにまとめる
  const tableMeta = useMemo<Record<string, TableMeta>>(() => {
    if (!body) return {};
    try {
      const doc = JSON.parse(body) as GraphiumDocument;
      const merged: Record<string, TableMeta> = {};
      for (const page of doc.pages ?? []) Object.assign(merged, page.tableMeta ?? {});
      return merged;
    } catch {
      return {};
    }
  }, [body]);

  /**
   * chat タブを開いているときの段落クリック = その段落について AI に聞く。
   *
   * 個人のノートの引用チャットと同じ semantics: 進行中の会話は退避され、
   * 引用付きの新しい会話が始まる（パネルは store の quotedMarkdown を自動で出す）。
   */
  const quoteBlockToChat = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      const editor = preview.previewEditorRef.current;
      if (!editor) return;
      const blockId = resolveClickedBlockId(e, editor);
      if (!blockId) return;
      let quoted = "";
      try {
        const block = editor.getBlock?.(blockId);
        if (!block) return;
        quoted = await blocksToMarkdown(editor, [block], {
          tableMeta,
          // 「表 N」の自動名は文書順で決まる。選択範囲だけで数えると画面と番号がずれる
          documentBlocks: editor.document,
        });
      } catch {
        // 変換できない段落（未知のブロック等）は引用にしない
        return;
      }
      if (!quoted.trim()) return;
      aiAssistant.openChat({ sourceBlockIds: [blockId], quotedMarkdown: quoted.trim() });
    },
    [aiAssistant, preview, tableMeta],
  );

  const handleBodyClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // chat タブを開いている間だけ、段落クリックの行き先が AI への引用に変わる。
      // それ以外は従来どおりコメントの付け先指定
      if (railTab === "chat" && chatAvailable && previewHasBlocks(entry.type)) {
        void quoteBlockToChat(e);
        return;
      }
      preview.handlePreviewClick(e);
    },
    [railTab, chatAvailable, entry.type, quoteBlockToChat, preview],
  );

  const updateCount = entry.history?.length ?? 0;
  const railItems = (
    [
      // 提案は差分から読み始める。並びも「まず違いを見て、それからコメントで返す」の順
      {
        tab: "diff",
        icon: <GitCompareArrows size={18} />,
        label: uiT("sharedNote.rail.diff"),
        show: isProposal,
      },
      { tab: "comments", icon: <MessageSquare size={18} />, label: uiT("panel.comments") },
      { tab: "chat", icon: <Bot size={18} />, label: uiT("sharedNote.rail.chat"), show: chatAvailable },
      { tab: "version", icon: <History size={18} />, label: uiT("sharedNote.rail.version") },
      { tab: "process", icon: <Waypoints size={18} />, label: uiT("sharedNote.rail.process") },
      { tab: "links", icon: <Link2 size={18} />, label: uiT("sharedNote.rail.links") },
      { tab: "graph", icon: <Network size={18} />, label: uiT("sharedNote.rail.graph") },
    ] satisfies { tab: RailTab; icon: React.ReactNode; label: string; show?: boolean }[]
  ).filter((i) => ("show" in i ? i.show : true));
  const railTitle = railItems.find((i) => i.tab === railTab)?.label ?? "";

  return (
    <div className="flex-1 flex overflow-hidden" data-testid="shared-note-view">
      {/* 左: ヘッダ + 本文 */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-border bg-background shrink-0">
          <Breadcrumb
            items={[
              { label: uiT("sidebar.library"), onClick: onBack },
              { label: uiT("sidebar.shared"), onClick: onBack },
              { label: title },
            ]}
          />
          <div className="mt-2 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[10px] text-muted-foreground/70">
                {sharedEntryTypeLabel(entry, uiT)}
                {isMine && (
                  <span className="ml-1.5 px-1 py-0.5 rounded bg-primary/10 text-primary normal-case">
                    {uiT("library.you")}
                  </span>
                )}
              </div>
              <h2 className="text-lg font-semibold text-foreground mt-0.5 flex items-center gap-2 min-w-0">
                <span className="truncate">{title}</span>
                {wasUpdated && (
                  <span
                    className="px-1 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[9px] shrink-0"
                    data-tooltip={uiT("comment.updatedBadgeHint")}
                  >
                    {uiT("comment.updatedBadge")}
                  </span>
                )}
                {newComments > 0 && (
                  <span
                    className="px-1 py-0.5 rounded bg-primary/10 text-primary text-[9px] tabular-nums shrink-0"
                    data-tooltip={uiT("comment.newBadgeHint")}
                  >
                    {uiT("comment.newBadge", { count: String(newComments) })}
                  </span>
                )}
                <AcceptsUpdatesBadge accepting={acceptsUpdates} />
                {entry.type === "note" && (
                  <NoteSignaturesBadge
                    count={signatures.count}
                    changed={signatures.anyChanged}
                    onClick={signatures.openPanel}
                  />
                )}
              </h2>
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {typeof entry.author?.name === "string" ? entry.author.name : uiT("library.unknownAuthor")}
                {typeof entry.author?.email === "string" && entry.author.email ? ` · ${entry.author.email}` : ""}
                {" · "}
                {formatDate(entry.updated_at)}
                {` · v${entry.version ?? 1}`}
                {updateCount > 0
                  ? ` · ${uiT("library.updateCount", { count: String(updateCount) })}`
                  : ""}
                {acceptsUpdates && updatedByName
                  ? ` · ${uiT("sharedNote.updates.lastUpdatedBy")}: ${updatedByName}`
                  : ""}
              </div>
              {/* 共有ノートへの署名。持ち主も相手も、自分の端末から署名できる */}
              {entry.type === "note" && (
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={signatures.openDialog}
                    data-testid="shared-note-sign"
                    data-tooltip={uiT("signature.menuHint")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded border border-border text-foreground cursor-pointer hover:bg-muted"
                  >
                    <PenLine size={12} />
                    {uiT("signature.menu")}
                  </button>
                  {signatures.notice && (
                    <span className="text-xs text-muted-foreground" role="status" data-testid="shared-note-sign-notice">
                      {signatures.notice}
                    </span>
                  )}
                </div>
              )}
              {/* 作者以外が受け付け中のノートを開いたとき: 写しを作る操作の意味を添える */}
              {acceptsUpdates && !isMine && (
                <p
                  className="text-[11px] text-muted-foreground mt-1"
                  data-testid="shared-note-fork-hint"
                >
                  {uiT("sharedNote.updates.forkHint")}
                </p>
              )}
            </div>
            {/* 操作は詳細パネルと同じ部品（出し分けの条件を二重に持たない） */}
            <div className={busy ? "opacity-50 pointer-events-none shrink-0" : "shrink-0"}>
              <SharedEntryActions
                entry={entry}
                isMine={isMine}
                onFork={
                  entry.type === "note" || entry.type === "knowledge"
                    ? () => void handleFork()
                    : undefined
                }
                onCreateFromTemplate={
                  entry.type === "template" && onCreateNoteFromTemplate
                    ? () => void handleCreateFromTemplate()
                    : undefined
                }
                onAdoptInNote={canAdoptInNote ? handleAdoptInNote : undefined}
                onUnshare={() => void handleUnshare()}
              />
            </div>
          </div>
        </div>

        {/* 同期ソフトの競合コピー（見つかったときだけ。気づけるよう本文の上に出す） */}
        {noteVersions.conflicts.length > 0 && (
          <div className="px-6 pt-3 shrink-0">
            <ConflictCopiesNotice names={noteVersions.conflicts} />
          </div>
        )}

        {/* 本文（個人のノートと同じ本文カラム幅・同じ余白）。段落クリックでコメントの付け先を指定。
            余白の取り方も個人のノート（note-app.tsx の本文ペイン）に合わせる: 左右 24px・
            上下 16px は 828px の箱の「外側」で取り、箱の内側には足さない。828px は
            「本文テキスト 720px + .bn-editor の padding-inline 54px×2」で既に余白込みの
            数字なので、内側に px を足すと本文だけが個人のノートより狭くなる。 */}
        <div className="flex-1 overflow-auto px-6 py-4">
          <div
            className="mx-auto w-full max-w-[828px]"
            ref={preview.previewRef}
            data-preview-scope={preview.previewScopeId}
            data-testid="shared-note-body"
            onClick={handleBodyClick}
          >
            <SharedEntryBody
              entry={entry}
              body={body}
              bodyError={bodyError}
              onEditorReady={preview.handleEditorReady}
            />
          </div>
        </div>
      </div>

      {/* 右: 展開パネル（幅は覚える） */}
      {railTab && (
        <div
          // bg-muted は個人のノートの右パネル（note-app.tsx の rightTab）と同じトーン。
          // アイコン縦列（bg-muted/50）と合わせて「本文＝明るい、右レール＝少し沈む」を保つ
          className="relative shrink-0 border-l border-border bg-muted flex flex-col overflow-hidden"
          style={{ width: railResize.widthStyle ?? "clamp(280px, 26vw, 420px)" }}
          data-testid={`shared-note-panel-${railTab}`}
        >
          <ResizeHandle
            handleProps={railResize.handleProps}
            isResizing={railResize.isResizing}
            label={uiT("sidePeek.resizeHandle")}
          />
          <div className="px-3 py-2 border-b border-border flex items-center gap-2 shrink-0">
            <span className="text-xs font-bold tracking-wide text-foreground">{railTitle}</span>
            <button
              onClick={() => setRailTab(null)}
              className="ml-auto p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
              aria-label={uiT("common.close")}
              data-tooltip={uiT("common.close")}
            >
              <X size={14} />
            </button>
          </div>

          {railTab === "diff" && isProposal && (
            <ProposalDiffPanel
              diff={diffState.diff}
              summary={diffState.summary}
              hasBase={diffState.hasBase}
              loading={diffState.loading}
              error={diffState.error}
              targetMissing={diffState.targetMissing}
              // 入口があるときは「ここは読むだけです」で終わらせず、どこから
              // 取り込めるのかを言う
              hasAdoptEntry={canAdoptInNote}
              // 本文プレビューの該当ブロックへ飛ぶ（コメントの ¶ チップと同じ仕掛け）
              onJumpToBlock={preview.jumpToBlock}
            />
          )}

          {railTab === "comments" && (
            <SharedEntryComments
              targetId={entry.id}
              targetHash={entry.hash}
              // コメントはエントリがある共有フォルダへ書く
              sharedRoot={getSharedEntryRoot(entry.id) ?? sharedRoot}
              currentIdentity={currentIdentity}
              // 解決済み（DI 未指定なら共有ストア）の一覧を渡す。生の DI prop を渡すと
              // SharedEntryComments 側でもう一度 useSharedLibrary が走り、同じストアを
              // 2 本購読して更新のたびに二重で再計算することになる
              entries={allEntries}
              readBody={readEntryBody}
              anchorLabel={preview.anchorLabel}
              onJumpToBlock={preview.jumpToBlock}
              pendingAnchor={preview.pendingAnchor}
              onClearAnchor={preview.clearAnchor}
              onSeenRecorded={onSeenRecorded}
              layout="panel"
            />
          )}

          {railTab === "chat" && chatAvailable && (
            <SharedNoteChatPanel
              entry={entry}
              body={body}
              // ハッシュ照合は「版」タブで押したときだけ走る。まだ確かめていない
              // （unknown）を「改変されている」とは言わない
              verified={hashStatus !== "mismatch"}
              onIngestChat={onIngestChat}
              deps={chatDeps}
            />
          )}

          {railTab === "version" && (
            <div className="flex-1 overflow-auto px-4 py-3 space-y-4 text-xs">
              <SharedNoteUpdatePanel
                entry={entry}
                isMine={isMine}
                currentIdentity={currentIdentity}
                root={entryRoot}
                versions={noteVersions.versions}
                onReload={noteVersions.reload}
                onSelfWrite={setSelfWrittenHash}
                ops={updateOps}
              />
              <div className="space-y-1.5">
                <SharedEntryMeta
                  entry={entry}
                  hashStatus={hashStatus}
                  onVerifyHash={() => void verifyHash()}
                />
                {isProposal && (
                  <ProposalMeta
                    entry={entry}
                    target={proposalTarget}
                    onOpenTarget={onOpenEntry}
                  />
                )}
                <PlanRowMeta entry={entry} entryTitleById={entryTitleById} onOpenEntry={onOpenEntry} />
              </div>
              <SharedEntryHistory entry={entry} />
            </div>
          )}

          {railTab === "process" && (
            <div className="flex-1 min-h-0 flex flex-col">
              {processGraph ? (
                // 読み取り専用（コールバックを渡さない ＝ P-3）。プロセス一覧の
                // 右ペインと同じ使い方にする
                <div className="flex-1 min-h-0">
                  <StepFlowView key={processKey} graph={processGraph} variant="preview" />
                </div>
              ) : (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                  {uiT("sharedNote.processEmpty")}
                </div>
              )}
            </div>
          )}

          {railTab === "links" && (
            <div className="flex-1 overflow-auto px-4 py-3">
              {hasReverseLinks ? (
                <div className="space-y-2">
                  {planRecordCount > 0 && (
                    <PlanRecordsSection planId={entry.id} entries={allEntries} derived={snapshot.derived} onOpenEntry={onOpenEntry} />
                  )}
                  <ReverseLinksSection
                    links={reverseLinks}
                    proposalIds={proposalIds}
                    entryTitleById={entryTitleById}
                    onOpenEntry={onOpenEntry}
                  />
                </div>
              ) : (
                // 「0 件」と断言しない: 元になるのは本文を読めた共有ノートの投影だけ
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {uiT("sharedNote.backlinksEmpty")}
                </p>
              )}
            </div>
          )}

          {railTab === "graph" && (
            <div className="flex-1 min-h-0 flex flex-col">
              {entryGraph.neighborCount > 0 ? (
                <div className="flex-1 min-h-0">
                  <NetworkGraphPanel
                    data={entryGraph}
                    // 中心以外はすべて shared: / proposal: のノードなので、
                    // 開き先は onOpenSharedEntry だけを通る（onNavigate は
                    // 手元のノート ID 用で、このグラフからは呼ばれない）
                    onNavigate={() => {}}
                    onOpenSharedEntry={onOpenEntry}
                  />
                </div>
              ) : (
                // 逆引きと同じ言い方: 元になるのは本文を読めた共有ノートの投影だけ
                <div className="px-4 py-8 text-xs text-muted-foreground leading-relaxed">
                  {uiT("sharedNote.graphEmpty")}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {entry.type === "note" && (
        <>
          <SignNoteDialog
            open={signatures.dialogOpen}
            onClose={signatures.closeDialog}
            onSubmit={(input) => void signatures.sign(input)}
            defaultName={currentIdentity?.name ?? ""}
            nameLocked
            notice={uiT("signature.sharedNotice")}
            busy={signatures.busy}
          />
          <NoteSignaturesPanel
            open={signatures.panelOpen}
            onClose={signatures.closePanel}
            signatures={signatures.summaries}
            inks={signatures.inks}
            onOpenSigned={(row) => {
              signatures.closePanel();
              signedViewer.open(row);
            }}
            omittedCount={signatures.omittedCount}
            onWithdraw={(row) => void signatures.withdraw(row)}
          />
          {signedViewer.modal}
        </>
      )}

      {/* 右端のアイコン縦列（個人のノートの右レールと同じ作り） */}
      <div className="shrink-0 w-10 border-l border-border bg-muted/50 flex flex-col items-center gap-1 py-2">
        {railItems.map((item) => (
          <button
            key={item.tab}
            onClick={() => setRailTab((prev) => (prev === item.tab ? null : item.tab))}
            data-tooltip={item.label}
            aria-label={item.label}
            aria-pressed={railTab === item.tab}
            data-testid={`shared-note-rail-${item.tab}`}
            className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors ${
              railTab === item.tab
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-background/50"
            }`}
          >
            {item.icon}
          </button>
        ))}
      </div>
    </div>
  );
}
