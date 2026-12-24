// 検索から素材を開くときの「見せる場所」。

import type { MaterialFocus } from "../asset-browser/pdf-quote-anchor";
import { searchJumpTerms } from "./terms";

/** 本文の語が無ければ undefined（素材を頭から開くだけ） */
export function searchFocusFor(query: string): MaterialFocus | undefined {
  const { phrase } = searchJumpTerms(query);
  return phrase ? { key: `search:${Date.now()}`, term: phrase } : undefined;
}
