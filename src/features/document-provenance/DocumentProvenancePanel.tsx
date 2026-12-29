// ドキュメント来歴パネル
// 手動で残した「版」と自動保存の「リビジョン」を 1 本のタイムラインに統合表示する。
// 版が主役（primary で強調・全文を開ける）、リビジョンは参考（差分ハイライト）。

import { useEffect, useState } from "react";
import { ChevronRight, ChevronDown } from "lucide-react";
import type { DocumentProvenance, RevisionSummary, RevisionEntity, BlockContentDiff, EditActivity, EditAgent } from "./types";
import { getDisplayLabelName, useT } from "../../i18n";
import { loadAuthorIdentity } from "../identity/store";
import { activityTypeLabelKey } from "./activity-label";
import type { SnapshotMeta } from "../version-snapshots/types";
import { SnapshotRow, formatDateTime, type SnapshotRowSeal } from "../version-snapshots/SnapshotRow";
import { CheckpointRow } from "../version-snapshots/CheckpointRow";
import type { CheckpointMeta } from "../version-snapshots/checkpoint-rules";
import {
  MaintenanceRunList,
  runsTouchPage,
  type MaintenanceListBinding,
} from "../knowledge-maintenance/MaintenanceRunList";
import { ownGet } from "../../lib/own-table";

/** 取り込みソース（EditActivity.used）の表示用解決結果 */
export type ResolvedRevisionSource = {
  /** 表示ラベル（ノートタイトル / 外部ソースのキー） */
  label: string;
  /** ソース種別（note / wiki / pdf / url / document / chat） */
  kind: string;
  /** SidePeek 等で開ける ID（開けないソースは undefined） */
  openId?: string;
};

type Props = {
  provenance: DocumentProvenance | null | undefined;
  /** 手動で残した版（新しい順でなくてよい。内部で時系列ソートする） */
  snapshots?: SnapshotMeta[];
  /** 自動で残った控え。版と同じタイムラインに控えめに並べる */
  checkpoints?: CheckpointMeta[];
  selectedCheckpointId?: string | null;
  onOpenCheckpoint?: (checkpointId: string) => void;
  onRestoreCheckpoint?: (checkpointId: string) => void;
  /** 中央サイドピークで開いている版の ID（選択強調用） */
  selectedSnapshotId?: string | null;
  /** リビジョン選択時のコールバック（ブロック ID 一覧） */
  onHighlightBlocks?: (blockIds: string[]) => void;
  /** EditActivity.used の ID を表示用に解決する（未指定なら生 ID をそのまま表示） */
  resolveSource?: (id: string) => ResolvedRevisionSource;
  /** ソースチップのクリックで開く（resolveSource が openId を返したチップのみ有効） */
  onOpenSource?: (openId: string) => void;
  /** 版をサイドピークで開く */
  onOpenSnapshot?: (snapshotId: string) => void;
  /** 版を下敷きに新ノートを派生する */
  onDeriveSnapshot?: (snapshotId: string) => void;
  /** 版の内容で現在のドキュメントを上書きする（渡された文書種別でのみボタンが出る） */
  onRestoreSnapshot?: (snapshotId: string) => void;
  /** 版のラベルを変更する（空文字は「未命名に戻す」） */
  onRenameSnapshot?: (snapshotId: string, label: string) => void;
  /** 版を削除する */
  onDeleteSnapshot?: (snapshotId: string) => void;
  /** 封印した版の表示用の要約（受領書から呼び出し側が作る）。無い版は受領書の状態だけで出す */
  sealSummaries?: Record<string, SnapshotRowSeal>;
  /** 人が残した版を封印する（渡したときだけ「証拠として固定する」が出る） */
  onSealSnapshot?: (snapshotId: string) => void;
  /** 封印をアプリ内で検証する */
  onVerifySeal?: (snapshotId: string) => void;
  /** 封印の証拠を書き出す */
  onExportSeal?: (snapshotId: string) => void;
  /**
   * ナレッジのページを開いているときだけ渡す。そのページが関わった保守の操作（統合・作り直し・
   * アーカイブなど）を、取り消せる形で並べる節を出す
   */
  maintenance?: { binding: MaintenanceListBinding; wikiId: string };
};

/** テキストを省略表示（長すぎる場合） */
function truncate(text: string, max = 80): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + "…";
}

/** 変更サマリを人間が読める形式に変換 */
function formatSummary(summary: RevisionSummary, t: ReturnType<typeof useT>): string[] {
  const parts: string[] = [];
  const count = (key: string, n: number) => {
    if (n > 0) parts.push(t(key as never, { n: String(n) }));
  };
  count("history.added", summary.blocksAdded);
  count("history.changed", summary.blocksModified);
  count("history.removed", summary.blocksRemoved);
  // 声で入った段落（声で書く・録音から入れる）。AI が整えたものがあれば内訳を添える
  const voice = summary.voiceInputs ?? [];
  if (voice.length > 0) {
    const tidied = voice.filter((v) => v.tidiedByAi).length;
    parts.push(
      tidied > 0
        ? t("history.voiceInputsTidied", { n: String(voice.length), m: String(tidied) })
        : t("history.voiceInputs", { n: String(voice.length) }),
    );
  }
  // 紙の写真から入った段落（i18n キーは history.paperInputs）
  const paper = summary.paperInputs ?? [];
  if (paper.length > 0) parts.push(t("history.paperInputs" as never, { n: String(paper.length) }));
  // 画像などのラベル・表の注釈（件数）
  const mediaLabels = summary.mediaLabelsChanged ?? [];
  if (mediaLabels.length > 0) parts.push(t("history.mediaLabels" as never, { n: String(mediaLabels.length) }));
  const tableMeta = summary.tableMetaChanged ?? [];
  if (tableMeta.length > 0) parts.push(t("history.tableMeta" as never, { n: String(tableMeta.length) }));
  if (summary.labelsChanged.length > 0) {
    parts.push(t("history.labelsChanged" as never, { names: summary.labelsChanged.map((l) => getDisplayLabelName(String(l))).join(", ") }));
  }
  count("history.stepLinksAdded", summary.provLinksAdded);
  count("history.stepLinksRemoved", summary.provLinksRemoved);
  count("history.linksAdded", summary.knowledgeLinksAdded);
  count("history.linksRemoved", summary.knowledgeLinksRemoved);
  return parts;
}

/** 操作種別の表示ラベル（キー対応は activity-label.ts に一元化。lineage/グラフと共用） */
function activityTypeLabel(type: string, t: ReturnType<typeof useT>): string {
  const key = activityTypeLabelKey(type);
  return key ? t(key as never) : type;
}

/** 誰の操作か。自分の編集と、名前の分からない人の編集では出さない（null） */
function agentName(agent: EditAgent, t: ReturnType<typeof useT>): { name: string; email?: string } | null {
  // モデルの分からない記録は、ラベルが "ai" になっている
  if (agent.type === "ai") return { name: String(agent.label).toLowerCase() === "ai" ? "AI" : `AI ${agent.label}` };
  if (agent.type === "instrument") return { name: `${t("history.agent.instrument")} ${agent.label}` };
  const author = agent.author;
  if (!author?.name) return null;
  const me = loadAuthorIdentity();
  if (me && me.name === author.name && me.email === author.email) return null;
  return { name: author.name, email: author.email };
}

/** RevisionSummary から変更ブロック ID を集約 */
function getChangedBlockIds(summary: RevisionSummary): string[] {
  return [
    ...(summary.addedBlockIds ?? []),
    ...(summary.modifiedBlockIds ?? []),
    // 注釈だけの版も、該当の画像・表を強調できるように
    ...(summary.mediaLabelsChanged ?? []),
    ...(summary.tableMetaChanged ?? []).map((c) => c.blockId),
  ];
}

/** diff type のアイコン・色 */
function diffTypeStyle(type: BlockContentDiff["type"]) {
  switch (type) {
    case "add": return { icon: "+", color: "text-green-600 dark:text-green-400" };
    case "remove": return { icon: "−", color: "text-red-600 dark:text-red-400" };
    case "modify": return { icon: "~", color: "text-blue-600 dark:text-blue-400" };
    // 新しい版が足した種類（この版は知らない）。印を中立にして、ブロックの id だけを見せる
    default: return { icon: "·", color: "text-muted-foreground" };
  }
}

/** テキスト差分の展開表示 */
function ContentDiffView({ diffs }: { diffs: BlockContentDiff[] }) {
  return (
    <div className="mt-1.5 space-y-1 border-t border-border/50 pt-1.5">
      {diffs.map((diff, i) => {
        const { icon, color } = diffTypeStyle(diff.type);
        const known = diff.type === "add" || diff.type === "remove" || diff.type === "modify";
        return (
          <div key={i} className="text-xs leading-relaxed">
            <div className="flex items-start gap-1">
              <span className={`font-bold ${color} shrink-0 w-3 text-center`}>{icon}</span>
              {/* 知らない種類は見せる文が無いので、id で指す */}
              {!known && (
                <span className="font-mono text-muted-foreground/60 shrink-0">{(diff as BlockContentDiff).blockId.slice(0, 8)}</span>
              )}
              <div className="min-w-0 flex-1">
                {diff.type === "modify" && diff.before && (
                  <div className="text-red-600/70 dark:text-red-400/70 line-through break-all">
                    {truncate(diff.before)}
                  </div>
                )}
                {(diff.type === "add" || diff.type === "modify") && diff.after && (
                  <div className={`${diff.type === "add" ? "text-green-600/70 dark:text-green-400/70" : "text-foreground/70"} break-all`}>
                    {truncate(diff.after)}
                  </div>
                )}
                {diff.type === "remove" && diff.before && (
                  <div className="text-red-600/70 dark:text-red-400/70 line-through break-all">
                    {truncate(diff.before)}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 自動保存リビジョン 1 件のカード（参考＝控えめ表示） */
function RevisionCard({
  rev,
  activity,
  agent,
  isSelected,
  onClick,
  resolveSource,
  onOpenSource,
  t,
}: {
  rev: RevisionEntity;
  activity: EditActivity | undefined;
  agent: EditAgent | null;
  isSelected: boolean;
  onClick: () => void;
  resolveSource?: (id: string) => ResolvedRevisionSource;
  onOpenSource?: (openId: string) => void;
  t: ReturnType<typeof useT>;
}) {
  const summaryParts = formatSummary(rev.summary, t);
  const hasBlocks = getChangedBlockIds(rev.summary).length > 0;
  const hasDiffs = rev.summary.contentDiff && rev.summary.contentDiff.length > 0;
  const clickable = hasBlocks || hasDiffs;
  const who = agent ? agentName(agent, t) : null;
  // ふつうの編集は、したこと（追加・変更・削除）だけで分かる。種類を出すのは、それ以外の操作と、書くことが無いとき
  const typeLabel =
    activity && (activity.type !== "human_edit" || summaryParts.length === 0)
      ? activityTypeLabel(activity.type, t)
      : null;

  return (
    <div
      onClick={() => clickable && onClick()}
      className={[
        "border rounded px-2.5 py-1.5 text-xs space-y-0.5 transition-colors",
        isSelected ? "border-primary bg-primary/5" : "border-border bg-background",
        clickable ? "cursor-pointer hover:border-primary/50" : "",
      ].join(" ")}
    >
      {/* 細いパネル（下限 300px）では日時と名前が詰まるので、収まらないときは名前が次の行へ落ちる */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-muted-foreground">
        <span className="whitespace-nowrap">{formatDateTime(rev.savedAt)}</span>
        {who && <span data-tooltip={who.email}>{who.name}</span>}
      </div>
      {(typeLabel || summaryParts.length > 0) && (
        <div className="text-foreground">
          {typeLabel && (
            <span className="mr-1.5 rounded bg-primary/10 px-1 py-0.5 font-semibold text-primary">{typeLabel}</span>
          )}
          {summaryParts.join(t("history.separator"))}
        </div>
      )}
      {/* 成長タイムライン: この操作が取り込んだソース（EditActivity.used） */}
      {activity && activity.used && activity.used.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          <span className="text-xs text-muted-foreground/70 shrink-0">{t("history.sources")}</span>
          {activity.used.map((srcId) => {
            const resolved = resolveSource?.(srcId) ?? { label: srcId, kind: "note" };
            const clickableChip = Boolean(resolved.openId && onOpenSource);
            const chipClass =
              "max-w-[160px] truncate rounded border border-border/70 bg-muted/40 px-1 py-px text-xs text-muted-foreground";
            return clickableChip ? (
              <button
                key={srcId}
                type="button"
                data-tooltip={`${resolved.kind}: ${srcId}`}
                className={`${chipClass} cursor-pointer hover:border-primary/60 hover:text-foreground`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSource!(resolved.openId!);
                }}
              >
                {resolved.label}
              </button>
            ) : (
              <span key={srcId} data-tooltip={`${resolved.kind}: ${srcId}`} className={chipClass}>
                {resolved.label}
              </span>
            );
          })}
        </div>
      )}
      {/* テキスト差分の展開表示（選択時） */}
      {isSelected && hasDiffs && <ContentDiffView diffs={rev.summary.contentDiff!} />}
    </div>
  );
}

type TimelineItem =
  | { kind: "snap"; at: string; snap: SnapshotMeta }
  | { kind: "checkpoint"; at: string; checkpoint: CheckpointMeta }
  | { kind: "rev"; at: string; rev: RevisionEntity }
  /** 連続する自動リビジョンの集約（版が主役のとき、編集ログは畳む） */
  | { kind: "revGroup"; at: string; revs: RevisionEntity[] };

export function DocumentProvenancePanel({
  provenance,
  snapshots,
  checkpoints,
  selectedCheckpointId,
  onOpenCheckpoint,
  onRestoreCheckpoint,
  selectedSnapshotId,
  onHighlightBlocks,
  resolveSource,
  onOpenSource,
  onOpenSnapshot,
  onDeriveSnapshot,
  onRestoreSnapshot,
  onRenameSnapshot,
  onDeleteSnapshot,
  sealSummaries,
  onSealSnapshot,
  onVerifySeal,
  onExportSeal,
  maintenance,
}: Props) {
  const t = useT();
  const [selectedRevId, setSelectedRevId] = useState<string | null>(null);
  // 保守の操作の一覧は、この節が出たときに読み始める（早期 return より前に置く）。
  // 読み込みを頼む前は節を出さない
  const ensureMaintenanceLoaded = maintenance?.binding.ensureLoaded;
  const [maintenanceRequested, setMaintenanceRequested] = useState(false);
  useEffect(() => {
    if (!ensureMaintenanceLoaded) return;
    ensureMaintenanceLoaded();
    setMaintenanceRequested(true);
  }, [ensureMaintenanceLoaded]);
  // 折りたたまれた「編集 N 回」グループのうち、開いているもの（key = 先頭 rev の id）
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // 読み込み中だけを理由にした節は、まだ一度も読み終えていない間に限る（読み直しで見出しが一瞬出るのを避ける）
  const maintenanceLoading = maintenance?.binding.loading ?? false;
  const [maintenanceLoadedOnce, setMaintenanceLoadedOnce] = useState(false);
  useEffect(() => {
    if (maintenanceRequested && !maintenanceLoading) setMaintenanceLoadedOnce(true);
  }, [maintenanceRequested, maintenanceLoading]);

  const revisions = provenance?.revisions ?? [];
  const snaps = snapshots ?? [];
  const cps = checkpoints ?? [];

  // 該当が 1 件も無いときは節ごと出さない。ただし読み込み中、または「さらに読み込む」が残っている
  // ときは出す（読み込み済みの範囲に無いだけかもしれないため）
  const showMaintenance =
    maintenance !== undefined &&
    maintenanceRequested &&
    ((maintenanceLoading && !maintenanceLoadedOnce) ||
      maintenance.binding.hasMore ||
      runsTouchPage(maintenance.binding.runs, maintenance.wikiId));

  // 版・リビジョンが無くても、保守の操作の記録があれば節だけは出す
  if (revisions.length === 0 && snaps.length === 0 && cps.length === 0 && !showMaintenance) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm p-4">
        {t("history.empty")}
      </div>
    );
  }

  const activityMap = new Map((provenance?.activities ?? []).map((a) => [a.id, a]));
  const agentMap = new Map((provenance?.agents ?? []).map((a) => [a.id, a]));

  // 版とリビジョンを時系列（新しい順）に統合
  const flat: TimelineItem[] = [
    ...revisions.map((rev): TimelineItem => ({ kind: "rev", at: rev.savedAt, rev })),
    ...snaps.map((snap): TimelineItem => ({ kind: "snap", at: snap.savedAt, snap })),
    ...cps.map((checkpoint): TimelineItem => ({ kind: "checkpoint", at: checkpoint.contentAt, checkpoint })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  // 版が 1 つ以上あるときは版を主役にし、間の連続リビジョンを「編集 N 回」に畳む。
  // 版も控えも無いノートは従来どおり全リビジョンを並べる（体験を変えない）。
  const items: TimelineItem[] = [];
  if (snaps.length === 0 && cps.length === 0) {
    items.push(...flat);
  } else {
    for (const it of flat) {
      const last = items[items.length - 1];
      if (it.kind === "rev" && last?.kind === "revGroup") {
        last.revs.push(it.rev);
      } else if (it.kind === "rev") {
        items.push({ kind: "revGroup", at: it.at, revs: [it.rev] });
      } else {
        items.push(it);
      }
    }
  }

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const rowLabels = {
    unnamed: t("version.unnamed"),
    open: t("version.open"),
    derive: t("version.derive"),
    restore: t("version.restore"),
    rename: t("version.rename"),
    delete: t("version.delete"),
    aiRewriteBadge: t("version.aiRewriteBadge"),
    frameBackfillBadge: t("version.frameBackfillBadge"),
    seal: t("version.seal.seal"),
    sealedBadge: t("version.seal.sealedBadge"),
    verifySeal: t("version.seal.verifySeal"),
    exportSeal: t("version.seal.exportSeal"),
    provenBefore: t("version.seal.provenBefore"),
    proofWaiting: t("version.seal.proofWaiting"),
    proofNone: t("version.seal.proofNone"),
    sealProblem: t("version.seal.sealProblem"),
  };

  const handleRevisionClick = (revId: string, summary: RevisionSummary) => {
    if (selectedRevId === revId) {
      setSelectedRevId(null);
      onHighlightBlocks?.([]);
    } else {
      setSelectedRevId(revId);
      onHighlightBlocks?.(getChangedBlockIds(summary));
    }
  };

  return (
    <div className="p-3 space-y-1">
      {showMaintenance && maintenance && (
        <section aria-label={t("maintenance.section.title")} className="mb-3 space-y-1.5">
          <div className="text-xs font-medium text-foreground">{t("maintenance.section.title")}</div>
          <MaintenanceRunList
            runs={maintenance.binding.runs}
            states={maintenance.binding.states}
            blockersOf={maintenance.binding.blockersOf}
            onUndo={maintenance.binding.onUndo}
            undoingKey={maintenance.binding.undoingKey}
            loading={maintenance.binding.loading}
            hasMore={maintenance.binding.hasMore}
            onLoadMore={maintenance.binding.onLoadMore}
            unreadableCount={maintenance.binding.unreadableCount}
            filterWikiId={maintenance.wikiId}
          />
        </section>
      )}
      <div className="text-xs text-muted-foreground mb-2">
        {/* 英語は 1 件だけ単数形（日本語は同じ文言）。i18n に単複の仕組みは無いので *One のキーで出し分ける */}
        {snaps.length > 0 && (
          <span className="text-primary font-medium">
            {snaps.length} {t(snaps.length === 1 ? "version.countOne" : "version.count")} ·{" "}
          </span>
        )}
        {revisions.length} {t(revisions.length === 1 ? "history.revisionsOne" : "history.revisions")}
      </div>
      {items.map((item) => {
        if (item.kind === "snap") {
          return (
            <SnapshotRow
              key={`snap-${item.snap.id}`}
              version={item.snap.version}
              label={item.snap.label}
              savedAt={item.snap.savedAt}
              origin={item.snap.origin}
              selected={selectedSnapshotId === item.snap.id}
              labels={rowLabels}
              onOpen={onOpenSnapshot ? () => onOpenSnapshot(item.snap.id) : undefined}
              onDerive={onDeriveSnapshot ? () => onDeriveSnapshot(item.snap.id) : undefined}
              onRestore={onRestoreSnapshot ? () => onRestoreSnapshot(item.snap.id) : undefined}
              onRename={onRenameSnapshot ? (label: string) => onRenameSnapshot(item.snap.id, label) : undefined}
              onDelete={onDeleteSnapshot ? () => onDeleteSnapshot(item.snap.id) : undefined}
              seal={
                item.snap.seal
                  ? (ownGet(sealSummaries, item.snap.id) ?? {
                    pending: item.snap.seal.receipts.filter((r) => r.status !== "confirmed").length,
                  })
                  : undefined
              }
              // 封印できるのは人が残した版だけ（AI が自動で残した版は出さない）
              onSeal={
                onSealSnapshot && !item.snap.seal && item.snap.origin === undefined
                  ? () => onSealSnapshot(item.snap.id)
                  : undefined
              }
              onVerifySeal={onVerifySeal ? () => onVerifySeal(item.snap.id) : undefined}
              onExportSeal={onExportSeal ? () => onExportSeal(item.snap.id) : undefined}
            />
          );
        }
        if (item.kind === "checkpoint") {
          const { id, contentAt, reason } = item.checkpoint;
          return (
            <CheckpointRow
              key={`cp-${id}`}
              contentAt={contentAt}
              beforeRemoval={reason === "before_removal"}
              selected={selectedCheckpointId === id}
              onOpen={onOpenCheckpoint ? () => onOpenCheckpoint(id) : undefined}
              onRestore={onRestoreCheckpoint ? () => onRestoreCheckpoint(id) : undefined}
              labels={{
                today: t("records.today"),
                yesterday: t("records.yesterday"),
                beforeRemoval: t("checkpoint.beforeRemoval"),
                restore: t("checkpoint.restore"),
              }}
            />
          );
        }
        const renderRev = (rev: RevisionEntity) => (
          <RevisionCard
            key={`rev-${rev.id}`}
            rev={rev}
            activity={activityMap.get(rev.wasGeneratedBy)}
            agent={(() => {
              const a = activityMap.get(rev.wasGeneratedBy);
              return a ? agentMap.get(a.wasAssociatedWith) ?? null : null;
            })()}
            isSelected={selectedRevId === rev.id}
            onClick={() => handleRevisionClick(rev.id, rev.summary)}
            resolveSource={resolveSource}
            onOpenSource={onOpenSource}
            t={t}
          />
        );
        if (item.kind === "revGroup") {
          const groupKey = item.revs[0].id;
          const expanded = expandedGroups.has(groupKey);
          return (
            <div key={`grp-${groupKey}`} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleGroup(groupKey)}
                className="flex w-full items-center gap-1.5 rounded border border-transparent px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
              >
                {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>
                  {t(item.revs.length === 1 ? "version.editGroupOne" : "version.editGroup", { count: String(item.revs.length) })}
                </span>
                <span className="ml-auto whitespace-nowrap">{formatDateTime(item.at)}</span>
              </button>
              {expanded && item.revs.map(renderRev)}
            </div>
          );
        }
        return renderRev(item.rev);
      })}
    </div>
  );
}
