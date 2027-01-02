// フォルダツリー（noteContexts の階層表示）のモデル。
//
// 「フォルダ」はサイドバーでの見せ方であり、実体は noteContexts の文脈ラベルそのもの
// （design.md 決定事項 2026-08-31）。`親/子` のスラッシュ記法を 2 階層の木として解釈する。
// - 階層は 2 段まで: 最初の "/" だけを区切りとして扱い、2 個目以降は子の名前の一部にする
//   （既存タグに "A/B/C" があっても壊さない — 「A」の子「B/C」として表示するだけ）
// - 空フォルダ（ノート 0 件・appdata 由来の定義リスト）をマージして表示できる
// - 並びは既定で名前昇順（MCP の list_folders など、一覧として読む呼び出し向け）。
//   サイドバーは order: "count" で中身の多い順にする — 上位 8 件で畳むので、
//   よく使うフォルダが「残りを表示」の奥に沈まないようにするため。同数は名前順

import { aggregateNoteContexts } from "./context-tags";
import { cleanFolderPath, folderKey } from "../../lib/folder-path";

/**
 * 「未分類」（noteContexts が空のノート）をフォルダ選択・文脈フィルタで表すための特殊値。
 * 実フォルダ名と衝突しないよう予約する。フィルタ側はこの値を見たら「文脈なし」を意味として扱う。
 */
export const UNFILED_PATH = "__unfiled__";

/** フォルダの並び順。name = 名前昇順 / count = 中身のノートが多い順（同数は名前順） */
export type FolderOrder = "name" | "count";

export type FolderNode = {
  /** 表示名（パスの末尾セグメント） */
  name: string;
  /** noteContexts に入る実際の値（"親" または "親/子"） */
  path: string;
  /** このフォルダ直下のノート数（タグがちょうど path のもの） */
  directCount: number;
  /** 直下 + 子の合計（サイドバーの件数表示に使う） */
  totalCount: number;
  /** 子フォルダ（2 階層制約により、子はさらに子を持たない） */
  children: FolderNode[];
};

/**
 * "親/子" を最初の "/" で分割する。"/" が無い・分割すると空になる場合は parent = null。
 */
export function splitFolderPath(value: string): { parent: string | null; leaf: string } {
  const trimmed = value.trim();
  const i = trimmed.indexOf("/");
  if (i < 0) return { parent: null, leaf: trimmed };
  const parent = trimmed.slice(0, i).trim();
  const leaf = trimmed.slice(i + 1).trim();
  if (!parent || !leaf) return { parent: null, leaf: trimmed };
  return { parent, leaf };
}

/**
 * フォルダ名として作成してよいかを検査する（インライン新規作成の入力に使う）。
 * - 空・空白のみ → empty
 * - 区切りを除いたセグメントが空（"A/" "/B" "A//B"） → invalid
 * - "/" が 2 個以上 = 3 階層以上 → tooDeep（2 階層制約）
 */
export function validateFolderPath(value: string): "ok" | "empty" | "invalid" | "tooDeep" {
  const trimmed = value.trim();
  if (!trimmed) return "empty";
  const segments = trimmed.split("/");
  if (segments.some((s) => !s.trim())) return "invalid";
  if (segments.length > 2) return "tooDeep";
  return "ok";
}

/**
 * 開いたフォルダの直下にある子フォルダ。ノート一覧の先頭に「フォルダの行」として並べる。
 *
 * 一覧はエクスプローラー（Finder）と同じく、開いたフォルダ自身に入っているノートだけを
 * 出し、子フォルダの中身は子フォルダの行を開いたときに出す（2026-11-20 ユーザー指摘:
 * 親を開くと子のノートまで混ざって並ぶのはフォルダの見た目と合わない）。
 * 一覧の絞り込みは開いたフォルダの path 1 つだけでよい（contextFilter は完全一致）。
 * 検索・チャットの「このフォルダで探す」は子まで含めたままにする（folder-scope.ts）。
 * 子フォルダ・未知の path は子を持たないので空を返す。
 */
export function childFoldersOf(tree: readonly FolderNode[], path: string): FolderNode[] {
  const key = folderKey(path);
  const node = tree.find((n) => folderKey(n.path) === key);
  return node ? node.children : [];
}

/**
 * ノートインデックスからフォルダ集計を作る。対象は「人が書いた生きているノート」だけで、
 * サイドバーの件数（noteCount）と同じ除外規則にそろえる — wiki / skill 由来と
 * ゴミ箱・アーカイブは数えない。
 *
 * サイドバー（ツリー表示）とノート一覧（パンくずの親をたどる）の両方が同じ木を必要とするので、
 * 集計はここに 1 本だけ置く。
 */
export function collectFolderSource(
  notes: readonly {
    noteContexts?: string[];
    wikiKind?: unknown;
    source?: string;
    deletedAt?: string;
    archivedAt?: string;
    sharedEntryId?: string;
  }[],
  /** 共有をやめて写しが無いと分かっている共有 id（共有の件数に入れない） */
  goneSharedIds: ReadonlySet<string> = new Set(),
): {
  folders: { value: string; count: number }[];
  unfiledCount: number;
  /** 共有フォルダに共有しているノートだけの集計（左ナビの「共有 n」に使う） */
  sharedFolders: { value: string; count: number }[];
} {
  const live: { noteContexts?: string[]; sharedEntryId?: string }[] = [];
  let unfiledCount = 0;
  for (const note of notes) {
    if (note.wikiKind) continue;
    if (note.source === "skill") continue;
    if (note.deletedAt) continue;
    if (note.archivedAt) continue;
    live.push(note);
    if (!note.noteContexts || note.noteContexts.length === 0) unfiledCount++;
  }
  return {
    folders: aggregateNoteContexts(live),
    unfiledCount,
    sharedFolders: aggregateNoteContexts(live.filter((n) => !!n.sharedEntryId && !goneSharedIds.has(n.sharedEntryId))),
  };
}

/**
 * フォルダごとの「共有しているノートの数」。キーは小文字の path、値は子フォルダまで含めた合計
 * （サイドバーの件数 totalCount と同じ数え方）。共有が 0 件のフォルダはキーを持たない。
 */
export function sharedCountsByFolder(
  sharedFolders: readonly { value: string; count: number }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const node of buildFolderTree(sharedFolders)) {
    if (node.totalCount > 0) out.set(node.path.toLowerCase(), node.totalCount);
    for (const child of node.children) {
      if (child.totalCount > 0) out.set(child.path.toLowerCase(), child.totalCount);
    }
  }
  return out;
}

type MutableNode = {
  name: string;
  path: string;
  directCount: number;
  children: Map<string, { name: string; leaf: string; count: number }>;
  /** 親が単独タグとして実在したか（表示名の優先度: 単独タグの表記 > 子から見えた親表記） */
  seenAsSelf: boolean;
};

/**
 * 使用中の文脈ラベル集計（aggregateNoteContexts の出力）と空フォルダ定義から
 * 2 階層のフォルダツリーを組み立てる。
 * 親名は小文字比較で名寄せする（"ProjectA/x" と "projecta" は同じ親）。
 */
export function buildFolderTree(
  used: readonly { value: string; count: number }[],
  emptyFolders: readonly string[] = [],
  order: FolderOrder = "name",
): FolderNode[] {
  const roots = new Map<string, MutableNode>();

  const ensureRoot = (name: string): MutableNode => {
    const key = folderKey(name);
    let node = roots.get(key);
    if (!node) {
      node = { name, path: name, directCount: 0, children: new Map(), seenAsSelf: false };
      roots.set(key, node);
    }
    return node;
  };

  const add = (rawValue: string, count: number): void => {
    const value = cleanFolderPath(rawValue);
    if (!value) return;
    const { parent, leaf } = splitFolderPath(value);
    if (parent === null) {
      const node = ensureRoot(leaf);
      // 単独タグとして見えた表記を表示名として優先する
      if (!node.seenAsSelf) {
        node.name = leaf;
        node.path = leaf;
        node.seenAsSelf = true;
      }
      node.directCount += count;
      return;
    }
    const node = ensureRoot(parent);
    const childKey = folderKey(leaf);
    const child = node.children.get(childKey);
    if (child) {
      child.count += count;
    } else {
      node.children.set(childKey, { name: leaf, leaf, count });
    }
  };

  for (const { value, count } of used) add(value, count);
  // 空フォルダは件数 0 として同じ経路でマージする（既存フォルダと小文字名寄せで重複しない）
  for (const path of emptyFolders) add(path, 0);

  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, "ja");
  // 件数順は totalCount の降順（親は子を含めた合計）。同数は名前順で決まった並びにする
  const sortNodes = (a: FolderNode, b: FolderNode) =>
    order === "count" ? b.totalCount - a.totalCount || byName(a, b) : byName(a, b);

  const result: FolderNode[] = [];
  for (const node of roots.values()) {
    const children: FolderNode[] = [...node.children.values()]
      .map((c) => ({
        name: c.name,
        path: `${node.path}/${c.leaf}`,
        directCount: c.count,
        totalCount: c.count,
        children: [] as FolderNode[],
      }))
      .sort(sortNodes);
    const childTotal = children.reduce((sum, c) => sum + c.totalCount, 0);
    result.push({
      name: node.name,
      path: node.path,
      directCount: node.directCount,
      totalCount: node.directCount + childTotal,
      children,
    });
  }
  result.sort(sortNodes);
  return result;
}
