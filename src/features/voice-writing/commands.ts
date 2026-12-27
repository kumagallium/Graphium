// 声で書く: 発話を「合図」と「書く文」に分ける純関数（AI は使わない）

import { ownTable } from "../../lib/own-table";

export type VoiceAction =
  | { kind: "next" }
  | { kind: "goto"; step: number; text?: string }
  | { kind: "undo" }
  /** 今回書いたものを全部取り消す（「全部取り消して」） */
  | { kind: "undoAll" }
  /** ノートの末尾へ移る（「最後へ」「ノートの末尾に移動して」） */
  | { kind: "bottom" }
  | { kind: "end" }
  /** AI への頼みごと・相談（「AI に、…」と呼びかけて始めた発話）。text は呼びかけを除いた中身 */
  | { kind: "ask"; text: string }
  | { kind: "text"; text: string };

// 合図は「言い方の揺れ」を受ける（2026-12-03、実機で「取り消す」「全て取り消して」が文として入った）。
// 照合の前に loose() で、カタカナ → ひらがな・空白と句読点を除く・丁寧な言い終わり（ください・です 等）を落とす。
// 文の一部に合図の語が入っているだけのもの（「反応が終了した」）を合図にしないよう、発話全体で照合する
const NEXT = new Set(["次へ", "つぎへ", "次", "次のすてっぷ", "次のすてっぷへ", "次に行って", "次にいって", "次に進んで", "次へ進んで", "next", "nextstep"]);
const UNDO_RE = /^(?:今の(?:を|は)?|さっきの(?:を|は)?)?(?:取り?消(?:し|す|して)?|とり消(?:し|す|して)?|とりけ(?:し|す|して)|元に戻(?:す|して)|もとにもど(?:す|して)|戻して|もどして|やり直し|やりなおし|今のなし|いまのなし|undo)$/;
const UNDO_ALL_RE = /^(?:全部|全て|すべて|ぜんぶ)(?:を)?(?:取り?消(?:し|す|して)?|とりけ(?:し|す|して)|元に戻(?:す|して)|もとにもど(?:す|して))$/;
const END = new Set(["終わり", "おわり", "終了", "しゅうりょう", "おしまい", "終わって", "終わります", "終わりにして", "終わりにします", "終わりに", "終わりにし", "終える", "終わる", "声で書くを終わる", "声で書くを終える", "stop", "done"]);
const BOTTOM_RE = /^(?:のーとの)?(?:末尾|最後|一番下|いちばんした|最後の行)(?:に|へ|まで)?(?:移動|移って|行って|いって|進んで|飛んで)?(?:して)?(?:書き込んで|書いて)?$/;

// AI への呼びかけ。書き取りの文を頼みごとにしない（ノートに書かれず、チャットへ行ってしまう）よう、形を絞る:
// 日本語は「AI に、」「AI へ、」（助詞と読点の両方）か、「AI にお願い、」のような語つきの形だけ。
// 「AI、という言葉は…」「AI に 任せるのは危険だ」「AI: 結果は良好」は文として書く。
// 英語は "Hey AI, …" と "Ask AI to …" / "Ask the AI: …" だけ（"AI, however, …" "Ask AI about it" は文）
const AI_NAME = "(?:ai|a\\.i\\.|エーアイ|えーあい|エイアイ)";
const ASK_RES = [
  // 「AI に、…」「AI へ、…」
  new RegExp(`^${AI_NAME}[\\s　]*[にへ][\\s　]*[、,，:：][\\s　]*(.+)$`, "is"),
  // 「AI にお願い、…」「AI に質問です。…」「AI に相談。…」
  new RegExp(
    `^${AI_NAME}[\\s　]*(?:[にへ][\\s　]*)?(?:お願い|おねがい|質問|相談|頼み)(?:です|します|があります|がある)?[\\s　]*[、,，:：。.][\\s　]*(.+)$`,
    "is",
  ),
  // "Hey AI, …" / "OK AI: …"
  /^(?:hey|ok|okay)[\s,]+ai\s*[,:]\s*(.+)$/is,
  // "Ask AI to …" / "Ask the AI: …"
  /^ask\s+(?:the\s+)?ai\s*(?:[,:]\s*|\s+to\s+)(.+)$/is,
];

/** AI への呼びかけなら、呼びかけを除いた中身を返す。そうでなければ null */
export function parseAsk(text: string): string | null {
  const raw = text.normalize("NFKC").trim();
  for (const re of ASK_RES) {
    const m = re.exec(raw);
    if (!m) continue;
    const body = m[1].trim();
    if (body && !/^[。、.,!！?？，\s　]*$/.test(body)) return body;
  }
  return null;
}

// AI の提案（編集カード）への返事。提案が出ているあいだだけ、発話全体がこの語のときに受ける。
// 入れる側は、はっきり頼む言い方だけにする。「OK」「それで」「はい」「お願い」のような、ひとりごとや
// 周りの人の声でも出る短い語は入れない（カードを見ないまま、既にある記録が書き換わるのを避ける）
const APPLY = new Set(["入れて", "いれて", "反映して", "それでお願い", "それでお願いし", "それでおねがい", "それでおねがいし", "採用して", "適用して", "確定して", "それで決定", "applyit", "apply", "acceptit", "accept"]);
const APPLY_POLITE = new Set(["反映してください", "反映して下さい", "採用してください", "採用して下さい", "適用してください", "適用して下さい", "確定してください", "確定して下さい"]);
const DECLINE = new Set(["やめて", "やめる", "やめとく", "入れないで", "いれないで", "反映しないで", "却下", "きゃっか", "いらない", "要らない", "不要", "decline", "reject", "discard"]);

// 「反映して」の聞き違い（2026-12-03 の実機で「反礼してください」、雑音つきの合成音声で「判例してください」）。
// 音が同じか 1 音違いで、返事の位置（発話の頭・「して」の前）にしか現れない字だけを「反映」に読み替える。
// 雑音つきの合成音声では「反例して」「反撃して」「反眠して」にもなった。
// 提案が出ているあいだの、発話全体がこの形のときだけ効く（parseProposalReply はその条件でしか呼ばれない）
const HANEI_MISHEARD_RE = /^(?:判例|反例|反礼|半礼|繁栄|反英|反影|半影|判英|汎英|反撃|反眠|はんえい|はんれい|ハンエイ|ハンレイ)(?=して)/;

/** 提案への返事か。入れる = "apply"、やめる = "decline"、どちらでもなければ null */
export function parseProposalReply(heard: string): "apply" | "decline" | null {
  // 聞き取りが引用符で包むことがある（2026-12-03 の実機で「反映してください」が鉤括弧つきで返り、返事にならずチャットへ行った）
  const text = heard
    .normalize("NFKC")
    .replace(/[「」『』"'’‘“”()（）]/g, "")
    .trim()
    .replace(HANEI_MISHEARD_RE, "反映");
  const l = loose(text);
  // loose() は「してください」ごと落とすので（「反映してください」→「反映」）、丁寧な形は落とす前の文でも照らす
  const plain = text.normalize("NFKC").toLowerCase().replace(/[\s　。、.,!！?？，]+/g, "");
  if (APPLY_POLITE.has(plain)) return "apply";
  if (APPLY.has(l)) return "apply";
  if (DECLINE.has(l)) return "decline";
  return null;
}

/** カタカナをひらがなに（照合のためだけ。書く文には使わない） */
function toHiragana(s: string): string {
  return s.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/** 合図の照合用の緩い形 */
export function loose(s: string): string {
  let t = toHiragana(s.normalize("NFKC")).toLowerCase().replace(/[\s　。、.,!！?？，「」"'’]+/g, "");
  // 丁寧な言い終わりを落とす（2 回まで: 「〜してほしいです」）
  for (let i = 0; i < 2; i++) {
    t = t.replace(/(?:してください|ください|下さい|してほしいです|ほしいです|してほしい|ほしい|です|ます|ね|よ)$/, "");
  }
  return t;
}

const PUNCT_ONLY = /^[。、.,!！?？，\s　]*$/;
const KANJI: Record<string, number> = ownTable({ 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 });

/** 合図の照合用: NFKC・前後の空白・末尾の句読点を除き、小文字にする */
function normalizeCue(s: string): string {
  return s
    .normalize("NFKC")
    .trim()
    .replace(/(?<![。、.,!！?？，\s])[。、.,!！?？，\s]+$/u, "")
    .trim()
    .toLowerCase();
}

/** ステップ名の照合用: NFKC・空白を全部除く・小文字 */
function normalizeName(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

/** 「一〜二十」と数字を数にする。読めなければ NaN */
function parseNumber(s: string): number {
  const n = s.normalize("NFKC");
  if (/^\d+$/.test(n)) return Number(n);
  if (n === "十") return 10;
  if (n.length === 1) return KANJI[n] ?? NaN;
  const m = /^(?:([二])?十)([一二三四五六七八九])?$/.exec(n);
  if (m) return (m[1] ? 2 : 1) * 10 + (m[2] ? KANJI[m[2]] : 0);
  return NaN;
}

/** 文の頭の「メモ、」を除く。除いて空になるなら元のまま */
function stripMemo(s: string): string {
  const r = s.replace(/^メモ(?:[、,，]\s*|[\s　]+)/, "").trim();
  return r || s;
}

const NUM = "[0-9０-９]+|[一二三四五六七八九十]+";
const GOTO_RES = [
  new RegExp(`^(?:ステップ|step)[\\s　]*(${NUM})(?:番目?)?`, "i"),
  new RegExp(`^(${NUM})番目の?(?:ステップ)?`),
];

// 「ステップ 2 に温度が 300 度と入力」「ステップ 2 に、塩 5 グラムと書いて」: 移って、引用の中身を書く
// （2026-12-03、実機でこの言い方が文として入った）。言い終わりが「と入力／と書いて」の命令の形のときだけ。
// 「ステップ 2 に温度計を入れたと記録した」のような報告は、言い終わりが合わないので文のまま
// 同じ空白を 2 つの繰り返しが取り合わない形にする（長い空白で 2 乗になる）
const STEP_HEAD = `(?:ステップ|step)[\\s　]*(${NUM})(?:番目?)?(?:のところ)?[\\s　]*[にへ][\\s　]*(?:[、,，][\\s　]*)?`;
const WRITE_AT_RE = new RegExp(
  `^${STEP_HEAD}(.+?)(?:(?<![\\s　])[\\s　]+)?(?:と|って)[\\s　]*(?:入力|記入|記録|書いて|書き込んで|書く|メモ)(?:して|する|しておいて)?(?:ください|下さい|ほしい|ほしいです|お願い|お願いします)?[。.！!]*$`,
  "is",
);
/** 「〜と入力して」「〜と書いて」の言い終わりを除いて、書く中身だけにする。除いて空になるなら元のまま */
const WRITE_TAIL_RE =
  /(?<![\s　])[\s　]*(?:と|って)[\s　]*(?:入力|記入|記録|書いて|書き込んで|書く|メモ)(?:して|する|しておいて)?(?:ください|下さい|ほしい|ほしいです|お願い|お願いします)?[。.！!]*$/;
function stripWriteTail(s: string): string {
  const r = s.replace(WRITE_TAIL_RE, "").trim();
  return r && !PUNCT_ONLY.test(r) ? r : s;
}

// 「ステップ 2 に入力したいです」「ステップ 2 に移動して」: 移るだけ
const MOVE_TO_RE = new RegExp(
  `^${STEP_HEAD}(?:入力|記入|記録|書き込み|書き|書く|書いて|移動|移り|移って|行き|行って|進み|進んで)(?:したい|たい|します|する|して)?(?:です|ください|下さい|お願い|お願いします)?[。.！!]*$`,
  "is",
);

export function parseVoiceUtterance(text: string, steps: { title: string }[]): VoiceAction {
  const raw = text.trim();
  const cue = normalizeCue(raw);
  const hasSteps = steps.length > 0;

  const l = loose(raw);
  if (END.has(cue) || END.has(l)) return { kind: "end" };
  if (UNDO_ALL_RE.test(l)) return { kind: "undoAll" };
  if (UNDO_RE.test(l)) return { kind: "undo" };
  if (BOTTOM_RE.test(l) && l.length > 0) return { kind: "bottom" };
  if (hasSteps && (NEXT.has(cue) || NEXT.has(l))) return { kind: "next" };

  const ask = parseAsk(raw);
  if (ask) return { kind: "ask", text: ask };

  if (hasSteps) {
    // 「ステップ 2 に〜と入力」「ステップ 2 に入力したい」
    const nfkc = raw.normalize("NFKC");
    const writeAt = WRITE_AT_RE.exec(nfkc);
    const moveTo = writeAt ? null : MOVE_TO_RE.exec(nfkc);
    const hit = writeAt ?? moveTo;
    if (hit) {
      const n = parseNumber(hit[1]);
      if (Number.isFinite(n) && n >= 1 && n <= steps.length) {
        const body = writeAt ? writeAt[2].trim() : "";
        return body && !PUNCT_ONLY.test(body) ? { kind: "goto", step: n, text: body } : { kind: "goto", step: n };
      }
    }
    // 番号で移る
    for (const re of GOTO_RES) {
      const m = re.exec(raw);
      if (!m) continue;
      const rest = raw.slice(m[0].length);
      let body: string | undefined;
      if (PUNCT_ONLY.test(rest)) body = undefined;
      else {
        const sep = /^(?:[\s　]*[、,，][\s　]*|[\s　]+)(.+)$/s.exec(rest);
        if (!sep) continue;
        body = stripWriteTail(stripMemo(sep[1].trim()));
      }
      const n = parseNumber(m[1]);
      if (!Number.isFinite(n) || n < 1 || n > steps.length) return { kind: "text", text: raw };
      return body ? { kind: "goto", step: n, text: body } : { kind: "goto", step: n };
    }

    // 名前で移る（題と正規化して完全一致するものだけ）
    const find = (name: string): number => {
      const k = normalizeName(name);
      return k ? steps.findIndex((s) => normalizeName(s.title) === k) : -1;
    };
    const withText = /^(.+?)のところ[にへ][、,，\s　]*(.+)$/s.exec(raw);
    if (withText) {
      const i = find(withText[1]);
      if (i >= 0) return { kind: "goto", step: i + 1, text: stripWriteTail(stripMemo(withText[2].trim())) };
    }
    const bare = raw.replace(/(?<![。、.,!！?？，\s　])[。、.,!！?？，\s　]+$/u, "");
    const move = /^(.+?)(?:に移ります|に移る|へ)$/s.exec(bare);
    if (move) {
      const i = find(move[1]);
      if (i >= 0) return { kind: "goto", step: i + 1 };
    }
  }

  return { kind: "text", text: stripMemo(raw) };
}
