// Wiki Linter
// 既存 Wiki ドキュメント群を LLM で分析し、整合性問題を検出する
// - 矛盾検出（Contradiction）: 異なる Wiki 間の矛盾する主張
// - 孤立ページ（Orphan）: 他の Wiki や元ノートとの接続がないページ
// - 知識ギャップ（Gap）: カバーされていないトピック・発展可能な領域
// - 陳腐化（Stale）: 後から作られた知見に内容を追い越されたページ
// - 重複（Redundant）: 内容が大幅に重なる Claim 同士
//
// ナレッジが大きいと全ページを 1 回で送れない（5,000 ページ規模で入力が 36 万トークンになり、
// 128K のモデルでは毎回失敗した）。フル点検は LINT_INPUT_BUDGET_TOKENS ごとの「窓」に分けて
// 順に送る（buildLinterWindowMessages）。全ページを必ずどれかの窓で見るので、件数で削る
// ことはしない。トピックとそのメンバー知見は同じ窓に入れ、重複の見落としを窓の境目だけに抑える

import { capInputBudget } from "./model-capacity.js";
import { estimateTokens } from "../../lib/context-estimate.js";
import { generationLanguageName } from "../../lib/language.js";
import { groupSameTitleTopics } from "../../lib/topic-title-key.js";
import { matchCodeFence } from "../../lib/llm-fence.js";
import { describeErrorForLog } from "./log-redact.js";

export type LintIssueType = "contradiction" | "orphan" | "gap" | "stale" | "redundant" | "missing-source";
export type LintSeverity = "info" | "warning" | "error";

export type LintIssue = {
  type: LintIssueType;
  severity: LintSeverity;
  title: string;
  description: string;
  /** 関連する Wiki ドキュメント ID */
  affectedWikiIds: string[];
  /** 推奨アクション */
  suggestion: string;
  /**
   * 構造化された推奨アクション（PR-B6.2）。
   *
   * UI が ID 直接ではなく LLM の判断を踏まえた推奨を視覚化するためのフィールド。
   * redundant のとき、どれを残しどれを吸収するかを id 単位で指定する。
   * 他の issue type では使わない（contradiction / gap / orphan / stale は
   * 単純な 1-wiki 操作で済む or AI に決めさせない方が安全）。
   */
  recommendedAction?: {
    type: "merge";
    /** 残す wiki id（canonical） */
    keepId: string;
    /** 吸収して archive 推奨の wiki id */
    absorbId: string;
    /** なぜ keepId を canonical に選ぶかの理由（人間向け） */
    reason?: string;
  };
};

export type LintReport = {
  issues: LintIssue[];
  summary: {
    total: number;
    contradictions: number;
    orphans: number;
    gaps: number;
    stale: number;
    redundant: number;
    /** 資料の一部がゴミ箱・未検出になった新形式トピック（機械判定・LLM 不要） */
    missingSource: number;
  };
  analyzedAt: string;
  /**
   * 次に調べるべき問い（フル点検の LLM 出力のみ。クイック点検では出さない）。
   * 省略可能 — 古い保存済みレポート（このフィールドが無い）を読んでも壊れないようにする。
   * issue（直すもの）とは別の性質（調べるもの）なので summary には数えない。
   */
  questions?: LintQuestion[];
  /**
   * フル点検（LLM 解析）が失敗したときのエラーメッセージ（英語のまま、生の文言）。
   * このフィールドがあるときは issues/summary は「クイック（機械判定）のみ」の結果 —
   * AI 解析が走っていないことを画面側で必ず伝える（サーバーは既に返していたが、
   * クライアントが読んでおらず「問題なし」に見えてしまっていた不具合の是正）。
   */
  lintError?: string;
  /**
   * lintError の種類。"context" は、モデルが一度に扱える量を超えた失敗（窓に分けても
   * 1 窓が入らなかった）。画面は生の文言の代わりに理由と対処を出す
   */
  lintErrorKind?: "context";
  /**
   * フル点検を窓に分けたときの内訳（窓が 2 つ以上のときだけ）。failed > 0 で issues があるなら、
   * できた窓の AI 解析とクイックの結果を合わせたもの
   */
  lintParts?: { total: number; failed: number };
  /**
   * 「専用ページが無い」(gap) と報告されたが、既存トピックがすでに扱っていると判定されて外した穴の記録。
   * 省略可能 — 古い保存済みレポートには無い。
   */
  coveredGaps?: Array<{ title: string; coveredByTopicId: string; coveredByTitle: string }>;
};

/** 問いに答えるのに必要な情報の在りか */
export type LintQuestionNeeds = "internal" | "external";

/** フル点検で LLM が提案する「次に調べるべき問い」1 件 */
export type LintQuestion = {
  /** 問いの文（ページの言語で、1 文） */
  question: string;
  /** なぜ調べる価値があるか（どのページのどの穴が埋まるか、1 文） */
  why: string;
  /** 関係する Wiki ドキュメント ID */
  affectedWikiIds: string[];
  /** internal: 手元のノート・ナレッジで答えられそう / external: 外の資料が要る */
  needs: LintQuestionNeeds;
  /** needs === "external" のときのみ意味を持つ。探すべき資料の種類 */
  lookFor?: string;
};

export type WikiSnapshot = {
  id: string;
  title: string;
  kind: "summary" | "claim" | "atom" | "synthesis" | "topic" | "answer";
  derivedFromNotes: string[];
  relatedClaims: string[];
  /** 本文先頭のプレビュー（1ノート1知見前提で sections は廃止） */
  bodyPreview: string;
  /** Claim のときのみ意味を持つ（principle / finding / bridge） */
  level?: "principle" | "finding" | "bridge";
  /** メンバー知見（Claim）の ID リスト。topic のときのみ意味を持つ（orphan topic 判定に使う） */
  derivedFromClaims?: string[];
  /**
   * 矛盾する既存洞察（Atom）の ID リスト（atom のみ意味を持つ）。
   * resolveAtomDuplicates の contradiction 判定が双方向に書く。detectLocalIssues が
   * これを見て "contradiction" issue を機械的に列挙する（LLM lint とは別経路）。
   */
  conflictsWith?: string[];
  /**
   * Atom の関係の形（構造写像の軸）。atom のみ意味を持つ。
   * redundant 判定で「同じ構造について同じことを言っているか」を LLM に見せるための
   * ヒント（decompose→shape→abstract の shape。数値のしきい値ではなく分類ラベル）。
   */
  shape?: string;
  lastIngestedAt?: string;
  modifiedAt: string;
};

/**
 * Lint 用のシステムプロンプトを構築する
 */
export function buildLinterSystemPrompt(language: string): string {
  const ja = language === "ja";
  return `You are a knowledge base health checker for Graphium, a provenance-tracking research editor.

Your task is to analyze a collection of Wiki documents (AI-generated knowledge pages) and identify quality issues.

## Issue Types

### contradiction
Two or more Wiki pages make claims that conflict with each other.
Only flag genuine contradictions — different perspectives on the same topic are NOT contradictions.
Severity: "error"

### orphan
**Strict definition.** Flag a page as orphan ONLY when ALL of the following hold:
1. No other Wiki page references it (no incoming links).
2. It does not reference any other Wiki page (no outgoing relatedClaims).
3. It has no source notes in derivedFromNotes.

Do NOT use \`orphan\` for a page that references *something missing* — that is a \`gap\`, not an orphan. A page with valid outgoing references is connected; do not flag it as isolated.

Severity: "warning". Suggestion should explain the page exists in isolation; user choice is typically to archive or wire it up manually.

### gap
A topic that **multiple existing Wiki pages reference but has no dedicated Wiki page of its own**. The referenced topic is implicit in the corpus; the gap is that nobody has written the centralizing page.

When you emit a \`gap\` issue, the \`title\` and \`description\` MUST clearly say *what the missing topic is* (not just an internal ID). Examples:

- ✅ "Multiple pages reference 'multi-band conduction' but no dedicated Claim explains it."
- ❌ "Pages X, Y, Z reference af4189d8-... but no Wiki page exists."

If you can only name the missing topic by ID (no human-readable title is inferable from how it is referenced), do NOT emit the issue — it is not actionable.

Severity: "info".

### stale
A Wiki page whose claim has been superseded — a genuine conflict or overwrite by knowledge
written later, not merely the passage of time. Flag only when you can point to a specific
other page (or newer source note) that supersedes it. "It hasn't changed in a while" alone
is NOT a reason to flag — most pages are correctly stable.
Severity: "warning"

### redundant

**STRICT bar. Only flag when removing one page would lose NOTHING of substance.**

Pages can share a topic without being redundant. Two Claim pages about "substitution in thermoelectrics" can be making *different* specific claims — one about mobility and thermal conductivity, another about Seebeck sign-flip temperature, for example. Same domain, different load-bearing content. **That is NOT redundancy.**

Redundancy requires that the two pages make **the same specific claim** (same load-bearing finding, same mechanism, same parameter regime). A page that overlaps in topic but covers a distinct mechanism, parameter, or finding is **not** redundant.

#### Self-check (run before flagging)

Before emitting a redundant issue, you MUST be able to answer:

1. **Name the shared claim explicitly.** What is the specific finding both pages assert? "Both are about thermoelectrics" is not enough. The shared claim must be at the level of "X causes Y under condition Z" — same X, same Y, same Z.
2. **List what the absorb side carries that the keep side does NOT cover.** If you can name ANY substantive piece of content (a different mechanism, parameter range, observation, citation) unique to the absorb side, the pages are NOT redundant. Do not flag.
3. **Write your \`reason\` in the form "Both pages claim P. The absorb page adds nothing beyond P that is not already in keep."** If you cannot write this sentence honestly, do not flag.

#### Anti-examples (do NOT flag these as redundant)

- ❌ "Both pages are about pH-dependent reduction." → Different specific findings about pH effects are not redundant.
- ❌ "Both pages cover Al5Co2 properties." → Substitution affecting mobility ≠ substitution affecting Seebeck sign-flip. Same compound, different claims.
- ❌ "Both pages mention SPS sintering." → Sharing a method doesn't make claims redundant.

#### Examples that ARE redundant

- ✅ Two pages both titled around "Al5Co2 unit cell parameter is a = 3.62 Å measured by XRD." Identical specific finding.
- ✅ A page that was regenerated with a better model, where the older one carries strictly less detail than the newer one.

Severity: "warning"

**For redundant issues you MUST fill \`recommendedAction\`** with \`keepId\`, \`absorbId\`, and a \`reason\` that satisfies self-check #3 above. If you cannot write a \`reason\` of that form, **drop the issue entirely** — do not emit a redundant flag with vague justification.

## Questions to Investigate (separate from Issues — this section is expected, not optional)

Issues are things that are already wrong. **Questions are things the corpus cannot answer yet** — what to go and find out next. Every real corpus has some, so an empty list is the exception, not the default. The "be conservative" rule below applies to issues; for questions, the test is different: **would the answer change a page?**

Where questions come from, in order of priority:
1. **Every contradiction implies one.** Two pages disagree → the question is what would settle it (which measurement, which condition, which paper). Emit it with both ids.
2. **Every gap implies one.** A concept several pages lean on but none defines → the question is what that page would have to say.
3. **Pages that stop short.** A topic states a result but not its condition, mechanism, or range (e.g. a bandgap with no temperature or composition dependence; a synthesis with no yield or reproducibility note) → the question that fills that specific blank.

Do NOT propose:
- General background questions with no specific page behind them ("what is a bandgap?")
- Questions whose answer is already written on one of the pages — that's a missed read, not a question
- Vague "learn more about X" prompts

There is no target count and no cap. Emit every question that passes the test above; do not pad with weak ones and do not trim strong ones.

If a "## Recent activity" section is included below, use it only to prioritize which questions to surface: favor questions tied to recently ingested material or recently created answer pages, and drop questions whose answer the recent activity already shows was written up. Do not use recent activity to judge issues — it is priority material for questions only.

For each question:
- \`question\`: one sentence, phrased as something to go find out, in the output language stated above
- \`why\`: one sentence — which page's blank this fills and what would change once answered
- \`affectedWikiIds\`: the wiki reference number(s) (\`#N\`, from each page's \`## #N ...\` heading) that are incomplete without this answer
- \`needs\`: \`"internal"\` if the answer is likely already latent in the user's own notes/knowledge (just needs pulling together and hasn't been written up), \`"external"\` if it requires genuinely new outside material (a measurement, a paper, a dataset)
- \`lookFor\` (only when \`needs\` is \`"external"\`): one short phrase naming the kind of source to go look for — not a literature review

Example (from a corpus where two pages give different bandgaps for the same compound):
{ "question": "Al₆Ge₅ のバンドギャップ 1 eV と 0.49 eV の差は、測定法（光学 / 輸送）か組成の違いか？", "why": "『Al6Ge5 のバンドギャップ』の値が確定し、矛盾している知見のどちらかが改訂される", "affectedWikiIds": ["#3", "#7"], "needs": "external", "lookFor": "同一試料での光学測定と輸送測定の比較" }

## Output Format

\`questions\` MUST always be present in the output, even when empty (\`"questions": []\`) — never omit the key.

Respond with valid JSON only (no markdown wrapper):

{
  "issues": [
    {
      "type": "contradiction" | "orphan" | "gap" | "stale" | "redundant",
      "severity": "info" | "warning" | "error",
      "title": "Short issue title",
      "description": "Detailed explanation of the issue",
      "affectedWikiIds": ["#3", "#12"],
      "suggestion": "What should be done to resolve this",
      "recommendedAction": {                  // redundant のみ必須。他は省略
        "type": "merge",
        "keepId": "#3",
        "absorbId": "#12",
        "reason": "Why keepId is the canonical one (one sentence)"
      }
    }
  ],
  "questions": [                              // 省略可・該当が無ければ空配列
    {
      "question": "Something worth going to find out",
      "why": "Which page's gap this fills, and what would change",
      "affectedWikiIds": ["#3"],
      "needs": "internal" | "external",
      "lookFor": "What kind of source to look for"   // needs === "external" のときだけ
    }
  ]
}

## CRITICAL: refer to wiki pages by TITLE in text, by #N in id fields

Each page's heading is \`## #N [kind] Title\` — \`#N\` is its reference number, not a UUID. There is no id shown to you; do not invent one.

In \`title\`, \`description\`, and \`suggestion\`:
- **Always use the page title** when referring to a specific wiki. Example: "Keep \"Bandgap engineering of Al5Co2\" and merge \"Al5Co2 reduction kinetics\" into it."
- **Never write reference numbers** like \`#12\` in user-facing text — those are unreadable to the user.
- Reference numbers go in \`affectedWikiIds\` and \`recommendedAction\` only (the UI handles number-to-action wiring).
- Conversely, \`affectedWikiIds\`, \`keepId\`, and \`absorbId\` must contain the \`#N\` reference number ONLY — never the page title, even in the exact wording used above.

If two pages have very similar titles, disambiguate with a short distinguishing phrase, not with the reference number.

## Guidelines

- Be specific: reference actual Wiki titles and content in descriptions
- Be conservative: only flag clear issues, not speculative ones
- Prioritize actionable issues: each issue should have a concrete suggestion
- For gaps: suggest what kind of Claim page could be created
- For contradictions: quote the conflicting claims
- For stale: identify the specific newer page or note that supersedes it, and name it in the description — do not flag based on elapsed time alone. In affectedWikiIds, put the OLD (superseded) page first, followed by the newer page(s) (or note-derived pages) that supersede it, e.g. \`["#old", "#newer"]\`
- For redundant: compare section headings and content themes between Claim pages. Flag when the pages are about the same concept and assert the same specific claim (allowing for differences in wording or level of detail). **Also apply this to Topic pages** — two Topics whose titles name the same concept despite surface differences (wording variants, presence/absence of particles, word order, or one being a needlessly narrow per-sample/per-composition slice of the other) are redundant even if you haven't read their member Claims; the fix is to merge them via "Organize topics" in Settings, not to edit content. **Also apply this to Atom (Insight) pages** — two Atoms are redundant when they describe the **same structure (Shape) about the same concept**, i.e. the same shape label (see each page's "Shape:" line) AND the same underlying relationship, not merely a similar topic area. Two Atoms that share a shape but abstract a genuinely different relationship are NOT redundant. IMPORTANT: in affectedWikiIds, put the page to KEEP first, and the page to MERGE INTO IT second. Prefer keeping the one with more recent updates, more sources, or better quality (for Topics, prefer the more general/reusable title). The suggestion should clearly state which page absorbs which
- Return an empty issues array if no issues are found

## Language

Output in: ${generationLanguageName(language)}. This applies to every user-facing text field: \`issues[].title\`, \`issues[].description\`, \`issues[].suggestion\`, \`recommendedAction.reason\`, and \`questions[].question\`, \`questions[].why\`, \`questions[].lookFor\`.

Exception: when you quote a wiki page's title inside these fields, quote it verbatim in its original language — do not translate the title itself.

This exception is about TEXT fields only. It never applies to \`affectedWikiIds\`, \`keepId\`, or \`absorbId\` — those always take the \`#N\` reference number shown in each page's \`## #N ...\` heading, never the title, regardless of output language.`;
}

/**
 * Lint 用のユーザーメッセージを構築する
 */
/**
 * ISO 日時文字列を `YYYY-MM-DD` に切り詰める。壊れた値は素通しする（表示劣化のみで済ませ、
 * 例外で lint 全体を落とさない）。
 */
function toDateOnly(iso: string): string {
  return iso.length >= 10 ? iso.slice(0, 10) : iso;
}

/**
 * ページに渡した順で `#1`〜`#N` の参照番号を振る（summary を除いた対象だけ）。
 *
 * buildLinterUserMessage 本文の見出しと、route が parseLinterOutput に渡す番号→id
 * 対応表を**同じ関数**から作ることで、順序のずれ（本文は N 番目でも対応表は別順、等）を
 * 構造的に起こらないようにする。
 */
export function numberWikis(wikis: WikiSnapshot[]): { targetWikis: WikiSnapshot[]; numberToId: Map<string, string> } {
  const targetWikis = wikis.filter((w) => w.kind !== "summary");
  const numberToId = new Map<string, string>();
  targetWikis.forEach((w, i) => numberToId.set(String(i + 1), w.id));
  return { targetWikis, numberToId };
}

/**
 * 1 回のフル点検の呼び出しで送る入力（指示文 + ページ一覧 + 直近ログ）の上限（estimateTokens の目安）。
 * 知見抽出の INGEST_INPUT_BUDGET_TOKENS と同じ考え方で、目安 72,000 は実測で 10 万前後になり、
 * 131,072 トークンのモデル（gpt-oss-120b など）でも出力の余白が残る
 */
export const LINT_INPUT_BUDGET_TOKENS = 72_000;

/**
 * モデルの枠から出した点検の予算の下限。これより小さいと窓が細かくなりすぎて呼び出しが数千回になる。
 * 枠が足りないモデルでは 1 回目で文脈超過のエラーになり、利用者に理由が見える
 */
export const LINT_MIN_INPUT_BUDGET_TOKENS = 12_000;

/** 点検 1 窓の予算: 72,000 とモデルの枠から出した値の小さいほう（下限 12,000）。枠が分からなければ 72,000 */
export function lintBudgetForContext(contextTokens: number | undefined): number {
  return Math.max(LINT_MIN_INPUT_BUDGET_TOKENS, capInputBudget(LINT_INPUT_BUDGET_TOKENS, contextTokens));
}

/** 直近ログがこの割合より大きいときは、最初の窓にだけ添える（窓ごとの入力を圧迫しないため） */
const RECENT_LOG_SHARE_LIMIT = 0.25;

/** 1 ページ分の記述（見出しは全体で通しの #N。窓に分けても番号は変えない） */
function describeWiki(w: WikiSnapshot, num: number): string {
  const kindLabel = w.kind === "claim" && w.level ? `concept/${w.level}` : w.kind;
  // UUID (id: …) を見出しに出さない — LLM への参照は #N（短い参照番号）に一本化する
  // （実データ規模で id・日時が入力トークンの大半を占めていた対策。id 自体は
  // route 側の numberToId 対応表から後で引き直す）。
  const updatedDate = toDateOnly(w.modifiedAt);
  const ingestedDate = w.lastIngestedAt ? toDateOnly(w.lastIngestedAt) : null;
  const lines = [
    `## #${num} [${kindLabel}] ${w.title}`,
    `Last updated: ${updatedDate}`,
    // 取り込み日が更新日と同じ日なら情報が増えないので省く（stale 判定は日付の前後関係が
    // わかれば十分で、時刻・重複日は要らない）。
    ingestedDate && ingestedDate !== updatedDate ? `Last ingested: ${ingestedDate}` : null,
    `Sources: ${w.derivedFromNotes.length} note(s)`,
    w.relatedClaims.length > 0
      ? `Related concepts: ${w.relatedClaims.join(", ")}`
      : null,
    // Atom の構造（shape）。redundant 判定で「同じ構造について同じことを言っているか」の手がかり
    w.kind === "atom" && w.shape ? `Shape: ${w.shape}` : null,
    // claim（知見）はタイトルが命題そのものなのでプレビューは重複。トピック・問答・洞察は
    // これまでどおりプレビューを出す。
    w.kind !== "claim" && w.bodyPreview ? `Preview: ${w.bodyPreview}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

const PAGE_SEPARATOR = "\n\n---\n\n";

/**
 * ページを窓に詰める単位（束）を作る。トピックとそのメンバー知見で 1 束、それ以外は 1 ページずつ。
 * 知見が複数のトピックに属するときは、最初に現れたトピックの束にだけ入れる（二重に送らない）
 */
function lintUnits(targetWikis: WikiSnapshot[]): WikiSnapshot[][] {
  const byId = new Map(targetWikis.map((w) => [w.id, w]));
  const assigned = new Set<string>();
  const units: WikiSnapshot[][] = [];
  for (const topic of targetWikis) {
    if (topic.kind !== "topic" || assigned.has(topic.id)) continue;
    assigned.add(topic.id);
    const unit = [topic];
    for (const claimId of topic.derivedFromClaims ?? []) {
      const member = byId.get(claimId);
      if (!member || assigned.has(member.id)) continue;
      assigned.add(member.id);
      unit.push(member);
    }
    units.push(unit);
  }
  // どのトピックにも属さないページは、種類ごとに元の順で並べる（同じ種類どうしが同じ窓に入りやすい）
  const rest = targetWikis.filter((w) => !assigned.has(w.id));
  const kinds = [...new Set(rest.map((w) => w.kind))];
  for (const kind of kinds) for (const w of rest) if (w.kind === kind) units.push([w]);
  return units;
}

export type LinterWindows = {
  /** 窓ごとの user メッセージ（窓が 1 つなら従来と同じ文面） */
  messages: string[];
  /** 全体で通しの #N → 元の id（どの窓の応答にも同じ表を使う） */
  numberToId: Map<string, string>;
  /** 窓ごとのページ数 */
  pageCounts: number[];
};

/**
 * フル点検の入力を窓に分けて組み立てる。
 *
 * @param budgetTokens 1 窓の上限（指示文を含む目安トークン）。Infinity なら 1 窓
 * @param reservedTokens 指示文（システムプロンプト）の目安トークン。各窓の予算から引く
 */
export function buildLinterWindowMessages(
  wikis: WikiSnapshot[],
  recentLog?: string,
  { budgetTokens = LINT_INPUT_BUDGET_TOKENS, reservedTokens = 0 }: { budgetTokens?: number; reservedTokens?: number } = {},
): LinterWindows {
  // summary（要約）は生成を止めた旧種別で、ユーザー向けに「以前の要約」として残っている
  // だけなので LLM には渡さない（実データ規模でコンテキスト長を超える対策。数値のしきい値
  // ではなく構造で減らす — FAQ の「隠れたフィルターは無い」に反しないよう、種別を渡すか
  // 渡さないかの一律ルールにする）。
  const { targetWikis, numberToId } = numberWikis(wikis);
  if (targetWikis.length === 0) {
    return { messages: ["No Wiki documents to analyze."], numberToId, pageCounts: [0] };
  }

  const numberOf = new Map(targetWikis.map((w, i) => [w.id, i + 1]));
  const described = new Map(targetWikis.map((w) => [w.id, describeWiki(w, numberOf.get(w.id)!)]));
  const cost = (w: WikiSnapshot) => estimateTokens(described.get(w.id)!) + estimateTokens(PAGE_SEPARATOR);

  // 直近ログ（直近 1 週間の Wiki 操作ログ）はフル点検のときだけクライアントが同送する（棚卸し D2）。
  // 大きすぎるときは最初の窓にだけ添える
  const logSection = recentLog ? `\n\n## Recent activity (newest first)\n\n${recentLog}` : "";
  const logTokens = estimateTokens(logSection);
  const logEverywhere = logTokens <= budgetTokens * RECENT_LOG_SHARE_LIMIT;
  // 窓の見出し（「k / K の部分です」）の分。目安なので多めに取る
  const headerTokens = 200;
  const pageBudget = (first: boolean) =>
    Math.max(1, budgetTokens - reservedTokens - headerTokens - (first || logEverywhere ? logTokens : 0));

  const windows: WikiSnapshot[][] = [];
  let current: WikiSnapshot[] = [];
  let used = 0;
  const flush = () => {
    if (current.length > 0) windows.push(current);
    current = [];
    used = 0;
  };
  for (const unit of lintUnits(targetWikis)) {
    const unitCost = unit.reduce((n, w) => n + cost(w), 0);
    const limit = pageBudget(windows.length === 0);
    if (used > 0 && used + unitCost > limit) flush();
    if (unitCost <= pageBudget(windows.length === 0) - used) {
      current.push(...unit);
      used += unitCost;
      continue;
    }
    // 1 束が 1 窓に収まらない（大きなトピック）: トピックを先頭にして、窓をまたいで分ける
    for (const w of unit) {
      const c = cost(w);
      if (used > 0 && used + c > pageBudget(windows.length === 0)) flush();
      current.push(w);
      used += c;
    }
  }
  flush();

  const total = windows.length;
  const messages = windows.map((pages, i) => {
    const body = pages.map((w) => described.get(w.id)!).join(PAGE_SEPARATOR);
    const header =
      total === 1
        ? `Analyze the following ${pages.length} Wiki documents for quality issues:`
        : `Analyze the following ${pages.length} Wiki documents for quality issues. This is part ${i + 1} of ${total} of the knowledge base (${targetWikis.length} documents in all); the other parts are checked in separate calls with the same instructions. Pages outside this part exist, so do not report an issue only because a related page is not shown here.`;
    const withLog = logSection && (i === 0 || logEverywhere) ? logSection : "";
    return `${header}\n\n${body}${withLog}`;
  });
  return { messages, numberToId, pageCounts: windows.map((p) => p.length) };
}

/** 窓に分けない版（全ページを 1 回で）。窓の組み立てと同じ記述・同じ番号になる */
export function buildLinterUserMessage(
  wikis: WikiSnapshot[],
  recentLog?: string,
): { text: string; numberToId: Map<string, string> } {
  const { messages, numberToId } = buildLinterWindowMessages(wikis, recentLog, { budgetTokens: Infinity });
  return { text: messages[0], numberToId };
}

/**
 * 窓ごとの issues をまとめる。同じ種類で、対象のページが重なるものは最初の 1 件だけ残す
 * （窓の境目で同じ重複が両側から報告されたとき）
 */
export function mergeWindowIssues(perWindow: LintIssue[][]): LintIssue[] {
  const merged: LintIssue[] = [];
  for (const issues of perWindow) {
    for (const issue of issues) {
      const dup = merged.some(
        (m) => m.type === issue.type && m.affectedWikiIds.some((id) => issue.affectedWikiIds.includes(id)),
      );
      if (!dup) merged.push(issue);
    }
  }
  return merged;
}

/** 窓ごとの questions をまとめる。同じ文の問いは 1 件にする */
export function mergeWindowQuestions(perWindow: LintQuestion[][]): LintQuestion[] {
  const seen = new Set<string>();
  const merged: LintQuestion[] = [];
  for (const questions of perWindow) {
    for (const q of questions) {
      const key = q.question.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(q);
    }
  }
  return merged;
}

/**
 * Linter の LLM 出力をパースする。
 *
 * validWikiIds を渡すと、questions の affectedWikiIds から実在しない id だけを間引く
 * （hallucination 防御。既存 issue の recommendedAction 検証と同じ考え方）。
 * 既存 issue の検出・出力ロジックはここでは一切変えない。
 */
/**
 * id 欄（affectedWikiIds / keepId / absorbId）の値を実 id に引き直す。
 *
 * 入力トークン対策で本文の見出しは UUID ではなく `#N`（参照番号）を使うため、LLM は
 * 通常 `#12` や `12`（数字のみ）で答える。加えて、タイトル言語の指示（`## Language` の
 * 「タイトルは原文のまま」例外）を誤って id 欄にまで適用し、id の代わりにページタイトルを
 * 書いてしまうこともある。この関数は `#N` / 数字のみ / 実 id（UUID 等）/ タイトル の
 * いずれの形で来ても、以下の優先順位で実 id に引き直す。
 *   1. すでに実在する id そのもの
 *   2. `#N` または `N`（参照番号）→ numberToId で引く
 *   3. ページタイトル → titleToId で引く
 * どれにも一致しなければ hallucination として落とす（null を返す）。
 *
 * validWikiIds が渡されない（= 呼び出し元がテスト等で検証を求めていない）ときは、
 * 既存動作を壊さないよう値をそのまま通す。
 */
function resolveWikiId(
  raw: string,
  validWikiIds: Set<string> | undefined,
  titleToId: Map<string, string> | undefined,
  numberToId: Map<string, string> | undefined,
): string | null {
  if (!validWikiIds) return raw;
  if (validWikiIds.has(raw)) return raw;
  const numMatch = raw.match(/^#?(\d+)$/);
  if (numMatch) {
    const byNumber = numberToId?.get(numMatch[1]);
    if (byNumber && validWikiIds.has(byNumber)) return byNumber;
  }
  const byTitle = titleToId?.get(raw);
  if (byTitle && validWikiIds.has(byTitle)) return byTitle;
  return null;
}

export function parseLinterOutput(
  text: string,
  validWikiIds?: Set<string>,
  titleToId?: Map<string, string>,
  numberToId?: Map<string, string>,
): { issues: LintIssue[]; questions: LintQuestion[] } {
  try {
    let jsonText = text.trim();
    const jsonMatch = matchCodeFence(jsonText);
    if (jsonMatch) {
      jsonText = jsonMatch[1].trim();
    }

    const parsed = JSON.parse(jsonText);
    const issuesRaw = parsed.issues ?? parsed;

    const issues: LintIssue[] = !Array.isArray(issuesRaw) ? [] : issuesRaw
      .filter((i: any) => i.type && i.title && i.description)
      .map((i: any): LintIssue | null => {
        const rawAffectedWikiIds: string[] = Array.isArray(i.affectedWikiIds)
          ? i.affectedWikiIds.map(String)
          : [];
        // タイトルが紛れ込んでいれば id に引き直し、どちらにも一致しない要素は落とす。
        const affectedWikiIds = rawAffectedWikiIds
          .map((id) => resolveWikiId(id, validWikiIds, titleToId, numberToId))
          .filter((id): id is string => id !== null);
        // PR-B6.2: recommendedAction の取り出し。
        // - type === "merge" 限定
        // - keepId / absorbId も同じ規則で id に引き直す。引き直せない、または
        //   affectedWikiIds に含まれていなければ無効として捨てる
        //   （LLM がノイズの id/タイトルを返した時の hallucination 防御）
        let recommendedAction: LintIssue["recommendedAction"];
        const ra = i.recommendedAction;
        const isRedundant = validateIssueType(i.type) === "redundant";
        if (ra && typeof ra === "object" && ra.type === "merge") {
          const rawKeepId = typeof ra.keepId === "string" ? ra.keepId : "";
          const rawAbsorbId = typeof ra.absorbId === "string" ? ra.absorbId : "";
          const keepId = rawKeepId ? resolveWikiId(rawKeepId, validWikiIds, titleToId, numberToId) : null;
          const absorbId = rawAbsorbId ? resolveWikiId(rawAbsorbId, validWikiIds, titleToId, numberToId) : null;
          if (
            keepId &&
            absorbId &&
            keepId !== absorbId &&
            affectedWikiIds.includes(keepId) &&
            affectedWikiIds.includes(absorbId)
          ) {
            recommendedAction = {
              type: "merge",
              keepId,
              absorbId,
              reason: typeof ra.reason === "string" ? ra.reason : undefined,
            };
          }
        }
        // redundant は recommendedAction が必須。引き直せず落ちたなら issue ごと捨てる。
        if (isRedundant && !recommendedAction) return null;
        return {
          type: validateIssueType(i.type),
          severity: validateSeverity(i.severity),
          title: String(i.title),
          description: String(i.description),
          affectedWikiIds,
          suggestion: String(i.suggestion ?? ""),
          recommendedAction,
        };
      })
      .filter((i: LintIssue | null): i is LintIssue => i !== null);

    const questionsRaw = parsed.questions;
    const questions: LintQuestion[] = !Array.isArray(questionsRaw) ? [] : questionsRaw
      .filter((q: any) => q && typeof q.question === "string" && typeof q.why === "string")
      .map((q: any) => {
        const rawAffectedWikiIds: string[] = Array.isArray(q.affectedWikiIds)
          ? q.affectedWikiIds.map(String)
          : [];
        // 実在しない id・引き直せないタイトルは間引く（validWikiIds が渡されたときのみ。
        // questions は wiki 一覧が確実に手元にある呼び出し元（route）からしか
        // parseLinterOutput を呼ばないため、この検証を効かせられる）。
        const affectedWikiIds = rawAffectedWikiIds
          .map((id) => resolveWikiId(id, validWikiIds, titleToId, numberToId))
          .filter((id): id is string => id !== null);
        const needs: LintQuestionNeeds = q.needs === "external" ? "external" : "internal";
        return {
          question: String(q.question),
          why: String(q.why),
          affectedWikiIds,
          needs,
          lookFor: needs === "external" && typeof q.lookFor === "string" ? q.lookFor : undefined,
        };
      });

    return { issues, questions };
  } catch (err) {
    console.error("Linter 出力のパース失敗:", describeErrorForLog(err));
    return { issues: [], questions: [] };
  }
}

function validateIssueType(type: string): LintIssueType {
  if (["contradiction", "orphan", "gap", "stale", "redundant", "missing-source"].includes(type)) {
    return type as LintIssueType;
  }
  return "gap";
}

function validateSeverity(severity: string): LintSeverity {
  if (["info", "warning", "error"].includes(severity)) {
    return severity as LintSeverity;
  }
  return "info";
}

/** 配列の欄を読む。配列でなければ空、要素は文字列だけ */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * ローカルで検出可能な Orphan/Redundant 問題をチェックする（LLM 不要）。
 * Stale（後から来た知見に追い越されたか）は日数で機械判定できないため、LLM lint 側でのみ扱う。
 */
export function detectLocalIssues(wikis: WikiSnapshot[]): LintIssue[] {
  const issues: LintIssue[] = [];

  // Wiki ID → Wiki のマップ
  const wikiById = new Map(wikis.map((w) => [w.id, w]));

  // 題 → 最初にその題を持つ Wiki（参照のたびに総当たりしない）
  const wikiByTitle = new Map<unknown, WikiSnapshot>();
  for (const w of wikis) {
    if (!wikiByTitle.has(w.title)) wikiByTitle.set(w.title, w);
  }

  // 全 Wiki の relatedClaims に含まれている ID セット
  const referenced = new Set<string>();
  for (const w of wikis) {
    for (const rc of strings(w.relatedClaims)) {
      // relatedClaims はタイトルなので、ID に変換
      const target = wikiByTitle.get(rc);
      if (target) referenced.add(target.id);
    }
    // derivedFromNotes で参照している Wiki も含む
    for (const noteId of strings(w.derivedFromNotes)) {
      if (wikiById.has(noteId)) referenced.add(noteId);
    }
  }

  // Contradiction チェック（atom）: resolveAtomDuplicates が LLM で "contradiction" と
  // 判定し、双方向に書いた conflictsWith を機械的に列挙する（LLM lint とは別経路。
  // ここは判定済みの事実を表示するだけなので LLM 不要）。id ペアの重複列挙を避けるため
  // id が小さい方を先に処理した時だけ issue を作る。
  for (const w of wikis) {
    if (w.kind !== "atom") continue;
    for (const otherId of strings(w.conflictsWith)) {
      if (w.id >= otherId) continue; // 逆向きの重複を弾く（片方だけ処理）
      const other = wikiById.get(otherId);
      if (!other) continue;
      issues.push({
        type: "contradiction",
        severity: "error",
        title: `"${w.title}" and "${other.title}" contradict each other`,
        description: `These two Insights (Atoms) were judged to conflict in direction/condition/conclusion when discovered — both were kept rather than silently merged.`,
        affectedWikiIds: [w.id, otherId],
        suggestion: `Open both "${w.title}" and "${other.title}" to compare and decide which (if either) still holds.`,
      });
    }
  }

  for (const w of wikis) {
    // Orphan チェック: Claim で他から参照されておらず、自身も他を参照していない
    if (w.kind === "claim") {
      const isReferenced = referenced.has(w.id);
      const hasOutgoing = strings(w.relatedClaims).length > 0;
      const hasSources = strings(w.derivedFromNotes).length > 0;
      if (!isReferenced && !hasOutgoing && !hasSources) {
        issues.push({
          type: "orphan",
          severity: "warning",
          title: `"${w.title}" is an orphan Claim`,
          description: `This Claim has no connections to other Wiki pages or source notes.`,
          affectedWikiIds: [w.id],
          suggestion: `Consider linking it to related Claims, or delete if no longer relevant.`,
        });
      }
    }

    // Orphan チェック（topic / answer）: メンバー知見・資料が 0 件のページ。
    // 知見の削除で 0 件になった話題はそのまま残す設計（本文は書き直さない）ので、
    // ここで検出して点検結果に出す。LLM 不要でローカルに判定できる。
    // 新形式トピック（topicMarkdown あり）は derivedFromClaims を使わず derivedFromNotes
    // （資料 id）にメンバーを持つため、両方が空のときだけ空トピックとみなす。
    // answer（回答ページ）もトピックと同じ規則で扱う（決定事項）。
    if ((w.kind === "topic" || w.kind === "answer") && strings(w.derivedFromClaims).length === 0 && strings(w.derivedFromNotes).length === 0) {
      issues.push({
        type: "orphan",
        severity: "warning",
        title: w.kind === "answer" ? `"${w.title}" is an answer page with no sources` : `"${w.title}" is a topic with no member claims`,
        description: `This page has no Claims or sources linked to it (derivedFromClaims and derivedFromNotes are both empty), likely because all member Claims/sources were deleted.`,
        affectedWikiIds: [w.id],
        suggestion: w.kind === "answer" ? `Link existing sources to it if there are any. An answer the user chose to keep can stay without sources.` : `Delete this topic page, or link existing Claims/sources to it.`,
      });
    }
  }

  // Redundant チェック（topic）: 題が同じと機械的に言い切れる話題（空白・大文字小文字・ハイフン・
  // 「の」・末尾の括弧書きの違いだけ）。判定は取り込み時の名寄せと同じ topic-title-key に一本化している。
  // 包含（「X」と「Y の X」）や語順違いなどの近縁話題は LLM lint 側で拾う。
  const topics = wikis.filter((w) => w.kind === "topic");
  for (const group of groupSameTitleTopics(topics)) {
    // 出典の数が多い方を残す（同点ならより新しい方）
    const sourceCount = (w: WikiSnapshot) => strings(w.derivedFromNotes).length + strings(w.derivedFromClaims).length;
    const sorted = [...group].sort((a, b) => {
      const diff = sourceCount(b) - sourceCount(a);
      if (diff !== 0) return diff;
      return new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime();
    });
    const keep = sorted[0];
    for (const absorb of sorted.slice(1)) {
      issues.push({
        type: "redundant",
        severity: "warning",
        title: `"${keep.title}" and "${absorb.title}" name the same topic`,
        description: `These two Topic pages have the same title once spacing, casing, hyphens, the particle の and a trailing parenthetical gloss are ignored, so they should be a single page.`,
        affectedWikiIds: [keep.id, absorb.id],
        suggestion: `Merge "${absorb.title}" into "${keep.title}" via "Organize topics" in Settings.`,
        recommendedAction: { type: "merge", keepId: keep.id, absorbId: absorb.id, reason: `Same title after normalization; keeping the one with more sources / more recently updated.` },
      });
    }
  }

  return issues;
}

/** 機械的に自動アーカイブできる「空になったナレッジ」の候補 */
export type AutoArchiveCandidate = {
  id: string;
  title: string;
  kind: "topic" | "claim";
  /**
   * empty-topic: メンバー知見 0 件の話題 / orphaned-source: 出どころのノートが全て消失した知見 /
   * sources-gone: 新形式トピックで、資料がすべてノート id かつどれも有効なノートに無い
   */
  reason: "empty-topic" | "orphaned-source" | "sources-gone";
};

/**
 * 機械的に判定できる「空になったナレッジ」を検出する（LLM 不要）。
 *
 * AI の判断（古い・冗長）はここに含めない — 人が点検結果から一括で選んでアーカイブする
 * 操作（WikiLintView 側）に回す。ここで拾うのは次の 2 種類のみ:
 *
 * - 空トピック: derivedFromClaims が空（統合や知見の削除で残った空の入れ物）
 * - 出どころ喪失知見: derivedFromNotes に有効なノート（ゴミ箱でも未検出でもない）が
 *   1 つも無い。validNoteIds は既存のインデックス（getActiveNotes 相当）から作る
 *   前提で、ここでは重いドキュメントロードを行わない。
 *
 * 呼び出し側は返ってきた候補を archive してから、残りの snapshot で通常の lint
 * （detectLocalIssues / LLM lint）を走らせる。fm.wikiFiles は archived/trashed を
 * 除外済みなので、既にアーカイブ済みのエントリはそもそも wikis に含まれず冪等になる。
 */
export function detectAutoArchivable(
  wikis: WikiSnapshot[],
  validNoteIds: Set<string>,
): AutoArchiveCandidate[] {
  const candidates: AutoArchiveCandidate[] = [];
  for (const w of wikis) {
    // 新形式トピック（derivedFromNotes に資料 id を持つ）を誤って空判定しないよう、
    // derivedFromClaims と derivedFromNotes の両方が空のときだけ「空トピック」とみなす。
    // answer（回答ページ）は出典の有無にかかわらず自動では片づけない（決定事項・2026-12-23）。
    // 利用者が「ナレッジに残す」を押すか MCP の save_answer で頼んで作るページなので、機械が
    // 片づけると、残したはずのものが次の起動で消える（引用の無い回答は出典が空になる）。
    if (w.kind === "topic" && (w.derivedFromClaims ?? []).length === 0 && w.derivedFromNotes.length === 0) {
      candidates.push({ id: w.id, title: w.title, kind: w.kind, reason: "empty-topic" });
      continue;
    }
    // 新形式トピック（derivedFromClaims が空・derivedFromNotes が 1 件以上）で、資料が
    // すべてノート id（外部プレフィックス無し）かつ、どれも validNoteIds に無いとき。
    // detectAutoArchivable の claim 側（orphaned-source）と同じ理由で、有効なノートが
    // 1 件も渡されない（起動直後で索引が未読込）ときは判定しない。
    if (
      w.kind === "topic"
      && (w.derivedFromClaims ?? []).length === 0
      && w.derivedFromNotes.length > 0
      && validNoteIds.size > 0
    ) {
      const noteSources = w.derivedFromNotes.filter((id) => !id.includes(":"));
      const hasExternalSource = w.derivedFromNotes.length > noteSources.length;
      if (!hasExternalSource) {
        const hasValidSource = noteSources.some((noteId) => validNoteIds.has(noteId));
        if (!hasValidSource) {
          candidates.push({ id: w.id, title: w.title, kind: w.kind, reason: "sources-gone" });
          continue;
        }
      }
    }
    // 有効なノートが 1 件も渡されないときは「全部消えた」と「まだ索引が読めていない」を
    // 区別できない（起動直後に noteIndex が null のまま呼ぶと全知見を誤って片付けた、
    // 2026-09-17 に確認）。片付けない側に倒す。
    if (w.kind === "claim" && validNoteIds.size > 0) {
      // 出どころが「ノートだけ」で、そのノートが 1 つも残っていないときだけ片付ける。
      //
      // derivedFromNotes にはノート id 以外も入る（pdf: / url: / document: / chat: /
      // memo: の外部ソース。[[project_lineage_external_source_prefixes]]）。これらは
      // ノート索引に載らないので validNoteIds では引けず、「消えた」とは判定できない。
      // 素材から作った知見はすべてこの形なので、prefix 付きが 1 つでもあれば残す。
      // 出どころが空の知見も、どのフィールドに来歴があるか（derivedFromChats など）を
      // この関数からは見られないため、自動では片付けない（点検の orphan が拾う）。
      const noteSources = w.derivedFromNotes.filter((id) => !id.includes(":"));
      const hasExternalSource = w.derivedFromNotes.length > noteSources.length;
      if (noteSources.length > 0 && !hasExternalSource) {
        const hasValidSource = noteSources.some((noteId) => validNoteIds.has(noteId));
        if (!hasValidSource) {
          candidates.push({ id: w.id, title: w.title, kind: "claim", reason: "orphaned-source" });
        }
      }
    }
  }
  return candidates;
}

/**
 * 資料の一部だけがゴミ箱・未検出になった新形式トピックを検出する（LLM 不要）。
 *
 * detectAutoArchivable の sources-gone（資料が全滅）と違い、こちらは
 * 「1 件以上あるが全部ではない」ケースを拾う — 自動アーカイブはせず、点検の warning
 * として出し、資料の見直し（手入れ画面の「資料から作り直す」等）を人に促す。
 * 旧形式トピック（derivedFromClaims にメンバーを持つ）は対象外。
 * validNoteIds が空（起動直後で索引が未読込）のときは判定しない
 * （detectAutoArchivable と同じ理由 — 全件誤判定を避ける）。
 */
export function detectMissingSourceIssues(
  wikis: WikiSnapshot[],
  validNoteIds: Set<string>,
): LintIssue[] {
  if (validNoteIds.size === 0) return [];
  const issues: LintIssue[] = [];
  for (const w of wikis) {
    // answer（回答ページ）もトピックと同じ規則で扱う（決定事項）。
    if ((w.kind !== "topic" && w.kind !== "answer") || (w.derivedFromClaims ?? []).length > 0) continue;
    const noteSources = w.derivedFromNotes.filter((id) => !id.includes(":"));
    if (noteSources.length === 0) continue;
    const missingCount = noteSources.filter((noteId) => !validNoteIds.has(noteId)).length;
    // 1 件以上・全部ではない（全滅は detectAutoArchivable の sources-gone が拾う）
    if (missingCount === 0 || missingCount >= noteSources.length) continue;
    issues.push({
      type: "missing-source",
      severity: "warning",
      title: `"${w.title}" cites a source that is missing`,
      description: `${missingCount} of ${noteSources.length} source note(s) cited by this page are in the trash or could not be found.`,
      affectedWikiIds: [w.id],
      suggestion: `${missingCount} source(s) missing`,
    });
  }
  return issues;
}

// ---- gap（専用ページが無い話題）の被覆確認 ----
// 窓の外にあるトピックを LLM が知らない・見落とすため、gap の多くは偽の指摘になる。
// 窓の結果をまとめた後、全トピックの題だけを見せて「すでに扱っているか」を 1 回だけ確かめる。

export function buildGapCoverageSystemPrompt(language: string): string {
  return `You verify "missing page" reports from a knowledge-base check.

You receive a list of reported gaps (subjects that the check says have no dedicated page) and the titles of ALL existing topic pages. For each gap, decide whether an existing topic page already has THAT subject as its main subject.

Rules:
- covered: true only when an existing topic's subject is the very subject the gap says is missing. Differences in wording, parenthetical notes, or added words such as "principles" or "overview" do not matter (e.g. gap "Sourdough starter care" vs. existing "Sourdough Starter (maintenance)" -> covered).
- A topic that covers only ONE ASPECT of the gap's subject is NOT covered (e.g. gap "Bread proofing" vs. existing "Humidity of proofing" or "Proofing of bread dough: temperature" -> covered: false).
- A gap that is NARROWER than an existing topic is NOT covered (e.g. gap "Overall picture of integrating curry roux and spices" vs. existing "Curry roux" -> covered: false).
- If you are unsure, answer covered: false.
- Refer to existing topics only by their number (T<n>) from the list. Never invent a number.

Output JSON only, with no other text:
{"verdicts":[{"gap":1,"covered":true,"topic":"T12"},{"gap":2,"covered":false}]}
"topic" is present only when covered is true.
Write any free text in ${language === "ja" ? "Japanese" : "English"}; JSON keys stay in English.`;
}

export function buildGapCoverageUserMessage(
  gaps: LintIssue[],
  topics: { id: string; title: string }[],
): string {
  const gapLines = gaps.map((g, i) => `G${i + 1}: ${g.title} — ${g.description}`);
  const topicLines = topics.map((t, i) => `T${i + 1}: ${t.title}`);
  return `## Reported gaps\n${gapLines.join("\n")}\n\n## Existing topic titles\n${topicLines.join("\n")}`;
}

/**
 * 被覆確認の応答から「すでに扱われている穴」を取り出す。
 * 解決できない答え（範囲外の gap・実在しない T 番号など）は捨てる＝穴を残す。
 */
export function parseGapCoverage(
  text: string,
  gaps: LintIssue[],
  topics: { id: string; title: string }[],
): Array<{ gapIndex: number; topicId: string }> {
  try {
    let jsonText = text.trim();
    const jsonMatch = matchCodeFence(jsonText);
    if (jsonMatch) jsonText = jsonMatch[1].trim();
    let parsed: any;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      // 前後に文があるときは最初の { から最後の } までを拾う
      const a = jsonText.indexOf("{");
      const b = jsonText.lastIndexOf("}");
      if (a < 0 || b <= a) return [];
      parsed = JSON.parse(jsonText.slice(a, b + 1));
    }
    const verdicts = parsed?.verdicts;
    if (!Array.isArray(verdicts)) return [];

    // 題で引き直せるのは、その題のトピックが 1 件だけのとき（同じ題が複数あるとどれを指すか決まらない）
    const titleCount = new Map<string, number>();
    for (const t of topics) titleCount.set(t.title, (titleCount.get(t.title) ?? 0) + 1);
    const titleToTopicId = new Map(topics.filter((t) => titleCount.get(t.title) === 1).map((t) => [t.title, t.id]));
    const seen = new Set<number>();
    const out: Array<{ gapIndex: number; topicId: string }> = [];
    for (const v of verdicts) {
      if (!v || v.covered !== true) continue;
      const gapMatch = String(v.gap ?? "").trim().match(/^G?(\d+)$/i);
      if (!gapMatch) continue;
      const gapNo = Number(gapMatch[1]);
      if (gapNo < 1 || gapNo > gaps.length) continue;
      const rawTopic = String(v.topic ?? "").trim();
      let topicId: string | undefined;
      const topicMatch = rawTopic.match(/^T?(\d+)$/i);
      if (topicMatch) {
        const n = Number(topicMatch[1]);
        if (n >= 1 && n <= topics.length) topicId = topics[n - 1].id;
      } else if (rawTopic) {
        topicId = titleToTopicId.get(rawTopic);
      }
      if (!topicId) continue;
      if (seen.has(gapNo)) continue;
      seen.add(gapNo);
      out.push({ gapIndex: gapNo - 1, topicId });
    }
    return out;
  } catch (err) {
    console.error("gap 被覆確認の出力のパース失敗:", describeErrorForLog(err));
    return [];
  }
}
