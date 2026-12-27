// 厳選の接続先（外部ツールの MCP サーバー）。事実だけを持つ。表示は McpConnectView
//
// 方針:
// - データの置き場は catalog.json の 1 か所だけ
// - 載せるのは Graphium が URL と認証の方式を確かめたものだけ。公式レジストリに
//   リモート URL が載っていないもの（Tavily は npm パッケージだけが載っている）も、ここなら
//   キーを貼るだけで繋がる形で出せる
// - 公式レジストリの結果と同じ ConnectOption にそろえ、キーの画面は 1 つで済ませる

import type { McpTransport } from "../store";
import type { ConnectOption } from "./registry";
import data from "./catalog.json";

export type CuratedText = { what: string; free: string };

export type CuratedServer = {
  id: string;
  name: string;
  /** 登録名（道具の名前空間） */
  serverName: string;
  /** 公開元（画面に出す） */
  publisher: string;
  url: string;
  transport: McpTransport;
  /** 貼ってもらうキー。header が Authorization なら Bearer で送る */
  key: { header: string; placeholder?: string };
  /** キーを作るページ */
  signupUrl: string;
  /**
   * キーを確かめる URL（任意）。握手はキーが違っても通る接続先があるので（Tavily は
   * 検索を呼んだときに初めて断る）、登録前にここへ Bearer で GET して 401/403 なら止める。
   * クレジットを使わず、ブラウザから呼べる（CORS を返す）ものに限る
   */
  keyCheckUrl?: string;
  /**
   * 確認なしで動かしてよいと確かめた道具の名前（検索だけ）。登録時にこの一覧で入れる。
   * Tavily は道具に readOnlyHint を付けていないので、これが無いと検索のたびに確認が出る。
   * 一覧に無い道具（extract・crawl など URL を取りに行くもの）は確認を出す
   */
  approvalFreeTools?: string[];
  /** 最後に確かめた日（YYYY-MM-DD） */
  checkedAt: string;
  text: { en: CuratedText; ja: CuratedText };
};

export const CURATED_SERVERS: readonly CuratedServer[] = data.servers as CuratedServer[];

/**
 * 用途の入口（「図を描く」など）。名前を知らなくても探せるようにする。
 * picks は公式 Registry の名前そのもの（Graphium が公開元・リポジトリ・更新を見て選んだもの。
 * つながるかは確かめていない）。terms は名前に出やすい英語の語で、picks の下に出す結果を探す
 */
export type McpPurpose = {
  id: string;
  picks: string[];
  terms: string[];
  text: { en: { label: string }; ja: { label: string } };
};

export const MCP_PURPOSES: readonly McpPurpose[] = data.purposes as McpPurpose[];

/**
 * 用途の候補を選んだ日（YYYY-MM-DD）。画面に出す。候補は名前で引くので、この日のあとに
 * 公開元が出した版の中身は見ていない（その日付を見せて、公開元を確かめてもらう）
 */
export const MCP_PURPOSES_CHECKED_AT: string = data.purposesCheckedAt;

export function purposeLabel(purpose: McpPurpose, locale: string): string {
  return locale === "ja" ? purpose.text.ja.label : purpose.text.en.label;
}

/** 画面の言語に合う説明 */
export function curatedText(server: CuratedServer, locale: string): CuratedText {
  return locale === "ja" ? server.text.ja : server.text.en;
}

/** キーの画面に渡す形にする */
export function curatedToOption(server: CuratedServer, locale: string): ConnectOption {
  return {
    id: server.id,
    title: server.name,
    description: curatedText(server, locale).what,
    publisher: server.publisher,
    serverName: server.serverName,
    url: server.url,
    transport: server.transport,
    fields: [
      {
        header: server.key.header,
        description: "",
        required: true,
        secret: true,
        placeholder: server.key.placeholder,
        bearer: server.key.header.toLowerCase() === "authorization",
      },
    ],
    websiteUrl: server.signupUrl,
    ...(server.approvalFreeTools?.length ? { approvalFreeTools: [...server.approvalFreeTools] } : {}),
  };
}

/** URL を比べる形にそろえる（クエリ・ハッシュ・末尾のスラッシュを除く） */
function comparableUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname}`.replace(/(?<!\/)\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * 保存済みの設定の読み替え用。URL が厳選一覧のサーバーと同じなら、その一覧の
 * 「確認なしで動かしてよい道具」を返す（無ければ undefined）
 */
export function curatedApprovalFreeToolsForUrl(url: string): string[] | undefined {
  const target = comparableUrl(url);
  if (!target) return undefined;
  for (const s of CURATED_SERVERS) {
    if (!s.approvalFreeTools?.length) continue;
    if (comparableUrl(s.url) === target) return [...s.approvalFreeTools];
  }
  return undefined;
}

/** キーを確かめた結果。unknown は確かめられなかった（ネットワークなど）ので、握手に進む */
export type KeyCheckResult = "ok" | "invalid" | "unknown";

export async function checkCuratedKey(
  keyCheckUrl: string,
  key: string,
  fetchFn: typeof fetch = fetch,
): Promise<KeyCheckResult> {
  try {
    const res = await fetchFn(keyCheckUrl, {
      headers: { Authorization: `Bearer ${key.trim().replace(/^Bearer\s+/i, "")}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) return "invalid";
    return res.ok ? "ok" : "unknown";
  } catch {
    return "unknown";
  }
}
