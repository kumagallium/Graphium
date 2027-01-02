// テキスト選択時の FormattingToolbar に AI ボタン + インラインラベル群を追加
// メディアブロック (image/video/audio/file/pdf) の NodeSelection 時も同じツールバーで
// インラインラベルを付与する（Phase D-3-β: データ保存先のみサイドストアに分岐）

import {
  FormattingToolbar,
  getFormattingToolbarItems,
  useBlockNoteEditor,
} from "@blocknote/react";
import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { useAiAssistant } from "../features/ai-assistant";
import { useT, getDisplayLabelName } from "../i18n";
import type { FormattingToolbarProps } from "@blocknote/react";
import { LABEL_TO_STYLE } from "../features/inline-label/styles";
import {
  isSelectionInTableCell,
  toggleInlineLabelForSelection,
  getInlineLabelShortcutHint,
  getInlineLabelShortcutKeys,
} from "../features/inline-label/shortcuts";
import { isBlockInsideStep, isSelectionInsideStep, isSelectionInStepTitle } from "../blocks/step/view";
import { useProvLabelsEnabled } from "../features/context-label";
import {
  useMediaInlineLabelStoreOptional,
  makeMediaEntityId,
  type MediaInlineLabelType,
} from "../features/inline-label/media-store";
import { useMediaOcrStoreOptional, ImageOcrToolbarButton } from "../features/media-ocr";
import { useImageAnnotationStoreOptional } from "../features/image-annotations/store";
import { ImageAnnotationToolbarButton } from "../features/image-annotations/ImageAnnotationToolbarButton";
import { ImageOpenPeekButton } from "../features/asset-browser/ImageOpenPeekButton";
import { MemoToolbarButton } from "../features/asset-browser/MemoToolbarButton";
import {
  canOpenMaterialMemo,
  hasSelectionMemoOpener,
  openMaterialMemo,
  openSelectionMemo,
} from "../features/asset-browser/memo-toolbar";
import { deselectImageNode, openImagePeek, resolveImagePeekFileId } from "../blocks/image-peek";
import { canTranscribeImage } from "../features/paper-notes/image-transcribe";
import { ImageTranscribeToolbarButton } from "../features/paper-notes/ImageTranscribeToolbarButton";
import { InkRewriteToolbarButton } from "../features/ink/InkRewriteToolbarButton";
import { getActiveProvider } from "../lib/storage/registry";
import { withSafeDownloadButton } from "../base/safe-download-button";
import { withScriptStyleButtons } from "../base/script-style-button";
import { withQuickBlockTypeButtons } from "../base/quick-block-type-buttons";
import { ownGet } from "../lib/own-table";
import { withAlignableButtons } from "../base/align-button";
import { usePeekNoteId } from "../lib/peek-note-id";
import { quoteImageBlock, quoteMediaHider, quoteSelectedText } from "../features/source-trust/quote-gate";
import { sanitizeOcrText } from "../lib/ocr-text";
import { peekNoteBlockedFromAi } from "../features/source-trust/peek-note-gate";
import { blocksToMarkdown } from "../features/markdown-export/blocks-to-markdown";
import { ImageToolbarMoreMenu } from "../base/toolbar-more-menu";
import { withLocalizedPreviewButton } from "../base/file-preview-button";

type InlineLabelKey = keyof typeof LABEL_TO_STYLE;

const INLINE_LABEL_ORDER: InlineLabelKey[] = ["material", "tool", "attribute", "output"];

const INLINE_LABEL_COLOR_CLASS: Record<InlineLabelKey, string> = {
  material: "text-[var(--color-label-entity)] hover:bg-[rgba(75,122,82,0.12)]",
  tool: "text-[var(--color-label-parameter)] hover:bg-[rgba(192,139,62,0.12)]",
  attribute: "text-[#8a8a8a] hover:bg-[rgba(160,160,160,0.12)]",
  output: "text-[var(--color-label-result)] hover:bg-[rgba(194,99,86,0.12)]",
};


const MEDIA_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

/**
 * tiptap の現在の選択が NodeSelection なら、その BlockNote ブロック型を返す。
 * TextSelection（通常の文字選択）や選択なしのときは null。
 */
export function getNodeSelectionBlockType(editor: any): string | null {
  const tiptap = editor?._tiptapEditor;
  const sel = tiptap?.state?.selection;
  const node = sel?.node;
  if (!node) return null;

  // 実測では blockContainer ごと選ばれる（数式・チャート等）。
  // ノード自身がブロック本体になるケースもあるので祖先も辿る。
  if (node.type?.name === "blockContainer" && node.attrs?.id) {
    return (editor.getBlock?.(node.attrs.id)?.type as string) ?? null;
  }
  const $pos = sel.$from;
  for (let depth = $pos.depth; depth >= 0; depth--) {
    const ancestor = $pos.node(depth);
    if (ancestor?.type?.name === "blockContainer" && ancestor.attrs?.id) {
      return (editor.getBlock?.(ancestor.attrs.id)?.type as string) ?? null;
    }
  }
  return null;
}

/**
 * 選択されているのが「ツールバーに出せる操作が何も無いブロック」かどうか。
 *
 * 数式・計算・チャート・区切り線のような content: "none" のブロックは本文テキストを
 * 持たないため、書式もインラインラベルも適用対象が無く標準アイテムは全部消える。
 * 残るのは AI ボタン 1 個だが、これも選択テキストが空なので押しても無反応になる
 * （handleAiClick が即 return する）。結果として「押せないボタンがブロックに
 * 被さるだけ」になるので、ツールバーごと出さない。ブロック固有の操作は各ブロックが
 * 自前の UI に持っている（チャートは右上の「設定」、数式はクリックで編集モード）。
 *
 * ブロック型のハードコードではなくスキーマの content を見るのは、カスタムブロックが
 * 増えるたびにここへ追記する必要を無くすため（チャート専用判定だったときに数式・
 * 計算ブロックを取りこぼした）。
 *
 * メディア（image / video / audio / file / pdf）は content: "none" だが、
 * インラインラベルと画像 OCR の導線をこのツールバーに載せているので対象外。
 */
export function isToolbarlessBlockSelection(editor: any): boolean {
  const blockType = getNodeSelectionBlockType(editor);
  if (!blockType || MEDIA_BLOCK_TYPES.has(blockType)) return false;
  return ownGet<any>(editor?.schema?.blockSchema, blockType)?.content === "none";
}

/**
 * tiptap の現在の選択がメディアブロックの NodeSelection なら
 * 当該ブロック ID とメディア種別を返す。それ以外は null。
 */
function getSelectedMediaBlock(
  editor: any,
): { blockId: string; blockType: string } | null {
  const tiptap = editor?._tiptapEditor;
  if (!tiptap) return null;
  const sel = tiptap.state.selection;
  const node = sel?.node;
  if (!node) return null;

  // 1) ノード自身がメディア
  if (node.type?.name && MEDIA_BLOCK_TYPES.has(node.type.name)) {
    const $pos = sel.$from;
    for (let depth = $pos.depth; depth >= 0; depth--) {
      const ancestor = $pos.node(depth);
      if (ancestor?.type?.name === "blockContainer") {
        const id = ancestor.attrs?.id;
        if (id) return { blockId: id, blockType: node.type.name };
      }
    }
  }
  // 2) blockContainer 配下にメディアが入っている
  if (node.type?.name === "blockContainer") {
    const id = node.attrs?.id;
    let mediaType: string | null = null;
    node.descendants((d: any) => {
      if (mediaType) return false;
      if (d?.type?.name && MEDIA_BLOCK_TYPES.has(d.type.name)) {
        mediaType = d.type.name;
        return false;
      }
      return true;
    });
    if (id && mediaType) return { blockId: id, blockType: mediaType };
  }
  return null;
}

export function NoteFormattingToolbar(props: FormattingToolbarProps) {
  const editor = useBlockNoteEditor<any, any, any>();
  const aiAssistant = useAiAssistant();
  const peekNoteId = usePeekNoteId();
  const mediaStore = useMediaInlineLabelStoreOptional();
  const ocrStore = useMediaOcrStoreOptional();
  const annotationStore = useImageAnnotationStoreOptional();
  const provLabelsEnabled = useProvLabelsEnabled();
  const t = useT();
  // ツールバーは開いたまま選択だけが変わっても再レンダーされないことがある
  // （同一ブロック内で選択し直した場合など）。step 内判定・アクティブスタイルは
  // 選択に依存するので、selection の更新で再評価させる。
  const [, forceSelectionTick] = useState(0);
  useEffect(() => {
    const tiptap = (editor as any)?._tiptapEditor;
    if (!tiptap?.on) return;
    const bump = () => forceSelectionTick((x: number) => x + 1);
    tiptap.on("selectionUpdate", bump);
    return () => tiptap.off?.("selectionUpdate", bump);
  }, [editor]);
  const mediaSel = getSelectedMediaBlock(editor);
  // 画像を選んだときだけ OCR ボタンを出す。URL 未設定（アップロード前）は対象外。
  const selectedImageUrl =
    mediaSel?.blockType === "image"
      ? (editor.getBlock?.(mediaSel.blockId)?.props?.url as string | undefined)
      : undefined;

  // 素材のサイドピークで開ける画像だけボタンを出す（外部 URL・索引に無い画像・
  // 開き手の無いエディタ＝サイドピーク内や共有ノートの閲覧では null）
  const imagePeekFileId = selectedImageUrl ? resolveImagePeekFileId(editor, selectedImageUrl) : null;

  // 「テキストにする」。開き手があるエディタ（AI をつないだ普通のノートの編集）で、素材に引ける画像だけ
  // （外部 URL の画像は対象外。素材の fileId から読むため）
  const selectedImageBlock = selectedImageUrl ? editor.getBlock?.(mediaSel!.blockId) : null;
  let transcribeFileId: string | null = null;
  if (selectedImageUrl && canTranscribeImage(editor) && (editor as any).isEditable !== false) {
    try {
      transcribeFileId = getActiveProvider().extractFileId(selectedImageUrl);
    } catch {
      transcribeFileId = null;
    }
  }

  // 「メモ」ボタン。開き手が登録されているエディタ（メインのノート編集）だけ出す
  // （サイドピーク・共有ノートの閲覧・テンプレート編集では登録されないので出ない）。
  // - 文字を選んだとき: 選んだ文にメモ（ブロック紐付きのメモのダイアログ）
  // - 画像・動画・PDF を選んだとき: その素材のメモの小窓（素材に引けるものだけ）
  const selectionMemoAvailable = !mediaSel && hasSelectionMemoOpener(editor);
  const materialMemoAvailable =
    Boolean(mediaSel) && canOpenMaterialMemo(editor, editor.getBlock?.(mediaSel!.blockId));

  // 本文テキストを持たないブロック（数式・計算・チャート等）の選択では
  // ツールバーを出さない（全 hooks の後で判定する）
  if (isToolbarlessBlockSelection(editor)) return null;

  const standardItems = withAlignableButtons(
    withSafeDownloadButton(
      withLocalizedPreviewButton(withScriptStyleButtons(withQuickBlockTypeButtons(getFormattingToolbarItems(props.blockTypeSelectItems)))),
    ),
  );

  /** 画像などのブロックを引用してチャットを開く（文字の選択が無いので、⠿ メニューと同じくブロックを渡す） */
  const askAboutMedia = async (blockId: string) => {
    const block = editor.getBlock(blockId);
    if (!block || (await peekNoteBlockedFromAi(peekNoteId))) return;
    if (block.type === "image") {
      const quotedImage = await quoteImageBlock(block, sanitizeOcrText(ocrStore?.getEntry(blockId)?.text) ?? "");
      if (quotedImage) aiAssistant.openChat({ sourceBlockIds: [blockId], quotedMarkdown: quotedImage });
      return;
    }
    const hideMedia = await quoteMediaHider([block]);
    if (!hideMedia) return;
    const quotedMarkdown = await blocksToMarkdown(editor, [block], { documentBlocks: editor.document, hideMedia });
    aiAssistant.openChat({ sourceBlockIds: [blockId], quotedMarkdown });
  };

  const aiLabel = mediaSel ? t("editor.aiAssistant") : t("editor.askAi");
  const handleAiClick = async () => {
    if (mediaSel) return askAboutMedia(mediaSel.blockId);
    const selection = editor.getSelection();
    const blockIds = selection?.blocks?.map((b: any) => b.id) ?? [];
    const quoted = await quoteSelectedText(editor, peekNoteId);
    if (!quoted) return;
    aiAssistant.openChat({
      sourceBlockIds: blockIds,
      quotedMarkdown: quoted,
    });
  };

  /** テキスト選択時のラベルトグル（ショートカットと共通の経路） */
  const handleTextLabelClick = (label: InlineLabelKey) => {
    if (!toggleInlineLabelForSelection(editor, label)) {
      console.warn("[Graphium] inline label not applicable to this selection");
    }
  };

  /** メディアブロック選択時のラベルトグル（サイドストアに書き込み） */
  const handleMediaLabelClick = (label: MediaInlineLabelType, blockId: string) => {
    if (!mediaStore) return;
    const current = mediaStore.getLabel(blockId);
    if (current?.label === label) {
      mediaStore.setLabel(blockId, null);
    } else {
      mediaStore.setLabel(blockId, {
        label,
        entityId: current?.entityId ?? makeMediaEntityId(label),
      });
    }
  };

  // ラベルボタンのアクティブ状態判定
  const activeStyles = mediaSel ? {} : editor.getActiveStyles?.() ?? {};
  const mediaCurrent = mediaSel ? mediaStore?.getLabel(mediaSel.blockId) : undefined;
  // テーブルセル内ではインラインラベルボタンを出さない（構造解釈に一本化）。
  // メディアブロック選択時は別経路（サイドストア）なので対象外。
  const hideInlineLabels = !mediaSel && isSelectionInTableCell(editor);
  // ハイライトは step の「本文」でだけ付けられる（工程の外の Entity は束縛先が無い。
  // タイトルは Activity の名前なので対象外）。
  // 既にラベルが付いている選択では、外せるようにボタンを残す。
  const insideStep = mediaSel
    ? isBlockInsideStep((editor as any).document ?? [], mediaSel.blockId)
    : isSelectionInsideStep(editor) && !isSelectionInStepTitle(editor);
  const hasExistingLabel = mediaSel
    ? Boolean(mediaCurrent?.label)
    : INLINE_LABEL_ORDER.some((l) => Boolean(activeStyles[LABEL_TO_STYLE[l]]));
  const showInlineLabels =
    !hideInlineLabels && provLabelsEnabled && (insideStep || hasExistingLabel);

  return (
    <FormattingToolbar {...props}>
      {/* ラベルバー（2 行目）があるときは app.css で flex-direction: column に
          切り替わるため、標準アイテム + AI ボタンを 1 行目としてまとめる。
          gap: inherit で BlockNote 側のアイテム間隔をそのまま引き継ぐ。 */}
      <div className="flex items-center" style={{ gap: "inherit" }}>
        {/* 上付き・下付きは取り消し線の直後（サイドピークの既定ツールバーと同じ並び） */}
        {/* ダウンロードは開き方を差し替えた版（safe-download-button.tsx）。プレビューの切り替えは訳した版 */}
        {/* 画像は載せる操作が多く、並べ切ると上の文を隠し、スマホでは画面からはみ出す。よく使うものだけを
            帯に残し、標準のボタンは末尾の「…」に入れる */}
        {!selectedImageUrl && standardItems}
        {/* 画像から文字を読む / 読んだ文字を見る。画像をクリックすれば必ず目に入るので、
            ドラッグハンドルのメニューより見つけやすい主導線になる。 */}
        {ocrStore && mediaSel?.blockType === "image" && selectedImageUrl && (
          <ImageOcrToolbarButton
            key={`ocr-${mediaSel.blockId}`}
            blockId={mediaSel.blockId}
            imageUrl={selectedImageUrl}
          />
        )}
        {/* 画像に文字・矢印・四角・円を描く。ストアがある編集できるノートだけ（共有表示・読むだけでは出さない） */}
        {annotationStore &&
          (editor as any).isEditable !== false &&
          mediaSel?.blockType === "image" &&
          selectedImageUrl && (
            <ImageAnnotationToolbarButton
              key={`annotate-${mediaSel.blockId}`}
              blockId={mediaSel.blockId}
              editor={editor}
            />
          )}
        {/* 手書きの画像を書き直す（画像にしまってある線のデータがあるときだけ出る。手書きの欄に戻す） */}
        {(editor as any).isEditable !== false &&
          mediaSel?.blockType === "image" &&
          selectedImageUrl &&
          !!(editor as any).schema?.blockSpecs?.ink && (
            <InkRewriteToolbarButton
              key={`ink-rewrite-${mediaSel.blockId}`}
              editor={editor}
              blockId={mediaSel.blockId}
              url={selectedImageUrl}
            />
          )}
        {/* 横のパネル（素材のサイドピーク）で大きく見る。全画面表示や素材の情報もそこから */}
        {mediaSel?.blockType === "image" && imagePeekFileId && (
          <ImageOpenPeekButton
            key={`open-peek-${mediaSel.blockId}`}
            onOpen={() => openImagePeek(editor, imagePeekFileId)}
          />
        )}
        {/* 選んだ文にメモ / この素材のメモの小窓。素材の小窓は開けたら画像の選択を外す
            （残すと書式ツールバーが小窓の上に浮いたままになる。サイドピークのボタンと同じ） */}
        {selectionMemoAvailable && (
          <MemoToolbarButton
            key="memo-selection"
            name={t("memoAnchor.selectionName")}
            usage={t("memoAnchor.selectionUsage")}
            onOpen={() => openSelectionMemo(editor)}
            testId="selectionMemoButton"
          />
        )}
        {mediaSel && materialMemoAvailable && (
          <MemoToolbarButton
            key={`memo-material-${mediaSel.blockId}`}
            name={t("memoAnchor.materialToolbarName")}
            usage={t("memoAnchor.materialToolbarUsage")}
            onOpen={() => {
              if (openMaterialMemo(editor, mediaSel.blockId)) deselectImageNode(editor);
            }}
            testId="materialMemoButton"
          />
        )}
        {aiAssistant.aiAvailable && (
          <button
            onClick={handleAiClick}
            aria-label={aiLabel}
            data-tooltip={aiLabel}
            // サイズ・角丸は BlockNote 標準ボタン（36px 角・rounded-md）に合わせる
            className="bn-button inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-violet-100 text-violet-500 transition-colors"
            data-test="aiButton"
          >
            <Bot size={18} />
          </button>
        )}
        {mediaSel && selectedImageUrl && (
          <ImageToolbarMoreMenu key={`more-${mediaSel.blockId}`} items={standardItems}>
            {/* 手書きの画像をテキストにする（AI が読み、確かめてから画像のすぐ下に入れる。画像は畳んで残す） */}
            {transcribeFileId && (
              <ImageTranscribeToolbarButton
                editor={editor}
                source={{
                  blockId: mediaSel.blockId,
                  fileId: transcribeFileId,
                  name: String((selectedImageBlock?.props as any)?.name ?? ""),
                }}
              />
            )}
          </ImageToolbarMoreMenu>
        )}
      </div>
      {/* ラベルバー: ボタン自体を 2 行目に置き、ショートカットキーをボタン内に
          キーキャップで埋め込む。1 行目に埋め込む案は幅が +220px 膨らみ
          1280px 級の画面ではみ出したが、専用行なら幅に余裕がある。
          説明行を分けるより「押すものの中にキーが書いてある」方が結び付きも強い。
          キーキャップはモバイル（キーボードが無い）とメディア選択
          （ショートカット対象外）では出さない。 */}
      {showInlineLabels && (
        <div
          className="flex items-center gap-1 self-stretch border-t border-foreground/10 pt-1"
          data-test="inlineLabelRow"
        >
          {INLINE_LABEL_ORDER.map((label) => {
            const isActive = mediaSel
              ? mediaCurrent?.label === label
              : Boolean(activeStyles[LABEL_TO_STYLE[label]]);
            const onClick = () => {
              if (mediaSel) {
                handleMediaLabelClick(label as MediaInlineLabelType, mediaSel.blockId);
              } else {
                handleTextLabelClick(label);
              }
            };
            return (
              <button
                key={label}
                onClick={onClick}
                data-tooltip={getDisplayLabelName(label)}
                data-tooltip-usage={getInlineLabelShortcutHint(label) || undefined}
                className={[
                  "bn-button inline-flex items-center justify-center rounded transition-colors px-1.5 py-0.5 text-[11px] font-semibold",
                  INLINE_LABEL_COLOR_CLASS[label],
                  isActive ? "bg-black/5 dark:bg-white/10 ring-1 ring-current/30" : "",
                ].join(" ")}
                data-test={`inlineLabel-${label}`}
              >
                {getDisplayLabelName(label)}
                {!mediaSel && (
                  <span className="ml-1.5 hidden md:inline-flex items-center gap-0.5 font-normal">
                    {getInlineLabelShortcutKeys(label).map((k) => (
                      <kbd
                        key={k}
                        className="inline-flex min-w-[13px] justify-center rounded border border-foreground/15 bg-foreground/5 px-0.5 py-px text-[9px] leading-none text-foreground/60"
                      >
                        {k}
                      </kbd>
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </FormattingToolbar>
  );
}
