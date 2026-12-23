// 一覧の行（ノート・素材）に出す「AI の扱い」の印。
//
// 印なしは何も出さない。フォルダから効いている印は薄く出す（TrustMark の inherited）。
// 印・索引が変わると描き直す（useAiExcluded の購読に乗る）。

import { mediaTrustForDisplay, noteTrustForDisplay, useAiExcluded } from "./ai-gate";
import { TrustMark } from "./TrustMark";
import type { TrustMediaEntry, TrustNoteEntry } from "./trust-resolve";

export function NoteTrustMark({ entry, className }: { entry: TrustNoteEntry; className?: string }) {
  useAiExcluded();
  const resolved = noteTrustForDisplay(entry);
  if (!resolved) return null;
  return <TrustMark trust={resolved.trust} inherited={resolved.inherited} className={className} />;
}

export function MediaTrustMark({ entry, className }: { entry: TrustMediaEntry; className?: string }) {
  useAiExcluded();
  const resolved = mediaTrustForDisplay(entry);
  if (!resolved) return null;
  return <TrustMark trust={resolved.trust} inherited={resolved.inherited} className={className} />;
}
