// MCP サーバー側の語彙検索。
//
// Graphium 本体の語彙索引（src/features/lexical-search）は MiniSearch のスナップショットを
// **IndexedDB** に持つため、アプリの外からは読めない。そこで MCP では vault のファイルから
// その場でインデックスを組む。全読みは実測で 160ms 程度（116 notes / 390 wiki）なので、
// 初回検索時に遅延構築してプロセス内に持てば十分に速い。
//
// トークナイザだけは本体（lexical-search/tokenizer）をそのまま借りる。import ゼロの純粋関数で
// Node でも動き、これを揃えておかないと「アプリの検索では出るのに MCP では出ない」がおきる。

import MiniSearch from "minisearch";

import type { GraphiumDocument } from "../lib/document-types";
import { tokenize } from "../features/lexical-search/tokenizer";
import type { NoteIndexEntry } from "../features/navigation/index-file";
import { collectFolderScopeIds } from "../features/note-context/folder-scope";
import { noteToMarkdown } from "./note-text";
import { hiddenRefs, rebuiltEntry, withoutHiddenEntryRefs, withoutHiddenRefs, type HiddenRefs } from "./trashed-links";
import { isDocExcluded, maskKnowledgeDocText, trustStateKey } from "./trust";
import {
  activeNotes,
  noteIndexMtimeMs,
  readNote,
  readNoteIndex,
  resolveGraphiumRoot,
  scanUnlistedDocuments,
  vaultFileCounts,
} from "./vault";
import { maskedRecordingIds, voiceNotesSearchText, voiceSummariesKey } from "./voice-notes";

/**
 * ノートの種別。
 * - note    : 人が書いたノート（PROV 層）
 * - topic   : 知見(claim)を概念ごとに束ねたトピック
 * - answer  : AI チャットの良い回答をナレッジ層に書き戻したページ（WikiKind の "answer"）
 * - claim   : ノートから抽出された出典つきの知見
 * - insight : 複数の知見にまたがる構造的パターン（WikiKind の "atom"）
 * - summary : 生成停止済みの旧「1 ノート要約」（WikiKind の "summary" / "synthesis" を含む）
 */
export type DetailedKind = "note" | "topic" | "answer" | "claim" | "insight" | "summary";

/**
 * search_notes / list_entities 系フィルタが受け付ける種別。
 * "wiki" は DetailedKind のうち "note" 以外すべて（ナレッジ全種）を指す後方互換の値。
 */
export type NoteKind = "note" | "wiki" | "topic" | "answer" | "claim" | "insight";

/** NoteIndexEntry から DetailedKind を導く */
function detailedKindOf(entry: NoteIndexEntry): DetailedKind {
  if (entry.source !== "ai") return "note";
  switch (entry.wikiKind) {
    case "topic":
      return "topic";
    case "answer":
      return "answer";
    case "claim":
      return "claim";
    case "atom":
      return "insight";
    default:
      // summary / synthesis（撤退済み） / 未設定はまとめて summary 扱い
      return "summary";
  }
}

type SearchDoc = {
  id: string;
  title: string;
  /** 本文（Markdown 化したもの） */
  text: string;
  /** PROV ラベルとインラインラベルのテキストを連結したもの */
  labels: string;
  /** 手順名を連結したもの */
  steps: string;
  /** 録音の「まとめ」（本文には無い、AI が作った文） */
  voice: string;
  kind: DetailedKind;
};

export type SearchHit = {
  noteId: string;
  title: string;
  kind: DetailedKind;
  score: number;
  /** ヒット箇所の周辺テキスト */
  snippet: string;
  /** どのフィールドで当たったか（title / text / labels / steps / voice） */
  matchedIn: string[];
};

/**
 * search_notes の 1 件を読む形にする。トピックは、本文と引いている資料を一度に返す get_topic へ案内する
 * （測定で、外の AI は get_note で開いて出典を別に探していた）
 */
export function formatSearchHit(h: SearchHit, index: number): string {
  const open = h.kind === "topic" ? `\n   開く: get_topic（topicId: ${h.noteId}）で本文と引いている資料を一度に読めます` : "";
  return `${index + 1}. ${h.title}\n   noteId: ${h.noteId}  (${h.kind}, score ${h.score})\n   ${h.snippet}${open}`;
}

/** MiniSearch の設定。本体（miniSearchOptions）と同じ流儀に揃える */
function miniSearchOptions() {
  return {
    idField: "id",
    fields: ["title", "text", "labels", "steps", "voice"],
    storeFields: ["title", "kind", "text", "voice"],
    tokenize: (s: string) => tokenize(s),
    processTerm: (term: string) => (term ? term : null),
    searchOptions: {
      // 手順名とラベルは「人が意図して付けた語」なので本文より重く見る
      boost: { title: 3, steps: 2, labels: 2 },
      combineWith: "OR" as const,
    },
    autoVacuum: false as const,
  };
}

type IndexCache = {
  root: string;
  mini: MiniSearch<SearchDoc>;
  entries: Map<string, NoteIndexEntry>;
  /** 構築時に見た note-index.json の更新時刻。Graphium 側の変更を検知するために持つ */
  indexMtimeMs: number;
  /** 組んだときの「参照しない」の印の状態（trustStateKey） */
  trustKey: string;
  /** 構築時に見た、録音のまとめのファイルの状態（voiceSummariesKey） */
  voiceKey: string;
  /** どれかのノートで「名前や連絡先を伏せる」にしてある録音の素材 ID */
  maskedRecordings: ReadonlySet<string>;
  /** 構築時に見た notes/ 直下の *.json の件数。Skill など外部書き込みの検知に使う */
  notesCount: number;
  /** 構築時に見た wiki/ 直下の *.json の件数。同上 */
  wikiCount: number;
};

let cache: IndexCache | null = null;

function labelsText(entry: NoteIndexEntry): string {
  const parts: string[] = [];
  for (const l of entry.labels ?? []) {
    if (l.preview) parts.push(l.preview);
    if (l.label) parts.push(l.label);
  }
  for (const il of entry.inlineLabels ?? []) {
    if (il.text) parts.push(il.text);
  }
  return parts.join(" ");
}

function stepsText(entry: NoteIndexEntry): string {
  return (entry.steps ?? []).map((s) => s.text).join(" ");
}

/** 索引に本文を入れるドキュメント（タイトルとページだけ使う） */
type IndexedDocument = Pick<GraphiumDocument, "title" | "pages" | "noteContexts"> & Partial<Pick<GraphiumDocument, "wikiMeta">>;

/**
 * 索引に入れる本文。ファイルから組むとき（buildIndex）も、作った直後に足すとき
 * （addCreated*ToIndex）も必ずここを通す。別々に作ると、同じノートが作った直後と
 * 組み直した後で違う語に当たる。
 *
 * 平文（上付き・下付きのタグを入れない）にするのは本体の語彙索引と揃え、"sup" が語として
 * 当たらないようにするため。「10⁵」は NFKC で「105」として引ける
 */
function indexText(doc: IndexedDocument | null, root: string): string {
  return doc ? maskKnowledgeDocText(noteToMarkdown(doc, { scripts: false }), doc, root) : "";
}

/** 索引に入れる写し（ゴミ箱と「参照しない」の相手を指す欄を落とした本体） */
function shownDoc(doc: IndexedDocument, root: string, hidden?: HiddenRefs): GraphiumDocument {
  return withoutHiddenRefs(doc as GraphiumDocument, root, hidden);
}

/**
 * vault からインデックスを組む（初回の検索時と、note-index.json が書き直された後の検索時）。
 * ノート本体まで読むのでヒット率は本体の全文検索に近い。
 *
 * 対象は note-index.json に載っているもの（ゴミ箱・アーカイブ・Skill を除く）と、まだ載って
 * いないファイル。アプリは一覧を取り直す（起動時など）まで新しいファイルを載せないので、
 * create_note / save_answer で作ったばかりのものは後者で拾う（セッションの最初の呼び出しが
 * 保存だったとき・アプリが別のノートを保存して note-index.json を書き直したとき・MCP サーバーを
 * 立て直したときも落ちない）。載った後はゴミ箱・アーカイブを含めてアプリの見え方に従う。
 */
function buildIndex(root: string): IndexCache {
  const index = readNoteIndex(root);
  const listed = new Set(index?.notes.map((n) => n.noteId));
  const entries = [...(index ? activeNotes(index, root) : []), ...scanUnlistedDocuments(listed, root)];

  // 組んでいる間に変わったまとめを取りこぼさないよう、読む前の状態を覚える
  const voiceKey = voiceSummariesKey(root);
  const docs: SearchDoc[] = [];
  const shownDocs = new Map<string, GraphiumDocument>();
  const maskedRecordings = new Set<string>();
  const entryMap = new Map<string, NoteIndexEntry>();
  const hidden = hiddenRefs(root);

  // 検索と横断の道具が読む行は、ここで知らせない相手を指す欄を落としておく
  for (const listedEntry of withoutHiddenEntryRefs(entries, root, hidden)) {
    const raw = readNote(listedEntry.noteId, root);
    const doc = raw ? shownDoc(raw, root, hidden) : null;
    const entry = raw && doc ? rebuiltEntry(listedEntry, raw, doc) : listedEntry;
    entryMap.set(entry.noteId, entry);
    if (doc) {
      shownDocs.set(entry.noteId, doc);
      for (const id of maskedRecordingIds(doc, root)) maskedRecordings.add(id);
    }
    docs.push({
      id: entry.noteId,
      title: entry.title ?? "",
      text: indexText(doc, root),
      labels: labelsText(entry),
      steps: stepsText(entry),
      voice: "",
      kind: detailedKindOf(entry),
    });
  }

  // 伏せる設定はノートをまたいで効くので、全部のノートを見たあとで入れる
  for (const d of docs) {
    const doc = shownDocs.get(d.id);
    if (doc) d.voice = voiceNotesSearchText(doc, root, maskedRecordings);
  }

  const mini = new MiniSearch<SearchDoc>(miniSearchOptions());
  mini.addAll(docs);

  const counts = vaultFileCounts(root);
  return {
    root,
    mini,
    entries: entryMap,
    indexMtimeMs: noteIndexMtimeMs(root),
    trustKey: trustStateKey(root),
    voiceKey,
    maskedRecordings,
    notesCount: counts.notes,
    wikiCount: counts.wiki,
  };
}

/**
 * インデックスを返す。
 *
 * stdio のプロセスはクライアントが生きている間ずっと残るので、その間に Graphium 本体が
 * ノートを足すとキャッシュが古くなる。note-index.json の更新時刻に加えて、notes/ と wiki/
 * 直下の *.json の件数も見る。Claude Code の Skill（save.mjs）など、note-index.json を
 * 意図的に書き換えずに notes/・wiki/ へファイルを足す経路があるため、更新時刻だけでは
 * それを検知できない。3 つのうちどれかが構築時と違えば組み直す
 * （Graphium 本体はノート保存のたびに note-index.json を書き直す）。
 *
 * ファイルの中身だけを書き換えた場合（件数は変わらない）は検知できず、次に note-index.json
 * が書き直されるまで古い内容のまま——これは今回の変更でも直らない制限。
 */
function getIndex(root: string): IndexCache {
  // 「参照しない」の印が変わったら（印のファイルの更新時刻が変われば）作り直す。
  // 外れたノートは索引に入れないので、印の変更が索引に効かないと外れたままの資料が検索に出る
  if (
    cache &&
    cache.root === root &&
    cache.indexMtimeMs === noteIndexMtimeMs(root) &&
    cache.trustKey === trustStateKey(root) &&
    cache.voiceKey === voiceSummariesKey(root)
  ) {
    const counts = vaultFileCounts(root);
    if (cache.notesCount === counts.notes && cache.wikiCount === counts.wiki) {
      return cache;
    }
  }
  cache = buildIndex(root);
  return cache;
}

/**
 * MCP 経由で作ったノートをインデックスに足す。
 *
 * 自分で書いたノートを直後に検索できないと「保存して」→「探して」の流れが崩れる。
 * create_note / save_answer は note-index.json を書かないため、その更新を待たずに
 * メモリ上の索引だけ先に追いつかせる。追加専用で、書き換え・ゴミ箱（手入れのツール）への追従は
 * resetSearchIndex() で組み直す。組み直しても、アプリが載せるまでは note-index.json に
 * まだ無いファイルとして拾い直される（buildIndex）ので、組み直しを止める必要は無い
 * （note-index.json の更新時刻を覚え直すと、その間にアプリが足したノートを取りこぼす）。
 *
 * 本文は受け取った Markdown ではなく、保存したドキュメントから組む。Markdown には
 * <sup> などのタグが残り、citations から足した References 節が無いので、そのまま入れると
 * 組み直した後（ファイルから読む）と当たる語が食い違う。
 */
export function addCreatedNoteToIndex(
  noteId: string,
  doc: IndexedDocument,
  root = resolveGraphiumRoot(),
): void {
  // まだ組んでいなければ何もしない（組むときに、note-index.json にまだ無いファイルとして拾われる）
  if (!cache || cache.root !== root) return;
  if (cache.mini.has(noteId)) return;
  // 外れたフォルダに作ったノートは、作った直後から検索に出さない
  if (isDocExcluded(noteId, doc as GraphiumDocument, root)) return;

  cache.mini.add({ id: noteId, title: doc.title, text: indexText(shownDoc(doc, root), root), labels: "", steps: "", voice: "", kind: "note" });
  cache.entries.set(noteId, {
    noteId,
    title: doc.title,
    modifiedAt: "",
    createdAt: "",
    headings: [],
    labels: [],
    outgoingLinks: [],
    source: "human",
    // 直後の folder 付き search_notes / list_topics でも引けるように
    ...(doc.noteContexts ? { noteContexts: doc.noteContexts } : {}),
  });
  // create_note は notesDir に *.json を書いた後に呼ばれる。ここで notesCount を追いつかせて
  // おかないと、直後の getIndex がファイル数の不一致だけで buildIndex を丸ごと再実行してしまう
  cache.notesCount += 1;
}

/**
 * MCP 経由で作った回答ページ（wiki/answer）をインデックスに足す。
 * addCreatedNoteToIndex と同じ理由（保存直後に検索できないと流れが崩れる）で、
 * kind だけ "answer" にして同じことをする。本文も同じく保存したドキュメントから組む
 * （回答の Markdown に残る [[source:<id>]] の印は、保存時に @リンクへ置き換わる）。
 */
export function addCreatedWikiToIndex(
  noteId: string,
  doc: IndexedDocument,
  kind: DetailedKind,
  root = resolveGraphiumRoot(),
): void {
  if (!cache || cache.root !== root) return;
  if (cache.mini.has(noteId)) return;
  if (isDocExcluded(noteId, doc as GraphiumDocument, root)) return;

  cache.mini.add({ id: noteId, title: doc.title, text: indexText(shownDoc(doc, root), root), labels: "", steps: "", voice: "", kind });
  cache.entries.set(noteId, {
    noteId,
    title: doc.title,
    modifiedAt: "",
    createdAt: "",
    headings: [],
    labels: [],
    outgoingLinks: [],
    source: "ai",
    wikiKind: kind === "answer" ? "answer" : undefined,
  } as NoteIndexEntry);
  // save_answer は wikiDir に *.json を書いた後に呼ばれる。同上の理由で wikiCount を追いつかせる
  cache.wikiCount += 1;
}

/** テスト・再読み込み用にキャッシュを捨てる */
export function resetSearchIndex(): void {
  cache = null;
}

/** ヒット語の周辺を切り出す */
function makeSnippet(text: string, query: string, maxLen = 240): string {
  if (!text) return "";
  const terms = Array.from(new Set(tokenize(query))).filter((t) => t.length > 0);
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase());
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) return text.slice(0, maxLen).trim();
  const start = Math.max(0, at - maxLen / 3);
  const snippet = text.slice(start, start + maxLen).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + snippet + (start + maxLen < text.length ? "…" : "");
}

export type SearchOptions = {
  limit?: number;
  /** 種別で絞る。"wiki" は note 以外すべて（ナレッジ全種）。未指定なら全種別 */
  kind?: NoteKind;
  /** フォルダで絞る。フォルダ内のノートと、そこから派生したナレッジだけを返す */
  folder?: string;
};

/** kind フィルタが hit の種別を通すか */
function matchesKindFilter(hitKind: DetailedKind, filter?: NoteKind): boolean {
  if (!filter) return true;
  if (filter === "wiki") return hitKind !== "note";
  return hitKind === filter;
}

export function searchNotes(
  query: string,
  options: SearchOptions = {},
  root = resolveGraphiumRoot(),
): SearchHit[] {
  const { limit = 10, kind, folder } = options;
  if (!query.trim()) return [];

  const { mini, entries } = getIndex(root);
  const results = mini.search(query, miniSearchOptions().searchOptions);
  const inScope = collectFolderScopeIds(Array.from(entries.values()), folder);

  const hits: SearchHit[] = [];
  for (const r of results) {
    const stored = r as unknown as { title: string; kind: DetailedKind; text: string; voice: string };
    if (!matchesKindFilter(stored.kind, kind)) continue;
    if (inScope && !inScope.has(String(r.id))) continue;
    const matchedIn = Array.from(new Set(Object.values(r.match ?? {}).flat() as string[]));
    // 録音のまとめだけで当たったら、本文の文と取り違えないよう断って抜き出す
    const onlyVoice = matchedIn.length > 0 && matchedIn.every((f) => f === "voice");
    hits.push({
      noteId: String(r.id),
      title: stored.title,
      kind: stored.kind,
      score: Math.round(r.score * 100) / 100,
      snippet: onlyVoice
        ? `（録音の AI のまとめ）${makeSnippet(stored.voice, query)}`
        : makeSnippet(stored.text || stored.title, query),
      matchedIn,
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** noteId から index エントリを引く（ツール側で labels/links を使うため） */
export function getEntry(noteId: string, root = resolveGraphiumRoot()): NoteIndexEntry | null {
  return getIndex(root).entries.get(noteId) ?? null;
}

/** どれかのノートで「名前や連絡先を伏せる」にしてある録音の素材 ID */
export function maskedRecordings(root = resolveGraphiumRoot()): ReadonlySet<string> {
  return getIndex(root).maskedRecordings;
}

/** 全エントリ（検索以外のツールが横断に使う） */
export function allEntries(root = resolveGraphiumRoot()): NoteIndexEntry[] {
  return Array.from(getIndex(root).entries.values());
}
