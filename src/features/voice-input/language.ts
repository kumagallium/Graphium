import { getLocale } from "../../i18n";
import type { VoiceInputLanguage } from "./api";

/**
 * 声の入力と「声で書く」の文字起こしの言語。設定が「自動」なら、画面の言語に固定する（日本語か英語）。
 * 短い発話は言語の判定を外しやすく、日本語の発話が英語・仏語の文になった（2026-12-03 と 12-21 の実機）
 */
export function voiceLanguage(setting: VoiceInputLanguage): VoiceInputLanguage {
  if (setting !== "auto") return setting;
  const loc = getLocale();
  return loc === "ja" ? "ja" : loc === "en" ? "en" : "auto";
}
