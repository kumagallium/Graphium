// MCP Apps の画面が、自分のサーバーのリソースを読む（resources/read）ときの決まり（純粋関数。通信・画面は持たない）
//   - `ui://` で始まるものだけ確認なしで読める（画面の部品）。`ui:` だけなど、それ以外は聞く
//   - それ以外のスキーム（file: や、サーバーが決めた独自のスキーム）は手元のファイルに当たりうるので、
//     枠ごとに、読む先ごとに利用者へ聞く
//   - 「読む先」の鍵は URI 全体。緩めるのは、末尾の数字だけのセグメント（バイト位置・長さ）が続く部分を落とすときだけ
//   - 1 回の読み出しの大きさ・件数に上限を置く

/** 1 回の resources/read で返してよい大きさ（テキストは UTF-8 のバイト数、blob は base64 の文字数）の合計 */
export const RESOURCE_READ_MAX_BYTES = 20 * 1024 * 1024;

/** 1 回の resources/read で返してよい contents の件数 */
export const RESOURCE_READ_MAX_CONTENTS = 100;

/** resources/list で返す件数の上限（巨大な一覧で画面を重くしない。超えた分は落とす） */
export const RESOURCE_LIST_MAX = 500;

/** URI の長さの上限 */
export const RESOURCE_URI_MAX_CHARS = 2048;

/** 一覧の項目ごとの文字数の上限 */
export const RESOURCE_LIST_LIMITS = { uri: 2048, name: 200, title: 200, mimeType: 200, description: 1000, cursor: 2048 } as const;

/** 1 つの枠で、利用者に聞く回数の上限（超えたら以後は聞かずに断る） */
export const RESOURCE_ASK_MAX_PER_FRAME = 3;

export type ResourceReadDecision =
  /** 確認なしで読める（ui://） */
  | { kind: "free" }
  /** 利用者に聞く。key は「同じ読む先」の印、uri は実際に要求された URI（そのまま） */
  | { kind: "ask"; key: string; uri: string };

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** 読もうとしている URI を、確認なし／確認ありに分ける。スキームの無い URI は null（読ませない） */
export function classifyResourceRead(uri: string): ResourceReadDecision | null {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > RESOURCE_URI_MAX_CHARS) return null;
  const m = SCHEME.exec(uri);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (uri.slice(0, 5).toLowerCase() === "ui://") return { kind: "free" };
  return { kind: "ask", key: resourceReadKey(uri, scheme, m[0].length), uri };
}

function resourceReadKey(uri: string, scheme: string, schemeLen: number): string {
  const rest = uri.slice(schemeLen);
  if (scheme === "file") {
    // file://localhost/… と file:///… は同じ場所。常に URI 全体（数字の末尾も落とさない）
    return `file:${/^\/\/localhost(?=\/|$)/i.test(rest) ? rest.replace(/^\/\/localhost/i, "//") : rest}`;
  }
  const prefix = rest.startsWith("//") ? "//" : "";
  const body = rest.slice(prefix.length);
  // 末尾の「/数字」の連なり（範囲の開始・長さ）だけを落とす。落として空になるなら落とさない
  const trimmed = body.replace(/(?:\/\d+)+$/, "");
  return `${scheme}:${prefix}${trimmed === "" ? body : trimmed}`;
}

/**
 * 利用者に見せる形にする: 制御文字・双方向制御文字・ゼロ幅文字などを `\u{…}` に置き換える
 * （見た目を偽装して別の場所に見せられないように。復号はしない）
 */
export function visibleUri(uri: string): string {
  return uri.replace(
    /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}]/gu,
    // ふつうの半角スペースだけはそのまま見せる
    (ch) => (ch === " " ? ch : `\\u{${ch.codePointAt(0)!.toString(16).toUpperCase()}}`),
  );
}

type ContentLike = { text?: unknown; blob?: unknown };

/** resources/read の contents の大きさ（テキストは UTF-8 のバイト数、blob は base64 の文字数）の合計 */
export function resourceContentsSize(contents: readonly ContentLike[]): number {
  let total = 0;
  for (const c of contents) {
    if (typeof c?.text === "string") total += new TextEncoder().encode(c.text).length;
    if (typeof c?.blob === "string") total += c.blob.length;
  }
  return total;
}

/** read の結果の中身を、uri・mimeType・text・blob だけに絞る（_meta など余計なものは画面へ渡さない） */
export function pickReadContents(contents: readonly unknown[]): Array<{ uri?: string; mimeType?: string; text?: string; blob?: string }> {
  const out: Array<{ uri?: string; mimeType?: string; text?: string; blob?: string }> = [];
  for (const c of contents) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    out.push({
      ...(typeof o.uri === "string" ? { uri: o.uri.slice(0, RESOURCE_URI_MAX_CHARS) } : {}),
      ...(typeof o.mimeType === "string" ? { mimeType: o.mimeType.slice(0, RESOURCE_LIST_LIMITS.mimeType) } : {}),
      ...(typeof o.text === "string" ? { text: o.text } : {}),
      ...(typeof o.blob === "string" ? { blob: o.blob } : {}),
    });
  }
  return out;
}

/** 一覧の 1 項目を、uri・name・title・mimeType・description だけにして文字数を切る。uri か name が無ければ null */
export function pickListedResource(r: unknown): Record<string, string> | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.uri !== "string" || typeof o.name !== "string") return null;
  const L = RESOURCE_LIST_LIMITS;
  return {
    uri: o.uri.slice(0, L.uri),
    name: o.name.slice(0, L.name),
    ...(typeof o.title === "string" ? { title: o.title.slice(0, L.title) } : {}),
    ...(typeof o.mimeType === "string" ? { mimeType: o.mimeType.slice(0, L.mimeType) } : {}),
    ...(typeof o.description === "string" ? { description: o.description.slice(0, L.description) } : {}),
  };
}

/** 長い文字列を、先頭 head 文字と末尾 tail 文字だけにして間を「…」にする（短ければそのまま） */
export function shortenMiddle(s: string, head: number, tail: number): string {
  return s.length <= head + tail ? s : `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}
