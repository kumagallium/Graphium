// 振り分けた記録を、ノートの step ブロックの本文の末尾（またはノートの本文の最後）へ段落として入れる

import { en } from "../../i18n/en";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";

/** 会議録音のファイル名（AudioTranscriptPanel の FILE_NAME_RE と同じ形。年月日と時分を取り出す） */
const MEETING_FILE_RE = /^meeting-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.wav$/;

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
    // 文字が無くても、リンクやメンションなど文字以外の要素があれば中身ありと数える（置き換えて消さない）
    !(last.content ?? []).some((c: any) => (c?.type === "text" ? typeof c.text === "string" && c.text.trim() !== "" : true));
  if (lastIsEmptyPara) {
    editor.updateBlock(last.id, { content });
    return { id: last.id, replacedEmpty: true };
  }
  const id = newBlockId();
  if (last) editor.insertBlocks([{ id, type: "paragraph", content }], last.id, "after");
  else editor.updateBlock(stepBlockId, { children: [{ id, type: "paragraph", content }] });
  return { id, replacedEmpty: false };
}

/** 文字が無く、文字以外の要素（リンク・メンションなど）も子も無い段落か */
const isBlankParagraph = (b: any): boolean =>
  b?.type === "paragraph" &&
  !(b.children ?? []).length &&
  !(b.content ?? []).some((c: any) => (c?.type === "text" ? typeof c.text === "string" && c.text.trim() !== "" : true));

/**
 * 本文の最後（ステップの外・いちばん上の階層）に plain な paragraph を足す。
 * - afterId があればその後ろに続ける（続けて足すとき）
 * - 最後のブロックが空の段落ならそれを置き換える（BlockNote が末尾に置く空行を残さない）
 * - 文書が空なら null
 */
export function appendParagraphToEnd(
  editor: any,
  text: string,
  afterId?: string,
): { id: string; replacedEmpty: boolean } | null {
  const content = [{ type: "text", text, styles: {} }];
  if (afterId) {
    const id = newBlockId();
    editor.insertBlocks([{ id, type: "paragraph", content }], afterId, "after");
    return { id, replacedEmpty: false };
  }
  const doc: any[] = editor.document ?? [];
  const last = doc[doc.length - 1];
  if (!last) return null;
  if (isBlankParagraph(last)) {
    editor.updateBlock(last.id, { content });
    return { id: last.id, replacedEmpty: true };
  }
  const id = newBlockId();
  editor.insertBlocks([{ id, type: "paragraph", content }], last.id, "after");
  return { id, replacedEmpty: false };
}

/**
 * ステップごとに、渡された順で本文の末尾へ plain な paragraph を足す（本文の頭に時刻は付けない。話した時刻は編集履歴に残す）（appendEntitySpanToStep と同じ足し方）。
 * - 子が空の段落 1 つだけならそれを置き換え、子があれば最後の子の後ろ、無ければ children を作る
 * - 同じステップに続けて足すときは、直前に足したブロックの後ろに続ける
 * - stepBlockId が null のものは本文の最後（ステップの外）へ足す（appendParagraphToEnd）
 * - step が見つからない・step 型でないものは missing に数えて飛ばす
 * - editor に transact があれば全体を 1 回の取り消しにまとめる
 */
export function insertRecordsIntoSteps(
  editor: any,
  items: { stepBlockId: string | null; text: string; startMs?: number }[],
): { inserted: number; missing: number; insertedBlocks: { id: string; startMs?: number }[] } {
  let inserted = 0;
  let missing = 0;
  /** 入れた段落の id（編集履歴に「声で入った段落」として残すため）と、録音の中の位置 */
  const insertedBlocks: { id: string; startMs?: number }[] = [];
  if (!editor) return { inserted, missing: items.length, insertedBlocks };
  // ステップごとの「直前に足したブロック」。取り消しのまとまり中は document が追随しない場合があるので自分で持つ。
  // 本文の最後への分は null をキーにする
  const lastAdded = new Map<string | null, string>();

  const run = () => {
    for (const item of items) {
      try {
        const after = lastAdded.get(item.stepBlockId);
        const r =
          item.stepBlockId === null
            ? appendParagraphToEnd(editor, item.text, after)
            : appendParagraphToStep(editor, item.stepBlockId, item.text, after);
        if (!r) {
          missing += 1;
          continue;
        }
        lastAdded.set(item.stepBlockId, r.id);
        insertedBlocks.push({ id: r.id, startMs: item.startMs });
        inserted += 1;
      } catch {
        // 編集中に対象が消えた場合は足せなかったものとして数える
        missing += 1;
      }
    }
  };

  if (typeof editor.transact === "function") editor.transact(run);
  else run();
  return { inserted, missing, insertedBlocks };
}
