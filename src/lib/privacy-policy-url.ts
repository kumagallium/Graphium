// プライバシーポリシー（docs/PRIVACY*.md）の URL。設定の「アプリ情報」と、iPad 版で外へ送る前の説明から開く。
// 日本語の画面では日本語版、それ以外（英語・韓国語）は英語版を開く。

const BASE = "https://github.com/kumagallium/Graphium/blob/main/docs";

export function privacyPolicyUrl(locale: string): string {
  return locale === "ja" ? `${BASE}/PRIVACY_ja.md` : `${BASE}/PRIVACY.md`;
}
