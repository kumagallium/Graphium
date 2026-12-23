import { describe, expect, it } from "vitest";
import { t } from "../../i18n";
import { urlFetchErrorMessage } from "./url-fetch-error";

describe("urlFetchErrorMessage", () => {
  it("断られた（ログイン・購読が要る出版社のページなど）", () => {
    expect(urlFetchErrorMessage("Fetch failed: 403 Forbidden")).toBe(t("ingest.urlForbidden"));
    expect(urlFetchErrorMessage("Fetch failed: 401 Unauthorized")).toBe(t("ingest.urlForbidden"));
    expect(urlFetchErrorMessage("PDF fetch failed (403)")).toBe(t("ingest.urlForbidden"));
  });

  it("ページが無い", () => {
    expect(urlFetchErrorMessage("Fetch failed: 404 Not Found")).toBe(t("ingest.urlNotFound"));
  });

  it("ほかの状態コードは「取得できなかった」", () => {
    expect(urlFetchErrorMessage("Fetch failed: 503 Service Unavailable")).toBe(t("ingest.urlFetchFailed"));
    expect(urlFetchErrorMessage("URL fetch failed (500): <html>")).toBe(t("ingest.urlFetchFailed"));
  });

  it("状態コードの無い失敗は「つながらなかった」", () => {
    expect(urlFetchErrorMessage("fetch failed")).toBe(t("ingest.urlUnreachable"));
    expect(urlFetchErrorMessage("The operation was aborted due to timeout")).toBe(t("ingest.urlUnreachable"));
  });

  it("止めている宛先", () => {
    expect(urlFetchErrorMessage("This host is not allowed")).toBe(t("ingest.urlBlocked"));
  });
});
