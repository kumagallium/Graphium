// 「いま使っている版にセキュリティの修正が未適用か」の判定（純粋な関数のみ）
//
// latest.json は署名されていない（署名は更新ファイルだけ）。そのため `security` は
// 信用しない入力として扱う。ここで使うのは、厳密に検査した版番号と既知の
// プラットフォーム名の一致だけ。文字列を画面に出さず、URL も受け取らない
// （リンク先はアプリに固定で持つ）。壊れた入力は黙って「無し」にする。

import { MANUAL_BASE_URL } from "../features/app-help/manual-url";

/** latest.json の security 配列の 1 項目（検査済みの形） */
export type SecurityEntry = { fixedIn: string; platforms?: string[] };

/** 配布しているプラットフォーム（latest.json の platforms のキーと同じ） */
const KNOWN_TARGETS = ["darwin-aarch64", "windows-x86_64"] as const;

/** 先頭から見る項目数の上限 */
const MAX_ENTRIES = 200;

const STRICT_VERSION = /^\d+\.\d+\.\d+$/;

/** `x.y.z` だけの版番号か（前後の文字・プレリリース表記を認めない） */
export function isStrictVersion(v: string): boolean {
  return STRICT_VERSION.test(v);
}

/**
 * `x.y.z` を比較する。a が b より新しければ正、古ければ負、同じなら 0。
 * リリースは tagpr が振る 3 桁のみなのでプレリリース表記は考慮しない。
 * 解釈できない入力は 0（＝更新なし扱い）にして、誤った更新案内を出さない。
 * （updater.ts から re-export している。循環 import を避けるためここに置く）
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** latest.json の `security` を検査して取り出す。壊れた入力は捨てる（例外は投げない） */
export function parseSecurityEntries(raw: unknown): SecurityEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: SecurityEntry[] = [];
  for (const item of raw.slice(0, MAX_ENTRIES)) {
    if (typeof item !== "object" || item === null) continue;
    const { fixedIn, platforms } = item as { fixedIn?: unknown; platforms?: unknown };
    if (typeof fixedIn !== "string" || !STRICT_VERSION.test(fixedIn)) continue;
    if (platforms === undefined) {
      result.push({ fixedIn });
      continue;
    }
    // platforms が不正な形、または既知の値が残らない項目は、
    // 「全プラットフォーム扱い」に化けさせないため項目ごと捨てる
    if (!Array.isArray(platforms)) continue;
    const known = platforms.filter(
      (p): p is string =>
        typeof p === "string" && (KNOWN_TARGETS as readonly string[]).includes(p),
    );
    if (known.length === 0) continue;
    result.push({ fixedIn, platforms: known });
  }
  return result;
}

/** 配布ターゲット名。配布は macOS(aarch64) と Windows(x64) のみ。それ以外は null */
export function currentUpdaterTarget(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent ?? "";
  if (/Windows/i.test(ua)) return "windows-x86_64";
  if (/Macintosh|Mac OS X/i.test(ua)) return "darwin-aarch64";
  return null;
}

/**
 * 勧めている更新が、いまの版に未適用のセキュリティ修正を含むか。
 * fixedIn が「いまの版より新しく、勧めている版以下」の項目が 1 つでもあれば true。
 */
export function isSecurityUpdate(
  entries: SecurityEntry[],
  currentVersion: string,
  offeredVersion: string,
  target: string | null,
): boolean {
  // 版の文字列が厳密な x.y.z でなければ判定しない（compareVersions は先頭一致で
  // 読むので、後ろに文字を足した版でも通ってしまう）
  if (!isStrictVersion(currentVersion) || !isStrictVersion(offeredVersion)) return false;
  return entries.some((e) => {
    if (compareVersions(currentVersion, e.fixedIn) >= 0) return false;
    if (compareVersions(e.fixedIn, offeredVersion) > 0) return false;
    if (e.platforms === undefined) return true;
    return target !== null && e.platforms.includes(target);
  });
}

/** 「アップデートとセキュリティ」の説明ページ（固定 URL。latest.json からは受け取らない） */
export function securityUpdatesManualUrl(locale: string): string {
  return `${MANUAL_BASE_URL}${locale === "ja" ? "ja/" : ""}security#security-updates`;
}
