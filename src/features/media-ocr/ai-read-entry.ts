// AI の待ち行列に積む口（実物の読む関数・設定をつないだもの）。
// ai-read-queue は依存を引数で受けるので、画面からはここを呼ぶ。

import { getGenerationLanguage } from "../../i18n";
import { isAiImageReadEnabled } from "../settings/store";
import { readMaterialWithAi, type AiReadTarget } from "./ai-read";
import { enqueueAiRead, type AiReadSource } from "./ai-read-queue";

const deps = { read: readMaterialWithAi, autoAllowed: isAiImageReadEnabled, now: () => Date.now() };

/** 利用者が選んで押した画像を積む */
export function queueAiReadByUser(targets: AiReadTarget[]): void {
  enqueueAiRead(targets, getGenerationLanguage, "user", deps);
}

/** 設定がオンのとき、端末が読み終えた画像を積む */
export function queueAiReadAuto(targets: AiReadTarget[]): void {
  enqueueAiRead(targets, getGenerationLanguage, "auto" satisfies AiReadSource, deps);
}
