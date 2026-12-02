// 振り分けた記録を、ノートの step ブロックの本文の末尾へ段落として入れる

import { mmss } from "../meeting-recorder/transcript-format";
import { en } from "../../i18n/en";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";

/** 会議録音のファイル名（AudioTranscriptPanel の FILE_NAME_RE と同じ形。年月日と時分を取り出す） */
const MEETING_FILE_RE = /^meeting-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.wav$/;

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * 記録の頭に時刻を付ける。録音の開始時刻が分かれば実時刻 `[HH:MM]`（24 時間・端末のローカル時刻）、
 * 分からなければ録音の中の位置 `[mm:ss]`
 */
export function formatRecordText(memo: string, startMs: number, recordingStart: Date | null): string {
  if (recordingStart) {
    const at = new Date(recordingStart.getTime() + startMs);
    return `[${pad2(at.getHours())}:${pad2(at.getMinutes())}] ${memo}`;
  }
  return `[${mmss(startMs)}] ${memo}`;
}

const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * アプリで録った音声ノートの表示名（`meeting.fileName` の各言語の形。例「会議 2026-10-19 14:05.wav」）。
 * 録ったときの言語で名前が付くので、いまの表示言語に限らず全言語の形を見る
 */
const DISPLAY_NAME_RES = [ja, en, ko].map(
  (d) =>
    new RegExp(
      "^" +
        escapeRe(d["meeting.fileName"]).replace("\\{stamp\\}", "(\\d{4})-(\\d{2})-(\\d{2}) (\\d{2}):(\\d{2})") +
        "$",
    ),
);

/**
 * 録音の開始時刻を素材の名前から作る。分かるのは音声ノートの録音だけ
 * （ファイル名 meeting-YYYYMMDD-HHMM.wav か、録ったときに付く表示名）。ほかは null
 */
export function recordingStartFromName(name: string): Date | null {
  const m = MEETING_FILE_RE.exec(name) ?? DISPLAY_NAME_RES.map((re) => re.exec(name)).find((x) => x) ?? null;
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = new Date(y, mo - 1, d, h, mi);
  // 存在しない日時（13 月など）は Date が繰り上げるので、戻して確かめる
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h) {
    return null;
  }
  return date;
}

export function findBlockById(blocks: any[], blockId: string): any | null {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.id === blockId) return b;
    if (Array.isArray(b.children)) {
      const hit = findBlockById(b.children, blockId);
      if (hit) return hit;
    }
  }
  return null;
}

let seq = 0;
function newBlockId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `voice-routing-${Date.now().toString(36)}-${seq++}`;
}

/**
 * ステップ 1 つの本文の末尾へ plain な paragraph を 1 つ足し、そのブロックの id を返す。
 * - afterId があればその後ろに続ける（同じステップに続けて足すとき）
 * - 子が空の段落 1 つだけならそれを置き換え（replacedEmpty: true）、子があれば最後の子の後ろ、無ければ children を作る
 * - step が見つからない・step 型でないときは null
 */
export function appendParagraphToStep(
  editor: any,
  stepBlockId: string,
  text: string,
  afterId?: string,
): { id: string; replacedEmpty: boolean } | null {
  const step = findBlockById(editor.document ?? [], stepBlockId);
  if (!step || step.type !== "step") return null;
  const content = [{ type: "text", text, styles: {} }];
  if (afterId) {
    const id = newBlockId();
    editor.insertBlocks([{ id, type: "paragraph", content }], afterId, "after");
    return { id, replacedEmpty: false };
  }
  const children: any[] = step.children ?? [];
  const last = children[children.length - 1];
  const lastIsEmptyPara =
    children.length === 1 &&
    last?.type === "paragraph" &&
    !(last.content ?? []).some((c: any) => typeof c?.text === "string" && c.text.trim() !== "");
  if (lastIsEmptyPara) {
    editor.updateBlock(last.id, { content });
    return { id: last.id, replacedEmpty: true };
  }
  const id = newBlockId();
  if (last) editor.insertBlocks([{ id, type: "paragraph", content }], last.id, "after");
  else editor.updateBlock(stepBlockId, { children: [{ id, type: "paragraph", content }] });
  return { id, replacedEmpty: false };
}

/**
 * ステップごとに、渡された順で本文の末尾へ plain な paragraph を足す（appendEntitySpanToStep と同じ足し方）。
 * - 子が空の段落 1 つだけならそれを置き換え、子があれば最後の子の後ろ、無ければ children を作る
 * - 同じステップに続けて足すときは、直前に足したブロックの後ろに続ける
 * - step が見つからない・step 型でないものは missing に数えて飛ばす
 * - editor に transact があれば全体を 1 回の取り消しにまとめる
 */
export function insertRecordsIntoSteps(
  editor: any,
  items: { stepBlockId: string; text: string }[],
): { inserted: number; missing: number } {
  let inserted = 0;
  let missing = 0;
  if (!editor) return { inserted, missing: items.length };
  // ステップごとの「直前に足したブロック」。取り消しのまとまり中は document が追随しない場合があるので自分で持つ
  const lastAdded = new Map<string, string>();

  const run = () => {
    for (const item of items) {
      try {
        const r = appendParagraphToStep(editor, item.stepBlockId, item.text, lastAdded.get(item.stepBlockId));
        if (!r) {
          missing += 1;
          continue;
        }
        lastAdded.set(item.stepBlockId, r.id);
        inserted += 1;
      } catch {
        // 編集中に対象が消えた場合は足せなかったものとして数える
        missing += 1;
      }
    }
  };

  if (typeof editor.transact === "function") editor.transact(run);
  else run();
  return { inserted, missing };
}
