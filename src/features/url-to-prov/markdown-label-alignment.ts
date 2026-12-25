// チャットの答え（ラベルの印付き Markdown）を、ノートに入れる前に書庫の名前へ寄せる。
//
// チャットの答えは `## [[label:procedure]] 焼成` の見出しと `[[m]]Fe2O3[[/m]]` などの印で
// 手順・材料・道具・条件・成果物を示す（ai-assistant/label-markers.ts）。論文からの手順化と
// 違って AI は書庫の名前を知らないので、同じ「焼成」が Calcination / 仮焼 / calcining と
// 毎回違う名前で入り、グラフ上で別々の点になる。そこで挿入の直前に、印の中の名前だけを
// 論文と同じ名寄せ（label-alignment.ts の段 1 表記ゆれ＋段 2 同じ概念）に通す。
//
// このファイルは印付き Markdown から名前を集める部分と、寄せ方の表を Markdown に当てる部分
// （どちらも純関数）。名寄せそのものの呼び出しは label-alignment-api.ts。
//
// - コードブロック（``` / ~~~）の中は触らない（印の説明や例を書いていることがある）
// - 置き換えるのは、印の中身全体が寄せ方の表のキーと一致したときだけ（部分一致では変えない）

import type { ProvVocabulary, VocabularyKind } from "./label-vocabulary";
import { unifyHandoffNames, type LabelMapping } from "./label-alignment";
import { ownGet, ownTable } from "../../lib/own-table";
import { linearRegExp, taggedSpanStarts } from "../../lib/linear-scan";

/** 手順の見出し: `## [[label:procedure]] 名前`（step も同じ扱い） */
// 行末の空白はここで分けない（長い空白の行で時間が 2 乗になるため、splitStepName で分ける）
const STEP_HEADING_RE = /^(#{1,6}[ \t]+\[\[label:(?:procedure|step)\]\][ \t　]?)(.*)$/gm;
/** 行末の空白・タブ。連なりの頭からだけ始める */
const TRAILING_BLANK_RE = /(?<![ \t])[ \t]+$/;
/** インラインの印: `[[m]]…[[/m]]` など（label-markers.ts の INLINE_SPAN_RE と同じ形） */
const INLINE_SPAN_RE = linearRegExp(/\[\[(m|t|a|o)\]\]([\s\S]*?)\[\[\/\1\]\]/g, taggedSpanStarts("mtao"));
/** コードブロックの開始の行（リストの中で字下げされたものも含む） */
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})/;
/** コードブロックの終わりの行（言語名などは付かない） */
const FENCE_CLOSE_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

const SPAN_KIND: Record<string, "material" | "tool" | "output" | null> = ownTable({
  m: "material",
  t: "tool",
  o: "output",
  a: null,
});

function norm(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 見出しの残りを、名前と行末の空白に分ける */
function splitStepName(rest: string): { name: string; tail: string } {
  const at = rest.search(TRAILING_BLANK_RE);
  return at < 0 ? { name: rest, tail: "" } : { name: rest.slice(0, at), tail: rest.slice(at) };
}

/** 手順の見出しとして寄せてよい名前か。印や見出しのアンカー（{#id}）を含むものは触らない */
function plainStepName(name: string): boolean {
  // アンカーは開きと閉じの位置で見る（AI の返した名前に開きが並んでも固まらない）
  const anchor = name.indexOf("{#");
  return !name.includes("[[") && !(anchor >= 0 && name.includes("}", anchor + 2));
}

/** `rpm: 300` → { key, rest }（label-alignment.ts の splitAttribute と同じ規則） */
function splitAttribute(text: string): { key: string; rest: string } | null {
  const m = text.match(/^([^:：]{1,24})([:：]\s*.+)$/s);
  if (!m) return null;
  return { key: m[1].trim(), rest: m[2] };
}

/**
 * Markdown をコードブロックの外側と内側に分け、外側だけに fn を当てて戻す。
 * 閉じられていないコードブロックは末尾まで内側とみなす。
 */
function mapOutsideCode(markdown: string, fn: (text: string) => string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let buf: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (buf.length > 0) out.push(fn(buf.join("\n")));
    buf = [];
  };
  for (const line of lines) {
    if (fence === null) {
      const m = line.match(FENCE_OPEN_RE);
      if (m) {
        flush();
        fence = m[1];
        out.push(line);
      } else {
        buf.push(line);
      }
    } else {
      out.push(line);
      // 開きと同じ文字で、同じ長さ以上なら閉じ
      const m = line.match(FENCE_CLOSE_RE);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
    }
  }
  flush();
  return out.join("\n");
}

/** 印付き Markdown に何か印があるか（無ければ名寄せは要らない） */
export function hasLabelMarkers(markdown: string): boolean {
  let found = false;
  mapOutsideCode(markdown, (text) => {
    STEP_HEADING_RE.lastIndex = 0;
    INLINE_SPAN_RE.lastIndex = 0;
    if (STEP_HEADING_RE.test(text) || INLINE_SPAN_RE.test(text)) found = true;
    return text;
  });
  STEP_HEADING_RE.lastIndex = 0;
  INLINE_SPAN_RE.lastIndex = 0;
  return found;
}

/** 印付き Markdown に現れる名前を種類ごとに集める（出現順・重複なし） */
export function collectMarkdownLabels(markdown: string): ProvVocabulary {
  const out: ProvVocabulary = { step: [], material: [], tool: [], output: [], attributeKey: [] };
  const seen: Record<VocabularyKind, Set<string>> = {
    step: new Set(),
    material: new Set(),
    tool: new Set(),
    output: new Set(),
    attributeKey: new Set(),
  };
  const push = (kind: VocabularyKind, raw: string) => {
    const s = norm(raw);
    if (!s || seen[kind].has(s)) return;
    seen[kind].add(s);
    out[kind].push(s);
  };
  mapOutsideCode(markdown, (text) => {
    for (const m of text.matchAll(STEP_HEADING_RE)) {
      const { name } = splitStepName(m[2]);
      if (plainStepName(name)) push("step", name);
    }
    for (const m of text.matchAll(INLINE_SPAN_RE)) {
      const kind = SPAN_KIND[m[1]];
      if (kind) push(kind, m[2]);
      else {
        const a = splitAttribute(norm(m[2]));
        if (a) push("attributeKey", a.key);
      }
    }
    return text;
  });
  return out;
}

/**
 * 寄せ方の表を印付き Markdown に当てる。
 * - 手順の見出しは、見出しの文字列全体が一致したときだけ置き換える
 * - material / tool / output の印は、印の中身全体が一致したときだけ置き換える
 * - attribute の印はキーの部分だけ置き換え、値はそのまま残す
 * 受け渡しの名前（ある手順の成果物＝次の手順の材料）は、両方を同じ寄せ先にそろえる。
 */
export function applyLabelMappingToMarkdown(markdown: string, rawMapping: LabelMapping): string {
  const mapping = unifyHandoffNames(collectMarkdownLabels(markdown), rawMapping);
  const map = (kind: VocabularyKind, s: string): string | null => {
    const key = norm(s);
    const hit = ownGet(mapping[kind], key);
    return hit && hit !== key ? hit : null;
  };
  return mapOutsideCode(markdown, (text) =>
    text
      .replace(STEP_HEADING_RE, (whole, head: string, rest: string) => {
        const { name, tail } = splitStepName(rest);
        const to = plainStepName(name) ? map("step", name) : null;
        return to ? `${head}${to}${tail}` : whole;
      })
      .replace(INLINE_SPAN_RE, (whole, tag: string, inner: string) => {
        const kind = SPAN_KIND[tag];
        if (kind) {
          const to = map(kind, inner);
          return to ? `[[${tag}]]${to}[[/${tag}]]` : whole;
        }
        const a = splitAttribute(norm(inner));
        const to = a ? map("attributeKey", a.key) : null;
        return a && to ? `[[${tag}]]${to}${a.rest}[[/${tag}]]` : whole;
      }),
  );
}
