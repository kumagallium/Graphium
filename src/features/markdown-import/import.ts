// Markdown import (single file / Obsidian Vault folder).
// 設計: importMarkdownToGraphiumDoc で 1 ノートに変換する。
// Obsidian の `[[Note]]` は 2 パスで解決する。1 パス目は本文中にプレースホルダで埋め込み、
// 2 パス目で「今回のインポート（baseName→noteId）→ 既存ノート（タイトル→noteId）」の
// 順に解決して実リンクへ復元する。解決できなかった `[[X]]` はテキストとして残す（B-1）。

import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { scriptStyleSpecs } from "../../base/script-styles";
import type { GraphiumDocument } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { maskCodeRegions, unmaskCodeRegions } from "../../lib/markdown-code-regions";
import { pushToFreeSlot, takenSlots } from "../../lib/placeholder-slots";
import type { BlockLink } from "../block-link/link-types";
import { parseMarkdownToBlocksWithMath } from "../math/markdown-math";
import { normalizeNfc } from "../../lib/normalize-text";

export type MarkdownImportOptions = {
  /** vault 内の他ファイル取得用。フォルダ一括時に画像解決で使う */
  resolveImage?: (relativePath: string) => Promise<File | null>;
  /** 画像を Graphium のメディア層にアップロードする処理 */
  uploadImage?: (file: File) => Promise<string>;
};

// プレースホルダ: 角括弧やコロン等は markdown の特別構文に当たるため避ける。
// 二重波括弧は CommonMark / Obsidian いずれも素通しする。
const SENTINEL_OPEN = "{{GWLINK_";
const SENTINEL_CLOSE = "}}";
const SENTINEL_REGEX = /\{\{GWLINK_(\d+)\}\}/g;

export type WikiLinkRef = {
  /** リンク先のノート名 */
  target: string;
  /** 表示用エイリアス */
  display: string;
};

function parseWikiLinkInner(inner: string): WikiLinkRef {
  const pipe = inner.indexOf("|");
  let target = inner;
  let display: string | undefined;
  if (pipe >= 0) {
    target = inner.slice(0, pipe);
    display = inner.slice(pipe + 1);
  }
  // 見出しアンカー: "Target#Heading" → target は Target のみ
  const hash = target.indexOf("#");
  if (hash >= 0) {
    if (display === undefined) display = target;
    target = target.slice(0, hash);
  }
  // NFC 正規化: NFD 混じりのソース（macOS で編集されたファイル等）を吸収する
  return { target: normalizeNfc(target.trim()), display: normalizeNfc((display ?? target).trim()) };
}

/**
 * 照合キーの正規化。macOS のファイルシステムはファイル名を NFD（濁点・半濁点の
 * 分解形）で返すため、本文中の `[[リンク]]`（通常 NFC）と素の文字列比較をすると
 * 濁点入りの日本語タイトルが全て不一致になる。必ず NFC に揃えてから比較する。
 */
function normalizeKey(s: string): string {
  return normalizeNfc(s.trim()).toLowerCase();
}

/**
 * Pass 1: MD ファイル 1 個を Graphium ノートに変換する。
 * `[[Link]]` はプレースホルダに置き換え、wikilinks リストとして返す。
 */
export async function importMarkdownToGraphiumDoc(
  file: File,
  options: MarkdownImportOptions = {},
): Promise<{ doc: GraphiumDocument; wikilinks: WikiLinkRef[] }> {
  // NFC 正規化: macOS の File.name は NFD で来るため、そのままタイトルにすると
  // アプリ内の照合（[[リンク]] 解決・メンションのタイトル一致）が全て狂う
  const baseTitle = file.name.replace(/\.(md|markdown)$/i, "").normalize("NFC") || "Untitled";
  const raw = await file.text();

  const { frontmatter, body } = splitFrontmatter(raw);

  // コードの中の [[ ]]（bash の条件式など）や ![ ]( ) は、リンクや画像として扱わない
  const { text: masked, codes } = maskCodeRegions(body);
  const normalized = normalizeObsidianEmbeds(masked);
  const orderedImageUrls: string[] = [];
  const withImagesRewritten = await rewriteImageReferences(normalized, options, orderedImageUrls);

  const wikilinks: WikiLinkRef[] = [];
  const taken = takenSlots(unmaskCodeRegions(withImagesRewritten, codes), "GWLINK");
  const linked = withImagesRewritten.replace(/\[\[([^\[\]]+)\]\]/g, (_m, inner: string) => {
    const ref = parseWikiLinkInner(unmaskCodeRegions(inner, codes));
    const idx = pushToFreeSlot(wikilinks, ref, taken);
    return `${SENTINEL_OPEN}${idx}${SENTINEL_CLOSE}`;
  });
  const withSentinels = unmaskCodeRegions(linked, codes);

  const schema = BlockNoteSchema.create({
    blockSpecs: defaultBlockSpecs,
    styleSpecs: { ...defaultStyleSpecs, ...scriptStyleSpecs },
  });
  const editor = BlockNoteEditor.create({ schema });
  // 数式（$$ ... $$ / \( ... \)）は素の tryParse では壊れるので数式対応版を通す。
  // 上付き・下付きの <sup> / <sub> もここで拾われる。
  // wikilink のセンチネル（{{GWLINK_n}}）とはプレフィックスが違うので干渉しない。
  const blocks = parseMarkdownToBlocksWithMath(editor, withSentinels);

  // BlockNote の HTMLToBlocks は detached document 上で `imageElement.src` を読むため、
  // `media-server://` のような独自スキームは解決時に消えて空 URL になる。出現順で
  // 引き当てた upload URL を image ブロックに復元する（docx-import と同じ救済）。
  const fixedBlocks = orderedImageUrls.length > 0
    ? rewriteImageUrls(blocks as any[], orderedImageUrls)
    : (blocks as any[]);

  const finalBlocks: any[] = [];
  if (frontmatter !== null && frontmatter.trim().length > 0) {
    finalBlocks.push({
      id: crypto.randomUUID(),
      type: "codeBlock",
      props: { language: "yaml" },
      content: [{ type: "text", text: frontmatter, styles: {} }],
      children: [],
    });
  }
  finalBlocks.push(...fixedBlocks);

  const now = new Date().toISOString();
  return {
    doc: stampDocumentVersion({
      version: BASE_DOCUMENT_VERSION,
      title: baseTitle,
      pages: [{
        id: crypto.randomUUID(),
        title: baseTitle,
        blocks: finalBlocks,
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      }],
      createdAt: now,
      modifiedAt: now,
      source: "human",
    }),
    wikilinks,
  };
}

/**
 * Pass 2: プレースホルダを実リンクに置換する。
 * - 解決済: 青字 `@display` の inline と reference 型 BlockLink を追加
 * - 未解決: 元の `[[Link]]` テキストに戻す
 * リンク 1 個を戻すのは 1 回だけ（パースの途中で本文の文字がプレースホルダと同じ形になっても、複製しない）
 */
export function resolveWikiLinks(
  doc: GraphiumDocument,
  wikilinks: WikiLinkRef[],
  resolver: (target: string) => string | null,
): GraphiumDocument {
  const knowledgeLinks: BlockLink[] = [...(doc.pages[0].knowledgeLinks as BlockLink[])];
  const rest = [...wikilinks];
  const newBlocks = (doc.pages[0].blocks as any[]).map((block) =>
    rewriteBlockSentinels(block, rest, resolver, knowledgeLinks),
  );
  return {
    ...doc,
    pages: [{
      ...doc.pages[0],
      blocks: newBlocks,
      knowledgeLinks,
    }, ...doc.pages.slice(1)],
    modifiedAt: new Date().toISOString(),
  };
}

/** 既存ノートをリンク解決の対象にするための最小情報（NoteIndexEntry 互換） */
export type ExistingNoteEntry = {
  noteId: string;
  title: string;
  modifiedAt?: string;
};

/**
 * `[[target]]` → noteId の解決関数を組み立てる。
 * 優先順: 今回のインポートで作成したノート（ファイル baseName 一致）→
 * 既存ノート（タイトル一致）。照合はどちらも大文字小文字・前後空白を無視する。
 * 既存ノートに同名が複数ある場合は modifiedAt が最新のものを選ぶ（決定的にするため）。
 */
export function buildWikiLinkResolver(
  importedByBaseName: ReadonlyMap<string, string>,
  existingNotes: ReadonlyArray<ExistingNoteEntry>,
): (target: string) => string | null {
  // 両側のキーを normalizeKey（NFC + lowercase）に揃える。呼び出し側のキー形式に
  // 依存しない（macOS の NFD ファイル名 vs NFC 本文の不一致をここで吸収する）
  const imported = new Map<string, string>();
  for (const [baseName, noteId] of importedByBaseName) {
    imported.set(normalizeKey(baseName), noteId);
  }
  const byTitle = new Map<string, ExistingNoteEntry>();
  for (const note of existingNotes) {
    const key = normalizeKey(note.title);
    if (!key) continue;
    const prev = byTitle.get(key);
    if (!prev || (note.modifiedAt ?? "") > (prev.modifiedAt ?? "")) byTitle.set(key, note);
  }
  return (target: string) => {
    const key = normalizeKey(target);
    return imported.get(key) ?? byTitle.get(key)?.noteId ?? null;
  };
}

export type WikiLinkResolutionResult = {
  /** noteId → 解決適用後の doc。wikilinks を含むノートは未解決でも必ず含まれる */
  updates: Map<string, GraphiumDocument>;
  resolvedCount: number;
  unresolvedCount: number;
};

/**
 * Pass 2 をインポート済みノート全件に適用する。
 * wikilinks を 1 つでも含むノートは、解決の成否によらず必ず updates に含める。
 * 渡す doc はプレースホルダ（{{GWLINK_n}}）つきのもの。保存するのは必ずここを通した doc にする。
 */
export function applyWikiLinkResolution(
  docs: ReadonlyMap<string, { doc: GraphiumDocument; wikilinks: WikiLinkRef[] }>,
  resolver: (target: string) => string | null,
): WikiLinkResolutionResult {
  const updates = new Map<string, GraphiumDocument>();
  let resolvedCount = 0;
  let unresolvedCount = 0;
  const countingResolver = (target: string): string | null => {
    const id = resolver(target);
    if (id) resolvedCount++;
    else unresolvedCount++;
    return id;
  };
  for (const [noteId, { doc, wikilinks }] of docs) {
    if (wikilinks.length === 0) continue;
    updates.set(noteId, resolveWikiLinks(doc, wikilinks, countingResolver));
  }
  return { updates, resolvedCount, unresolvedCount };
}

// File だけでなく IntakeFile（実体を遅延取得する形）でも name さえあれば判定できるよう、
// 名前だけを持つ最小限の形を受け付ける
export function isMarkdownFile(file: { name: string }): boolean {
  return /\.(md|markdown)$/i.test(file.name);
}

// ──────────────────────────────────────────────
// 内部実装
// ──────────────────────────────────────────────

function splitFrontmatter(raw: string): { frontmatter: string | null; body: string } {
  if (!raw.startsWith("---\n") && !raw.startsWith("---\r\n")) {
    return { frontmatter: null, body: raw };
  }
  const afterFirst = raw.replace(/^---\r?\n/, "");
  const m = afterFirst.match(/\r?\n---\r?\n/);
  if (!m || m.index === undefined) return { frontmatter: null, body: raw };
  const fm = afterFirst.slice(0, m.index);
  const body = afterFirst.slice(m.index + m[0].length);
  return { frontmatter: fm, body };
}

function normalizeObsidianEmbeds(md: string): string {
  return md.replace(/!\[\[([^\[\]]+)\]\]/g, (_m, inner: string) => {
    const pipe = inner.indexOf("|");
    const path = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
    return `![](${encodeMarkdownUrl(path)})`;
  });
}

function encodeMarkdownUrl(p: string): string {
  return p.replace(/ /g, "%20");
}

type ImageRef = { start: number; end: number; alt: string; url: string };

/** 「from 以降で最初に見つかる位置」を引く関数に、結果の使い回しを付ける（位置は単調に増える前提） */
function memoFind(find: (from: number) => number): (pos: number) => number {
  let from = -1;
  let res = -1;
  return (pos) => {
    if (from >= 0 && pos >= from && (res < 0 || pos <= res)) return res;
    from = pos;
    res = find(pos);
    return res;
  };
}

/**
 * `![alt](url "title")` を出現順に探す。正規表現の `[^\]]*` などは閉じない `![` の繰り返しで
 * 2 次になる（長さの上限を置くと長い data: URL が当たらなくなり、画像ブロックとの順序がずれる）ので、
 * 「次の `]`・URL の終端・引用符」を使い回す線形の走査にしている。意味は従来の
 * /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g と同じ。
 */
function scanImageRefs(md: string): ImageRef[] {
  const n = md.length;
  const isWs = (c: string) => /\s/.test(c);
  const closeBracket = memoFind((from) => md.indexOf("]", from));
  const urlStop = memoFind((from) => {
    let k = from;
    while (k < n && md[k] !== ")" && !isWs(md[k])) k++;
    return k;
  });
  const nonWs = memoFind((from) => {
    let k = from;
    while (k < n && isWs(md[k])) k++;
    return k;
  });
  const quote = memoFind((from) => md.indexOf('"', from));

  const refs: ImageRef[] = [];
  let i = md.indexOf("![");
  while (i >= 0) {
    const cb = closeBracket(i + 2);
    if (cb < 0) break; // これ以降に `]` は無い
    let end = -1;
    let url = "";
    if (md[cb + 1] === "(") {
      const j = cb + 2;
      const stop = urlStop(j);
      if (stop > j && stop < n) {
        url = md.slice(j, stop);
        if (md[stop] === ")") {
          end = stop + 1;
        } else {
          const k = nonWs(stop);
          if (md[k] === '"') {
            const q = quote(k + 1);
            if (q >= 0 && md[q + 1] === ")") end = q + 2;
          }
        }
      }
    }
    if (end >= 0) {
      refs.push({ start: i, end, alt: md.slice(i + 2, cb), url });
      i = md.indexOf("![", end);
    } else {
      i = md.indexOf("![", i + 1);
    }
  }
  return refs;
}

export async function rewriteImageReferences(
  md: string,
  options: MarkdownImportOptions,
  orderedImageUrls: string[],
): Promise<string> {
  if (!options.resolveImage || !options.uploadImage) return md;

  const matches = scanImageRefs(md);
  if (matches.length === 0) return md;

  const replacements = new Map<string, string>();
  for (const ref of matches) {
    if (replacements.has(ref.url)) continue;
    try {
      // 壊れたパーセント符号（%E0 など）で例外になるので try の中で復号する
      const url = decodeURIComponent(ref.url);
      if (/^[a-z]+:\/\//i.test(url) || url.startsWith("data:")) continue;
      const file = await options.resolveImage(url);
      if (!file) continue;
      const newUrl = await options.uploadImage(file);
      replacements.set(ref.url, newUrl);
    } catch (err) {
      console.warn("[markdown-import] image resolve failed:", ref.url, err);
    }
  }

  // 出現順で upload URL を控える（docx-import 側の救済処理が image ブロックの順番で
  // 当てに行くため、source ↔ block の順序が一致するようにここで蓄積する）。
  // 解決済 URL はプレースホルダ data URL に書き換えて、BlockNote の URL 正規化を回避する。
  let out = "";
  let pos = 0;
  for (const { start, end, alt, url } of matches) {
    out += md.slice(pos, start);
    pos = end;
    const replaced = replacements.get(url);
    if (replaced) {
      const idx = orderedImageUrls.length;
      orderedImageUrls.push(replaced);
      const placeholder = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' data-graphium-idx='${idx}'/>`;
      out += `![${alt}](${placeholder})`;
      continue;
    }
    // 既に http(s) / data など解決済の URL は出現順記録のみ行い、source は変更しない。
    const lower = url.toLowerCase();
    if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("data:")) {
      orderedImageUrls.push(url);
    }
    out += `![${alt}](${url})`;
  }
  return out + md.slice(pos);
}

/** docx-import と同じ救済処理: image ブロックの url を出現順で差し替える */
function rewriteImageUrls(blocks: any[], orderedSrcs: string[]): any[] {
  let cursor = 0;
  const visit = (b: any): any => {
    if (!b || typeof b !== "object") return b;
    let next = b;
    if (b.type === "image" && cursor < orderedSrcs.length) {
      const src = orderedSrcs[cursor++];
      if (src) next = { ...b, props: { ...(b.props ?? {}), url: src } };
    }
    if (Array.isArray(b.children) && b.children.length > 0) {
      next = { ...next, children: b.children.map(visit) };
    }
    return next;
  };
  return blocks.map(visit);
}

function rewriteBlockSentinels(
  block: any,
  wikilinks: WikiLinkRef[],
  resolver: (target: string) => string | null,
  knowledgeLinks: BlockLink[],
): any {
  if (!block) return block;
  const newBlock = { ...block };
  if (Array.isArray(block.content)) {
    newBlock.content = expandSentinelInlines(block.content, block.id, wikilinks, resolver, knowledgeLinks);
  } else if (block.type === "table" && Array.isArray(block.content?.rows)) {
    // 表の中身は行とセルに分かれている。セルは { type: "tableCell", content } か、文字の並びそのもの
    const expand = (inlines: any[]) =>
      expandSentinelInlines(inlines, block.id, wikilinks, resolver, knowledgeLinks);
    newBlock.content = {
      ...block.content,
      rows: block.content.rows.map((row: any) => ({
        ...row,
        cells: (row.cells ?? []).map((cell: any) =>
          Array.isArray(cell)
            ? expand(cell)
            : Array.isArray(cell?.content)
              ? { ...cell, content: expand(cell.content) }
              : cell,
        ),
      })),
    };
  }
  if (Array.isArray(block.children) && block.children.length > 0) {
    newBlock.children = block.children.map((c: any) =>
      rewriteBlockSentinels(c, wikilinks, resolver, knowledgeLinks),
    );
  }
  return newBlock;
}

function expandSentinelInlines(
  inlines: any[],
  sourceBlockId: string,
  wikilinks: WikiLinkRef[],
  resolver: (target: string) => string | null,
  knowledgeLinks: BlockLink[],
): any[] {
  const result: any[] = [];
  for (const inline of inlines) {
    if (!inline || typeof inline !== "object" || inline.type !== "text" || typeof inline.text !== "string") {
      result.push(inline);
      continue;
    }
    const text: string = inline.text;
    if (!text.includes(SENTINEL_OPEN)) {
      result.push(inline);
      continue;
    }
    let lastIdx = 0;
    SENTINEL_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SENTINEL_REGEX.exec(text)) !== null) {
      const before = text.slice(lastIdx, m.index);
      if (before) result.push({ ...inline, text: before });
      const refIdx = Number(m[1]);
      const ref = wikilinks[refIdx];
      delete wikilinks[refIdx];
      if (!ref) {
        result.push({ ...inline, text: m[0] });
      } else {
        const resolvedNoteId = resolver(ref.target);
        if (resolvedNoteId) {
          result.push({
            type: "text",
            text: `@${ref.display}`,
            styles: { ...(inline.styles ?? {}), textColor: "blue" },
          });
          knowledgeLinks.push({
            id: `link-${Date.now()}-${knowledgeLinks.length}`,
            sourceBlockId,
            targetBlockId: "",
            targetNoteId: resolvedNoteId,
            type: "reference",
            layer: "knowledge",
            createdBy: "system",
          });
        } else {
          const restored = ref.display === ref.target
            ? `[[${ref.target}]]`
            : `[[${ref.target}|${ref.display}]]`;
          result.push({ ...inline, text: restored });
        }
      }
      lastIdx = m.index + m[0].length;
    }
    const tail = text.slice(lastIdx);
    if (tail) result.push({ ...inline, text: tail });
  }
  return result;
}
