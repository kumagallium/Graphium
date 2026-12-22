// ノート間の派生関係からネットワークグラフデータを構築
// 2ホップ以内の関係ノードを抽出

import type { GraphiumDocument, GraphiumFile, WikiKind } from "../../lib/document-types";
import type { MediaIndex, MediaType } from "../asset-browser/media-index";
import type { GraphiumIndex } from "../navigation/index-file";
import { noteLinkKind } from "../../lib/note-link-kind";
import { docLinkViewOf, type DocLinkViewOf } from "./doc-link-view";
import { parseExternalSource, type ExternalSourceKind } from "./external-source";
import { summarizeWikiGrowth, type WikiGrowthSummary } from "./growth-summary";
import { normalizeNoteContexts } from "../note-context/context-tags";
import { t } from "../../i18n";

export type NoteNode = {
  id: string;
  title: string;
  isCurrent: boolean;
  /** 現在ノートからのホップ数（0=自分, 1=直接, 2=2ホップ） */
  hop: number;
  /** Knowledge（旧 Wiki）ドキュメントかどうか（グラフ上で別色・別形状にする） */
  isWiki?: boolean;
  /** Knowledge の kind（kind 別に色分けする） */
  wikiKind?: WikiKind;
  /** 外部ソース種別（pdf:/url:/document:/conversation:/chat: prefix が付いた derivedFromNotes 由来 / media: prefix の使用メディア）。 */
  external?: "pdf" | "url" | "document" | "conversation" | "chat" | "memo" | "media";
  /** 外部リンク先 URL（PDF は CDN URL、URL は元 URL）。クリックで新規タブで開く。 */
  externalUrl?: string;
  /** external === "media" のときの MediaIndex の fileId（サムネイル解決やクリック時の参照に使う） */
  mediaFileId?: string;
  /** external === "media" のときのメディア種別（画像はサムネイル表示、それ以外はアイコン） */
  mediaType?: MediaType;
  /** wiki ノードの成長サマリ（Layer 1 の wiki_* 操作。hover のフルラベルに出す）。
   *  フル docs を持つ buildNoteGraph でのみ付与（index 駆動の buildGlobalGraph は不可）。 */
  growth?: WikiGrowthSummary;
  /** ユーザーの文脈ラベル（NoteIndexEntry.noteContexts の正規化済みコピー）。
   *  全ノードグラフの「文脈で色分け」モードと文脈絞り込みに使う。
   *  index 駆動の buildGlobalGraph でのみ付与（2ホップグラフでは未設定）。 */
  noteContexts?: string[];
  /**
   * 共有ライブラリ由来の仮想ノード種別。
   *  - "shared"   : このノートの派生元（forkedFrom）にあたる共有エントリ
   *  - "proposal" : このノートの共有コピーに来ている「変更の提案」
   * 手元のノート ID 空間に無いため、ノート周辺グラフ（buildNoteGraph）にだけ
   * 出す想定（buildGlobalGraph には出さない）。src/features/sharing/note-shared-graph.ts
   * が組み立てて buildNoteGraph の結果に足す。
   */
  sharedKind?: "shared" | "proposal";
};

/** エッジが表す関係種別（将来、線種・色を分けるために使う想定）。
 *  - derived   : 派生（PROV 派生・ノート→Knowledge の取り込み・Concept→Atom など上流→下流）
 *  - used      : 素材利用（外部ソース pdf:/url:/document:/chat: → ノート）
 *  - reference : 参照（knowledge link）
 * buildNoteGraph（2ホップグラフ）・buildGlobalGraph（全ノードグラフ）どちらでも付与する。
 * ただし現状 UI 側（view.tsx）は relation による色分け・線種変更を行っていない
 * （エッジラベルには sourceBlockLabel の本文抜粋のみを表示する）。 */
export type EdgeRelation = "derived" | "used" | "reference";

export type NoteEdge = {
  source: string;
  target: string;
  /** 引用元ブロックのテキスト（派生元ブロック内容）。関係キー文字列は入れない。 */
  sourceBlockLabel?: string;
  /** 関係種別（derived / used / reference）。 */
  relation?: EdgeRelation;
  /** true なら破線で描く。shared / proposal ノードとの辺のみ（既定は実線）。 */
  dashed?: boolean;
  /** true なら細く薄い実線で描く（付けたメモの線など、控えめに見分けたいもの）。 */
  weak?: boolean;
};

export type NoteGraphData = {
  nodes: NoteNode[];
  edges: NoteEdge[];
  /**
   * グラフに自分の点を持たないページ → 代わりに示す点（buildGlobalGraph だけが作る）。
   * 全体グラフは要約などを載せず、素材にも `media:` の点が無いので、チャットで AI が
   * それを読んだ・引用したとき、元のノートや出典の点で示すために使う。
   * - 要約など載せない Knowledge（`<noteId>`）→ 派生元（derivedFromNotes のうち点のあるもの）
   * - 素材（`media:<fileId>`）→ 同じファイルの外部ソースの点（pdf: / document: / conversation:）、
   *   無ければ素材を使っているノート（usedIn のうち点のあるもの）
   */
  standIns?: ReadonlyMap<string, readonly string[]>;
  /** standIns のキーを題名で引く（引用の題名から参照が引けないときのため。同名は先のもの） */
  standInByTitle?: ReadonlyMap<string, string>;
};

/**
 * ドキュメント内のブロックからテキストを抽出する
 */
function extractBlockText(
  doc: GraphiumDocument | undefined,
  blockId: string | undefined,
): string | undefined {
  if (!doc || !blockId) return undefined;
  const MAX_LEN = 30;

  // 全ページのブロックを再帰探索
  for (const page of doc.pages) {
    const text = findBlockText(page.blocks, blockId);
    if (text) return text.length > MAX_LEN ? text.slice(0, MAX_LEN) + "…" : text;
  }
  return undefined;
}

/** ブロック配列から指定IDのブロックを探してテキストを返す */
function findBlockText(blocks: any[], targetId: string): string | undefined {
  for (const block of blocks) {
    if (block.id === targetId) {
      // テキスト系ブロック
      if (Array.isArray(block.content)) {
        const text = block.content
          .map((c: any) => (c.type === "text" ? c.text : ""))
          .join("")
          .trim();
        if (text) return text;
      }
      return block.type ?? "";
    }
    // 子ブロックを再帰探索
    if (Array.isArray(block.children) && block.children.length > 0) {
      const found = findBlockText(block.children, targetId);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * 近傍グラフを指定ホップ以内に絞る（表示側のホップ切り替え用）。
 * ノードは hop <= maxHop だけ残し、エッジは両端が残るものだけ残す。
 * maxHop が 2 以上なら元のデータをそのまま返す（参照を保つ）。
 */
export function limitGraphHops(data: NoteGraphData, maxHop: number): NoteGraphData {
  if (maxHop >= 2) return data;
  const nodes = data.nodes.filter((n) => n.hop <= maxHop);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = data.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  return { nodes, edges };
}

/**
 * 全ノートの派生関係から2ホップのネットワークグラフを構築
 */
export function buildNoteGraph(
  currentNoteId: string | null,
  files: GraphiumFile[],
  docs: Map<string, GraphiumDocument>,
  mediaIndex: MediaIndex | null = null,
  hiddenKinds: ReadonlySet<string> | null = null,
): NoteGraphData {
  // 使わない設定の種別（知見・洞察）は点にせず、その先へもたどらない。開いているページ自身は残す
  if (hiddenKinds && hiddenKinds.size > 0) {
    const shown = new Map([...docs].filter(([id, doc]) => {
      const kind = doc.source === "ai" ? doc.wikiMeta?.kind : undefined;
      return id === currentNoteId || !kind || !hiddenKinds.has(kind);
    }));
    const shownFiles = files.filter((f) => shown.has(f.id) || !docs.has(f.id));
    return buildNoteGraphWith(currentNoteId, shownFiles, shown, mediaIndex, docLinkViewOf);
  }
  return buildNoteGraphWith(currentNoteId, files, docs, mediaIndex, docLinkViewOf);
}

/** 関係の欄の読み取り用の姿の作り方を差し替えられる版（突き合わせテスト用。本番は buildNoteGraph） */
export function buildNoteGraphWith(
  currentNoteId: string | null,
  files: GraphiumFile[],
  docs: Map<string, GraphiumDocument>,
  mediaIndex: MediaIndex | null,
  viewOf: DocLinkViewOf,
): NoteGraphData {
  if (!currentNoteId) return { nodes: [], edges: [] };

  // 全エッジを収集（派生元 → 派生先の方向）
  const allEdges: NoteEdge[] = [];
  // 隣接リスト（双方向）
  const adjacency = new Map<string, Set<string>>();

  // relation は buildGlobalGraph と同じ意味論（derived / used / reference）。
  // sourceBlockLabel には本文抜粋（extractBlockText の結果）だけを入れる。
  // 関係キー文字列（"ingest" / "atomize" / "url" / "media" / ext.kind）は
  // relation に正規化し、ラベルには混入させない（内部キーが画面に出ないように）。
  const addEdge = (
    from: string,
    to: string,
    relation: EdgeRelation,
    sourceBlockLabel?: string,
  ) => {
    // 自己ループ（from === to）は描画しない。
    // 再生成でリネームされた知見が自分自身を source 引用すると、
    // knowledgeLinks の targetNoteId が自分を指す自己参照リンクになり得る
    // （実データで全 knowledgeLink の過半数が該当）。lineage-builder /
    // activity-graph-adapter と同様、ここで一律に弾く。
    if (from === to) return;
    allEdges.push({ source: from, target: to, sourceBlockLabel, relation });
    if (!adjacency.has(from)) adjacency.set(from, new Set());
    if (!adjacency.has(to)) adjacency.set(to, new Set());
    adjacency.get(from)!.add(to);
    adjacency.get(to)!.add(from);
  };

  // 存在するファイル ID のセット（孤児リンクを除外）
  const fileIds = new Set(files.map((f) => f.id));

  // 関係の欄の読み取り用の姿を、文書ごとに 1 回だけ作る
  const views = new Map(Array.from(docs, ([id, doc]) => [id, viewOf(id, doc)] as const));
  for (const [fileId, doc] of docs) {
    const view = views.get(fileId)!;
    // derivedFromNoteId: このノートの親（存在チェック）
    if (view.derivedFromNoteId && fileIds.has(view.derivedFromNoteId)) {
      // 派生元ブロックのテキストを取得
      const blockLabel = extractBlockText(
        docs.get(view.derivedFromNoteId),
        view.derivedFromBlockId,
      );
      addEdge(view.derivedFromNoteId, fileId, "derived", blockLabel);
    }
    // noteLinks: このノートの子（相手の派生元がこのノート）か、本文の @ でつないだだけの
    // 向きの無いつながり（参照として描く。lib/note-link-kind.ts）。存在チェックつき
    // 同じ (from,to) ペアが複数経路で来ても 1 本だけ採用するための dedup セット
    const edgeSeen = new Set<string>();
    if (view.noteLinks) {
      for (const link of view.noteLinks) {
        if (fileIds.has(link.targetNoteId)) {
          const key = `${fileId}->${link.targetNoteId}`;
          if (edgeSeen.has(key)) continue;
          edgeSeen.add(key);
          const blockLabel = extractBlockText(doc, link.sourceBlockId);
          const kind = noteLinkKind(fileId, views.get(link.targetNoteId)?.derivedFromNoteId);
          addEdge(fileId, link.targetNoteId, kind === "derivation" ? "derived" : "reference", blockLabel);
        }
      }
    }
    // knowledgeLinks(reference) もネットワークグラフではエッジとして表示する。
    // 来歴ビューは noteLinks のみ参照するため循環は起きない（PROV と知識参照を分離している）。
    for (const page of view.pages) {
      const knowledgeLinks = page.knowledgeLinks ?? [];
      for (const link of knowledgeLinks) {
        if (!link.targetNoteId || !fileIds.has(link.targetNoteId)) continue;
        const key = `${fileId}->${link.targetNoteId}`;
        if (edgeSeen.has(key)) continue;
        edgeSeen.add(key);
        const blockLabel = extractBlockText(doc, link.sourceBlockId);
        addEdge(fileId, link.targetNoteId, "reference", blockLabel);
      }
    }
    // Wiki の derivedFromNotes: Wiki → 派生元ノートのエッジ
    // pdf:/url:/document:/chat: 外部ソースは仮想ノードとして追加
    if (doc.source === "ai" && view.wikiMeta?.derivedFromNotes) {
      for (const sourceId of view.wikiMeta.derivedFromNotes) {
        const ext = parseExternalSource(sourceId);
        if (ext) {
          // 外部ソースはエッジ追加（fileIds チェック不要）。素材利用は "used"。
          addEdge(sourceId, fileId, "used");
        } else if (fileIds.has(sourceId)) {
          addEdge(sourceId, fileId, "derived");
        }
      }
    }
    // Atom / Topic の derivedFromClaims: Concept → Atom、Claim → Topic のエッジ
    if (
      doc.source === "ai" &&
      (doc.wikiMeta?.kind === "atom" || doc.wikiMeta?.kind === "topic") &&
      view.wikiMeta?.derivedFromClaims
    ) {
      for (const conceptId of view.wikiMeta.derivedFromClaims) {
        if (fileIds.has(conceptId)) {
          addEdge(conceptId, fileId, "derived");
        }
      }
    }
    // 知見の topicIds: 知見 → トピックの「参照」。AI が「この知見は主にこのトピックの話」と
    // 結んだもので、トピックの材料（derivedFromClaims）ではないので派生にはしない
    // （DATA_MODEL §3.1b）。同じ組に旧形式の派生があれば、重複除去で派生が残る
    if (doc.source === "ai" && doc.wikiMeta?.kind === "claim" && view.wikiMeta?.topicIds) {
      for (const topicId of view.wikiMeta.topicIds) {
        if (fileIds.has(topicId)) addEdge(fileId, topicId, "reference");
      }
    }
    // 通常ノートの top-level sourceUrl（url-to-prov 由来）→ 外部 URL ノードへのエッジ
    if (doc.source !== "ai" && view.sourceUrl) {
      addEdge(`url:${view.sourceUrl}`, fileId, "used");
    }
    // 通常ノートの top-level sourcePdfFileId（pdf-to-prov 由来）→ PDF ノードへのエッジ
    if (doc.source !== "ai" && view.sourcePdfFileId) {
      addEdge(`pdf:${view.sourcePdfFileId}`, fileId, "used");
    }
  }

  // 現在ノートで使用されているメディアを仮想ノードとしてエッジ追加。
  // 使用関係は MediaIndex.usedIn に集約されており、通常ノートの noteId は prefix なし、
  // Knowledge ノートは `wiki:{id}` の形で記録されている。
  if (currentNoteId && mediaIndex) {
    const usageKeys = [currentNoteId, `wiki:${currentNoteId}`];
    for (const m of mediaIndex.media) {
      if (!m.usedIn.some((u) => usageKeys.includes(u.noteId))) continue;
      if (
        m.type === "image" ||
        m.type === "video" ||
        m.type === "audio" ||
        m.type === "data" ||
        m.type === "other"
      ) {
        // 画像・動画・音声はサムネイル付きの media: ノードで表示する。
        // データの表（data）とその他のファイル（other）も同じ media: ノードで出し、
        // 種類アイコンで見分ける（クリックは素材を開く onOpenMedia に通る）。
        addEdge(`media:${m.fileId}`, currentNoteId, "used");
      } else if (m.type === "url") {
        // URL ブックマークを本文のインラインリンクで使った場合も、PROV 由来
        // （top-level sourceUrl）と同じ url: ノードで近接グラフに出す。URL 素材の
        // fileId は "url:<生URL>" なので m.url から同じ id を組み立てる。
        // これを入れないと、アセットグラフには URL が出るのに近接グラフには出ない
        // という素材タイプ間の不一致になる（usedIn ベースで両グラフの定義を揃える）。
        addEdge(`url:${m.url}`, currentNoteId, "used");
      } else if (m.type === "pdf") {
        // PDF は埋め込み（pdf ブロック）・@リンク引用どちらも usedIn 経由でここに来る。
        // pdf: ノードとして近接グラフに出す（アセットグラフと定義を揃える）。
        addEdge(`pdf:${m.fileId}`, currentNoteId, "used");
      } else if (m.type === "document") {
        // Word(.docx) 等の document 素材。埋め込み（file ブロック）・@リンク引用とも
        // usedIn 経由で document: ノードとして近接グラフに出す。
        addEdge(`document:${m.fileId}`, currentNoteId, "used");
      } else if (m.type === "conversation") {
        // AI との会話の素材。document と同じ形で conversation: ノードとして近接グラフに出す。
        addEdge(`conversation:${m.fileId}`, currentNoteId, "used");
      }
    }
  }

  // BFS で2ホップ以内のノードを取得
  const hopMap = new Map<string, number>();
  hopMap.set(currentNoteId, 0);
  const queue = [currentNoteId];

  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    const currentHop = hopMap.get(nodeId)!;
    if (currentHop >= 2) continue;

    const neighbors = adjacency.get(nodeId);
    if (!neighbors) continue;
    for (const neighbor of neighbors) {
      if (!hopMap.has(neighbor)) {
        hopMap.set(neighbor, currentHop + 1);
        queue.push(neighbor);
      }
    }
  }

  // ファイル名マップ
  const fileNameMap = new Map<string, string>();
  for (const f of files) {
    fileNameMap.set(f.id, f.name.replace(/\.(graphium|provnote)\.json$/, ""));
  }

  // 外部ソース解決用のメディアマップ（pdf は fileId キー、url ブックマークは url キー）。
  // 画像/動画/音声 のサムネイル表示用に type も保持する。
  const mediaByFileId = new Map<string, { name: string; url: string; type: MediaType }>();
  const mediaByUrl = new Map<string, string>();
  if (mediaIndex) {
    for (const m of mediaIndex.media) {
      mediaByFileId.set(m.fileId, { name: m.name, url: m.url, type: m.type });
      if (m.type === "url") mediaByUrl.set(m.url, m.name);
    }
  }

  // ノードを構築
  const nodeIds = new Set(hopMap.keys());
  const nodes: NoteNode[] = [];
  for (const [id, hop] of hopMap) {
    if (id.startsWith("pdf:")) {
      const fileId = id.slice(4);
      const m = mediaByFileId.get(fileId);
      nodes.push({
        id,
        title: m?.name ?? `PDF ${fileId.slice(0, 8)}`,
        isCurrent: false,
        hop,
        external: "pdf",
        externalUrl: m?.url,
      });
      continue;
    }
    if (id.startsWith("document:")) {
      // Word(.docx) など document 素材を Knowledge 化したソース。素材として開けるよう
      // fileId / 名前 / URL を解決する。
      const fileId = id.slice("document:".length);
      const m = mediaByFileId.get(fileId);
      nodes.push({
        id,
        title: m?.name ?? `Document ${fileId.slice(0, 8)}`,
        isCurrent: false,
        hop,
        external: "document",
        externalUrl: m?.url,
        mediaFileId: fileId,
        mediaType: m?.type,
      });
      continue;
    }
    if (id.startsWith("conversation:")) {
      // AI との会話の素材。document: と同じく素材として開けるよう fileId / 名前 / URL を解決する。
      const fileId = id.slice("conversation:".length);
      const m = mediaByFileId.get(fileId);
      nodes.push({
        id,
        title: m?.name ?? "AI conversation",
        isCurrent: false,
        hop,
        external: "conversation",
        externalUrl: m?.url,
        mediaFileId: fileId,
        mediaType: m?.type,
      });
      continue;
    }
    if (id.startsWith("chat:")) {
      // AI チャット由来のソース。開けるアセットは無いので表示のみ。
      nodes.push({
        id,
        title: "AI Chat",
        isCurrent: false,
        hop,
        external: "chat",
      });
      continue;
    }
    if (id.startsWith("memo:")) {
      // メモ由来のソース。chat: と同じく開けるアセットは無いので表示のみ。
      nodes.push({
        id,
        title: "Memo",
        isCurrent: false,
        hop,
        external: "memo",
      });
      continue;
    }
    if (id.startsWith("url:")) {
      const url = id.slice(4);
      nodes.push({
        id,
        title: mediaByUrl.get(url) ?? url,
        isCurrent: false,
        hop,
        external: "url",
        externalUrl: url,
      });
      continue;
    }
    if (id.startsWith("media:")) {
      const fileId = id.slice(6);
      const m = mediaByFileId.get(fileId);
      nodes.push({
        id,
        title: m?.name ?? `Media ${fileId.slice(0, 8)}`,
        isCurrent: false,
        hop,
        external: "media",
        externalUrl: m?.url,
        mediaFileId: fileId,
        mediaType: m?.type,
      });
      continue;
    }
    const title =
      docs.get(id)?.title ?? fileNameMap.get(id) ?? t("graph.unknownNote");
    const doc = docs.get(id);
    const isWiki = doc?.source === "ai";
    nodes.push({
      id,
      title,
      isCurrent: id === currentNoteId,
      hop,
      isWiki,
      wikiKind: isWiki ? doc?.wikiMeta?.kind : undefined,
      growth: isWiki ? summarizeWikiGrowth(doc) : undefined,
    });
  }

  // 関連エッジのみ抽出（両端が含まれるもの）
  const edges = allEdges.filter(
    (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
  );

  // 重複エッジ除去 + 相互参照（A→B と B→A）の片方向化。
  // 同じノード対が、PROV 由来エッジ（例: claim→atom の derivedFromClaims）と
  // Knowledge 参照（例: atom 本文の "Source Claims" の atom→claim）で二重に張られ、
  // エッジが過剰になる。無向で 1 本に畳んでグラフのごちゃつきを抑える。
  // 畳むときは関係の強い方（派生 > 素材利用 > 参照）を残す（buildGlobalGraph と同じ）。
  // 派生させた子は親の noteLinks（相手を読めないと参照に見える）と子の derivedFromNoteId
  // （派生）の 2 本で来るので、先に来た方を残すと読み込み順で線の種類が変わる
  const edgeByPair = new Map<string, NoteEdge>();
  for (const e of edges) {
    const undirectedKey =
      e.source < e.target
        ? `${e.source}|${e.target}`
        : `${e.target}|${e.source}`;
    const existing = edgeByPair.get(undirectedKey);
    if (
      existing &&
      RELATION_PRIORITY[existing.relation ?? "derived"] <= RELATION_PRIORITY[e.relation ?? "derived"]
    ) {
      continue;
    }
    edgeByPair.set(undirectedKey, e);
  }
  const uniqueEdges = Array.from(edgeByPair.values());

  return { nodes, edges: uniqueEdges };
}

// ── 全ノードグラフ（Obsidian 風グローバルグラフ） ──
//
// buildNoteGraph が「現在ノートから 2 ホップ」だったのに対し、こちらは
// インデックス（GraphiumIndex）を起点に全ノート・全エッジを一括構築する。
// 全 doc をメモリに載せずに済むよう、ノード／エッジはインデックスのみから組み立てる
// （外部ソース名の解決にだけ MediaIndex を任意で使う）。
//
// エッジには relation（derived / used / reference）を付与し、ビュー側で線種・色を分ける。

const RELATION_PRIORITY: Record<EdgeRelation, number> = {
  derived: 0,
  used: 1,
  reference: 2,
};

/**
 * インデックスから全ノードグラフを構築する。
 *
 * @param index     GraphiumIndex（ensureIndex で常時メモリにある想定）
 * @param mediaIndex 外部ソース（pdf:/url:）の表示名解決に使う。null なら ID から仮の名前を作る。
 * @param wikiMetas  ページ ID → wikiMeta の写し（知見の topicIds を読む）。索引には topicIds を
 *                   写していない（topicIds だけの保存は索引を更新しないので、写すと古くなる）ため、
 *                   アプリが常に持っている写しから「知見 → トピック」の参照線を張る。省略すると張らない。
 * @param hiddenKinds 点にしない種別（知見・洞察を使わない設定のとき）。チャットが使ったページは、
 *                   要約と同じく元のノート・素材の点で示す（standIns）。
 */
export function buildGlobalGraph(
  index: GraphiumIndex,
  mediaIndex: MediaIndex | null = null,
  wikiMetas: ReadonlyMap<string, { kind?: string; topicIds?: readonly string[] }> | null = null,
  hiddenKinds: ReadonlySet<string> | null = null,
): NoteGraphData {
  // ゴミ箱・アーカイブを除いた「見える」エントリだけを対象にする
  // （2ホップグラフの files 集合＝trash 除外、と揃える）。
  // 加えて、グラフ化する Knowledge は claim / atom / topic / answer のみに限定する。
  // summary（要約）はノートの派生物で関係グラフ上の価値が薄く、synthesis（発想）と
  // 旧 meta-atom は撤退済みレイヤ。これらは除外して「原料 → ノート → 結晶(claim/atom/topic/answer)」に絞る。
  // answer（問答）はトピックと同じく資料を直接読んで書く出典つきページなので残す
  // （以前は topic 導入時の絞り込みのまま漏れていて、全体グラフにだけ出なかった）。
  const entries = index.notes.filter(
    (e) =>
      !e.deletedAt &&
      !e.archivedAt &&
      !(
        e.wikiKind &&
        e.wikiKind !== "claim" &&
        e.wikiKind !== "atom" &&
        e.wikiKind !== "topic" &&
        e.wikiKind !== "answer"
      ) &&
      !(e.wikiKind && hiddenKinds?.has(e.wikiKind)),
  );
  const validIds = new Set(entries.map((e) => e.noteId));

  // 関係つきエッジを収集（同じ無向ペアは relation 優先度の高い 1 本に畳む）。
  type RawEdge = { source: string; target: string; relation: EdgeRelation };
  const edgeByPair = new Map<string, RawEdge>();
  const externalIds = new Map<string, ExternalSourceKind>();

  const addEdge = (source: string, target: string, relation: EdgeRelation) => {
    if (source === target) return; // 自己ループは描かない（buildNoteGraph と同様）
    const undirectedKey =
      source < target ? `${source}|${target}` : `${target}|${source}`;
    const existing = edgeByPair.get(undirectedKey);
    if (existing && RELATION_PRIORITY[existing.relation] <= RELATION_PRIORITY[relation]) {
      return; // 既により強い（または同等の）関係がある
    }
    edgeByPair.set(undirectedKey, { source, target, relation });
  };

  // noteLinks の線が派生か（相手の派生元が自分か）を見分けるための、ノート → 派生元
  const parentOf = new Map(index.notes.map((e) => [e.noteId, e.derivedFromNoteId]));

  for (const e of entries) {
    // outgoingLinks: prov 層＝派生、knowledge 層＝参照。方向は e → target。
    // ただし noteLinks から来た線は、相手が e から派生したときだけ派生で、それ以外
    // （本文の @ でつないだだけ）は向きの無いつながりなので参照として描く（lib/note-link-kind.ts）
    for (const link of e.outgoingLinks) {
      if (!validIds.has(link.targetNoteId)) continue; // 孤児／除外ノードへのリンクは捨てる
      const relation: EdgeRelation =
        link.layer !== "prov"
          ? "reference"
          : link.via === "noteLink" && noteLinkKind(e.noteId, parentOf.get(link.targetNoteId)) === "connection"
            ? "reference"
            : "derived";
      addEdge(e.noteId, link.targetNoteId, relation);
    }
    // Wiki の derivedFromNotes: 外部ソース→ノートは素材利用、通常ノート→Wiki は派生。
    if (e.derivedFromNotes) {
      for (const sid of e.derivedFromNotes) {
        const ext = parseExternalSource(sid);
        if (ext) {
          externalIds.set(sid, ext.kind);
          addEdge(sid, e.noteId, "used");
        } else if (validIds.has(sid)) {
          addEdge(sid, e.noteId, "derived");
        }
      }
    }
    // Wiki の derivedFromClaims: 知見 → 話題 / 知見 → 洞察 は派生（周辺グラフと同じ意味）。
    // outgoingLinks には出ない関係なので、ここで張らないと知見と話題が一切つながらない。
    if (e.derivedFromClaims) {
      for (const claimId of e.derivedFromClaims) {
        if (validIds.has(claimId)) addEdge(claimId, e.noteId, "derived");
      }
    }
    // 知見の topicIds: 知見 → トピックの参照（周辺グラフと同じ意味。派生にはしない）。
    // 保管・ゴミ箱のトピックは validIds に無いので線を張らない
    if (wikiMetas && e.wikiKind === "claim") {
      const meta = wikiMetas.get(e.noteId);
      if (meta?.kind === "claim" && meta.topicIds) {
        for (const topicId of meta.topicIds) {
          if (validIds.has(topicId)) addEdge(e.noteId, topicId, "reference");
        }
      }
    }
  }

  // 外部ソースの表示名解決用（pdf は fileId、url は生 URL がキー）。
  const mediaByFileId = new Map<string, { name: string; url: string }>();
  const mediaByUrl = new Map<string, string>();
  if (mediaIndex) {
    for (const m of mediaIndex.media) {
      mediaByFileId.set(m.fileId, { name: m.name, url: m.url });
      if (m.type === "url") mediaByUrl.set(m.url, m.name);
    }
  }

  // ノード構築。全エントリ（孤立ノートも含む）＋ 参照された外部ソース。
  const nodes: NoteNode[] = [];
  for (const e of entries) {
    const isWiki = e.source === "ai";
    nodes.push({
      id: e.noteId,
      title: e.title || t("nav.untitled"),
      isCurrent: false,
      hop: 0, // 全ノードグラフではホップ概念を使わない（kind で色分けする）
      isWiki,
      wikiKind: isWiki ? e.wikiKind : undefined,
      noteContexts: normalizeNoteContexts(e.noteContexts),
    });
  }
  for (const [id, kind] of externalIds) {
    if (kind === "pdf") {
      const fileId = id.slice("pdf:".length);
      const m = mediaByFileId.get(fileId);
      nodes.push({ id, title: m?.name ?? `PDF ${fileId.slice(0, 8)}`, isCurrent: false, hop: 0, external: "pdf", externalUrl: m?.url });
    } else if (kind === "document") {
      const fileId = id.slice("document:".length);
      const m = mediaByFileId.get(fileId);
      nodes.push({ id, title: m?.name ?? `Document ${fileId.slice(0, 8)}`, isCurrent: false, hop: 0, external: "document", externalUrl: m?.url, mediaFileId: fileId });
    } else if (kind === "conversation") {
      const fileId = id.slice("conversation:".length);
      const m = mediaByFileId.get(fileId);
      nodes.push({ id, title: m?.name ?? "AI conversation", isCurrent: false, hop: 0, external: "conversation", externalUrl: m?.url, mediaFileId: fileId });
    } else if (kind === "url") {
      const url = id.slice("url:".length);
      nodes.push({ id, title: mediaByUrl.get(url) ?? url, isCurrent: false, hop: 0, external: "url", externalUrl: url });
    } else if (kind === "memo") {
      nodes.push({ id, title: "Memo", isCurrent: false, hop: 0, external: "memo" });
    } else {
      // chat
      nodes.push({ id, title: "AI Chat", isCurrent: false, hop: 0, external: "chat" });
    }
  }

  const edges: NoteEdge[] = [...edgeByPair.values()].map((e) => ({
    source: e.source,
    target: e.target,
    relation: e.relation,
  }));

  const standIns = buildStandIns(index, mediaIndex, new Set(nodes.map((n) => n.id)));
  return { nodes, edges, standIns, standInByTitle: standInTitles(index, mediaIndex, standIns) };
}

/** standIns のキー → 題名の逆引き（要約は索引の題名、素材は素材の名前） */
function standInTitles(
  index: GraphiumIndex,
  mediaIndex: MediaIndex | null,
  standIns: ReadonlyMap<string, readonly string[]>,
): Map<string, string> {
  const out = new Map<string, string>();
  const put = (title: string | undefined, id: string) => {
    if (title && standIns.has(id) && !out.has(title)) out.set(title, id);
  };
  for (const e of index.notes) put(e.title, e.noteId);
  for (const m of mediaIndex?.media ?? []) put(m.name, `media:${m.fileId}`);
  return out;
}

/** 外部ソースの点のうち、素材のファイル ID をそのまま持つもの（素材の点の代わりに使える） */
const MEDIA_EXTERNAL_PREFIXES = ["pdf:", "document:", "conversation:"] as const;

/**
 * グラフに点を持たないページ → 代わりに示す点（NoteGraphData.standIns）。
 * 代わりの点が 1 つも無いページは入れない（呼び出し側は「グラフに無い」として数える）。
 */
export function buildStandIns(
  index: GraphiumIndex,
  mediaIndex: MediaIndex | null,
  nodeIds: ReadonlySet<string>,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const put = (id: string, targets: readonly string[]) => {
    const uniq = [...new Set(targets.filter((t) => t !== id && nodeIds.has(t)))];
    if (uniq.length > 0) out.set(id, uniq);
  };
  // 載せない Knowledge（要約など）。ゴミ箱・保管のものは読まれても示さない
  for (const e of index.notes) {
    if (nodeIds.has(e.noteId) || e.deletedAt || e.archivedAt) continue;
    if (e.derivedFromNotes) put(e.noteId, e.derivedFromNotes);
  }
  // 素材。外部ソースの点があればそれ、無ければ使っているノート
  for (const m of mediaIndex?.media ?? []) {
    const own = MEDIA_EXTERNAL_PREFIXES.map((p) => `${p}${m.fileId}`).filter((id) => nodeIds.has(id));
    put(`media:${m.fileId}`, own.length > 0 ? own : (m.usedIn ?? []).map((u) => u.noteId));
  }
  return out;
}
