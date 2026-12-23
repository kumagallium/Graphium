// URL の取得に失敗したときの理由を、短い説明に置き換える（純関数）。
//
// sidecar の /api/wiki/fetch-url は失敗を英語の文（"Fetch failed: 403 Forbidden" /
// "This host is not allowed" / 接続エラーの生の文）で返す。取り込みのトーストに
// そのまま出ていたので、状態コードから利用者が次にできることの分かる文にする。
// 論文の出版社のページは、ログインや購読が要るか、自動の取得を断ることが多い（403）。

import { t } from "../../i18n";

export function urlFetchErrorMessage(raw: string): string {
  if (raw === "This host is not allowed") return t("ingest.urlBlocked");
  const status = /(?:Fetch failed|fetch failed) ?\(?:?\s*(\d{3})/i.exec(raw)?.[1];
  if (status === "401" || status === "403" || status === "451") return t("ingest.urlForbidden");
  if (status === "404" || status === "410") return t("ingest.urlNotFound");
  if (status) return t("ingest.urlFetchFailed");
  // 状態コードの無い失敗は、相手に届かなかった（名前が引けない・時間切れ・接続を断られた）
  return t("ingest.urlUnreachable");
}
