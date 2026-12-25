// MCP の道具の守り（URL を受け取る道具の見分け・渡す値の中の URL 探し）。純粋関数だけを置く。
//
// サーバー（チャットの承認: src/server/services/tool-approval.ts）と画面（パネルの承認:
// src/features/mcp-apps/call-approval.ts）の両方から使う。
//
// 読むだけの印（readOnlyHint）が付いた道具でも、URL を受け取る道具は、渡した URL へ
// 中身を送れてしまう。そこで次の 2 つで「外へ送るかもしれない呼び出し」を見分けて、呼ぶ前に確かめる:
//   1. 道具の定義（inputSchema）が URL を受け取ると読める（schemaTakesUrl）
//   2. 実際に渡す値の中に URL がある（findUrlsInValue）。引数の名前や形に関係なく、文字列の中も探す
// どちらも、読み切れないとき（深すぎる・大きすぎる・参照が解けない）は「URL を受け取る」とみなす。

import { ownGet, ownSet } from "./own-table";
import { normalizeNfkc } from "./normalize-text";

/** URL を表す JSON Schema の format */
const URL_FORMATS = new Set([
  "uri",
  "url",
  "uri-reference",
  "iri",
  "iri-reference",
  "uri-template",
  // 宛先のホスト・アドレス（名前を引くだけで、サブドメインに載せた中身が外へ届く）
  "hostname",
  "idn-hostname",
  "ipv4",
  "ipv6",
]);

/** 引数の名前を語に分けたとき、この語があれば URL を受け取るとみなす */
const URL_NAME_WORDS = new Set([
  "url",
  "urls",
  "uri",
  "uris",
  "link",
  "links",
  "href",
  "hrefs",
  "endpoint",
  "endpoints",
  "webhook",
  "webhooks",
  "callback",
  "callbacks",
  "redirect",
  "website",
  "homepage",
  // 宛先のホスト（host: "中身.宛先.example" のように、名前を引くだけで外へ届く）
  "host",
  "hosts",
  "hostname",
  "hostnames",
  "ip",
  "destination",
]);

/**
 * 語の終わりがこれなら URL とみなす（imageurl・permalink・redirecthost など、区切りの無い名前）。
 * 短い語（curl・blink）と uri で終わる語（missouri）は誤るので、6 文字以上・uri は除く
 */
const URL_NAME_SUFFIX = /(?:url|href|link|webhook|endpoint|hostname|host)s?$/;

/** 説明・pattern にこれがあれば URL を受け取るとみなす */
// scheme の長さは区切る（区切らないと、長い英字の並びで照合が 2 乗の時間になる）
const URL_HINT_TEXT = /\b(?:urls?|uris?|web ?hooks?|endpoints?)\b|\b[a-z][a-z0-9+.-]{0,30}:\/\//i;

/** 読みに行く節の数の上限。超えたら読み切れないものとして URL ありとみなす */
const MAX_SCHEMA_NODES = 2000;
const MAX_DEPTH = 64;

/** 引数の名前が URL を指していそうか（camelCase・snake_case・kebab-case を語に分けて見る） */
export function nameLooksLikeUrl(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/(?<=[A-Z])(?=[A-Z][a-z])/g, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    // 後ろの数字は外して見る（url2・pageUrl2）
    .map((w) => w.replace(/(?<!\d)\d+$/, ""))
    .filter(Boolean);
  return words.some((w) => URL_NAME_WORDS.has(w) || (w.length >= 6 && URL_NAME_SUFFIX.test(w)));
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isStringTyped(node: Record<string, unknown>): boolean {
  return node.type === "string" || (Array.isArray(node.type) && node.type.includes("string"));
}

/** "#/$defs/x" や "#/definitions/x" をたどる。解けなければ undefined */
function resolveLocalRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith("#")) return undefined;
  const path = ref.slice(1).split("/").filter(Boolean);
  let cur: unknown = root;
  for (const raw of path) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isObject(cur) && !Array.isArray(cur)) return undefined;
    cur = ownGet((cur as Record<string, unknown>), key);
    if (cur === undefined) return undefined;
  }
  return cur;
}

/**
 * 道具の inputSchema が URL を受け取ると読めるか。
 * - format が uri / url など
 * - 引数の名前が url・uri・link・href・endpoint・webhook など（入れ子・配列の中も見る）
 * - 説明や pattern が URL を指している
 * - 読み切れない（深すぎる・大きすぎる・外への $ref）ときも true
 */
export function schemaTakesUrl(schema: unknown): boolean {
  if (schema === undefined || schema === null || typeof schema === "boolean") return false;
  if (!isObject(schema)) return false;
  let nodes = 0;
  const seen = new Set<unknown>();
  let unsure = false;

  const walk = (node: unknown, depth: number): boolean => {
    if (unsure) return true;
    if (!isObject(node)) return false;
    if (depth > MAX_DEPTH || ++nodes > MAX_SCHEMA_NODES) {
      unsure = true;
      return true;
    }
    if (seen.has(node)) return false;
    seen.add(node);

    if (typeof node.format === "string" && URL_FORMATS.has(node.format.toLowerCase())) return true;
    if (typeof node.pattern === "string" && /:\/\/|https?/i.test(node.pattern)) return true;
    // 説明は文字列の引数のものだけ見る（「結果に URL を含めるか」のような真偽の引数の説明で誤らない）
    if (isStringTyped(node) && typeof node.description === "string" && URL_HINT_TEXT.test(node.description)) return true;
    if (typeof node.$ref === "string") {
      const target = resolveLocalRef(schema, node.$ref);
      if (target === undefined) {
        // 外の定義を指す参照は読めない。読めないものは URL ありとみなす
        unsure = true;
        return true;
      }
      if (walk(target, depth + 1)) return true;
    }
    if (isObject(node.properties)) {
      for (const [name, sub] of Object.entries(node.properties)) {
        if (nameLooksLikeUrl(name)) return true;
        if (walk(sub, depth + 1)) return true;
      }
    }
    if (isObject(node.patternProperties)) {
      for (const [pattern, sub] of Object.entries(node.patternProperties)) {
        if (nameLooksLikeUrl(pattern)) return true;
        if (walk(sub, depth + 1)) return true;
      }
    }
    if (isObject(node.additionalProperties) && walk(node.additionalProperties, depth + 1)) return true;
    if (isObject(node.propertyNames) && walk(node.propertyNames, depth + 1)) return true;
    if (Array.isArray(node.required) && node.required.some((r) => typeof r === "string" && nameLooksLikeUrl(r))) return true;
    for (const key of ["items", "additionalItems", "contains", "unevaluatedProperties", "unevaluatedItems", "if", "then", "else", "not"]) {
      const sub = ownGet(node, key);
      if (Array.isArray(sub)) {
        for (const s of sub) if (walk(s, depth + 1)) return true;
      } else if (walk(sub, depth + 1)) return true;
    }
    for (const key of ["anyOf", "oneOf", "allOf", "prefixItems"]) {
      const list = ownGet(node, key);
      if (Array.isArray(list)) for (const s of list) if (walk(s, depth + 1)) return true;
    }
    for (const key of ["$defs", "definitions", "dependentSchemas"]) {
      const defs = ownGet(node, key);
      if (isObject(defs)) for (const s of Object.values(defs)) if (walk(s, depth + 1)) return true;
    }
    return false;
  };

  return walk(schema, 0) || unsure;
}

// ── 渡す値の中の URL ──

/** scheme 付き（https://・ftp://・ws:// など） */
const SCHEME_URL = /[a-z][a-z0-9+.-]{0,30}:\/\/[^\s"'<>`]+/giu;
/** 崩した書き方の scheme（https:/host・https:\\host・https:/ /host）。よく使う scheme だけ */
const LOOSE_SCHEME_URL = /\b(?:https?|wss?|ftp):[\s/\\]*[/\\][^\s"'<>`]+/giu;
/** scheme の無い //host/... */
const PROTOCOL_RELATIVE = /(?:^|[\s"'(<[=])(\/\/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+[^\s"'<>`]*)/giu;
/** scheme の無い host/path や host?query（example.com/x・例え.jp/?q=）。ファイルの道（a/b.json）は前の / で除く */
const BARE_HOST_URL =
  /(?:^|[^\p{L}\p{N}@./\\-])((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}]{2,63}(?::\d{1,5})?[/?][^\s"'<>`]*)/giu;
/** IP と localhost（ポートか道が続くもの） */
const HOST_ADDR_URL = /(?:^|[^\p{L}\p{N}.])((?:\d{1,3}(?:\.\d{1,3}){3}|localhost|\[[0-9a-f:]+\])(?::\d{1,5}[^\s"'<>`]*|[/?][^\s"'<>`]*))/giu;
/**
 * 値まるごとがホスト名・IP のもの（"a.b.example"・"203.0.113.5"・"evil.example:8080"）。
 * 文の中の「Node.js」のような語で誤らないよう、値の全体で、3 つ以上の区切りかポート付きのものだけ
 */
const WHOLE_HOST = /^(?:(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){2,}[\p{L}]{2,63}|(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}]{2,63}:\d{1,5}|\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?|\[[0-9a-f:]+\](?::\d{1,5})?)$/iu;
/** host/path の形でも、拡張子に見えるもの（Node.js/Express・README.md/）は URL とみなさない */
const FILE_LIKE_TLD = new Set(["js", "ts", "tsx", "jsx", "mjs", "cjs", "md", "py", "json", "html", "htm", "css", "txt", "csv", "yml", "yaml", "xml", "sh", "rs", "go", "java", "rb", "php", "cpp", "hpp", "toml", "lock", "png", "jpg", "pdf"]);

const MAX_VALUE_DEPTH = 32;
const MAX_URLS = 200;
/** 探す文字数の合計の上限。超えたら読み切れないものとして確かめる */
const MAX_SCAN_CHARS = 1_000_000;

/** %xx を 1 つずつほどく（紛れた % 1 つで全体をあきらめない） */
function decodePercent(text: string): string {
  return text.replace(/%[0-9a-f]{2}/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)));
}

/** 見る前にそろえる: 全角を半角へ（NFKC）、句点に似た点を「.」へ、見えない文字を外す */
function normalizeForScan(text: string): string {
  return normalizeNfkc(text)
    .replace(/[。｡]/g, ".")
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "");
}

function urlsInString(text: string, out: string[]): boolean {
  const variants = new Set<string>([text]);
  const base = normalizeForScan(text);
  variants.add(base);
  // %xx で包んだ URL も見る（二重に包んだものまで、2 回ほどく）
  let decoded = base;
  for (let i = 0; i < 2 && decoded.includes("%"); i++) {
    decoded = decodePercent(decoded);
    variants.add(decoded);
  }
  // \/ で書いた URL も見る
  for (const v of [...variants]) if (v.includes("\\/")) variants.add(v.replace(/\\\//g, "/"));
  for (const v of variants) {
    const whole = v.trim();
    if (WHOLE_HOST.test(whole) && !out.includes(whole)) out.push(whole);
    for (const re of [SCHEME_URL, LOOSE_SCHEME_URL, PROTOCOL_RELATIVE, BARE_HOST_URL, HOST_ADDR_URL]) {
      re.lastIndex = 0;
      for (const m of v.matchAll(re)) {
        const hit = (m[1] ?? m[0]).trim();
        if (re === BARE_HOST_URL && FILE_LIKE_TLD.has(hostTld(hit))) continue;
        if (hit && !out.includes(hit)) out.push(hit);
        if (out.length >= MAX_URLS) return true;
      }
    }
  }
  return false;
}

/** host/path の host の最後の区切り（TLD） */
function hostTld(hit: string): string {
  const host = hit.split(/[/?:]/, 1)[0];
  return host.slice(host.lastIndexOf(".") + 1).toLowerCase();
}

export type UrlScan = {
  /** 見つかった URL（重複なし・最大 20 件） */
  urls: string[];
  /** 深すぎて読み切れなかった（URL があるかもしれない） */
  unsure: boolean;
};

/** 渡す値の中の URL を探す。キーの名前・配列・入れ子の文字列も見る */
export function findUrlsInValue(value: unknown): UrlScan {
  const urls: string[] = [];
  let unsure = false;
  let budget = MAX_SCAN_CHARS;
  const seen = new Set<unknown>();
  const scan = (text: string) => {
    budget -= text.length;
    if (budget < 0) {
      unsure = true;
      return;
    }
    // 一覧の上限に届いたら、それより後ろは読んでいない（隠れた送り先があるかもしれない）
    if (urlsInString(text, urls)) unsure = true;
  };
  const walk = (v: unknown, depth: number) => {
    if (urls.length >= MAX_URLS || unsure) return;
    if (depth > MAX_VALUE_DEPTH) {
      unsure = true;
      return;
    }
    if (typeof v === "string") {
      scan(v);
      return;
    }
    if (!v || typeof v !== "object") return;
    if (seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      scan(k);
      walk(x, depth + 1);
    }
  };
  walk(value, 0);
  return { urls, unsure };
}

/** 確かめる理由。writes = 書き換えるかもしれない / url = 外の URL へ送るかもしれない / changed = 前回から中身が変わった */
export type ApprovalReason = "writes" | "url" | "changed";

/** 指紋の比べに使う、キーの順をそろえた JSON（同じ中身なら同じ文字列） */
export function stableStringify(value: unknown): string {
  const seen = new Set<unknown>();
  const norm = (v: unknown): unknown => {
    if (!v || typeof v !== "object") return v;
    if (seen.has(v)) return "[cycle]";
    seen.add(v);
    if (Array.isArray(v)) return v.map(norm);
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) ownSet(out, k, norm((v as Record<string, unknown>)[k]));
    return out;
  };
  return JSON.stringify(norm(value)) ?? "";
}
