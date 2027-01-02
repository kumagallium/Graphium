// ──────────────────────────────────────────────
// useDuplicateBlocks
//
// ブロックを直下に複製する操作のファサード。ブロックメニューの「複製」と
// ⌘D / Ctrl+D の両方がここを通る（導線が増えても引き継ぎ範囲がぶれないように）。
//
// 引き継ぐもの:
//   - 本文・props（BlockNote のブロックツリーごとコピー）
//   - ラベル / step 属性 / 複製範囲内で閉じたリンク（useBlockLifecycle 経由 = コピペと同じ）
//   - 配置揃え（blockAlignmentStore。テーブル・音声など textAlignment を持たないブロック用）
//   - テーブルの名前と、日時が自動で入る列（テンプレートとして複製する使い方が主なため）
//   - 計算ブロックの書き戻し先。表も一緒に複製したときは複製した表へ付け替える
//   - 本文の印。entityId は新しく振り、値の付き先は複製した側の物にする
//
// 引き継がないもの:
//   - 行からノートを作る列（note-link）と行の紐付け。行がノートに紐づくため、複製すると
//     同じノートを指す表が 2 つでき、どちらを編集したのか分からなくなる。
//   - OCR 結果。同じ画像なら複製先でも読み直せる（派生データを二重に持たない）。
// ──────────────────────────────────────────────

import { columnChoices, selectColumnNames } from "../table-meta/select-column";
import { useCallback } from "react";
import { useBlockNoteEditor } from "@blocknote/react";
import { useBlockLifecycle } from "../block-lifecycle";
import { computeIdMap, flattenBlockIds } from "../block-lifecycle/clipboard";
import { useBlockAlignmentStoreOptional } from "../block-alignment";
import { useTableMetaStoreOptional } from "../table-meta/store";
import { findColumnNameByType } from "../table-meta/types";
import { stripBlockIds } from "./duplicate-blocks";
import { regenInlineEntitiesInBlocks } from "../inline-label/regen-on-paste";
import { remintPastedRowIdentities } from "../../lib/table-row-identity";
import { remapCalcTargetsInEditor } from "../../blocks/calc/remap-targets";

export type DuplicateBlocks = (blockIds: readonly string[]) => string[];

export function useDuplicateBlocks(): DuplicateBlocks {
  const editor = useBlockNoteEditor<any, any, any>();
  const { copyBlocksMetadata } = useBlockLifecycle();
  const alignStore = useBlockAlignmentStoreOptional();
  const tableMeta = useTableMetaStoreOptional();

  return useCallback(
    (blockIds: readonly string[]): string[] => {
      if (!blockIds.length) return [];
      if (editor.isEditable === false) return [];

      const source = blockIds
        .map((id) => editor.getBlock(id))
        .filter((b: any): b is any => Boolean(b));
      if (!source.length) return [];

      // 複製は「直下」に置く。複数渡された場合は最後のブロックの後ろにまとめて入れる。
      const reference = source[source.length - 1];
      // 本文の書き換えをまとめて 1 手にする（取り消し 1 回で複製ごと戻り、
      // 印が元と重なった途中の状態に止まらない）
      let inserted: any[] = [];
      let idMap = new Map<string, string>();
      editor.transact(() => {
        inserted = editor.insertBlocks(source.map(stripBlockIds), reference.id, "after") ?? [];
        if (!inserted.length) return;
        idMap = computeIdMap(flattenBlockIds(source), flattenBlockIds(inserted));
        // 複製した表の行は、ここで identity を振り直す（保存時に振り直されると、
        // 行に入れた @リンクが古い identity を指したままになる）
        const rowRemap = remintPastedRowIdentities(editor, idMap.values());
        // ラベル / step 属性 / 内部リンク / @リンク / メディアラベル（entityId は再発番）
        const mediaEntities = copyBlocksMetadata(idMap, rowRemap);
        // 本文の印も新しい ID にする。元と同じままだと、欄で直した値が元にも書かれる
        regenInlineEntitiesInBlocks(editor, new Set(idMap.values()), mediaEntities);
        // 表と計算をまとめて複製したら、複製した計算は複製した表へ書き戻す
        remapCalcTargetsInEditor(editor, idMap);
      });
      if (!inserted.length) return [];

      for (const [oldId, newId] of idMap) {
        const alignment = alignStore?.getAlignment(oldId);
        if (alignment) alignStore!.setAlignment(newId, alignment);

        const meta = tableMeta?.metas.get(oldId);
        if (meta) {
          const datetimeColumn = findColumnNameByType(meta, "datetime-auto");
          if (datetimeColumn !== undefined) {
            tableMeta!.addColumnType(newId, datetimeColumn, "datetime-auto");
          }
          for (const name of selectColumnNames(meta)) {
            tableMeta!.setColumnChoices(newId, name, columnChoices(meta, name) ?? []);
          }
          if (meta.caption) tableMeta!.setCaption(newId, meta.caption);
        }
      }

      // 複製直後は複製先にカーソルを移す（続けて編集する動線）。
      // テーブル・メディアなどテキストカーソルを置けないブロックでは失敗するので握りつぶす。
      try {
        editor.setTextCursorPosition(inserted[0], "end");
      } catch {
        /* カーソルを置けないブロック種別 */
      }

      return inserted.map((b: any) => b.id);
    },
    [editor, copyBlocksMetadata, alignStore, tableMeta],
  );
}
