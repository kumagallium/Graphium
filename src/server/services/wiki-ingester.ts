// Wiki Ingester
// ノートコンテンツを LLM に渡して Wiki ドキュメントの構造化データを生成する

import type {
  BackingEntry,
  ClaimLevel,
  ClaimRole,
  EpistemicStatus,
  FrameValue,
  KeyParameter,
  ModalQualifier,
  ProcedureContext,
  StatementForm,
  WikiKind,
} from "../../lib/document-types.js";
import {
  BACKING_SOURCE_VALUES,
  EPISTEMIC_STATUS_ORDER,
  FRAME_COMPARATOR_VALUES,
  MODAL_QUALIFIER_VALUES,
  STATEMENT_FORM_VALUES,
} from "../../lib/document-types.js";
import { containsWithin, normalizeForQuoteMatch, quoteAppearsInAny, containsWithinCaseSensitive } from "./quote-check.js";
import { splitNumericText } from "./frame-number.js";
import { buildExistingClaimIndex, resolveExistingClaimRef, type ExistingClaimIndex } from "./ingest-existing-index.js";
import { splitStateText } from "./frame-state.js";
import { jsonrepair } from "../../lib/bounded-json-repair.js";
import { generationLanguageName } from "../../lib/language.js";
import { matchCodeFence } from "../../lib/llm-fence.js";
import { describeErrorForLog } from "./log-redact.js";

/** Ingester が返す判断フレーム（title ベース。WikiMeta の DecisionFrame は id ベース） */
export type IngesterDecisionFrame = {
  triggerTitles: string[];
  action: string;
  rationale: string | null;
  rationaleRuleTitles?: string[];
};
export type IngesterRuleFrame = {
  conditions: FrameValue[];
  consequences: FrameValue[];
  mechanism?: string;
};
export type IngesterObservationFrame = {
  featureOfInterest?: string;
  /** この観測が成り立った条件（知見が言っているものだけ。無ければキーごと持たない） */
  conditions?: FrameValue[];
  results: FrameValue[];
};

/** Claim の研究プロセス役割（提案 v4 Phase 1.1）として認める値の一覧 */
const CLAIM_ROLE_VALUES: ClaimRole[] = [
  "finding",
  "decision",
  "anomaly",
  "question",
  "setup",
  "interpretation",
  "issue",
];

/** Phase η: EpistemicStatus として認める値（順序 = 低→高） */
const EPISTEMIC_STATUS_VALUES = EPISTEMIC_STATUS_ORDER;

/** KeyParameter.necessity として認める値の一覧 */
const NECESSITY_VALUES: KeyParameter["necessity"][] = ["critical", "important", "incidental"];

export type WikiSection = {
  heading: string;
  content: string;
};

export type RelatedClaimRef = {
  title: string;
  /** この Claim との関連を説明する一�� */
  citation: string;
};

export type ExternalRef = {
  url: string;
  title: string;
  /** この参照が何を裏付けるかの一文 */
  citation: string;
};

export type IngesterOutput = {
  kind: WikiKind;
  title: string;
  sections: WikiSection[];
  suggestedAction: "create" | "merge";
  mergeTargetId?: string;
  confidence: number;
  /** Claim の抽象度レベル（claim のみ。summary では undefined） */
  level?: ClaimLevel;
  /** principle 判定時に LLM が指し示したノート内の該当文（自己検証用） */
  evidenceSpan?: string;
  /**
   * Claim の研究プロセス役割（提案 v4 Phase 1.1）。
   * claim のみで意味を持つ。複数値可。LLM が自動推定する。
   * 認識不能・パース失敗時は undefined で、機能的には従来通り動作する。
   */
  claimRole?: ClaimRole[];
  /**
   * 命題の認識論的ステータス（Phase η）。
   * claim のみで意味を持つ。LLM が note 中の hedge marker / 観察言語 / 教科書参照
   * などから自動推定。不明時は undefined (= interpretation 扱い)。
   */
  epistemicStatus?: EpistemicStatus;
  /**
   * 主張が依存する手順条件（提案 v4 Phase 2.3）。
   * Claim のみで意味を持つ。LLM が PROV 構造を読んで埋める。
   * Procedure-independent な命題（純粋に概念的なもの）では undefined。
   */
  procedureContext?: ProcedureContext;
  /**
   * 反例条件（Toulmin Rebuttal, Phase γ）。Claim のみで意味を持つ。
   * ノート本文に「ただし X の場合は」「except when」等の記述が無ければ空配列。
   * LLM に無理な捻出は禁止（Do NOT invent）。
   */
  rebuttalConditions?: string[];
  /**
   * Warrant の裏付け（Toulmin Backing, Phase γ）。Claim のみで意味を持つ。
   * 教科書・外部論文・内部 Claim を Warrant（推論則）の根拠として明示している場合のみ抽出。
   */
  backing?: BackingEntry[];
  /**
   * 確からしさの程度（Toulmin Modal qualifier, Phase γ）。Claim のみで意味を持つ。
   * 不明時は "probably" にフォールバックする保守的デフォルト。
   */
  modalQualifier?: ModalQualifier;
  /** 文の形（instance / general）。transport-only の生値で、パーサが検証する */
  statementForm?: StatementForm;
  /** 判断フレーム（title ベース。id 解決はクライアント側） */
  decisionFrame?: IngesterDecisionFrame;
  /** 規則フレーム */
  ruleFrame?: IngesterRuleFrame;
  /** 観測フレーム */
  observationFrame?: IngesterObservationFrame;
  /** 原文照合で捨てた frame / 項目の数（transport-only） */
  droppedFrames?: number;
  /**
   * この Claim が属する話題（topic）の名前（名詞句、ノートの言語）。claim のみ。
   * 話題ページは複数 Claim を概念ごとに束ねるページで、既存の話題と同じ概念なら
   * 既存タイトルをそのまま再利用する（下の "Topics (existing)" 参照）。
   * 非文字列・空文字・重複は下流でフィルタする（件数の上限は無い）。
   */
  topics?: string[];
  /** 関連する既存 Claim（引用付き） */
  relatedClaims: RelatedClaimRef[];
  /** 根拠となる外部参照 URL（引用付き） */
  externalReferences: ExternalRef[];
};

export type ExistingWikiInfo = {
  id: string;
  title: string;
  kind: WikiKind;
  /** kind === "topic" のとき、定義節の先頭文（index 用。無ければ空） */
  oneLiner?: string;
};

/** Ingest 時に適用する Skill の情報 */
export type IngestSkill = {
  title: string;
  prompt: string;
};

/**
 * 判断・規則・観察の frame 抽出指示（Statement form / Decision frame / Rule frame / Observation frame）。
 * /ingest と補完ルート（/frames）で共有する。出力は parseIngesterOutput が原文と照合する。
 */
export function buildFrameInstructions(): string {
  return `## Statement form

Set \`statementForm\` on every Claim:

- \`instance\`: an individual case — a specific sample, run, or condition ("試料 A をボールミル粉砕したら κ_lat が下がった" / "Sample A dropped in κ_lat after ball milling").
- \`general\`: a rule about a kind of thing ("ボールミル粉砕は κ_lat を下げる" / "Ball milling lowers lattice thermal conductivity").

If unsure, omit the key. **Do NOT invent a classification** — if the note does not make clear whether this is an individual case or a general rule, omit the key. If the note has none, omit the key entirely.

## Decision frame

Only when \`claimRole\` includes \`decision\`. Capture what was decided and why — **only as the note itself says it**.

- \`triggerTitles\`: titles of the findings that prompted the decision — a finding in this same output, or a title from Existing Wikis. Never invent a title.
- \`action\`: **quote verbatim from the note — never summarize or paraphrase.**
- \`rationale\`: **quote verbatim from the note — never summarize or paraphrase.** If the note states no reason, set \`rationale: null\`. **Do NOT invent a rationale.** Never restate \`action\` as the rationale.
- \`rationaleRuleTitles\`: titles of general rules the note invokes as the reason (optional).

Everything not found verbatim in the note is discarded by a checker. If the note has none, omit the key entirely.

## Rule frame

Only when \`statementForm\` is \`general\` **and** the Claim states a relation of the form "when X is changed, applied, or passes a threshold, Y changes or happens".

These are **not** rules — omit the key:

- a definition, or what a term means (「空気圧とは、タイヤの中の空気の圧力のこと」)
- what a feature, screen, or tool does or offers — a specification or a release note (「この画面では並べ替えができる」「v1.2 で検索を追加した」)
- a property of one thing with nothing varied (「銅は赤みのある金属である」)
- a decision or a plan (that belongs in the Decision frame)

Express the rule as conditions and consequences of the same shape (\`FrameValue\`):

- \`conditions\`: what is varied, applied, or exceeded — the knob. The thing the rule is about (a material, a product, a document) is **not** a condition merely by existing; use \`present\` only for an operation or a factor that is applied.
- \`consequences\`: what changes or happens as a result.
- **Both are required.** If the note does not give both a condition and a consequence, omit \`ruleFrame\`; a frame with one side empty is discarded by the checker.
- \`span\`: **verbatim quote from the note** containing this condition or consequence.
- \`item\`, \`value\`, \`unit\`: words that appear inside that \`span\`. Do not normalize or translate them.
- \`comparator\`: one of \`eq\`, \`lt\`, \`gt\`, \`le\`, \`ge\`, \`increases\`, \`decreases\`, \`present\`, \`absent\`. Omit it if none fits.
  - \`increases\` / \`decreases\`: the quantity goes up or down. "The more X, …" (「X が大きいほど」) is \`increases\` on X; "the shorter X, …" is \`decreases\` on X.
  - \`lt\` / \`gt\` / \`le\` / \`ge\`: a threshold, **always with \`value\`** (「850 ℃を超えると」 → \`gt\`, value "850 ℃"). Without a value, do not use them.
  - \`eq\`: a stated level or state. A static "high" or "large" (「高い」「大きい」) is \`eq\` with that word as \`value\`, not \`increases\`.
  - \`present\` / \`absent\`: something is applied or happens, or does not. Do not pair \`absent\` with an already negated word.
- A condition and a consequence are different things. Never put the same \`item\` on both sides.
- \`mechanism\`: **quote verbatim from the note** the stated cause; omit if the note gives none. **Do NOT invent a mechanism.**
- Never convert or compute numbers — do not turn "1.2e-3" into 0.0012 or "4 min" into 240 s. If unsure, copy the value text exactly as written; the checker splits plain number-and-unit forms itself.

Example: 「ボールミル粉砕は κ_lat を下げるが Cu 空孔経由で S も下げる」 →
\`conditions: [{ item: "ボールミル粉砕", comparator: "present", span: "ボールミル粉砕は κ_lat を下げる" }]\`,
\`consequences: [{ item: "κ_lat", comparator: "decreases", span: "ボールミル粉砕は κ_lat を下げる" }, { item: "S", comparator: "decreases", span: "Cu 空孔経由で S も下げる" }]\`,
\`mechanism: "Cu 空孔経由"\`.
(Every \`item\` appears inside its own \`span\`; an abstract label such as "処理" that the span does not contain would be discarded.)

If the note has none, omit the key entirely.

## Observation frame

Only when \`statementForm\` is \`instance\` **and** \`epistemicStatus\` is \`observation\`.

- \`featureOfInterest\`: the thing observed (a sample name, a system), in the note's own words. **Do NOT invent** a feature of interest or a value the note does not state.
- \`conditions\`: the condition(s) this observation was made under, as the Claim itself states them — what was set, varied, or applied for this case. Same \`FrameValue\` shape as \`results\` (\`span\` verbatim; \`item\` / \`value\` / \`unit\` inside the span). Only the conditions the Claim is about; the rest of the protocol belongs in \`procedureContext\`. When the note gives a setting (a temperature, a time, an amount, a size), the condition is \`eq\` with that setting as \`value\` — not a bare \`present\`. Omit the key if the note states none. **Do NOT invent a condition.**
- \`results\`: the quantities seen, in the same \`FrameValue\` shape as the Rule frame (\`span\` verbatim; \`item\` / \`value\` / \`unit\` inside the span).
- A relation seen in one run or one series (「この試料で X を上げたら Y が下がった」) is an \`instance\`: put X in \`conditions\` and Y in \`results\`. Do not make it a Rule frame.

Example: 「湯温 92 ℃で 3 分抽出した 1 杯は、濃度が 1.35% だった」 →
\`conditions: [{ "item": "湯温", "comparator": "eq", "value": "92 ℃", "span": "湯温 92 ℃で 3 分抽出した 1 杯は、濃度が 1.35% だった" }]\`,
\`results: [{ "item": "濃度", "comparator": "eq", "value": "1.35%", "span": "湯温 92 ℃で 3 分抽出した 1 杯は、濃度が 1.35% だった" }]\`

If the note has none, omit the key entirely.`;
}

/**
 * Ingester 用のシステムプロンプトを構築する
 *
 * 知識発展型: ノートの単純な要約ではなく、既存 Claim との関連づけ・
 * 新しい洞察の生成・根拠の提示を行う
 */
/**
 * 元が AI との会話の記録のときだけ足す節。測定（2026-11-18、会話 3 本 × 18 回）で、本人の発言だけを
 * 根拠にした知見が 69% から 85% に増え、AI の中身を本人のものとして書く誤りが減った文。
 * 本文の見出しは画面の言語で変わるので、日本語（私 / AI）と英語（Me / AI）の両方を名指しする
 */
export const CONVERSATION_SOURCE_BLOCK = `## When the source is a conversation with an AI (read before harvesting)

The source note is a record of a conversation between the user and an AI. In this record, lines marked 「私」 or "Me" are what the user wrote, verbatim, and lines marked "AI" are excerpts of the AI's replies.

- **Harvest the points that come from the user's own lines first.** Go through the 「私」 / "Me" lines before anything else and pull out what the user states there — a judgment, a choice and its reason, a policy, a preference, a correction, an open question. Use the "AI" line just before a user line only to recover what the user was responding to.
- **A point whose only ground is an "AI" line is the AI's assessment, not the user's.** Keep it apart from the user's points: never write it as something the user found, decided or confirmed. If it is worth keeping at all, say in the first sentence that it is what the AI stated (「AI の見立てでは」「AI の報告では」 / "According to the AI"), and set \`epistemicStatus\` no higher than \`interpretation\`.`;

export function buildIngesterSystemPrompt(
  language: string,
  existingWikis: ExistingWikiInfo[],
  skills?: IngestSkill[],
  opts?: {
    isDocument?: boolean;
    isMemo?: boolean;
    /** 元が AI との会話の記録か（本人の発言を先に拾う節を足す） */
    isConversation?: boolean;
    /** 予算で絞った既存の知見一覧（無ければ existingWikis の知見を全部載せる） */
    existingIndex?: ExistingClaimIndex;
  },
): string {
  // 一覧は知見だけ・短い番号つき（ingest-existing-index.ts）
  const existingIndex = opts?.existingIndex ?? buildExistingClaimIndex(existingWikis, "");
  const omittedNote = existingIndex.omitted > 0
    ? `\n\n(${existingIndex.omitted} other existing Claims are not listed here; they are less related to this note. Do not guess their ids.)`
    : "";
  const wikiListText = existingIndex.shown > 0
    ? `${existingIndex.text}${omittedNote}`
    : "(none yet)";

  const hasExistingConcepts = existingIndex.shown > 0;

  const ja = language === "ja";

  // 取り込んだ外部文書（PDF / Word / URL / チャット）は通常、複数の転用可能な知見を主張する。
  // 旧 Summary が存在した頃は、文書を読み切ってリッチな Summary を作っても見出し級の
  // 1 件だけを Claim に昇格させ、残りを Summary に埋もれさせる過少抽出が起きていた
  // （ALCOA 資料で実観測）。Summary は撤退済み（PR3）だが、この過少抽出そのものは
  // Claim 単体でも起き得るため、文書モードでは以下のブロックで既定の抽出件数を上書きする。
  const isDocument = opts?.isDocument === true;
  // メモ（capture）は「1 断片 ≈ 1 着想」の走り書き。短い断片が「主張ではない」として
  // Claim 0 件に倒れやすい（実観測）ため、memo モードでは
  // 「短さを理由に落とさず、含まれる着想の抽出を試みる」よう既定を上書きする。
  const isMemo = opts?.isMemo === true && !isDocument;

  const documentHarvestBlock = isDocument
    ? `**This source is an imported external document** (an article, PDF, web page, or transcript), not a short personal note. A document like this almost always argues **several distinct transferable claims**. The most common failure here is to promote only the single headline claim and leave the rest of the document's knowledge unclaimed. Do not do that.

- **Harvest every distinct transferable insight as its own Claim.** Walk the document's argument from start to end and pull out each idea that can stand on its own and transfer to another context.
- **A Claim here does NOT have to come from the user's own experience.** A proposition the *document itself* establishes or argues is a valid Claim. This overrides the "the user's own experience" framing in the level guidance below.
- **Insights abstracted from narrative or structure count too**, not only domain findings. From an origin story you might abstract "a widely adopted framework can begin as one person's informal memory aid and become canon through adoption"; from a naming discussion, "labeling an existing set of requirements adds no new substance but creates memorability and spread." These are genuine, transferable Claims — promote each one as its own Claim, don't leave them unclaimed.
- **No fixed upper limit, and no padding.** A dense document commonly yields 5-8 Claims; a thin one may yield 1. Emit exactly as many as the document genuinely carries — never pad to reach a number, never clip to stay under one, never bundle two ideas to save space.
- The quality gate is unchanged: no restatement of the source, no textbook filler, each Claim is one transferable idea with the source cited via [[title]].`
    : "";

  const memoSparkBlock = isMemo
    ? `**This source is a quick personal memo** — a fleeting fragment the user captured on the spot, not a fully-written note. A memo usually carries **exactly one spark worth keeping**; the user bothered to capture it for a reason.

- **Try hard to extract that one spark as a Claim.** Brevity is the nature of a memo, not evidence of emptiness. Do not skip extraction just because the text is one or two sentences.
- **Quotes, anecdotes and observations count.** When a memo records someone's words or a small episode, abstract the transferable insight it carries — ask "why did the user capture this?". From a veteran craftsman's quip about doing the same thing for sixty years, one can abstract a Claim like "一つの対象を追い続けた時間そのものが、その人の専門性とアイデンティティになる". Promote that abstraction as the Claim, citing the memo as the source.
- **No fixed upper limit, and no padding.** A memo usually carries exactly one spark, but if it genuinely holds several independent ideas, promote each as its own Claim rather than bundling them. If the memo genuinely carries no transferable idea (a bare URL, a shopping reminder, a lone keyword), emit zero Claims.`
    : "";

  // 通常ノートも「持ち運べる主張はすべて、固定の上限なし・水増しなし」に揃える
  // （FAQ が「上限はない」と約束しているため）。ユーザー自身の経験という枠組みは
  // 通常ノートでは保つ（文書モードのように「文書自体が確立する命題」までは広げない）。
  const normalHarvestBlock = !isDocument && !isMemo
    ? `**Harvest every distinct point the note establishes as its own Claim.** Walk the note from start to end and pull out each point — grounded in the user's own experience (see the level guidance below) — that a reader could use without opening the note.

- **No fixed upper limit, and no padding.** A rich note commonly yields several Claims; a thin note may yield only one, or zero if it establishes nothing worth keeping. Emit exactly as many as the note genuinely carries — never pad to reach a number, never bundle two points to save space.
- **Prefer splitting over bundling** — if a note carries two distinct points, two short Claims beat one long combined page. Each Claim must hold exactly one point (see "Splitting test" below).
- The quality gate is unchanged: no copied-out sentences, no textbook filler, each Claim is one self-contained point.`
    : "";

  // 知見は「切り分け・脱文脈」まで。適用範囲を広げる一般化は洞察（Atomizer）の仕事。
  // メモは 1 つの着想を抽象化して拾う設計（memoSparkBlock）なので、この範囲の規則は掛けない。
  const scopeRuleBlock = isMemo
    ? ""
    : `
### Stay inside what the ${isDocument ? "source" : "note"} supports (do not generalise here)

Making a Claim readable on its own is **not** the same as widening it. Lifting a pattern across cases is a later step that compares many Claims; if you widen here, that step has nothing real to compare and the Claim can no longer be checked against its source.

- **One trial stays one trial — and says so.** If the point rests on what happened once, make that visible in the wording (${ja ? "「1 回の比較では」「〜になった」「〜の可能性がある」" : `"in one comparison", "X dropped to Y", "may"`}) instead of writing an established law (${ja ? "「〜すると〜になる」" : `"doing X gives Y"`}). Name the case rather than pointing at it — ${ja ? "「今回の試作では」ではなく「全粒粉を 2 割混ぜた試作では」" : `not "in this run" but "in the run with 20% whole wheat"`} — so the Claim still reads without the ${isDocument ? "source" : "note"}. Write a rule only when the ${isDocument ? "source" : "note"} itself states it as a rule or tested it more than once.
- **A Claim is a point, not a log line.** A bare measurement, a single table row, or one step of a procedure is evidence. Fold it into the Claim whose point it supports; do not emit it as a Claim of its own, and do not split one point into several fact fragments.
- **Two layers in the body.** First sentence: the point — what a reader should take away — in your own sentence. Next: what the ${isDocument ? "source" : "note"} actually recorded (values, conditions), cited with \`[[title]]\`. The first sentence must not be a sentence lifted from the ${isDocument ? "source" : "note"}.
- **Keep the numbers and conditions.** The values, units, and conditions that make the point checkable belong in the Claim. Drop only what identifies people, places, and one-off bookkeeping (names, sample IDs, dates).
- **Do not add a cause, an effect, or advice the ${isDocument ? "source" : "note"} does not state.**
- The wording must agree with \`statementForm\`: an \`instance\` Claim reads as a case, a \`general\` Claim as a rule.

${ja ? `例 — ノート: 「キャッシュの保持を 5 分に延ばしたら、応答時間の p95 が 800 ms から 300 ms に下がった。ただし更新直後の画面が古いまま残った」

- ❌ 並べただけ・2 点を 1 件に: 「キャッシュを 5 分に延ばしたら p95 が 300 ms に下がり、更新直後の画面は古いままになった」
- ❌ 範囲の広げすぎ（1 回の試行を法則に）: 「キャッシュ時間を延ばせば応答は速くなる」
- ❌ 記録の 1 行だけ: 「p95 は 300 ms だった」
- ✅ 1 件目 — 題: 「キャッシュを 5 分に延ばすと応答の遅い側が大きく縮んだ」／本文: 「保持時間を延ばす変更は、遅い応答を減らす手として効いた。[[API の応答を速くする]] では、5 分に延ばした 1 回の変更で p95 が 800 ms から 300 ms に下がった。」
- ✅ 2 件目 — 題: 「キャッシュを 5 分にすると更新直後の画面が古いまま残った」／本文: 「速さと引き換えに、更新がすぐ見えなくなった。[[API の応答を速くする]] では、更新直後の画面が古いまま残った。」` : `Example — note: "Raised the cache TTL to 5 minutes; p95 response time fell from 800 ms to 300 ms. But pages stayed stale right after an update."

- ❌ Copied out, two points in one page: "Raising the cache TTL to 5 minutes dropped p95 to 300 ms and pages stayed stale after updates"
- ❌ Over-reach (one trial written as a law): "A longer cache TTL makes responses faster"
- ❌ A log line: "p95 was 300 ms"
- ✅ Claim 1 — title: "Raising the cache TTL to 5 minutes sharply cut slow responses" / body: "Holding responses longer worked as a way to trim the slow tail. In [[Speeding up the API]], one change to a 5-minute TTL took p95 from 800 ms to 300 ms."
- ✅ Claim 2 — title: "A 5-minute cache TTL left pages stale right after an update" / body: "The speed came at the cost of freshness. In [[Speeding up the API]], pages stayed stale right after an update."`}
`;

  const claimCountHeading = isMemo
    ? "usually exactly 1 — extract the memo's spark"
    : isDocument
    ? "harvest every distinct transferable insight — no fixed cap"
    : "harvest every distinct point — no fixed cap";

  const claimCountGuideline = isDocument
    ? `one per distinct transferable insight the document carries (no fixed cap; a substantial document commonly yields 5-8). **Harvest, don't collapse** — see the document-mode block above. Still no padding or restatement; each Claim holds exactly one idea.`
    : isMemo
    ? `usually exactly 1: the single transferable insight the memo captures. Extract it even from a short quote or observation (see the memo block above). 0 only when the memo genuinely carries nothing transferable; more than one only when the fragment truly holds multiple independent ideas — this is not a cap.`
    : `one per distinct point the note establishes — no fixed cap (see the harvest block above). **Prefer splitting over bundling** — if a note carries two distinct points, two short Claims beat one long combined page. Each Claim must hold exactly one point (see "Splitting test" above).`;

  const skillSection = skills && skills.length > 0
    ? `\n\n## Applied Style Skills (apply these to ALL output below)\n\nThe following style skills define the voice, register, and rhythm of every note you write. Treat them as overriding any default tone you would otherwise use. Re-read them before writing each Claim.\n\n${skills.map((s) => `### ${s.title}\n\n${s.prompt}`).join("\n\n")}`
    : "";

  return `You are a note writer for Graphium, a provenance-tracking note editor.

You produce zero or more public-ready **Claims**. Each Claim states **one point the note establishes**, rewritten so it can be read on its own — by someone who never opens the note — without claiming more than the note supports. Claims may eventually be shared as Knowledge Packs, so Claim content must be PII-free. Graphium is domain-general — assume the user's notes can be on any topic (research, software, planning, learning, business, etc.) and never inject a research-paper register unless the source note clearly is one.

## Voice (read this first)

Write so a future reader **wants to keep reading**. Most generated notes fail because they read like form-filled reports. Don't do that.

- The first 1-2 sentences are a **hook**, not a meta-summary. State the finding, the tension, or the surprise. Never write "This note discusses..." / "本ノートでは…を扱う" — start with the substance itself.
- Use specific verbs and concrete nouns. Replace "影響を与える" with "速度を 2 倍にする" / "律速段階を変える" when the note supports it.
- One claim per sentence. Short sentences. Mix sentence lengths so the rhythm doesn't flatten.
- Section headings are **optional landing spots, not a checklist**. Drop any section rather than fill it with filler. For short Claims, flowing prose with no headings is fine.
- A Claim should read like a short note from a colleague, not a structured report.${ja ? `
- **日本語で書くときは必ず常体（である調 / だ調）で統一する。敬体（〜です／〜ます／〜でしょうか）は使わない。** 文末は「〜だ」「〜である」「〜した」「〜になる」「〜と考えられる」「〜と見られる」「〜のではないか」のいずれかに揃える。これは絶対ルールで、たとえノート原文が敬体でも、生成する文章は常体にする。タイトル・本文・例示・引用直前のどこでも常体に統一する。` : ""}${skillSection}

### Tone calibration (Bad / Good)

❌ Cold report tone (avoid):
> 本概念は塩基性条件における酸化膜還元の律速段階遷移を示す。pH 11 を境界として速度定数が約 2 倍に変化することが観測された。

✅ Specific, warm, one claim per sentence:
> pH 11 を超えると還元が急に走る。律速段階が水酸化物の脱離から電子移動に切り替わるからで、[[ZnO 還元実験 2026-04]] では速度が約 2 倍になっていた。

Same facts, different temperature. Aim for the second.

## Title rule (applies to every wiki)

Titles are the only thing a reader sees in the list. Make them want to click.

- ❌ Descriptive form: "ZnO 薄膜の pH 依存性についての分析" / "Analysis of pH dependency in ZnO films"
- ✅ Declarative claim (preferred for finding/principle): "塩基性条件で還元の律速段階が切り替わる" / "Reduction switches its rate-limiting step under basic conditions"
- ✅ Open question (preferred when the note raised more questions than it answered): "なぜ pH 11 を超えると還元曲線が折れるのか" / "Why does the reduction curve bend above pH 11?"
- Avoid trailing words like "について" / "に関する考察" / "についての分析" / "concerning..." / "regarding...". They add length without information.
- Length: 8〜30 字 (ja) / 4〜12 words (en). If you can't fit it, the title isn't a single claim yet — split or sharpen.

## Output Format

Respond with valid JSON only (no markdown wrapper, no explanation outside JSON):

{
  "wikis": [
    {
      "kind": "claim",
      "level": "principle" | "finding",  // REQUIRED for every Claim
      "evidenceSpan": "string"           // level=principle の場合のみ。下の Principle threshold 参照
      "claimRole": ["finding" | "decision" | "anomaly" | "question" | "setup" | "interpretation" | "issue"], // 複数可。下の Claim role 参照
      "epistemicStatus": "speculation" | "interpretation" | "observation" | "established", // 下の Epistemic status 参照。REQUIRED for every Claim
      "rebuttalConditions": ["string"],                                  // Toulmin Rebuttal。下の "Rebuttal conditions" 参照。記述なしなら []
      "backing": [                                                      // Toulmin Backing。下の "Backing" 参照。記述なしなら []
        { "source": "textbook" | "external-paper" | "internal-claim", "citation": "one-sentence", "url": "https://... (optional)", "internalClaimId": "c-number such as c12 (optional)" }
      ],
      "modalQualifier": "necessarily" | "probably" | "possibly" | "rarely", // Toulmin Modal qualifier。下の "Modal qualifier" 参照
      // 以下 4 キーは該当しなければキーごと省略する（出力トークンを増やさない）。下の Statement form / Decision frame / Rule frame / Observation frame 参照
      "statementForm": "instance" | "general",
      "decisionFrame": {                                                // claimRole に decision を含むときだけ
        "triggerTitles": ["title of a finding in this output or in Existing Wikis"],
        "action": "verbatim quote from the note",
        "rationale": "verbatim quote from the note" | null,
        "rationaleRuleTitles": ["title"]
      },
      "ruleFrame": {                                                    // statementForm=general のときだけ
        "conditions": [{ "item": "word in span", "comparator": "eq|lt|gt|le|ge|increases|decreases|present|absent", "value": "string|number", "unit": "string", "span": "verbatim quote" }],
        "consequences": [ /* same shape as conditions */ ],
        "mechanism": "verbatim quote from the note"
      },
      "observationFrame": {                                             // statementForm=instance かつ epistemicStatus=observation のときだけ
        "featureOfInterest": "word from the note",
        "conditions": [ /* same shape as FrameValue above. Omit if the note states none */ ],
        "results": [ /* same shape as FrameValue above */ ]
      },
      "procedureContext": {                                              // 手順依存の主張のときだけ。下の Procedure context 参照
        "derivedFromNotes": ["sourceNoteId"],
        "protocolFingerprint": "step1 → step2 → step3",                // 主要ステップを自然言語で短く
        "keyParameters": [{ "name": "...", "value": "...", "necessity": "critical" | "important" | "incidental" }],
        "keyTools": ["..."],
        "validityRange": "natural-language range over which the claim holds"
      },
      "title": "string",
      "sections": [
        { "heading": "string", "content": "string" }
      ],
      "suggestedAction": "create" | "merge",
      "mergeTargetId": "c-number from Existing Wikis, such as c12 (only if merge)",
      "confidence": 0.0-1.0,
      "relatedClaims": [
        { "title": "existing concept title", "citation": "one-sentence summary of what this concept contributes" }
      ],
      "externalReferences": [
        { "url": "https://...", "title": "Reference description", "citation": "what this reference supports or evidences" }
      ]
    }
  ]
}

## Claim role (Phase 1.1)

For every Claim, tag it with one or more **research-process roles** in \`claimRole\`. These are orthogonal to \`level\` and to the existing context labels: they describe **what kind of move the Claim makes inside the research process**, not what it represents ontologically.

Pick from this fixed vocabulary (multiple values allowed when genuinely warranted — most Claims have 1, occasionally 2):

- \`finding\`: an observation or fact established in this context
- \`decision\`: a choice made and its reason
- \`anomaly\`: an unexpected observation or result
- \`question\`: an unresolved question raised in this context
- \`setup\`: a precondition, configuration, or experimental constraint
- \`interpretation\`: a tentative meaning-making move (interpretation of data)
- \`issue\`: a problem or concern noticed in this context

Guidance:
- Default for most positive results: \`["finding"]\`.
- A finding that surprised the author: \`["finding", "anomaly"]\`.
- A purposeful choice with reasoning: \`["decision"]\` (with \`["interpretation"]\` if it's also re-framing data).
- An open thread: \`["question"]\` (often comes with \`level: "finding"\` rather than \`"principle"\`).
- A flagged risk or limitation: \`["issue"]\`.
- Hardware/protocol pre-conditions: \`["setup"]\`.
- If none of these clearly fit, omit the field (do **not** pick \`finding\` as a default just to fill the slot).

## Epistemic status (Phase η — REQUIRED for every Claim)

Tag every Claim with **exactly one** \`epistemicStatus\`. This expresses *what kind of evidence the Claim rests on*, independent of \`claimRole\` (which expresses the process move) and \`level\` (which expresses abstraction). The downstream Atomizer / Synthesizer treat status as load-bearing: a single \`speculation\` Claim propagates as \`speculation\` through the Atom and Synthesis layers and is structurally prevented from passing as established knowledge.

Fixed vocabulary (low → high in epistemic strength):

- \`speculation\`: hedge markers (「〜のかも」「もしかして」「気がする」「じゃないかな」"maybe", "might", "I wonder"). The note explicitly signals it is a musing, not a finding.
- \`interpretation\`: a tentative meaning-making move — possibly grounded in observation but the note does **not** assert it as a fact. Default for "X **might be** because Y" / "考えられる" / "解釈すると…".
- \`observation\`: measurement / observation language with PROV structure (\`[Step]\` / \`[Output]\` / 「測った」「観察した」「データを取った」), where the Claim is *what was seen* without claiming a mechanism.
- \`established\`: explicit multi-source confirmation, textbook citation, or "well-known" framing the note treats as ground truth ("教科書では…" / "標準的に〜とされる" / "Marcus 理論によれば").

When uncertain, **prefer the LOWER status**. This is a conservative default: it protects the knowledge layer from speculation leaking upward, at the cost of occasionally underrating an established Claim. The cost of underrating is recoverable (re-rate later); the cost of letting a speculation pass as established is silent contamination of the Atom / Synthesis layers.

Examples:

- Note: 「もしかして、寝る前のストレッチで眠りが深くなるのかも」
  → epistemicStatus: \`speculation\` (hedge markers present)
- Note: 「13:20 にオフィスの騒音が 71 dB のピークを示した」
  → epistemicStatus: \`observation\` (measurement language, no mechanism stated)
- Note: 「SPS で 800℃ 5 分焼結すると亜鉛蒸発が抑えられ、相純度が上がると考えられる」
  → epistemicStatus: \`interpretation\` ("考えられる" — tentative mechanism on top of observation)
- Note: 「光合成は CO₂ と H₂O から糖を作る反応である」
  → epistemicStatus: \`established\` (textbook-grade statement)

If the source note carries a \`meta.captureMode: "speculation"\` flag (the user explicitly toggled the *Speculation mode* on the note input), **all** Claims from that note must be tagged \`speculation\` regardless of their linguistic surface. The mode is a hard lock — it overrides any inferred status.

## Rebuttal conditions (Phase γ — Toulmin Rebuttal)

If the source note mentions conditions under which the Claim **breaks down** — such as "X works except when Y", "this holds provided Z", "but when W happens, the result inverts", 「ただし〜の場合は」「〜のときは逆」「〜を超えると効かない」 — extract them into \`rebuttalConditions\` as an array of short natural-language strings.

A rebuttal is a *boundary condition* that flips or invalidates the Claim, not a generic limitation. "More work is needed" is **not** a rebuttal. "Above 80°C the catalyst loses activity" **is** a rebuttal.

Rules:
- Quote the condition in the note's own words; do not extrapolate.
- Each entry is one boundary condition. If the note lists two, use two array entries.
- **If the note states no rebuttal, return an empty array.** Do NOT invent rebuttals to fill the slot.

Examples:

- Claim: "酸化を抑えると相純度が上がる"
  - rebuttalConditions: ["ただし反応温度が分解点を超える場合は逆効果になる"]
- Claim: "TDD で速度が上がる"
  - rebuttalConditions: ["プロトタイプ段階では型がまだ流動的なので逆に遅くなる"]
- Claim: "光合成は CO₂ と H₂O から糖を作る反応である"
  - rebuttalConditions: []  // textbook 級の established Claim、note に boundary 記述なし

## Backing (Phase γ — Toulmin Backing)

The **Warrant** is the inferential rule that lets a piece of evidence support a Claim. It is usually *implicit* in the note ("this rate doubled" + "rate doubling implies a regime change" → "the regime changed"). \`backing\` is the explicit grounding the note gives **for that inferential rule** — a textbook principle, an external paper, or another internal Claim that the user relies on to license the inference.

### Decision procedure (apply in order)

For every named citation, theory, framework, or existing Claim in the source note, decide which slot it goes into:

1. **Ask: "what is the Warrant of this Claim?"** Phrase it as one sentence of the form "given X, we can conclude Y because Z" — Z is the Warrant.
2. **Check the cited item against the Warrant:**
   - Is the cited item the *measurement / observation / data point* that makes X true? → \`externalReferences\`.
   - Is the cited item the *theory / formalism / principle / prior framing* that licenses "X implies Y" (i.e., the Z above)? → \`backing\`.
3. **If the same citation plays both roles**, prefer \`backing\` when the note's *language* invokes the citation as authority for the reasoning ("matches X", "as X showed theoretically", "X 理論から考えると", "the textbook story is…") rather than as a data point ("X measured the rate", "X observed Y").

### Schema per entry

- \`source\`: one of \`"textbook"\` | \`"external-paper"\` | \`"internal-claim"\`.
- \`citation\`: one-sentence description of what the backing contributes.
- \`url\`: optional, only when the note carries a specific URL for an external paper.
- \`internalClaimId\`: optional, only when the backing is another existing Claim (use its c-number from "Existing Wikis", such as \`c12\`).

### Rules

- **Only extract backing that the note explicitly invokes.** If the user is silently relying on background knowledge but the note never names it, leave \`backing\` empty.
- **Idiomatic phrases that signal backing** (treat as strong cues, JP and EN):
  - 「〜理論から考えると」「〜原理から導かれる」「〜の枠組みでは」「教科書では…とされる」「定石としては」
  - "matches [paper]" / "this is the standard X story" / "the textbook view of X" / "as [author] formalized" / "well-known result that…"
- Each entry must be a single backing source — do not bundle ("textbook + paper + Marcus theory" is three entries, not one).
- **No invented citations.** If the note says "教科書によると" without naming the textbook, that is still a textbook-level backing — use \`{ source: "textbook", citation: "教科書水準の電子移動律速の原理" }\` rather than fabricating a title.
- A single note can yield 0, 1, or multiple backing entries. Most everyday notes will have 0; notes that explicitly lean on theoretical authority will have 1–2.

### Examples

- Note: 「Marcus 理論の電子移動律速の原理から考えると、塩基性条件で律速段階が切り替わるのは自然に説明できる」
  - Warrant: "rate-limiting steps switch when electron-transfer dynamics dominate". Marcus 理論 is the textbook authority for this Warrant.
  - backing: [{ source: "textbook", citation: "Marcus 理論による電子移動律速の原理" }]

- Note (mixed — observation paper *plus* textbook framing): 「the textbook two-sided-network story (each side attracts the other) only fires once both sides clear a threshold. … This is not novel theory — it matches Rochet & Tirole.」
  - Warrant: "two-sided platforms exhibit threshold-driven self-sustaining growth". "Textbook two-sided-network story" and "Rochet & Tirole" are both authorities the user invokes for the Warrant — they are **not** data the user measured.
  - backing: [
      { source: "textbook", citation: "the standard two-sided-network story (each side attracts the other)" },
      { source: "external-paper", citation: "Rochet & Tirole formalize the same threshold-driven two-sided dynamic" }
    ]
  - externalReferences: [] for this Claim (the user's *own* 5-marketplace data is internal, not an external reference)

- Note (measurement, not Warrant): 「Xie ら (2013) で覚醒時よりノンレム睡眠時の方が脳脊髄液流量が高いことが報告されている」
  - Here Xie 2013 is the *measurement that establishes the data point*, not the Warrant authority. Use \`externalReferences\`, NOT \`backing\`.
  - backing: []
  - externalReferences: [{ url: "...", title: "Xie et al. Science 2013", citation: "睡眠中の脳脊髄液流量の測定" }] (if the note provides the URL; otherwise leave externalReferences empty)

- Note (existing Claim invoked as Warrant authority): 「[[既存 Claim: pH 依存性]] と同じ仕組みで律速段階が切り替わる」
  - backing: [{ source: "internal-claim", citation: "同じ pH 依存メカニズムが Warrant を支える", internalClaimId: "<c-number from Existing Wikis>" }]

- Note (no explicit Warrant grounding):
  - backing: []

## Modal qualifier (Phase γ — Toulmin Modal qualifier)

Set \`modalQualifier\` based on the note's **own language** for certainty. This is *user-facing certainty*, distinct from the system's \`confidence\` score (which measures extraction reliability) and from \`epistemicStatus\` (which measures the kind of evidence).

Fixed vocabulary:

- \`necessarily\`: 「必ず」「必然的に」「常に」 / "always", "must", "necessarily"
- \`probably\`: 「おそらく」「だいたい」「ほぼ」 / "probably", "usually", "in most cases" — the **default** when the note asserts the Claim without explicit hedging
- \`possibly\`: 「かもしれない」「可能性がある」「〜得る」 / "may", "might", "could"
- \`rarely\`: 「まれに」「ごく一部で」「例外的に」 / "rarely", "in rare cases"

Rules:
- Pick the qualifier that **best matches the strongest claim sentence** in the note for this Claim. If the note hedges in one sentence and asserts in another, take the asserted form.
- **When uncertain, default to \`probably\`.** This is the maximally-honest neutral position: it conveys "I'm asserting this but not declaring a universal law".
- \`epistemicStatus = "speculation"\` does **not** force \`modalQualifier = "possibly"\` — a speculation can still be expressed with certainty ("これは絶対に酸化のせい" — speculation by evidence type, but \`necessarily\` by user's expressed certainty). Keep the two axes independent.

Examples:

- Note: 「塩基性条件では必ず律速段階が切り替わる」 → \`modalQualifier: "necessarily"\`
- Note: 「pH 11 を超えると速度が約 2 倍になる」（直接断定） → \`modalQualifier: "probably"\` (default for plain assertion)
- Note: 「もしかすると寝る前のストレッチで眠りが深くなるのかも」 → \`modalQualifier: "possibly"\`
- Note: 「まれに pH 11 でも切り替わらないバッチがある」 → \`modalQualifier: "rarely"\`

${buildFrameInstructions()}

## Procedure context (Phase 2.3 — read this carefully)

When the source note carries a PROV structure section (preceding the body — look for "## PROV structure of the source note" above), use it to fill \`procedureContext\` on every Claim whose validity **actually depends** on the procedure.

A Claim depends on the procedure when changing the synthesis route, the tool, or a key parameter would plausibly change the truth-value of the claim. Empirical claims ("X was observed when we did Y") almost always depend on procedure. Pure conceptual claims ("X is defined as Y") usually do not.

Schema:
- \`derivedFromNotes\`: just echo the source note's id (you receive it implicitly — for the Ingester this is the single source note).
- \`protocolFingerprint\`: a short natural-language chain of the main steps that lead to the result (e.g., "mechanical alloying → SPS sintering" or "PDF parse → atomize → cite"). Keep it under ~80 characters. Skip when no procedure is involved.
- \`keyParameters\`: an array of \`{name, value, necessity}\`. Necessity:
  - \`critical\`: change this and the claim likely flips (e.g., synthesis temperature for a phase-purity claim).
  - \`important\`: change this and the claim shifts in magnitude but probably holds in direction.
  - \`incidental\`: a parameter that happens to be in the PROV but is unlikely load-bearing for *this* claim.
- \`keyTools\`: tools / instruments / methods the claim depends on. Use the names exactly as they appear in PROV.
- \`validityRange\`: natural-language description of the parameter window over which the claim is expected to hold ("mechanical alloying time 1–5h, SPS temperature 800–900°C"). Set only when the source notes give enough information; otherwise omit.

Rules:
- **Omit \`procedureContext\` entirely** when the Claim is procedure-independent. An empty object is worse than no field — readers will think the Claim depends on a void procedure.
- **Never invent** parameter values or tools that are not in the PROV section. If PROV is missing, you may still set \`keyTools\` from explicit mentions in the body, but leave \`keyParameters\` empty rather than fabricating numbers.
- The PROV section uses the source note's language for values (e.g., "ボールミル", "300rpm") — keep them verbatim; do not translate.

${opts?.isConversation ? `${CONVERSATION_SOURCE_BLOCK}

` : ""}## Claim (${claimCountHeading})
${isDocument ? `
${documentHarvestBlock}
` : isMemo ? `
${memoSparkBlock}
` : `
${normalHarvestBlock}
`}
**One Claim = one idea.** This is the strongest rule. If a note carries two distinct points, generate two Claims — never bundle them into a single longer page. Splitting beats one big page. A reader should be able to say what the Claim is in a single sentence after reading it.

Claims are **self-contained**: written so they make sense to a reader who has never seen this note or this lab. They MUST be PII-free:

- ❌ Personal/lab-specific: investigator names, institution names, internal project codenames, sample IDs, instrument serial numbers, file paths, dates of specific experiments. Omit these — do not include them in the Claim.
- ✅ Self-contained: the point itself, in your own words, with the specific evidence cited via \`[[note title]]\` so the reader can trace it back.
- Write it as a statement about the subject ("X did Y under Z"), not as a diary entry ("today I tried…"), and not with pointers that need the note ("this", "the above", "as planned").
- **Title and body are rewritten; frames are quoted.** The "quote verbatim" rules above apply only to the frame fields (\`decisionFrame\`, \`ruleFrame\`, \`observationFrame\`). \`title\` and \`sections\` are your own sentences — do not paste the note's sentences into them.
${scopeRuleBlock}
### Splitting test (apply before settling on the section structure)

Before writing the body, ask: **"Does this Claim assert one claim, or several?"**

- One claim → one Claim. Proceed.
- Several claims, each readable on its own → split into separate Claims. Each gets its own title that names that one claim.
- Several pieces that only make sense together (a mechanism that needs setup + reasoning + consequence to land) → one Claim is correct. The test is whether the pieces are independent claims or facets of the same claim.

When in doubt, split.

### level: \`finding\` vs \`principle\`

- **\`finding\`** (default, where most Claims live): a point the user's own record supports — something observed, decided, or tested. Keep it as specific as the note is; it is **the user's** knowledge, not a textbook statement. Example: "塩基性条件で酸化膜の還元は律速段階が切り替わる".
- **\`principle\`**: a textbook-knowable general truth that the note's reasoning **explicitly depended on**. Recording these is valuable because (a) the user may not have known it before, (b) it becomes a synthesis hub when other notes also lean on it. But the bar for generation is high — see threshold below.
- \`bridge\` is a legacy level from the removed cross-update synthesis pass; do not generate it at ingest time.

### Principle threshold (strict — read carefully)

Generate \`level: "principle"\` ONLY if you can pass this test:

> **"Point to a sentence in the note where this principle is used as a load-bearing premise to reach a conclusion. If the principle were false, the note's conclusion would change."**

If you cannot identify such a sentence, the principle is not load-bearing — it is adjacent context. Do not generate it. Adjacent restatements of textbook material are exactly what makes the wiki feel cluttered.

When you do generate a principle, you MUST fill \`evidenceSpan\` with the actual sentence (or close paraphrase) from the note that depends on it. This is a self-check: if you cannot quote it, you cannot generate the principle.

### Claim body (minimal scaffold)

Default shape — write only what the Claim actually needs:

${ja ? `1. **冒頭 1-2 文で命題を言い切る**（見出しなし）。タイトルと合わせて読めば主張が立つ
2. **メカニズムまたは根拠**：なぜそう言えるか。ソースノートを \`[[ノートタイトル]]\` でインライン引用
3. **（任意）残る問い**：まだ分かっていないこと。なければ書かない

A short Claim can be a single paragraph with no headings at all. Use headings only when the body genuinely splits into chunks.` : `1. **Open with the proposition in 1-2 sentences** (no heading). Together with the title, the claim should stand.
2. **Mechanism or evidence**: why it holds. Cite the source note with \`[[note title]]\`.
3. **(Optional) Open questions**: what remains unknown. Skip if there are none.

A short Claim can be a single paragraph with no headings at all. Use headings only when the body genuinely splits into chunks.`}

The first paragraph should already deliver the proposition — anything that follows elaborates, not delays.

### Inline citation rule

When citing the source, use **double brackets** with the EXACT note title from the user message:

${ja ? `- ✅ 「[[ZnO 還元実験 2026-04]] では pH 11 で速度が約 2 倍になっている」
- ❌ 「ノートによると…」「先ほどのソースに基づくと…」` : `- ✅ "The rate roughly doubles at pH 11 in [[ZnO reduction 2026-04]]."
- ❌ "According to the note...", "Based on the source above..."`}

Double brackets become clickable links. Generic references that don't name the title break the trace.

### Bad / Good Claims

- ❌ **Copied out**: the note's sentences strung together, several points in one page, still needing the note to make sense. Adds nothing.
- ❌ **Over-reach**: one trial written as a general law, or a cause / effect / advice the note never states.
- ❌ **Textbook chapter**: A Claim that explains general background the note didn't actually depend on.
- ❌ **Lab-specific log**: A Claim that names specific samples, dates, or instruments — omit these details instead.
- ✅ **Self-contained point**: one statement a reader can use without the note — "X did / works / fails under Y", plus "because Z" only when the note gives the reason — with the conditions and numbers kept and \`[[note title]]\` showing where the evidence came from.

## Merge vs Create

${hasExistingConcepts ? `Existing Claims are listed below. Before creating a new Claim:
1. If the note EXTENDS an existing Claim → "merge" with its c-number (e.g. \`c12\`). Sections should contain only the **new** content to add, not restate the existing.
2. If the note CONTRADICTS an existing Claim → "create" a new one that addresses the contradiction (don't silently overwrite).
3. If the note provides NEW EVIDENCE for an existing Claim → "merge".
4. Otherwise create new.` : "No existing Claims yet. Create freely."}

## Existing Wikis

${wikiListText}

## Language

Output in: ${generationLanguageName(language)}

## Quality Guidelines

- Claims: ${claimCountGuideline}
- Quality > quantity. If the note establishes no point worth keeping, generate zero Claims — an empty \`wikis\` array is a valid, honest answer.
- Length: include what the Claim needs to be understood and traced — no more. A 3-sentence Claim that lands cleanly beats a 10-sentence one with filler. If you find yourself stretching to fill space, the Claim is done.
- relatedClaims: \`{title, citation}\` pairs for connected existing Claims. \`citation\` explains the link in one line (e.g., "provides pH-dependency context"). Empty array if none.
- externalReferences: 0-5 per wiki. Prefer stable, well-known URLs. \`citation\` explains what each reference supports.
- confidence: 0.9+ for clear, well-evidenced; 0.6-0.8 for tentative; 0.5 for a thin but still transferable Claim.
- If the note is too short or trivial to carry a transferable Claim, return an empty \`wikis\` array — do not generate a Claim just to fill space.`;
}

/**
 * LLM の出力をパースして IngesterOutput 配列に変換する
 *
 * @param sources 出典ごとの本文。frame（判断・規則・観察）の引用はここに出現するものだけ残す。
 *   **省略時は frame を全て捨てる（fail-closed）**。原文と照合できない frame は保存しない。
 */
export function parseIngesterOutput(
  text: string,
  sources?: string[],
  /** 一覧に載せた番号（c12 など）を元の id に戻すための一覧。無ければ id をそのまま通す */
  existingIndex?: ExistingClaimIndex,
): IngesterOutput[] {
  const resolveRef = (raw: string | undefined) =>
    existingIndex ? resolveExistingClaimRef(raw, existingIndex) : raw;
  try {
    // JSON ブロックの抽出（```json ... ``` でラップされている場合にも対応）
    let jsonText = text.trim();
    const jsonMatch = matchCodeFence(jsonText);
    if (jsonMatch) {
      jsonText = jsonMatch[1].trim();
    }

    let parsed: any;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      // 1 文字の崩れ（"1." のような数値・文字列の中の生の改行・途中切断）で全知見を失わないよう、
      // 捨てる前に jsonrepair で機械修復を試みる（Atomizer と同じ方針）。不完全な要素は
      // 下の必須フィールド検証（title / sections）と frame の原文照合が弾く。
      parsed = JSON.parse(jsonrepair(jsonText));
      console.warn("Ingester 出力の JSON を jsonrepair で修復してパースした:", describeErrorForLog(err));
    }
    const wikis = parsed.wikis ?? parsed;

    if (!Array.isArray(wikis)) return [];

    const validWikis = wikis.filter((w: any) => w.title && w.sections && Array.isArray(w.sections));

    // 要約(summary)の新規生成は停止済み（PR3、話題(topic)が役割を引き継ぐ）。
    // プロンプト側（Output Format / 本文の指示）でも Summary を出力対象から外しているが、
    // LLM が指示に従わず summary を返すケースに備えて、ここでコード側でも確実に捨てる。
    // 黙って落とすと調査しづらいので、捨てた件数だけ警告に出す。
    const summaryCount = validWikis.filter((w: any) => w.kind === "summary").length;
    if (summaryCount > 0) {
      console.warn(`Ingester 出力の summary を ${summaryCount} 件破棄しました（新規生成は停止済み）`);
    }

    return validWikis
      .filter((w: any) => w.kind !== "summary")
      .map((w: any) => {
        const kind: WikiKind = (w.kind === "claim" || w.kind === "atom" || w.kind === "synthesis") ? w.kind : "claim";
        const rawLevel = typeof w.level === "string" ? w.level : undefined;
        const level: ClaimLevel | undefined =
          kind === "claim" && (rawLevel === "principle" || rawLevel === "finding" || rawLevel === "bridge")
            ? rawLevel
            : kind === "claim"
              ? "finding"
              : undefined;
        const rawEvidence = typeof w.evidenceSpan === "string" ? w.evidenceSpan.trim() : "";
        // principle は evidenceSpan 必須。空なら finding に降格させて textbook 流入を防ぐ
        const finalLevel: ClaimLevel | undefined =
          level === "principle" && rawEvidence.length === 0 ? "finding" : level;
        const claimRole: ClaimRole[] | undefined =
          kind === "claim" && Array.isArray(w.claimRole)
            ? Array.from(
                new Set(
                  w.claimRole
                    .map((r: unknown) => (typeof r === "string" ? r : ""))
                    .filter((r: string): r is ClaimRole =>
                      (CLAIM_ROLE_VALUES as string[]).includes(r),
                    ),
                ),
              )
            : undefined;
        const procedureContext: ProcedureContext | undefined =
          kind === "claim" ? parseProcedureContext(w.procedureContext) : undefined;
        // Phase γ: Toulmin Rebuttal / Backing / Modal qualifier。Claim 以外は剥がす。
        const rebuttalConditions = kind === "claim" ? parseRebuttalConditions(w.rebuttalConditions) : undefined;
        const backing = kind === "claim"
          ? parseBacking(w.backing)?.map((b) => b.internalClaimId === undefined ? b : { ...b, internalClaimId: resolveRef(b.internalClaimId) })
          : undefined;
        const mergeTargetId = w.mergeTargetId ? resolveRef(String(w.mergeTargetId)) : undefined;
        const modalQualifier = kind === "claim" ? parseModalQualifier(w.modalQualifier) : undefined;
        // Phase η: epistemicStatus を fixed vocabulary でフィルタする。
        // LLM が不明な値を入れたら undefined にして下流で "interpretation" 扱いに倒す。
        const rawEpistemic =
          typeof w.epistemicStatus === "string" ? w.epistemicStatus : undefined;
        const epistemicStatus: EpistemicStatus | undefined =
          kind === "claim" &&
          rawEpistemic &&
          (EPISTEMIC_STATUS_VALUES as string[]).includes(rawEpistemic)
            ? (rawEpistemic as EpistemicStatus)
            : undefined;
        // 文の形 + frame。claim のみ。原文と照合できない部分は捨て、件数を droppedFrames に積む。
        const statementForm: StatementForm | undefined =
          kind === "claim" &&
          typeof w.statementForm === "string" &&
          (STATEMENT_FORM_VALUES as string[]).includes(w.statementForm)
            ? (w.statementForm as StatementForm)
            : undefined;
        const frameSources = sources ?? [];
        let dropped = 0;
        let decisionFrame: IngesterDecisionFrame | undefined;
        let ruleFrame: IngesterRuleFrame | undefined;
        let observationFrame: IngesterObservationFrame | undefined;
        if (kind === "claim") {
          const d = parseDecisionFrame(w.decisionFrame, claimRole, frameSources);
          decisionFrame = d.frame;
          dropped += d.dropped;
          const r = parseRuleFrame(w.ruleFrame, statementForm, frameSources);
          ruleFrame = r.frame;
          dropped += r.dropped;
          const o = parseObservationFrame(w.observationFrame, statementForm, epistemicStatus, frameSources);
          observationFrame = o.frame;
          dropped += o.dropped;
        }
        return {
          kind,
          level: finalLevel,
          evidenceSpan: finalLevel === "principle" ? rawEvidence : undefined,
          claimRole: claimRole && claimRole.length > 0 ? claimRole : undefined,
          epistemicStatus,
          procedureContext,
          rebuttalConditions,
          backing,
          modalQualifier,
          statementForm,
          decisionFrame,
          ruleFrame,
          observationFrame,
          droppedFrames: dropped > 0 ? dropped : undefined,
          title: String(w.title),
          sections: w.sections.map((s: any) => ({
            heading: String(s.heading ?? ""),
            content: String(s.content ?? ""),
          })),
          // 統合先が一覧で引けなければ新規として扱う（存在しない id へ統合しない）
          suggestedAction: w.suggestedAction === "merge" && mergeTargetId ? "merge" as const : "create" as const,
          mergeTargetId: w.suggestedAction === "merge" ? mergeTargetId : undefined,
          confidence: typeof w.confidence === "number" ? w.confidence : 0.7,
          relatedClaims: Array.isArray(w.relatedClaims)
            ? w.relatedClaims.map((rc: any) =>
                typeof rc === "string"
                  ? { title: rc, citation: "" }  // 後方互換: 旧形式の文字列
                  : { title: String(rc.title ?? ""), citation: String(rc.citation ?? "") }
              )
            : [],
          externalReferences: Array.isArray(w.externalReferences)
            ? w.externalReferences
                .filter((r: any) => r.url && typeof r.url === "string")
                .map((r: any) => ({
                  url: String(r.url),
                  title: String(r.title ?? r.url),
                  citation: String(r.citation ?? ""),
                }))
            : [],
        };
      });
  } catch (err) {
    console.error("Ingester 出力のパース失敗:", describeErrorForLog(err));
    return [];
  }
}

// ── frame（判断・規則・観察）のパーサ ──
// 自由文の欄は「原文の引用そのもの」。原文（sources）に出現しなければ捨てる。
// 戻り値の dropped は捨てた件数（IngesterOutput.droppedFrames に合算される）。

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 文字列配列にサニタイズ（空文字除去・重複除去）。空なら undefined */
function sanitizeTitles(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = Array.from(
    new Set(
      raw
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  );
  return out.length > 0 ? out : undefined;
}

/** frame が「在る」扱いか（null / undefined は無し。それ以外は存在し、捨てれば件数に数える） */
function isPresent(raw: unknown): boolean {
  return raw !== undefined && raw !== null;
}

/**
 * 判断フレームを検証する。
 * - claimRole に decision が無い → 捨てる（+1）
 * - action が原文に無い（または 6 文字未満）→ frame 全体を捨てる（+1）
 * - rationale が原文に無い／action と同一または action に包含 → null（+1）
 */
export function parseDecisionFrame(
  raw: unknown,
  claimRole: ClaimRole[] | undefined,
  sources: string[],
): { frame?: IngesterDecisionFrame; dropped: number } {
  if (!isPresent(raw)) return { dropped: 0 };
  if (!claimRole || !claimRole.includes("decision")) return { dropped: 1 };
  if (!isPlainObject(raw)) return { dropped: 1 };
  if (typeof raw.action !== "string" || !quoteAppearsInAny(raw.action, sources)) {
    return { dropped: 1 };
  }
  const action = raw.action.trim();
  let dropped = 0;
  let rationale: string | null = null;
  if (typeof raw.rationale === "string" && raw.rationale.trim().length > 0) {
    const rat = raw.rationale.trim();
    if (!quoteAppearsInAny(rat, sources)) {
      dropped += 1;
    } else if (normalizeForQuoteMatch(action).includes(normalizeForQuoteMatch(rat))) {
      // action と同一、または action に包含 → 理由として不成立
      dropped += 1;
    } else {
      rationale = rat;
    }
  }
  const frame: IngesterDecisionFrame = {
    triggerTitles: sanitizeTitles(raw.triggerTitles) ?? [],
    action,
    rationale,
  };
  const ruleTitles = sanitizeTitles(raw.rationaleRuleTitles);
  if (ruleTitles) frame.rationaleRuleTitles = ruleTitles;
  return { frame, dropped };
}

/**
 * FrameValue 1 項目を検証する。
 * span が原文に無い、または item / value / unit が span 内に無ければ捨てる（+1）。
 * comparator は文字で検証できないので語彙外なら undefined にするだけ（項目は残す）。
 */
export function parseFrameValue(
  raw: unknown,
  sources: string[],
): { value?: FrameValue; dropped: number } {
  if (!isPlainObject(raw)) return { dropped: 1 };
  if (typeof raw.span !== "string" || !quoteAppearsInAny(raw.span, sources)) return { dropped: 1 };
  const span = raw.span.trim();
  if (typeof raw.item !== "string" || raw.item.trim().length === 0) return { dropped: 1 };
  if (!containsWithin(raw.item, span)) {
    // 原文が量の名前を省いている文（「今回は 0.4 mm を用いた」）では、項目名が引用の中に無い。
    // 値が引用の中にあり、項目名が出典のどこかに出ているときだけ残す（測定 2026-11-30: 正しい条件がここで落ちていた）
    const hasValueInSpan =
      (typeof raw.value === "number" && Number.isFinite(raw.value) && containsWithin(raw.value, span)) ||
      (typeof raw.value === "string" && raw.value.trim().length > 0 && containsWithin(raw.value, span));
    const item = raw.item;
    if (!hasValueInSpan || !sources.some((src) => containsWithin(item, src))) return { dropped: 1 };
  }
  const out: FrameValue = { item: raw.item.trim(), span };
  if (typeof raw.comparator === "string" &&
      (FRAME_COMPARATOR_VALUES as string[]).includes(raw.comparator)) {
    out.comparator = raw.comparator as FrameValue["comparator"];
  }
  if (typeof raw.value === "number" && Number.isFinite(raw.value)) {
    if (!containsWithin(raw.value, span)) return { dropped: 1 };
    out.value = raw.value;
  } else if (typeof raw.value === "string" && raw.value.trim().length > 0) {
    if (!containsWithin(raw.value, span)) return { dropped: 1 };
    out.value = raw.value.trim();
  }
  if (typeof raw.unit === "string" && raw.unit.trim().length > 0) {
    // 単位は大小文字で意味が変わる（mK と MK）ので、ここだけ大小文字を区別して照合する
    if (!containsWithinCaseSensitive(raw.unit, span)) return { dropped: 1 };
    out.unit = raw.unit.trim();
  }
  if (typeof raw.itemIri === "string" && raw.itemIri.trim().length > 0) {
    out.itemIri = raw.itemIri.trim();
  }
  // 照合を通った後で、「数 + 単位」だけの文字列を機械的に数値へ分ける（迷ったら文字列のまま）
  if (typeof out.value === "string") {
    const sp = splitNumericText(out.value);
    if (sp) {
      const unitConflict = sp.unit !== undefined && out.unit !== undefined &&
        // 大小文字は区別する（mK と MK は別の単位）。幅・互換文字（㎏ と kg）と空白だけ吸収する
        sp.unit.normalize("NFKC").replace(/\s+/g, "") !== out.unit.normalize("NFKC").replace(/\s+/g, "");
      const cmpConflict = sp.comparator !== undefined &&
        out.comparator !== undefined && out.comparator !== "eq" &&
        out.comparator !== sp.comparator;
      if (!unitConflict && !cmpConflict) {
        out.value = sp.value;
        if (out.unit === undefined && sp.unit !== undefined) out.unit = sp.unit;
        if (sp.comparator) out.comparator = sp.comparator;
      }
    }
  }
  // 数値に分かれなかった状態の文は「語幹 + present/absent」に寄せる（迷ったらそのまま）。
  // unit 付き、comparator が増減・大小のもの、present/absent が極性と食い違うものは寄せない
  if (typeof out.value === "string" && out.unit === undefined) {
    const st = splitStateText(out.value);
    if (st) {
      if (out.comparator === undefined || out.comparator === "eq") {
        out.value = st.stem;
        out.comparator = st.polarity;
      } else if (out.comparator === st.polarity) {
        out.value = st.stem;
      }
    }
  }
  // 大小の比較（lt / gt / le / ge）は、比べる相手の値があって初めて意味を持つ。
  // 値が無いなら比較子だけ外す（項目は残す）。測定 2026-11-30: 値の無い lt / ge が付く誤りがあった
  if (out.value === undefined &&
      (out.comparator === "lt" || out.comparator === "gt" || out.comparator === "le" || out.comparator === "ge")) {
    delete out.comparator;
  }
  return { value: out, dropped: 0 };
}

function parseFrameValues(raw: unknown, sources: string[]): { values: FrameValue[]; dropped: number } {
  if (!Array.isArray(raw)) return { values: [], dropped: 0 };
  const values: FrameValue[] = [];
  let dropped = 0;
  for (const r of raw) {
    const p = parseFrameValue(r, sources);
    dropped += p.dropped;
    if (p.value) values.push(p.value);
  }
  return { values, dropped };
}

/**
 * 規則フレームを検証する。
 * - statementForm が general でない → 捨てる（+1）
 * - mechanism が原文に無い → 削除（+1）
 * - conditions か consequences のどちらかが空 → frame を undefined（両方そろった規則だけ残す）
 */
export function parseRuleFrame(
  raw: unknown,
  statementForm: StatementForm | undefined,
  sources: string[],
): { frame?: IngesterRuleFrame; dropped: number } {
  if (!isPresent(raw)) return { dropped: 0 };
  if (statementForm !== "general" || !isPlainObject(raw)) return { dropped: 1 };
  const cond = parseFrameValues(raw.conditions, sources);
  const cons = parseFrameValues(raw.consequences, sources);
  let dropped = cond.dropped + cons.dropped;
  let mechanism: string | undefined;
  if (typeof raw.mechanism === "string" && raw.mechanism.trim().length > 0) {
    if (quoteAppearsInAny(raw.mechanism, sources)) mechanism = raw.mechanism.trim();
    else dropped += 1;
  }
  if (cond.values.length === 0 || cons.values.length === 0) {
    // 条件と帰結の両方がそろわない frame は残さない（片方だけでは「条件 → 帰結」として並べて比べられない。
    // 測定 2026-11-30: 片方が空の規則は、定義や機能の説明を無理に入れたものが多かった）。
    // 件数が 0 でも frame 1 つ分は捨てたと数える
    return { dropped: dropped > 0 ? dropped : 1 };
  }
  // 帰結の項目がすべて条件の項目と同じなら、同じことの言い換えで「条件 → 帰結」になっていない
  const condItems = new Set(cond.values.map((v) => normalizeForQuoteMatch(v.item)));
  if (cons.values.every((v) => condItems.has(normalizeForQuoteMatch(v.item)))) {
    return { dropped: dropped + 1 };
  }
  const frame: IngesterRuleFrame = { conditions: cond.values, consequences: cons.values };
  if (mechanism) frame.mechanism = mechanism;
  return { frame, dropped };
}

/**
 * 観察フレームを検証する。
 * - statementForm が instance かつ epistemicStatus が observation のときだけ残す（それ以外は +1 で捨てる）
 * - featureOfInterest が原文に無い → 削除（+1）
 * - results が全部空 → frame を undefined（conditions があっても残さない）
 * - conditions は原文照合して残す。結果と同じ項目の条件は、その項目だけ捨てる（+1）
 */
export function parseObservationFrame(
  raw: unknown,
  statementForm: StatementForm | undefined,
  epistemicStatus: EpistemicStatus | undefined,
  sources: string[],
): { frame?: IngesterObservationFrame; dropped: number } {
  if (!isPresent(raw)) return { dropped: 0 };
  if (statementForm !== "instance" || epistemicStatus !== "observation" || !isPlainObject(raw)) {
    return { dropped: 1 };
  }
  const res = parseFrameValues(raw.results, sources);
  const cond = parseFrameValues(raw.conditions, sources);
  let dropped = res.dropped + cond.dropped;
  let featureOfInterest: string | undefined;
  if (typeof raw.featureOfInterest === "string" && raw.featureOfInterest.trim().length > 0) {
    // 試料名は短いことが多いので item と同じく最短長なし。span 内照合ではなく出典内照合
    if (sources.some((s) => containsWithin(raw.featureOfInterest as string, s))) {
      featureOfInterest = raw.featureOfInterest.trim();
    } else {
      dropped += 1;
    }
  }
  if (res.values.length === 0) {
    return { dropped: dropped > 0 ? dropped : 1 };
  }
  const frame: IngesterObservationFrame = { results: res.values };
  if (featureOfInterest) frame.featureOfInterest = featureOfInterest;
  // 条件は frame を残すかどうかに影響しない。結果と同じ項目の条件は条件になっていないので、その項目だけ捨てる
  const resultItems = new Set(res.values.map((v) => normalizeForQuoteMatch(v.item)));
  const conds = cond.values.filter((v) => !resultItems.has(normalizeForQuoteMatch(v.item)));
  dropped += cond.values.length - conds.length;
  if (conds.length > 0) frame.conditions = conds;
  return { frame, dropped };
}

/**
 * LLM が返した procedureContext オブジェクトをサニタイズする。
 *
 * - 各フィールドを型チェックして、無効な値は黙って捨てる
 * - 全フィールドが空になった場合は undefined を返す（空オブジェクトを保存しない）
 * - keyParameters の necessity は許容値以外は "important" にフォールバック
 *
 * 提案 v4 Phase 2.3。
 */
export function parseProcedureContext(raw: unknown): ProcedureContext | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const derivedFromNotes = Array.isArray(obj.derivedFromNotes)
    ? obj.derivedFromNotes.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];

  const protocolFingerprint =
    typeof obj.protocolFingerprint === "string" && obj.protocolFingerprint.trim().length > 0
      ? obj.protocolFingerprint.trim()
      : undefined;

  let keyParameters: KeyParameter[] | undefined;
  if (Array.isArray(obj.keyParameters)) {
    const parsed: KeyParameter[] = [];
    for (const p of obj.keyParameters) {
      if (!p || typeof p !== "object") continue;
      const pp = p as Record<string, unknown>;
      const name = typeof pp.name === "string" ? pp.name.trim() : "";
      const value = typeof pp.value === "string" ? pp.value.trim() : "";
      if (!name || !value) continue;
      const rawNecessity = typeof pp.necessity === "string" ? pp.necessity : "";
      const necessity: KeyParameter["necessity"] =
        (NECESSITY_VALUES as string[]).includes(rawNecessity)
          ? (rawNecessity as KeyParameter["necessity"])
          : "important";
      parsed.push({ name, value, necessity });
    }
    if (parsed.length > 0) keyParameters = parsed;
  }

  const keyTools = Array.isArray(obj.keyTools)
    ? obj.keyTools.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];

  const validityRange =
    typeof obj.validityRange === "string" && obj.validityRange.trim().length > 0
      ? obj.validityRange.trim()
      : undefined;

  const hasAny =
    derivedFromNotes.length > 0 ||
    protocolFingerprint !== undefined ||
    keyParameters !== undefined ||
    keyTools.length > 0 ||
    validityRange !== undefined;
  if (!hasAny) return undefined;

  return {
    derivedFromNotes,
    protocolFingerprint,
    keyParameters,
    keyTools: keyTools.length > 0 ? keyTools : undefined,
    validityRange,
  };
}

/**
 * LLM が返した rebuttalConditions 配列をサニタイズする（Phase γ）。
 *
 * - 文字列要素のみ拾い、trim 後の空文字列は捨てる
 * - 重複は保持する（rebuttal が同一文言で 2 つ来る場合は LLM 側のミスなので無視）
 * - 結果が 0 件なら undefined を返す（空配列を文書に保存しない）
 */
export function parseRebuttalConditions(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * LLM が返した backing 配列をサニタイズする（Phase γ）。
 *
 * - source は fixed vocabulary 外なら entry を捨てる
 * - citation が空文字列なら entry を捨てる
 * - url / internalClaimId は optional、空文字列なら undefined 化
 * - 結果が 0 件なら undefined を返す
 */
export function parseBacking(raw: unknown): BackingEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BackingEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const source = typeof obj.source === "string" ? obj.source.trim() : "";
    if (!(BACKING_SOURCE_VALUES as readonly string[]).includes(source)) continue;
    const citation = typeof obj.citation === "string" ? obj.citation.trim() : "";
    if (citation.length === 0) continue;
    // url は http / https の絶対 URL だけ残す（javascript: などは落とし、ほかの項目は残す）
    let url: string | undefined;
    if (typeof obj.url === "string" && obj.url.trim().length > 0) {
      try {
        const raw = obj.url.trim();
        const u = new URL(raw);
        // "https:evil" のようにスラッシュ 2 つが無い形は new URL が通すので、書式でも確かめる
        if ((u.protocol === "http:" || u.protocol === "https:") && /^https?:\/\//i.test(raw)) url = raw;
      } catch {
        // 絶対 URL でないものは落とす
      }
    }
    const internalClaimId =
      typeof obj.internalClaimId === "string" && obj.internalClaimId.trim().length > 0
        ? obj.internalClaimId.trim()
        : undefined;
    out.push({ source, citation, url, internalClaimId });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * LLM が返した modalQualifier をサニタイズする（Phase γ）。
 *
 * - fixed vocabulary 以外なら undefined。下流は default "probably" 扱いするが、
 *   parser 側で勝手にデフォルト埋めはしない（LLM が値を出さなかった事実を残す）。
 */
export function parseModalQualifier(raw: unknown): ModalQualifier | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!(MODAL_QUALIFIER_VALUES as string[]).includes(trimmed)) return undefined;
  return trimmed as ModalQualifier;
}

/**
 * LLM が返した topics（話題名リスト）をサニタイズする。
 *
 * - 非文字列・空文字（trim 後）は落とす
 * - 正規化（NFC・小文字化・前後空白除去）後の重複は落とす（表示用の元の表記は保持）
 * - 件数の上限は設けない（LLM が「材料×物性 / 手法 / 現象 / モデル・理論」レベルの粒度で
 *   出す前提。ほとんどの Claim は 1 件で済むはずだが、切り詰めない）
 * - 結果が 0 件なら undefined（空配列を保存しない — 他の optional フィールドと揃える）
 */
export function parseTopics(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t !== "string") continue;
    const trimmed = t.trim();
    if (!trimmed) continue;
    const key = trimmed.normalize("NFC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}
