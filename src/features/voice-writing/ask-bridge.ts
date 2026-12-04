// 声で書く: AI の答えに付いた修正案（編集カード）を、声の「入れて」「やめて」で扱えるようにする橋渡し。
// 反映・やめる・取り消しは、編集カードのボタンと同じ関数を呼ぶ（今の本文と照らす検査もそのまま通る）。
// 声で扱うのは、いま書いているノートへの修正案だけ。ほかのノート・スキルへの修正案は、カードを見て押して決める。

import type { ChatEditProposal } from "../../lib/document-types";
import {
  applyProposal,
  declineProposal,
  readEditProposalStatus,
  undoProposal,
} from "../ai-assistant/edit-proposal/controller";
import type { VoiceAskProposal } from "./controller";

/** まだ決めていない変更の ID */
async function pendingIds(p: ChatEditProposal): Promise<string[]> {
  const out: string[] = [];
  for (const c of p.changes) {
    if ((await readEditProposalStatus(c.id)) === "pending") out.push(c.id);
  }
  return out;
}

/**
 * 答えに付いた修正案から、声で扱う口を作る。いま書いているノートへの修正案が無ければ null。
 * noteId は、チャットが付いているノートの保存先のキー（修正案の target.id と同じ形）
 */
export function buildVoiceAskProposal(
  proposals: ChatEditProposal[],
  noteId: string,
  opts?: {
    /**
     * その修正案が、いま開いている会話に出ているか。出ていなければ声では反映しない
     * （会話を切り替えたあとの「入れて」で、見えていないカードの変更を入れない）
     */
    isShown?: (proposalIds: string[]) => boolean;
  },
): VoiceAskProposal | null {
  const mine = proposals.filter((p) => p.target.kind === "note" && p.target.id === noteId && p.changes.length > 0);
  if (mine.length === 0) return null;
  /** 声で反映した変更（取り消しの対象） */
  const applied: Array<{ proposal: ChatEditProposal; ids: string[] }> = [];
  return {
    apply: async () => {
      if (opts?.isShown && !opts.isShown(mine.map((p) => p.id))) return false;
      let any = false;
      for (const p of mine) {
        const ids = await pendingIds(p);
        if (ids.length === 0) continue;
        await applyProposal(p, ids);
        const done: string[] = [];
        for (const id of ids) {
          if ((await readEditProposalStatus(id)) === "applied") done.push(id);
        }
        if (done.length > 0) {
          applied.push({ proposal: p, ids: done });
          any = true;
        }
      }
      return any;
    },
    decline: () => {
      for (const p of mine) {
        void pendingIds(p).then((ids) => {
          if (ids.length > 0) declineProposal(ids);
        });
      }
    },
    undo: async () => {
      let all = applied.length > 0;
      // 新しく反映したものから戻す
      for (const a of [...applied].reverse()) {
        if (!(await undoProposal(a.ids))) all = false;
      }
      return all;
    },
  };
}
