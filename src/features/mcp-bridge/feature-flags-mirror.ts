// 設定の写し（`<root>/appdata/feature-flags.json`）
// MCP サーバー（Node 単体）は localStorage の設定を読めないので、知見・洞察の ON/OFF と
// 「新しいノートを A4 の幅で始める」を、アプリ側からファイルに書き出して見せる。設計: docs/internal/mcp-knowledge-generation-design-2026-10.md §8 Q2
// ・デスクトップ: filesystem provider の writeAppData が `<root>/appdata/feature-flags.json` に書く
// ・書き口を持たない provider（google-drive 等）では何もしない
// ・ベストエフォート（書けなくてもアプリは止めない）

import { useEffect } from "react";
import { loadSettings, SETTINGS_SAVED_EVENT } from "../settings/store";

export type FeatureFlagsFile = {
  claims: boolean;
  insights: boolean;
  /** 設定「新しいノートを A4 の幅で始める」。MCP とスキルが作るノートの幅に使う */
  newNotesOnA4: boolean;
  updatedAt: string;
};

type MirroredFlags = Omit<FeatureFlagsFile, "updatedAt">;

export type FeatureFlagsStorage = {
  writeAppData?(key: string, data: unknown): Promise<void>;
};

export const FEATURE_FLAGS_KEY = "feature-flags";

/** 現在の設定から写しの中身（updatedAt を除く）を作る。
 *  モデルの段のスイッチ（標準・精密）は写さない — MCP の道具は Graphium のモデルを呼ばず、
 *  外のアシスタントが自分のモデルで作るので、段を切っても MCP からは作れるままにする */
export function readCurrentFlags(): MirroredFlags {
  const settings = loadSettings();
  const f = settings.features;
  const claims = f?.claims === true;
  return { claims, insights: claims && f?.insights === true, newNotesOnA4: settings.newNotesOnA4 === true };
}

/**
 * 値が前回書いたものと違うときだけ書く。書いたら true。
 * `last` は呼び出し側が持つ「前回書いた値」（書き込み成功時のみ更新される）。
 */
export async function writeFeatureFlagsIfChanged(
  provider: FeatureFlagsStorage | null | undefined,
  last: { current: MirroredFlags | null },
  now: () => string = () => new Date().toISOString(),
): Promise<boolean> {
  if (!provider || typeof provider.writeAppData !== "function") return false;
  const flags = readCurrentFlags();
  const prev = last.current;
  if (
    prev && prev.claims === flags.claims && prev.insights === flags.insights && prev.newNotesOnA4 === flags.newNotesOnA4
  ) {
    return false;
  }
  try {
    await provider.writeAppData(FEATURE_FLAGS_KEY, { ...flags, updatedAt: now() } satisfies FeatureFlagsFile);
    last.current = flags;
    return true;
  } catch (err) {
    console.warn("[feature-flags] write failed", err);
    return false;
  }
}

/** 起動時（provider が使えるようになったとき）と設定の保存時に写しを書く */
export function useFeatureFlagsMirror(provider: FeatureFlagsStorage | null | undefined, enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !provider || typeof provider.writeAppData !== "function") return;
    const last: { current: MirroredFlags | null } = { current: null };
    const sync = () => { void writeFeatureFlagsIfChanged(provider, last); };
    sync();
    window.addEventListener(SETTINGS_SAVED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_SAVED_EVENT, sync);
  }, [provider, enabled]);
}
