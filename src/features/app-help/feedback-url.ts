// ご意見の送り先（作者個人の Google フォーム）。
// アプリは裏で何も送らない。押したときにブラウザでフォームを開くだけで、
// URL に入れるのは Graphium の版と OS の大まかな種類だけ（ノートの中身・パス・ログは入れない）。
// 送るかどうかはフォームの画面で本人が決める。docs/PRIVACY.md と
// manual の「ネットワークに出ていくもの」の表は、この動きを前提に書いている。

/** フォームの回答ページ（viewform） */
export const FEEDBACK_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSeYZRlXmWGUglrX4zTCxLNFJamOo5IJ3ZKH3ubBXxpQ_ZHmfw/viewform";

/** 事前入力の欄の ID（フォームの「事前入力した URL を取得」で分かる） */
export const FEEDBACK_ENTRY_VERSION = "entry.1193188919";
export const FEEDBACK_ENTRY_OS = "entry.1474525107";

/** OS の大まかな種類と、デスクトップ版・iPad 版・ブラウザ版のどれか。機種名や細かい版は入れない */
export function feedbackOsLabel(platform: string, desktop: boolean, ipadApp = false): string {
  // iPad のアプリは isTauri() が true で、platform も "MacIntel" を返すことがある
  if (ipadApp) return "iPadOS (app)";
  let os = "Other";
  if (/Mac|iPhone|iPad/i.test(platform)) os = /iPhone|iPad/i.test(platform) ? "iOS" : "macOS";
  else if (/Win/i.test(platform)) os = "Windows";
  else if (/Android/i.test(platform)) os = "Android";
  else if (/Linux/i.test(platform)) os = "Linux";
  return `${os} (${desktop ? "desktop" : "web"})`;
}

/** 版と OS を事前入力したフォームの URL */
export function buildFeedbackUrl(version: string, os: string): string {
  const url = new URL(FEEDBACK_FORM_URL);
  url.searchParams.set("usp", "pp_url");
  if (version) url.searchParams.set(FEEDBACK_ENTRY_VERSION, version);
  if (os) url.searchParams.set(FEEDBACK_ENTRY_OS, os);
  return url.toString();
}

/** 押したときだけ呼ぶ。版を読み、ブラウザでフォームを開く */
export async function openFeedbackForm(): Promise<void> {
  const [{ getAppVersion }, { isTauri }, { openExternalUrl }, { getInProcessBackend }] = await Promise.all([
    import("../../lib/updater"),
    import("../../lib/platform"),
    import("../../lib/external-link"),
    import("../../lib/in-process-backend"),
  ]);
  const version = await getAppVersion().catch(() => "");
  const platform = typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent : "";
  await openExternalUrl(buildFeedbackUrl(version, feedbackOsLabel(platform, isTauri(), getInProcessBackend() !== null)));
}
