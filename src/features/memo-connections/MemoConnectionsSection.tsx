// メモの並びに「つながるかもしれないメモ」を添える（保存先と候補につないだもの）。
// 開いている場所のメモ（ownMemos）を渡すと、メモ 1 件ごとの候補を返す。
// 使う側は、各メモのすぐ下で renderFor(memo.id) を呼ぶ。候補が無いメモでは何も出ない。

import { useCallback, useEffect, useMemo, type ReactNode } from "react";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { ensureMemoConnectionAiPicks, ensureMemoConnectionCandidates } from "./generate";
import { getGenerationLanguage } from "../../i18n";
import { useReactions } from "../reactions/reaction-store";
import { MemoConnectionSuggestions, type SavedMemoConnection } from "./MemoConnectionSuggestions";
import {
  MEMO_CONNECTION_PER_MEMO_VISIBLE,
  groupMemoConnectionCandidatesByOwn,
  useMemoConnectionCandidatePairs,
} from "./candidates";
import {
  dismissMemoConnection,
  setMemoConnectionKept,
  setMemoConnectionNote,
  useMemoConnections,
} from "./memo-connection-store";

/**
 * メモ 1 件の下に出す候補を描く関数を返す。
 * via = どこで残したか（記録用）
 */
export function useMemoConnectionsForMemos(
  ownMemos: readonly CaptureEntry[],
  captureIndex: CaptureIndex | null | undefined,
  via: string = "panel",
): (memoId: string) => ReactNode {
  const pairs = useMemoConnectionCandidatePairs();
  // ワクワクの付いたメモ（AI に相手を探してもらう対象）。並べた文字列で依存を比べる
  const reactions = useReactions();
  const sparkKey = useMemo(
    () =>
      Object.entries(reactions)
        .filter(([target, kinds]) => target.startsWith("memo:") && kinds.includes("spark"))
        .map(([target]) => target.slice("memo:".length))
        .sort()
        .join("\n"),
    [reactions],
  );
  // 候補のファイルが今のメモに合っていなければ、手の空いたときに作り直す。
  // そのあと、AI が使えるなら、ワクワクの付いたメモのうちまだ見てもらっていない分だけ AI に送る（失敗は静かにあきらめる）
  useEffect(() => {
    if (!captureIndex) return;
    const sparkIds = new Set(sparkKey ? sparkKey.split("\n") : []);
    const run = () =>
      void ensureMemoConnectionCandidates(captureIndex).then(() =>
        ensureMemoConnectionAiPicks(captureIndex, sparkIds, { language: getGenerationLanguage() }),
      );
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run, { timeout: 5000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(run, 500);
    return () => clearTimeout(id);
  }, [captureIndex, sparkKey]);
  const { connections, dismissed } = useMemoConnections();
  const grouped = useMemo(
    () => groupMemoConnectionCandidatesByOwn(ownMemos, captureIndex, pairs, connections, dismissed),
    [ownMemos, captureIndex, pairs, connections, dismissed],
  );

  return useCallback(
    (memoId: string) => {
      const candidates = grouped.get(memoId);
      if (!candidates || candidates.length === 0) return null;
      const saved: Record<string, SavedMemoConnection> = {};
      for (const c of candidates) {
        const rec = connections[c.key];
        if (rec) saved[c.key] = rec.note ? { note: rec.note } : {};
      }
      const byKey = new Map(candidates.map((c) => [c.key, c] as const));
      return (
        <MemoConnectionSuggestions
          variant="inline"
          collapseAfter={MEMO_CONNECTION_PER_MEMO_VISIBLE}
          candidates={candidates}
          saved={saved}
          onToggle={(key) => {
            const c = byKey.get(key);
            if (c) void setMemoConnectionKept(c.own.id, c.candidate.id, saved[key] === undefined, via, c.origin);
          }}
          onNoteChange={(key, note) => void setMemoConnectionNote(key, note)}
          onDismiss={(key) => {
            const c = byKey.get(key);
            if (c) void dismissMemoConnection(c.own.id, c.candidate.id, via, c.origin);
          }}
        />
      );
    },
    [grouped, connections, via],
  );
}
