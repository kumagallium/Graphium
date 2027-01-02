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
import { inlineContentToText } from "../markdown-export/inline-text";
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
  const embeds = new Map<string, string>();
  const normalized = normalizeObsidianEmbeds(masked, embeds);
  const images = await rewriteImageReferences(normalized, options, embeds);

  const schema = BlockNoteSchema.create({
    blockSpecs: defaultBlockSpecs,
    styleSpecs: { ...defaultStyleSpecs, ...scriptStyleSpecs },
  });
  const editor = BlockNoteEditor.create({ schema });

  let wikilinks: WikiLinkRef[] = [];
  // asText: 画像ブロックにならなかった画像（表のセル内・文中）の番号。目印の文字にして読む
  const parse = (asText: ReadonlySet<number>): any[] => {
    wikilinks = [];
    const source = images.markdown(asText);
    const taken = takenSlots(unmaskCodeRegions(source, codes), "GWLINK");
    const linked = source.replace(/\[\[([^\[\]]+)\]\]/g, (_m, inner: string) => {
      const ref = parseWikiLinkInner(unmaskCodeRegions(inner, codes));
      const idx = pushToFreeSlot(wikilinks, ref, taken);
      return `${SENTINEL_OPEN}${idx}${SENTINEL_CLOSE}`;
    });
    // 数式（$$ ... $$ / \( ... \)）は素の tryParse では壊れるので数式対応版を通す。
    // 上付き・下付きの <sup> / <sub> もここで拾われる。
    // wikilink のセンチネル（{{GWLINK_n}}）とはプレフィックスが違うので干渉しない。
    return parseMarkdownToBlocksWithMath(editor, unmaskCodeRegions(linked, codes));
  };

  let blocks = parse(new Set());
  const dropped = images.droppedFrom(blocks);
  if (dropped.size > 0) blocks = parse(dropped);
  const fixedBlocks = images.restore(blocks, (written) => unmaskCodeRegions(written, codes));

  // 書き出しが本文の先頭に足した題の見出しは、題と二重になるので外す
  const head = fixedBlocks[0];
  if (
    head?.type === "heading" && head.props?.level === 1 && !head.children?.length &&
    normalizeNfc(inlineContentToText(head.content).trim()) === baseTitle.trim()
  ) {
    fixedBlocks.shift();
  }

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

/** written には、行き先ごとの元の書き方を控える（画像が見つからないときに戻す） */
function normalizeObsidianEmbeds(md: string, written: Map<string, string>): string {
  return md.replace(/!\[\[([^\[\]]+)\]\]/g, (full, inner: string) => {
    const pipe = inner.indexOf("|");
    const path = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
    const url = encodeMarkdownUrl(path);
    written.set(url, full);
    return `![](${url})`;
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

type ImageSlot = {
  start: number;
  end: number;
  alt: string;
  /** 元の書き方 */
  written: string;
  /** 元の行き先 */
  source: string;
  /** 画像ブロックに入れる URL（アップロード先か、元の行き先） */
  url: string;
  /** 探したが見つからなかった */
  missing: boolean;
  /** 文中にあってブロックにならなかったとき、画像ブロックにできるか */
  loadable: boolean;
};

// 画像 1 つごとの仮の行き先。番号で対応させるので、順番がずれたり欠けたりしても入れ違わない。
// BlockNote は独自スキームや空白を含む URL を落とすので、解決されない https にする
const IMAGE_HOLDER = "https://graphium-import.invalid/img/";
const IMAGE_HOLDER_RE = /^https:\/\/graphium-import\.invalid\/img\/(\d+)(?:\.\w+)?$/;
const IMAGE_SENTINEL_RE = /\{\{GWIMG_(\d+)\}\}/g;

/**
 * 画像参照を番号つきの仮の行き先に置き換える準備をする。取り込める画像はアップロードする。
 * 戻り値の restore が、仮の行き先を本来の URL に戻す。見つからなかった画像は元の書き方の文字にする。
 */
export async function rewriteImageReferences(
  md: string,
  options: MarkdownImportOptions,
  embeds: ReadonlyMap<string, string> = new Map(),
) {
  const matches = scanImageRefs(md);
  const uploaded = new Map<string, string>();
  const missing = new Set<string>();
  const { resolveImage, uploadImage } = options;

  if (resolveImage && uploadImage) {
    for (const ref of matches) {
      if (uploaded.has(ref.url) || missing.has(ref.url)) continue;
      try {
        // 壊れたパーセント符号（%E0 など）で例外になるので try の中で復号する
        const url = decodeURIComponent(ref.url);
        if (/^[a-z]+:\/\//i.test(url) || url.startsWith("data:")) continue;
        const file = await resolveImage(url);
        if (file) uploaded.set(ref.url, await uploadImage(file));
        else missing.add(ref.url);
      } catch (err) {
        missing.add(ref.url);
        console.warn("[markdown-import] image resolve failed:", ref.url, err);
      }
    }
  }

  const slots = new Map<number, ImageSlot>();
  const used: true[] = [];
  const taken = takenSlots(md, "GWIMG");
  for (const { start, end, alt, url } of matches) {
    // "\![" は画像ではない。括弧や <> を含む行き先は走査が途中で切れるので触らない
    let slashes = 0;
    while (md[start - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 1) continue;
    const newUrl = uploaded.get(url);
    if (!newUrl && !missing.has(url) && /[(<]/.test(url)) continue;
    slots.set(pushToFreeSlot(used, true, taken), {
      start,
      end,
      alt,
      written: embeds.get(url) ?? md.slice(start, end),
      source: url,
      url: newUrl ?? url,
      missing: missing.has(url),
      loadable: Boolean(newUrl) || /^(?:https?:\/\/|data:)/i.test(url),
    });
  }

  return {
    /** asText の番号と、見つからなかった画像は、目印の文字にする */
    markdown(asText: ReadonlySet<number>): string {
      let out = "";
      let pos = 0;
      for (const [index, slot] of slots) {
        // 動画は拡張子で見分けられるので、仮の行き先にも残す
        const ext = /\.\w{2,5}(?=$|[?#])/.exec(slot.source)?.[0] ?? "";
        const replacement =
          slot.missing || asText.has(index)
            ? `{{GWIMG_${index}}}`
            : `![${slot.alt}](${IMAGE_HOLDER}${index}${ext})`;
        out += md.slice(pos, slot.start) + replacement;
        pos = slot.end;
      }
      return out + md.slice(pos);
    },
    /** 画像ブロックにならなかった画像の番号 */
    droppedFrom(blocks: any[]): Set<number> {
      const found = new Set<number>();
      const visit = (b: any) => {
        const m = IMAGE_HOLDER_RE.exec(String(b?.props?.url ?? ""));
        if (m) found.add(Number(m[1]));
        b?.children?.forEach(visit);
      };
      blocks.forEach(visit);
      return new Set([...slots].filter(([i, slot]) => !slot.missing && !found.has(i)).map(([i]) => i));
    },
    /** 仮の行き先を本来の URL に、目印を画像ブロックか元の書き方に戻す */
    restore(blocks: any[], unmask: (written: string) => string): any[] {
      return restoreImages(blocks, slots, unmask);
    },
  };
}

function restoreImages(
  blocks: any[],
  slots: ReadonlyMap<number, ImageSlot>,
  unmask: (written: string) => string,
): any[] {
  return blocks.flatMap((block) => {
    const lifted: any[] = [];
    const inlines = (list: any[]): any[] => {
      const out: any[] = [];
      for (const inline of list) {
        if (inline?.type === "link" && Array.isArray(inline.content)) {
          const content = inlines(inline.content);
          if (content.length > 0) out.push({ ...inline, content });
          continue;
        }
        if (inline?.type !== "text" || !inline.text.includes("{{GWIMG_")) {
          out.push(inline);
          continue;
        }
        const text = inline.text.replace(IMAGE_SENTINEL_RE, (full: string, n: string) => {
          const slot = slots.get(Number(n));
          if (!slot) return full;
          if (slot.missing || !slot.loadable) return unmask(slot.written);
          lifted.push(imageBlock(slot, unmask));
          return "";
        });
        if (text.trim()) out.push({ ...inline, text });
      }
      return out;
    };

    const next = { ...block };
    const holder = IMAGE_HOLDER_RE.exec(String(block.props?.url ?? ""));
    const slot = holder ? slots.get(Number(holder[1])) : undefined;
    if (slot) next.props = { ...block.props, url: slot.url };

    if (Array.isArray(block.content)) {
      next.content = inlines(block.content);
    } else if (Array.isArray(block.content?.rows)) {
      next.content = {
        ...block.content,
        rows: block.content.rows.map((row: any) => ({
          ...row,
          cells: (row.cells ?? []).map((cell: any) =>
            Array.isArray(cell)
              ? inlines(cell)
              : Array.isArray(cell?.content)
                ? { ...cell, content: inlines(cell.content) }
                : cell,
          ),
        })),
      };
    }
    const children = block.children?.length ? restoreImages(block.children, slots, unmask) : [];
    next.children = children;

    if (lifted.length === 0) return [next];
    // 箇条書きは後ろに並べると番号が切れるので、子として直下に置く
    if (/ListItem$/.test(block.type)) return [{ ...next, children: [...lifted, ...children] }];
    // 画像だけだった段落・引用は残さない
    const empty = (block.type === "paragraph" || block.type === "quote") && next.content.length === 0 && children.length === 0;
    return empty ? lifted : [next, ...lifted];
  });
}

function imageBlock(slot: ImageSlot, unmask: (written: string) => string): any {
  const video = /\.(mp4|webm|mov|m4v|ogv)(?=$|[?#])/i.test(slot.source);
  return {
    id: crypto.randomUUID(),
    type: video ? "video" : "image",
    props: { url: slot.url, name: unmask(slot.alt) },
    children: [],
  };
}

/** 元の書き方（[[題]] か [[題|表示名]]） */
function wikiLinkSource(ref: WikiLinkRef): string {
  return ref.display === ref.target ? `[[${ref.target}]]` : `[[${ref.target}|${ref.display}]]`;
}

function rewriteBlockSentinels(
  block: any,
  wikilinks: WikiLinkRef[],
  resolver: (target: string) => string | null,
  knowledgeLinks: BlockLink[],
): any {
  if (!block) return block;
  const newBlock = { ...block };
  // 画像の説明の [[ ]] はリンクにできないので、元の文字に戻す
  const name = block.props?.name;
  if (typeof name === "string" && name.includes(SENTINEL_OPEN)) {
    newBlock.props = {
      ...block.props,
      name: name.replace(SENTINEL_REGEX, (full: string, n: string) => {
        const ref = wikilinks[Number(n)];
        delete wikilinks[Number(n)];
        return ref ? wikiLinkSource(ref) : full;
      }),
    };
  }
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
          result.push({ ...inline, text: wikiLinkSource(ref) });
        }
      }
      lastIdx = m.index + m[0].length;
    }
    const tail = text.slice(lastIdx);
    if (tail) result.push({ ...inline, text: tail });
  }
  return result;
}
