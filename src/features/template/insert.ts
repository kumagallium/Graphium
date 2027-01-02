// テンプレートをエディタへ挿入する処理（メインエディタと SidePeek の共通の出どころ）
//
// 挿入はブロックを入れるだけでは終わらない。ラベル・前手順リンク・表の列のふるまい
// （計画テンプレートの表を note-link = インデックステーブルにする等）はノートの注釈層
// （labelStore / linkStore / tableMetaStore）にあり、「挿入したエディタで開いている
// ノート」のストアへ書く必要がある。以前は note-app がメインのエディタとストアに固定で
// 書いていたため、SidePeek では使えなかった（ピークで挿すと注釈がメイン側のノートに付く）。
// ここでは挿入先のエディタと書き込み先のストアを引数で受け取り、どちらも同じ手順で挿す。

import { holdRemoteImages } from "../../blocks/remote-content/ai-insert";
import { canRemoveEmptyLine, enclosingStepForStepBlocks } from "../../blocks/step/insert-step";
import { t as tStatic } from "../../i18n";
import { confirmAction } from "../../ui/confirm-dialog";
import type { ColumnType, GraphiumDocument, MediaInlineLabel, TableSource } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import {
  getBlobRoot,
  LocalFolderBlobProvider,
  type BlobRef,
  type SharedEntry,
} from "../../lib/storage/shared";
import { convertExtractedProcedureBlocksToSteps } from "../ai-assistant/label-markers";
import { remintPastedRowIdentities } from "../../lib/table-row-identity";
import { flattenBlockIds } from "../block-lifecycle/clipboard";
import { makeMediaEntityId } from "../inline-label/media-store";
import { regenInlineEntitiesInBlocks } from "../inline-label/regen-on-paste";
import type { StepAttributes } from "../context-label/label-attributes";
// 共有ライブラリはバレル（features/sharing）を経由しない。バレルは ShareTemplateDialog →
// share-template → features/template を読むので循環参照になる（TemplatePickerModal と同じ）
import { getSharedEntryRoot, readSharedEntryBody } from "../sharing/shared-library-store";
import { isOwnSharedBody } from "../../lib/storage/shared/own-body";
import { gateTemplateLocalRefs } from "../sharing/local-refs";
import { materializeSharedBlobs } from "../sharing/materialize-blobs";
import { gateForeignTemplateBlocks } from "./foreign-template-gate";
import { readCellText, readFirstColumnName } from "../table-meta/table-cells";
import { pageTemplateToBuildResult } from "./from-page-template";
import { deserializeTemplate } from "./save";
import type { TemplateDef } from "./templates";
import type { PageTemplate } from "./types";

/**
 * 挿入先のエディタで開いているノートの注釈層への書き込み口。
 * メインならメインのストア、SidePeek ならピーク自身のストアを渡す
 * （取り違えると、ピークで挿したテンプレートの注釈がメイン側のノートに付く）。
 */
export type TemplateTargetStores = {
  setLabel: (blockId: string, label: string) => void;
  setAttributes: (blockId: string, attrs: Partial<StepAttributes>) => void;
  addLink: (params: {
    sourceBlockId: string;
    targetBlockId: string;
    type: "informed_by";
    createdBy: "human";
  }) => unknown;
  addColumnType: (blockId: string, columnName: string, type: ColumnType) => void;
  /** 選択肢の列（type "select"）の一覧を置く */
  setColumnChoices: (blockId: string, columnName: string, choices: string[]) => void;
  /** 表の名前。同じ名前の表があってもそのまま付ける（複製と同じ。式は文書順で先の表を読む） */
  setCaption: (blockId: string, caption: string) => void;
  /** 表の取り込み元の記録 */
  setSource: (blockId: string, source: TableSource) => void;
  /** 画像などのラベル */
  setMediaLabel: (blockId: string, entry: MediaInlineLabel) => void;
};

/** 挿す中身。公式テンプレートも共有テンプレートもこの形にそろえてから挿す */
type TemplateInsertion = {
  blocks: any[];
  /** 挿入後のブロックを path で引いて付けるラベル */
  labels: { path: number[]; label: string }[];
  /** 同じく path で引いて付ける連動属性（共有テンプレートだけが持つ） */
  attributes: { path: number[]; attributes: Partial<StepAttributes> }[];
  /** 挿入前に id へ解決した前手順リンク（id は挿入を跨いで保たれる） */
  links: { sourceId: string; targetId: string; type: "informed_by" }[];
  /** 挿入前に id へ解決した「表の列に付けるふるまい」（columnName 省略時は先頭列） */
  columnTypes: { blockId: string; type: ColumnType; columnName?: string; choices?: string[] }[];
  tableNames?: { blockId: string; caption?: string; source?: TableSource }[];
  /** entityId はテンプレートのもの（挿すときに振り直す） */
  mediaLabels?: { blockId: string; entry: MediaInlineLabel }[];
  /** 挿入後にカーソルを置くブロック。null なら挿入した先頭 */
  focusId: string | null;
};

/** path（ルートからのインデックス配列）でブロックを引く */
function blockAtPath(blocks: any[], path: number[]): any | null {
  let nodes: any[] = blocks;
  let node: any = null;
  for (const idx of path) {
    node = nodes?.[idx];
    if (!node) return null;
    nodes = node.children ?? [];
  }
  return node;
}

/** 挿入前の全ブロックに id を振る（変換・挿入を跨いで同じブロックを引くため） */
function assignIds(list: any[]): void {
  for (const b of list ?? []) {
    if (b && typeof b === "object") {
      if (!b.id) b.id = crypto.randomUUID();
      if (Array.isArray(b.children)) assignIds(b.children);
    }
  }
}

/** スラッシュを打っただけの空ブロック（"/" もしくは空）か */
function isSlashOnlyBlock(block: any): boolean {
  const content = block?.content;
  return (
    Array.isArray(content) &&
    content.length <= 1 &&
    (!content[0] ||
      (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""))
  );
}

/** 中身を triggerBlock の後ろに挿し、エディタの状態反映後（次フレーム）に注釈を付ける */
function applyInsertion(
  editor: any,
  triggerBlock: any,
  insertion: TemplateInsertion,
  stores: TemplateTargetStores,
): void {
  if (insertion.blocks.length === 0) return;

  // ステップは 1 段に並べる。ステップを含むテンプレートをステップの中で挿すときは、
  // そのステップの直後（同じ階層）へ出す（「/」→「ステップ」と同じ入れ方）
  const enclosingStep = enclosingStepForStepBlocks(editor.document ?? [], triggerBlock.id, insertion.blocks);

  // 画像などの物の ID は挿すたびに新しく振る（同じテンプレートを 2 回挿しても重ねない）
  const mediaEntities = new Map<string, string>();
  const mediaLabels = (insertion.mediaLabels ?? []).map(({ blockId, entry }) => {
    let entityId = mediaEntities.get(entry.entityId);
    if (!entityId) mediaEntities.set(entry.entityId, (entityId = makeMediaEntityId(entry.label)));
    return { blockId, entry: { ...entry, entityId } };
  });

  let inserted: any[] = [];
  const put = () => {
    inserted = editor.insertBlocks(insertion.blocks, enclosingStep ?? triggerBlock, "after");
    // スラッシュを打ったブロックが空なら削除。外へ出したときは、ステップの本文が空になるなら残す
    if (
      isSlashOnlyBlock(triggerBlock) &&
      (!enclosingStep || canRemoveEmptyLine(editor.document ?? [], triggerBlock.id))
    ) {
      editor.removeBlocks([triggerBlock]);
    }
    // 表の行の identity と本文の印の ID が、すでにある分と重ならないようにする
    const ids = new Set(flattenBlockIds(inserted));
    remintPastedRowIdentities(editor, ids);
    regenInlineEntitiesInBlocks(editor, ids, mediaEntities);
  };
  // 取り消し 1 回で差し込みごと戻す
  if (editor.transact) editor.transact(put);
  else put();

  const { labels, attributes, links, columnTypes } = insertion;
  const tableNames = insertion.tableNames ?? [];
  if (
    labels.length > 0 || attributes.length > 0 || links.length > 0 || columnTypes.length > 0 ||
    tableNames.length > 0 || mediaLabels.length > 0
  ) {
    setTimeout(() => {
      for (const { path, label } of labels) {
        const block = blockAtPath(inserted, path);
        if (block?.id) stores.setLabel(block.id, label);
      }
      // 連動属性はラベルを付けた直後にだけ入る（setAttributes は既定値が無いブロックでは
      // 何もしない）。ラベルが復元できなかったブロックの属性は落ちるが、
      // 属性だけ復活しても意味が無いのでそれで正しい
      for (const { path, attributes: attrs } of attributes) {
        const block = blockAtPath(inserted, path);
        if (block?.id) stores.setAttributes(block.id, attrs);
      }
      for (const { sourceId, targetId, type } of links) {
        stores.addLink({ sourceBlockId: sourceId, targetBlockId: targetId, type, createdBy: "human" });
      }
      // 列のふるまいは列名をキーに記録する。columnName が挿入した表の見出しに実在
      // すればその列、無ければ先頭列の名前（スラッシュメニューのインデックス/時系列
      // テーブル挿入と同じ記録の仕方）。名前は挿入した表から読む
      for (const { blockId, type, columnName, choices } of columnTypes) {
        const inserted = editor.getBlock?.(blockId);
        const cells = inserted?.content?.rows?.[0]?.cells;
        const headerCells: unknown[] = Array.isArray(cells) ? cells : [];
        const exists = !!columnName && headerCells.some((c: any) => readCellText(c) === columnName);
        const name = exists ? columnName! : readFirstColumnName(inserted);
        if (type === "select") stores.setColumnChoices(blockId, name, choices ?? []);
        else stores.addColumnType(blockId, name, type);
      }
      for (const { blockId, caption, source } of tableNames) {
        if (caption) stores.setCaption(blockId, caption);
        if (source) stores.setSource(blockId, source);
      }
      for (const { blockId, entry } of mediaLabels) stores.setMediaLabel(blockId, entry);
    }, 0);
  }

  // カーソルを置く（id は挿入を跨いで保たれる）
  const focusId = insertion.focusId ?? inserted[0]?.id;
  if (focusId) {
    try {
      editor.setTextCursorPosition(focusId, "end");
    } catch {
      /* no-op */
    }
  }
}

/**
 * 公式テンプレート（getAllTemplates() の TemplateDef）を triggerBlock の後ろに挿す。
 *
 * テンプレートは旧語彙（procedure/plan/result ラベル付き見出し）で定義されている。
 * 挿入前に step ブロックへ変換する（工程は step が正。ラベルのまま挿すと
 * v6 済みドキュメントに旧形式が永久残留する）。変換は block id ベースなので一時 id を
 * 振り、前手順リンク・列のふるまい・カーソル位置は変換前に id へ解決しておく
 * （変換は id を保つため、挿入後も id で引ける。テンプレの step1→step2 informed_by は、
 * 見出し id を引き継いだ step 間に張られる）。
 */
export function insertTemplateDef(
  editor: any,
  triggerBlock: any,
  template: TemplateDef,
  stores: TemplateTargetStores,
  t: (key: string) => string = tStatic,
): void {
  const { blocks: rawBlocks, labels: rawLabels, provLinks, columnTypes } = template.build(t);
  assignIds(rawBlocks);
  const idAtPath = (path: number[]): string | null => blockAtPath(rawBlocks, path)?.id ?? null;

  const links = (provLinks ?? []).flatMap((l) => {
    const sourceId = idAtPath(l.sourcePath);
    const targetId = idAtPath(l.targetPath);
    return sourceId && targetId ? [{ sourceId, targetId, type: l.type }] : [];
  });
  const columnTypeIds = (columnTypes ?? []).flatMap((c) => {
    const blockId = idAtPath(c.path);
    return blockId ? [{ blockId, type: c.type, columnName: c.columnName, choices: c.choices }] : [];
  });
  const focusId = idAtPath(template.focusPath);

  // procedure/plan/result は変換で消費され、残るラベルは変換後の位置の path で返る
  const { blocks, labels } = convertExtractedProcedureBlocksToSteps(rawBlocks, rawLabels);

  applyInsertion(
    editor,
    triggerBlock,
    { blocks, labels, attributes: [], links, columnTypes: columnTypeIds, focusId },
    stores,
  );
}

/**
 * 共有テンプレート（共有ライブラリの type=template の本文 = PageTemplate）を
 * triggerBlock の後ろに挿す。ブロック id を振り直し（pageTemplateToBuildResult）、
 * ラベル・連動属性・列のふるまいを挿入後に付け直す。前手順リンクは持たない。
 * カーソルは挿入した先頭に置く（共有テンプレートは focusPath を持たない）。
 */
export function insertPageTemplate(
  editor: any,
  triggerBlock: any,
  template: PageTemplate,
  stores: TemplateTargetStores,
): void {
  const { blocks, labels, attributes, columnTypes, tableNames, mediaLabels } = pageTemplateToBuildResult(template);
  /** path を挿入前の id にする（id は挿入を跨いで保たれる） */
  const byBlock = <T extends { path: number[] }>(list: T[] | undefined) =>
    (list ?? []).flatMap(({ path, ...rest }) => {
      const blockId: string | undefined = blockAtPath(blocks, path)?.id;
      return blockId ? [{ blockId, ...rest }] : [];
    });
  const columnTypeIds = (columnTypes ?? []).flatMap((c) => {
    const blockId: string | undefined = blockAtPath(blocks, c.path)?.id;
    return blockId ? [{ blockId, type: c.type, columnName: c.columnName, choices: c.choices }] : [];
  });

  applyInsertion(
    editor,
    triggerBlock,
    {
      blocks,
      labels,
      attributes: attributes ?? [],
      links: [],
      columnTypes: columnTypeIds,
      tableNames: byBlock(tableNames),
      mediaLabels: byBlock(mediaLabels),
      focusId: null,
    },
    stores,
  );
}

/**
 * 共有ライブラリのテンプレート（type=template）の本文を読み出す。
 * 公式テンプレートとの違いは「本文が共有ルートにある」ことだけなので、
 * 読み出し → hash 照合 → shared-blob: の解決 まで済ませて PageTemplate を返す。
 * 読めない・利用者が取りやめたときは null（読めない理由はここで知らせる）。
 *
 * uploadFile: 共有テンプレート内の画像・ファイルを自分の素材へ取り込む経路。
 * 未指定なら取り込まない（shared-blob: のまま返る）。
 */
export async function loadSharedTemplate(
  entry: SharedEntry,
  uploadFile?: (file: File) => Promise<string>,
): Promise<PageTemplate | null> {
  let template: PageTemplate;
  // 差し込むと「見つからない」になる素材の数
  let missing = 0;
  try {
    const { body, verified } = await readSharedEntryBody(entry);
    if (!verified) {
      // hash 不一致 = 共有元が壊れている / 想定外に書き換わっている。
      // 本文自体は読めるので、挿すかどうかは利用者に決めさせる
      if (!(await confirmAction(tStatic("template.picker.hashMismatchConfirm")))) return null;
    }
    // バイト列を生文字列として扱うと日本語が壊れる。必ず TextDecoder で読む
    template = deserializeTemplate(new TextDecoder().decode(body));
    // この端末のものを指す参照は外す（自分が共有したままのテンプレートなら、そのまま使う）
    if (!(await isOwnSharedBody(entry.id, body))) ({ template, dropped: missing } = gateTemplateLocalRefs(template));
  } catch (e) {
    window.alert(tStatic("template.picker.loadFailed", { error: e instanceof Error ? e.message : String(e) }));
    return null;
  }

  // shared-blob: を自分のローカル素材へ置き換える（fork・テンプレートから新規ノートと
  // 同じ materializeSharedBlobs）。doc 単位の関数なので 1 ページの擬似 doc に包む。
  // ここでブロック id は変えない — 挿入時の pageTemplateToBuildResult が
  // labels / attributes / tableMeta を「元の blockId」で引くため、
  // 先に id が変わると注釈がまとめて落ちる
  const extraBlobs = (entry.extra as { blobs?: BlobRef[] } | undefined)?.blobs;
  const blobRoot = getBlobRoot(getSharedEntryRoot(entry.id));
  if (Array.isArray(extraBlobs) && extraBlobs.length > 0 && blobRoot && uploadFile) {
    const blobProvider = new LocalFolderBlobProvider(blobRoot);
    const now = new Date().toISOString();
    const pseudoDoc: GraphiumDocument = stampDocumentVersion({
      version: BASE_DOCUMENT_VERSION,
      title: template.name,
      pages: [
        {
          id: "main",
          title: template.pageTitle,
          blocks: template.blocks,
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
      createdAt: now,
      modifiedAt: now,
    });
    const materialized = await materializeSharedBlobs(pseudoDoc, {
      blobs: extraBlobs,
      fetchBytes: (ref) => blobProvider.get(ref),
      uploadMedia: async (file) => ({ url: await uploadFile(file) }),
    });
    template = { ...template, blocks: materialized.doc.pages[0]?.blocks ?? template.blocks };
    missing += materialized.missing.length;
  }
  if (missing > 0) window.alert(tStatic("template.picker.mediaMissing", { count: String(missing) }));

  // 他人が決めた MCP の画面は、押すまで読み込まない。テンプレートの外の表・ブロック・ノートを指す
  // 書き込み先と控えは外す（foreign-template-gate.ts）
  const blocks = gateForeignTemplateBlocks(template.blocks ?? []);
  // 外部画像も自動では取りに行かない（URL を決めたのは作者。「読み込む」を押すまで枠のまま）
  holdRemoteImages(blocks);
  return { ...template, blocks };
}
