// いま本文に重ねている案（アプリに 1 つ）。チャットの「本文で見る」が始め、本文の上のバーが閉じる。
// 保存しない: 案そのものはチャットに残っているので、いつでも開き直せる

import { useSyncExternalStore } from "react";
import type { ChatEditProposal } from "../../../../lib/document-types";
import { docKeyOf } from "../controller";

export type ActiveReview = { proposal: ChatEditProposal; docKey: string; /** 押すたびに増える（同じ案でも見える所へ動かす） */ turn: number };

let active: ActiveReview | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of [...listeners]) l();
};

export function startEditReview(proposal: ChatEditProposal): void {
  active = { proposal, docKey: docKeyOf(proposal.target), turn: (active?.turn ?? 0) + 1 };
  emit();
}

export function stopEditReview(): void {
  if (!active) return;
  active = null;
  emit();
}

export function useActiveEditReview(): ActiveReview | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => active,
    () => null,
  );
}
