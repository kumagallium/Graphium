// ノートに残した MCP パネルの「相手」を、接続の名前に頼らず見分ける手掛かり（純ロジック）
//
// ブロックは相手を接続の名前（props の server）で探す。名前は利用者が変えられ、端末ごと・人ごとに違いうる。
// そこで保存時に、相手を見分ける手掛かり（serverHint）も残す:
//   - http・sse: URL（スキーム・ホスト・ポート・パス。資格情報・クエリ・# は除く）
//   - stdio: パッケージ名（npx / uvx などの実行役のとき）か、スクリプト・実行ファイルの名前
// 手掛かりはそのまま残さず、SHA-256 の先頭 128 ビットにする（共有ノートに社内の URL や手元のパスを書かない）。
//
// 引き当ての決まり（共有ノートのブロックが、利用者の別の接続へ勝手に向かないように）:
//   1. 有効な接続に同じ名前がある → それ
//   2. 名前が無く、手掛かりが一致する有効な接続がちょうど 1 つ → それ
//   3. それ以外（手掛かりが無い・一致が 0 か 2 つ以上）→ 利用者が選ぶ。自動では選ばない

import type { McpServerEntry } from "../settings/store";

/** 手掛かりの形の版（作り方を変えたら上げる。違う版どうしは一致させない） */
export const SERVER_HINT_PREFIX = "h1:";

/** 実行役（引数の最初の語がパッケージ名）。拡張子（.cmd・.exe）は外して比べる */
const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx", "pipx", "pnpm", "npm", "yarn", "bun", "uv"]);
/** 実行役のあとに来る、パッケージ名ではない語（pnpm dlx・npm exec・uv tool run・pipx run など） */
const RUNNER_SUBCOMMANDS = new Set(["dlx", "exec", "x", "run", "tool"]);
/** 最初の引数がスクリプトのパスになる処理系 */
const SCRIPT_RUNNERS = new Set(["node", "python", "python3", "deno", "tsx", "ts-node"]);

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return (parts[parts.length - 1] ?? "").trim();
}

function commandName(command: string): string {
  return baseName(command.trim()).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

/** パッケージ指定から版を外す（@scope/name@1.2 → @scope/name、name==1.0 / name@1.0 → name） */
function packageName(spec: string): string {
  let s = spec.trim();
  if (s.startsWith("@")) {
    const at = s.indexOf("@", 1);
    if (at > 0) s = s.slice(0, at);
  } else {
    s = s.split(/[@=<>~!]/)[0] ?? "";
    // git+https や ./path はパッケージ名として扱わない（パスの名前だけにする）
    if (s.includes("/") || s.includes("\\") || s.includes(":")) return "";
  }
  return s.toLowerCase();
}

function firstPositional(args: readonly string[], skip: ReadonlySet<string> = new Set()): string {
  for (const a of args) {
    if (typeof a !== "string") continue;
    const v = a.trim();
    if (!v || v.startsWith("-") || skip.has(v.toLowerCase())) continue;
    return v;
  }
  return "";
}

/**
 * 接続 1 件 → 相手を見分ける文字列（ハッシュにする前）。見分けられないときは null。
 * 環境変数・ヘッダー・API キーは入れない（秘密が混ざるうえ、相手の同一性とは関係ない）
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
    const path = u.pathname.replace(/\/+$/, "");
    // URL は既定のポートを外し、ホストを小文字にする。資格情報・クエリ・# は入れない
    return `url:${u.protocol}//${u.host}${path}`;
  }
  const cmd = commandName(entry.command ?? "");
  if (!cmd) return null;
  const args = Array.isArray(entry.args) ? entry.args : [];
  if (PACKAGE_RUNNERS.has(cmd)) {
    const pkg = packageName(firstPositional(args, RUNNER_SUBCOMMANDS));
    return pkg ? `pkg:${pkg}` : null;
  }
  if (SCRIPT_RUNNERS.has(cmd)) {
    const script = baseName(firstPositional(args)).toLowerCase();
    return script ? `script:${script}` : null;
  }
  return `bin:${cmd}`;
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

/** 引き当ての材料: 有効な接続の名前と、その手掛かり（無ければ ""） */
export type ServerCandidate = { name: string; hint: string };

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
): PanelServerResolution {
  if (servers.some((s) => s.name === saved.name)) return { kind: "name", name: saved.name };
  if (servers.length === 0) return { kind: "none" };
  const hint = isServerHint(saved.hint) ? saved.hint : "";
  const matched = hint ? servers.filter((s) => s.hint === hint).map((s) => s.name) : [];
  if (matched.length === 1) return { kind: "hint", name: matched[0] };
  // 一致したものを上に並べる（選ぶのは利用者）
  const rest = servers.map((s) => s.name).filter((n) => !matched.includes(n));
  return { kind: "choose", candidates: [...matched, ...rest], matched };
}
