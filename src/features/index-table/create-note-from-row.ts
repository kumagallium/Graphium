// インデックステーブルの行からノートを作成するロジック

import type { GraphiumDocument, GraphiumFile } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { getActiveProvider } from "../../lib/storage/registry";
import { t } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import { isNewNotesOnA4 } from "../settings/store";
import { newNoteWidthDocFields } from "../paper-mode/new-note-draft";
import { stampNewNoteKind } from "../note-context/reserved-folders";
import { normalizeNoteContexts } from "../note-context/context-tags";

// テーブル行の1列目テキストを取得する
export function getFirstCellText(tableBlock: any, rowIndex: number): string {
  const rows = tableBlock.content?.rows;
  if (!rows || rowIndex >= rows.length) return "";

  const row = rows[rowIndex];
  const firstCell = row?.cells?.[0];
  if (!firstCell) return "";

  // BlockNote テーブルセル: インラインコンテンツの配列
  if (Array.isArray(firstCell)) {
    return firstCell
      .map((c: any) => (c.type === "text" ? c.text : c.text ?? ""))
      .join("")
      .trim();
  }

  // オブジェクト形式のフォールバック
  if (typeof firstCell === "object" && firstCell !== null) {
    if (firstCell.text) return firstCell.text.trim();
    if (Array.isArray(firstCell.content)) {
      return firstCell.content
        .map((c: any) => (typeof c === "string" ? c : c.text ?? ""))
        .join("")
        .trim();
    }
  }

  if (typeof firstCell === "string") return firstCell.trim();
  return "";
}

// ノートを作成して store の linkedNotes を更新する
export async function createNoteFromRow(
  editor: any,
  tableBlockId: string,
  rowIndex: number,
  files: GraphiumFile[],
  store: { setNoteLink: (blockId: string, rowValue: string, noteId: string) => void },
  onAddNoteLink?: (targetNoteId: string, sourceBlockId: string) => void,
  parentNoteId?: string | null,
  /** 親のノート（表のあるノート）のフォルダ。作るノートも同じフォルダに入れる */
  parentFolders?: readonly string[] | null,
): Promise<string | null> {
  const block = editor.getBlock(tableBlockId);
  if (!block) return null;

  const title = getFirstCellText(block, rowIndex);
  if (!title) return null;

  // 同名ノートが既にあるか確認
  const existing = files.find(
    (f) => f.name.replace(/\.(graphium|provnote)\.json$/, "") === title
  );
  if (existing) {
    const ok = await confirmAction(t("indexTable.duplicateNoteConfirm", { title }));
    if (!ok) return null;
  }

  // 新規ノートドキュメントを構築
  const now = new Date().toISOString();
  // 親のフォルダを引き継ぐ。プロジェクトのフォルダにある計画から作った工程も、同じフォルダから辿れる。
  // 計画かどうかは kind で決まり、作るノートは普通のノートなので、旧「計画」フォルダを引き継いでも計画にはならない
  const folders = normalizeNoteContexts(parentFolders ?? undefined);
  const newDoc: GraphiumDocument = stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title,
    ...(parentNoteId ? { derivedFromNoteId: parentNoteId, derivedFromBlockId: tableBlockId } : {}),
    // 表の行から作るノートは自分で始めるノート。設定「新しいノートを A4 の幅で始める」に従う
    ...newNoteWidthDocFields(isNewNotesOnA4()),
    ...(folders ? { noteContexts: folders } : {}),
    pages: [
      {
        id: crypto.randomUUID(),
        title: "Main",
        blocks: [
          {
            type: "heading",
            props: { level: 1 },
            content: [{ type: "text", text: title }],
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: now,
    modifiedAt: now,
  });

  // Google Drive に作成
  const fileId = await getActiveProvider().createFile(title, stampNewNoteKind(newDoc));

  // ストアの noteLinks を更新
  store.setNoteLink(tableBlockId, title, fileId);

  // 親ドキュメントに noteLink を追加（Graph 表示用）
  onAddNoteLink?.(fileId, tableBlockId);

  return fileId;
}
