// いま本文に重ねている案（アプリに 1 つ）。チャットの直しの案と、外の AI の改訂案のどちらか。
// 保存しない: 案そのものはチャット・受け取り待ちに残っているので、いつでも開き直せる

import { useSyncExternalStore } from "react";
import type { ChatEditProposal } from "../../../../lib/document-types";
import { docKeyOf } from "../controller";

type Base = {
  /** 押すたびに増える（同じ案でも見える所へ動かす） */
  turn: number;
};
export type ActiveChatReview = Base & { kind: "chat"; docKey: string; proposal: ChatEditProposal };
/** 中身（案そのもの）は受け取り待ちの一覧が持つので、id だけを持つ */
export type ActiveRevisionReview = Base & { kind: "revision"; offerId: string };
export type ActiveReview = ActiveChatReview | ActiveRevisionReview;

let active: ActiveReview | null = null;
let turn = 0;
const listeners = new Set<() => void>();
const set = (next: ActiveReview | null) => {
  active = next;
  for (const l of [...listeners]) l();
};

export function startEditReview(proposal: ChatEditProposal): void {
  set({ kind: "chat", proposal, docKey: docKeyOf(proposal.target), turn: ++turn });
}

export function startRevisionReview(offerId: string): void {
  set({ kind: "revision", offerId, turn: ++turn });
}

export function stopEditReview(): void {
  if (active) set(null);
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
