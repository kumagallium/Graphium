// @メンションを本文に入れるときの共通処理（メインエディタ・サイドピーク共通）。
//
// ノート・素材の @リンクの挿入と、reference リンク・noteLinks（ノート間の線）の記録、
// インデックステーブルの行の紐付けをここに集める。どちらのエディタも同じ関数を通す
// （片方だけ直す移植漏れを防ぐ。クリック側は mention-click.ts）。
//
// 表のセルに入れたときは、その行の tableRowIdentity をリンクに控える。表は 1 ブロックに
// 全セルのリンクが並ぶので、同じ表に同じラベル（試料ごとの data.txt 等）が並ぶと、
// ラベルとブロックだけではどの行のリンクか区別できない。

import type { NoteLink, TableMeta } from "../../lib/document-types";
import {
  syncTableRowIdentitiesToEditor,
  tableRowIdentityOfCell,
} from "../../lib/table-row-identity";
import { findColumnIndexByName, writeCellText } from "../table-meta/table-cells";
import { findColumnNameByType, hasColumnType } from "../table-meta/types";
import { parseGraphiumLink } from "./graphium-link";
import { insertNoteMentionInline, MENTIONABLE_ASSET_TYPES, type ReferenceSuggestion } from "./mention-menu";

/** reference リンクの記録口（メイン・ピークどちらの linkStore.addLink でも渡せる最小形） */
export type AddReferenceLink = (params: {
  sourceBlockId: string;
  targetBlockId: string;
  targetNoteId?: string;
  type: "reference";
  createdBy: "human";
  sourceRowIdentity?: string;
  /** 回答の反映で入った参照の印。貼り付けで運ぶ */
  fromAnswer?: "knowledge" | "record";
}) => unknown;

/** 表の中の行の位置（表ブロック ID と行の番号。0 は見出し行） */
export type TableRowPosition = { tableBlockId: string; rowIndex: number };

/** 表の中のセルの位置（行の位置と列の番号） */
export type TableCellPosition = TableRowPosition & { colIndex: number };

/**
 * ProseMirror の位置（選択の $from / $to）がある表のセルを返す。表の外なら null。
 * BlockNote の表は blockContainer > table > tableRow > tableCell の入れ子で、
 * tableRow の並びは block.content.rows と、tableCell の並びはその行の cells と
 * 1 対 1 に対応する。
 */
export function tableCellAt($pos: any): TableCellPosition | null {
  if (!$pos) return null;
  let rowIndex = -1;
  let colIndex = -1;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "tableRow") {
      rowIndex = $pos.index(depth - 1);
      colIndex = $pos.index(depth);
    }
    if (node.type.name === "blockContainer") {
      return rowIndex >= 0 ? { tableBlockId: node.attrs.id, rowIndex, colIndex } : null;
    }
  }
  return null;
}

/** カーソル（選択の始まり）がある表のセルを返す。表の外なら null */
export function tableCellAtCursor(editor: any): TableCellPosition | null {
  return tableCellAt(editor?._tiptapEditor?.state?.selection?.$from);
}

/** カーソルがある表の行を返す。表の外なら null */
export function tableRowAtCursor(editor: any): TableRowPosition | null {
  const cell = tableCellAtCursor(editor);
  return cell ? { tableBlockId: cell.tableBlockId, rowIndex: cell.rowIndex } : null;
}

/**
 * @ で行とノートを紐付けるセルなら、その位置を返す。インデックステーブル（note-link の
 * ふるまいを持つ列がある表）の、その列の見出し行以外のセルにカーソルがあるときだけ。
 * 他の列（条件・メモ等）で打った @ は、本文と同じでそのセルに入る — 列を見ずに
 * 先頭列を書き換えていたため、2 列目で @ を打つと打っていない先頭列の中身が消えていた。
 * 表の注釈はエディタごと（メインとピークで別のストア）なので、読み口を渡す。
 */
export function noteLinkCellAtCursor(
  editor: any,
  getTableMeta: (tableBlockId: string) => TableMeta | undefined,
): TableCellPosition | null {
  const cell = tableCellAtCursor(editor);
  if (!cell || cell.rowIndex <= 0 || cell.colIndex < 0) return null;
  const meta = getTableMeta(cell.tableBlockId);
  if (!hasColumnType(meta, "note-link")) return null;
  const block = editor.getBlock?.(cell.tableBlockId);
  if (!block) return null;
  const noteLinkCol = findColumnIndexByName(block, findColumnNameByType(meta, "note-link"));
  return cell.colIndex === noteLinkCol ? cell : null;
}

/**
 * 表の行の identity を返す。保存時と同じ採番（未採番の行・コピーで重複した行の
 * 振り直し）をここで先に済ませてから読む — 行を足してすぐ @ を打つと、自動保存
 * （最後の変更から 3 秒後）の前なので行がまだ採番されていない。採番は文字に印を
 * 付けるだけなのでカーソルは動かない。見出し行・先頭セルが空の行は Entity では
 * ないので undefined。
 */
export function ensureTableRowIdentity(editor: any, row: TableRowPosition): string | undefined {
  if (!editor || row.rowIndex <= 0) return undefined;
  syncTableRowIdentitiesToEditor(editor);
  const cell = editor.getBlock?.(row.tableBlockId)?.content?.rows?.[row.rowIndex]?.cells?.[0];
  return tableRowIdentityOfCell(cell);
}

/**
 * @リンクの reference リンクを記録する。挿入の直後（カーソルが入れた文字の後ろに
 * あるうち）に呼ぶ。表のセルなら行の identity も控える。
 * row を渡すと、カーソルではなくその行に紐づける（セルを書き換えて入れる経路用）。
 */
export function recordMentionLink(
  editor: any,
  addLink: AddReferenceLink,
  params: { sourceBlockId: string; targetNoteId: string; row?: TableRowPosition | null },
): void {
  const row = params.row !== undefined ? params.row : tableRowAtCursor(editor);
  const sourceRowIdentity =
    row && row.tableBlockId === params.sourceBlockId ? ensureTableRowIdentity(editor, row) : undefined;
  addLink({
    sourceBlockId: params.sourceBlockId,
    targetBlockId: "",
    targetNoteId: params.targetNoteId,
    type: "reference",
    createdBy: "human",
    ...(sourceRowIdentity ? { sourceRowIdentity } : {}),
  });
}

/**
 * ノートの noteLinks（グラフ・来歴に出す派生関係）の書き込み口。今の配列から次の配列を
 * 作る関数を受け取って置き換える（同じ配列が返ったら書き換えなくてよい）。noteLinks は
 * エディタで開いているノートごと（メインは noteLinksRef、ピークは docRef の doc）なので、
 * 呼び出し側が自分のものを渡す。何を足すか（重複の判定を含む）はこのファイル側で決める
 */
export type UpdateNoteLinks = (update: (links: NoteLink[]) => NoteLink[]) => void;

/**
 * noteLinks に、@ で入れたノートへの線を足した配列を返す。
 * 同じノートへの線が既にあれば、受け取った配列をそのまま返す（別のブロックから
 * 入れ直しても、ノートからノートへの線は 1 本）。
 *
 * 書く値は「派生」ボタンで足す線と同じ type: "derived_from" だが、@ でできた線は
 * **向きの無いつながり**として読まれる。読み手は相手の derivedFromNoteId がこのノートか
 * どうかで派生とつながりを見分ける（lib/note-link-kind.ts）。@ で引いた相手は
 * derivedFromNoteId を持たないので、つながりになる。保存の形を変えないのは、古いデータも
 * 同じ規則で読めるようにするため（判定の根拠を相手の項目 1 つに揃える）。
 */
export function withDerivedFromLink(
  links: NoteLink[],
  targetNoteId: string,
  sourceBlockId: string,
): NoteLink[] {
  return links.some((l) => l.targetNoteId === targetNoteId)
    ? links
    : [...links, { targetNoteId, sourceBlockId, type: "derived_from" }];
}

/**
 * 行き先が Knowledge のページか（ノートの一覧で source が "ai"）を判定する口。
 * Knowledge を @ で入れるのは引用であって派生ではないので、noteLinks（派生関係）には
 * 足さず reference リンクだけを記録する。noteLinks に足すと、系譜（lineage-builder）・
 * MCP の downstreamOf が「Knowledge は書いたノートの子」と読み、Knowledge 自身の出どころ
 * （wikiMeta.derivedFromNotes）と食い違う（元にしたノートから引用すると系譜が循環する）。
 * 渡さなければ従来どおり全部ノートとして扱う。
 */
export type IsKnowledgeTarget = (noteId: string) => boolean;

/**
 * noteLinks に派生関係を足す（行き先が Knowledge なら何もしない）。
 * ノートの @・行の紐付け・貼り付けで運んだ @リンクが同じ判定を通るよう、ここに集める
 */
export function recordDerivedFromLink(
  ops: { updateNoteLinks: UpdateNoteLinks; isKnowledge?: IsKnowledgeTarget },
  targetNoteId: string,
  sourceBlockId: string,
): void {
  if (ops.isKnowledge?.(targetNoteId)) return;
  ops.updateNoteLinks((links) => withDerivedFromLink(links, targetNoteId, sourceBlockId));
}

/**
 * 行の紐付けの書き込み先。表の注釈・リンク・noteLinks はエディタのノートごとに違う
 * （ピークで紐付けたらピークのノートに入る）ので、呼び出し側が自分のものを渡す。
 */
export type RowNoteLinkOps = {
  /** 表の注釈に「行の値 → ノート」を控える（そのエディタの tableMetaStore.setNoteLink） */
  setNoteLink: (tableBlockId: string, rowValue: string, noteId: string) => void;
  addLink: AddReferenceLink;
  /** ノートの noteLinks（グラフ表示用の派生関係）を、今の配列から次の配列に置き換える */
  updateNoteLinks: UpdateNoteLinks;
  /** 行き先が Knowledge なら noteLinks に足さない（IsKnowledgeTarget） */
  isKnowledge?: IsKnowledgeTarget;
  /** 書き込みを始めたら呼ぶ（自動保存を起こす） */
  onLinked?: () => void;
};

/**
 * @ メニューで選んだ既存ノートを、インデックステーブルの行に紐付ける
 * （noteLinkCellAtCursor が返したセルで選んだとき）。紐付けないと行アイコン層は
 * その行を「ノートを作成」のまま出し、押すと「@名前」という題の重複ノートができる。
 * 1. 表の注釈に「@名前 → ノート」を控える（キーは書き換えた後のセルの文字）
 * 2. ノートの noteLinks に derived_from を足す（同じノートへの線が既にあれば足さない。
 *    行き先が Knowledge なら足さない — IsKnowledgeTarget）
 * 3. 打ったセルを青い @名前 に書き換え、打った行に紐づく reference リンクを記録する。
 *    メニューが閉じて入力中の `@…` が片付いてから（ノートのメンションと同じく少し遅らせる）
 */
export function linkTableRowToNote(
  getEditor: () => any,
  cell: TableCellPosition,
  note: { id: string; label: string },
  ops: RowNoteLinkOps,
): void {
  const mention = `@${note.label}`;
  ops.setNoteLink(cell.tableBlockId, mention, note.id);
  recordDerivedFromLink(ops, note.id, cell.tableBlockId);
  ops.onLinked?.();
  setTimeout(() => {
    const editor = getEditor();
    if (!editor) return;
    // 書き換えるのは打った列のセルだけ。他の列のセル・列幅・見出し行はそのまま残る
    writeCellText(editor, cell.tableBlockId, cell.rowIndex, cell.colIndex, mention, { textColor: "blue" });
    // セルを書き換えて入れる経路なので、カーソルではなく打った行に紐づける
    recordMentionLink(editor, ops.addLink, {
      sourceBlockId: cell.tableBlockId,
      targetNoteId: note.id,
      row: cell,
    });
  }, 100);
}

/** 表の外で選んだノートの記録先。エディタのノートごとに違うので、呼び出し側が自分のものを渡す */
export type NoteMentionOps = {
  addLink: AddReferenceLink;
  updateNoteLinks: UpdateNoteLinks;
  /** 行き先が Knowledge なら noteLinks に足さない（IsKnowledgeTarget） */
  isKnowledge?: IsKnowledgeTarget;
  /** 入れ終えたら呼ぶ（自動保存を起こす） */
  onInserted?: () => void;
  /**
   * 入れるまで待つ時間（ms）。既定の 100 は @ メニューが閉じて入力中の `@…` が
   * 片付くのを待つ分。貼り付けは片付けるものが無いので 0（次のタスク）でよい
   */
  delayMs?: number;
};

/**
 * @ メニューで選んだノートを本文に入れる（インデックステーブルの行に紐付けるときは
 * linkTableRowToNote）。メニューが閉じて入力中の `@…` が片付いてから（少し遅らせて）:
 * 1. 青い `@タイトル` を入れる（ノート ID は本文に持たず、リンクの記録に持つ）
 * 2. reference リンクを記録する（表のセルなら行の identity も控える）
 * 3. ノートの noteLinks に派生関係を足す（グラフ・来歴の線。同じノートへの線が既に
 *    あれば足さない。行き先が Knowledge なら足さない — 引用なので reference リンクだけ）
 * 記録は入れた後に行い、入れる前にエディタが外れていたら何も記録しない（本文に無い
 * リンクを残さない。スラッシュの「新しいノート」と同じ順）。
 */
export function insertNoteMention(
  getEditor: () => any,
  sourceBlockId: string,
  note: { id: string; label: string },
  ops: NoteMentionOps,
): void {
  setTimeout(() => {
    const editor = getEditor();
    if (!editor) return;
    insertNoteMentionInline(editor, note.id, note.label);
    recordMentionLink(editor, ops.addLink, { sourceBlockId, targetNoteId: note.id });
    recordDerivedFromLink(ops, note.id, sourceBlockId);
    ops.onInserted?.();
  }, ops.delayMs ?? 100);
}

/** 貼り付けたノートリンクの変換に要るもの。エディタのノートごとに違うので呼び出し側が渡す */
export type NoteLinkPasteOps = Omit<NoteMentionOps, "delayMs"> & {
  /** 貼り付けを受けたエディタ（カーソルのブロックを読む） */
  editor: any;
  /** 挿入時点のエディタ（外れていたら null） */
  getEditor: () => any;
  /**
   * ノート ID から本文に入れる表示名を引く（ノートは題、Knowledge は「🤖 Concept: 題」—
   * mentionLabelResolver と同じ）。一覧に無いノートなら null（通常の貼り付けに任せる）
   */
  resolveTitle: (noteId: string) => string | null;
  /**
   * 素材の fileId から名前と種類を引く。渡さない・素材一覧に無いなら素材のリンクは
   * 変換しない（通常の貼り付けに任せる）
   */
  resolveAsset?: (fileId: string) => { name: string; type: string } | null;
  /** ノートの引用素材（citedAssetFileIds）に積む。素材のリンクを変換するときに使う */
  citeAsset?: (fileId: string) => void;
};

/**
 * 単一トークンの Graphium のリンク（「リンクをコピー」で出す …#note/<id>・
 * …#knowledge/<種別>/<id>・…#assets/<種類>/<fileId>。graphium-link.ts）の貼り付けを
 * @リンクに変換する。処理を引き受けたら true を返す（呼び出し元の paste リスナーで return する）。
 * 入れ方と記録は @ メニューで選んだときと同じ関数に任せる:
 * - ノート・Knowledge → insertNoteMention（reference リンク・noteLinks の派生関係・
 *   表のセルなら行の identity まで）
 * - 素材 → insertAssetMention（画像はインライン画像、それ以外は @素材名 ＋ 引用素材）
 * 以前はエディタごとに手書きしていて、ピークだけ noteLinks を記録していなかった。
 *
 * クリップボードリスナーが二重登録されると同じ paste イベントが 2 回届き、メンションが
 * 2 個入る。イベント単位の既処理フラグ＋ stopImmediatePropagation で 1 回だけ処理する。
 */
export function tryConvertNoteLinkPaste(e: ClipboardEvent, pastedText: string, ops: NoteLinkPasteOps): boolean {
  const target = parseGraphiumLink(pastedText);
  if (!target) return false;
  if (target.kind === "asset") return tryConvertAssetLinkPaste(e, target.fileId, ops);
  const noteId = target.id;
  const title = ops.resolveTitle(noteId);
  if (!title) return false;
  if (!claimPaste(e)) return true;
  const sourceBlockId: string | undefined = ops.editor.getTextCursorPosition?.()?.block?.id;
  if (!sourceBlockId) {
    // 記録元のブロックが分からないときは @タイトル だけ入れる（線の出どころが無い）
    setTimeout(() => {
      const editor = ops.getEditor();
      if (editor) insertNoteMentionInline(editor, noteId, title);
    }, 0);
    return true;
  }
  insertNoteMention(ops.getEditor, sourceBlockId, { id: noteId, label: title }, { ...ops, delayMs: 0 });
  return true;
}

/**
 * 貼り付けを引き受ける（既定の貼り付けを止める）。同じイベントを既に引き受けていたら
 * false（二重登録されたリスナーの 2 回目。何も入れずに return させる）
 */
function claimPaste(e: ClipboardEvent): boolean {
  const flagged = e as unknown as { __ghNoteLinkHandled?: boolean };
  if (flagged.__ghNoteLinkHandled) return false;
  flagged.__ghNoteLinkHandled = true;
  e.preventDefault();
  e.stopImmediatePropagation();
  return true;
}

/** 素材のリンク（#assets/<種類>/<fileId>）の貼り付け。@ メニューで選べる素材だけを変換する */
function tryConvertAssetLinkPaste(e: ClipboardEvent, fileId: string, ops: NoteLinkPasteOps): boolean {
  const asset = ops.resolveAsset?.(fileId);
  if (!asset || !ops.citeAsset || !MENTIONABLE_ASSET_TYPES.includes(asset.type)) return false;
  if (!claimPaste(e)) return true;
  const sourceBlockId: string | undefined = ops.editor.getTextCursorPosition?.()?.block?.id;
  // 種類はリンクの文字ではなく素材一覧のものを使う（リンクの種類が古くても正しい記録になる）
  const suggestion: ReferenceSuggestion = {
    type: "asset",
    id: fileId,
    label: asset.name,
    group: "",
    assetType: asset.type,
  };
  insertAssetMention(ops.getEditor, sourceBlockId ?? "", suggestion, {
    addLink: ops.addLink,
    citeAsset: ops.citeAsset,
    onInserted: ops.onInserted,
    delayMs: 0,
    // 記録元のブロックが分からないときは名前だけ入れる（線の出どころが無い）
    recordLink: !!sourceBlockId,
  });
  return true;
}

/** 素材候補のラベル先頭の種類アイコン（📄 / 🧾 / 🖼）を外した素材名 */
export function assetMentionName(suggestion: Pick<ReferenceSuggestion, "label">): string {
  return suggestion.label.replace(/^(📄|🧾|🖼)\s*/, "");
}

/**
 * @ メニューで選んだ素材を本文に入れる。
 * 画像はその場に見えるインライン画像（クリックで素材ピーク）。PDF・文書・データは
 * 青い `@素材名` を入れて、外部ソース ID（pdf:/document:/data:）の reference リンクを
 * 記録し、ノートの引用素材に積む（Cmd-K / チャットの AI がその素材の全文とハイライト
 * メモを読めるようになる）。メニューが閉じて入力中の `@…` が片付いてから入れるため、
 * ノートのメンションと同じく少し遅らせて挿入する。
 */
export function insertAssetMention(
  getEditor: () => any,
  sourceBlockId: string,
  suggestion: ReferenceSuggestion,
  ops: {
    addLink: AddReferenceLink;
    /** ノートの引用素材（citedAssetFileIds）に積む */
    citeAsset: (fileId: string) => void;
    onInserted?: () => void;
    /** 入れるまで待つ時間（ms）。NoteMentionOps.delayMs と同じ（貼り付けは 0） */
    delayMs?: number;
    /** false なら reference リンクを記録しない（記録元のブロックが分からないとき） */
    recordLink?: boolean;
  },
): void {
  const name = assetMentionName(suggestion);
  const delayMs = ops.delayMs ?? 100;
  if (suggestion.assetType === "image") {
    setTimeout(() => {
      getEditor()?.insertInlineContent([
        { type: "inlineImage", props: { fileId: suggestion.id, name } },
        { type: "text", text: " ", styles: {} },
      ]);
      ops.onInserted?.();
    }, delayMs);
    return;
  }
  ops.citeAsset(suggestion.id);
  setTimeout(() => {
    const editor = getEditor();
    if (!editor) return;
    editor.insertInlineContent([
      { type: "text", text: `@${name}`, styles: { textColor: "blue" } },
      { type: "text", text: " ", styles: {} },
    ]);
    if (ops.recordLink !== false) {
      recordMentionLink(editor, ops.addLink, {
        sourceBlockId,
        targetNoteId: `${suggestion.assetType ?? "document"}:${suggestion.id}`,
      });
    }
    ops.onInserted?.();
  }, delayMs);
}
