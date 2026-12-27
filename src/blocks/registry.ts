// カスタムブロックレジストリ
// 新しいカスタムブロックを追加するときはこのファイルに登録すれば、
// メインエディタ（NoteEditor）と SidePeek の両方で自動的に表示・編集可能になる。
//
// 過去に side-peek.tsx だけ KNOWN_BLOCK_TYPES から取りこぼし、
// Peek を開いた瞬間にカスタムブロックが除去されたまま自動保存されて
// データが壊れる不具合が起きたため、登録漏れを構造的に防ぐ目的で集約する。

import { defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../features/inline-label/styles";
import { scriptStyleSpecs } from "../base/script-styles";
import type { CustomBlockEntry } from "../base/schema";
import { extraCoreBlockSpecs } from "./core-extra";
import { pdfViewerBlock } from "./pdf-viewer";
import { bookmarkBlock } from "./bookmark";
import { calloutBlock } from "./callout";
import { stepBlock } from "./step";
import { mathBlock } from "./math";
import { chartBlock } from "./chart";
import { calcBlock } from "./calc";
import { columnListBlock, columnBlock } from "./multi-column";
import { sharedCitationBlock } from "./shared-citation";
import { dataTableBlock } from "./data-table";
import { meetingTranscriptBlock } from "./meeting-transcript";
import { mcpAppBlock } from "./mcp-app";
import { diagramBlock } from "./diagram";
import { htmlPreviewBlock } from "./html-preview";
import { pythonBlock } from "./python";
import { inkBlock } from "./ink";
import { normalizeCodeLanguage } from "../lib/code-language";
import { isPrototypeKey, ownHas, ownSet } from "../lib/own-table";
import { boundHeaderCounts, boundSpanProps, tableColumnCount } from "../lib/table-bounds";

// この配列に載せるのは「BlockNote が知らないブロック型」だけ。
// 標準型（image / video / audio）の spec 差し替えはここに置かない —— 外部メディア
// ゲートの差し替えは base/editor.tsx が schema を組む所で標準 spec に被せている
// （blocks/remote-content）。ここに混ぜると markdown.ts の変換レジストリと
// CUSTOM_BLOCK_TYPES が「標準型なのにカスタム扱い」になってしまう。
export const customBlockEntries: CustomBlockEntry[] = [
  pdfViewerBlock,
  bookmarkBlock,
  calloutBlock,
  stepBlock,
  mathBlock,
  chartBlock,
  calcBlock,
  // マルチカラムは columnList と column の 2 型セット。
  // 片方でも欠けると sanitizeBlocks がカラムを children ごと消す。
  columnListBlock,
  columnBlock,
  sharedCitationBlock,
  dataTableBlock,
  meetingTranscriptBlock,
  mcpAppBlock,
  diagramBlock,
  htmlPreviewBlock,
  pythonBlock,
  inkBlock,
];

export const CUSTOM_BLOCK_TYPES: ReadonlySet<string> = new Set(
  customBlockEntries.map((b) => b.type),
);

// BlockNote 標準ブロック型。エディタのスキーマ（base/editor.tsx）は
// defaultBlockSpecs を丸ごと注ぎ込むため、ここも同じソースから導出する。
// 手書きの列挙は BlockNote のアップグレードでデフォルト型が増えた時に
// 取りこぼす（実際に divider / toggleListItem が漏れて、/div で入れた
// 区切り線が読込サニタイズで除去→自動保存で恒久消失した）。
const DEFAULT_BLOCK_TYPES: ReadonlySet<string> = new Set(
  Object.keys(defaultBlockSpecs),
);

// core にあるが標準に入っていない型（改ページ）。エディタのスキーマにも同じ所から足している
const EXTRA_CORE_BLOCK_TYPES: ReadonlySet<string> = new Set(Object.keys(extraCoreBlockSpecs));

// 保存済みノートを読み込むときに「知っているブロック型」の集合。
// note-app.tsx / side-peek.tsx の sanitizeBlocks が、これに無いブロックを
// 除去して自動保存するため、カスタムブロックの登録漏れは即データ損失になる。
// 両ファイルで別々に組み立てると片方が取りこぼすので（実際に side-peek で
// 発生した）、ここ 1 箇所に集約する。
export const KNOWN_BLOCK_TYPES: ReadonlySet<string> = new Set([
  ...DEFAULT_BLOCK_TYPES,
  ...EXTRA_CORE_BLOCK_TYPES,
  ...CUSTOM_BLOCK_TYPES,
]);

/** 引数への展開（push(...配列)）は件数が多いと例外になるので、1 件ずつ足す */
function pushAll(out: any[], items: any[]): void {
  for (const item of items) out.push(item);
}

// 保存済みノートを読み込むときのブロックサニタイズ（note-app / SidePeek 共用）。
//
// 未知ブロック型の除去に加えて、カラム（columnList / column）の構造修復を行う。
// 修復が必要な理由: columnList は「column 2 本以上」、column は「子 1 個以上」が
// ProseMirror の content 制約で、これを破る JSON を initialContent に渡すと
// BlockNoteEditor.create が throw してノートが開けなくなる（メインエディタには
// エラーバウンダリが無いので画面全損）。型 filter だけだと「カラムの唯一の子が
// 未知型」のような version skew でこの不正構造が生まれ得る。
//
// - 未知型: ブロック自体は落とすが、children は持ち上げて温存する
//   （コンテナ型の中身まで道連れにしない。旧来は children ごと消していた）
// - 空になった column: drop
// - columnList の直下でない column: 解消して中身を持ち上げる（置けない場所にあると描画が throw する）
// - column が 1 本以下になった columnList: 解消して中身を持ち上げる
// - columnList 直下の column 以外の子: 外に持ち上げる
//
// - props の値: 文字列・数・真偽だけを残す（下の primitiveProps）。見出しの level は 1〜6 だけ。
//   文字列の欄（url・name など）は文字列だけ（下の stringProps）。表のセルの結合数と見出しの行数・列数は表の中に収まる値だけ（lib/table-bounds.ts）
// - 配列でない children・表の cells は空に、本文の null は落とす。空でない文字列でない id は外す
export function sanitizeBlocksForLoad(
  blocks: any[],
  mapContent?: (content: any) => any,
  inColumnList = false,
): any[] {
  const out: any[] = [];
  for (const raw of Array.isArray(blocks) ? blocks : []) {
    if (!raw || typeof raw.type !== "string" || !KNOWN_BLOCK_TYPES.has(raw.type)) {
      // 未知型: 子だけ持ち上げて温存
      if (raw?.children?.length) pushAll(out, sanitizeBlocksForLoad(raw.children, mapContent, inColumnList));
      continue;
    }
    let props = stringProps(raw.type, primitiveProps(raw.props));
    if (raw.type === "heading") props = headingProps(props);
    let b = props === raw.props ? raw : { ...raw, props };
    // id は空でない文字列だけを通す。オブジェクトの id は描画で throw する。数・真偽・null・"" の id は、
    // エディタが返す id でそのブロックを引けず（文字列でない id は引けない・空の id は読むたびに別の id が返る）、
    // 表の行の名前付けのように id で書き戻す処理が保存のたびに投げる。外せば BlockNote が振り直す。
    // "constructor" などの id は、id で引く控えから別物が返るので同じに扱う
    if (b.id !== undefined && (typeof b.id !== "string" || b.id === "" || isPrototypeKey(b.id))) {
      const { id: _broken, ...rest } = b;
      b = rest;
    }
    const children = Array.isArray(b.children)
      ? (b.children.length ? sanitizeBlocksForLoad(b.children, mapContent, b.type === "columnList") : b.children)
      : b.children === undefined || b.children === null ? b.children : [];
    // 本文の null は mapContent（inline の型を読む）と描画の前に落とす
    const source = Array.isArray(b.content) && b.content.some((c: any) => c === null)
      ? b.content.filter((c: any) => c !== null)
      : b.content;

    if (b.type === "column") {
      // 空カラムは PM content 制約（blockContainer+）違反 → drop
      if (!children || children.length === 0) continue;
      if (inColumnList) out.push({ ...b, children });
      else pushAll(out, children);
      continue;
    }
    if (b.type === "columnList") {
      const cols = (children ?? []).filter((c: any) => c.type === "column");
      const strays = (children ?? []).filter((c: any) => c.type !== "column");
      if (cols.length >= 2) {
        out.push({ ...b, children: cols });
      } else if (cols.length === 1) {
        // 単一カラムは columnList ごと解消して中身を持ち上げる
        pushAll(out, cols[0].children ?? []);
      }
      // column 以外の子（不正構造）は外に持ち上げて温存
      pushAll(out, strays);
      continue;
    }
    out.push({
      ...b,
      // コードブロックの言語名が BlockNote の表に無いと描画で throw してノートが
      // 開けなくなる（MCP の create_note が ```bash をそのまま入れていた）。
      // 描ける名前へ読み替える。保存済みのノートもここで救う。
      ...(b.type === "codeBlock" && b.props?.language !== normalizeCodeLanguage(b.props?.language)
        ? { props: { ...b.props, language: normalizeCodeLanguage(b.props?.language) } }
        : {}),
      // 未知 style の除去（下記）は BlockNote の throw を防ぐ共通処理。
      // mapContent（呼び出し元ごとの inline 検査）とは独立に必ず通す。
      content: sanitizeContentStyles(mapContent ? mapContent(source) : source),
      children,
    });
  }
  return out;
}

// カスタムインラインコンテンツ（本文の途中に埋まる独自要素）の型。
// ブロックと同じ理由でここに集約する: note-app.tsx の sanitizeInlineContent が
// この集合に無い inline を除去して自動保存するため、登録漏れは即データ損失になる
// （実際に inlineMath を足したとき、ここに無いせいで本文から数式だけが消えた）。
export const CUSTOM_INLINE_TYPES: ReadonlySet<string> = new Set([
  "inlineMath",
  "inlineImage",
]);

// 保存済みノートを読み込むときに「知っているインライン型」の集合。
export const KNOWN_INLINE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "link",
  ...CUSTOM_INLINE_TYPES,
]);

// 保存済みノートを読み込むときに「知っている style キー」の集合。
// BlockNote は styleSchema に無い style キーを含むコンテンツで throw するため
// （silent drop ではなく画面全損）、未来のビルドが保存したノートを
// このビルドが開けるように、未知キーは読込時に剥がす。
// ブロック型と同じく schema の実物（defaultStyleSpecs / inlineLabelStyleSpecs /
// scriptStyleSpecs）から導出する — 手書きの列挙は style を足した時に取りこぼす。
// base/editor.tsx の styleSpecs に足した style は、ここにも必ず足すこと
// （漏れると保存 → 再読込でその書式だけが剥がされ、そのまま自動保存される）。
export const KNOWN_STYLE_KEYS: ReadonlySet<string> = new Set([
  ...Object.keys(defaultStyleSpecs),
  ...Object.keys(inlineLabelStyleSpecs),
  ...Object.keys(scriptStyleSpecs),
]);

// props に入れてよい値は文字列・数・真偽だけ。BlockNote の props が持てるのはこの 3 つで、
// どの版のアプリも配列・オブジェクトを書かない（block-props.snapshot.json の既定値も同じ）。
//
// ノートの JSON は他人が作れる（共有フォルダのノート・取り込んだファイル）ので、読み込みで
// 落として既定値に戻す。文字列を待つ描画に配列が渡ると、DOM の側で文字列になる
// （`img.src = ["https://…"]` は "https://…" を取りに行く）。「文字列か」を見ている検査
// （外部読み込みの同意など）が、それを「値が無い」と読んですり抜けられる。
function primitiveProps(props: any): any {
  if (props === undefined || props === null) return props;
  if (typeof props !== "object" || Array.isArray(props)) return {};
  let dropped = false;
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value !== null && typeof value === "object") dropped = true;
    else ownSet(kept, key, value);
  }
  return dropped ? kept : props;
}

// ブロック型ごとの「文字列の欄」の名前。ブロックの定義（propSchema）から導く
// （手書きの一覧は、欄やブロックが増えたときに取りこぼす）。最初に使うときに 1 回だけ作る
let stringPropNames: Map<string, readonly string[]> | undefined;
function stringPropNamesOf(type: string): readonly string[] {
  if (!stringPropNames) {
    stringPropNames = new Map();
    const specs: [string, any][] = [
      ...Object.entries<any>(defaultBlockSpecs),
      ...Object.entries<any>(extraCoreBlockSpecs),
      ...customBlockEntries.map((entry): [string, any] => [entry.type, entry.spec]),
    ];
    for (const [blockType, spec] of specs) {
      // 自作のブロックは「定義を作る関数」で登録している（base/editor.tsx がスキーマを組むときと同じ読み方）
      const resolved = typeof spec === "function" ? spec() : spec;
      const schema: Record<string, any> = resolved?.config?.propSchema ?? {};
      stringPropNames.set(
        blockType,
        Object.keys(schema).filter(
          (name) => typeof schema[name]?.default === "string" || schema[name]?.type === "string",
        ),
      );
    }
  }
  return stringPropNames.get(type) ?? [];
}

// 文字列の欄（url・name・caption・色・言語名など）に文字列でない値（数・真偽・null）が入っていたら、
// その欄を外す（BlockNote が既定値に戻す）。読み手は文字列として使うので（url.match・name.trim）、
// 残すと描画のあとの処理（素材の解決・来歴の生成）が投げる。文字列の値と、ほかの型の欄には触れない
function stringProps(type: string, props: any): any {
  if (!props || typeof props !== "object") return props;
  let kept: Record<string, unknown> | undefined;
  for (const name of stringPropNamesOf(type)) {
    if (!ownHas(props, name) || typeof props[name] === "string") continue;
    const next: Record<string, unknown> = kept ?? { ...props };
    delete next[name];
    kept = next;
  }
  return kept ?? props;
}

// 見出しの level はタグ名になる（`h${level}`）。1〜6 でない値は描画で throw し得るので
// 既定値に戻す。"2" のような文字列の数字は描けるので、そのまま残す
function headingProps(props: any): any {
  if (!props || props.level === undefined || /^[1-6]$/.test(String(props.level))) return props;
  const { level: _broken, ...rest } = props;
  return rest;
}

// inline ノードの styles / ネスト content から未知 style キーと、オブジェクトの値を取り除く
// （どちらも描画で throw する）。剥がすのは throw 回避のための最終手段で、識別情報は失われる
// （たとえば tableRowIdentity は次の保存で再採番される）。ほかの値には一切触れない。
function sanitizeInlineStyles(inline: any): any {
  if (!inline || typeof inline !== "object") return inline;
  let next = inline;
  // 本文の途中の独自要素（メンションなど）の props も同じに整える
  if (next.props !== undefined) {
    const props = primitiveProps(next.props);
    if (props !== next.props) next = { ...next, props };
  }
  const styles = inline.styles;
  if (styles && typeof styles === "object") {
    const entries = Object.entries(styles);
    const kept = entries.filter(
      ([key, value]) => KNOWN_STYLE_KEYS.has(key) && (value === null || typeof value !== "object"),
    );
    if (kept.length !== entries.length) next = { ...next, styles: Object.fromEntries(kept) };
  }
  if (Array.isArray(next.content)) {
    let content = next.content.map(sanitizeInlineStyles);
    // リンクの中身は文字（styled text）しか持てない。数式などの要素が入っていると
    // initialContent で throw してノートが開けなくなる（v0.173.7 までの md 取り込みが
    // `[$x$](url)` から作っていた）。中身を文字に戻して開けるようにする。
    if (next.type === "link") content = linkContentAsText(content);
    if (content.length !== next.content.length || content.some((c: any, i: number) => c !== next.content[i])) {
      next = { ...next, content };
    }
  }
  return next;
}

/** リンクの中身のうち文字でないものを、見えていた表記の文字に置き換える */
function linkContentAsText(content: any[]): any[] {
  if (content.every((c: any) => c?.type === "text")) return content;
  return content.flatMap((c: any) => {
    if (c?.type === "text") return [c];
    const text = c?.type === "inlineMath"
      ? (c.props?.latex ? `$${c.props.latex}$` : "")
      : typeof c?.text === "string" ? c.text
      : typeof c?.props?.label === "string" ? c.props.label
      : typeof c?.props?.alt === "string" ? c.props.alt
      : "";
    return text ? [{ type: "text", text, styles: c?.styles ?? {} }] : [];
  });
}

// ブロックの content（inline 配列 / テーブル content）から未知 style キーを剥がす。
// テーブルはセル内 inline の styles に永続 mark が入るため、rows/cells も再帰する。
export function sanitizeContentStyles(content: any): any {
  if (!content) return content;
  if (Array.isArray(content)) {
    const next = content.flatMap((item: any) => {
      const c = sanitizeInlineStyles(item);
      // リンクの行き先が文字列でないと、描画（行き先の検査）が throw してノートが開けなくなる。
      // 中の文字だけ残す
      if (c && typeof c === "object" && c.type === "link" && typeof c.href !== "string") {
        if (typeof c.content === "string" && c.content) return [{ type: "text", text: c.content, styles: {} }];
        return Array.isArray(c.content) ? c.content : [];
      }
      return [c];
    });
    return next.length !== content.length || next.some((c: any, i: number) => c !== content[i]) ? next : content;
  }
  if (typeof content === "object" && Array.isArray(content.rows)) {
    // セルの結合数と見出しの行数・列数は、表の中に収まる値だけを通す（lib/table-bounds.ts）。
    // 結合数の上限は、横が表の列数、縦が残りの行数
    const tableCols = tableColumnCount(content);
    const rows = content.rows.map((row: any, rowIndex: number) => {
      if (!Array.isArray(row?.cells)) {
        // 配列でない cells は、描けないうえに修復の段（repair-initial-content）も throw する。
        // 修復の段の `??` が受けるのは null と undefined だけなので、""・0・false も空の配列にする
        return row && row.cells !== undefined && row.cells !== null ? { ...row, cells: [] } : row;
      }
      const cells = row.cells.map((cell: any) => {
        if (Array.isArray(cell)) return sanitizeContentStyles(cell);
        if (cell && typeof cell === "object") {
          // props は中身の形に関係なく整える
          const inner = Array.isArray(cell.content) ? sanitizeContentStyles(cell.content) : cell.content;
          const props = boundSpanProps(primitiveProps(cell.props), tableCols, content.rows.length - rowIndex);
          if (inner === cell.content && props === cell.props) return cell;
          return {
            ...cell,
            ...(inner !== cell.content ? { content: inner } : {}),
            ...(props !== cell.props ? { props } : {}),
          };
        }
        return cell;
      });
      return cells.some((c: any, i: number) => c !== row.cells[i]) ? { ...row, cells } : row;
    });
    // 列幅は数か空。オブジェクトは描画で throw するので空にする
    const widths = content.columnWidths;
    const brokenWidths = Array.isArray(widths) && widths.some((w: any) => w !== null && typeof w === "object");
    const headed = boundHeaderCounts(content, tableCols);
    if (!brokenWidths && headed === content && rows.every((r: any, i: number) => r === content.rows[i])) return content;
    return {
      ...headed,
      rows,
      ...(brokenWidths
        ? { columnWidths: widths.map((w: any) => (w !== null && typeof w === "object" ? undefined : w)) }
        : {}),
    };
  }
  return content;
}
