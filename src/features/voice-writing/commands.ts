// 声で書く: 発話を「合図」と「書く文」に分ける純関数（AI は使わない）

export type VoiceAction =
  | { kind: "next" }
  | { kind: "goto"; step: number; text?: string }
  | { kind: "undo" }
  | { kind: "end" }
  | { kind: "text"; text: string };

const NEXT = new Set(["次へ", "次", "次のステップ", "次のステップへ", "next", "next step"]);
const UNDO = new Set(["取り消し", "取り消して", "元に戻して", "今のなし", "undo"]);
const END = new Set(["終わり", "終了", "声で書くを終わる", "stop", "done"]);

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

  if (END.has(cue)) return { kind: "end" };
  if (UNDO.has(cue)) return { kind: "undo" };
  if (hasSteps && NEXT.has(cue)) return { kind: "next" };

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
