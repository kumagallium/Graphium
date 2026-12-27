// 「変更の提案」の差分エンジン（純関数・React 非依存）。仕様 §25 B。
//
// 何を比べるか:
//   - 題名と pages[0] のブロックだけ。ページが 2 枚以上あるノートは比べきれないので
//     unsupported に理由を残し、1 ページ目だけを比べる
//   - 読まないもの（＝比較から外れるもの）: sharedRef / forkedFrom / templateFrom /
//     documentProvenance / chats / noteContexts / createdAt / modifiedAt
//   - 題名は末尾の " (forked)" を 1 回だけ落として比べる（fork の既定名を差分にしない）
//   - 媒体ブロックの props.url は比べない。共有側は shared-blob: に置き換わるので必ず
//     違う値になるため。alt / caption / name などその他の props は比べる
//   - mcpApp の openGate は比べない。端末ごとの「開くまで読み込まない」印で、中身ではないため
//     （比べると、写したノートの提案で手元のパネルが全部「変更」になる）
//   - 案から受け取らない欄（proposal-block-text の LOCAL_ONLY_PROPS）は比べない。Python の結果は、
//     出た文字と読んだ表を比べる（実行し直しただけでは差分にしない。図があるときは、描き直したものを差分にする）
//   - いま使っていない設定（式から消えた変数の書き戻し先・無くなった枠の軸の名前など）は比べない。共有の写しには
//     入らないので、比べると、触っていない手元のブロックが「変更」になる
//   - 文の中の外へのリンク（http・https・mailto）は、文字が同じでも行き先が違えば変更にする
//   - 表のセルは、文字に加えてリンクの行き先と行内の画像も比べる（どちらも文字に現れないため）
//   - 行内の中身は、エディタが描く形へそろえてから読む（proposal-normalize。画面に出ない文字を取り込まないため）
//   - ページ側の注釈（labels / provLinks / knowledgeLinks / tableMeta）は 8a では見ない
//
// どう対応付けるか（ブロック）:
//   children 込みで平坦化してから、(1) id 一致 → (2) 種類 + 正規化テキスト一致 →
//   (3) 残りを追加 / 削除、の順に対応付ける。(2) があるので「段落を分割して id が
//   変わった」程度では別物にならない。並びだけ変わったものは moved。
//   columnList / column はレイアウトの器なので項目にせず、中身だけを見る。
//
// 3 者比較:
//   base（fork した時点の版）があるときは、各項目に by を付ける。
//     theirs = base から提案者だけが変えた（＝取り込み候補）
//     mine   = base から作者だけが変えた（表示のみ）
//     both   = 両方が変えて中身が食い違う（競合）
//   base が無いときは 2 者比較に格下げし、全項目 unknown にする。

import type { GraphiumDocument } from "../../lib/document-types";
import { extractInlineText } from "../../mcp/note-text";
import { normalizeText } from "../lexical-search/tokenizer";
import {
  readCellImages,
  readCellLinks,
  readTableData,
  type CellImage,
  type CellLink,
} from "../table-meta/table-cells";
import { rowsTooUneven } from "../../lib/table-bounds";
import { TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";
import { tableDisplayNamesOf } from "../table-meta/auto-name";
import { withoutUnusedSettings } from "../block-lifecycle/hidden-settings";
import {
  blockToReadableText,
  LOCAL_ONLY_PROPS,
  MEDIA_BLOCK_TYPES,
  pythonOutputSignature,
  visibleText,
  withKeptMediaUrl,
} from "./proposal-block-text";
import { normalizeProposalBlocks } from "./proposal-normalize";

// ──────────────────────────────────────────────
// 型
// ──────────────────────────────────────────────

/** その変更が誰の側から来たか。base が無いときは全部 unknown。 */
export type ProposalChangeBy = "theirs" | "mine" | "both" | "unknown";

/** 1 項目の変更（題名など、before / after が 1 対で足りるもの）。 */
export type Change<T> = {
  /** 取り込みの選択に使う安定した項目 ID（題名は "title" 固定） */
  id: string;
  by: ProposalChangeBy;
  /** 元のノート（作者）側の値 */
  before?: T;
  /** 提案側の値 */
  after?: T;
  /** 基準版の値（base があるときだけ） */
  base?: T;
};

/** 差分として扱えなかったものの理由。UI 側で文言に割り当てる。 */
export type ProposalUnsupportedReason = "multiple-pages";

export type BlockChangeKind = "added" | "removed" | "modified" | "moved" | "table";

/** 表ブロックの中の、セル単位の内訳。 */
export type TableCellChange =
  | {
      kind: "cellModified";
      /** 安定した項目 ID: `cell:<ブロック参照>:<行キー>:<列キー>` */
      id: string;
      by: ProposalChangeBy;
      /** 行の見出し（先頭セルの文字列。空なら UI 側で行番号を出す） */
      rowLabel: string;
      /** 行の並び（提案側優先。提案側に無ければ元側）。見出し行は -1 */
      rowIndex: number;
      /** 列の見出し（ヘッダ文字列。空なら UI 側で列番号を出す） */
      column: string;
      columnIndex: number;
      before: string;
      after: string;
      /** セルの中のリンク（表示用。無ければ省く）。取り込みは提案側のセルの中身をそのまま使う */
      beforeLinks?: CellLink[];
      afterLinks?: CellLink[];
      /** 画像のファイルだけが違う（名前は同じなので、before / after の文字は同じになる） */
      imageFileOnly?: boolean;
    }
  | {
      kind: "rowAdded" | "rowRemoved";
      /** 安定した項目 ID: `row:<ブロック参照>:<行キー>` */
      id: string;
      by: ProposalChangeBy;
      rowLabel: string;
      rowIndex: number;
      /** その行の値（列の並び順） */
      cells: string[];
      /** cells と同じ並びのリンク（表示用。1 つも無ければ省く）。削除する行では、取り込むと無くなる行き先 */
      cellLinks?: CellLink[][];
    }
  | {
      kind: "columnAdded" | "columnRemoved";
      /** 安定した項目 ID: `col:<ブロック参照>:<列キー>` */
      id: string;
      by: ProposalChangeBy;
      column: string;
      columnIndex: number;
      /** その列の値（行の並び順） */
      cells: string[];
      /** 見出しのリンクと、cells と同じ並びのリンク（表示用。無ければ省く） */
      headerLinks?: CellLink[];
      cellLinks?: CellLink[][];
    };

/** ブロック 1 個ぶんの変更。 */
export type BlockChange = {
  /**
   * 取り込みの選択に使う安定した項目 ID: `block:<ブロック参照>`。
   * ブロック参照は id があればその id、無ければ平坦化した並び順から作る
   * （提案側は `@t<順>`、元側だけの項目は `@m<順>`）。同じ入力からは必ず同じ値になる。
   */
  id: string;
  kind: BlockChangeKind;
  by: ProposalChangeBy;
  /** 提案側のブロック id（削除は元側の id） */
  blockId: string;
  /** 元のノート側のブロック id。id 以外で対応付いたときは blockId と別値になる */
  mineBlockId?: string;
  /** ブロックの種類（提案側優先） */
  blockType: string;
  /** 表示用テキスト: 元のノート側 */
  before: string;
  /** 表示用テキスト: 提案側 */
  after: string;
  /** 表示用テキスト: 基準版（base があり、そのブロックが基準版にもあるとき） */
  base?: string;
  /** 読めるテキストは同じで props だけが変わった（chart / calc など設定の変更） */
  propsOnly?: boolean;
  /** 中身に加えて並びも変わった（kind が modified / table のときの付随情報） */
  moved?: boolean;
  /** 表ブロックのセル単位の内訳（kind === "table"） */
  cells?: TableCellChange[];
  /**
   * 提案側で平坦化したときの並び順（削除には無い）。適用側はこれで「画面に出したのと同じブロック」を引く
   * （同じ id が 2 つある提案でも、別の中身を取り込まないため）
   */
  theirsIndex?: number;
  /**
   * 削除の項目: そのブロックの下にある（子・孫の）ブロックの項目 ID。取り込んでも残る分の件数に使う。
   * 追加の項目: この追加を取り込まないと入らない（下の段の）追加の項目 ID。チェックを一緒に外すのに使う
   */
  descendantIds?: string[];
};

export type ProposalDiff = {
  /** 題名の変更（無ければ undefined） */
  title?: Change<string>;
  /** ブロックの変更。並びは提案側の文書順（削除は元側の直前ブロックの後ろ） */
  blocks: BlockChange[];
  /** 比べきれなかったものの理由 */
  unsupported: ProposalUnsupportedReason[];
  /**
   * 提案側 id → 元のノート側の id。id が違うまま対応付いたブロックだけを持つ（変更の無いブロックも含む）。
   * 適用側は、計算の書き戻し先やリンクの行き先をこれで読み替える（差分に出した表の名前と同じ相手を指す）
   */
  mineIds?: ReadonlyMap<string, string>;
};

export type ProposalDiffInput = {
  /** 基準版（fork した時点の本文）。無ければ 2 者比較になる */
  base?: GraphiumDocument | null;
  /** 元のノートの現在の本文（作者側） */
  mine: GraphiumDocument;
  /** 提案の本文 */
  theirs: GraphiumDocument;
};

/** 一覧の見出しに出すための集計。 */
export type ProposalDiffSummary = {
  total: number;
  added: number;
  removed: number;
  modified: number;
  moved: number;
  /** 表ブロックの件数（セル項目の数ではない） */
  tables: number;
  byTheirs: number;
  byMine: number;
  byBoth: number;
  byUnknown: number;
};

// ──────────────────────────────────────────────
// 小さな道具
// ──────────────────────────────────────────────

const FORK_TITLE_SUFFIX = " (forked)";

/** 題名の末尾の " (forked)" を 1 回だけ落とす（fork の既定名を差分にしないため） */
export function stripForkSuffix(title: string): string {
  return title.endsWith(FORK_TITLE_SUFFIX)
    ? title.slice(0, title.length - FORK_TITLE_SUFFIX.length)
    : title;
}

/** レイアウトの器。項目にはせず中身だけを見る */
const LAYOUT_BLOCK_TYPES = new Set(["columnList", "column"]);

/** キー順に依存しない JSON 化（props の書き順の違いを差分にしないため） */
function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",")}}`;
}

/** props の署名。媒体ブロックの url など、比べない欄を外す */
function propsSignature(block: Record<string, any>): string {
  const props = block.props;
  if (!props || typeof props !== "object") return "";
  const skipUrl = MEDIA_BLOCK_TYPES.has(block.type);
  const skipGate = block.type === "mcpApp";
  const localOnly = LOCAL_ONLY_PROPS.get(block.type) ?? [];
  const entries = Object.keys(props)
    // 前の版で保存したノートには Python の caption の欄が無い。空なら、欄が無いのと同じに扱う
    .filter((key) => !(block.type === "python" && key === "caption" && props[key] === ""))
    .filter((key) => !(skipUrl && key === "url") && !(skipGate && key === "openGate") && !localOnly.includes(key))
    .sort()
    .map((key) => [key, block.type === "python" && key === "output" ? pythonOutputSignature(props[key]) : props[key]] as const);
  return stableStringify(entries);
}

/** 対応付け用の素のテキスト（表はセルを並べたもの。上付き・下付きのタグは入れない） */
function blockPlainText(block: Record<string, any>): string {
  if (block.type === "table") {
    const data = readTableData(block);
    if (!data) return "";
    return [data.header, ...data.rows].map((row) => row.join("\t")).join("\n");
  }
  return extractInlineText(block.content, { scripts: false });
}

/** 表の中のリンクと画像を「行・列・中身」で並べる（どちらも無いセルは載せない） */
function tableExtraSignature(block: Record<string, any>): [number, number, CellLink[], CellImage[]][] {
  const out: [number, number, CellLink[], CellImage[]][] = [];
  const rows: any[] = block.content?.rows ?? [];
  rows.forEach((row, r) => {
    (row?.cells ?? []).forEach((cell: any, c: number) => {
      const links = readCellLinks(cell);
      const images = readCellImages(cell);
      if (links.length > 0 || images.length > 0) out.push([r, c, links, images]);
    });
  });
  return out;
}

/**
 * 文の中の、外へのリンクの行き先（文書順）。文字が同じでも行き先が変われば変更として出す。
 * アプリの中を指すリンクは比べない（共有の写しでは相手の id が置き換わり、触っていない文まで変更になるため）
 */
function externalLinkSignature(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((item) =>
    item?.type === "link" && typeof item.href === "string" && /^(https?|mailto):/i.test(item.href) ? [item.href] : [],
  );
}

/** 中身が変わったかを判定するための署名（子ブロックは含めない） */
function blockSignature(block: Record<string, any>): string {
  const type = typeof block.type === "string" ? block.type : "";
  if (type === "table") {
    const data = readTableData(block);
    return stableStringify([
      type,
      data?.header ?? [],
      data?.rows ?? [],
      tableExtraSignature(block),
      propsSignature(block),
    ]);
  }
  const content = block.content;
  // content が配列でないブロック（独自の入れ物を持つもの）は中身も署名に入れる
  const extra = content && typeof content === "object" && !Array.isArray(content) ? content : null;
  return stableStringify([type, extractInlineText(content, { scripts: false }), extra, propsSignature(block), externalLinkSignature(content)]);
}

// ──────────────────────────────────────────────
// ブロックの平坦化と対応付け
// ──────────────────────────────────────────────

type FlatBlock = {
  id: string;
  type: string;
  block: Record<string, any>;
  /** 平坦化した並び順（0 始まり） */
  order: number;
  /** 種類 + 正規化テキスト。空テキストのときは空文字（対応付けに使わない） */
  textKey: string;
  /** 中身の署名 */
  signature: string;
  /** 直前のブロックの識別子。並びが動いたのがどちら側かの手がかりにする */
  prevKey: string;
};

/** pages[0] のブロックを children 込みで平坦化する */
function flattenBlocks(blocks: any[]): FlatBlock[] {
  const out: FlatBlock[] = [];
  let prevKey = "";
  const visit = (list: any[]): void => {
    for (const raw of list ?? []) {
      if (!raw || typeof raw !== "object") continue;
      const block = raw as Record<string, any>;
      const type = typeof block.type === "string" ? block.type : "";
      if (!LAYOUT_BLOCK_TYPES.has(type)) {
        const plain = normalizeText(blockPlainText(block)).trim();
        const textKey = plain ? `${type} ${plain}` : "";
        const id = typeof block.id === "string" ? block.id : "";
        out.push({
          id,
          type,
          block,
          order: out.length,
          textKey,
          signature: blockSignature(block),
          prevKey,
        });
        prevKey = id || textKey;
      }
      if (Array.isArray(block.children) && block.children.length > 0) visit(block.children);
    }
  };
  visit(blocks ?? []);
  return out;
}

/** 元側のブロックの下（子・孫）にあるブロックの項目 ID */
function descendantIdsOf(flat: FlatBlock, all: FlatBlock[]): string[] {
  const inside = new Set<unknown>();
  const visit = (list: any[]): void => {
    for (const child of list ?? []) {
      if (!child || typeof child !== "object") continue;
      inside.add(child);
      if (Array.isArray(child.children)) visit(child.children);
    }
  };
  visit(Array.isArray(flat.block.children) ? flat.block.children : []);
  return all.filter((f) => inside.has(f.block)).map((f) => `block:${blockRefOf(f, "m")}`);
}

/**
 * 追加の項目に、下の段の追加の項目 ID を書く。間に手元にもある段があれば、そこから下は
 * その段の下に入れられるので含めない（取り込み側の親の探し方と同じ）
 */
function linkAddedDescendants(theirs: FlatBlock[], added: Map<FlatBlock, BlockChange>): void {
  const parentOf = new Map<unknown, FlatBlock>();
  for (const flat of theirs) {
    const visit = (list: any[]): void => {
      for (const child of list ?? []) {
        if (!child || typeof child !== "object") continue;
        // レイアウトの器は段に数えず、中身の親をそのまま引き継ぐ
        if (LAYOUT_BLOCK_TYPES.has(child.type)) visit(child.children ?? []);
        else parentOf.set(child, flat);
      }
    };
    visit(Array.isArray(flat.block.children) ? flat.block.children : []);
  }
  for (const [flat, change] of added) {
    for (let p = parentOf.get(flat.block); p; p = parentOf.get(p.block)) {
      const parentChange = added.get(p);
      if (!parentChange) break;
      (parentChange.descendantIds ??= []).push(change.id);
    }
  }
}

/**
 * 項目 ID の元にするブロック参照。id があればその id、無ければ平坦化した並び順から作る。
 * 提案側の項目は "@t<順>"、元側だけの項目は "@m<順>" として名前空間を分ける。
 */
function blockRefOf(flat: FlatBlock, side: "t" | "m"): string {
  return flat.id || `@${side}${flat.order}`;
}

function firstPageBlocks(doc: GraphiumDocument | null | undefined): any[] {
  return withoutUnusedSettings(normalizeProposalBlocks(doc?.pages?.[0]?.blocks ?? []));
}

/** キー → まだ使っていない要素の待ち行列 */
function queueBy(items: FlatBlock[], key: (item: FlatBlock) => string): Map<string, FlatBlock[]> {
  const map = new Map<string, FlatBlock[]>();
  for (const item of items) {
    const k = key(item);
    if (!k) continue;
    const queue = map.get(k);
    if (queue) queue.push(item);
    else map.set(k, [item]);
  }
  return map;
}

function popFrom(map: Map<string, FlatBlock[]>, key: string): FlatBlock | undefined {
  if (!key) return undefined;
  const queue = map.get(key);
  if (!queue || queue.length === 0) return undefined;
  return queue.shift();
}

type BlockGroup = { base?: FlatBlock; mine?: FlatBlock; theirs?: FlatBlock };

/** 元側と提案側を (1) id → (2) 種類 + 正規化テキスト → (3) 残り の順で対応付ける */
function alignBlocks(mine: FlatBlock[], theirs: FlatBlock[]): BlockGroup[] {
  const pairedMine = new Set<FlatBlock>();
  const paired = new Map<FlatBlock, FlatBlock>();

  const mineById = queueBy(mine, (b) => b.id);
  for (const t of theirs) {
    const m = popFrom(mineById, t.id);
    if (m) {
      paired.set(t, m);
      pairedMine.add(m);
    }
  }

  const mineByText = queueBy(
    mine.filter((m) => !pairedMine.has(m)),
    (b) => b.textKey,
  );
  for (const t of theirs) {
    if (paired.has(t)) continue;
    const m = popFrom(mineByText, t.textKey);
    if (m) {
      paired.set(t, m);
      pairedMine.add(m);
    }
  }

  const groups: BlockGroup[] = [];
  for (const t of theirs) groups.push({ theirs: t, mine: paired.get(t) });
  for (const m of mine) if (!pairedMine.has(m)) groups.push({ mine: m });
  return groups;
}

/** 基準版を各組に結び付ける（id → 種類 + 正規化テキスト の順） */
function attachBase(groups: BlockGroup[], base: FlatBlock[]): void {
  const byId = queueBy(base, (b) => b.id);
  for (const group of groups) {
    const found = popFrom(byId, group.theirs?.id ?? "") ?? popFrom(byId, group.mine?.id ?? "");
    if (found) group.base = found;
  }
  const used = new Set(groups.map((g) => g.base).filter((b): b is FlatBlock => Boolean(b)));
  const byText = queueBy(
    base.filter((b) => !used.has(b)),
    (b) => b.textKey,
  );
  for (const group of groups) {
    if (group.base) continue;
    const found =
      popFrom(byText, group.theirs?.textKey ?? "") ?? popFrom(byText, group.mine?.textKey ?? "");
    if (found) group.base = found;
  }
}

/** 最長増加部分列に残る位置（＝並びが動いていないとみなすブロック） */
function stablePositions(seq: number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i += 1) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    if (lo === tails.length) tails.push(i);
    else tails[lo] = i;
  }
  const keep = new Set<number>();
  let cur = tails.length > 0 ? tails[tails.length - 1] : -1;
  while (cur >= 0) {
    keep.add(cur);
    cur = prev[cur];
  }
  return keep;
}

// ──────────────────────────────────────────────
// 3 者分類
// ──────────────────────────────────────────────

/**
 * base からの動きで「誰が変えたか」を決める。値が undefined なら「そこに無い」の意味。
 * base が無いときは判定できないので unknown。
 */
function classifyChange(
  hasBase: boolean,
  base: string | undefined,
  mine: string | undefined,
  theirs: string | undefined,
): ProposalChangeBy {
  if (!hasBase) return "unknown";
  const changedMine = base !== mine;
  const changedTheirs = base !== theirs;
  if (changedTheirs && !changedMine) return "theirs";
  if (changedMine && !changedTheirs) return "mine";
  if (changedMine && changedTheirs) return "both";
  return "unknown";
}

// ──────────────────────────────────────────────
// 表（セル単位）
// ──────────────────────────────────────────────

/** links / images は見出しセルの中のリンクと画像。値（name / cells）とは分けて持つ（値は行・列の対応付けに使う） */
export type TableColumn = { key: string; name: string; index: number; links: CellLink[]; images: CellImage[] };
export type TableRow = {
  key: string;
  label: string;
  index: number;
  cells: Map<string, string>;
  links: Map<string, CellLink[]>;
  images: Map<string, CellImage[]>;
};
export type TableSnapshot = {
  columns: TableColumn[];
  rows: TableRow[];
  columnByKey: Map<string, TableColumn>;
  rowByKey: Map<string, TableRow>;
};

/** 行の永続 identity（先頭セルのインライン styles に載っている）を読む */
function readRowIdentity(cell: any): string | undefined {
  const content = Array.isArray(cell)
    ? cell
    : cell?.type === "tableCell" && Array.isArray(cell.content)
      ? cell.content
      : null;
  if (!content) return undefined;
  for (const inline of content) {
    const value = inline?.styles?.[TABLE_ROW_IDENTITY_STYLE];
    if (typeof value === "string" && value) return value;
    if (inline?.type === "link" && Array.isArray(inline.content)) {
      const nested = readRowIdentity(inline.content);
      if (nested) return nested;
    }
  }
  return undefined;
}

/** 同じキーが並んだときに 1 つずつずらす */
function uniqueKey(used: Map<string, number>, base: string): string {
  const seen = used.get(base) ?? 0;
  used.set(base, seen + 1);
  return seen === 0 ? base : `${base}#${seen}`;
}

/**
 * 表ブロックを「列（ヘッダ文字列）× 行（identity → 先頭セル文字列 → 並び）」で読む。
 * ヘッダが空の列と、identity も先頭セルも空の行は並びで対応付ける。
 * 行の長さがそろわず、セルごとに比べると膨大になる表は null（表全体の変更として扱われる）。
 */
export function readTableSnapshot(block: Record<string, any>): TableSnapshot | null {
  const data = readTableData(block);
  if (!data) return null;
  const rawRows: any[] = block.content?.rows ?? [];
  if (rowsTooUneven(rawRows)) return null;

  const columnKeys = new Map<string, number>();
  const columns: TableColumn[] = data.header.map((name, index) => ({
    key: name ? uniqueKey(columnKeys, `name:${name}`) : `index:${index}`,
    name,
    index,
    links: readCellLinks(rawRows[0]?.cells?.[index]),
    images: readCellImages(rawRows[0]?.cells?.[index]),
  }));

  const rowKeys = new Map<string, number>();
  const rows: TableRow[] = data.rows.map((values, index) => {
    const rawCells = rawRows[index + 1]?.cells ?? [];
    const identity = readRowIdentity(rawCells[0]);
    const label = values[0] ?? "";
    const seed = identity ? `id:${identity}` : label ? `text:${label}` : `index:${index}`;
    const cells = new Map<string, string>();
    const links = new Map<string, CellLink[]>();
    const images = new Map<string, CellImage[]>();
    columns.forEach((column, i) => {
      cells.set(column.key, values[i] ?? "");
      links.set(column.key, readCellLinks(rawCells[i]));
      images.set(column.key, readCellImages(rawCells[i]));
    });
    return { key: uniqueKey(rowKeys, seed), label, index, cells, links, images };
  });

  return {
    columns,
    rows,
    columnByKey: new Map(columns.map((c) => [c.key, c])),
    rowByKey: new Map(rows.map((r) => [r.key, r])),
  };
}

/** セルの「値＋リンク＋画像」。無ければ undefined。違いの判定と「誰が変えたか」はこれで比べる */
function cellSignature(
  snapshot: TableSnapshot | null | undefined,
  rowKey: string,
  columnKey: string,
): string | undefined {
  const row = snapshot?.rowByKey.get(rowKey);
  const value = row?.cells.get(columnKey);
  if (value === undefined) return undefined;
  return stableStringify([value, row?.links.get(columnKey) ?? [], row?.images.get(columnKey) ?? []]);
}

/** 見出しセルの「値＋リンク＋画像」 */
function headerSignature(
  snapshot: TableSnapshot | null | undefined,
  columnKey: string,
): string | undefined {
  const column = snapshot?.columnByKey.get(columnKey);
  return column ? stableStringify([column.name, column.links, column.images]) : undefined;
}

/** 1 つでもリンクがあるときだけ返す（表示用の欄を増やさない） */
function linkList(links: CellLink[][]): CellLink[][] | undefined {
  return links.some((l) => l.length > 0) ? links : undefined;
}

/** 画面に出す文字: 値の後ろに画像の名前を添える（画像は値に現れないので、何が入る・消えるかを見せる） */
function shownText(value: string, images: CellImage[] = []): string {
  return [value, ...images.map((image) => `[image: ${image.name}]`)].filter(Boolean).join(" ");
}

/**
 * 画像のファイルが違い、画面に出るもの（値・リンク・画像の名前）は同じか。
 * 見えない文字を一緒に足しても「文字も変わった」扱いにしない（印が付かず、既定で選ばれるため）
 */
function onlyImageFileDiffers(
  a: [string, CellLink[], CellImage[] | undefined],
  b: [string, CellLink[], CellImage[] | undefined],
): boolean {
  const files = ([, , images = []]: typeof a) => stableStringify(images.map((image) => image.fileId));
  const shown = ([value, links, images = []]: typeof a) =>
    stableStringify([
      visibleText(value),
      links.map((link) => [visibleText(link.text), link.href]),
      images.map((image) => visibleText(image.name)),
    ]);
  return files(a) !== files(b) && shown(a) === shown(b);
}

/** 行の値を「その表の列順」で並べる */
function rowValues(snapshot: TableSnapshot, row: TableRow): string[] {
  return snapshot.columns.map((column) => row.cells.get(column.key) ?? "");
}

/** 行の表示用の文字を「その表の列順」で並べる */
function rowShownValues(snapshot: TableSnapshot, row: TableRow): string[] {
  return snapshot.columns.map((column) =>
    shownText(row.cells.get(column.key) ?? "", row.images.get(column.key)),
  );
}

/** 列の表示用の文字を「その表の行順」で並べる */
function columnShownValues(snapshot: TableSnapshot, columnKey: string): string[] {
  return snapshot.rows.map((row) => shownText(row.cells.get(columnKey) ?? "", row.images.get(columnKey)));
}

function rowSignature(
  snapshot: TableSnapshot | null | undefined,
  rowKey: string,
): string | undefined {
  if (!snapshot) return undefined;
  const row = snapshot.rowByKey.get(rowKey);
  return row
    ? stableStringify([
        rowValues(snapshot, row),
        rowLinks(snapshot, row),
        snapshot.columns.map((column) => row.images.get(column.key) ?? []),
      ])
    : undefined;
}

/** 行のリンクを「その表の列順」で並べる */
function rowLinks(snapshot: TableSnapshot, row: TableRow): CellLink[][] {
  return snapshot.columns.map((column) => row.links.get(column.key) ?? []);
}

function diffTable(
  blockRef: string,
  hasBase: boolean,
  base: TableSnapshot | null,
  mine: TableSnapshot,
  theirs: TableSnapshot,
): TableCellChange[] {
  const changes: TableCellChange[] = [];

  // 列: 提案側の並びを先に、元側にしか無い列を後ろに
  const columnKeys: string[] = [...theirs.columns.map((c) => c.key)];
  for (const column of mine.columns) {
    if (!theirs.columnByKey.has(column.key)) columnKeys.push(column.key);
  }

  for (const key of columnKeys) {
    const inMine = mine.columnByKey.get(key);
    const inTheirs = theirs.columnByKey.get(key);
    if (inMine && inTheirs) continue;
    const by = classifyChange(
      hasBase,
      base?.columnByKey.has(key) ? "present" : undefined,
      inMine ? "present" : undefined,
      inTheirs ? "present" : undefined,
    );
    // 追加は提案側、削除は元側の中身を出す
    const snapshot = inTheirs ? theirs : mine;
    const column = inTheirs ?? inMine;
    if (!column) continue;
    const change: TableCellChange = {
      kind: inTheirs ? "columnAdded" : "columnRemoved",
      id: `col:${blockRef}:${key}`,
      by,
      column: shownText(column.name, column.images),
      columnIndex: column.index,
      cells: columnShownValues(snapshot, key),
    };
    if (column.links.length > 0) change.headerLinks = column.links;
    const cellLinks = linkList(snapshot.rows.map((row) => row.links.get(key) ?? []));
    if (cellLinks) change.cellLinks = cellLinks;
    changes.push(change);
  }

  // 見出し行: 文字が違えば列の足し引きになるので、ここに残るのはリンクだけの違い
  for (const key of columnKeys) {
    const inMine = mine.columnByKey.get(key);
    const inTheirs = theirs.columnByKey.get(key);
    if (!inMine || !inTheirs) continue;
    const before = headerSignature(mine, key);
    const after = headerSignature(theirs, key);
    if (before === after) continue;
    const change: TableCellChange = {
      kind: "cellModified",
      id: `cell:${blockRef}:header:${key}`,
      by: classifyChange(hasBase, headerSignature(base, key), before, after),
      rowLabel: "",
      rowIndex: -1,
      column: inTheirs.name,
      columnIndex: inTheirs.index,
      before: shownText(inMine.name, inMine.images),
      after: shownText(inTheirs.name, inTheirs.images),
      beforeLinks: inMine.links,
      afterLinks: inTheirs.links,
    };
    if (onlyImageFileDiffers([inMine.name, inMine.links, inMine.images], [inTheirs.name, inTheirs.links, inTheirs.images])) {
      change.imageFileOnly = true;
    }
    changes.push(change);
  }

  // 行: 提案側の並びを先に、元側にしか無い行を後ろに
  const rowKeys: string[] = [...theirs.rows.map((r) => r.key)];
  for (const row of mine.rows) {
    if (!theirs.rowByKey.has(row.key)) rowKeys.push(row.key);
  }

  for (const key of rowKeys) {
    const inMine = mine.rowByKey.get(key);
    const inTheirs = theirs.rowByKey.get(key);
    if (inTheirs && !inMine) {
      const change: TableCellChange = {
        kind: "rowAdded",
        id: `row:${blockRef}:${key}`,
        by: classifyChange(hasBase, rowSignature(base, key), undefined, rowSignature(theirs, key)),
        rowLabel: inTheirs.label,
        rowIndex: inTheirs.index,
        cells: rowShownValues(theirs, inTheirs),
      };
      const cellLinks = linkList(rowLinks(theirs, inTheirs));
      if (cellLinks) change.cellLinks = cellLinks;
      changes.push(change);
      continue;
    }
    if (inMine && !inTheirs) {
      const change: TableCellChange = {
        kind: "rowRemoved",
        id: `row:${blockRef}:${key}`,
        by: classifyChange(hasBase, rowSignature(base, key), rowSignature(mine, key), undefined),
        rowLabel: inMine.label,
        rowIndex: inMine.index,
        cells: rowShownValues(mine, inMine),
      };
      const cellLinks = linkList(rowLinks(mine, inMine));
      if (cellLinks) change.cellLinks = cellLinks;
      changes.push(change);
      continue;
    }
    if (!inMine || !inTheirs) continue;

    for (const columnKey of columnKeys) {
      const column = theirs.columnByKey.get(columnKey);
      if (!column || !mine.columnByKey.has(columnKey)) continue;
      const mineSig = cellSignature(mine, key, columnKey);
      const theirsSig = cellSignature(theirs, key, columnKey);
      if (mineSig === theirsSig) continue;
      const change: TableCellChange = {
        kind: "cellModified",
        id: `cell:${blockRef}:${key}:${columnKey}`,
        by: classifyChange(hasBase, cellSignature(base, key, columnKey), mineSig, theirsSig),
        rowLabel: inTheirs.label,
        rowIndex: inTheirs.index,
        column: column.name,
        columnIndex: column.index,
        before: shownText(inMine.cells.get(columnKey) ?? "", inMine.images.get(columnKey)),
        after: shownText(inTheirs.cells.get(columnKey) ?? "", inTheirs.images.get(columnKey)),
      };
      const beforeLinks = inMine.links.get(columnKey) ?? [];
      const afterLinks = inTheirs.links.get(columnKey) ?? [];
      if (beforeLinks.length > 0 || afterLinks.length > 0) {
        change.beforeLinks = beforeLinks;
        change.afterLinks = afterLinks;
      }
      if (
        onlyImageFileDiffers(
          [inMine.cells.get(columnKey) ?? "", beforeLinks, inMine.images.get(columnKey)],
          [inTheirs.cells.get(columnKey) ?? "", afterLinks, inTheirs.images.get(columnKey)],
        )
      ) {
        change.imageFileOnly = true;
      }
      changes.push(change);
    }
  }

  return changes;
}

// ──────────────────────────────────────────────
// 本体
// ──────────────────────────────────────────────

/** 1 ページ目の表の表示名（キャプションか「表 N」）。計算ブロックが式の中で使う名前と同じ */
function tableNamesOf(doc: GraphiumDocument): Map<string, string> {
  return tableDisplayNamesOf(firstPageBlocks(doc), doc.pages?.[0]?.tableMeta);
}

/**
 * 差分に出す表の名前を配る関数を作る。同じに見える名前の表が前にもあれば「配合表 (2)」のように番号を足す
 * （足さないと、書き戻し先の表だけを付け替えた案が、変わっていないように見える）。
 * reserved は実在する名前の全部。番号を足した名前が、本物の名前と重ならないようにする
 */
function createTableNamer(reserved: Iterable<string>): (id: string, name: string) => string {
  const real = new Set([...reserved].map(visibleText));
  const taken = new Set<string>();
  const counts = new Map<string, number>();
  return (id, raw) => {
    const name = visibleText(raw) || id;
    let n = counts.get(name) ?? 1;
    let shown = name;
    while (taken.has(shown) || (shown !== name && real.has(shown))) shown = `${name} (${(n += 1)})`;
    counts.set(name, n);
    taken.add(shown);
    return shown;
  };
}

/**
 * 元のノート（mine）と提案（theirs）の差分を作る。基準版（base）があれば
 * 「誰が変えたか」まで分類する。React に依存しない純関数。
 */
export function computeProposalDiff(input: ProposalDiffInput): ProposalDiff {
  const { mine, theirs } = input;
  const base = input.base ?? null;
  const hasBase = Boolean(base);
  const unsupported: ProposalUnsupportedReason[] = [];

  if ((mine.pages?.length ?? 0) > 1 || (theirs.pages?.length ?? 0) > 1) {
    unsupported.push("multiple-pages");
  }

  const mineFlat = flattenBlocks(firstPageBlocks(mine));
  const theirsFlat = flattenBlocks(firstPageBlocks(theirs));
  const groups = alignBlocks(mineFlat, theirsFlat);
  if (base) attachBase(groups, flattenBlocks(firstPageBlocks(base)));

  const mineIds = new Map<string, string>();
  const seenTheirs = new Set<string>();
  for (const { mine: m, theirs: t } of groups) {
    // 提案に同じ id が 2 つあるときは、先に出たほうの対応を使う
    if (!t || seenTheirs.has(t.id)) continue;
    seenTheirs.add(t.id);
    if (m && m.id !== t.id) mineIds.set(t.id, m.id);
  }

  // 計算の書き戻し先に出す表の名前。手元にある表は、手元の名前で出す（提案側の名前だと、別の表に見せられる）
  const mineCaptions = tableNamesOf(mine);
  const theirsCaptions = tableNamesOf(theirs);
  const nameTable = createTableNamer([...mineCaptions.values(), ...theirsCaptions.values()]);
  const mineTableNames = new Map<string, string>();
  for (const { id } of mineFlat) {
    const caption = mineCaptions.get(id);
    if (caption !== undefined && !mineTableNames.has(id)) mineTableNames.set(id, nameTable(id, caption));
  }
  const theirsTableNames = new Map<string, string>();
  for (const { id } of theirsFlat) {
    const caption = theirsCaptions.get(id);
    if (caption === undefined || theirsTableNames.has(id) || mineTableNames.has(mineIds.get(id) ?? id)) continue;
    theirsTableNames.set(id, nameTable(id, caption));
  }
  const mineTableName = (id: string) => mineTableNames.get(id) ?? id;
  const theirsTableName = (id: string) => mineTableNames.get(mineIds.get(id) ?? id) ?? theirsTableNames.get(id) ?? id;

  // 並びが動いたブロックを見つける（中身が同じでも位置が変わったもの）
  const matched = groups
    .filter((g) => g.mine && g.theirs)
    .sort((a, b) => (a.theirs as FlatBlock).order - (b.theirs as FlatBlock).order);
  const keep = stablePositions(matched.map((g) => (g.mine as FlatBlock).order));
  const movedGroups = new Set<BlockGroup>();
  matched.forEach((group, index) => {
    if (!keep.has(index)) movedGroups.add(group);
  });

  // 表示順: 提案側の文書順。削除だけの項目は元側で直前にあったブロックの後ろへ差し込む
  const removalKey = new Map<BlockGroup, number>();
  const groupByMine = new Map<FlatBlock, BlockGroup>();
  for (const group of groups) if (group.mine) groupByMine.set(group.mine, group);
  let lastOrder = -1;
  let pending = 0;
  for (const m of mineFlat) {
    const group = groupByMine.get(m);
    if (!group) continue;
    if (group.theirs) {
      lastOrder = group.theirs.order;
      pending = 0;
    } else {
      pending += 1;
      removalKey.set(group, lastOrder + pending / (pending + 1));
    }
  }

  const items: { key: number; change: BlockChange }[] = [];
  const addedChanges = new Map<FlatBlock, BlockChange>();
  for (const group of groups) {
    const { mine: m, theirs: t, base: b } = group;
    const by = classifyChange(hasBase, b?.signature, m?.signature, t?.signature);

    if (m && t) {
      const changed = m.signature !== t.signature;
      const moved = movedGroups.has(group);
      if (!changed && !moved) continue;
      const before = blockToReadableText(m.block, mineTableName);
      // 取り込みで入る url を出す（名前が同じ媒体は手元の url のまま）
      const after = blockToReadableText(withKeptMediaUrl(m.block, t.block), theirsTableName);
      const isTable = m.type === "table" && t.type === "table";
      const blockRef = blockRefOf(t, "t");
      const change: BlockChange = {
        id: `block:${blockRef}`,
        kind: changed ? (isTable ? "table" : "modified") : "moved",
        // 中身が同じで位置だけ動いたものは、直前のブロックがどちら側で変わったかで見る
        by: changed ? by : classifyChange(hasBase, b?.prevKey, m.prevKey, t.prevKey),
        blockId: t.id,
        blockType: t.type,
        before,
        after,
        theirsIndex: t.order,
      };
      if (m.id !== t.id) change.mineBlockId = m.id;
      if (b) change.base = blockToReadableText(b.block, mineTableName);
      if (changed && before === after) change.propsOnly = true;
      if (changed && moved) change.moved = true;
      if (changed && isTable) {
        const mineSnap = readTableSnapshot(m.block);
        const theirsSnap = readTableSnapshot(t.block);
        change.cells =
          mineSnap && theirsSnap
            ? diffTable(
                blockRef,
                hasBase,
                b ? readTableSnapshot(b.block) : null,
                mineSnap,
                theirsSnap,
              )
            : [];
        // 内訳があるのに「設定だけが変わった」とは言わない（読めるテキストはリンクの重複をまとめるので同じになりうる）
        if (change.cells.length > 0) delete change.propsOnly;
      }
      items.push({ key: t.order, change });
      continue;
    }

    if (t) {
      const change: BlockChange = {
        id: `block:${blockRefOf(t, "t")}`,
        kind: "added",
        by,
        blockId: t.id,
        blockType: t.type,
        before: "",
        after: blockToReadableText(t.block, theirsTableName),
        theirsIndex: t.order,
      };
      if (b) change.base = blockToReadableText(b.block, mineTableName);
      addedChanges.set(t, change);
      items.push({ key: t.order, change });
      continue;
    }

    if (m) {
      const change: BlockChange = {
        id: `block:${blockRefOf(m, "m")}`,
        kind: "removed",
        by,
        blockId: m.id,
        blockType: m.type,
        before: blockToReadableText(m.block, mineTableName),
        after: "",
      };
      const descendantIds = descendantIdsOf(m, mineFlat);
      if (descendantIds.length > 0) change.descendantIds = descendantIds;
      if (b) change.base = blockToReadableText(b.block, mineTableName);
      items.push({ key: removalKey.get(group) ?? -1, change });
    }
  }

  items.sort((a, b) => a.key - b.key);
  // 提案に同じ id が 2 つあると項目 ID が重なる。チェックが連動しないように分ける
  const seenIds = new Map<string, number>();
  for (const { change } of items) {
    const n = seenIds.get(change.id) ?? 0;
    seenIds.set(change.id, n + 1);
    if (n > 0) change.id = `${change.id}~${n + 1}`;
  }
  // 項目 ID が決まってから、追加どうしの上下を書く
  linkAddedDescendants(theirsFlat, addedChanges);
  const diff: ProposalDiff = { blocks: items.map((item) => item.change), unsupported };
  if (mineIds.size > 0) diff.mineIds = mineIds;

  const mineTitle = stripForkSuffix(mine.title ?? "");
  const theirsTitle = stripForkSuffix(theirs.title ?? "");
  if (mineTitle !== theirsTitle) {
    diff.title = {
      id: "title",
      by: classifyChange(
        hasBase,
        base ? stripForkSuffix(base.title ?? "") : undefined,
        mineTitle,
        theirsTitle,
      ),
      before: mine.title ?? "",
      after: theirs.title ?? "",
    };
    if (base) diff.title.base = base.title ?? "";
  }

  return diff;
}

/** 一覧の見出し用の集計（題名の変更は数えない） */
export function summarizeProposalDiff(diff: ProposalDiff): ProposalDiffSummary {
  const summary: ProposalDiffSummary = {
    total: diff.blocks.length,
    added: 0,
    removed: 0,
    modified: 0,
    moved: 0,
    tables: 0,
    byTheirs: 0,
    byMine: 0,
    byBoth: 0,
    byUnknown: 0,
  };
  for (const change of diff.blocks) {
    if (change.kind === "added") summary.added += 1;
    else if (change.kind === "removed") summary.removed += 1;
    else if (change.kind === "modified") summary.modified += 1;
    else if (change.kind === "moved") summary.moved += 1;
    else summary.tables += 1;

    if (change.by === "theirs") summary.byTheirs += 1;
    else if (change.by === "mine") summary.byMine += 1;
    else if (change.by === "both") summary.byBoth += 1;
    else summary.byUnknown += 1;
  }
  return summary;
}
