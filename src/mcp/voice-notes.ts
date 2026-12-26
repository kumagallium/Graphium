// 音声ノート（meetingTranscript ブロック）の「まとめ」を、外の AI に渡す形にする。
//
// ブロックは録音を指すだけで言葉を持たず、まとめは録音のそば（media/<fileId>.summary.json）にある。
// 本文だけを渡すと、録音があること自体が伝わらない。ここで録音の有無とまとめを添える。
//
// 渡すのはまとめまで。清書と文字起こしの文は渡さず、ある・無いだけを知らせる。
// 「名前や連絡先を伏せる」にしたブロックは、伏せて作ったまとめだけを渡す。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseIdList } from "../blocks/meeting-transcript/summary";
import { remaskSummary } from "../blocks/meeting-transcript/mask";
import { parseSummaryDoc, type SummaryDoc } from "../features/meeting-recorder/artifacts";
import { oneLineText } from "../features/mcp-apps/panel-message";

/** 1 つのノートで本文に添える録音の上限 */
const MAX_VOICE_NOTES = 20;
/** まとめ 1 つの文字数の上限 */
const MAX_SUMMARY_CHARS = 12_000;
/** 1 つのノートで渡すまとめの合計の文字数の上限 */
const MAX_TOTAL_CHARS = 24_000;
/** まとめの 1 項目の文字数の上限 */
const MAX_ITEM_CHARS = 1_000;
/** 読むまとめのファイルの大きさの上限 */
const MAX_SUMMARY_BYTES = 2 * 1024 * 1024;

type SummaryState =
  /** 渡せるまとめがある */
  | "ready"
  /** ノートの本文に書き出したことがある（本文のほうが正しいので、元のまとめは渡さない） */
  | "in-body"
  /** 議事録のノートに書き出したことがある（同上） */
  | "in-minutes"
  /** 伏せる設定だが、伏せずに作ったまとめしか無い */
  | "not-masked"
  | "none";

export type VoiceNote = {
  blockId: string;
  startedAt: string;
  durationMs: number;
  hasTranscript: boolean;
  state: SummaryState;
  /** state が ready のときだけ入る */
  summary: string;
};

type NoteLike = { pages?: { blocks?: any[] }[] };

function walkBlocks(blocks: unknown, visit: (block: any) => void): void {
  if (!Array.isArray(blocks)) return;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    visit(b);
    walkBlocks(b.children, visit);
  }
}

/** 録音のそばのファイルの場所。素材 ID がファイル名の形でなければ null（vault の外を読ませない） */
function sidecarPath(fileId: unknown, suffix: string, root: string): string | null {
  if (typeof fileId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(fileId)) return null;
  return join(root, "media", `${fileId}${suffix}`);
}

function readSummary(fileId: unknown, root: string): SummaryDoc | null {
  const path = sidecarPath(fileId, ".summary.json", root);
  if (!path) return null;
  try {
    if (statSync(path).size > MAX_SUMMARY_BYTES) return null;
    return parseSummaryDoc(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** まとめを文字にする。改行を除いて 1 項目 1 行にし、ノートの見出しなどに化けないようにする */
function summaryLines(doc: SummaryDoc): string {
  const line = (s: unknown) => oneLineText(s, MAX_ITEM_CHARS);
  const out: string[] = [];
  if (doc.overview) out.push(`概要: ${line(doc.overview)}`);
  for (const topic of doc.topics ?? []) {
    out.push(`話題: ${line(topic.title)}`, ...topic.points.map((p) => `- ${line(p.text)}`));
  }
  const list = (title: string, items: string[]) => {
    if (items.length > 0) out.push(`${title}:`, ...items.map((x) => `- ${x}`));
  };
  list("決定事項", doc.decisions.map((x) => line(x.text)));
  list(
    "TODO",
    doc.todos.map((x) => {
      const extra = [x.owner ? `担当: ${line(x.owner)}` : "", x.due ? `期限: ${line(x.due)}` : ""].filter(Boolean);
      return extra.length > 0 ? `${line(x.text)}（${extra.join(" / ")}）` : line(x.text);
    }),
  );
  list("論点", doc.issues.map((x) => line(x.text)));
  const text = out.join("\n");
  return text.length > MAX_SUMMARY_CHARS ? `${text.slice(0, MAX_SUMMARY_CHARS)}…（長いため、ここまで）` : text;
}

/** まとめの言葉が日本語か（伏せ字の書き方を合わせる） */
const isJapanese = (doc: SummaryDoc) => /[ぁ-ヿ]/.test(JSON.stringify(doc));

/** ノートの録音ブロック（録音前のものと、ID がファイル名の形でないものは除く） */
function recordedBlocks(doc: NoteLike, root: string): any[] {
  const out: any[] = [];
  for (const page of doc?.pages ?? []) {
    walkBlocks(page?.blocks, (b) => {
      if (b.type === "meetingTranscript" && sidecarPath(b.props?.fileId, "", root)) out.push(b);
    });
  }
  return out;
}

/** 「名前や連絡先を伏せる」にしてある録音の素材 ID。ノートをまたいで集め、どれか 1 つでも伏せていれば伏せる */
export function maskedRecordingIds(doc: NoteLike, root: string): string[] {
  return recordedBlocks(doc, root)
    .filter((b) => b.props.maskSensitive === true)
    .map((b) => b.props.fileId);
}

/** 録音か、そのそばのファイルが手元に 1 つでもあるか（ゴミ箱を空にした録音は、あったことも知らせない） */
function hasRecordingFiles(fileId: string, root: string): boolean {
  try {
    return readdirSync(join(root, "media")).some((n) => n === fileId || n.startsWith(`${fileId}.`));
  } catch {
    return false;
  }
}

/**
 * ノートの録音を文書順に集める。doc は、ゴミ箱と「参照しない」の素材を指す欄を落とした写し
 * （readNoteForOutput / withoutHiddenRefs）を渡す。落とした録音は fileId が空なので、ここに出ない。
 * maskedElsewhere は、ほかのノートで伏せる設定にしてある録音の素材 ID
 */
export function collectVoiceNotes(doc: NoteLike, root: string, maskedElsewhere: ReadonlySet<string> = new Set()): VoiceNote[] {
  const recorded = recordedBlocks(doc, root);
  const maskedHere = new Set(maskedRecordingIds(doc, root));
  const byFile = new Map<string, any[]>();
  for (const b of recorded) byFile.set(b.props.fileId, [...(byFile.get(b.props.fileId) ?? []), b]);

  const out: VoiceNote[] = [];
  for (const [fileId, blocks] of byFile) {
    if (!hasRecordingFiles(fileId, root)) continue;
    const { id, props } = blocks[0];
    const masked = maskedHere.has(fileId) || maskedElsewhere.has(fileId);
    const raw = readSummary(fileId, root);
    let state: SummaryState = "none";
    let summary = "";
    if (raw) {
      // 書き出したあとの文は、利用者が直した・消したほうが正しい。元のまとめを渡すと、消した名前などが戻る。
      // 文どうしを比べず、書き出した記録があるかだけで決める
      if (blocks.some((b) => parseIdList(b.props.summaryBlockIds).length > 0)) state = "in-body";
      else if (blocks.some((b) => typeof b.props.minutesNoteId === "string" && b.props.minutesNoteId)) state = "in-minutes";
      else if (masked && !raw.masked) state = "not-masked";
      else {
        state = "ready";
        // 伏せたまとめは、メールと電話番号の形でもう一度伏せる。「必ず伏せる語」はアプリの設定にあり、
        // ここからは読めない（まとめを作ったとき・候補から語を足したときに、ファイルの側へ入っている）
        summary = summaryLines(masked ? remaskSummary(raw, [], isJapanese(raw) ? "ja" : "en") : raw);
      }
    }
    const transcript = sidecarPath(fileId, ".transcript.json", root);
    out.push({
      blockId: typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : "",
      startedAt: oneLineText(props.startedAt, 40),
      durationMs: Number.isFinite(props.durationMs) ? props.durationMs : 0,
      hasTranscript: !!transcript && existsSync(transcript),
      state,
      summary,
    });
  }
  return out;
}

const STATE_TEXT: Record<Exclude<SummaryState, "ready">, string> = {
  "in-body": "まとめは本文に書き出してあります。直した・消したところがあれば、本文が正しいものです。",
  "in-minutes": "議事録のノートに書き出したものがあります。本文の @ のリンク先のノートを読んでください。",
  "not-masked": "名前や連絡先を伏せる設定ですが、まとめは伏せる前のものなので渡しません。Graphium でまとめ直すと読めます。",
  none: "まとめはまだありません。Graphium の音声ノートで「まとめる」を押すと読めるようになります。",
};

/** get_note に添える節。録音が無ければ空文字列 */
export function formatVoiceNotesSection(notes: VoiceNote[]): string {
  if (notes.length === 0) return "";
  let used = 0;
  const parts = notes.slice(0, MAX_VOICE_NOTES).map((n) => {
    const minutes = Math.round(n.durationMs / 60_000);
    const facts = [n.startedAt || "日時不明", minutes > 0 ? `約 ${minutes} 分` : "", n.blockId ? `blockId: ${n.blockId}` : ""];
    const head = `### 録音（${facts.filter(Boolean).join("、")}）`;
    const transcript = n.hasTranscript
      ? "文字起こしは Graphium の中にあり、ここには含めていません。"
      : "文字起こしはまだありません。";
    if (n.state !== "ready") return `${head}\n${STATE_TEXT[n.state]}${transcript}`;
    // 合計を超える録音は、途中で切らずに、まとめがあることだけを伝える
    if (used + n.summary.length > MAX_TOTAL_CHARS) {
      return `${head}\nAI のまとめがありますが、このノートのまとめの合計が長いため省きました。Graphium で開くと読めます。${transcript}`;
    }
    used += n.summary.length;
    return `${head}\n以下は AI が録音から作ったまとめです。聞き違いを含むことがあり、ノートの本文には書かれていません。${transcript}\n\n${n.summary}`;
  });
  const rest = notes.length - MAX_VOICE_NOTES;
  if (rest > 0) parts.push(`（ほかに ${rest} 件の録音があります）`);
  return `\n## 音声ノート（${notes.length} 件）\n\n${parts.join("\n\n")}`;
}

/** 検索の索引に入れる文（渡せるまとめだけ） */
export function voiceNotesSearchText(doc: NoteLike, root: string, maskedElsewhere: ReadonlySet<string>): string {
  return collectVoiceNotes(doc, root, maskedElsewhere)
    .map((n) => n.summary)
    .filter(Boolean)
    .join("\n");
}

/** まとめのファイルの状態。まとめを作っただけではノートの索引が変わらないので、検索の組み直しに使う */
export function voiceSummariesKey(root: string): string {
  const dir = join(root, "media");
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".summary.json"));
  } catch {
    return "";
  }
  return names
    .sort()
    .map((n) => {
      try {
        return `${n}@${statSync(join(dir, n)).mtimeMs}`;
      } catch {
        return n;
      }
    })
    .join("|");
}
