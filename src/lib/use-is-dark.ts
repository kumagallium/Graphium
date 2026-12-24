import { useSyncExternalStore } from "react";
import { isDarkTheme, subscribeTheme } from "./theme";

/** 暗い表示か。切り替わると描き直す（canvas のグラフの色を変える合図に使う） */
export function useIsDark(): boolean {
  return useSyncExternalStore(subscribeTheme, isDarkTheme, () => false);
}
