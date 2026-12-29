// サイドピーク（ノート・ナレッジ）のヘッダー右端の ⋯ メニュー。
//
// 全画面のノートの ⋯（NoteHeaderMenu）と同じ見た目・同じ文言・同じ作り。ただし「書き出す」「共有」の
// 行にはまとめず、項目を直接並べる（ピークのメニューは短いので束ねない）。
// （メニュー本体は body へ出して画面に収める）。ピークで全画面と同じ結果になる項目だけを置く:
//   履歴に残す / AI でタイトル / 複製 / テンプレートとして保存 / Markdown・Word で書き出し /
//   計画として扱う / ナレッジに追加 / アーカイブ / ゴミ箱へ
// 並びも全画面とそろえる。
// リンクのコピーは全画面と同じく ⋯ の左のアイコン（CopyLinkButton）で、このメニューには入れない。
// ナレッジに追加は、まだ追加していないノートのときだけ項目を出す（追加済みならヘッダーのチップ）。
// Word を置く理由: 文字と表の書き出しなので Markdown と同じ扱い（ピークでも全画面と同じ結果になる）。
// 置かないもの: PDF・PROV の書き出し（ピークは PROV を作らないので欠けた出力になる）、
// 幅いっぱい・A4（ピークは用紙にしない）、保存（自動。⌘S も効く）、共有・提案（全画面側の状態とつながっている）。
// どの項目も渡されなければ出さず、1 つも無ければ ⋯ ごと出さない。区切り線は前後に項目があるときだけ引く。

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Archive, BookPlus, Check, ClipboardList, FileText, FileType, GitBranch, LayoutTemplate,
  MoreHorizontal, Pin, Sparkles, Trash2,
} from "lucide-react";
import { useFloatingPlacement } from "@/ui/floating-position";
import { useT } from "../../i18n";
import { isReadOnlyPeekId } from "../../lib/peek-ids";
import type { GraphiumDocument } from "../../lib/document-types";
import type { RenameProposal } from "@/ui/rename-review-dialog";
import { buildKnowledgeLink, buildNoteLink } from "../block-link/graphium-link";

export type PeekNoteMenuProps = {
  /** 今の状態を履歴に残す */
  onTakeSnapshot?: () => void;
  /** 本文から AI にタイトルを付けさせる */
  onGenerateTitle?: () => void;
  /** タイトル生成中（項目を無効にして「考えています…」を出す） */
  generatingTitle?: boolean;
  /** 複製して新しいノートを作る */
  onDuplicate?: () => void;
  /** 自分のテンプレートとして保存する */
  onSaveAsTemplate?: () => void;
  /** 計画として扱うかの切り替え */
  onTogglePlan?: () => void;
  /** 計画ノートか。ON で「計画として扱う」にチェックを表示 */
  isPlan?: boolean;
  onExportMarkdown?: () => void;
  onExportDocx?: () => void;
  /** ナレッジに追加（まだ追加していない通常のノートのときだけ渡す） */
  onAddToKnowledge?: () => void;
  /** アーカイブ（通常のノートで、まだアーカイブ・ゴミ箱に入っていないときだけ渡す） */
  onArchive?: () => void;
  /** ゴミ箱へ（同上） */
  onTrash?: () => void;
};

export function PeekNoteMenu({
  onTakeSnapshot,
  onGenerateTitle,
  generatingTitle,
  onDuplicate,
  onSaveAsTemplate,
  onTogglePlan,
  isPlan,
  onExportMarkdown,
  onExportDocx,
  onAddToKnowledge,
  onArchive,
  onTrash,
}: PeekNoteMenuProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const placed = useFloatingPlacement(menuRef.current, panelEl, open, { placement: "bottom-end" });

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

  // Esc はまずこのメニューを閉じる。後ろの横パネルまで閉じないよう、使った印（preventDefault）を付ける
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [open]);

  const itemClass =
    "w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed";
  // 押したらメニューを閉じてから実行する
  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  // 区画ごとに項目を組み、空でない区画のあいだだけ区切り線を引く（線が続く・端に来ることを防ぐ）
  const sections: ReactNode[][] = [
    [
      onTakeSnapshot && (
        <button key="snapshot" className={itemClass} onClick={run(onTakeSnapshot)} data-tooltip={t("version.takeHint")}>
          <Pin size={14} />
          {t("version.take")}
        </button>
      ),
      onGenerateTitle && (
        <button
          key="aiTitle"
          className={itemClass}
          disabled={generatingTitle}
          onClick={run(onGenerateTitle)}
          data-tooltip={t("editor.aiTitle.tooltip")}
        >
          <Sparkles size={14} />
          {generatingTitle ? t("editor.aiTitle.generating") : t("editor.aiTitle.menu")}
        </button>
      ),
    ],
    [
      onDuplicate && (
        <button key="duplicate" className={itemClass} onClick={run(onDuplicate)} data-tooltip={t("editor.deriveWholeNoteHint")}>
          <GitBranch size={14} />
          {t("editor.deriveWholeNote")}
        </button>
      ),
      onSaveAsTemplate && (
        <button key="saveTemplate" className={itemClass} onClick={run(onSaveAsTemplate)}>
          <LayoutTemplate size={14} />
          {t("template.save.menu")}
        </button>
      ),
    ],
    [
      onExportMarkdown && (
        <button key="md" className={itemClass} onClick={run(onExportMarkdown)}>
          <FileText size={14} />
          {t("markdown.export")}
        </button>
      ),
      onExportDocx && (
        <button key="docx" className={itemClass} onClick={run(onExportDocx)}>
          <FileType size={14} />
          {t("docx.export")}
        </button>
      ),
    ],
    [
      onTogglePlan && (
        <button key="plan" className={itemClass} onClick={run(onTogglePlan)} data-tooltip={t("editor.treatAsPlanHint")}>
          <ClipboardList size={14} />
          <span className="flex-1 text-left">{t("editor.treatAsPlan")}</span>
          {isPlan && <Check size={14} className="text-primary" />}
        </button>
      ),
    ],
    [
      onAddToKnowledge && (
        <button key="addKnowledge" className={itemClass} onClick={run(onAddToKnowledge)}>
          <BookPlus size={14} />
          {t("knowledge.addToKnowledge")}
        </button>
      ),
    ],
    [
      onArchive && (
        <button key="archive" className={itemClass} onClick={run(onArchive)} data-tooltip={t("editor.archiveNoteHint")}>
          <Archive size={14} />
          {t("editor.archiveNote")}
        </button>
      ),
      onTrash && (
        <button key="trash" className={`${itemClass} text-destructive hover:bg-destructive/10`} onClick={run(onTrash)}>
          <Trash2 size={14} />
          {t("editor.deleteNote")}
        </button>
      ),
    ],
  ]
    .map((items) => items.filter(Boolean))
    .filter((items) => items.length > 0);

  if (sections.length === 0) return null;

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
      {open &&
        createPortal(
          <div
            ref={setPanelEl}
            data-esc-layer
            className="gph-touch-menu fixed w-56 overflow-y-auto bg-popover border border-border rounded-lg shadow-md py-1 z-[9999]"
            style={
              placed
                ? { top: placed.top, left: placed.left, maxHeight: placed.maxHeight }
                : { top: 0, left: 0, visibility: "hidden" }
            }
          >
            {sections.map((items, i) => (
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

/**
 * ピークの行き先 ID からコピーするリンクを作る。
 * - `wiki:<id>` → Knowledge（種別は開いている文書の wikiMeta.kind）
 * - `snapshot:` / `skill:` → リンクで開けないので null
 * - それ以外 → ノート
 */
export function peekNoteLink(peekId: string, wikiKind: string | undefined): string | null {
  if (isReadOnlyPeekId(peekId) || peekId.startsWith("skill:")) return null;
  if (peekId.startsWith("wiki:")) return buildKnowledgeLink(wikiKind ?? "concept", peekId.slice("wiki:".length));
  return buildNoteLink(peekId);
}

/**
 * ピークの ⋯ に「アーカイブ」「ゴミ箱へ」を出してよい行き先か。全画面の ⋯ と同じく
 * 通常のノートだけ（ナレッジ・スキル・版のスナップショットは出さない）で、
 * すでにアーカイブ・ゴミ箱に入っているものにも出さない（バナーの「復元」を使う）。
 */
export function canArchiveFromPeek(peekId: string, state: { archived: boolean; trashed: boolean }): boolean {
  if (/^(wiki|skill):/.test(peekId) || isReadOnlyPeekId(peekId)) return false;
  return !state.archived && !state.trashed;
}

/**
 * 書けるふつうのノートのピークにだけ渡す口。渡されたときだけ、⋯ に「履歴に残す」「複製」
 * 「テンプレートとして保存」「計画として扱う」を出す（AI の題は suggestTitle があるときだけ）
 */
export type PeekNoteTools = {
  /** 題の案を出す（「参照しない」の確認を含む）。AI を使っていないときは渡さない */
  suggestTitle?: (doc: GraphiumDocument, signal: AbortSignal) => Promise<RenameProposal>;
  /** ピークを閉じたあとに題を戻す。題が from でなければ変えない */
  renameSaved: (from: string, to: string) => Promise<boolean>;
  /** 保存済みの内容から複製を作る。作ったノートの id（失敗は知らせたうえで null） */
  duplicate: () => Promise<string | null>;
};

/** ピークへ渡す口（SidePeek の同名 props） */
export type PeekNoteActions = {
  noteTools?: PeekNoteTools;
  onArchiveNote?: () => void;
  onTrashNote?: () => void;
  confirmTrashNote?: () => boolean | Promise<boolean>;
};
