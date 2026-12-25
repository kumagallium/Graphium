// 外の AI から届いたチャートの案の置き方（MCP の chart_offer_submit と、アプリの見張りの両方が使う）。
// React に依存しない。
//
// 素材の申し出（features/material-offer/offer-file.ts）と同じく、vault の appdata に 1 件 1 キーで置く:
//   chart-offer-<id>  ChartOffer
// アプリは prefix "chart-offer-" で一覧を取り、利用者が「反映」したときだけノートにチャートを足す
// （チャットのチャートの案と同じ検証を通す）。MCP はノートを書き換えない。

import { ownGet } from "../../lib/own-table";

export const CHART_OFFER_PREFIX = "chart-offer-";
/** 選ばないまま、この日数が過ぎた案は消す（素材の申し出と同じ） */
export const CHART_OFFER_EXPIRE_DAYS = 14;
/** 待っていられる案の数（溜まり続けないように。超えたら MCP が断る） */
export const CHART_OFFER_MAX_PENDING = 30;
/** 案 1 件の設定の文字数の上限（チャートの設定は数 KB に収まる） */
export const CHART_OFFER_MAX_CONFIG_CHARS = 32_000;

export type ChartOffer = {
  version: 1;
  id: string;
  /** チャートを足すノート */
  noteId: string;
  /** 送ったときのノートの題（一覧に出す。表示だけで、反映は noteId で引く） */
  noteTitle: string;
  /** チャートを置く場所（最初の系列の表のブロック ID。反映はこの直後に置く） */
  tableBlockId: string;
  /** チャートの設定（チャートブロックの props.config と同じ JSON 文字列） */
  config: string;
  /** 送ったアプリの名前（画面の「どこから」） */
  client: string;
  offeredAt: string;
};

export function chartOfferKey(id: string): string {
  return `${CHART_OFFER_PREFIX}${id}`;
}

/** listAppDataKeys(CHART_OFFER_PREFIX) の結果から id だけを取り出す */
export function chartOfferIdsFromKeys(keys: string[]): string[] {
  return keys
    .filter((k) => k.startsWith(CHART_OFFER_PREFIX))
    .map((k) => k.slice(CHART_OFFER_PREFIX.length))
    .filter((id) => /^[A-Za-z0-9-]{1,100}$/.test(id));
}

/** 保存された案を読む（形が違うものは null。中身は反映のときに改めて検証する） */
export function parseChartOffer(raw: unknown): ChartOffer | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const str = (k: string, max = 500) => (typeof ownGet(o, k) === "string" && (ownGet(o, k)! as string).length <= max ? (ownGet(o, k)! as string) : null);
  const id = str("id", 100);
  const noteId = str("noteId");
  const tableBlockId = str("tableBlockId");
  const config = str("config", CHART_OFFER_MAX_CONFIG_CHARS);
  const offeredAt = str("offeredAt", 100);
  if (o.version !== 1 || !id || !/^[A-Za-z0-9-]{1,100}$/.test(id) || !noteId || !tableBlockId || !config || !offeredAt) return null;
  return {
    version: 1,
    id,
    noteId,
    noteTitle: str("noteTitle") ?? "",
    tableBlockId,
    config,
    client: str("client", 200) ?? "",
    offeredAt,
  };
}

/** 期限切れか（offeredAt が読めないものも切れた扱いにして片付ける） */
export function isChartOfferExpired(offer: Pick<ChartOffer, "offeredAt">, now: number = Date.now()): boolean {
  const t = Date.parse(offer.offeredAt);
  if (!Number.isFinite(t)) return true;
  return now - t > CHART_OFFER_EXPIRE_DAYS * 24 * 60 * 60 * 1000;
}
