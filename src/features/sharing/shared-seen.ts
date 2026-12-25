// 「最後に見た」控え（手元だけ・localStorage `graphium-shared-seen`）。
//
// 何のためにあるか:
//   共有フォルダは誰でも読める場所なので、「誰がどこまで読んだか」を共有側に
//   書くと相手の閲覧記録を配ることになる。既読は各自の端末だけに置き、
//   Library の行に「更新あり」「新着コメント N」を出すためだけに使う。
//
// 守っていること:
//   - 共有フォルダには一切書かない。壊れても再構築できる控え（消えれば印が消えるだけ）
//   - 「更新あり」は控えと hash が違うときだけ。控えが無い（まだ一度も開いていない）
//     ものには出さない —— 全部に印が付くとノイズにしかならない
//   - 自分が作ったエントリには「更新あり」を出さない（自分の更新は自分で知っている）
//   - エントリの合計をタブ見出しやサイドバーには出さない（v1 の決定。ここは数を返すだけ）
//
// 設計詳細: docs/internal/team-shared-storage-design.md §21 B

import type { SharedEntry } from "../../lib/storage/shared";
import { ownGet, ownSet } from "../../lib/own-table";

export const SHARED_SEEN_KEY = "graphium-shared-seen";

/** 控えが増え続けないよう、新しい順にこの件数だけ残す */
const SEEN_LIMIT = 500;

export type SharedSeenRecord = {
  /** 最後に見たときの entry.hash */
  hash: string;
  /** 最後に見たときのコメント件数 */
  comments: number;
  /**
   * 最後に見たときの提案の件数（§25b B-1）。
   * 古い控えには無いので省略可（無ければ 0 として扱う ＝ 印を出さない）。
   */
  proposals?: number;
  /** 記録した時刻（ISO-8601）。上限を超えたときの間引きに使う */
  at: string;
};

export type SharedSeenStore = Record<string, SharedSeenRecord>;

/** 壊れた値・別の形が入っていても落とさずに読めるところだけ拾う */
export function parseSeenStore(raw: string | null): SharedSeenStore {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SharedSeenStore = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const v = value as Partial<SharedSeenRecord>;
      if (typeof v.hash !== "string") continue;
      ownSet(out, id, {
        hash: v.hash,
        comments: typeof v.comments === "number" && v.comments >= 0 ? v.comments : 0,
        ...(typeof v.proposals === "number" && v.proposals >= 0
          ? { proposals: v.proposals }
          : {}),
        at: typeof v.at === "string" ? v.at : "",
      });
    }
    return out;
  } catch {
    return {};
  }
}

export function readSeenStore(): SharedSeenStore {
  try {
    return parseSeenStore(localStorage.getItem(SHARED_SEEN_KEY));
  } catch {
    // localStorage が使えない環境（プライベートモード等）では控えを持たないだけ
    return {};
  }
}

function writeSeenStore(store: SharedSeenStore): void {
  try {
    localStorage.setItem(SHARED_SEEN_KEY, JSON.stringify(store));
  } catch {
    /* 容量超過・無効化。控えなので落とさない */
  }
}

/** 上限を超えた分を古い順（at の昇順）に落とす */
function prune(store: SharedSeenStore): SharedSeenStore {
  const ids = Object.keys(store);
  if (ids.length <= SEEN_LIMIT) return store;
  const sorted = ids.sort((a, b) => (ownGet(store, b)!.at ?? "").localeCompare(ownGet(store, a)!.at ?? ""));
  const out: SharedSeenStore = {};
  for (const id of sorted.slice(0, SEEN_LIMIT)) ownSet(out, id, ownGet(store, id)!);
  return out;
}

/** 1 件の控えを引く（無ければ null） */
export function getSeen(id: string): SharedSeenRecord | null {
  return ownGet(readSeenStore(), id) ?? null;
}

/**
 * 見たことを記録する。詳細パネルを開いたとき／ノートのコメントタブを開いたときに呼ぶ。
 * comments はその時点で見えているコメント件数（返信も含めた通し数）。
 */
export function markSeen(id: string, hash: string, comments: number): void {
  if (!id) return;
  const store = readSeenStore();
  // 提案の控え（別のタブが書く）を巻き込まない。1 エントリの控えは 1 レコードなので、
  // どちらか片方だけを書くときは残りをそのまま持ち越す
  const previous = ownGet(store, id)!;
  ownSet(store, id, {
    hash,
    comments: Math.max(0, comments),
    ...(previous?.proposals !== undefined ? { proposals: previous.proposals } : {}),
    at: new Date().toISOString(),
  });
  writeSeenStore(prune(store));
}

/**
 * 提案をどこまで見たかを記録する（ノート編集画面の「提案」タブを開いたとき）。
 * コメントの控えは持ち越す（markSeen と対で 1 レコードを分け合う）。
 */
export function markProposalsSeen(id: string, hash: string, proposals: number): void {
  if (!id) return;
  const store = readSeenStore();
  const previous = ownGet(store, id)!;
  ownSet(store, id, {
    hash,
    comments: previous?.comments ?? 0,
    proposals: Math.max(0, proposals),
    at: new Date().toISOString(),
  });
  writeSeenStore(prune(store));
}

/**
 * 前回見たときからの提案の増分。控えが無ければ 0
 * （まだ開いていないものを「全部新着」にすると印だらけになる）。
 */
export function newProposalCount(
  id: string,
  currentCount: number,
  store?: SharedSeenStore,
): number {
  const seen = ownGet((store ?? readSeenStore()), id)!;
  if (!seen || seen.proposals === undefined) return 0;
  return Math.max(0, currentCount - seen.proposals);
}

/**
 * 「更新あり」を出すか。
 *
 * - 控えが無い（まだ開いていない）→ false
 * - 自分が作ったエントリ → false（selfEmail を渡したときのみ判定できる）
 * - 控えの hash と現在の hash が違う → true
 *
 * store を渡すと localStorage を読み直さない（一覧で行ごとに呼ぶとき用）。
 */
export function isUpdatedSince(
  entry: SharedEntry,
  selfEmail?: string | null,
  store?: SharedSeenStore,
): boolean {
  if (selfEmail && entry.author?.email === selfEmail) return false;
  const seen = ownGet((store ?? readSeenStore()), entry.id)!;
  if (!seen) return false;
  return seen.hash !== entry.hash;
}

/**
 * 前回見たときからのコメントの増分。控えが無ければ 0
 * （まだ開いていないものを「全部新着」にすると印だらけになる）。
 * 減っている（消された）ときも 0。
 */
export function newCommentCount(
  id: string,
  currentCount: number,
  store?: SharedSeenStore,
): number {
  const seen = ownGet((store ?? readSeenStore()), id)!;
  if (!seen) return 0;
  return Math.max(0, currentCount - seen.comments);
}

/** テスト用。控えを丸ごと消す */
export function __clearSharedSeenForTest(): void {
  try {
    localStorage.removeItem(SHARED_SEEN_KEY);
  } catch {
    /* 使えない環境では何もしない */
  }
}
