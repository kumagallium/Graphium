// インデックステーブルの行頭アイコンレイヤー
// ProvIndicatorLayer と同じく、エディタのラッパーの中に絶対配置で描画する
// （body に fixed で置くと、スクロールに追随できず、開いたメニューも覆う）
// メインエディタと SidePeek のどちらにも置く。受け口（ノートを作る・紐付ける・開く）は
// 描いているエディタに登録されたものを引く（context.tsx の setEditorIndexTableCallbacks）

import { cssAttrValue } from "../../lib/css-attr";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t, useLocaleSubscription } from "../../i18n";
import { useTableMetaStore } from "../table-meta/store";
import { writeCellText } from "../table-meta/table-cells";
import { hasColumnType } from "../table-meta/types";
import { withProtectionBypass } from "../table-meta/column-protection";
import { getFirstCellText, createNoteFromRow } from "./create-note-from-row";
import { getEditorIndexTableCallbacks } from "./context";
import { ownGet } from "../../lib/own-table";

// 行ごとのアイコン情報
type RowIcon = {
  blockId: string;
  rowIndex: number;
  sampleName: string;
  linkedNoteId: string | null;
  top: number;
  left: number;
};

export function IndexTableIconLayer({
  editorRef,
  wrapperEl,
  readOnly = false,
}: {
  editorRef: React.RefObject<any>;
  /**
   * この層が見るエディタの外枠（TableCaptionLayer と同じ流儀）。SidePeek は自分の
   * wrapper を渡す。null（まだ付いていない）の間は何も描かない — 最初の外枠に落とすと
   * メインのラッパーにピークの行アイコンを描いてしまう。省略時は最初の
   * [data-label-wrapper]＝メインエディタ（DOM 順でメインが先に出る）
   */
  wrapperEl?: HTMLElement | null;
  /**
   * ノートが読み取り専用（アーカイブ・ゴミ箱・版）のとき true。行からノートを作る
   * アイコンを出さない（作ると読み取り専用のノートの表を書き換える）。
   * つながった行を開く覆いは出す
   */
  readOnly?: boolean;
}) {
  // 言語切替でラベルを引き直す（モジュールスコープの t() は自前で購読しないと古いまま）
  useLocaleSubscription();
  const store = useTableMetaStore();
  const [icons, setIcons] = useState<RowIcon[]>([]);
  const [loading, setLoading] = useState<string | null>(null);

  const resolveRoot = useCallback(
    (): HTMLElement | null =>
      wrapperEl !== undefined
        ? wrapperEl
        : document.querySelector<HTMLElement>("[data-label-wrapper]"),
    [wrapperEl],
  );

  // テーブル行の位置を計算
  // ノート読み込み直後など editor / DOM がまだ準備できていない場合は
  // 検出失敗時に短い遅延で再試行する（restore 後に icon が出ない回帰の保険）。
  const retryRef = useRef<number | null>(null);
  // アイコンのポータル先。エディタのラッパーそのもの
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const compute = useCallback(() => {
    const next: RowIcon[] = [];
    const editor = editorRef.current;
    if (!editor) {
      if (store.metas.size > 0 && retryRef.current === null) {
        retryRef.current = window.setTimeout(() => {
          retryRef.current = null;
          compute();
        }, 200);
      }
      return;
    }

    // 外枠が付いたら resolveRoot が変わって測り直すので、ここでは待つだけでよい
    const root = resolveRoot();
    if (!root) return;
    setPortalHost((prev) => (prev === root ? prev : root));
    // ラッパー内座標の基準（スクロール量込み）
    const rootRect = root.getBoundingClientRect();

    let domMissing = false;
    store.metas.forEach((meta, blockId) => {
      // 行からノートを作れるのは note-link のふるまいが付いた列を持つテーブルだけ
      if (!hasColumnType(meta, "note-link")) return;
      const linkedNotes = meta.noteLinks ?? {};
      const block = editor.getBlock(blockId);
      if (!block || block.type !== "table") return;

      const blockEl = root.querySelector(
        `[data-id=${cssAttrValue(blockId)}][data-node-type="blockOuter"]`
      );
      if (!blockEl) {
        domMissing = true;
        return;
      }

      const trElements = blockEl.querySelectorAll("tr");
      const tableRows = block.content?.rows;
      if (!tableRows) return;

      for (let i = 1; i < trElements.length && i < tableRows.length; i++) {
        const tr = trElements[i];
        const trRect = tr.getBoundingClientRect();
        const sampleName = getFirstCellText(block, i);
        const linkedNoteId = sampleName ? ownGet(linkedNotes, sampleName) ?? null : null;

        next.push({
          blockId,
          rowIndex: i,
          sampleName,
          linkedNoteId,
          top: trRect.top - rootRect.top + root.scrollTop + trRect.height / 2,
          left: trRect.left - rootRect.left + root.scrollLeft - 76,
        });
      }
    });

    setIcons(next);

    // 期待した DOM がまだ存在しない場合は短い遅延で再試行する。
    // BlockNote の DOM レンダリングが store の restore より遅れるケースの保険。
    if (domMissing && retryRef.current === null) {
      retryRef.current = window.setTimeout(() => {
        retryRef.current = null;
        compute();
      }, 200);
    }
  }, [store.metas, editorRef, resolveRoot]);

  useEffect(() => {
    return () => {
      if (retryRef.current !== null) {
        window.clearTimeout(retryRef.current);
        retryRef.current = null;
      }
    };
  }, []);

  // store.metas 変更時に再計算
  useEffect(() => {
    const timer = setTimeout(compute, 50);
    return () => {
      clearTimeout(timer);
      // tables が変わったら古い retry はキャンセル（古いクロージャで再計算しないため）
      if (retryRef.current !== null) {
        window.clearTimeout(retryRef.current);
        retryRef.current = null;
      }
    };
  }, [compute]);

  // スクロール・リサイズ・DOM 変化にも追従
  useEffect(() => {
    window.addEventListener("scroll", compute, true);
    window.addEventListener("resize", compute);

    const editorEl = resolveRoot();
    let observer: MutationObserver | null = null;
    // サイドピーク・素材ピーク・右パネルの開閉ではウィンドウの幅は変わらず、エディタの
    // 幅だけが変わって表が左右に動く。window の resize では拾えず、行を開く透明な覆いが
    // 元の位置に残って、隣の列（@素材 のセル等）のクリックを横取りしていた
    let resizeObserver: ResizeObserver | null = null;
    if (editorEl) {
      observer = new MutationObserver(compute);
      observer.observe(editorEl, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => compute());
        resizeObserver.observe(editorEl);
      }
    }

    return () => {
      window.removeEventListener("scroll", compute, true);
      window.removeEventListener("resize", compute);
      observer?.disconnect();
      resizeObserver?.disconnect();
    };
  }, [compute, resolveRoot]);

  // リンク済みセルの位置情報（カーソル変更用オーバーレイ）
  const hostRect = portalHost?.getBoundingClientRect() ?? null;
  const linkedCellRects = icons
    .filter((icon) => icon.linkedNoteId)
    .map((icon) => {
      // 表はこの層の外枠の中で探す。メインとピークで同じノートを開くと同じ
      // ブロック ID の表が 2 つあり、document 全体からだと先に出る方を拾う
      const blockEl = portalHost?.querySelector(
        `[data-id=${cssAttrValue(icon.blockId)}][data-node-type="blockOuter"]`
      );
      if (!blockEl) return null;
      const rows = blockEl.querySelectorAll("tr");
      const row = rows[icon.rowIndex];
      if (!row) return null;
      const cell = row.cells[0];
      if (!cell) return null;
      const rect = cell.getBoundingClientRect();
      // ラッパー内座標へ。ホストの矩形は 1 回だけ測る（セルごとに測り直さない）
      const box = hostRect
        ? {
            top: rect.top - hostRect.top + (portalHost?.scrollTop ?? 0),
            left: rect.left - hostRect.left + (portalHost?.scrollLeft ?? 0),
            width: rect.width,
            height: rect.height,
          }
        : { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
      return { key: `${icon.blockId}:${icon.rowIndex}`, rect: box, noteId: icon.linkedNoteId! };
    })
    .filter(Boolean) as {
      key: string;
      rect: { top: number; left: number; width: number; height: number };
      noteId: string;
    }[];


  // 未リンク行 → ノート作成
  const handleCreateNote = useCallback(
    async (blockId: string, rowIndex: number, sampleName: string) => {
      const editor = editorRef.current;
      // 描いているエディタの受け口。作ったノートの派生元・noteLinks の書き込み先は
      // そのエディタのノート（ピークで作ったらピークのノート）
      const callbacks = getEditorIndexTableCallbacks(editor);
      if (!callbacks || !editor) return;

      if (!sampleName) {
        alert(t("indexTable.enterTitleFirst"));
        return;
      }

      const key = `${blockId}:${rowIndex}`;
      setLoading(key);
      try {
        const fileId = await createNoteFromRow(
          editor,
          blockId,
          rowIndex,
          callbacks.files,
          store,
          callbacks.onAddNoteLink,
          callbacks.currentFileId,
          callbacks.getCurrentNoteFolders?.(),
        );
        if (fileId) {
          // 先頭セルだけを @ノート名（青文字）に書き換える。セルの props（色・配置・結合）と
          // 表の列幅・見出し行は writeCellText が残す
          // 行からノートを作ったあとの「@名前」への書き換えは、ユーザー自身の操作の続きなので列の保護を通す
          if (withProtectionBypass(() => writeCellText(editor, blockId, rowIndex, 0, `@${sampleName}`, { textColor: "blue" }))) {
            // noteLinks のキーを @付きに更新
            store.setNoteLink(blockId, `@${sampleName}`, fileId);
          }

          callbacks.onRefreshFiles();
          // 作成直後に開く（メインはサイドピークに開く。SidePeek は受け口を渡さず表に留まる）
          callbacks.onNoteCreated?.(fileId);
        }
      } catch (err) {
        console.error("ノート作成に失敗:", err);
        alert(t("indexTable.createNoteFailed", { error: err instanceof Error ? err.message : String(err) }));
      } finally {
        setLoading(null);
      }
    },
    [editorRef, store]
  );


  // リンク済み行はアイコンを出さない（セルテキストクリックでサイドピークが開く）。
  // 読み取り専用のノートでは作る入口そのものを出さない
  const unlinkedIcons = readOnly ? [] : icons.filter((icon) => !icon.linkedNoteId);

  if (!portalHost) return null;

  return createPortal(
    <>
      {unlinkedIcons.map((icon) => {
        const key = `${icon.blockId}:${icon.rowIndex}`;
        const isLoading = loading === key;

        return (
          <button
            key={key}
            onClick={() =>
              handleCreateNote(icon.blockId, icon.rowIndex, icon.sampleName)
            }
            data-tooltip={
              icon.sampleName
                ? t("indexTable.createNoteTitle", { name: icon.sampleName })
                : t("indexTable.enterTitleHint")
            }
            aria-label={
              icon.sampleName
                ? t("indexTable.createNoteTitle", { name: icon.sampleName })
                : t("indexTable.enterTitleHint")
            }
            disabled={isLoading}
            style={{
              position: "absolute",
              top: icon.top - 12,
              left: icon.left,
              width: 24,
              height: 24,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 4,
              border: "1px solid var(--color-border-subtle)",
              background: "var(--color-surface)",
              cursor: icon.sampleName ? "pointer" : "default",
              opacity: icon.sampleName ? 1 : 0.5,
              fontSize: 14,
              zIndex: 6,
              transition: "all 0.15s",
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              color: "var(--color-text-tertiary)",
            }}
            onMouseEnter={(e) => {
              if (icon.sampleName) {
                (e.currentTarget as HTMLElement).style.borderColor = "var(--color-text-tertiary)";
                (e.currentTarget as HTMLElement).style.boxShadow = "0 1px 4px rgba(0,0,0,0.1)";
              }
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.borderColor = "var(--color-border-subtle)";
              (e.currentTarget as HTMLElement).style.boxShadow = "0 1px 2px rgba(0,0,0,0.05)";
            }}
          >
            {isLoading ? (
              <span style={{ fontSize: 11, color: "var(--color-text-tertiary)" }}>...</span>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="12" y1="18" x2="12" y2="12" />
                <line x1="9" y1="15" x2="15" y2="15" />
              </svg>
            )}
          </button>
        );
      })}

      {/* リンク済みセルの透明オーバーレイ（cursor: pointer 用） */}
      {linkedCellRects.map(({ key, rect, noteId }) => (
        <div
          key={`link-${key}`}
          onClick={() => {
            getEditorIndexTableCallbacks(editorRef.current)?.onOpenSidePeek(noteId);
          }}
          style={{
            position: "absolute",
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            cursor: "pointer",
            zIndex: 5,
            background: "transparent",
          }}
        />
      ))}
    </>,
    // ラッパーの中へ。overflow がはみ出しを隠し、スクロールにも遅れず追随する
    portalHost,
  );
}
