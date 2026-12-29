// 投入口モーダル — 既存資料を一括で持ち込むための入口
//
// 「何がノートになり、何が素材になるか」を最初に 1 文で言い切り（idle）、
// 進行中は Obsidian の vault インポートと同じ見た目の進捗バーを見せ（running）、
// 終わったら数字と次の動作を並べる復元レポートを出す（done）。
//
// この部品は状態を持たない。呼び出し側が state を差し替えることで idle →
// running → done を進める。ファイル選択・ドロップの受け取りだけをこの中で
// 完結させ、実際の取り込み処理（Markdown パース・素材登録等）は onFilesSelected
// を受けた呼び出し側の責務にする。

import { MediaTypeIcon } from "../asset-browser/media-type-icon";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/ui/modal";
import { Button } from "@/ui/button";
import { IntakeReceptacle } from "./IntakeReceptacle";
import { IntakePreflight } from "./IntakePreflight";
import { formatRemaining, type IntakeKind, type IntakeSummary } from "./preflight";
import { IntakeSectionTabs, type IntakeSection } from "./IntakeSectionTabs";
import { ConversationWorkdirList } from "./ConversationWorkdirList";
import { ConversationUnavailableNote } from "./ConversationUnavailableNote";
import { ConversationIngestOffer } from "./ConversationIngestOffer";
import type { ConversationIntakeState } from "../conversation-import/use-conversation-intake";
import type { IntakeFile, IntakeSelectionExtra, IntakeSource } from "./types";

/**
 * 対象外ファイルの内訳を「（.pptx 3・.xlsx 1・.bak 1）」の形にする。
 * 件数の多い順に上位 3 種まで表示し、4 種以上あれば末尾に「…」を足す。
 * 拡張子は言語に依存しない機械的な表記なので i18n キーは使わない
 */
function formatSkippedByExt(skippedByExt: Record<string, number>): string {
  const entries = Object.entries(skippedByExt).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return "";
  const top = entries.slice(0, 3).map(([ext, count]) => `${ext} ${count}`);
  const suffix = entries.length > 3 ? "…" : "";
  return `（${top.join("・")}${suffix}）`;
}

/** 完了画面で「開く」の行き先になる 1 件 */
export type IntakeOpenTarget = { kind: "note"; id: string } | { kind: "media"; id: string };
export type IntakeItemLabel = { name: string; type: MediaIndexEntry["type"] | "note" };

/**
 * 取り込んだものがちょうど 1 件なら、その 1 件を返す（完了画面の主ボタンを「開く」にする）。
 * PDF を 1 本入れた直後にやりたいのは、探すことより中身を見ることなので。
 * 既にあったノート（notesExisting）は ID を持たないので開けない — 数に入れて「1 件ではない」側に倒す
 */
export function singleIntakeTarget(
  state: Pick<Extract<IntakeState, { kind: "done" }>, "createdNoteIds" | "notesExisting" | "mediaFileIds">,
): IntakeOpenTarget | null {
  const total = state.createdNoteIds.length + state.notesExisting + state.mediaFileIds.length;
  if (total !== 1) return null;
  if (state.createdNoteIds.length === 1) return { kind: "note", id: state.createdNoteIds[0] };
  if (state.mediaFileIds.length === 1) return { kind: "media", id: state.mediaFileIds[0] };
  return null;
}

export type IntakeState =
  | { kind: "idle" }
  | {
      /** 大きな選択を始める前の確認。種類ごとに外せる */
      kind: "confirm";
      /** 選び直すたびに変わる番号（前の選択のチェックの状態を持ち越さない） */
      id?: number;
      summary: IntakeSummary;
      /** 保存先の空き。分からなければ null */
      freeBytes: number | null;
      /** 容量を裏で計算している間 true */
      sizing: boolean;
    }
  | {
      kind: "running";
      done: number;
      total: number;
      current?: string;
      failed: string[];
      doneBytes?: number;
      totalBytes?: number;
      /** 残り時間の見積もり（ミリ秒）。まだ出せないときは null か未指定 */
      remainingMs?: number | null;
    }
  | {
      kind: "done";
      notes: number;
      /** notes とは別カウント: 中身が同じファイルが既にノートとして存在し、新規作成しなかった件数 */
      notesExisting: number;
      materials: number;
      /** materials のうち、新規登録ではなく既に登録済みだった件数 */
      materialsExisting: number;
      linksResolved: number;
      linksUnresolved: number;
      failed: string[];
      /** 対象外で入れなかった件数 */
      skipped: number;
      /** 対象外ファイルの内訳（拡張子ごと。キーはドット付き小文字、無ければ "(none)"） */
      skippedByExt: Record<string, number>;
      /** フォルダを付けたファイルの「異なるフォルダ数」（ノート・素材あわせて重複なし） */
      folders: number;
      /** 今回新規作成したノートの ID（「まとめてナレッジ化」の対象特定に使う） */
      createdNoteIds: string[];
      /** 今回取り込んだ素材の fileId（登録済みも含む。「開く」「ナレッジ化」の対象特定に使う） */
      mediaFileIds: string[];
      /** 文字がまだ読めていない画像素材の件数（このあと裏で順に読み取る） */
      ocrPending: number;
      /** PowerPoint / Excel の展開で追加登録された派生素材（画像・CSV）の合計件数 */
      officeDerived: number;
      /** PowerPoint の展開で変換できずに捨てられた画像（EMF/WMF/TIFF 変換失敗等）の合計件数 */
      officeSkipped: number;
      /** Excel の展開で上限のために切ったシートの件数 */
      officeTruncated?: number;
      /** 保存先の空きが少なくなって止めたとき、取り込まなかった素材の件数 */
      stoppedForSpace?: number;
      aiAvailable: boolean;
    };

/** 「AI との会話」の区画。渡さなければ、ファイルの取り込みだけの今までの画面になる */
export type IntakeConversationProps = {
  state: ConversationIntakeState;
  section: IntakeSection;
  onSectionChange: (section: IntakeSection) => void;
  onToggle: (workdir: string) => void;
  onToggleAll: (next: boolean) => void;
  onImport: () => void;
  onRetry: () => void;
  /** 完了画面の「素材で見る」 */
  onViewMaterials: () => void;
  /** 完了画面の「まとめてナレッジ化」の申し出。押さなければ AI は呼ばれない */
  offer?: {
    /** 今回取り込んだ会話の本数 */
    total: number;
    /** 候補の本数 */
    candidates: number;
    /** ノートにまとめてあるため候補から外した本数 */
    leftOut?: number;
    onIngest: () => void;
  };
};

type IntakeModalProps = {
  open: boolean;
  onClose: () => void;
  state: IntakeState;
  /** 呼び出し側が「ウィンドウのどこかでドラッグ中」を知らせたいとき用。受け皿を強調する */
  dragActive?: boolean;
  /** 隠し input（webkitdirectory）でフォルダを選んだとき / ファイルを選んだとき / 受け皿に落としたとき。すべて同じ形で渡す */
  onFilesSelected: (files: IntakeFile[], source: IntakeSource, extra?: IntakeSelectionExtra) => void;
  /** 始める前の確認で「取り込む」を押した（選んだ種類を渡す） */
  onConfirm?: (kinds: Set<IntakeKind>) => void;
  /** 始める前の確認で「やめる」を押した */
  onCancelConfirm?: () => void;
  /** 復元レポートの次の動作 */
  onSearch?: () => void;
  /**
   * 「探す」ボタンの文言。"everything" は、行き先をノートと素材の横断検索にするときの案
   * （いまはストーリーだけが渡す。アプリは既定の "notes"）
   */
  searchEntry?: "notes" | "everything";
  onShowGraph?: () => void;
  /** 「AI に聞く」。今回取り込んだものを参照に付けた新しいチャットを開く。添えるものが無ければ渡さない（ボタンを出さない） */
  onAskAi?: () => void;
  /** AI 未設定のとき「AI を設定する」を押した */
  onSetupAi?: () => void;
  /** 「まとめてナレッジ化」。今回取り込んだノート ID・素材 fileId を渡す */
  onIngestAll?: (noteIds: string[], mediaFileIds: string[]) => void;
  /** 入ったものを開く（完了画面の一覧の行と、1 件のときの「開く」） */
  onOpen?: (target: IntakeOpenTarget) => void;
  /** 完了画面の一覧に出す名前と種類。索引にまだ無ければ undefined */
  describeItem?: (target: IntakeOpenTarget) => IntakeItemLabel | undefined;
  /** 「AI との会話」の区画 */
  conversation?: IntakeConversationProps;
  /** 外の AI から届いた素材の区画（届いたものがあるときだけ渡す。タブの上に出す） */
  offers?: ReactNode;
};


export function IntakeModal({
  open,
  onClose,
  state,
  dragActive = false,
  onFilesSelected,
  onConfirm,
  onCancelConfirm,
  onSearch,
  searchEntry,
  onShowGraph,
  onAskAi,
  onSetupAi,
  onIngestAll,
  onOpen,
  describeItem,
  conversation,
  offers,
}: IntakeModalProps) {
  const t = useT();
  const convKind = conversation?.state.kind;
  const convBusy = convKind === "importing" || convKind === "done";
  // タブは、ファイル側が待機中で、会話側が取り込み中・完了でないときだけ出す
  const showTabs = !!conversation && state.kind === "idle" && !convBusy;
  const showConversation = showTabs && conversation.section === "conversations";
  const showFiles = state.kind === "idle" && !convBusy && !showConversation;

  return (
    <Modal open={open} onClose={onClose}>
      <div className="w-[560px] max-w-[calc(100vw-2rem)]">
        <ModalHeader onClose={onClose}>
          {state.kind === "done" || convKind === "done" ? t("intake.doneTitle") : t("intake.title")}
        </ModalHeader>

        {showFiles && (
          <ModalBody>
            {offers && <div className="mb-5 border-b border-border pb-5">{offers}</div>}
            {showTabs && conversation && (
              <div className="mb-4">
                <IntakeSectionTabs value={conversation.section} onChange={conversation.onSectionChange} />
              </div>
            )}
            <IntakeReceptacle emphasized={dragActive} onFilesSelected={onFilesSelected} />
            <p className="text-xs text-muted-foreground mt-3">{t("intake.obsidianHint")}</p>
          </ModalBody>
        )}

        {showConversation && conversation && (
          <>
            <ModalBody>
              {offers && <div className="mb-5 border-b border-border pb-5">{offers}</div>}
              <div className="mb-4">
                <IntakeSectionTabs value={conversation.section} onChange={conversation.onSectionChange} />
              </div>
              {conversation.state.kind === "loading" && (
                <ConversationWorkdirList
                  status="loading"
                  items={[]}
                  selected={new Set()}
                  onToggle={conversation.onToggle}
                  onToggleAll={conversation.onToggleAll}
                />
              )}
              {conversation.state.kind === "ready" && (
                <ConversationWorkdirList
                  status="ready"
                  items={conversation.state.items}
                  selected={conversation.state.selected}
                  onToggle={conversation.onToggle}
                  onToggleAll={conversation.onToggleAll}
                  searchedPath={conversation.state.searchedPath}
                />
              )}
              {conversation.state.kind === "unavailable" && <ConversationUnavailableNote />}
              {conversation.state.kind === "error" && (
                <div className="flex flex-col items-start gap-2">
                  <p className="text-sm text-foreground">{t("intake.conversation.loadError")}</p>
                  <Button variant="outline" size="sm" onClick={conversation.onRetry}>
                    {t("intake.conversation.retry")}
                  </Button>
                </div>
              )}
            </ModalBody>
            {conversation.state.kind === "ready" && (
              <ModalFooter>
                <Button
                  variant="primary"
                  disabled={conversation.state.selected.size === 0}
                  onClick={conversation.onImport}
                >
                  {t("intake.conversation.importButton")}
                </Button>
              </ModalFooter>
            )}
          </>
        )}

        {conversation?.state.kind === "importing" && (
          <ModalBody>
            {/* ファイルの running と同じ見た目（ファイル名の行だけ無い） */}
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-foreground">
                  {t("intake.running", {
                    done: String(conversation.state.done),
                    total: String(conversation.state.total),
                  })}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{
                    width: `${(conversation.state.done / Math.max(1, conversation.state.total)) * 100}%`,
                  }}
                />
              </div>
            </div>
          </ModalBody>
        )}

        {conversation?.state.kind === "done" && (
          <>
            <ModalBody>
              <div className="space-y-4">
                <dl className="rounded-lg border border-border divide-y divide-border text-sm">
                  {(
                    [
                      ["intake.conversation.statCreated", conversation.state.created],
                      ["intake.conversation.statUpdated", conversation.state.updated],
                      ["intake.conversation.statUnchanged", conversation.state.unchanged],
                    ] as const
                  ).map(([key, count]) => (
                    <div key={key} className="flex items-baseline justify-between px-4 py-2">
                      <dt className="text-muted-foreground">{t(key)}</dt>
                      <dd className="font-medium tabular-nums text-foreground">{count}</dd>
                    </div>
                  ))}
                  {conversation.state.failed > 0 && (
                    <div className="flex items-baseline justify-between px-4 py-2">
                      <dt className="text-muted-foreground">{t("intake.statFailed")}</dt>
                      <dd className="font-medium tabular-nums text-destructive">{conversation.state.failed}</dd>
                    </div>
                  )}
                </dl>
                {conversation.offer && (
                  <ConversationIngestOffer total={conversation.offer.total} candidates={conversation.offer.candidates} leftOut={conversation.offer.leftOut} />
                )}
                <div className="flex flex-wrap gap-2">
                  {conversation.offer && conversation.offer.candidates > 0 && (
                    <Button variant="outline" size="sm" onClick={conversation.offer.onIngest} data-tooltip={t("intake.ingestAllHint")}>
                      {t("intake.ingestAll")}
                    </Button>
                  )}
                  <Button variant="primary" size="sm" onClick={conversation.onViewMaterials}>
                    {t("intake.conversation.viewMaterials")}
                  </Button>
                </div>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="outline" onClick={onClose}>
                {t("common.close")}
              </Button>
            </ModalFooter>
          </>
        )}

        {state.kind === "confirm" && (
          <ModalBody>
            <IntakePreflight
              key={state.id ?? 0}
              summary={state.summary}
              freeBytes={state.freeBytes}
              sizing={state.sizing}
              onConfirm={(kinds) => onConfirm?.(kinds)}
              onCancel={() => (onCancelConfirm ?? onClose)()}
            />
          </ModalBody>
        )}

        {state.kind === "running" && (
          <ModalBody>
            {/* × は出すが、押しても取り込みループ自体は中断できない
                （今の実装は一括処理のため）。閉じると進捗の表示だけが消える */}
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-foreground">
                  {t("intake.running", { done: String(state.done), total: String(state.total) })}
                </span>
                {state.failed.length > 0 && (
                  <span className="text-destructive text-xs">
                    {t("noteList.importFailedCount", { count: String(state.failed.length) })}
                  </span>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${(state.done / Math.max(1, state.total)) * 100}%` }}
                />
              </div>
              {state.remainingMs != null && (
                <div className="text-xs text-muted-foreground">
                  {t("intake.remaining.label", { time: formatRemaining(state.remainingMs, t) })}
                </div>
              )}
              {state.current && (
                <div className="text-xs text-muted-foreground truncate">
                  {t("noteList.importProcessing", { name: state.current })}
                </div>
              )}
            </div>
          </ModalBody>
        )}

        {state.kind === "done" && (
          <>
            <ModalBody>
              <div className="space-y-4">
                {/* 数字は 1 列に縦に並べる。2 列グリッドだと左列の数字と右列の見出しが
                    隣り合って「36Materials」のように読めてしまう */}
                <dl className="rounded-lg border border-border divide-y divide-border text-sm">
                  <div className="flex items-baseline justify-between px-4 py-2">
                    <dt className="text-muted-foreground">{t("intake.statNotes")}</dt>
                    <dd className="font-medium tabular-nums text-foreground">
                      {state.notes}
                      {state.notesExisting > 0 && (
                        <span className="text-xs text-muted-foreground font-normal ml-2">
                          {t("intake.statNotesExisting", { count: String(state.notesExisting) })}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between px-4 py-2">
                    <dt className="text-muted-foreground">{t("intake.statMaterials")}</dt>
                    <dd className="font-medium tabular-nums text-foreground">
                      {state.materials}
                      {state.materialsExisting > 0 && (
                        <span className="text-xs text-muted-foreground font-normal ml-2">
                          {t("intake.statMaterialsExisting", { count: String(state.materialsExisting) })}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between px-4 py-2">
                    <dt className="text-muted-foreground">{t("intake.statLinks")}</dt>
                    <dd className="font-medium tabular-nums text-foreground">
                      {state.linksResolved}
                      {state.linksUnresolved > 0 && (
                        <span className="text-xs text-muted-foreground font-normal ml-2">
                          {t("intake.statUnresolved", { count: String(state.linksUnresolved) })}
                        </span>
                      )}
                    </dd>
                  </div>
                  {state.folders > 0 && (
                    <div className="flex items-baseline justify-between px-4 py-2">
                      <dt className="text-muted-foreground">{t("intake.statFolders")}</dt>
                      <dd className="font-medium tabular-nums text-foreground">{state.folders}</dd>
                    </div>
                  )}
                  {state.failed.length > 0 && (
                    <div className="flex items-baseline justify-between px-4 py-2">
                      <dt className="text-muted-foreground">{t("intake.statFailed")}</dt>
                      <dd className="font-medium tabular-nums text-destructive">{state.failed.length}</dd>
                    </div>
                  )}
                </dl>

                <IntakeItemList state={state} onOpen={onOpen} describeItem={describeItem} />

                {state.linksUnresolved > 0 && (
                  <p className="text-xs text-muted-foreground">{t("import.unresolvedLinksNote")}</p>
                )}
                {state.officeDerived > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("intake.officeDerived", { count: String(state.officeDerived) })}
                  </p>
                )}
                {state.officeSkipped > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("intake.officeSkipped", { count: String(state.officeSkipped) })}
                  </p>
                )}
                {(state.officeTruncated ?? 0) > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("intake.officeTruncated", { count: String(state.officeTruncated) })}
                  </p>
                )}
                {(state.stoppedForSpace ?? 0) > 0 && (
                  <p className="text-xs text-destructive">
                    {t("intake.stoppedForSpace", { count: String(state.stoppedForSpace) })}
                  </p>
                )}
                {state.skipped > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("intake.skipped", { count: String(state.skipped) })}
                    {Object.keys(state.skippedByExt).length > 0 && (
                      <span className="text-xs text-muted-foreground">
                        {formatSkippedByExt(state.skippedByExt)}
                      </span>
                    )}
                  </p>
                )}
                {state.ocrPending > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("intake.ocrPending", { count: String(state.ocrPending) })}
                  </p>
                )}
                {state.failed.length > 0 && (
                  <p className="text-xs text-destructive">
                    {t("noteList.importFailedFiles", { names: state.failed.join(", ") })}
                  </p>
                )}

                <IntakeNextActions
                  state={state}
                  onSearch={onSearch}
                  searchEntry={searchEntry}
                  onShowGraph={onShowGraph}
                  onAskAi={onAskAi}
                  onSetupAi={onSetupAi}
                  onIngestAll={onIngestAll}
                  onOpen={onOpen}
                />
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="outline" onClick={onClose}>
                {t("common.close")}
              </Button>
            </ModalFooter>
          </>
        )}
      </div>
    </Modal>
  );
}

/** 完了画面に並べる件数の上限。残りは「ほか N 件」 */
const ITEM_LIST_LIMIT = 8;

/** 入ったノートと素材の一覧。押すと開く */
function IntakeItemList({
  state,
  onOpen,
  describeItem,
}: Pick<IntakeModalProps, "onOpen" | "describeItem"> & { state: Extract<IntakeState, { kind: "done" }> }) {
  const t = useT();
  if (!onOpen || !describeItem) return null;
  const targets: IntakeOpenTarget[] = [
    ...state.createdNoteIds.map((id) => ({ kind: "note" as const, id })),
    ...[...new Set(state.mediaFileIds)].map((id) => ({ kind: "media" as const, id })),
  ];
  const shown: Array<{ target: IntakeOpenTarget; label: IntakeItemLabel }> = [];
  for (const target of targets) {
    if (shown.length >= ITEM_LIST_LIMIT) break;
    const label = describeItem(target);
    if (label) shown.push({ target, label });
  }
  if (shown.length === 0) return null;
  const rest = targets.length - shown.length;
  return (
    <div>
      <ul className="rounded-lg border border-border divide-y divide-border text-sm">
        {shown.map(({ target, label }) => (
          <li key={`${target.kind}:${target.id}`}>
            <button
              type="button"
              onClick={() => onOpen(target)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted/50"
            >
              <MediaTypeIcon type={label.type} size={24} />
              <span className="min-w-0 truncate text-foreground">{label.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{t("intake.moreItems", { count: String(rest) })}</p>
      )}
    </div>
  );
}

type IntakeNextActionsProps = Pick<
  IntakeModalProps,
  "onSearch" | "searchEntry" | "onShowGraph" | "onAskAi" | "onSetupAi" | "onIngestAll" | "onOpen"
> & { state: Extract<IntakeState, { kind: "done" }> };

/**
 * 完了画面の「次に」のボタン群。取り込んだ件数で主ボタンを変える。
 * - 1 件: 主ボタンは「開く」。続けて「ナレッジ化」「AI に聞く」。探す・つながりは出さない（入れたばかりの 1 件には用が無い）
 * - 複数: AI があれば主ボタンは「まとめてナレッジ化」。探す・つながり・AI に聞くは脇に置く
 * 登録済みだったものも対象に含める（同じファイルを入れ直しても同じボタンが出る）
 */
export function IntakeNextActions({
  state,
  onSearch,
  searchEntry = "notes",
  onShowGraph,
  onAskAi,
  onSetupAi,
  onIngestAll,
  onOpen,
}: IntakeNextActionsProps) {
  const t = useT();
  const single = onOpen ? singleIntakeTarget(state) : null;
  const canIngest =
    state.aiAvailable && (state.createdNoteIds.length > 0 || state.mediaFileIds.length > 0);
  const ingest = () => onIngestAll?.(state.createdNoteIds, state.mediaFileIds);

  // AI 未設定のときは「AI を設定する」1 つに任せる（ナレッジ化・AI に聞くの分岐を増やさない）
  const aiButtons = !state.aiAvailable ? (
    <Button variant="ghost" size="sm" onClick={onSetupAi} data-tooltip={t("intake.setupAiHint")}>
      {t("intake.setupAi")}
    </Button>
  ) : onAskAi ? (
    <Button variant="outline" size="sm" onClick={onAskAi}>
      {t("intake.askAi")}
    </Button>
  ) : null;

  if (single) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={() => onOpen?.(single)}>
          {t("intake.open")}
        </Button>
        {canIngest && (
          <Button variant="outline" size="sm" onClick={ingest} data-tooltip={t("intake.ingestOneHint")}>
            {t("intake.ingestOne")}
          </Button>
        )}
        {aiButtons}
      </div>
    );
  }

  return (
    <div>
      <p className="text-xs text-muted-foreground mb-2">{t("intake.next")}</p>
      <div className="flex flex-wrap gap-2">
        {canIngest && (
          <Button variant="primary" size="sm" onClick={ingest} data-tooltip={t("intake.ingestAllHint")}>
            {t("intake.ingestAll")}
          </Button>
        )}
        <Button
          variant={canIngest ? "outline" : "primary"}
          size="sm"
          onClick={onSearch}
          data-tooltip={searchEntry === "everything" ? t("intake.searchEverythingHint") : undefined}
        >
          {t(searchEntry === "everything" ? "intake.searchEverything" : "intake.search")}
        </Button>
        <Button variant="outline" size="sm" onClick={onShowGraph}>
          {t("intake.graph")}
        </Button>
        {aiButtons}
      </div>
    </div>
  );
}
