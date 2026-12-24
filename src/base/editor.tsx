import "@blocknote/core/fonts/inter.css";
import "@blocknote/shadcn/style.css";

import {
  useCreateBlockNote,
  SideMenuController,
  SuggestionMenuController,
  GridSuggestionMenuController,
  FilePanelController,
  FormattingToolbarController,
  TableHandlesController,
  getDefaultReactSlashMenuItems,
  getPageBreakReactSlashMenuItems,
  useBlockNoteEditor,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { blockNoteShadCNComponents } from "./blocknote-shadcn-overrides";
import { SortableTableHandle } from "@features/table-meta/sort-handle";
import { BlockNoteSchema, createCodeBlockSpec, createHeadingBlockSpec, defaultBlockSpecs, defaultStyleSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { extraCoreBlockSpecs } from "../blocks/core-extra";
import { codeBlockOptions } from "@blocknote/code-block";

/**
 * シンタックスハイライトのテーマ:
 * @blocknote/code-block の codeBlockOptions は github-dark/github-light を内蔵するが、
 * github-light は彩度高め（赤・紫）で Crucible の落ち着いた自然色パレットに馴染まない。
 * design.md の「高彩度の Tailwind デフォルト色を避け、森・大地・空をイメージした自然色で統一」
 * 方針に合わせ、低彩度の `min-light` をロードして先頭に置く。
 *
 * BlockNote 0.54 からハイライトはブロック spec ではなく、エディタ全体の
 * SyntaxHighlightingExtension（createHighlighter を渡す）で付ける。内蔵のハイライタは
 * 公開されなくなったので、同じ言語表で組み立てたものを base/shiki-bundle.ts に置き、
 * min-light だけを読む（dark 系を読まなければ core の「light/dark の対」経路に入らず、
 * 読み込み済みテーマの先頭 = min-light が使われる）。
 */
// 見出しブロック。BlockNote 標準の「トグル見出し」(isToggleable) は使わない。
// 折りたたみは collapsible-heading に一本化してあり、そちらは全部の見出しが対象で、
// 状態をノートに書かない。2 つの折りたたみが並ぶとユーザーが使い分けを
// 意識することになるので、標準側を切って導線を 1 本にする。
//
// prop をスキーマから外す形になるが、既存ノートに残る isToggleable: true は
// BlockNote 側が黙って捨てるだけで、本文も children も失われない
// （features/collapsible-heading/legacy-toggle-compat.test.ts で固定）。
const plainHeading = createHeadingBlockSpec({ allowToggleHeadings: false });

const lightCodeBlock = createCodeBlockSpec(codeBlockOptions);
// min-light のハイライタ（base/shiki-bundle.ts）。extensions に入れる
const graphiumSyntaxHighlighter = SyntaxHighlightingExtension({
  createHighlighter: createGraphiumHighlighter,
});
import { inlineLabelStyleSpecs } from "@features/inline-label/styles";
import { inlineMathSpecs } from "@features/inline-math/spec";
import {
  inlineImageSpecs,
  INLINE_IMAGE_DRAG_MIME,
  fileIdFromBlobUrl,
  getActiveImageDrag,
  setActiveImageDrag,
  type ActiveImageDrag,
} from "@features/inline-image/spec";
import { getCellSlashMenuItems } from "@features/asset-browser/slash-menu-items";
import { NodeSelection } from "prosemirror-state";
import { handleImageDblclick } from "../blocks/image-peek";
import { getActiveProvider, mediaUrlForActiveProvider } from "../lib/storage/registry";
import {
  SuggestionMenu as SuggestionMenuExtension,
  SideMenuExtension,
  SyntaxHighlightingExtension,
} from "@blocknote/core/extensions";
import { sideMenuPlacementMiddleware } from "./side-menu-placement";
import { fixedFloatingPlatform } from "./fixed-floating-platform";
import { touchViewportFollowExtension } from "./touch-viewport-follow";
import { createGraphiumHighlighter } from "./shiki-bundle";
import { suggestionMenuImeKeyAction } from "../lib/ime-enter";
import { Component, FC, type CSSProperties, MutableRefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isInitialContentError, repairBlocksForSchema } from "./repair-initial-content";
import type { CustomBlockEntry } from "./schema";
import type { SlashMenuItem } from "./slash-menu-types";
import type { SideMenuProps, FormattingToolbarProps } from "@blocknote/react";
import { MentionSuggestionMenu } from "./mention-suggestion-menu";
import { mentionFilterQuery, mentionQueryMatcher } from "@features/block-link/mention-menu";
import { BlockSelectionManager } from "@features/block-selection";
import { DuplicateShortcut } from "@features/block-duplicate";
import { InlineAnchorController } from "../features/inline-label/inline-anchor-controller";
import { preserveChildIndentOnBackspaceExtension } from "./preserve-child-indent-on-backspace";
import { deleteEmptyFirstLineOnBackspaceExtension } from "./delete-empty-first-line-on-backspace";
import { keepTextDeleteBesideColumnListExtension } from "./keep-text-delete-beside-column-list";
import { mergeColumnAtEdgeExtension } from "./merge-column-at-edge";
import { mergeIntoTextContainerExtension, withMergeDropCursor } from "./merge-into-text-container";
import { withReorderDropLabel } from "./reorder-drop-label";
import { enterInTextContainerExtension } from "./enter-in-text-container";
import { tableEndKeysExtension } from "./table-end-keys";
import { selectCellKeysExtension } from "../features/table-meta/select-cell-keys";
import { mediaBodyDragExtension } from "./media-body-drag";
import { imeConfirmEnterGuardExtension } from "./ime-confirm-enter-guard";
import { imeCompositionHealExtension } from "./ime-composition-heal";
import { documentSearchExtension } from "@/features/document-search/search-plugin";
import { blockUnderlayExtension } from "@/features/context-label/block-underlay-plugin";
import { stepHiddenTablesExtension } from "@/blocks/step/step-fields-hidden-plugin";
import { citationNumberExtension } from "@/features/wiki/citation-number-plugin";
import { voiceAskMarkExtension } from "@/features/voice-writing/ask-mark";
import { collapsibleHeadingExtension } from "@/features/collapsible-heading/collapse-plugin";
import { t, useLocaleSubscription } from "../i18n";
import { getBlockNoteDictionary } from "./blocknote-dictionary";
import { mergeSlashMenuItems } from "./slash-menu-merge";
import { attachBelowBodyClick } from "./below-body-click";
import type { Dictionary } from "@blocknote/core";
import { openLinkInSidePeekExtension } from "./open-link-in-side-peek";
import { stepTitleAutoformatGuardExtension } from "../blocks/step/step-title-autoformat-guard";
import { stepTitleEnterExtension } from "../blocks/step/step-title-enter";
import { columnResizeExtension } from "../blocks/multi-column/column-resize";
import { dropToColumnsExtension, columnDropCursorPosition } from "../blocks/multi-column/drop-to-columns";
import { columnProtectionExtension } from "../features/table-meta/column-protection";
import { gatedMediaBlockEntries } from "../blocks/remote-content/gated-media-spec";
import { setEditorRemoteScope } from "../blocks/remote-content/store";
import { handleInlineLabelShortcut } from "@features/inline-label/shortcuts";
import { handleRepeatColorShortcut, watchLastColor } from "./repeat-color";
import { scriptStyleSpecs } from "./script-styles";
import { DefaultFormattingToolbar } from "./script-style-button";
import { applyDragGhost, primeDragGhost } from "./drag-ghost";

type SandboxEditorProps = {
  blocks?: CustomBlockEntry[];
  initialContent?: any[];
  /**
   * カスタムSideMenuコンポーネントを渡す。
   * - undefined: デフォルトのSideMenu
   * - false: SideMenuを非表示
   * - FC: カスタムSideMenuコンポーネント
   */
  sideMenu?: FC<SideMenuProps> | false;
  /**
   * カスタムFormattingToolbarコンポーネントを渡す。
   * - undefined: デフォルトのFormattingToolbar（BlockNote 既定 + 上付き・下付き）
   * - FC: カスタムFormattingToolbar
   */
  formattingToolbar?: FC<FormattingToolbarProps>;
  /** 追加のスラッシュメニューアイテム */
  extraSlashMenuItems?: SlashMenuItem[];
  /**
   * デフォルトスラッシュメニューから除外するアイテムの辞書キー（"image" 等）。
   * タイトルは表示言語で変わるため、言語に依存しないキーで指定する。
   */
  excludeDefaultSlashKeys?: string[];
  /**
   * スラッシュメニューのグループの並び（先頭から）。BlockNote の辞書（言語ごとのグループ名の
   * 出どころ）を受け取ってグループ名の配列を返す。挙げていないグループは現れた順で後ろに続く。
   * 指定が無ければ、既定の項目のグループ → 追加の項目のグループ の現れた順
   */
  slashMenuGroupOrder?: (dict: Dictionary["slash_menu"]) => string[];
  /**
   * エディタインスタンスを外部に公開するコールバック（useEffect で呼ぶ＝描画後）。
   * 受け手は setState や DOM リスナー登録まで行うので、描画前には走らせられない。
   * 「いま画面にあるのはどれか」を非同期処理から見たい場合は liveEditorRef を使う。
   */
  onEditorReady?: (editor: any) => void;
  /**
   * いま画面にあるエディタインスタンスを入れる ref（無ければ null）。
   * onEditorReady より早く、コミット中（useLayoutEffect）に差し替える。
   */
  liveEditorRef?: MutableRefObject<any>;
  /** エディタの内容が変更されたときのコールバック */
  onChange?: () => void;
  /** メディアファイルアップロードハンドラ（File → URL を返す） */
  uploadFile?: (file: File) => Promise<string>;
  /** 保存された URL を表示用 URL に変換する（local-media:// → blob: 等） */
  resolveFileUrl?: (url: string) => Promise<string>;
  /** @ 参照リンクで選択されたときのコールバック */
  onMentionSelect?: (sourceBlockId: string, suggestion: import("@features/block-link/mention-menu").ReferenceSuggestion) => void;
  /** @ 参照リンクの候補を取得する関数（外部から注入）。query は @ の後に入力中の文字列 */
  getMentionSuggestions?: (query: string) => import("@features/block-link/mention-menu").ReferenceSuggestion[];
  /** 読み取り専用モード（アーカイブ済みノートの閲覧などで使う） */
  editable?: boolean;
  /**
   * 外部メディアの読み込み同意をまとめる単位（blocks/remote-content/store.ts の
   * useRemoteContentScope が採番する、この本文を開いている 1 回分の値）。
   * ノートの識別子ではない —— 未保存のノートに自動保存で ID が付いても、
   * エディタが key で作り直されても、同じ本文を開いている限り変わらない。
   * blocks/remote-content のゲートがブロック描画時に読む。渡さないエディタは
   * scope が空になり、外部 URL のメディアは常にブロック側に倒れる。
   */
  remoteContentScope?: string;
  /**
   * ナレッジページ（AI が書いた出典つきのページ）か。true のとき、本文の引用「@題」を
   * References の番号（[1]）で見せる（features/wiki/citation-number-plugin.ts）。
   */
  numberedCitations?: boolean;
  /**
   * このエディタが、画面に重ねて出す枠（position: fixed で z-index を持つ枠。一覧の上の
   * サイドピークなど）の中にあるか。true のとき、body 直下へ出る浮動 UI（＋ ⠿・表のハンドル
   * ほか）をその枠より手前に出す（app.css の .gph-editor-overlaid）。渡さないと、枠の裏に
   * 回って見えなくなる。
   */
  overlaid?: boolean;
};

// サンドボックス共通エディタ
// blocks を渡すだけでカスタムブロック入りエディタが立ち上がる
/**
 * セルへの画像ファイル drop / paste をインライン画像（inlineImage）として受ける。
 * セルはブロックを持てないため、既定処理に任せると画像ブロックがテーブルの外に
 * 落ちてしまう。セル内のときだけ「素材として登録 → inlineImage を挿入」に差し替え、
 * セル外は false を返して既定の画像ブロック挿入に任せる。
 */
/**
 * ノート内の画像ブロックをセルへドラッグしたときの受け口。
 *
 * BlockNote はブロックのドラッグを `dataTransfer.setData("blocknote/html")` と
 * **NodeSelection**（ドラッグ元の blockContainer を選択）で表す — ProseMirror の
 * `view.dragging` は使わない。なので落とした時点の selection からドラッグ元ノードを
 * 読み、その中の画像を取り出す（HTML をパースすると src が blob URL に解決済みで
 * fileId が取れない）。セル外なら false を返して既定のブロック移動に任せる。
 */
/**
 * ブラウザのネイティブ画像ドラッグをセルで受ける。
 * 画像ブロックの中の img をそのまま掴むと BlockNote のブロックドラッグにならず
 * （blocknote/html が乗らない）、どの経路にも当たらずセルに入らなかった。
 * 落とした先がセルなら inline 画像として入れ、掴んだ元の画像ブロックは消す。
 */
/**
 * SideMenuController に Graphium の置き場所（見出しは 1 行目の中央・▶ のぶん左）を渡す。
 * 理由は side-menu-placement.ts。middleware は 1 回だけ作り、対象ブロックは計算のたびに
 * サイドメニューの状態から読む（floating-ui が関数を作り直しても差し替えないため）
 */
function GraphiumSideMenuController({ sideMenu }: { sideMenu: FC<SideMenuProps> }) {
  const editor = useBlockNoteEditor<any, any, any>();
  const floatingUIOptions = useMemo(
    () => ({
      useFloatingOptions: {
        middleware: [
          sideMenuPlacementMiddleware(
            editor,
            () => (editor as any).getExtension(SideMenuExtension)?.store?.state?.block,
          ),
        ],
      },
    }),
    [editor],
  );
  return <SideMenuController sideMenu={sideMenu} floatingUIOptions={floatingUIOptions as any} />;
}

function moveNativeImageIntoCell(view: any, event: DragEvent, editor: any): boolean {
  // ⠿ ハンドルのドラッグ（blocknote/html）は moveImageBlockIntoCell が先に受けるが、
  // drop 時に selection が失われて素通りすることがある。dragstart 時の記録があれば
  // こちらで受ける（cellPos が無ければ false のままなので、セル外への通常の
  // ブロック移動は従来どおり BlockNote / PM の既定処理に落ちる）
  if (event.dataTransfer?.types?.includes("blocknote/html") && !getActiveImageDrag()) return false;
  const dragged = draggedImagePayload(event);
  if (!dragged) return false;
  const cellPos = dropCellPos(view, event);
  if (cellPos === null) return false;
  const nodeType = view.state.schema.nodes.inlineImage;
  if (!nodeType) return false;
  event.preventDefault();
  clearCellDropState();
  // 掴んだ元を消す。セルの中の画像なら inline をそのまま、本文なら画像ブロックごと
  const inlineRange = dragged.inCell ? draggedInlineRange(view, dragged) : null;
  const sourceBlock = dragged.inCell ? null : draggedImageBlock(view, editor, dragged);
  const tr = view.state.tr;
  tr.insert(cellPos, nodeType.create({ fileId: dragged.fileId, name: dragged.name }));
  if (inlineRange) {
    // 挿入で位置がずれるのでマップし直す
    const from = tr.mapping.map(inlineRange.from);
    tr.delete(from, from + inlineRange.size);
  }
  view.dispatch(tr);
  if (sourceBlock) editor.removeBlocks([sourceBlock.id]);
  return true;
}

function moveImageBlockIntoCell(view: any, event: DragEvent): boolean {
  // ブロックのドラッグでなければ関与しない（ファイル drop や外部 HTML と区別する）
  if (!event.dataTransfer?.types?.includes("blocknote/html")) return false;
  // ドロップの時点では、⠿ の dragstart が張った NodeSelection が別の selection に
  // 置き換わっていることがある（実測: drop ハンドラ内では TextSelection）。
  // その場合はここでは扱えないので、dragstart 時に控えた記録
  // （moveNativeImageIntoCell が読む）に任せる
  const selection = view.state.selection;
  const dragged = (selection as any)?.node;
  if (!dragged) return false;
  let image: { url: string; name: string } | undefined;
  const pick = (node: any) => {
    if (image) return false;
    if (node.type?.name === "image" && typeof node.attrs?.url === "string" && node.attrs.url) {
      image = { url: node.attrs.url, name: String(node.attrs.name ?? "") };
      return false;
    }
    return true;
  };
  if (!pick(dragged)) {
    // dragged 自身が画像ではない: blockContainer なので中を探す
  }
  if (!image) dragged.descendants?.(pick);
  if (!image) return false;
  const cellPos = dropCellPos(view, event);
  if (cellPos === null) return false;
  const fileId = getActiveProvider().extractFileId(image.url);
  const nodeType = view.state.schema.nodes.inlineImage;
  if (!fileId || !nodeType) return false;
  event.preventDefault();
  clearCellDropState();
  // 挿入 → 元ブロック削除の順に組む（先に消すと挿入位置がずれる）
  const tr = view.state.tr;
  tr.insert(cellPos, nodeType.create({ fileId, name: image.name }));
  const from = tr.mapping.map(selection.from);
  const to = tr.mapping.map(selection.to);
  if (to > from) tr.delete(from, to);
  view.dispatch(tr);
  return true;
}

/**
 * 掴んだ画像を本文の画像ブロックとして置き直す受け口（ブロック → セルの逆）。
 * セルの中の画像を外に出した場合と、本文の画像を画像自体で掴んで動かした場合の両方。
 * セル内に落ちたときは扱わない（セル間の移動は inline のままでよい）。
 */
function moveCellImageToBlock(view: any, event: DragEvent, editor: any): boolean {
  if (!editor) return false;
  const payload = draggedImagePayload(event);
  if (!payload) return false;
  // ⠿ ハンドルで掴んだブロックの移動は BlockNote の既定に任せる
  if (!payload.inCell && event.dataTransfer?.types?.includes("blocknote/html")) return false;
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!at || isInsideTableCell(view, at.pos)) return false;
  // 落とし先のブロック（段落の途中には差し込まない）
  const $at = view.state.doc.resolve(at.pos);
  let targetBlockId: string | null = null;
  for (let d = $at.depth; d > 0; d--) {
    const node = $at.node(d);
    if (node.type.name === "blockContainer") {
      targetBlockId = node.attrs?.id ?? null;
      break;
    }
  }
  if (!targetBlockId) return false;
  const inlineRange = payload.inCell ? draggedInlineRange(view, payload) : null;
  const sourceBlock = payload.inCell ? null : draggedImageBlock(view, editor, payload);
  // 本文の画像を本文へ落としただけ（元が見つからない・落とし先が元自身）なら何もしない。
  // ここで preventDefault だけして取りこぼすと、既定処理が画像の名前を文字として挿す
  if (!payload.inCell && (!sourceBlock || sourceBlock.id === targetBlockId)) {
    if (sourceBlock) {
      event.preventDefault();
      clearCellDropState();
      return true;
    }
    return false;
  }
  event.preventDefault();
  clearCellDropState();
  // 掴んだインライン画像は挿入の前に消す。editor.insertBlocks は別トランザクション
  // なので、挿入後に古い位置で delete すると（挿入が前方のとき）ずれた範囲を消して
  // 文書を壊す。削除は inline だけでブロック構造を変えず、挿入・元ブロック削除は
  // id 参照なので、この順ならどちらも位置ずれの影響を受けない。
  // （挿入で万一つまずいても素材はライブラリに残る）
  if (inlineRange) {
    view.dispatch(view.state.tr.delete(inlineRange.from, inlineRange.from + inlineRange.size));
  }
  // 画像ブロックは editor API で足す。ProseMirror ノードを直接組むと BlockNote の
  // URL 解決（resolveFileUrl）を通らず、media-server:// のまま img に入って
  // ERR_UNKNOWN_URL_SCHEME になる
  editor.insertBlocks(
    // URL はプロバイダのスキームで組み立てる。media-server:// 決め打ちだと
    // デスクトップ（file-media://）で解決できず、画像がリンク切れになる
    [
      {
        type: "image",
        props: { url: mediaUrlForActiveProvider(payload.fileId), name: payload.name },
      },
    ],
    targetBlockId,
    "after",
  );
  if (sourceBlock) editor.removeBlocks([sourceBlock.id]);
  return true;
}

/**
 * 掴んでいる画像素材。カスタム MIME → 控えておいたドラッグ → ネイティブの順に見る。
 * デスクトップ（WKWebView）では dataTransfer のカスタム MIME が drop 側で空になり、
 * 控えた値だけが頼りになる（読めないと画像が名前の文字列に化ける）。
 */
function draggedImagePayload(event: DragEvent): ActiveImageDrag | null {
  const raw = event.dataTransfer?.getData(INLINE_IMAGE_DRAG_MIME);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { fileId?: string; name?: string; pos?: number | null };
      if (parsed.fileId) {
        return {
          fileId: parsed.fileId,
          name: parsed.name ?? "",
          pos: typeof parsed.pos === "number" ? parsed.pos : null,
          inCell: true,
        };
      }
    } catch {
      // 壊れていたら以降の手段に任せる
    }
  }
  const active = getActiveImageDrag();
  if (active) return active;
  const native = draggedImageFileId(event);
  return native ? { fileId: native.fileId, name: native.name, pos: null, inCell: false } : null;
}

/**
 * 掴んだインライン画像の位置と大きさ。
 * fileId だけで探すと、同じ素材が他のセルにもあるとき別の画像を消してしまい
 * 「複製された」ように見える（実際に起きた）。掴んだ位置での照合を優先する。
 */
function draggedInlineRange(
  view: any,
  payload: ActiveImageDrag,
): { from: number; size: number } | null {
  const matches = (node: any) =>
    node?.type?.name === "inlineImage" && node.attrs?.fileId === payload.fileId;
  const pos = payload.pos;
  if (pos !== null && pos >= 0 && pos < view.state.doc.content.size) {
    const node = view.state.doc.nodeAt(pos);
    if (matches(node)) return { from: pos, size: node.nodeSize };
  }
  let found: { from: number; size: number } | null = null;
  view.state.doc.descendants((node: any, at: number) => {
    if (found) return false;
    if (matches(node)) {
      found = { from: at, size: node.nodeSize };
      return false;
    }
    return true;
  });
  return found;
}

/** 掴んだ画像ブロック。掴んだときに控えた id を優先し、素材一致の探索は最後の手段 */
function draggedImageBlock(view: any, editor: any, payload: ActiveImageDrag): { id: string } | null {
  if (payload.blockId) {
    const block = editor?.getBlock?.(payload.blockId);
    if (block?.type === "image") return { id: payload.blockId };
  }
  const pos = payload.pos;
  if (pos !== null && pos >= 0 && pos < view.state.doc.content.size) {
    const $pos = view.state.doc.resolve(pos);
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d);
      if (node.type.name === "blockContainer" && node.attrs?.id) {
        return { id: node.attrs.id };
      }
    }
  }
  return (
    editor?.document?.find?.(
      (b: any) =>
        b.type === "image" &&
        typeof b.props?.url === "string" &&
        b.props.url.endsWith(payload.fileId),
    ) ?? null
  );
}

// ドラッグゴーストの縮小は drag-ghost.ts（WebKit での置き場所の制約あり）

// ── セルへの画像ドロップの見せ方 ──
//
// ブロックのドロップは青い挿入バーが出るが、セルの中への挿入にはそれが出ない。
// 受け取るセルの矩形と挿入位置のバーを描いて、どこに入るかを示す。
//
// **ProseMirror が持つ DOM（td）には触らない。** 属性を付け外しすると
// ProseMirror の DOM 監視が反応して、ドラッグ中に状態が乱れる（表示がちらつき、
// ドロップが通ったり通らなかったりする）。表示はすべて body 直下のオーバーレイで持つ。
// dragover は毎フレーム飛んでくるので、計算は rAF で 1 フレーム 1 回に間引く。

type DropIndicator = { box: HTMLElement; caret: HTMLElement };
let dropIndicator: DropIndicator | null = null;
let indicatorRaf = 0;
let pendingPoint: { x: number; y: number; view: any } | null = null;
/** 直前に描いたセル。同じセルの間は測り直さない */
let lastIndicatorCell: HTMLElement | null = null;

function ensureIndicator(): DropIndicator {
  if (dropIndicator?.box.isConnected) return dropIndicator;
  const box = document.createElement("div");
  box.setAttribute("data-cell-drop-box", "true");
  const caret = document.createElement("div");
  caret.setAttribute("data-cell-drop-caret", "true");
  document.body.append(box, caret);
  dropIndicator = { box, caret };
  return dropIndicator;
}

function hideIndicator() {
  if (!dropIndicator) return;
  dropIndicator.box.style.display = "none";
  dropIndicator.caret.style.display = "none";
  dropIndicator.box.removeAttribute("data-pending");
}

export function clearCellDropState() {
  stopDragScroll();
  draggedImageCache = null;
  if (indicatorRaf) {
    cancelAnimationFrame(indicatorRaf);
    indicatorRaf = 0;
  }
  pendingPoint = null;
  lastIndicatorCell = null;
  hideIndicator();
}

/** 受け入れ表示を描く（rAF の中から呼ばれる） */
function drawIndicator(view: any, x: number, y: number) {
  const at = view.posAtCoords({ left: x, top: y });
  if (!at || !isInsideTableCell(view, at.pos)) {
    lastIndicatorCell = null;
    hideIndicator();
    return;
  }
  const dom = view.domAtPos(at.pos)?.node as Node | undefined;
  const el = dom?.nodeType === 1 ? (dom as HTMLElement) : (dom?.parentElement ?? null);
  const cell = el?.closest("td, th") as HTMLElement | null;
  if (!cell) {
    lastIndicatorCell = null;
    hideIndicator();
    return;
  }
  const { box, caret } = ensureIndicator();
  if (cell !== lastIndicatorCell) {
    const r = cell.getBoundingClientRect();
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    box.style.display = "block";
    lastIndicatorCell = cell;
  }
  const coords = view.coordsAtPos(at.pos);
  if (coords) {
    caret.style.left = `${coords.left - 1}px`;
    caret.style.top = `${coords.top}px`;
    caret.style.height = `${Math.max(16, coords.bottom - coords.top)}px`;
    caret.style.display = "block";
  }
}

// ── ドラッグ中の自動スクロール ──
//
// BlockNote も ProseMirror もドラッグ中のスクロールを持たないため、入れたいセルが
// 画面の外にあると、そこまで運べずウィンドウの外へ出てしまう。端に近づいている間だけ
// スクロールし続ける（マウスが止まると dragover が来なくなるのでタイマーで回す）。

const DRAG_SCROLL_MARGIN = 72;
const DRAG_SCROLL_SPEED = 14;
let dragScrollTimer = 0;
let dragScrollTarget: { el: HTMLElement | Window; dir: -1 | 1 } | null = null;

/** エディタを載せているスクロール領域（無ければウィンドウ） */
function scrollContainerOf(el: HTMLElement | null): HTMLElement | Window {
  let node: HTMLElement | null = el;
  while (node) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return window;
}

function stopDragScroll() {
  if (dragScrollTimer) clearInterval(dragScrollTimer);
  dragScrollTimer = 0;
  dragScrollTarget = null;
}

/**
 * 端にいる間スクロールし続ける。requestAnimationFrame ではなくタイマーで回すのは、
 * rAF が止まる環境（タブが背面、埋め込みビュー）でもドラッグ中は動かしたいため。
 */
function runDragScroll() {
  const target = dragScrollTarget;
  if (!target) {
    stopDragScroll();
    return;
  }
  const delta = DRAG_SCROLL_SPEED * target.dir;
  if (target.el instanceof Window) target.el.scrollBy(0, delta);
  else target.el.scrollTop += delta;
}

/** ポインタが上下の端にある間だけスクロールを回す */
function updateDragScroll(view: any, y: number) {
  const el = scrollContainerOf(view.dom as HTMLElement);
  const rect =
    el instanceof Window
      ? { top: 0, bottom: window.innerHeight }
      : (el as HTMLElement).getBoundingClientRect();
  let dir: -1 | 1 | 0 = 0;
  if (y < rect.top + DRAG_SCROLL_MARGIN) dir = -1;
  else if (y > rect.bottom - DRAG_SCROLL_MARGIN) dir = 1;
  if (dir === 0) {
    stopDragScroll();
    return;
  }
  dragScrollTarget = { el, dir };
  if (!dragScrollTimer) dragScrollTimer = window.setInterval(runDragScroll, 16);
}

/**
 * dragover から呼ぶ。座標だけ控えて、描画は次のフレームにまとめる。
 * rAF が動かない環境（タブが背面、埋め込みビュー）でも表示が消えないよう、
 * 一定時間フレームが来なければその場で描く。
 */
const INDICATOR_FALLBACK_MS = 40;
let lastIndicatorDrawAt = 0;

function scheduleIndicator(view: any, event: DragEvent) {
  pendingPoint = { x: event.clientX, y: event.clientY, view };
  const now = Date.now();
  if (now - lastIndicatorDrawAt > INDICATOR_FALLBACK_MS) {
    lastIndicatorDrawAt = now;
    drawIndicator(view, event.clientX, event.clientY);
    return;
  }
  if (indicatorRaf) return;
  indicatorRaf = requestAnimationFrame(() => {
    indicatorRaf = 0;
    lastIndicatorDrawAt = Date.now();
    const p = pendingPoint;
    if (p) drawIndicator(p.view, p.x, p.y);
  });
}

/** アップロード中の表示（矩形を点滅させる。バーは消す） */
function markIndicatorPending() {
  if (indicatorRaf) {
    cancelAnimationFrame(indicatorRaf);
    indicatorRaf = 0;
  }
  if (!dropIndicator || dropIndicator.box.style.display === "none") return;
  dropIndicator.caret.style.display = "none";
  dropIndicator.box.setAttribute("data-pending", "true");
}

/**
 * ブラウザのネイティブ画像ドラッグ（img 要素をそのまま掴んだ場合）から素材を特定する。
 * この経路では dataTransfer に img の src（blob URL）しか乗らないので、
 * inline-image が控えている blob URL → fileId の対応で引き直す。
 */
function draggedImageFileId(event: DragEvent): { fileId: string; name: string } | null {
  const dt = event.dataTransfer;
  if (!dt) return null;
  const html = dt.getData("text/html");
  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const img = doc.querySelector("img");
    const fileId = fileIdFromBlobUrl(img?.getAttribute("src"));
    if (fileId) return { fileId, name: img?.getAttribute("alt") ?? "" };
  }
  const uri = dt.getData("text/uri-list") || dt.getData("text/plain");
  const fileId = fileIdFromBlobUrl(uri?.trim());
  return fileId ? { fileId, name: "" } : null;
}

/** そのドラッグがセルに入れられる画像か（ファイル / 画像ブロック / セルの画像） */
function isImageDrag(view: any, event: DragEvent): boolean {
  const dt = event.dataTransfer;
  if (!dt) return false;
  // 画像自体を掴んだドラッグは types に手掛かりが出ないことがある（この判定を外すと
  // dragover で preventDefault されず、そもそも drop が発火しない）
  if (getActiveImageDrag()) return true;
  // dragover 中は file の名前が読めないため、MIME が空のファイルも受け入れ表示に含める
  // （落とした時点で画像でなければ既定処理に落ちる）
  if ([...(dt.items ?? [])].some((i) => i.kind === "file" && (i.type.startsWith("image/") || !i.type)))
    return true;
  if (dt.types?.includes("Files")) return true;
  if (dt.types?.includes(INLINE_IMAGE_DRAG_MIME)) return true;
  if (dt.types?.includes("blocknote/html")) return draggedBlockHasImage(view);
  return false;
}

/**
 * ドラッグ中のブロック（NodeSelection）が画像を含むか。
 * dragover は毎フレーム飛んでくるので、同じ選択の間は結果を使い回す。
 */
let draggedImageCache: { from: number; hasImage: boolean } | null = null;

function draggedBlockHasImage(view: any): boolean {
  const selection = view.state.selection;
  const dragged = (selection as any)?.node;
  if (!dragged) {
    draggedImageCache = null;
    return false;
  }
  const cached = draggedImageCache;
  if (cached && cached.from === selection.from) return cached.hasImage;
  let found = dragged.type?.name === "image";
  if (!found) {
    dragged.descendants?.((n: any) => {
      if (n.type?.name === "image") found = true;
      return !found;
    });
  }
  draggedImageCache = { from: selection.from, hasImage: found };
  return found;
}

/** その位置がテーブルのセルの中か */
function isInsideTableCell(view: any, pos: number): boolean {
  const $pos = view.state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const name = $pos.node(d).type.name;
    if (name === "tableCell" || name === "tableHeader") return true;
  }
  return false;
}

/** 拡張子で画像とみなすもの。Finder からのドラッグは MIME が空のことがある */
const IMAGE_FILE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/i;

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || (!file.type && IMAGE_FILE_EXT.test(file.name));
}

/** DataTransfer から画像ファイルを取り出す（files が空でも items から拾う） */
function imageFilesFrom(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const fromFiles = [...(dt.files ?? [])];
  if (fromFiles.length === 0) {
    // 一部の環境では files が空で items にだけ入る
    for (const item of dt.items ?? []) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) fromFiles.push(file);
    }
  }
  return fromFiles.filter(isImageFile);
}

/**
 * 落とした位置のセル。座標が罫線やセルの継ぎ目に乗ると posAtCoords が
 * セルの外を指すので、イベントの発生要素からも辿って補う。
 */
function dropCellPos(view: any, event: DragEvent): number | null {
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (at && isInsideTableCell(view, at.pos)) return at.pos;
  const target = event.target as HTMLElement | null;
  const cell = target?.closest?.("td, th");
  if (!cell) return null;
  // セルの中の編集可能な位置（先頭）を使う
  const inner = cell.querySelector("p, div[data-node-type]") ?? cell;
  try {
    const pos = view.posAtDOM(inner, 0);
    return isInsideTableCell(view, pos) ? pos : null;
  } catch {
    return null;
  }
}

function insertCellImagesFromFiles(
  view: any,
  dataTransfer: DataTransfer | null | undefined,
  dropEvent: DragEvent | null,
  uploadFile: ((file: File) => Promise<string>) | undefined,
): boolean {
  if (!uploadFile) return false;
  const images = imageFilesFrom(dataTransfer);
  if (!images.length) return false;
  // 位置: drop は座標から、paste は現在のキャレット
  let pos = view.state.selection.from;
  if (dropEvent) {
    const cellPos = dropCellPos(view, dropEvent);
    if (cellPos === null) return false;
    pos = cellPos;
  } else if (!isInsideTableCell(view, pos)) {
    return false;
  }
  dropEvent?.preventDefault();
  // 大きい画像はアップロードに数秒かかる。その間セルを点滅させて受け取り中だと示す
  if (dropEvent) markIndicatorPending();
  void (async () => {
    let insertAt = pos;
    for (const file of images) {
      try {
        const url = await uploadFile(file);
        const fileId = getActiveProvider().extractFileId(url);
        const nodeType = view.state.schema.nodes.inlineImage;
        if (!fileId || !nodeType || view.isDestroyed) continue;
        // アップロード中に文書が縮んでいても範囲内に収める
        const at = Math.min(insertAt, view.state.doc.content.size);
        const node = nodeType.create({ fileId, name: file.name });
        view.dispatch(view.state.tr.insert(at, node));
        insertAt = at + node.nodeSize;
      } catch (e) {
        // 失敗した画像だけ諦めて残りは続ける（素材未登録のまま挿さない）。
        // 黙って消えると「落としたのに入らない」と見えるので、原因は残す
        console.error("[graphium] failed to insert dropped image into cell", file.name, e);
      }
    }
    clearCellDropState();
  })();
  return true;
}

/**
 * 外部メディアゲートを被せた image / video / audio の spec（型名 → spec）。
 *
 * 標準 spec を包み直したもので、ブロック型もプロップも標準のまま。URL がローカル
 * 参照でない間は標準 render を呼ばない（＝その URL が DOM に載る経路が無い）。
 * 詳細は blocks/remote-content/gated-media-spec.ts。
 */
const gatedMediaSpecs = Object.fromEntries(
  gatedMediaBlockEntries.map((b) => [b.type, typeof b.spec === "function" ? b.spec() : b.spec]),
);

// 本文の枠の外へ出す候補の一覧・ファイルパネルの共通設定。書式ツールバー（10001）と同じ層に置き、
// 浮かせたピーク（100）の上に出す。位置の補正は既定のままで、見える範囲の測り方だけ platform で直す（fixed-floating-platform.ts）
const FIXED_MENU_Z_INDEX = 10001;
const FIXED_MENU_FLOATING_UI = {
  useFloatingOptions: { strategy: "fixed" as const, platform: fixedFloatingPlatform },
  elementProps: { style: { zIndex: FIXED_MENU_Z_INDEX } },
};

function SandboxEditorInner({
  blocks = [],
  initialContent: rawInitialContent,
  repairContent = false,
  onRepaired,
  sideMenu,
  formattingToolbar,
  extraSlashMenuItems,
  excludeDefaultSlashKeys,
  slashMenuGroupOrder,
  onEditorReady,
  liveEditorRef,
  onChange,
  uploadFile,
  resolveFileUrl,
  onMentionSelect,
  getMentionSuggestions,
  editable: editableProp = true,
  remoteContentScope,
  numberedCitations = false,
  overlaid = false,
}: SandboxEditorProps & { repairContent?: boolean; onRepaired?: (replaced: number) => void }) {
  const customSpecs = Object.fromEntries(
    blocks.map((b) => [b.type, typeof b.spec === "function" ? b.spec() : b.spec])
  );

  const schema = BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      codeBlock: lightCodeBlock,
      heading: plainHeading,
      // core にあるが標準に入っていないブロック（改ページ）。登録簿の KNOWN_BLOCK_TYPES と同じ所から取る
      ...extraCoreBlockSpecs,
      ...customSpecs,
      // 外部メディアゲートは customSpecs の後に置く。ここが本文を描画する唯一の入口
      // （note-app / SidePeek / SharedLibraryView / stories はいずれも SandboxEditor を
      // 通る）なので、blocks に何を渡すかに関わらず標準メディア spec は必ず差し替わる。
      // registry.ts の customBlockEntries 側に置くと、呼び出し側が独自の配列を渡した
      // ときに取りこぼす。
      ...gatedMediaSpecs,
    } as any,
    // インライン数式（$...$）を本文中の要素として持てるようにする。
    // 未登録のまま保存済みノートを開くと BlockNote が未知 inline で throw するため、
    // エディタを作る全経路でこの spec を混ぜること。
    inlineContentSpecs: {
      ...defaultInlineContentSpecs,
      ...inlineMathSpecs,
      ...inlineImageSpecs,
    } as any,
    styleSpecs: {
      ...defaultStyleSpecs,
      ...inlineLabelStyleSpecs,
      // 上付き・下付き。読込時サニタイズ（KNOWN_STYLE_KEYS）にも登録してある
      ...scriptStyleSpecs,
    } as any,
  });

  // 保存内容からエディタを作れなかったときだけ（外側の境界が repairContent を立てる）、
  // スキーマに合わないブロックを文字だけの段落にして開く。通常の読み込みでは素通し
  // 修復はこのエディタの生成に 1 回だけ使う（エディタは初回の initialContent しか読まない）。
  // 呼び出し側には描画ごとに新しい配列を渡すもの（SidePeek）があるので、内容の参照で
  // 作り直すと描画のたびに修復をやり直してしまう
  const repairedRef = useRef<ReturnType<typeof repairBlocksForSchema> | null>(null);
  if (repairContent && !repairedRef.current && rawInitialContent?.length) {
    repairedRef.current = repairBlocksForSchema(schema, rawInitialContent);
  }
  const repaired = repairContent ? repairedRef.current : null;
  const initialContent = repaired ? repaired.blocks : rawInitialContent;
  // 本文の編集で修復した内容が保存されないよう、読み取り専用で開く
  // （文字だけにした部分は元に戻せない。元の本文が残っていれば、直った版で開き直せる）。
  // 題の変更など本文以外の保存は残るので、知らせでは「書き換えていない」とは言わない
  const editable = repaired ? false : editableProp;
  useEffect(() => {
    if (repaired) onRepaired?.(repaired.replaced);
  }, [repaired, onRepaired]);

  // BlockNote 内蔵 UI の文言をアプリの言語設定に連動させる。
  // プレースホルダはエディタ生成時に CSS ルールとして固定されるため、辞書の
  // 差し替えにはエディタの作り直しが必要。deps の locale 変更で再生成し、
  // そのとき編集中の内容は editorRef 経由で新しいエディタに引き継ぐ。
  const locale = useLocaleSubscription();
  const editorRef = useRef<any>(null);

  // _tiptapOptions は useCreateBlockNote の初回実行時のクロージャに固定されるため、
  // props の uploadFile を直接参照すると後から渡された関数を見られない。ref 越しに読む
  const uploadFileRef = useRef(uploadFile);
  uploadFileRef.current = uploadFile;

  const editor = useCreateBlockNote({
    schema,
    initialContent: editorRef.current
      ? (editorRef.current.document as any)
      : initialContent?.length ? (initialContent as any) : undefined,
    dictionary: getBlockNoteDictionary(locale),
    uploadFile,
    // セル内への画像 drop / paste はインライン画像として受ける（セル外は既定処理）。
    // handleDrop/handlePaste では届かない — BlockNote 自身のファイル処理が
    // handleDOMEvents 段で先にイベントを消費する。直接 props の handleDOMEvents は
    // プラグイン（BlockNote）より優先されるので、ここで先取りして true を返す
    _tiptapOptions: {
      editorProps: {
        handleDOMEvents: {
          // 画像そのものを掴んだドラッグ（img のネイティブドラッグ）を控えておく。
          // この経路は blocknote/html もカスタム MIME も乗らないことがあり、
          // デスクトップ（WKWebView）では drop 側で素材を特定できずに既定処理へ落ちる
          // ＝ 画像が名前の文字列に化ける。ドラッグ元も先も同じドキュメントなので、
          // ここで覚えておけば dataTransfer が読めなくても素材を追える
          // 画像を掴んだドラッグを控えておく。dataTransfer のカスタム MIME は
          // デスクトップ（WKWebView）だと drop 側で読めず、画像ブロックを画像自体で
          // 掴んだドラッグには PM 標準の text/plain + text/html しか乗らない（実測。
          // blocknote/html は ⠿ ハンドル経由でしか乗らない）。ドラッグ元も先も同じ
          // ドキュメントなので、ここで覚えておけば dataTransfer が読めなくても追える
          // 画像ブロックを「クリックで選択してから」でないと掴めない問題への先回り。
          // ブラウザは mousedown の時点で選択の中にいないと選択ドラッグを開始しない
          // （選択なしで画像を掴んでもドラッグ自体が始まらない — CDP で実測）。
          // 画像の上で mousedown した瞬間に NodeSelection を張っておけば、
          // そのまま動かしたときに選択ドラッグとして始まる（BlockNote のクリック
          // 選択と同じ結果になるだけなので、クリック操作への影響はない）
          mousedown: (view: any, event: any) => {
            try {
              const el = event?.target as HTMLElement | null;
              if (!el?.closest || el.tagName !== "IMG") return false;
              if (el.closest('[data-test="inline-image"]')) return false;
              const container = el.closest('[data-node-type="blockContainer"]');
              if (!container) return false;
              const blockId = container.getAttribute("data-id");
              const block = blockId ? editorRef.current?.getBlock?.(blockId) : null;
              if (block?.type !== "image") return false;
              const pos = view.posAtDOM(container, 0);
              const $pos = view.state.doc.resolve(pos);
              const before = $pos.before($pos.depth);
              const node = view.state.doc.nodeAt(before);
              if (node?.type?.name !== "blockContainer") return false;
              // すでに同じブロックが選択済みなら何もしない（余計な tr を発行しない）
              // ドラッグになったときの縮小ゴーストを先に読み込ませる（dragstart で
              // 差し替えると間に合わない。drag-ghost.ts）
              primeDragGhost((el as HTMLImageElement).src);
              const cur: any = view.state.selection;
              if (cur instanceof NodeSelection && cur.from === before) return false;
              const sel = NodeSelection.create(view.state.doc, before);
              view.dispatch(view.state.tr.setSelection(sel));
            } catch {
              // 選択の先張りは最善努力。失敗してもクリックの既定処理に任せる
            }
            return false;
          },
          // 画像ブロックのダブルクリック → 素材のサイドピークで大きく見る。
          // 1 回目のクリックで上の mousedown が選択済みにするので「選んで、開く」の流れになる。
          // 開き手が登録されたエディタ（メイン）で、素材として開ける画像のときだけ動く。
          // 開けないとき（外部 URL・索引に無い・未登録）は何もせず既定の動作に任せる。
          // 表のセル内の画像（inline-image）は自前のクリックで開くので対象外。
          // リサイズハンドル（div）は IMG ではないので拾わない（念のため明示的にも除く）
          dblclick: (_view: any, event: any) => handleImageDblclick(event, editorRef.current),
          dragstart: (view: any, event: any) => {
            setActiveImageDrag(null);
            try {
              const el = event?.target as HTMLElement | null;
              if (!el?.closest) return false;
              // セル内画像は React 側（spec.tsx の onDragStart）が記録する
              if (el.closest('[data-test="inline-image"]')) return false;
              // 掴んだ要素の blockContainer から block を引く。selection は見ない —
              // 掴んでそのままドラッグすると、dragstart 時点では NodeSelection が
              // まだ張られていないことがある（クリック確定後にしか張られない）
              const container = el.closest('[data-node-type="blockContainer"]');
              const blockId = container?.getAttribute("data-id") ?? null;
              const block = blockId ? editorRef.current?.getBlock?.(blockId) : null;
              if (block?.type !== "image" || typeof block.props?.url !== "string") return false;
              const fileId = getActiveProvider().extractFileId(block.props.url);
              if (!fileId) return false;
              setActiveImageDrag({
                fileId,
                name: String(block.props.name ?? ""),
                pos: null,
                inCell: false,
                blockId,
              });
              // 既定のゴーストは選択範囲の実寸（幅いっぱいの画像だと画面を覆う）。
              // mousedown で読み込ませておいた縮小分身に差し替える（drag-ghost.ts）
              const img = container?.querySelector?.("img");
              if (img && event.dataTransfer) {
                applyDragGhost(event.dataTransfer, (img as HTMLImageElement).src);
                try {
                  event.dataTransfer.effectAllowed = "move";
                } catch {
                  // 既定のまま続ける
                }
              }
            } catch {
              // 記録は最善努力。失敗しても既定のドラッグは邪魔しない
            }
            return false;
          },
          // 受け入れ先のセルを枠で示す（既定のドロップカーソル処理は邪魔しない）
          dragover: (view: any, event: any) => {
            if (!isImageDrag(view, event)) return false;
            // ファイルのドラッグは preventDefault しないと drop が発火しない。
            // セルの内外で出し分けると境目で挙動が変わるので、画像のドラッグなら常に呼ぶ
            event.preventDefault();
            // ノート内の画像の移動はコピー（＋カーソル）ではなく move で見せる
            if (getActiveImageDrag() && event.dataTransfer) event.dataTransfer.dropEffect = "move";
            scheduleIndicator(view, event);
            // 入れたいセルが画面の外にあっても運べるようにする
            updateDragScroll(view, event.clientY);
            return false;
          },
          dragleave: () => {
            clearCellDropState();
            return false;
          },
          dragend: () => {
            setActiveImageDrag(null);
            clearCellDropState();
            return false;
          },
          drop: (view: any, event: any) => {
            // ノート内のドラッグ（移動）を先に見て、当たらなければ外から来たファイルとして扱う。
            // 逆にすると、画像を掴んだドラッグに画像データが乗る環境（デスクトップ）で、
            // すでに素材にある画像を毎回登録し直してしまう（文字認識まで走る）
            const handled =
              moveImageBlockIntoCell(view, event) ||
              moveCellImageToBlock(view, event, editorRef.current) ||
              moveNativeImageIntoCell(view, event, editorRef.current) ||
              insertCellImagesFromFiles(view, event?.dataTransfer, event, uploadFileRef.current);
            if (!handled && isImageDrag(view, event)) {
              // 受け入れ表示（バー）を出したのに取りこぼした状態。BlockNote の既定処理に
              // 落ちるとセルの外にブロックができるので、原因を追えるよう残す
              console.warn("[graphium] image drop over a cell was not handled", {
                types: [...(event?.dataTransfer?.types ?? [])],
                files: event?.dataTransfer?.files?.length ?? 0,
              });
            }
            setActiveImageDrag(null);
            clearCellDropState();
            return handled;
          },
          paste: (view: any, event: any) => {
            const handled = insertCellImagesFromFiles(
              view,
              event?.clipboardData,
              null,
              uploadFileRef.current
            );
            // true でも PM は既定動作を止めないので、ブラウザの貼り付けを自前で止める
            if (handled) event?.preventDefault?.();
            return handled;
          },
        },
      },
    } as any,
    resolveFileUrl,
    // ブロック左右端へのドラッグで縦のドロップカーソルを出す
    // （カラム化ゾーンの判定は multi-column/drop-to-columns.ts）
    // 色と太さは既定（width: 5 / color: "#ddeeff"）を上書きする。既定の
    // 水色は白い紙の上でほぼ見えず、「どこに落ちるか」が伝わらない
    // （セル内画像のドロップ表示 [data-cell-drop-box] は forest 緑ではっきり
    //  出しているので、ブロック側だけ既定が残っている不整合でもあった）。
    // 値は要素の inline style に入るので CSS 変数で書ける（背景色として解決される）
    dropCursor: {
      width: 4,
      color: "var(--color-primary)",
      // 引用・Callout の本体の上では線を消して対象を囲む（merge-into-text-container.ts）。
      // 上下の並べ替えの線には「ここに移動」を添える（reorder-drop-label.ts）
      hooks: {
        computeDropPosition: withReorderDropLabel(withMergeDropCursor(columnDropCursorPosition)),
      },
    },
    // Tab / Shift-Tab を常にインデント操作に振る。
    // デフォルトの "prefer-navigate-ui" は FormattingToolbar / FilePanel が
    // 開いている時に Tab/Shift-Tab を非処理にして UI 側にフォーカスを移すが、
    // 箇条書きの最中にうっかり Toolbar が残っていると Shift+Tab だけが
    // 反応しなくなり「左に戻れない」体験になる。執筆中は常にインデント
    // が効くほうが直感的。
    tabBehavior: "prefer-indent",
    // 「子持ちの空 list item を Backspace」した時に、子のインデントを保つ。
    // imeConfirmEnterGuardExtension: WKWebView の IME 確定 Enter を本文でも無害化。
    // imeCompositionHealExtension: WKWebView の変換確定でネスト箇条書きが複製/空行に
    //   壊れるのを、確定の正しい結果に自己修復する。
    // touchViewportFollowExtension: 触る端末で、キーボードの裏の行を見せ、消えた ＋⠿ を戻す。
    // deleteEmptyFirstLineOnBackspaceExtension: 本文の一行目の空行を Backspace で消す
    //   （前の行が無いので標準では何もしない）。
    // keepTextDeleteBesideColumnListExtension: 段組みの隣の段落で、文字の
    //   Backspace / Delete が段落を列へ移してしまう BlockNote の不具合を避ける。
    // mergeColumnAtEdgeExtension: 段の境目の Backspace / Delete で隣の段の行を寄せる
    //   （BlockNote の同じ処理は段組みの解除時などに落ちるか、行の順序を崩す）。
    // documentSearchExtension: Cmd+F のドキュメント内検索ハイライト（decoration）。
    // サイドメニュー（+ / ⠿）が反応する範囲。BlockNote 0.56 からの既定はエディタ要素の上だけ
    // （hoverMargin: 0）だが、Graphium は本文の左に広い余白があり、そこからハンドルを掴む
    // 使い方が定着しているので、0.55 までの既定（左右 250px）を保つ
    sideMenu: { hoverMargin: 250 },
    extensions: [
      // コードブロック・数式のシンタックスハイライト（min-light）
      graphiumSyntaxHighlighter,
      imeConfirmEnterGuardExtension,
      imeCompositionHealExtension,
      touchViewportFollowExtension(),
      preserveChildIndentOnBackspaceExtension,
      deleteEmptyFirstLineOnBackspaceExtension,
      keepTextDeleteBesideColumnListExtension,
      mergeColumnAtEdgeExtension,
      documentSearchExtension,
      // マウスが乗っているブロックの下の淡い塗り（装飾で付ける。<style> の差し替えは WebKit で重い）
      blockUnderlayExtension,
      // ステップの欄に出した表を隠す（装飾で付ける。文書は変えない）
      stepHiddenTablesExtension,
      // ナレッジページの引用を番号で見せる（見た目は入れ物の data-numbered-citations で切り替え）
      citationNumberExtension,
      // 声で書く: チャットへ移した文の元の場所に出す目印（文書には入らない）
      voiceAskMarkExtension(),
      // 見出しの折りたたみ。ラベルは getter で遅らせる（拡張はエディタ生成時に
      // 1 度しか作られないので、即時評価すると言語切り替えに追従しない）。
      collapsibleHeadingExtension({
        get collapse() { return t("editor.collapseHeading"); },
        get expand() { return t("editor.expandHeading"); },
      }),
      openLinkInSidePeekExtension,
      // step タイトルで「1. 」等がリスト等へのブロック変換を起こし、カードが
      // 消えるのを防ぐ（step-title-autoformat-guard.ts 参照）
      stepTitleAutoformatGuardExtension,
      // step タイトルでの Enter を「カードの外に兄弟を作る」でなく
      // 「先頭の子ブロックへ入る」にする（step-title-enter.ts 参照）
      stepTitleEnterExtension,
      // カラム境界ドラッグでの幅リサイズ（multi-column/column-resize.ts 参照）
      columnResizeExtension,
      // ブロックの左右端へのドロップでカラム生成（multi-column/drop-to-columns.ts 参照）
      dropToColumnsExtension(),
      // 表の列の保護（保護した列・計算が書いたセルの書き換えを止める。column-protection.ts 参照）
      columnProtectionExtension(),
      // 複数行のブロックを引用・Callout の中へ貼り付け・ドロップで入れる
      // （merge-into-text-container.ts 参照）。カラム化の判定より後ろに置く
      mergeIntoTextContainerExtension(),
      // 引用・Callout の中の Enter を改行にし、最後の空行の Enter で外へ出る
      // （enter-in-text-container.ts 参照）
      enterInTextContainerExtension(),
      // 表の端の Tab / Enter で行を足す・表から出る（table-end-keys.ts 参照）
      tableEndKeysExtension(),
      // 選択肢の一覧が開いている間の ↑ ↓ Enter Esc（table-meta/select-cell-keys.ts 参照）
      selectCellKeysExtension(),
      // 画像・動画・ファイルを本体で掴めるようにする（media-body-drag.ts 参照）
      mediaBodyDragExtension(),
    ],
  }, [locale]);

  // 言語切替での再生成時に内容を引き継げるよう、最新のエディタを保持する
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // ⠿ ハンドル（サイドメニュー）のドラッグを控える。
  // ハンドルはエディタ DOM の外にあり、PM の handleDOMEvents.dragstart では拾えない。
  // window のバブル段階なら、BlockNote が dataTransfer（blocknote/html）と
  // NodeSelection を設定し終えた後に観測できる。ドロップの時点では selection が
  // 別のものに置き換わっていることがある（実測）ので、ここで素材を控えておき、
  // drop 側（moveNativeImageIntoCell）は記録から処理する
  useEffect(() => {
    const onWindowDragStart = (event: DragEvent) => {
      try {
        if (!event.dataTransfer?.types?.includes("blocknote/html")) return;
        if (getActiveImageDrag()) return; // エディタ内の dragstart で記録済み
        const view = (editorRef.current as any)?._tiptapEditor?.view;
        const sel: any = view?.state?.selection;
        const dragged = sel?.node;
        if (!dragged) return;
        let imageNode: any = dragged.type?.name === "image" ? dragged : null;
        if (!imageNode) {
          dragged.descendants?.((n: any) => {
            if (imageNode) return false;
            if (n.type?.name === "image") imageNode = n;
            return !imageNode;
          });
        }
        if (!imageNode || typeof imageNode.attrs?.url !== "string" || !imageNode.attrs.url) return;
        const fileId = getActiveProvider().extractFileId(imageNode.attrs.url);
        if (!fileId) return;
        setActiveImageDrag({
          fileId,
          name: String(imageNode.attrs.name ?? ""),
          pos: null,
          inCell: false,
          blockId: dragged.attrs?.id ?? null,
        });
      } catch {
        // 記録は最善努力。失敗しても既定のドラッグは邪魔しない
      }
    };
    window.addEventListener("dragstart", onWindowDragStart, false);
    return () => window.removeEventListener("dragstart", onWindowDragStart, false);
  }, []);

  // 外部メディアゲートの scope をエディタに刻む。
  // ブロックの render は editor しか受け取らないので、同意の単位（scope）は
  // インスタンスに載せて運ぶ。effect ではなくレンダー本体で代入するのは、
  // effect は最初のブロック描画より後に走り、その 1 回を取りこぼすため。
  setEditorRemoteScope(editor, remoteContentScope);

  // いま画面にあるインスタンスを、作り直しのコミット中に公開する。
  //
  // このエディタは言語の切り替えで作り直される（useCreateBlockNote の依存が locale）。
  // 下の onEditorReady は passive effect なので、そのコミットの直後・effect が走る前の
  // 一瞬だけ、受け手の ref は捨てられた前のインスタンスを指したままになる。その隙に
  // 解決した非同期処理（外部画像のローカル取り込み）が書き戻すと、getBlock も
  // updateBlock も成功するのに、誰も見ていない document に書いて消える。
  // useLayoutEffect はコミットの中で走るので、その隙が無い。
  //
  // onEditorReady 自体をここへ移さないのは、あれが「エディタが用意できた」の共有の口で、
  // 受け手（note-app / SidePeek）が setState やリスナーの貼り直しまで積んでいるため。
  // 描画前に走らせるとエディタを作るたびに同期の再レンダーを挟むことになる。
  // 書き戻し先の判定に要るのは ref の差し替え 1 行なので、そこだけ先に走らせる。
  useLayoutEffect(() => {
    if (!liveEditorRef) return;
    liveEditorRef.current = editor;
    return () => {
      // 作り直しは「前のツリーの後始末 → 新しいツリーの layout effect」の順なので、
      // ここで null にしても新しい行き先が消えることはない。
      // エディタが画面から消えたときだけ null が残る（＝書き戻し先が無い）。
      if (liveEditorRef.current === editor) liveEditorRef.current = null;
    };
  }, [editor, liveEditorRef]);

  // エディタインスタンスを外部に公開
  useEffect(() => {
    onEditorReady?.(editor);
  }, [editor, onEditorReady]);

  // インラインラベル（⌘⇧I/E/P/O）と直前の色（⌘⇧H）のキーボードショートカット。
  // メイン・SidePeek どちらのエディタでも効くよう SandboxEditor で束ねる。
  // capture でブラウザ既定（Win の DevTools 等）より先に処理する。
  useEffect(() => {
    const dom: HTMLElement | undefined = (editor as any)?._tiptapEditor?.view?.dom;
    if (!dom) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (handleInlineLabelShortcut(editor, e) || handleRepeatColorShortcut(editor, e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    dom.addEventListener("keydown", onKeyDown, true);
    return () => dom.removeEventListener("keydown", onKeyDown, true);
  }, [editor]);

  // 色メニューで選んだ色を「直前の色」として覚える（⌘⇧H が付ける色）
  useEffect(() => watchLastColor(editor), [editor]);

  // 本文より下の余白を押したら末尾に書き始められる（読み取り専用では何もしない。中で見る）
  useEffect(() => attachBelowBodyClick(editor), [editor]);

  // カスタムSideMenuを渡した場合: デフォルトを無効にして手動レンダリング
  const usesCustomSideMenu = sideMenu !== undefined && sideMenu !== false;
  const hasExtraSlash = extraSlashMenuItems && extraSlashMenuItems.length > 0;

  // スラッシュメニューのカスタム getItems
  const excludeSet = useMemo(
    () => new Set(excludeDefaultSlashKeys ?? []),
    [excludeDefaultSlashKeys],
  );
  // デフォルトアイテムを1回だけ取得（毎回呼ぶと蓄積する問題を防ぐ）
  const defaultSlashItems = useMemo(() => {
    // 改ページは既定の項目に含まれない（スキーマに足したときだけ使える別の関数）
    let items = [...getDefaultReactSlashMenuItems(editor as any), ...getPageBreakReactSlashMenuItems(editor as any)];
    if (excludeSet.size > 0) {
      // 既定アイテムは辞書キー（"image" 等）を持つ。タイトルは言語で変わるので
      // キーで除外する
      items = items.filter((item: any) => !excludeSet.has(item.key));
    }
    return items;
  }, [editor, excludeSet]);
  // extra + default を結合する（title + group で重複除去し、グループ単位にまとめる。
  // 結合は base/slash-menu-merge の純関数）。グループの並びは slashMenuGroupOrder が決め、
  // 挙げていないグループは現れた順で後ろに続く。同じグループの項目を隣接させるのは、
  // BlockNote がグループの切り替わりごとに見出しを描き、離れていると見出しが重複するため
  const allSlashItems = useMemo(() => {
    if (!hasExtraSlash) return defaultSlashItems;
    const groupOrder = slashMenuGroupOrder?.(editor.dictionary.slash_menu) ?? [];
    const merged = mergeSlashMenuItems<{ title: string; group?: string }>(
      defaultSlashItems,
      extraSlashMenuItems,
      groupOrder,
    );
    return merged as unknown as typeof defaultSlashItems;
  }, [defaultSlashItems, hasExtraSlash, extraSlashMenuItems, slashMenuGroupOrder, editor]);
  const getSlashItems = useMemo(() => {
    if (!hasExtraSlash) return undefined;
    return async (query: string) => {
      // テーブルのセル内: ブロックを挿入する項目は出せない（セルはインライン専用）。
      // インラインで完結する項目（画像 → inlineImage）だけの短いメニューにする
      const inCell = (editor as any).getTextCursorPosition?.()?.block?.type === "table";
      const items = inCell ? getCellSlashMenuItems() : allSlashItems;
      if (!query) return items as any;
      // カスタムフィルタ: title と aliases のみでマッチ（group 名でのマッチを防ぐ）
      const q = query.toLowerCase();
      return items.filter((item: any) => {
        if (item.title?.toLowerCase().includes(q)) return true;
        if (item.aliases?.some((a: string) => a.toLowerCase().includes(q))) return true;
        return false;
      }) as any;
    };
  }, [hasExtraSlash, allSlashItems, editor]);

  // `#` のラベルオートコンプリートは廃止した。
  // 工程は step ブロック、テーブル / メディアのラベルはドラッグハンドルのメニューに
  // 集約し、PROV に乗らない自由タグも畳んだので、`#` から付けるものが無くなった。
  // 既存ノートに付いているラベルはデータとして残り、表示・PROV 生成・解除は従来どおり。

  // @ 参照リンクオートコンプリート
  // IME の変換中かどうか。変換中は確定済みの部分だけで候補を絞る（mentionFilterQuery）。
  // ref は getMentionItems の中で読む値、state は変換の開始・終了で getMentionItems を
  // 作り直して BlockNote に候補を取り直させるためのもの（読みのまま確定すると query の
  // 文字列は変わらないので、作り直さないと絞り込みが掛からない）。
  const mentionComposingRef = useRef(false);
  const [mentionComposing, setMentionComposing] = useState(false);
  const mentionLastCommittedRef = useRef("");
  useEffect(() => {
    let lastCompositionEndAt = 0;
    const inThisEditor = (e: Event) => {
      let dom: HTMLElement | undefined;
      try {
        dom = (editor as any).domElement;
      } catch {
        return false; // マウント前・破棄後
      }
      return !!dom && e.target instanceof Node && dom.contains(e.target);
    };
    const onStart = (e: Event) => {
      if (!inThisEditor(e)) return;
      mentionComposingRef.current = true;
      setMentionComposing(true);
    };
    const onEnd = (e: Event) => {
      if (!inThisEditor(e)) return;
      mentionComposingRef.current = false;
      lastCompositionEndAt = Date.now();
      setMentionComposing(false);
    };
    // 候補メニューの Enter / 矢印は BlockNote が本文の DOM に capture で付けたリスナーが
    // 拾う。Enter は isComposing しか見ないので、デスクトップ版（WKWebView）では
    // compositionend の直後に届く確定 Enter で、ハイライト中の候補が選ばれてメニューが
    // 閉じる。window の capture で先回りして、IME に属するキーをメニューに届けない。
    // 確定した文字は query に入るので、メニューはそのまま確定後の文字で絞り直される。
    const onKeyDown = (e: KeyboardEvent) => {
      if (!inThisEditor(e)) return;
      let shown = false;
      try {
        shown = (editor as any).getExtension(SuggestionMenuExtension)?.shown() ?? false;
      } catch {
        return;
      }
      if (!shown) return;
      const action = suggestionMenuImeKeyAction({
        key: e.key,
        composingNow: mentionComposingRef.current,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        msSinceCompositionEnd: Date.now() - lastCompositionEndAt,
      });
      if (action === "pass") return;
      // 変換中のキーは IME 自身が処理するので既定動作は止めない
      if (action === "consume") e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("compositionstart", onStart, true);
    document.addEventListener("compositionend", onEnd, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("compositionstart", onStart, true);
      document.removeEventListener("compositionend", onEnd, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [editor]);
  const getMentionItems = useCallback(
    async (query: string) => {
      const composing = mentionComposingRef.current;
      if (!composing) mentionLastCommittedRef.current = query;
      const filterQuery = mentionFilterQuery(query, composing, mentionLastCommittedRef.current);
      // 既存の候補は確定済みの文字で絞り、「新規ノートを作成」だけは変換中の文字ごと作る
      // （ダイアログの下書きに入力中の読みを渡すため）
      const fullSuggestions = getMentionSuggestions?.(query) ?? [];
      const suggestions =
        filterQuery === query
          ? fullSuggestions
          : [
              ...(getMentionSuggestions?.(filterQuery) ?? []).filter((s) => s.createTitle === undefined),
              ...fullSuggestions.filter((s) => s.createTitle !== undefined),
            ];
      const toItem = (s: any) => ({
        title: s.label,
        group: s.group,
        // 同名ノート区別用の 2 行目（shadcn の SuggestionMenu.Item が描画する）
        subtext: s.subtext,
        // 表示名のほかに打って当たる語（素材の取り込み元フォルダ）。照合に使う
        aliases: s.aliases,
        onItemClick: () => {
          const block = (editor as any).getTextCursorPosition?.()?.block;
          if (block && onMentionSelect) {
            onMentionSelect(block.id, s);
          }
        },
      });
      // createTitle を持つ候補（「新規ノートを作成」）は絞り込みを通さず
      // 常に付与する。query に IME 変換中のスペース等が紛れても脱落させないため。
      const createSuggestions = suggestions.filter((s) => s.createTitle !== undefined);
      const normalSuggestions = suggestions.filter((s) => s.createTitle === undefined);
      // 候補を作る側で絞り済み（prefiltered）のものは素通し。見出し候補などは
      // 題名＋aliases への AND 照合（語順不問）で絞る。見出しや本文で当てた候補を
      // 題名だけの照合で落とさないため、BlockNote の _filterSuggestionItems は使わない
      const matchesQuery = mentionQueryMatcher(filterQuery);
      const filtered = normalSuggestions
        .filter((s) => s.prefiltered || matchesQuery(s.label, s.aliases))
        .map(toItem);
      const createItems = createSuggestions.map(toItem);
      // `@` 直後（空クエリ）は「新しいノートを作成」を先頭＝ハイライトに出す。
      // 名前を打つ前に Enter/クリックで確定入力ダイアログへ入れるので、IME で最も確実。
      // 名前を打ち始めたら既存ノートの一致を優先し、新規作成は末尾に置く
      // （変換確定の Enter はメニューに届かないので、変換中もこの並びでよい）。
      return (query.trim().length === 0
        ? [...createItems, ...(filtered as any[])]
        : [...(filtered as any[]), ...createItems]) as any;
    },
    // mentionComposing は中で読まないが、変換の開始・終了で作り直して候補を取り直させるために入れる
    [editor, getMentionSuggestions, onMentionSelect, mentionComposing],
  );

  return (
    <BlockNoteView
      editor={editor as any}
      theme="light"
      editable={editable}
      // className は body 直下のポータルの根（.bn-root）にも付く（BlockNoteView の applyThemedRoot）。
      // 重ねて出す枠の中のエディタは、浮動 UI の重ね順の基準をここから上げる
      className={overlaid ? "gph-editor-overlaid" : undefined}
      // 空のステップの案内文（app.css の --gph-step-hint を使う規則）。表示専用で文書には入らない。
      // 言語切り替えは useLocaleSubscription の再描画で追従する
      style={{ "--gph-step-hint": JSON.stringify(t("step.emptyHint")) } as CSSProperties}
      // 引用の番号表示の切り替え（app.css の [data-numbered-citations] .gm-cite-num）
      data-numbered-citations={numberedCitations ? "" : undefined}
      // 同梱の shadcn Button は React 19 前提で ref を受け取れず、
      // テーブルハンドル / ドラッグハンドルのメニューが base-ui の anchor を
      // 掴めないまま「未配置」で描画される（blocknote-shadcn-overrides.tsx 参照）。
      shadCNComponents={blockNoteShadCNComponents}
      // ⠿ / テーブルハンドルのメニュー・「リンクを編集」の小窓・ヒント・言語の Select は
      // BlockNote 0.53 から editor.portalElement（.bn-root .bn-shadcn 付き）へ出る。
      // 既定ではその portalElement がエディタの入れ物の中（本文の枠 overflow:auto の内側）に
      // 置かれて枠で切られるので、body 直下（"body" は CSS セレクタとして解決される）へ出す。
      // 重ね順は app.css の `body > .bn-root div:has(...)` で付ける
      portalElements={{ default: "body" }}
      sideMenu={sideMenu === false ? false : usesCustomSideMenu ? false : undefined}
      // 内蔵ツールバーは常に無効化し、下で strategy:"fixed" 付きの Controller を描画する。
      // これをしないと、選択時のフォーマットツールバーが overflow:auto/hidden の
      // スクロール領域でクリップされ、サイドピーク横の右パネル等に隠れる。
      formattingToolbar={false}
      // スラッシュ・絵文字・ファイルパネルも書式ツールバーと同じく下で strategy:"fixed" 付きの
      // Controller を描画する（既定は本文の枠の中の absolute で、幅が枠を超えると右が切れる）
      slashMenu={false}
      emojiPicker={false}
      filePanel={false}
      // 内蔵のテーブルハンドルを無効化し、下で並べ替え付きのカスタムハンドルを描画する
      tableHandles={false}
      onChange={onChange}
    >
      {/* 列ハンドルメニューに 昇順 / 降順 の並べ替えを足したテーブルハンドル */}
      <TableHandlesController tableHandle={SortableTableHandle} />
      {/* 複数ブロック選択: ハイライト + フローティングツールバー */}
      <BlockSelectionManager />
      {/* ⌘D / Ctrl+D: カーソル位置のブロックを直下に複製 */}
      <DuplicateShortcut />
      {/* インラインハイライトのクリック導線（merge / parameter binding） */}
      <InlineAnchorController />
      {usesCustomSideMenu && (
        <GraphiumSideMenuController sideMenu={sideMenu as FC<SideMenuProps>} />
      )}
      {/* strategy:"fixed" でツールバーをビューポート基準に配置し、エディタの
          overflow スクロール領域でクリップされて隠れるのを防ぐ。
          formattingToolbar 未指定時（サイドピーク等）は BlockNote 既定の並びに
          上付き・下付きを足したツールバーを出す（メインエディタと同じボタンが並ぶように）。 */}
      <FormattingToolbarController
        formattingToolbar={formattingToolbar ?? DefaultFormattingToolbar}
        floatingUIOptions={{ useFloatingOptions: { strategy: "fixed", platform: fixedFloatingPlatform } }}
      />
      {/* 候補の一覧・ファイルパネルは本文の枠（overflow）の外へ出られるよう fixed で置き、
          z-index はピーク（100）より上にする。位置の補正は BlockNote 既定のまま */}
      {/* 追加項目が無いときの既定のスラッシュメニュー（BlockNote 既定と同じ。表のセルでは開かない） */}
      {!hasExtraSlash && (
        <SuggestionMenuController
          triggerCharacter="/"
          shouldOpen={(state: any) =>
            !state.selection.$from.parent.type.isInGroup("tableContent")
          }
          floatingUIOptions={FIXED_MENU_FLOATING_UI}
        />
      )}
      {hasExtraSlash && (
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={getSlashItems as any}
          floatingUIOptions={FIXED_MENU_FLOATING_UI}
          {...({} as any)}
        />
      )}
      <GridSuggestionMenuController
        triggerCharacter=":"
        columns={10}
        minQueryLength={2}
        floatingUIOptions={FIXED_MENU_FLOATING_UI}
      />
      <FilePanelController
        floatingUIOptions={{
          useFloatingOptions: { strategy: "fixed", platform: fixedFloatingPlatform },
          elementProps: { style: { zIndex: FIXED_MENU_Z_INDEX } },
        }}
      />
      {onMentionSelect && (
        <SuggestionMenuController
          triggerCharacter="@"
          floatingUIOptions={FIXED_MENU_FLOATING_UI}
          getItems={getMentionItems as any}
          // 同名ノートが並んでも React の duplicate key 警告でメニューが壊れないよう、
          // key を title ではなくインデックスにするカスタムメニューを使う。
          // 同時に item.subtext（更新日時）も描画して同名ノートを見分けられる。
          suggestionMenuComponent={MentionSuggestionMenu as any}
          {...({} as any)}
        />
      )}
    </BlockNoteView>
  );
}

// ─────────────────────────────────────────────
// 保存内容からエディタを作れなかったときの境界
//
// BlockNote は initialContent が 1 か所でもスキーマに合わないとエディタの生成で throw する。
// 受ける境界が無いとアプリ全体のエラー画面になり、再読み込みしても同じノートを開いて
// また落ちる（md の取り込みで起きた）。ここで受けて、合わないブロックだけ文字にして
// 開き直す。それでも作れないとき・別の種類のエラーは、これまでどおり外へ投げる。
// ─────────────────────────────────────────────

// ノートの切り替えでは呼び出し側が key でエディタごと作り直すので（note-app / SidePeek /
// SharedEntryBody）、この境界の修復の状態も一緒に捨てられる。内容の参照では戻さない
// （描画ごとに新しい配列を渡す呼び出し側があり、戻すと知らせが消える）。
type ContentBoundaryProps = {
  children: (repair: boolean, onRepaired: (replaced: number) => void) => ReactNode;
};
type ContentBoundaryState = { repair: boolean; replaced: number; error: unknown };

/** 描画中に受け取った例外を、外側の境界へ投げ直す */
function Rethrow({ error }: { error: unknown }): null {
  throw error;
}

class InitialContentBoundary extends Component<ContentBoundaryProps, ContentBoundaryState> {
  state: ContentBoundaryState = { repair: false, replaced: 0, error: null };

  static getDerivedStateFromError(error: unknown): Partial<ContentBoundaryState> {
    return { error };
  }

  componentDidCatch(error: unknown) {
    if (!this.state.repair && isInitialContentError(error)) {
      console.warn("[editor] 保存内容からエディタを作れなかったので、合わないブロックを文字にして開き直します:", error, (error as any)?.cause);
      this.setState({ repair: true, error: null });
    }
  }

  private onRepaired = (replaced: number) => {
    if (replaced !== this.state.replaced) this.setState({ replaced });
  };

  render() {
    const { error, repair, replaced } = this.state;
    // 修復しても作れない・別の種類のエラーは外へ（アプリ全体のエラー画面）
    if (error && (repair || !isInitialContentError(error))) return <Rethrow error={error} />;
    // componentDidCatch が修復に切り替えるまでの 1 回の描画
    if (error) return null;
    return (
      <>
        {repair && replaced > 0 && (
          <div role="status" className="mx-2 mb-2 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t("editor.repairedContent", { count: String(replaced) })}
          </div>
        )}
        {this.props.children(repair, this.onRepaired)}
      </>
    );
  }
}

export function SandboxEditor(props: SandboxEditorProps) {
  return (
    <InitialContentBoundary>
      {(repair, onRepaired) => <SandboxEditorInner {...props} repairContent={repair} onRepaired={onRepaired} />}
    </InitialContentBoundary>
  );
}
