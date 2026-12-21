// ノート右上の「…」メニュー。note-app.tsx から取り出した部品（動きは同じ）。
// 「書き出す」と「共有」は押すと開く行にまとめ、メニューを短く保つ（横に開くサブメニューは
// タッチで使えないので、その場で下に開く）。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Archive, ArchiveRestore, BookOpen, BookPlus, Check, ChevronDown, ChevronRight, ClipboardList,
  FileDown, FileText, FileType, FolderInput, GitBranch, GitPullRequestArrow, LayoutTemplate,
  Link2, MoreHorizontal, MoveHorizontal, Pin, RectangleVertical, Save, Share2, Sparkles, Trash2,
  UploadCloud,
} from "lucide-react";
import { useFloatingPlacement } from "@/ui/floating-position";
import { formatShortcut } from "../../lib/shortcut-label";

export type NoteHeaderMenuProps = {
  onSave: () => void;
  /** 版を残す（対象外ノートでは undefined にして項目ごと隠す） */
  onTakeSnapshot?: () => void;
  saveDisabled: boolean;
  /** 本文から AI にタイトルを付けさせる（AI 未設定・対象外ノートでは undefined にして項目ごと隠す） */
  onGenerateTitle?: () => void;
  /** タイトル生成中（項目を無効にして「付けています…」を出す） */
  generatingTitle?: boolean;
  onExportPdf: () => void;
  pdfExporting: boolean;
  /** ノートを Markdown ファイルとしてエクスポートする */
  onExportMarkdown: () => void;
  /** ノートを Word（.docx）ファイルとして書き出す */
  onExportDocx: () => void;
  onExportProvJsonLd: () => void;
  provExportDisabled: boolean;
  /** 計画ノートのときだけ渡される「計画の PROV を書き出す」 */
  onExportPlanProv?: () => void;
  /** 計画ノートか。ON で「計画として扱う」にチェックを表示 */
  isPlan?: boolean;
  /** 計画として扱うかの切り替え。undefined なら項目ごと隠す（ナレッジ・スキル・アーカイブ/ゴミ箱） */
  onTogglePlan?: () => void;
  onDeriveWholeNote?: () => void;
  deriveDisabled?: boolean;
  onIngestToWiki?: () => void;
  ingestDisabled?: boolean;
  isWikiDoc?: boolean;
  /** このノートが既に Knowledge 化されているか（true なら Add の代わりに「Already in Knowledge」を表示） */
  inKnowledge?: boolean;
  /** 「Already in Knowledge」押下で対応 wiki エントリを開く */
  onOpenKnowledge?: () => void;
  /** このノートがアーカイブ済みか。true ならメニューの「アーカイブ」を「復元」に差し替える */
  archived?: boolean;
  /** ノートをアーカイブ（一覧から退避、ID は残し派生リンクは保持）するコールバック */
  onArchive?: () => void;
  archiveDisabled?: boolean;
  /** アーカイブから復元するコールバック（archived のときに表示） */
  onRestore?: () => void;
  /** このノートがゴミ箱にあるか。true ならメニューを「ゴミ箱から復元」だけにする */
  trashed?: boolean;
  /** ゴミ箱から復元するコールバック（trashed のときに表示） */
  onRestoreFromTrash?: () => void;
  /** ノート削除（ゴミ箱送り）コールバック */
  onDelete?: () => void;
  deleteDisabled?: boolean;
  /** team-shared storage への共有（Phase 2a）。未設定時は undefined */
  onShare?: () => void;
  shareDisabled?: boolean;
  /** 既に共有済みか（メニュー表記が「共有」「再共有」に変わる） */
  isShared?: boolean;
  /** Share 処理中（spinner 表示用） */
  shareBusy?: boolean;
  /** Shared が無効な理由（disabled 時のヒント表示用） */
  shareDisabledReason?: string;
  /**
   * 共有できるときに出す補足（共有コピーに AI チャットと編集来歴が入るかどうか）。
   * disabled のときは無効理由が優先される。
   */
  shareHint?: string;
  /**
   * 現在のページをテンプレートとして共有する（PR 3）。未設定時は項目ごと隠す。
   * 無効理由はノート共有と同じ shareDisabledReason を使う。
   */
  onShareTemplate?: () => void;
  /** 共有済みのものを別の共有フォルダへ移す（共有フォルダが 2 件以上・共有済みのときだけ渡す） */
  onMoveShared?: () => void;
  /** 自分のテンプレートとして保存する（未指定なら項目を隠す） */
  onSaveAsTemplate?: () => void;
  /**
   * 派生（fork）したノートの変更を、元のノートへの「変更の提案」として共有する（§25）。
   * 未設定時は項目ごと隠す（派生していない・元の作者が自分・デスクトップ以外）。
   */
  onProposeToSource?: () => void;
  /**
   * 派生元のノートを作者が「他の人の更新を受け付ける」にしているとき、この写しの内容を
   * 共有に反映する（順番に更新）。未設定時は項目ごと隠す。
   */
  onUpdateShared?: () => void;
  /** 提案として共有済みのときだけ渡る「提案を取り下げる」 */
  onWithdrawProposal?: () => void;
  /** このノートが提案として共有済みか（項目の文言が「提案を更新」になる） */
  isProposalShared?: boolean;
  /** このノートへのリンク（URL）をクリップボードにコピーする。別ノートに貼るとメンション化される。 */
  onCopyLink?: () => void;
  /** 本文をフル幅表示しているか（Notion の Full width 相当）。ON でチェックを表示 */
  fullWidth?: boolean;
  /** フル幅表示の切り替え。undefined なら項目ごと隠す（アーカイブ/ゴミ箱ノート） */
  onToggleFullWidth?: () => void;
  /** 本文を A4 の幅（用紙の表示）にしているか。ON でチェックを表示。fullWidth とは排他 */
  paperA4?: boolean;
  /** A4 の幅で書く表示の切り替え。undefined なら項目ごと隠す（アーカイブ/ゴミ箱ノート） */
  onToggleA4?: () => void;
  t: (key: string) => string;
  /**
   * ヘッダーに「ナレッジに追加／ナレッジ化済み」のチップが出ているか。
   * 出ているときは同じ入口をメニューに重ねない。
   */
  knowledgeInChip?: boolean;
};

export function NoteHeaderMenu({
  onSave,
  onTakeSnapshot,
  saveDisabled,
  onGenerateTitle,
  generatingTitle,
  onExportPdf,
  pdfExporting,
  onExportMarkdown,
  onExportDocx,
  onExportProvJsonLd,
  provExportDisabled,
  onExportPlanProv,
  isPlan,
  onTogglePlan,
  onDeriveWholeNote,
  deriveDisabled,
  onIngestToWiki,
  ingestDisabled,
  isWikiDoc,
  inKnowledge,
  onOpenKnowledge,
  archived,
  onArchive,
  archiveDisabled,
  onRestore,
  trashed,
  onRestoreFromTrash,
  onDelete,
  deleteDisabled,
  onShare,
  shareDisabled,
  isShared,
  shareBusy,
  shareDisabledReason,
  shareHint,
  onShareTemplate,
  onMoveShared,
  onSaveAsTemplate,
  onProposeToSource,
  onUpdateShared,
  onWithdrawProposal,
  isProposalShared,
  onCopyLink,
  fullWidth,
  onToggleFullWidth,
  paperA4,
  onToggleA4,
  knowledgeInChip,
  t,
}: NoteHeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // 「書き出す」「共有」の行の開閉。メニューを開き直したら閉じた状態に戻す
  const [exportOpen, setExportOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // メニュー本体は body へ出して fixed で置く（main の overflow-hidden・ピークの下に潜らない）。
  // 実寸を測り、下に収まらなければ上へ・高さが足りなければ最大高さを縮めて中をスクロールさせる。
  // 行の開閉で高さが変わるので、開閉を deps に渡して置き直す
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const placed = useFloatingPlacement(
    menuRef.current,
    panelEl,
    open,
    { placement: "bottom-end" },
    [exportOpen, shareOpen],
  );

  useEffect(() => {
    if (!open) {
      setExportOpen(false);
      setShareOpen(false);
    }
  }, [open]);

  // メニュー外クリックで閉じる（メニュー本体は portal 先なので両方を内側と見なす）
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || panelEl?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, panelEl]);

  const itemClass =
    "w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed";
  // ショートカットの表示。押すキーの手がかりなので控えめに右端へ寄せる
  const kbdClass = "ml-2 shrink-0 font-sans text-[10px] text-muted-foreground";

  /** 押すと開く行。中の項目は下にインデントして出す（ホバーで横に出さない＝タッチでも使える） */
  const renderGroup = (
    id: string,
    label: string,
    icon: ReactNode,
    expanded: boolean,
    toggle: () => void,
    children: ReactNode[],
  ) => (
    <div key={id}>
      <button
        type="button"
        className={itemClass}
        aria-expanded={expanded}
        aria-controls={expanded ? `note-menu-group-${id}` : undefined}
        onClick={toggle}
      >
        {icon}
        <span className="flex-1 text-left">{label}</span>
        {expanded ? <ChevronDown size={14} className="text-muted-foreground" /> : <ChevronRight size={14} className="text-muted-foreground" />}
      </button>
      {expanded && (
        <div id={`note-menu-group-${id}`} className="pl-3">
          {children}
        </div>
      )}
    </div>
  );

  // ── 区画ごとに項目を組み、空でない区画のあいだだけ区切り線を引く（線が続く・端に来ることを防ぐ） ──
  const sections: ReactNode[][] = [];

  // 1. 保存の 2 つ。ショートカットを右端に出す（覚えなくても目に入るように）
  sections.push([
    <button
      key="save"
      className={itemClass}
      disabled={saveDisabled}
      onClick={() => { onSave(); setOpen(false); }}
    >
      <Save size={14} />
      <span className="flex-1 text-left">{t("common.save")}</span>
      <kbd className={kbdClass}>{formatShortcut(["mod", "S"])}</kbd>
    </button>,
    onTakeSnapshot && (
      <button
        key="snapshot"
        className={itemClass}
        data-tooltip={t("version.takeHint")}
        data-tooltip-usage={`${formatShortcut(["mod", "shift", "S"])} / ${formatShortcut(["mod", "alt", "S"])}`}
        onClick={() => { onTakeSnapshot(); setOpen(false); }}
      >
        <Pin size={14} />
        <span className="flex-1 text-left">{t("version.take")}</span>
        <kbd className={kbdClass}>{formatShortcut(["mod", "shift", "S"])}</kbd>
      </button>
    ),
    onGenerateTitle && (
      <button
        key="aiTitle"
        className={itemClass}
        disabled={generatingTitle}
        data-tooltip={t("editor.aiTitle.tooltip")}
        onClick={() => { onGenerateTitle(); setOpen(false); }}
      >
        <Sparkles size={14} />
        {generatingTitle ? t("editor.aiTitle.generating") : t("editor.aiTitle.menu")}
      </button>
    ),
  ]);

  // 2. このノートをもとに別のものを作る（複製・テンプレート）
  sections.push([
    onDeriveWholeNote && (
      <button
        key="derive"
        className={itemClass}
        disabled={deriveDisabled}
        data-tooltip={t("editor.deriveWholeNoteHint")}
        onClick={() => { onDeriveWholeNote(); setOpen(false); }}
      >
        <GitBranch size={14} />
        {t("editor.deriveWholeNote")}
      </button>
    ),
    onSaveAsTemplate && (
      <button
        key="saveTemplate"
        className={itemClass}
        onClick={() => { onSaveAsTemplate(); setOpen(false); }}
      >
        <LayoutTemplate size={14} />
        {t("template.save.menu")}
      </button>
    ),
  ]);

  // 3. ファイルとして書き出す。形式名の項目を 1 行にまとめ、押すと開く
  const exportItems: ReactNode[] = [
    <button
      key="pdf"
      className={itemClass}
      disabled={pdfExporting}
      onClick={() => { onExportPdf(); setOpen(false); }}
    >
      <FileDown size={14} />
      <span className="flex-1 text-left">{pdfExporting ? t("pdf.exporting") : t("pdf.export")}</span>
      <kbd className={kbdClass}>{formatShortcut(["mod", "P"])}</kbd>
    </button>,
    <button
      key="md"
      className={itemClass}
      data-tooltip={t("markdown.exportHint")}
      onClick={() => { onExportMarkdown(); setOpen(false); }}
    >
      <FileText size={14} />
      {t("markdown.export")}
    </button>,
    <button
      key="docx"
      className={itemClass}
      data-tooltip={t("docx.exportHint")}
      onClick={() => { onExportDocx(); setOpen(false); }}
    >
      <FileType size={14} />
      {t("docx.export")}
    </button>,
    <button
      key="prov"
      className={itemClass}
      disabled={provExportDisabled}
      data-tooltip={provExportDisabled ? t("prov.exportDisabled") : t("prov.exportHint")}
      onClick={() => { onExportProvJsonLd(); setOpen(false); }}
    >
      <Share2 size={14} />
      {t("prov.export")}
    </button>,
    onExportPlanProv && (
      <button
        key="planProv"
        className={itemClass}
        data-tooltip={t("prov.exportPlanHint")}
        onClick={() => { onExportPlanProv(); setOpen(false); }}
      >
        <Share2 size={14} />
        {t("prov.exportPlan")}
      </button>
    ),
  ];
  sections.push([
    renderGroup(
      "export",
      t("menu.exportHeading"),
      <FileDown size={14} />,
      exportOpen,
      () => setExportOpen((v) => !v),
      exportItems,
    ),
  ]);

  // ノートの種類。計画にすると、表のノートごとの行が工程になり、工程グラフ・計画の PROV の起点になる
  sections.push([
    onTogglePlan && (
      <button
        key="plan"
        className={itemClass}
        onClick={() => { onTogglePlan(); setOpen(false); }}
        data-tooltip={t("editor.treatAsPlanHint")}
      >
        <ClipboardList size={14} />
        <span className="flex-1 text-left">{t("editor.treatAsPlan")}</span>
        {isPlan && <Check size={14} className="text-primary" />}
      </button>
    ),
  ]);

  // 4. 表示（本文幅の切り替え。ON なら右端にチェック）
  sections.push(
    onToggleFullWidth
      ? [
          <button
            key="fullWidth"
            className={itemClass}
            onClick={() => { onToggleFullWidth(); setOpen(false); }}
          >
            <MoveHorizontal size={14} />
            <span className="flex-1 text-left">{t("editor.fullWidth")}</span>
            {fullWidth && <Check size={14} className="text-primary" />}
          </button>,
          // 用紙の幅（A4）で書く。幅いっぱいとはどちらか一方だけ（選ぶと片方が外れる）
          onToggleA4 && (
            <button
              key="a4"
              className={itemClass}
              onClick={() => { onToggleA4(); setOpen(false); }}
            >
              <RectangleVertical size={14} />
              <span className="flex-1 text-left">{t("editor.paperA4")}</span>
              {paperA4 && <Check size={14} className="text-primary" />}
            </button>
          ),
        ]
      : [],
  );

  // 5. 人に渡す（リンク・共有・提案）。2 つ以上あれば 1 行「共有」にまとめる。
  //    1 つだけなら束ねず直接出す（1 つのために 1 手増やさない）
  const shareItems: ReactNode[] = [
    onCopyLink && (
      <button
        key="copyLink"
        className={itemClass}
        onClick={() => {
          onCopyLink();
          setCopied(true);
          // コピーしたことが分かるよう少し見せてから閉じる
          setTimeout(() => {
            setCopied(false);
            setOpen(false);
          }, 1000);
        }}
      >
        {copied ? <Check size={14} /> : <Link2 size={14} />}
        {copied ? t("share.linkCopied") : t("share.copyLink")}
      </button>
    ),
    // 提案として共有している間は「チームと共有」を出さない。
    // 1 つの手元ノートが 2 通の封筒を指せないため（呼び出し側で undefined にする）
    onShare && (
      <button
        key="share"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onShare(); setOpen(false); }}
        data-tooltip={shareDisabled ? shareDisabledReason : shareHint}
      >
        <Share2 size={14} />
        {shareBusy
          ? t("share.sharing")
          : isShared
            ? t("share.reshareToTeam")
            : t("share.shareToTeam")}
      </button>
    ),
    onMoveShared && (
      <button
        key="moveShared"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onMoveShared(); setOpen(false); }}
        data-tooltip={shareDisabled ? shareDisabledReason : t("share.move.hint")}
      >
        <FolderInput size={14} />
        {t("share.move.menu")}
      </button>
    ),
    // 記録のコピー（上）と雛形の配布（下）は別物だが、同じ共有の中に並べる
    onShareTemplate && (
      <button
        key="shareTemplate"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onShareTemplate(); setOpen(false); }}
        data-tooltip={shareDisabled ? shareDisabledReason : undefined}
      >
        <LayoutTemplate size={14} />
        {t("share.template.shareToTeam")}
      </button>
    ),
    // 派生元のノートへ変更を提案する（元のノートは書き換えない）
    onProposeToSource && (
      <button
        key="propose"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onProposeToSource(); setOpen(false); }}
        data-tooltip={shareDisabled ? shareDisabledReason : undefined}
      >
        <GitPullRequestArrow size={14} />
        {isProposalShared ? t("share.propose.update") : t("share.propose.menu")}
      </button>
    ),
    // 作者が更新を受け付けているノートの写しを、共有に反映する
    onUpdateShared && (
      <button
        key="updateShared"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onUpdateShared(); setOpen(false); }}
        data-tooltip={shareDisabled ? shareDisabledReason : t("share.update.menuHint")}
      >
        <UploadCloud size={14} />
        {t("share.update.menu")}
      </button>
    ),
    onWithdrawProposal && (
      <button
        key="withdraw"
        className={itemClass}
        disabled={shareDisabled || shareBusy}
        onClick={() => { onWithdrawProposal(); setOpen(false); }}
      >
        <Trash2 size={14} />
        {t("share.propose.withdraw")}
      </button>
    ),
  ].filter(Boolean);
  if (shareItems.length === 1) {
    sections.push(shareItems);
  } else if (shareItems.length > 1) {
    sections.push([
      renderGroup(
        "share",
        t("menu.shareHeading"),
        <Share2 size={14} />,
        shareOpen,
        () => setShareOpen((v) => !v),
        shareItems,
      ),
    ]);
  }

  // 6. ナレッジ。ヘッダーにチップがあるときは同じ入口を重ねない
  sections.push([
    onIngestToWiki && !isWikiDoc && !knowledgeInChip && (
      inKnowledge ? (
        <button
          key="inKnowledge"
          className={itemClass}
          disabled={!onOpenKnowledge}
          onClick={() => { onOpenKnowledge?.(); setOpen(false); }}
        >
          <BookOpen size={14} />
          {t("knowledge.alreadyInKnowledge")}
        </button>
      ) : (
        <button
          key="addKnowledge"
          className={itemClass}
          disabled={ingestDisabled}
          onClick={() => { onIngestToWiki(); setOpen(false); }}
        >
          <BookPlus size={14} />
          {t("knowledge.addToKnowledge")}
        </button>
      )
    ),
  ]);

  // 7. 退避・復元の導線を出し分ける。
  //   trashed  → 「ゴミ箱から復元」のみ（アーカイブ/削除は出さない）
  //   archived → 「アーカイブから復元」＋削除（ゴミ箱送り）
  //   active   → 「アーカイブ」＋削除
  const showTrashRestore = trashed && !!onRestoreFromTrash;
  const showArchiveRestore = !trashed && archived && !!onRestore;
  const showArchive = !trashed && !archived && !!onArchive;
  const showDelete = !trashed && !!onDelete;
  sections.push([
    showTrashRestore && (
      <button
        key="trashRestore"
        className={itemClass}
        onClick={() => { onRestoreFromTrash!(); setOpen(false); }}
        data-tooltip={t("trash.trashedHint")}
      >
        <ArchiveRestore size={14} />
        {t("trash.restoreFromTrash")}
      </button>
    ),
    showArchiveRestore && (
      <button
        key="archiveRestore"
        className={itemClass}
        onClick={() => { onRestore!(); setOpen(false); }}
        data-tooltip={t("archive.restoreHint")}
      >
        <ArchiveRestore size={14} />
        {t("archive.restore")}
      </button>
    ),
    showArchive && (
      <button
        key="archive"
        className={itemClass}
        disabled={archiveDisabled}
        onClick={() => { onArchive!(); setOpen(false); }}
        data-tooltip={t("editor.archiveNoteHint")}
      >
        <Archive size={14} />
        {t("editor.archiveNote")}
      </button>
    ),
    showDelete && (
      <button
        key="delete"
        className={`${itemClass} text-destructive hover:bg-destructive/10`}
        disabled={deleteDisabled}
        onClick={() => { onDelete!(); setOpen(false); }}
      >
        <Trash2 size={14} />
        {t("editor.deleteNote")}
      </button>
    ),
  ]);

  const visibleSections = sections
    .map((items) => items.filter(Boolean))
    .filter((items) => items.length > 0);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        aria-label={t("common.menu")}
        data-tooltip={t("common.menu")}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && createPortal(
        <div
          ref={setPanelEl}
          className="fixed w-60 overflow-y-auto bg-popover border border-border rounded-lg shadow-md py-1 z-[9999]"
          style={
            placed
              ? { top: placed.top, left: placed.left, maxHeight: placed.maxHeight }
              : { top: 0, left: 0, visibility: "hidden" }
          }
        >
          {visibleSections.map((items, i) => (
            <div key={i}>
              {i > 0 && <div role="separator" className="my-1 border-t border-border" />}
              {items}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
