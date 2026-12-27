// AI チャット応答の引用正規化
//
// Retriever（retriever.ts formatWikiContext）が LLM に渡す wikiContext には、
// 各 knowledge セクションが `[#N | "title"]` ヘッダー + <wiki-index> のタイトル一覧として
// 含まれる。LLM は理想的には番号 [#N] で引用するが、実際には次のような揺れが出る:
//   - 番号を落として [N] にする / 括弧を全角にする（【#N】【N】・［#N］）
//   - タイトルを復唱するが言い換える / 全角【】にする / @ を付ける
//   - そもそも存在しないタイトルを捏造する（hallucination）
//
// この関数はそれらを吸収し、本文中の引用をすべて正規の `[Source: "exact title"]` 形式に
// 揃える（answer-citations.ts prepareAnswerCitations / source-mentions.ts linkifySourceMentions が
// この形だけを解釈してクリック可能リンクにする）。解決できない引用は除去する。

import { delimitedStarts, dropTrailingComment, linearRegExp, pairedStarts, sourceLabelStarts } from "../../lib/linear-scan";
import { mediaKnowledgeSourceId } from "../wiki/ingest-skip";
import { isTrashedMedia, type MediaIndexEntry } from "../asset-browser/media-index";

export interface NormalizedCitations {
  /** 引用を [Source: "title"] に正規化し、hallucination を除去した本文。 */
  message: string;
  /** 本文で実際に引用された（解決できた）正式タイトルの一覧（重複なし、出現順）。 */
  sources: string[];
  /** Retriever が LLM に渡した候補タイトル（番号付きセクション由来）。
   *  LLM が一度も引用しなかったときの fallback 一覧に使う。 */
  candidateTitles: string[];
  /** 本文の `[Source: "title"]` の順に、題と、AI が付けた番号（題で引いたものは番号なし）。
   *  番号から渡した断片へ戻るのに使う（answer-citations.ts） */
  cited: { title: string; number?: number }[];
}

/** wikiContext から番号 → タイトルのマップと候補タイトル一覧を取り出す。 */
export function parseNumberedSources(wikiContext: string): {
  candidateTitles: string[];
  numberToTitle: Map<number, string>;
} {
  const candidateTitles: string[] = [];
  const numberToTitle = new Map<number, string>();
  // <knowledge> 側は種別ラベルを挟んで `[#N | Kind | "title"]`、<notes> 側は従来どおり
  // `[#N | "title"]`（末尾に (note) 等が付く）。中間セグメントは optional にして両方拾う。
  // 空白を読む所は 1 つにする（区切りの後の長い空白で時間が 2 乗にならないように）
  const numberedPattern = /\[#(\d+)\s*\|(?:[^|"]+\|)?\s*"([^"]+)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = numberedPattern.exec(wikiContext)) !== null) {
    const num = parseInt(m[1], 10);
    const title = m[2];
    candidateTitles.push(title);
    numberToTitle.set(num, title);
  }
  return { candidateTitles, numberToTitle };
}

/** 番号のあとに続く文字が、見出しの「信頼できる」の印を写したものか（" (trusted)"・", trusted" など） */
function isCopiedMark(rest: string): boolean {
  return /^(?:(?:note|asset|shared),)?(?:trusted|notmarked.*)$/i.test(
    rest.replace(/[\s()（）]/g, "").replace(/^[,、]/, ""),
  );
}

/** 番号の丸括弧。出典を指す語のすぐ後のものだけを引用とみなす（「試料（#3）」は番号のまま） */
const NUMBER_GROUP =
  /((?:知見|洞察|トピック|ノート|素材|出典|지견|통찰|토픽|노트|자료|출처|(?<![A-Za-z])(?:finding|insight|topic|note|source)s?)\*{0,2} ?)[（(](#\d{1,2}(?: ?[,、，・] ?#\d{1,2}){0,9})[）)]/gi;

const CLOSING_BRACKET: Record<string, string> = { "[": "]", "【": "】", "［": "］" };

/**
 * [#1, #2] を [#1][#2] に分ける。
 * [0, 10] のような範囲や座標を引用と取り違えないよう、# で始まるものだけを見る。
 * 番号以外が混じるとき・知っている番号が 1 つも無いときは、元のまま返す。
 */
function splitNumberLists(message: string, numberToTitle: ReadonlyMap<number, string>): string {
  return message.replace(
    /([[【［])([#＃]\d[^[\]【】［］\n]{1,200})([\]】］])/g,
    (full: string, open: string, inner: string, close: string) => {
      if (CLOSING_BRACKET[open] !== close) return full;
      // 印の中の読点（"(note, trusted)"）で切らないよう、次が番号のところだけで分ける
      const items = inner.split(/[,，、;；・]\s*(?=[#＃]?\d)/).map((item) => /^[#＃]?(\d{1,2})(?!\d)(.*)$/.exec(item.trim()));
      if (items.length < 2) return full;
      const numbers: number[] = [];
      for (const item of items) {
        if (!item || (item[2].trim() && !isCopiedMark(item[2]))) return full;
        numbers.push(parseInt(item[1], 10));
      }
      if (!numbers.some((n) => numberToTitle.has(n))) return full;
      return numbers.map((n) => `[#${n}]`).join("");
    },
  );
}

// 閉じの無い開きが並んでも読み直さないように、開始位置を絞る
const WIKI_INDEX_RE = linearRegExp(/<wiki-index>([\s\S]*?)<\/wiki-index>/g, pairedStarts([["<wiki-index>", "</wiki-index>"]]));

/**
 * <wiki-index> ブロック内に列挙された全 Wiki ページタイトルを取り出す。
 * 枠は 2 つあることがある（一覧が大きいとき: 見取り図と、質問に近い題。retriever.ts）。全部の枠を読む
 */
function parseIndexTitles(wikiContext: string): string[] {
  const indexTitles: string[] = [];
  for (const block of wikiContext.matchAll(WIKI_INDEX_RE)) {
    const titleInIndex = /^- \*\*(.+?)\*\*/gm;
    let im: RegExpExecArray | null;
    while ((im = titleInIndex.exec(block[1])) !== null) {
      indexTitles.push(im[1]);
    }
  }
  return indexTitles;
}

/**
 * LLM 応答内の引用（番号 [#N] / [N] とその全角ゆれ【#N】［#N］・半角 [Source: "..."] ・
 * 全角【Source: ...】）をすべて正規の [Source: "exact title"] に揃える。
 * 解決できない引用は除去する。
 *
 * @param assistantMessage LLM の生応答
 * @param wikiContext      Retriever が注入した知識コンテキスト（番号付きセクション + index）
 * @param attachedTitles   会話に添えたノートの題。本文を別の枠で渡していて wikiContext には載らないが、
 *                         実在する資料なので、題がそのまま一致する引用は残す
 */
export function normalizeWikiCitations(
  assistantMessage: string,
  wikiContext: string,
  attachedTitles: readonly string[] = [],
): NormalizedCitations {
  const { candidateTitles, numberToTitle } = parseNumberedSources(wikiContext);
  const indexTitles = parseIndexTitles(wikiContext);
  const allValidTitles = [...new Set([...candidateTitles, ...indexTitles])];

  // 引用文字列 → 正式タイトル。@ プレフィックス・前後の引用符（半角/全角）・言い換えを
  // 吸収して prefix match する。全角【Source: "..."】はキャプチャに引用符を含むので、
  // ここで剥がさないと解決できない。
  const resolveTitle = (raw: string): string | null => {
    const cleaned = raw
      .trim()
      .replace(/^@/, "")
      // 両端を分けて除く（末尾側は連なりの頭からだけ始め、長い連なりで 2 乗にならないようにする）
      .replace(/^["“”'「『]+/, "")
      .replace(/(?<!["“”'」』])["“”'」』]+$/, "")
      .trim();
    const exact = allValidTitles.find((t) => t === cleaned);
    if (exact) return exact;
    const attached = attachedTitles.find((t) => t.trim() !== "" && t.trim() === cleaned);
    if (attached) return attached;
    const prefix = allValidTitles.find(
      (t) => t.startsWith(cleaned) || cleaned.startsWith(t),
    );
    return prefix ?? null;
  };

  // どの番号から来た引用かを、直し終えるまで印（私用領域の文字）で運ぶ
  let message = assistantMessage.replace(/[\uE000\uE001]/g, "");
  const marked = (num: number, title: string) => `\uE000${num}\uE001[Source: "${title}"]`;

  // 1) 番号引用 [#N] / [N] → [Source: "title"]。numberToTitle に実在する番号だけ変換し、
  //    無関係な [1] 脚注などを巻き込まない。
  //    日本語で応答するモデル（gpt-oss-120b など）は、プロンプトで半角を指示しても
  //    全角括弧【#N】【N】／［#N］［N］で引用する癖があるので、開き・閉じを対にして拾う
  //    （[#1】 のような混在は引用とみなさない）。＃ の全角ゆれも同時に吸収する。
  if (numberToTitle.size > 0) {
    // 1 つの括弧に番号を並べる書き方（[#1, #2]）は、1 つずつの引用に分けてから読む（Gemma で実例）
    message = splitNumberLists(message, numberToTitle);
    // 「信頼できる」の印ごと番号を写す書き方（[#8 (trusted)] / [#8, trusted]）は、印を外して読む（Gemma で実例）
    // 後戻りで固まらないよう、短い範囲だけを切り出してから中身を見る
    message = message.replace(
      /([[【［][#＃]?\d{1,2})([^[\]【】［］\n]{1,80})(?=[\]】］])/g,
      (full: string, head: string, rest: string) => (isCopiedMark(rest) ? head : full),
    );
    const numberCitation = /\[[#＃]?(\d{1,2})\]|【[#＃]?(\d{1,2})】|［[#＃]?(\d{1,2})］/g;
    message = message.replace(
      numberCitation,
      (full: string, half?: string, lenticular?: string, bracket?: string) => {
        const numStr = half ?? lenticular ?? bracket;
        if (numStr === undefined) return full;
        const num = parseInt(numStr, 10);
        const title = numberToTitle.get(num);
        return title ? marked(num, title) : full;
      },
    );
    // 「知見（#4）」のように、出典を指す語のすぐ後に丸括弧で番号を書く形
    message = message.replace(NUMBER_GROUP, (full: string, word: string, group: string) => {
      const nums = [...group.matchAll(/#(\d{1,2})/g)].map((m) => parseInt(m[1], 10));
      return nums.every((n) => numberToTitle.has(n)) ? word + nums.map((n) => marked(n, numberToTitle.get(n)!)).join("") : full;
    });
  }

  const sources = new Set<string>();
  // AI の返事に長い空白や閉じの無い開きが並んでも固まらない形。前後の空白は resolveTitle が除く
  const halfWidth = linearRegExp(/\[Source:(?:\s*"([^"\]]+)|([^"\]]+))"?\]/g, sourceLabelStarts);
  const fullWidth = linearRegExp(/【Source:([^】]+)】/g, delimitedStarts("【Source:", "】"));

  // 2) 全角【Source: ...】→ 半角 [Source: "title"]（解決できなければ除去）
  message = message.replace(fullWidth, (_full, raw: string) => {
    const resolved = resolveTitle(raw);
    if (resolved) {
      sources.add(resolved);
      return `[Source: "${resolved}"]`;
    }
    return "";
  });

  // 3) 半角 [Source: "..."] を正式タイトルに揃える（解決できない hallucination は除去）。
  //    解決できたタイトルは sources に集める（番号引用由来 [#N] もこの段で拾われる）。
  message = message.replace(halfWidth, (_full, quoted?: string, bare?: string) => {
    const resolved = resolveTitle(quoted ?? bare ?? "");
    if (resolved) {
      sources.add(resolved);
      return `[Source: "${resolved}"]`;
    }
    return "";
  });

  const cited: NormalizedCitations["cited"] = [];
  message = message.replace(/(?:\uE000(\d{1,2})\uE001)?\[Source: "([^"\n]{1,500})"\]/g, (_full, num: string | undefined, title: string) => {
    cited.push(num === undefined ? { title } : { title, number: parseInt(num, 10) });
    return `[Source: "${title}"]`;
  });
  // 引用の形に直らなかった番号の印は残さない
  message = message.replace(/\uE000\d{0,2}\uE001?|\uE001/g, "");

  return { message, sources: [...sources], candidateTitles, cited };
}

/** ナレッジ（answer）ページの出典 1 件（buildSourceBackedWikiDocument の TopicSourceRef と同じ形） */
export type AnswerSourceRef = { id: string; title: string };

/**
 * チャット回答本文（normalizeWikiCitations 済みで `[Source: "title"]` 形式の引用を含む）を、
 * 出典つきナレッジページ（wiki-service の buildSourceBackedWikiDocument）が読む
 * `[[source:<id>]]` 形式に変換する。
 *
 * titleToRef は getSourceTitleToRefMap() の返り値（タイトル → 参照。Wiki は wikiId、
 * ノートは `note:<id>`、素材は `asset:<fileId>`、共有は `shared:<id>`）。このセッションで
 * 実際に注入した断片・Wiki のタイトルしか載らないため、解決できない引用（別セッションの
 * 応答を後から保存した等）は `[Source: "title"]` の文字列のまま本文に残す
 * （引用が消えて根拠不明の言い切りになるのを避ける）。
 */
export function convertCitationsToSourceRefs(
  content: string,
  titleToRef: Map<string, string>,
): { markdown: string; sources: AnswerSourceRef[] } {
  const sources: AnswerSourceRef[] = [];
  const seen = new Set<string>();
  const pattern = /\[Source:\s*"([^"]+)"\]/g;
  const markdown = content.replace(pattern, (full: string, title: string) => {
    const ref = titleToRef.get(title);
    if (!ref) return full;
    if (!seen.has(ref)) {
      seen.add(ref);
      sources.push({ id: ref, title });
    }
    return `[[source:${ref}]]`;
  });
  return { markdown, sources };
}

/**
 * 回答を「ナレッジに残す」ときの、タイトル → 出典 id の対応を作る。
 *
 * 返す値は derivedFromNotes とリンクにそのまま保存する形（他のナレッジページと同じ）:
 * ノート・ナレッジのページは裸の id、素材は `pdf:` `url:` などの外部資料の形、共有は `shared:<id>`。
 * 画面の対応表（sessionMap）の `note:` `asset:` はここで直す。
 *
 * 同じ題の候補が複数あるときは付けない（間違った出典を付けないため）。ただし、このセッションで
 * 実際に注入・検索した断片（injected）から 1 つに決まるときは、それを使う。
 *
 * 注入の記録・対応表にあっても、今ある候補（ゴミ箱でないノート・ページ・素材・共有）に
 * 無い参照は使わない。
 */
export function titleRefsForSave(
  sessionMap: ReadonlyMap<string, string>,
  notes: ReadonlyArray<TitleCandidateNote>,
  opts: TitleRefOptions = {},
): Map<string, string> {
  const mediaById = new Map((opts.media ?? []).map((m) => [m.fileId, m]));
  const map = new Map<string, string>();
  for (const [title, ref] of uniqueTitleRefs(sessionMap, notes, opts)) {
    const id = toSourceId(ref, mediaById);
    if (id) map.set(title, id);
  }
  return map;
}

type TitleCandidateNote = { noteId: string; title: string; wikiKind?: string; source?: string; deletedAt?: string };

type TitleRefOptions = {
  /** 素材の一覧（asset: の参照を外資料の形に直す・同じ名前の候補を数える） */
  media?: ReadonlyArray<MediaIndexEntry>;
  /** このセッションで実際に注入・検索した断片の参照（題 → 参照の集合） */
  injected?: ReadonlyMap<string, ReadonlySet<string>>;
  /** 一覧で知っているページ・共有の参照（題 → 参照の集合） */
  known?: ReadonlyMap<string, ReadonlySet<string>>;
};

/**
 * 題から参照が 1 つに決まるものだけの対応表。値は画面の参照の形
 * （ページは裸の id、`note:` `asset:` `shared:` 付き）。決め方は titleRefsForSave の説明のとおり。
 */
export function uniqueTitleRefs(
  sessionMap: ReadonlyMap<string, string>,
  notes: ReadonlyArray<TitleCandidateNote>,
  opts: TitleRefOptions = {},
): Map<string, string> {
  const { media = [], injected, known } = opts;
  const candidates = new Map<string, Set<string>>();
  const add = (title: string, ref: string) => {
    const set = candidates.get(title) ?? new Set<string>();
    set.add(ref);
    candidates.set(title, set);
  };
  // 今ある参照。題が変わった後の記録も引けるよう、題とは別に持つ
  const existing = new Set<string>();
  for (const n of notes) {
    if (n.deletedAt || n.source === "skill") continue;
    const ref = n.wikiKind ? n.noteId : `note:${n.noteId}`;
    existing.add(ref);
    if (n.title) add(n.title, ref);
  }
  for (const m of media) {
    if (isTrashedMedia(m)) continue;
    existing.add(`asset:${m.fileId}`);
    if (m.name) add(m.name, `asset:${m.fileId}`);
  }
  // 一覧で知っている分は、共有（索引に載らない）だけをそのまま候補にする。
  // ページは索引にあるものだけ（対応表に残ったゴミ箱のページを候補にしない）
  for (const [title, refs] of known ?? []) {
    for (const ref of refs) {
      if (ref.startsWith("shared:")) existing.add(ref);
      if (existing.has(ref)) add(title, ref);
    }
  }

  const map = new Map<string, string>();
  for (const title of new Set([...sessionMap.keys(), ...candidates.keys()])) {
    const recorded = [...(injected?.get(title) ?? [])];
    const seen = recorded.filter((r) => existing.has(r));
    // 引いた元がどれも今は無い。同じ題の別のものを代わりに出典にしない
    if (recorded.length > 0 && seen.length === 0) continue;
    const pool = seen.length ? seen : [...(candidates.get(title) ?? [])];
    if (pool.length > 1) continue;
    const session = sessionMap.get(title);
    const ref = pool[0] ?? (session && existing.has(session) ? session : undefined);
    if (ref) map.set(title, ref);
  }
  return map;
}

/** 画面の参照（`note:` `asset:` 付き）を、保存する出典 id に直す。直せないものは undefined */
function toSourceId(ref: string, mediaById: ReadonlyMap<string, MediaIndexEntry>): string | undefined {
  if (ref.startsWith("note:")) return ref.slice("note:".length);
  if (!ref.startsWith("asset:")) return ref;
  const entry = mediaById.get(ref.slice("asset:".length));
  if (!entry) return undefined;
  const source = mediaKnowledgeSourceId(entry);
  if (source) return source;
  // 原文の取り出しに対応していない素材も、素材として開ける形で残す。
  // 対応する形の無い種類（音声・動画など）は付けず、引用の文字のまま本文に残す
  switch (entry.type) {
    case "data":
      return `data:${entry.fileId}`;
    case "image":
      return `image:${entry.fileId}`;
    case "document":
      return `document:${entry.fileId}`;
    case "url":
      return entry.url ? `url:${entry.url}` : undefined;
    default:
      return undefined;
  }
}

/**
 * 実際に引用できた内部ノート（Wiki）を「ノート内の知識」トレーリングリストとして
 * 本文末尾に付ける。引用が 1 件も無ければ何も付けない（候補一覧の機械的な流し込みは
 * しない＝「引用していないのに参照したと主張する」誤表示を防ぐ）。
 *
 * @param label ローカライズ済みの見出し（例: "📓 ノート内の知識"）
 */
export function appendKnowledgeReferenced(
  message: string,
  sources: string[],
  label: string,
): string {
  if (sources.length === 0) return message;
  const sourceList = sources.map((s) => `  - [Source: "${s}"]`).join("\n");
  return `${message}\n\n---\n**${label}**\n${sourceList}`;
}

/**
 * 検索ツール（検索 MCP / Copilot 内蔵 web_search）の結果から拾った web 出典を
 * 「🌐 Web の出典」トレーリングリストとして本文末尾に付ける。
 *
 * - モデルが散文中に自前で書いた "Sources:" 見出しはモデル出力なので、ローカライズ済みの
 *   見出しに差し替えて内部ノート（📓）と区別する
 * - 見出しが既に本文にあれば（モデルが指示どおり出典を並べた場合）二重に付けない
 * - 出典が 0 件なら見出しの差し替えだけ行う
 *
 * ノート内チャットとノートに紐づかないチャットの両方がこれを通る。
 *
 * @param label ローカライズ済みの見出し（例: "🌐 Web の出典"）
 */
const WIKI_WORTHY_INNER = /^\s*wiki_worthy:\s*(?:true|false)\s*$/;

/**
 * 返事の末尾の `<!-- wiki_worthy: true/false -->` を、前後の空白ごと落とす（表示には要らない印）。
 * 長い空白が並ぶ返事でも時間が伸びないよう、後ろから読む（lib/linear-scan.ts）
 */
export function stripWikiWorthyMark(text: string): string {
  return dropTrailingComment(text, WIKI_WORTHY_INNER);
}

export function appendWebSources(
  message: string,
  sources: ReadonlyArray<{ title?: string; url: string }>,
  label: string,
): string {
  const localized = message.replace(
    /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}Sources:?\*{0,2}[ \t]*$/im,
    `**${label}**`,
  );
  if (sources.length === 0 || localized.includes(label)) return localized;
  const list = sources
    .map((s) => `  - [${(s.title ?? s.url).replace(/[[\]]/g, "")}](${s.url})`)
    .join("\n");
  return `${localized}\n\n---\n**${label}**\n${list}`;
}

/**
 * 繋がらなかった MCP サーバーがあれば、そのことを本文末尾に出す。
 * 黙って落とすと「設定したはずのツールが使われない」理由が分からない。
 *
 * ノート内チャットとノートに紐づかないチャットの両方がこれを通る。
 *
 * @param banner ローカライズ済みの文言（settings.mcp.errorBanner）
 */
export function appendMcpErrors(
  message: string,
  errors: ReadonlyArray<{ name?: string }>,
  banner: string,
): string {
  if (errors.length === 0) return message;
  const names = errors.map((e) => e.name).filter(Boolean).join(", ");
  return `${message}\n\n---\n⚠️ ${banner}` + (names ? `\n\n  - ${names}` : "");
}

/**
 * 前回から中身が変わった・増えた MCP の道具があれば、そのことを本文末尾に出す。
 * 道具の説明や引数は、サーバーの更新で黙って変わることがある。変わった道具は次の 1 回を確かめる。
 *
 * @param banner ローカライズ済みの文言（toolApproval.changedBanner）
 */
export function appendToolChanges(
  message: string,
  changes: ReadonlyArray<{ server?: string; tool?: string }> | undefined,
  banner: string,
): string {
  if (!changes || changes.length === 0) return message;
  const items = changes
    .filter((c) => c.tool)
    .map((c) => `  - ${c.server ? `${c.server}: ` : ""}${c.tool}`);
  return `${message}\n\n---\nℹ️ ${banner}` + (items.length > 0 ? `\n\n${items.join("\n")}` : "");
}
