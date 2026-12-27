// パネルからの道具の呼び出しに、チャットと同じ承認の決まりを当てる（純粋関数。画面・通信は持たない）
//
// サーバー側の approvalReasons（src/server/services/tool-approval.ts）と同じ規則:
//   - writes: 書き換えるかもしれない道具
//       - 利用者が「今後確認しない」と決めたサーバー（skipApproval）の道具は確認しない
//       - 「確認なしの道具の一覧」（approvalFreeTools）を持つサーバーは、一覧にある名前だけ確認しない
//       - それ以外は readOnlyHint が true の道具だけ確認しない（印の無い道具は書き換えるとみなす）
//   - url: URL を受け取る道具か、渡す値に URL がある。上の免除に関係なく確認する
//   - changed: 前回確かめたときから中身が変わった道具（端末の記録と比べる）
// 免除は名前で照合するので、同名のサーバーが複数あるときは免除を付けない。
// 画面だけが使う道具が同じ URL を繰り返し渡すときは、同じ枠の中では 1 回の確認で済ませる（sessionKey）。

import { findUrlsInValue, type ApprovalReason } from "../../lib/mcp-tool-guard";
import { ownGet } from "../../lib/own-table";

/** 設定に登録された MCP サーバーのうち、承認の判定に使う部分 */
export type ApprovalServerSetting = { name: string; skipApproval?: boolean; approvalFreeTools?: readonly string[] };

/** /api/mcp-apps/resource が返す、そのサーバーの道具の注釈 */
export type PanelToolMeta = {
  name: string;
  title?: string;
  readOnly?: boolean;
  visibility?: ("model" | "app")[];
  takesUrl?: boolean;
  fingerprint?: string;
};

/**
 * 端末に記録した、確かめ済みの指紋を引く（tool-fingerprints.ts の knownToolFingerprint）。
 * undefined は記録の無いサーバー（比べない）、null は増えたばかりで確かめていない道具
 */
export type KnownFingerprintLookup = (server: string, tool: string) => string | null | undefined;

/** 書き換えの確認が要るか（「今後確認しない」・確認なしの道具の一覧・readOnlyHint を見る） */
function needsWriteApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  meta: PanelToolMeta | undefined,
): boolean {
  const same = servers.filter((s) => s.name === serverName);
  if (same.length === 1) {
    const setting = same[0];
    if (setting.skipApproval) return false;
    if (setting.approvalFreeTools && setting.approvalFreeTools.length > 0) {
      return !setting.approvalFreeTools.includes(toolName);
    }
  }
  // 道具の注釈が分からないときは、書き換えるかもしれないものとして確認する
  return meta?.readOnly !== true;
}

/** パネルが呼ぼうとしている道具を確かめる理由（空なら確かめずに呼ぶ）と、渡す値の中の URL */
export function panelToolApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  tools: readonly PanelToolMeta[] | undefined,
  args: unknown,
  known?: KnownFingerprintLookup,
): { reasons: ApprovalReason[]; urls: string[]; fingerprint?: string; sessionKey?: string } {
  const meta = tools?.find((t) => t.name === toolName);
  const reasons: ApprovalReason[] = [];
  if (needsWriteApproval(servers, serverName, toolName, meta)) reasons.push("writes");
  const scan = findUrlsInValue(args);
  if (meta?.takesUrl || scan.urls.length > 0 || scan.unsure) reasons.push("url");
  if (known && meta?.fingerprint) {
    const before = known(serverName, toolName);
    if (before !== undefined && before !== meta.fingerprint) reasons.push("changed");
  }
  const sessionKey = panelSessionKey(serverName, toolName, meta, reasons, scan, args);
  return {
    reasons,
    urls: scan.urls,
    ...(meta?.fingerprint ? { fingerprint: meta.fingerprint } : {}),
    ...(sessionKey ? { sessionKey } : {}),
  };
}

/**
 * 同じ枠の中で一度許した呼び出しを、もう一度聞かずに通すための鍵（無ければ毎回聞く）。
 *
 * 画面だけが使う道具（visibility が "app" だけ。モデルからは呼べない）が、同じ URL を何度も渡すときに限る。
 * PDF を小分けに読む道具のように、画面の中の配管として同じ宛先を繰り返し呼ぶ形を、1 回の確認で済ませる。
 * - 鍵には引数の値をそのまま入れる。違ってよいのは、読む位置・長さを表す名前（RANGE_KEYS）の、
 *   0 以上の整数だけ（読む位置だけが違う呼び出しを同じとみなす。宛先・パス・送る中身・真偽値・
 *   ほかの数値が 1 つでも違えばまた聞く）
 * - URL が 1 つも見つからない呼び出し・走査しきれなかった呼び出しは覚えない
 * - モデルからも呼べる道具は覚えない
 * - 鍵には理由も入れる（中身が変わった道具など、理由が増えたらまた聞く）
 * 覚えるのは呼び出し側（枠ごと）で、枠を作り直せば消える。保存はしない。
 */
function panelSessionKey(
  serverName: string,
  toolName: string,
  meta: PanelToolMeta | undefined,
  reasons: readonly ApprovalReason[],
  scan: { urls: readonly string[]; unsure: boolean },
  args: unknown,
): string | undefined {
  const appOnly = isPanelOnlyTool(meta);
  if (!appOnly || scan.unsure || scan.urls.length === 0) return undefined;
  const shape = argsShape(args, new Set());
  if (shape === undefined) return undefined;
  return JSON.stringify([serverName, toolName, shape, [...reasons].sort()]);
}

/** 値が違っても同じ鍵にしてよい、読む位置・長さを表す引数の名前（0 以上の整数のときだけ） */
const RANGE_KEYS = new Set(["offset", "length", "byteCount", "start", "end", "page", "limit"]);

/** 変化を見張る呼び出しで毎回進む番号・時刻の名前（「開いている間は聞かない」の鍵だけで、整数なら負でも同じ形にする） */
const POLL_KEYS = new Set(["since", "cursor", "after", "seq", "ts", "version", "revision"]);

/**
 * 引数を、鍵に使う形にする。オブジェクトのキーは並べ替え、値はそのまま入れる。
 * 例外は RANGE_KEYS の名前に付いた 0 以上の整数で、値を捨てて「範囲の数」とだけ書く。
 * 循環や関数など JSON で表せない値があれば undefined（覚えない）
 */
function argsShape(value: unknown, seen: Set<unknown>, key?: string, poll = false): unknown {
  // 値の種類を印で包み、文字列の "5" と数値の 5 などが同じ形にならないようにする
  if (value === null) return ["null"];
  if (typeof value === "string") return ["s", value];
  if (typeof value === "number") {
    if (key !== undefined && RANGE_KEYS.has(key) && Number.isSafeInteger(value) && value >= 0) return ["range"];
    // 「開いている間は聞かない」の鍵だけ: 変化を見張る呼び出しの番号・時刻（負を含む安全な整数）も同じとみなす
    if (poll && key !== undefined && POLL_KEYS.has(key) && Number.isSafeInteger(value)) return ["range"];
    return Number.isFinite(value) ? ["n", value] : undefined;
  }
  if (typeof value === "boolean") return ["b", value];
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  let out: unknown;
  if (Array.isArray(value)) {
    const items = value.map((v) => argsShape(v, seen, undefined, poll));
    out = items.some((v) => v === undefined) ? undefined : ["a", items];
  } else {
    const entries: [string, unknown][] = [];
    for (const k of Object.keys(value).sort()) {
      const v = argsShape((value as Record<string, unknown>)[k], seen, k, poll);
      if (v === undefined) {
        seen.delete(value);
        return undefined;
      }
      entries.push([k, v]);
    }
    out = ["o", entries];
  }
  seen.delete(value);
  return out;
}

/** パネルが呼ぼうとしている道具に、実行前の確認が要るか（panelToolApproval の理由が 1 つ以上） */
export function panelToolNeedsApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  tools: readonly PanelToolMeta[] | undefined,
  args?: unknown,
  known?: KnownFingerprintLookup,
): boolean {
  return panelToolApproval(servers, serverName, toolName, tools, args, known).reasons.length > 0;
}

/** 画面専用の道具か（visibility が "app" だけ。モデルからは呼べない配管）。未指定・"model" を含むものは false */
export function isPanelOnlyTool(meta: Pick<PanelToolMeta, "visibility"> | undefined): boolean {
  return !!meta?.visibility && meta.visibility.length > 0 && meta.visibility.every((v) => v === "app");
}

/** 確認の理由が書き換えだけか（理由の省略も書き換え）。URL・中身の変化が混ざれば false */
export function onlyWritesReason(reasons: readonly ApprovalReason[] | undefined): boolean {
  const r = reasons && reasons.length > 0 ? reasons : ["writes" as const];
  return r.every((x) => x === "writes");
}

/**
 * 承認ダイアログで「この画面を開いている間は聞かない」を出して効かせてよいか（画面からの呼び出しのときだけ使う）。
 * 画面専用の道具（panelOnly）で、確認の理由が書き換えだけのときに true。
 * モデルからも呼べる道具は、対象を選ぶ値（版・位置）を動かせるので出さない。
 * URL を受け取る道具・中身が変わった道具は、宛先や中身が変わりうるので出さない
 */
export function canApproveWhileOpen(reasons: readonly ApprovalReason[] | undefined, panelOnly: boolean): boolean {
  return panelOnly && onlyWritesReason(reasons);
}

/**
 * 「開いている間は聞かない」の記録の鍵: サーバー × 道具名 × 引数の形。
 * 文字列・真偽値・キーの集合は完全一致。数値で違ってよいのは RANGE_KEYS（0 以上の整数）と
 * POLL_KEYS（安全な整数。負でもよい）だけで、それ以外の数値は値ごとに別の鍵になる。
 * 形を作れない引数（循環など）は undefined（覚えない）
 */
export function whileOpenKey(serverName: string, toolName: string, args: unknown): string | undefined {
  const shape = argsShape(args, new Set(), undefined, true);
  return shape === undefined ? undefined : JSON.stringify([serverName, toolName, shape]);
}

/** 進む印: 承認時の値以上の安全な整数なら通る（小さくなる＝範囲を広げる・戻る方向は聞き直す） */
const ADVANCE_KEYS = new Set(["since", "after", "cursor", "seq", "ts", "version", "revision"]);
/** 位置: 0 以上の安全な整数なら通る */
const POSITION_KEYS = new Set(["offset", "start", "page"]);
/** 量: 承認時の値以下の 0 以上の安全な整数なら通る（増やして広げるのは聞き直す） */
const AMOUNT_KEYS = new Set(["limit", "length", "end", "byteCount"]);

/** JSON 風の値が完全に等しいか（入れ子の数値も ===。深さの上限で打ち切って等しくないとみなす） */
function deepEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i], depth + 1));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1));
}

/** 承認時のトップレベルの値 a に対して、今回の値 b が「同じ内容」の範囲か（キーの名前で数値の許し方が違う） */
function topValueWithin(key: string, a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number" && Number.isSafeInteger(a) && Number.isSafeInteger(b)) {
    if (ADVANCE_KEYS.has(key)) return b >= a;
    if (POSITION_KEYS.has(key)) return a >= 0 && b >= 0;
    if (AMOUNT_KEYS.has(key)) return a >= 0 && b >= 0 && b <= a;
  }
  return deepEqual(a, b);
}

/**
 * 今回の引数が、承認したときの引数と「同じ内容」か。
 * 文字列・真偽値・キーの集合・入れ子の値（入れ子の数値も）は完全一致。違ってよいのはトップレベルの数値だけで、
 *   進む印（ADVANCE_KEYS）は承認時以上、位置（POSITION_KEYS）は 0 以上、量（AMOUNT_KEYS）は承認時以下。
 * それ以外の数値・小数・安全でない整数は完全一致（違えば聞き直す）
 */
export function callWithinApproved(approvedArgs: unknown, args: unknown): boolean {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObj(approvedArgs) || !isObj(args)) return deepEqual(approvedArgs, args);
  const ka = Object.keys(approvedArgs);
  if (ka.length !== Object.keys(args).length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(args, k) && topValueWithin(k, ownGet(approvedArgs, k), args[k]));
}

/**
 * 同じ枠の中で、利用者が「開いている間は聞かない」と選んだ呼び出しの範囲か。
 * approved は鍵（whileOpenKey）→ 承認したときの引数。理由が書き換えだけのときに限る
 * （あとから url・changed が混ざったら、また聞く）。覚えるのは呼び出し側（枠ごと）。枠を作り直せば消え、保存しない
 */
export function isApprovedWhileOpen(
  approved: ReadonlyMap<string, unknown>,
  serverName: string,
  toolName: string,
  reasons: readonly ApprovalReason[],
  args: unknown,
  panelOnly: boolean,
): boolean {
  if (reasons.length === 0 || !canApproveWhileOpen(reasons, panelOnly)) return false;
  const key = whileOpenKey(serverName, toolName, args);
  return key !== undefined && approved.has(key) && callWithinApproved(approved.get(key), args);
}
