// サイドメニュー関連コンポーネント
// NoteSideMenu, DeriveNoteMenuItem, AiAssistantMenuItem

import { peekDataTableFromBlock } from "../blocks/data-table/data";
import { DOC_TABLE_HARD_MAX_ROWS } from "../features/data-import/target";
import { useEffect, useState, type ReactNode } from "react";
import { isTextEditingTarget } from "../lib/backspace-navigation-guard";
import { sanitizeOcrText } from "../lib/ocr-text";
import {
  AddBlockButton,
  DragHandleButton,
  BlockColorsItem,
  SideMenu,
  useBlockNoteEditor,
  usePortalElement,
  useExtensionState,
  useComponentsContext,
} from "@blocknote/react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Type,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListChecks,
  ListCollapse,
  Quote,
  Code,
  ArrowRightLeft,
  Bot,
  Copy,
  FilePlus,
  Palette,
  ScanText,
  Scissors,
  StickyNote,
  Table,
  Tag,
  TextCursorInput,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useBlockAlignmentStoreOptional, type BlockAlignment } from "../features/block-alignment";
import { supportsAlignment } from "../features/block-alignment/supports-alignment";
import { useTableMetaStoreOptional } from "../features/table-meta/store";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { resolveMemoBlockLabel } from "../features/mobile-capture/block-label";
import { useAiAssistant } from "../features/ai-assistant";
import { useDuplicateBlocks } from "../features/block-duplicate";
import { blocksToMarkdown } from "../features/markdown-export/blocks-to-markdown";
import { useT, getDisplayLabelName } from "../i18n";
import { SideMenuHint } from "./side-menu-hint";
import { useLabelStore, useProvLabelsEnabled, type CoreLabel } from "../features/context-label";
import { isBlockInsideStep } from "../blocks/step/view";
import { canSplitNoteAt, getContinueInNewNoteFn, getSplitNoteFn } from "../blocks/step/step-handoff";
import { useLinkStore } from "../features/block-link/store";
import {
  useMediaInlineLabelStoreOptional,
  makeMediaEntityId,
  type MediaInlineLabelType,
} from "../features/inline-label/media-store";
import {
  useMediaOcrStoreOptional,
  runOcrForImage,
  OCR_CAPABLE_BLOCK_TYPES,
} from "../features/media-ocr";
import { ownGet } from "../lib/own-table";
import { quoteImageBlock, quoteMediaHider } from "../features/source-trust/quote-gate";

/** ⠿ メニューの項目の中身（線の印＋文字）。どの項目にも付けて、文字の頭をそろえる */
function ItemLabel({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <Icon size={14} aria-hidden style={{ flexShrink: 0 }} />
      <span>{children}</span>
    </span>
  );
}

// 派生ノート作成用のグローバルコールバック
let openLinkDropdownFn: ((params: {
  type: "prevStep" | "general";
  sourceBlockId: string;
  anchorRect: { top: number; left: number };
}) => void) | null = null;

export function setOpenLinkDropdownFn(
  fn: typeof openLinkDropdownFn,
) {
  openLinkDropdownFn = fn;
}

// ブロック紐付きメモ作成用のグローバルコールバック
// （openLinkDropdownFn と同じ流儀。note-app.tsx がダイアログ表示を担当する）
let openBlockMemoFn: ((params: {
  blockId: string;
  blockText: string;
}) => void) | null = null;

export function setOpenBlockMemoFn(fn: typeof openBlockMemoFn) {
  openBlockMemoFn = fn;
}

// 本文の表 → データ表（素材化）。実体の書き出しとブロックの差し替えはホスト（note-app）が
// 行うので、同じ流儀でグローバルコールバックにする
let tableToDataTableFn: ((blockId: string) => void) | null = null;

export function setTableToDataTableFn(fn: typeof tableToDataTableFn) {
  tableToDataTableFn = fn;
}

// データ表 → 本文の表（逆向き）。素材の行を本文に書き戻す。行が多い表を戻すと
// フリーズの原因（本文に大きな表）をそのまま再現するので、本文の表の上限
// （DOC_TABLE_HARD_MAX_ROWS）を超える表には入口を出さない
let dataTableToNoteTableFn: ((blockId: string) => void) | null = null;

export function setDataTableToNoteTableFn(fn: typeof dataTableToNoteTableFn) {
  dataTableToNoteTableFn = fn;
}

// ブロックの「配下」を収集する（スコープ選択）
// - 見出し: 同じレベル以上の見出しが出てきたら終了（後続の兄弟が範囲）
// - step コンテナ: 子ブロックがそのまま範囲（containment）
// どちらも「このまとまりの中身」を返す、という意味では同じ。
export function collectBlockScope(doc: any[], block: any): any[] {
  // step は範囲が親子関係で決まるので、文書中の位置を探す必要がない
  if (block?.type === "step") {
    return [block, ...(Array.isArray(block.children) ? block.children : [])];
  }

  const level = block.props?.level ?? 1;
  const blocks = Array.isArray(doc) ? doc : [];
  const idx = blocks.findIndex((b: any) => b.id === block.id);
  if (idx < 0) return [block];

  const scope = [blocks[idx]];
  for (let i = idx + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "heading" && (b.props?.level ?? 1) <= level) break;
    scope.push(b);
  }
  return scope;
}

// かつてここには useFixDropdownPosition という位置補正フックがあった。
// ドラッグハンドルのメニューが明後日の位置に出るのを、DOM を直接動かして
// 押し戻すものだったが、原因は「Floating UI 親の transform」ではなく、
// 同梱の shadcn Button が ref を受け取れず Radix が anchor を掴めていないこと
// だった（base/blocknote-shadcn-overrides.tsx 参照）。根本側を直したので撤去する。
//
// 復活させないこと: このフックは document 内で最初に見つかった
// [data-radix-popper-content-wrapper] を掴むため、テーブルの列ハンドルの
// メニューをサイドメニューのハンドル基準で動かしてしまう。

// DragHandle メニュー内: ここから下を新しいノートへ移す（提案・試作）。
// 受け口（setSplitNoteFn）が登録されている画面でだけ出す。アプリ本体は、まだ登録しない
function SplitNoteMenuItem() {
  const Components = useComponentsContext()!;
  const linkStore = useLinkStore();
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  const splitNoteFn = getSplitNoteFn(linkStore.noteId);
  if (!block || !splitNoteFn) return null;
  if (!canSplitNoteAt(editor.document as any[], block.id)) return null;

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => splitNoteFn(block.id)}
    >
      <ItemLabel icon={Scissors}>{t("editor.splitNote")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// DragHandle メニュー内: 派生ノート作成。ステップでは「続きを新しいノートで書く」と同じ操作にする
function DeriveNoteMenuItem() {
  const Components = useComponentsContext()!;
  const linkStore = useLinkStore();
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  const continueFn = block?.type === "step" ? getContinueInNewNoteFn(linkStore.noteId) : null;
  if (block && continueFn) {
    return (
      <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => continueFn(block.id)}>
        <ItemLabel icon={FilePlus}>{t("editor.continueInNewNote")}</ItemLabel>
      </Components.Generic.Menu.Item>
    );
  }

  // 受け口の無い画面（ナレッジ・スキルのページ等）では項目を出さない
  if (!block || !openLinkDropdownFn) return null;

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => {
        openLinkDropdownFn?.({
          type: "general",
          sourceBlockId: block.id,
          anchorRect: { top: 0, left: 0 },
        });
      }}
    >
      <ItemLabel icon={FilePlus}>{t("editor.derive")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// DragHandle メニュー内: ブロック紐付きメモ作成
// このブロックを出典（sourceNote.blockId）にしたメモの入力ダイアログを開く。
// コールバック未登録の文脈（Storybook 等）では項目自体を出さない。
function AddMemoMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block || !openBlockMemoFn) return null;

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => {
        // メニュー表示中の block は content が古い可能性があるため、
        // クリック時点の最新ブロックから表示ラベルを取り直す
        const latest = editor.getBlock(block.id) ?? block;
        openBlockMemoFn?.({ blockId: block.id, blockText: resolveMemoBlockLabel(latest) });
      }}
    >
      <ItemLabel icon={StickyNote}>{t("memo.addToBlock")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// DragHandle メニュー内: AI アシスタント（スコープ選択対応）
function AiAssistantMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  const aiAssistant = useAiAssistant();
  const tableMetaStore = useTableMetaStoreOptional();
  const ocrStore = useMediaOcrStoreOptional();

  if (!block || !aiAssistant.aiAvailable) return null;

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={async () => {
        if (block.type === "image") {
          const quotedImage = await quoteImageBlock(block, sanitizeOcrText(ocrStore?.getEntry(block.id)?.text) ?? "");
          if (quotedImage) aiAssistant.openChat({ sourceBlockIds: [block.id], quotedMarkdown: quotedImage });
          return;
        }
        // 見出し・step は「まとまり」なので配下ごと AI に渡す
        const targetBlocks: any[] =
          block.type === "heading" || block.type === "step"
            ? collectBlockScope(editor.document, block)
            : [block];
        const hideMedia = await quoteMediaHider(targetBlocks);
        if (!hideMedia) return;
        // 「表 N」の自動名は文書順で決まるので、番号付けはページ全体で行う
        const markdown = await blocksToMarkdown(editor, targetBlocks, {
          tableMeta: tableMetaStore?.getSnapshot(),
          calcWritebacks: tableMetaStore?.calcWritebacks,
          documentBlocks: editor.document,
          hideMedia,
        });
        aiAssistant.openChat({
          sourceBlockIds: targetBlocks.map((b: any) => b.id),
          quotedMarkdown: markdown,
        });
      }}
    >
      <ItemLabel icon={Bot}>{t("editor.aiAssistant")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: ブロック全体の Entity 化ラベル（案 Y-1）
//
// 「ブロック全体 = 1 概念」のラベル付与をここに集約する。テキストの一部（span）の
// Entity 化は浮上ツールバー据え置き。入口は共通だが、保存先はブロック種別で分岐する:
//   - 見出し / テーブル → labelStore（page.labels[blockId]）
//   - メディア          → mediaInlineLabelStore（page.mediaInlineLabels[blockId]）
// メディアは entity-subtype 系（インラインハイライトと同じファミリ）なので、
// labels[] のブロックラベルには変換せず mediaInlineLabels の carrier を維持する。
// ──────────────────────────────────────────────

// 色は context-label/ui.tsx の LABEL_COLORS と同値（正準のラベルピッカーに揃える）
const BLOCK_LABEL_COLORS: Record<string, string> = {
  procedure: "#5b8fb9",
  plan: "#7aa6c4",
  result: "#9b7fb8",
  material: "#4B7A52",
  tool: "#c08b3e",
  attribute: "#c08b3e",
  output: "#c26356",
};

// entity-subtype 系（テーブル / メディアのブロック全体に付与）
const ENTITY_BLOCK_LABELS: CoreLabel[] = ["material", "tool", "attribute", "output"];
// 旧方式（見出し + ラベル）で工程を書いていたノート向け。新規付与の導線は無い。
const LEGACY_HEADING_LABELS: CoreLabel[] = ["procedure", "plan", "result"];

const MEDIA_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

/**
 * ブロック種別 → 付与可能なラベルとヒント。null なら「ラベル」セクションを出さない。
 *
 * 工程は step ブロックが表すようになったので、見出しに工程ラベルを新しく
 * 付ける導線は無い。ただし旧方式で書かれたノートを直せなくなると困るので、
 * 既にラベルが付いている見出しでは従来のメニューを出す（変更・解除のため）。
 */
function resolveBlockLabelSpec(
  blockType: string,
  opts: { hasLegacyLabel: boolean },
): { labels: CoreLabel[]; hintKey: string } | null {
  if (blockType === "heading") {
    return opts.hasLegacyLabel
      ? { labels: LEGACY_HEADING_LABELS, hintKey: "editor.blockLabel.headingHint" }
      : null;
  }
  if (blockType === "table")
    return { labels: ENTITY_BLOCK_LABELS, hintKey: "editor.blockLabel.tableHint" };
  if (MEDIA_BLOCK_TYPES.has(blockType))
    return { labels: ENTITY_BLOCK_LABELS, hintKey: "editor.blockLabel.mediaHint" };
  return null;
}

function BlockLabelMenuItems() {
  const Components = useComponentsContext()!;
  // 0.56 から Menu.Root は出し先（editor の portalElement）を必須で受ける
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const provLabelsEnabled = useProvLabelsEnabled();
  const labelStore = useLabelStore();
  const mediaStore = useMediaInlineLabelStoreOptional();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block) return null;
  // 来歴ラベル機能がオフなら「ラベル ▸」サブメニューを出さない。
  if (!provLabelsEnabled) return null;
  const blockType = block.type as string;
  const isMedia = MEDIA_BLOCK_TYPES.has(blockType);
  // メディアは mediaInlineLabels、それ以外（見出し / テーブル）は labels[] を参照
  const currentLabel = isMedia
    ? mediaStore?.getLabel(block.id)?.label
    : labelStore.getLabel(block.id);

  const spec = resolveBlockLabelSpec(blockType, {
    hasLegacyLabel:
      currentLabel === "procedure" ||
      currentLabel === "plan" ||
      currentLabel === "result",
  });
  if (!spec) return null; // 段落・リスト等はテキスト選択（浮上ツールバー）経路に任せる

  // テーブル / メディアのラベルも step の中でだけ新規付与できる
  // （工程の外の Entity は束縛先の Activity が無い）。既存ラベルは外せるよう残す。
  if (!currentLabel && !isBlockInsideStep((editor as any).document ?? [], block.id)) {
    return null;
  }

  const applyLabel = (label: CoreLabel) => {
    const active = currentLabel === label;
    if (isMedia) {
      if (!mediaStore) return;
      if (active) {
        mediaStore.setLabel(block.id, null);
      } else {
        const existing = mediaStore.getLabel(block.id);
        mediaStore.setLabel(block.id, {
          label: label as MediaInlineLabelType,
          entityId:
            existing?.entityId ?? makeMediaEntityId(label as MediaInlineLabelType),
        });
      }
    } else {
      labelStore.setLabel(block.id, active ? null : label);
    }
  };

  // 「色」と同じく Generic.Menu の sub プロップでサブメニュー（flyout）にする。
  // ブロック全体の Entity 化を「ラベル ▸」の階層に畳み、トップのメニューを浅く保つ。
  return (
    <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
      <Components.Generic.Menu.Trigger sub={true}>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger={true}>
          <ItemLabel icon={Tag}>{t("editor.blockLabel")}</ItemLabel>
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub={true} className="bn-menu-dropdown">
        {spec.labels.map((label) => {
          const active = currentLabel === label;
          return (
            <Components.Generic.Menu.Item
              key={label}
              className="bn-menu-item"
              onClick={() => applyLabel(label)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 9999,
                    background: BLOCK_LABEL_COLORS[label] ?? "#6b7280",
                    flex: "0 0 auto",
                  }}
                />
                <span style={{ fontWeight: active ? 700 : 400 }}>
                  {getDisplayLabelName(label)}
                </span>
                {active && <span style={{ marginLeft: 4, opacity: 0.7 }}>✓</span>}
              </span>
            </Components.Generic.Menu.Item>
          );
        })}
        <Components.Generic.Menu.Label>
          <span style={{ fontSize: 11, fontWeight: 400, opacity: 0.7 }}>{t(spec.hintKey)}</span>
        </Components.Generic.Menu.Label>
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: ブロック複製
//
// 直下に同じブロックを作る。ラベル・step 属性・内部リンク・配置・記録テーブルの
// 登録は複製先に引き継ぐ（引き継ぎ範囲の根拠は use-duplicate-blocks.ts のコメント）。
// ⌘D / Ctrl+D と同じ経路を通るので、導線が違っても結果は同じになる。
// ──────────────────────────────────────────────
export function DuplicateBlockMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const duplicate = useDuplicateBlocks();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block) return null;

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => {
        duplicate([block.id]);
      }}
    >
      <ItemLabel icon={Copy}>{t("editor.duplicate")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: ブロック削除
//
// BlockNote 標準の <RemoveBlockItem> は配布版デスクトップ（WKWebView）で
// 「押しても消えない」報告があったため、他のカスタム項目（派生 / AI）と
// 同じく明示的な onClick + editor.removeBlocks に置き換える。
// removeBlocks は段落・テーブル・メディア・唯一のブロックすべてで動作する
// （唯一のブロックは空ブロックに置換される）ことを実機で確認済み。
//
// メニューが開いている間（Radix は閉じると中身を外すので、この項目のマウント中）は
//   - 対象のブロックを複数選択と同じ色で塗る。メニューは対象の下に被さって開くので、
//     どのブロックが消えるのか（親か子か・隣の空行か）が画面から分からなかった
//   - Backspace / Delete でも消す（⋮⋮ を押した＝ブロックを選んだ状態で消せる）。
//     消す経路は項目のクリックと同じにする（メニューを閉じる・凍結を解く処理が付いてくる）
// ──────────────────────────────────────────────
const MENU_TARGET_STYLE_ID = "drag-handle-menu-target";
const DELETE_ITEM_CLASS = "gph-delete-block-item";

export function DeleteBlockMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  const blockId: string | undefined = block?.id;

  // 対象ブロックを塗る。PM が管理する DOM に属性を書くと描き直しで消えるため、
  // 複数選択（block-selection-manager）と同じく style 要素で当てる
  useEffect(() => {
    if (!blockId) return;
    const styleEl = document.createElement("style");
    styleEl.id = MENU_TARGET_STYLE_ID;
    styleEl.textContent = `[data-id="${CSS.escape(blockId)}"][data-node-type="blockOuter"] {
  background: rgba(75, 122, 82, 0.05);
  border-radius: 4px;
}`;
    document.head.appendChild(styleEl);
    return () => styleEl.remove();
  }, [blockId]);

  // Backspace / Delete で項目を押したことにする。文字入力中（サブメニュー内の入力欄など）は触らない
  useEffect(() => {
    if (!blockId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Backspace" && e.key !== "Delete") return;
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTextEditingTarget(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      // 項目の型は ref を受けないので、開いているメニューの中から目印のクラスで引く
      document.querySelector<HTMLElement>(`[role="menu"] .${DELETE_ITEM_CLASS}`)?.click();
    };
    // キャプチャで先に取る（メニューの型ごとの先頭一致や、複数選択の削除キーより前）
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [blockId]);

  if (!block) return null;

  return (
    <Components.Generic.Menu.Item
      className={`bn-menu-item ${DELETE_ITEM_CLASS}`}
      onClick={() => {
        // 消えなかったときに原因を追えるよう、失敗は握りつぶさず残す
        if (!editor.getBlock(block.id)) {
          console.warn("[side-menu] 削除対象のブロックが見つかりません", block.id);
          return;
        }
        try {
          editor.removeBlocks([block.id]);
        } catch (e) {
          console.error("[side-menu] ブロックの削除に失敗:", block.id, e);
        }
      }}
    >
      <ItemLabel icon={Trash2}>{t("common.delete")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: 配置（左 / 中央 / 右）
//
// 配置揃えはテキスト選択時の浮上ツールバーにもあるが、見出し・画像・Callout・
// テーブルなどを「選択せずに」揃えたい場面が多く、Notion 同様ブロックメニューからも
// 操作できるようにする（発見性の改善）。
//
// 保存先はブロック種別で分岐する:
//   - textAlignment プロパティを持つブロック（段落 / 見出し / 画像 / 動画 /
//     Callout）→ block.props.textAlignment（BlockNote 標準）
//   - 持たないブロック（table / audio / file）→ blockAlignmentStore（サイドストア）
//     ※ BlockNote はテーブル等に textAlignment を持たせられないため。
//        ストアが無い文脈（Storybook 等）では非対応ブロックの項目を出さない。
// ──────────────────────────────────────────────
const ALIGN_OPTIONS: {
  value: BlockAlignment;
  labelKey: string;
  Icon: typeof AlignLeft;
}[] = [
  { value: "left", labelKey: "editor.align.left", Icon: AlignLeft },
  { value: "center", labelKey: "editor.align.center", Icon: AlignCenter },
  { value: "right", labelKey: "editor.align.right", Icon: AlignRight },
];

export function AlignmentMenuItems() {
  const Components = useComponentsContext()!;
  // 0.56 から Menu.Root は出し先（editor の portalElement）を必須で受ける
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const alignStore = useBlockAlignmentStoreOptional();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block || !supportsAlignment(block.type)) return null;
  // textAlignment プロパティを持つブロックは標準プロパティで、持たないブロックは
  // サイドストアで配置を保存する。ストアが無い文脈では非対応ブロックは出さない。
  const supportsNativeAlign = Boolean(
    ownGet<any>((editor as any).schema?.blockSchema, block.type)?.propSchema?.textAlignment,
  );
  const useStore = !supportsNativeAlign;
  if (useStore && !alignStore) return null;

  const current: BlockAlignment = useStore
    ? alignStore!.getAlignment(block.id) ?? "left"
    : ((block.props as any)?.textAlignment ?? "left");

  const apply = (value: BlockAlignment) => {
    if (useStore) {
      alignStore!.setAlignment(block.id, value);
    } else {
      editor.updateBlock(block, { props: { textAlignment: value } } as any);
    }
  };

  return (
    <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
      <Components.Generic.Menu.Trigger sub={true}>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger={true}>
          <ItemLabel icon={AlignLeft}>{t("editor.align")}</ItemLabel>
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub={true} className="bn-menu-dropdown">
        {ALIGN_OPTIONS.map(({ value, labelKey, Icon }) => {
          const active = current === value;
          return (
            <Components.Generic.Menu.Item
              key={value}
              className="bn-menu-item"
              onClick={() => apply(value)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Icon size={14} />
                <span style={{ fontWeight: active ? 700 : 400 }}>{t(labelKey)}</span>
                {active && <span style={{ marginLeft: 4, opacity: 0.7 }}>✓</span>}
              </span>
            </Components.Generic.Menu.Item>
          );
        })}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: 種類を変更（Turn into）
//
// Notion の「Turn into」に相当。既存ブロックの種類を段落・見出し・各種リスト・
// トグル・引用・コードへ後から変換する。テキスト選択時の浮上ツールバーにも
// BlockTypeSelect（同等の変換）はあるが、見出しや空行を「選択せずに」ブロック単位で
// 変換したい場面が多いため、Notion 同様ブロックメニューからも操作できるようにする。
//
// 変換は BlockNote 標準の editor.updateBlock(block, { type, props }) 一発。content を
// 渡さないので本文（インラインテキスト）は保持される。
//
// 出すのはテキスト系ブロックのときだけ。メディア（image/video/audio/file/pdf）・
// table・pageBreak は種類変換で本文が壊れる/意味を成さないため対象外。
// ──────────────────────────────────────────────

// Turn into メニューを出す「変換元」ブロック種別。
const TURN_INTO_SOURCE_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "codeBlock",
]);

// 変換候補（Notion 準拠の並び）。
//   - props は変換先が要求するもののみ（見出しの level）。
//   - match は「現在このタイプか」をチェックマーク表示 / no-op 判定に使う。
const TURN_INTO_OPTIONS: {
  labelKey: string;
  type: string;
  props?: Record<string, unknown>;
  Icon: typeof AlignLeft;
  match: (block: any) => boolean;
}[] = [
  {
    labelKey: "editor.turnIntoType.paragraph",
    type: "paragraph",
    Icon: Type,
    match: (b) => b.type === "paragraph",
  },
  {
    labelKey: "editor.turnIntoType.heading1",
    type: "heading",
    props: { level: 1 },
    Icon: Heading1,
    match: (b) => b.type === "heading" && (b.props?.level ?? 1) === 1,
  },
  {
    labelKey: "editor.turnIntoType.heading2",
    type: "heading",
    props: { level: 2 },
    Icon: Heading2,
    match: (b) => b.type === "heading" && b.props?.level === 2,
  },
  {
    labelKey: "editor.turnIntoType.heading3",
    type: "heading",
    props: { level: 3 },
    Icon: Heading3,
    match: (b) => b.type === "heading" && b.props?.level === 3,
  },
  {
    labelKey: "editor.turnIntoType.bulletList",
    type: "bulletListItem",
    Icon: List,
    match: (b) => b.type === "bulletListItem",
  },
  {
    labelKey: "editor.turnIntoType.numberedList",
    type: "numberedListItem",
    Icon: ListOrdered,
    match: (b) => b.type === "numberedListItem",
  },
  {
    labelKey: "editor.turnIntoType.checkList",
    type: "checkListItem",
    Icon: ListChecks,
    match: (b) => b.type === "checkListItem",
  },
  {
    labelKey: "editor.turnIntoType.toggleList",
    type: "toggleListItem",
    Icon: ListCollapse,
    match: (b) => b.type === "toggleListItem",
  },
  {
    labelKey: "editor.turnIntoType.quote",
    type: "quote",
    Icon: Quote,
    match: (b) => b.type === "quote",
  },
  {
    labelKey: "editor.turnIntoType.codeBlock",
    type: "codeBlock",
    Icon: Code,
    match: (b) => b.type === "codeBlock",
  },
];

export function TurnIntoMenuItems() {
  const Components = useComponentsContext()!;
  // 0.56 から Menu.Root は出し先（editor の portalElement）を必須で受ける
  const portalElement = usePortalElement();
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block) return null;
  // テキスト系ブロックのみ変換導線を出す（メディア / テーブル / 改ページは対象外）。
  if (!TURN_INTO_SOURCE_TYPES.has(block.type as string)) return null;

  const apply = (option: (typeof TURN_INTO_OPTIONS)[number]) => {
    // 既に同じ種類なら何もしない（no-op 変換で余計な変更履歴を作らない）。
    if (option.match(block)) return;
    editor.updateBlock(block, {
      type: option.type,
      props: option.props ?? {},
    } as any);
  };

  // 「配置」「ラベル」と同じく Generic.Menu の sub でサブメニュー（flyout）にする。
  return (
    <Components.Generic.Menu.Root position="right" sub={true} portalElement={portalElement}>
      <Components.Generic.Menu.Trigger sub={true}>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger={true}>
          <ItemLabel icon={ArrowRightLeft}>{t("editor.turnInto")}</ItemLabel>
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub={true} className="bn-menu-dropdown">
        {TURN_INTO_OPTIONS.map((option) => {
          const active = option.match(block);
          const { Icon } = option;
          return (
            <Components.Generic.Menu.Item
              key={option.labelKey}
              className="bn-menu-item"
              onClick={() => apply(option)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Icon size={14} />
                <span style={{ fontWeight: active ? 700 : 400 }}>{t(option.labelKey)}</span>
                {active && <span style={{ marginLeft: 4, opacity: 0.7 }}>✓</span>}
              </span>
            </Components.Generic.Menu.Item>
          );
        })}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  );
}

// ──────────────────────────────────────────────
// DragHandle メニュー内: 画像から文字を読む（端末内 OCR, LLM 不使用）
//
// 専用ブロックを設けず標準の image ブロックに対して実行する。貼り方
// （/image・ペースト・ドラッグ&ドロップ・素材ギャラリー）を問わずどの画像でも
// 後から読めるようにするため。結果は mediaOcr サイドストアに入り、ノート横断検索・
// PROV グラフ・素材ギャラリーから参照される。
// ──────────────────────────────────────────────
function ReadImageTextMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const ocrStore = useMediaOcrStoreOptional();
  const [running, setRunning] = useState(false);
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });

  if (!block || !ocrStore) return null;
  if (!OCR_CAPABLE_BLOCK_TYPES.has(block.type as string)) return null;
  const url = block.props?.url as string | undefined;
  if (!url) return null; // 画像未設定のプレースホルダには出さない

  const existing = ocrStore.getEntry(block.id);
  // mediaOcr は他人のノートからも来る。文字列でない値・巨大な値で落ちない・固まらないようにする
  const existingText = sanitizeOcrText(existing?.text) ?? "";
  const charCount = existingText ? existingText.replace(/\s/g, "").length : 0;

  const run = async () => {
    if (running) return;
    setRunning(true);
    try {
      const entry = await runOcrForImage(url);
      // 文字が取れなかった画像はエントリを残さない（検索ノイズを避ける）
      // text が空でも別の読み（検索用）があれば残す
      ocrStore.setEntry(block.id, entry.text || entry.altText ? entry : null);
    } catch (e) {
      console.warn("OCR に失敗:", e);
    } finally {
      setRunning(false);
    }
  };

  const label = running
    ? t("ocr.running")
    : charCount > 0
      ? `${t("ocr.done")}（${t("ocr.chars", { count: String(charCount) })}）`
      : t("ocr.readText");

  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => void run()}
    >
      <ItemLabel icon={ScanText}>{label}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

/**
 * 本文の表を「データ表にする」。表の中身を CSV の素材として書き出し、ブロックを
 * その素材を参照するデータ表に置き換える。行が多い表（貼り付け由来など）を、
 * 取り込み直さずに軽くするための入口。
 */
function TableToDataTableMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  if (!block || !tableToDataTableFn) return null;
  if ((block.type as string) !== "table") return null;
  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => tableToDataTableFn?.(block.id)}
    >
      <ItemLabel icon={Table}>{t("tableMeta.toDataTable")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

/**
 * データ表を「本文の表にする」。素材の行を本文の表ブロックに書き戻し、キャプションと
 * 素材への参照（再取り込み）は引き継ぐ。上限を超える表は理由を添えて押せなくする
 */
function DataTableToNoteTableMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  if (!block || !dataTableToNoteTableFn) return null;
  if ((block.type as string) !== "dataTable") return null;
  const data = peekDataTableFromBlock(block);
  const tooMany = !!data && data.rows.length > DOC_TABLE_HARD_MAX_ROWS;
  if (tooMany) {
    return (
      <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => {}}>
        <span style={{ opacity: 0.5 }} data-tooltip={t("dataTable.toNoteTableTooMany", { max: String(DOC_TABLE_HARD_MAX_ROWS) })}>
          <ItemLabel icon={Table}>{t("dataTable.toNoteTable")}</ItemLabel>
        </span>
      </Components.Generic.Menu.Item>
    );
  }
  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => dataTableToNoteTableFn?.(block.id)}
    >
      <ItemLabel icon={Table}>{t("dataTable.toNoteTable")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

/**
 * テーブルに名前（キャプション）を付ける入口。
 * 名前はどのテーブルにも付けられる — 学術文書の表キャプションと同じ位置に出て、
 * チャートから参照するときの表示名にもなる。空にすれば消える。
 */
function TableCaptionMenuItem() {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const t = useT();
  const tableMeta = useTableMetaStoreOptional();
  const block = useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  });
  if (!block || !tableMeta) return null;
  if ((block.type as string) !== "table") return null;
  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => tableMeta.requestCaptionEdit(block.id)}
    >
      <ItemLabel icon={TextCursorInput}>{t("tableMeta.menuSetCaption")}</ItemLabel>
    </Components.Generic.Menu.Item>
  );
}

export function NoteSideMenu() {
  const t = useT();
  return (
    <SideMenu>
      <SideMenuHint kind="add">
        <AddBlockButton />
      </SideMenuHint>
      <SideMenuHint kind="drag">
        <DragHandleButton>
          <TurnIntoMenuItems />
          <DuplicateBlockMenuItem />
          <DeleteBlockMenuItem />
          <BlockColorsItem>
            <ItemLabel icon={Palette}>{t("common.color")}</ItemLabel>
          </BlockColorsItem>
          <AlignmentMenuItems />
          <BlockLabelMenuItems />
          <TableCaptionMenuItem />
          <TableToDataTableMenuItem />
          <DataTableToNoteTableMenuItem />
          <ReadImageTextMenuItem />
          <AddMemoMenuItem />
          <DeriveNoteMenuItem />
          <SplitNoteMenuItem />
          <AiAssistantMenuItem />
        </DragHandleButton>
      </SideMenuHint>
    </SideMenu>
  );
}
