// 見本の入り方 — リンクで行き先が指定されて来たかを、起動の最初に 1 度だけ判定する。
// 行き先が無いときはここで既定の画面を補うため、あとから hash を見ても区別できない。

/** 見本は空の新規ノートではなく、AI が作ったトピックの一覧から始める */
const DEFAULT_HASH = "#knowledge/topic";

/**
 * hash が無ければ既定の画面を補って false。リンクで行き先が指定されていれば true。
 * 補った印は history.state に残す（束の読み込みに失敗して再読み込みしても、行き先なしと扱う）。
 */
export function initDemoEntry(): boolean {
  if (!location.hash) {
    history.replaceState({ demoDefault: true }, "", `${location.pathname}${location.search}${DEFAULT_HASH}`);
    return false;
  }
  const state = history.state as { demoDefault?: unknown } | null;
  return !(state?.demoDefault === true && location.hash === DEFAULT_HASH);
}
