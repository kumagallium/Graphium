// Composer（Cmd+K）の型定義
// 現状 UI で公開されているのは Ask のみ。残り 3 モードは実装を残しつつ
// 意図的に UI から隠している（project_composer_mode_redesign.md 参照）。

import type { GroundingScope } from "../../lib/grounding-scope";

export const COMPOSER_MODES = ["ask", "compose", "insert-prov", "insert-media"] as const;
export type ComposerMode = (typeof COMPOSER_MODES)[number];

export type ComposerSubmission = {
  mode: ComposerMode;
  prompt: string;
  /** grounding スコープ。AI 送信時に何を根拠として渡すか。Composer は既定値（DEFAULT_GROUNDING_SCOPE）で送る。 */
  scope?: GroundingScope;
};
