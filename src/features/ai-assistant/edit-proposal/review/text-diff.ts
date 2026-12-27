// 2 つの短い文の、文字の違い（消す所・足す所）を語の単位で出す。AI の直しを本文に重ねるときに使う。
//
// 語の区切りは Intl.Segmenter（日本語も語に割れる）。無い環境では、英数字のまとまりと 1 文字ずつに割る。
// 細切れの印は読めないので、変わった所に挟まれた 1 文字だけの一致はまとめ、
// ほとんど書き直された文は、語ごとではなく「全部消して、全部足す」にする。

export type DiffPart = { kind: "same" | "del" | "add"; text: string };

/** 語の数の積がこれを超えたら、語ごとの比較をやめる（長い段落で画面を止めないため） */
const MAX_CELLS = 400_000;
/** 残る文字がこの割合より少なければ、全体の書き直しとして見せる */
const MIN_KEPT_RATIO = 0.3;

type Segmenter = { segment(input: string): Iterable<{ segment: string }> };
let segmenter: Segmenter | null | undefined;

function getSegmenter(): Segmenter | null {
  if (segmenter === undefined) {
    const Ctor = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => Segmenter }).Segmenter;
    segmenter = Ctor ? new Ctor(undefined, { granularity: "word" }) : null;
  }
  return segmenter;
}

/** 数（小数も）は 1 語にする。「28.5」の「28」だけが変わったように見せないため */
const NUMBER = /\d+(?:[.,]\d+)*/g;

function words(text: string): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    if (!s) return;
    const seg = getSegmenter();
    if (seg) for (const w of seg.segment(s)) out.push(w.segment);
    else out.push(...(s.match(/[A-Za-z]+|\s+|[\s\S]/gu) ?? []));
  };
  let last = 0;
  for (const m of text.matchAll(NUMBER)) {
    push(text.slice(last, m.index));
    out.push(m[0]);
    last = m.index! + m[0].length;
  }
  push(text.slice(last));
  return out;
}

const whole = (before: string, after: string): DiffPart[] => [
  ...(before ? [{ kind: "del" as const, text: before }] : []),
  ...(after ? [{ kind: "add" as const, text: after }] : []),
];

/** 同じ場所の消す・足すを 1 つずつにまとめる（消す → 足すの順） */
function merge(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let del = "";
  let add = "";
  const flush = () => {
    out.push(...whole(del, add));
    del = "";
    add = "";
  };
  for (const p of parts) {
    if (p.kind === "del") del += p.text;
    else if (p.kind === "add") add += p.text;
    else {
      flush();
      const last = out[out.length - 1];
      if (last?.kind === "same") last.text += p.text;
      else out.push({ ...p });
    }
  }
  flush();
  return out;
}

export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  const a = words(before);
  const b = words(after);
  // 前後の同じ所は先に外す（長い段落の 1 語だけの直しを軽くする）
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const middle: DiffPart[] = [];
  if (x.length * y.length > MAX_CELLS) {
    middle.push(...whole(x.join(""), y.join("")));
  } else {
    // 最長共通部分列（後ろから埋め、前から読む）
    const w = y.length + 1;
    const table = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        table[i * w + j] =
          x[i] === y[j] ? table[(i + 1) * w + j + 1] + x[i].length : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        middle.push({ kind: "same", text: x[i] });
        i++;
        j++;
      } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) middle.push({ kind: "del", text: x[i++] });
      else middle.push({ kind: "add", text: y[j++] });
    }
    while (i < x.length) middle.push({ kind: "del", text: x[i++] });
    while (j < y.length) middle.push({ kind: "add", text: y[j++] });
  }
  const joined = merge([
    { kind: "same", text: a.slice(0, head).join("") },
    ...middle,
    { kind: "same", text: a.slice(a.length - tail).join("") },
  ].filter((p) => p.text !== "") as DiffPart[]);
  // 変わった所に挟まれた 1 文字だけの一致は、変わった側に入れる
  const cleaned = merge(
    joined.flatMap((p, k): DiffPart[] =>
      p.kind === "same" && k > 0 && k < joined.length - 1 && [...p.text.trim()].length <= 1
        ? [{ kind: "del", text: p.text }, { kind: "add", text: p.text }]
        : [p],
    ),
  );
  const kept = cleaned.reduce((n, p) => (p.kind === "same" ? n + p.text.length : n), 0);
  return kept < Math.min(before.length, after.length) * MIN_KEPT_RATIO ? whole(before, after) : cleaned;
}
