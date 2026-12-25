// ノートに残した MCP パネルの「相手」を、接続の名前に頼らず見分ける手掛かり（純ロジック）
//
// ブロックは相手を接続の名前（props の server）で探す。名前は利用者が変えられ、端末ごと・人ごとに違いうる。
// そこで保存時に、相手を見分ける手掛かり（serverHint）も残す:
//   - http・sse: URL（スキーム・ホスト・ポート・パス。資格情報・クエリ・# は除く）
//   - stdio: パッケージ名（npx / uvx などの実行役のとき。版は外す）とその後の引数、それ以外はコマンドの名前と引数
// 手掛かりはそのまま残さず、SHA-256 の先頭 128 ビットにする（URL やパスを文字のまま共有ノートに書かない）。
// 塩は無い（別の端末で同じ値にならないといけない）ので、推しやすい値（公開パッケージ・localhost）は逆引きできる。
//
// 引き当ての決まり（共有ノートのブロックが、利用者の別の接続へ勝手に向かないように）:
//   1. 有効な接続に同じ名前がある → それ
//   2. 名前が無く、手掛かりが一致する有効な接続がちょうど 1 つ → それ（自分のノートだけ。
//      他人のノートでは、手掛かりは選び欄で上に並べるだけにし、利用者が選ぶ）
//   3. それ以外（手掛かりが無い・一致が 0 か 2 つ以上）→ 利用者が選ぶ。自動では選ばない

import type { McpServerEntry } from "../settings/store";
import { ownTable } from "../../lib/own-table";

/** 手掛かりの形の版（作り方を変えたら上げる。違う版どうしは一致させない） */
export const SERVER_HINT_PREFIX = "h1:";

/** 実行役（最初の位置引数がパッケージ名）。拡張子（.cmd・.exe）は外して比べる */
const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx"]);
/** 2 語目でパッケージを実行する形（pnpm dlx・pipx run・npm exec・yarn dlx・bun x） */
const PACKAGE_RUNNER_SUBCOMMANDS: Record<string, string> = ownTable({ pnpm: "dlx", pipx: "run", npm: "exec", yarn: "dlx", bun: "x" });
/** パッケージ名の前に来うる、値を取らないフラグ（これ以外のフラグがあれば見分けない） */
const RUNNER_FLAGS = new Set(["-y", "--yes", "-q", "--quiet"]);

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").trim();
}

function commandName(command: string): string {
  return baseName(command.trim()).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

/** パッケージ指定から版を外す（@scope/name@1.2 → @scope/name、name==1.0 / name@1.0 → name）。名前でなければ "" */
function packageName(spec: string): string {
  let s = spec.trim();
  if (s.startsWith("-")) return "";
  if (s.startsWith("@")) {
    const at = s.indexOf("@", 1);
    if (at > 0) s = s.slice(0, at);
    if (!/^@[\w.-]+\/[\w.-]+$/.test(s)) return "";
  } else {
    s = s.split(/[@=<>~!]/)[0] ?? "";
    // git+https や ./path はパッケージ名として扱わない
    if (!/^[\w.-]+$/.test(s)) return "";
  }
  return s.toLowerCase();
}

/**
 * 接続 1 件 → 相手を見分ける文字列（ハッシュにする前）。見分けられないときは null。
 * 狙った接続に一意に当てられないよう、引数は全部入れる（パッケージの版だけは外す）。
 * 環境変数・ヘッダー・API キー・作業フォルダは入れない（秘密が混ざるうえ、相手の同一性とは関係ない）
 */
export function serverIdentityKey(entry: McpServerEntry): string | null {
  if (entry.type === "remote") {
    let u: URL;
    try {
      u = new URL(entry.url.trim());
    } catch {
      return null;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.replace(/(?<!\/)\/+$/, "");
    // URL は既定のポートを外し、ホストを小文字にする。資格情報・クエリ・# は入れない
    return `url:${u.protocol}//${u.host}${path}`;
  }
  const cmd = commandName(entry.command ?? "");
  if (!cmd) return null;
  const args = (Array.isArray(entry.args) ? entry.args : []).filter((a): a is string => typeof a === "string").map((a) => a.trim());
  let rest: string[] | null = null;
  if (PACKAGE_RUNNERS.has(cmd)) rest = args;
  else if (PACKAGE_RUNNER_SUBCOMMANDS[cmd] && args[0]?.toLowerCase() === PACKAGE_RUNNER_SUBCOMMANDS[cmd]) rest = args.slice(1);
  if (rest) {
    // パッケージ名の前のフラグは -y などだけ許す（--package などの値付きは見分けない）
    let i = 0;
    while (i < rest.length && RUNNER_FLAGS.has(rest[i].toLowerCase())) i++;
    const pkg = packageName(rest[i] ?? "");
    if (!pkg) return null;
    // パッケージのあとの引数（URL・設定など）も入れる。mcp-remote の宛先違いを同じにしない
    return ["pkg", pkg, ...rest.slice(i + 1)].join("\u0000");
  }
  // それ以外（node・python・docker・実行ファイル）: コマンドの名前と引数をそのまま
  return ["cmd", cmd, ...args].join("\u0000");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 接続 1 件 → ブロックに残す手掛かり（"h1:" + 32 桁の 16 進）。見分けられない・計算できないときは "" */
export async function serverHintOf(entry: McpServerEntry | undefined | null): Promise<string> {
  if (!entry) return "";
  const key = serverIdentityKey(entry);
  if (!key) return "";
  try {
    return `${SERVER_HINT_PREFIX}${(await sha256Hex(key)).slice(0, 32)}`;
  } catch {
    // crypto.subtle が使えない場面（安全でない文脈）では、手掛かりなしで残す
    return "";
  }
}

/** 他人のノートから来うる値なので、形を確かめてから使う */
export function isServerHint(v: unknown): v is string {
  return typeof v === "string" && /^h1:[0-9a-f]{32}$/.test(v);
}

/**
 * 引き当ての材料: 有効な接続の名前と、その手掛かり（無ければ ""）。
 * noAuto は確認を省く設定の接続（skipApproval・approvalFreeTools）。持ち込まれたノートの推しやすい手掛かりで
 * 確認なしの道具に届かないよう、手掛かりだけでは自動に選ばない（印を付けて利用者に選ばせる）
 */
export type ServerCandidate = { name: string; hint: string; noAuto?: boolean };

/** 確認を省く設定がある接続か（手掛かりでの自動選択から外す） */
export function skipsApproval(entry: McpServerEntry): boolean {
  return entry.skipApproval === true || (Array.isArray(entry.approvalFreeTools) && entry.approvalFreeTools.length > 0);
}

export type PanelServerResolution =
  /** 名前が一致した（今までどおり） */
  | { kind: "name"; name: string }
  /** 名前は無く、手掛かりがちょうど 1 つに一致した */
  | { kind: "hint"; name: string }
  /** 自動では決めない。candidates から利用者が選ぶ（matched は手掛かりが一致したもの。2 つ以上か 0） */
  | { kind: "choose"; candidates: string[]; matched: string[] }
  /** 有効な接続が 1 つも無い */
  | { kind: "none" };

/** 保存した名前・手掛かりと、今の有効な接続から、パネルを描く接続を決める */
export function resolvePanelServer(
  saved: { name: string; hint?: unknown },
  servers: readonly ServerCandidate[],
  /** 手掛かりの一意な一致で自動に選んでよいか（他人のノートでは false） */
  allowHint = true,
): PanelServerResolution {
  if (servers.some((s) => s.name === saved.name)) return { kind: "name", name: saved.name };
  if (servers.length === 0) return { kind: "none" };
  // 同じ名前の接続が複数あると、サーバー側は先頭の 1 件を使う。名前ごとに先頭の 1 件だけで比べる
  const firsts = servers.filter((s, i) => servers.findIndex((x) => x.name === s.name) === i);
  const names = firsts.map((s) => s.name);
  const hint = isServerHint(saved.hint) ? saved.hint : "";
  const hits = hint ? firsts.filter((s) => s.hint === hint) : [];
  const matched = hits.map((s) => s.name);
  if (allowHint && hits.length === 1 && !hits[0].noAuto) return { kind: "hint", name: hits[0].name };
  // 一致したものを上に並べる（選ぶのは利用者）
  const rest = names.filter((n) => !matched.includes(n));
  return { kind: "choose", candidates: [...matched, ...rest], matched };
}
