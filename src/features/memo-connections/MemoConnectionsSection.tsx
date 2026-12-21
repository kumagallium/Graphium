// メモの並びに「関連メモ」を添える（保存先と候補につないだもの）。
// 開いている場所のメモ（ownMemos）を渡すと、メモ 1 件ごとの候補を返す。
// 使う側は、各メモのすぐ下で renderFor(memo.id) を呼ぶ。候補が無いメモでは何も出ない。

import { useCallback, useEffect, useMemo, type ReactNode } from "react";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { ensureMemoConnectionAiPicks, ensureMemoConnectionCandidates } from "./generate";
import { getGenerationLanguage, useT } from "../../i18n";
import { useReactions } from "../reactions/reaction-store";
import { MemoConnectionSuggestions, type SavedMemoConnection } from "./MemoConnectionSuggestions";
import {
  MEMO_CONNECTION_PER_MEMO_VISIBLE,
  groupMemoConnectionCandidatesByOwn,
  memosConnectedToNote,
  useMemoConnectionCandidatePairs,
} from "./candidates";
import { useMemoConnectSources, type MemoConnectSources } from "./connect-sources";
import { findConnectedNote } from "./connect-targets";
import {
  connectedNoteId,
  setMemoConnectionKept,
  setMemoConnectionNote,
  useMemoConnections,
} from "./memo-connection-store";

const NO_PAIRS: readonly never[] = Object.freeze([]);

/** 相手を押したときの開き方。開けない場所（別ウィンドウなど）では undefined = 押せない見た目 */
function openerOf(sources: MemoConnectSources | null): ((id: string) => void) | undefined {
  const { openMemo, openNote } = sources ?? {};
  if (!openMemo || !openNote) return undefined;
  return (id) => {
    const noteId = connectedNoteId(id);
    if (noteId !== null) openNote(noteId);
    else openMemo(id);
  };
}

/**
 * メモ 1 件の下に出す候補を描く関数を返す。
 * via = どこで残したか（記録用）。keptOnly = つなげた相手だけを出す（候補は出さない・作らない）
 */
export function useMemoConnectionsForMemos(
  ownMemos: readonly CaptureEntry[],
  captureIndex: CaptureIndex | null | undefined,
  via: string = "panel",
  keptOnly = false,
): (memoId: string) => ReactNode {
  const allPairs = useMemoConnectionCandidatePairs();
  const pairs = keptOnly ? NO_PAIRS : allPairs;
  const sources = useMemoConnectSources();
  const noteIndex = sources?.noteIndex;
  const assetNameOf = sources?.assetNameOf;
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
    if (!captureIndex || keptOnly) return;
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
  }, [captureIndex, sparkKey, keptOnly]);
  const { connections, dismissed } = useMemoConnections();
  const grouped = useMemo(
    () =>
      groupMemoConnectionCandidatesByOwn(ownMemos, captureIndex, pairs, connections, dismissed, undefined, {
        noteOf: (id) => findConnectedNote(noteIndex, id),
        assetNameOf,
      }),
    [ownMemos, captureIndex, pairs, connections, dismissed, noteIndex, assetNameOf],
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
          onOpen={openerOf(sources)}
          onToggle={(key) => {
            const c = byKey.get(key);
            if (c) void setMemoConnectionKept(c.own.id, c.candidate.id, saved[key] === undefined, via, c.origin);
          }}
          onNoteChange={(key, note) => void setMemoConnectionNote(key, note)}
        />
      );
    },
    [grouped, connections, via, sources],
  );
}

/** メモのサイドピークの下に、つなげた相手だけを出す（無ければ何も出ない） */
export function ConnectedToMemo({ memo, captureIndex }: { memo: CaptureEntry; captureIndex: CaptureIndex | null | undefined }) {
  const own = useMemo(() => [memo], [memo]);
  return <>{useMemoConnectionsForMemos(own, captureIndex, "panel", true)(memo.id)}</>;
}

/** ノートにつなげたメモ。exclude = このノートに付けたメモ（自分の行の下につながりが出る） */
export function useMemosConnectedToNote(
  noteId: string,
  captureIndex: CaptureIndex | null | undefined,
  exclude: ReadonlySet<string>,
) {
  const { connections } = useMemoConnections();
  const assetNameOf = useMemoConnectSources()?.assetNameOf;
  return useMemo(
    () => memosConnectedToNote(noteId, captureIndex, connections, exclude, assetNameOf),
    [noteId, captureIndex, connections, exclude, assetNameOf],
  );
}

/** ノートの右パネルの「このノートとつながるメモ」の段 */
export function MemosConnectedToNote({ items }: { items: ReturnType<typeof useMemosConnectedToNote> }) {
  const t = useT();
  const sources = useMemoConnectSources();
  const { connections } = useMemoConnections();
  if (items.length === 0) return null;
  const saved: Record<string, SavedMemoConnection> = {};
  for (const c of items) saved[c.key] = { note: connections[c.key]?.note };
  return (
    <MemoConnectionSuggestions
      candidates={items}
      saved={saved}
      showOwn="never"
      heading={t("memoConnection.toThisNote")}
      onOpen={openerOf(sources)}
      onToggle={(key) => {
        const rec = connections[key];
        if (rec) void setMemoConnectionKept(rec.a, rec.b, false, "panel");
      }}
      onNoteChange={(key, note) => void setMemoConnectionNote(key, note)}
    />
  );
}
