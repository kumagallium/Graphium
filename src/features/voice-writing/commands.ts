// 声で書く: 発話を「合図」と「書く文」に分ける純関数（AI は使わない）

export type VoiceAction =
  | { kind: "next" }
  | { kind: "goto"; step: number; text?: string }
  | { kind: "undo" }
  /** 今回書いたものを全部取り消す（「全部取り消して」） */
  | { kind: "undoAll" }
  /** ノートの末尾へ移る（「最後へ」「ノートの末尾に移動して」） */
  | { kind: "bottom" }
  | { kind: "end" }
  | { kind: "text"; text: string };

// 合図は「言い方の揺れ」を受ける（2026-12-03、実機で「取り消す」「全て取り消して」が文として入った）。
// 照合の前に loose() で、カタカナ → ひらがな・空白と句読点を除く・丁寧な言い終わり（ください・です 等）を落とす。
// 文の一部に合図の語が入っているだけのもの（「反応が終了した」）を合図にしないよう、発話全体で照合する
const NEXT = new Set(["次へ", "つぎへ", "次", "次のすてっぷ", "次のすてっぷへ", "次に行って", "次にいって", "次に進んで", "次へ進んで", "next", "nextstep"]);
const UNDO_RE = /^(?:今の(?:を|は)?|さっきの(?:を|は)?)?(?:取り?消(?:し|す|して)?|とり消(?:し|す|して)?|とりけ(?:し|す|して)|元に戻(?:す|して)|もとにもど(?:す|して)|戻して|もどして|やり直し|やりなおし|今のなし|いまのなし|undo)$/;
const UNDO_ALL_RE = /^(?:全部|全て|すべて|ぜんぶ)(?:を)?(?:取り?消(?:し|す|して)?|とりけ(?:し|す|して)|元に戻(?:す|して)|もとにもど(?:す|して))$/;
const END = new Set(["終わり", "おわり", "終了", "しゅうりょう", "おしまい", "終わって", "終わります", "終わりにして", "終わりにします", "終わりに", "終わりにし", "終える", "終わる", "声で書くを終わる", "声で書くを終える", "stop", "done"]);
const BOTTOM_RE = /^(?:のーとの)?(?:末尾|最後|一番下|いちばんした|最後の行)(?:に|へ|まで)?(?:移動|移って|行って|いって|進んで|飛んで)?(?:して)?(?:書き込んで|書いて)?$/;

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
const KANJI: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 合図の照合用: NFKC・前後の空白・末尾の句読点を除き、小文字にする */
function normalizeCue(s: string): string {
  return s
    .normalize("NFKC")
    .trim()
    .replace(/[。、.,!！?？，\s]+$/u, "")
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

  if (hasSteps) {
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
        body = stripMemo(sep[1].trim());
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
      if (i >= 0) return { kind: "goto", step: i + 1, text: stripMemo(withText[2].trim()) };
    }
    const bare = raw.replace(/[。、.,!！?？，\s　]+$/u, "");
    const move = /^(.+?)(?:に移ります|に移る|へ)$/s.exec(bare);
    if (move) {
      const i = find(move[1]);
      if (i >= 0) return { kind: "goto", step: i + 1 };
    }
  }

  return { kind: "text", text: stripMemo(raw) };
}
