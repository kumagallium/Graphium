// 全体グラフの自動配置の記憶。
//
// 全体グラフは開くたびに cytoscape を作り直し、引き継ぎ（useGraphCarryOver）が無いと
// 最初から並べる。引き継ぎは 1 回のマウントの中だけなので、チャットの横のグラフを
// 開き直す・全体グラフの画面へ移る・アプリを開き直すたびに、配置計算（fcose）と
// 島の 2 段目を全部やり直していた。実データ（約 5,400 点・約 1,200 話題）で
// メインスレッドが十数秒止まる。
//
// ここでは、並べ終えた座標を配置の条件（島 / 標準・フォーカス・寄せ方）ごとに覚え、
// 次に同じ条件で開いたときの「前回の座標」として渡す。ノードが増えていなければ
// 並べ直さず、少しだけ増えたなら島を保って新しいノードだけ置く（既存の引き継ぎと同じ道）。
//
// - 手動の配置（graph-layouts.json・留め置き）とは別物。こちらは消えても並べ直すだけ
// - 保存先は端末の localStorage（同期しない）。入りきらなければメモリだけで持つ
// - 座標はノード id → 座標だけ。ノートの中身は入れない

import type { GraphLayoutPositions } from "./graph-layout";
import { ownSet } from "../../lib/own-table";
import { isPlainObject } from "../../lib/shape";

const STORAGE_KEY = "graphium-global-graph-autolayout";
/** 保存形式の版。座標の意味が変わったら上げる（読み込み時に捨てる） */
const VERSION = 1;
/** 覚えておく配置の条件の数（全体グラフの画面とチャットの横で条件が違うことがある） */
const MAX_ENTRIES = 3;

type Entry = {
  sig: string;
  positions: GraphLayoutPositions;
  /** 島の下に並べたノード（知識層の島のときの 2 段目が返す）。並べ直さないと作れないので一緒に覚える */
  looseIds?: string[];
  /** 並べたときのグラフの形（点と線）の印。違えば、座標は使うが島の配置はやり直す */
  structure?: string;
  updatedAt: number;
};

/** 覚えている配置 */
export type RememberedGlobalLayout = {
  positions: GraphLayoutPositions;
  looseIds: string[] | null;
  /** 並べたときの形の印（古い保存には無い） */
  structure: string | null;
};

/**
 * グラフの形（graphStructureKey）を短い印にする（保存を小さくするため）。
 * 衝突しても、島の配置をやり直さずに前の並びを使うだけ
 */
export function structureSignature(structureKey: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < structureKey.length; i++) {
    const c = structureKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
  }
  return `${structureKey.length}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}
type Stored = { version: number; entries: Entry[] };

let cache: Entry[] | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function load(): Entry[] {
  if (cache) return cache;
  cache = [];
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return cache;
  try {
    const parsed = JSON.parse(raw) as Stored;
    if (parsed?.version === VERSION && Array.isArray(parsed.entries)) {
      cache = parsed.entries.filter(
        (e) =>
          e && typeof e.sig === "string" && isPlainObject(e.positions) &&
          Object.values(e.positions).every((p) => isPlainObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y)),
      );
    }
  } catch {
    // 壊れていたら捨てる（並べ直すだけ）
  }
  return cache;
}

function persist(entries: Entry[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify({ version: VERSION, entries } satisfies Stored));
  } catch {
    // 容量が足りない: 端末には残さず、このセッションのメモリだけで持つ
    try {
      s.removeItem(STORAGE_KEY);
    } catch {
      /* noop */
    }
  }
}

/**
 * 配置の条件の印。これが同じなら同じ並べ方なので、覚えた座標をそのまま使える。
 * ベクトルは中身でなく有無だけを見る（開くたびに読み直すので同じ Map にならない）
 */
export function globalLayoutSignature(opts: {
  layoutMode: string;
  focusLayer: string;
  clusterByContext: boolean;
  similarity: boolean;
  contentIslands: boolean;
}): string {
  return [
    opts.layoutMode,
    opts.focusLayer,
    opts.clusterByContext ? "ctx" : "-",
    opts.similarity ? "sim" : "-",
    opts.contentIslands ? "content" : "links",
  ].join("|");
}

/** 配置の条件 sig で覚えている座標。無ければ null */
export function recallGlobalLayout(sig: string): RememberedGlobalLayout | null {
  const e = load().find((x) => x.sig === sig);
  if (!e) return null;
  return {
    positions: e.positions,
    looseIds: Array.isArray(e.looseIds) ? e.looseIds : null,
    structure: typeof e.structure === "string" ? e.structure : null,
  };
}

/** 並べ終えた座標を覚える（同じ条件の古い記憶は置き換える） */
export function rememberGlobalLayout(
  sig: string,
  positions: GraphLayoutPositions,
  looseIds?: ReadonlySet<string> | null,
  structure?: string,
): void {
  const rounded: GraphLayoutPositions = {};
  let count = 0;
  for (const [id, p] of Object.entries(positions)) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    // 小数 1 桁で十分（保存の大きさを抑える）
    ownSet(rounded, id, { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    count++;
  }
  if (count === 0) return;
  const rest = load().filter((e) => e.sig !== sig);
  const entry: Entry = { sig, positions: rounded, updatedAt: Date.now() };
  if (looseIds) entry.looseIds = [...looseIds];
  if (structure) entry.structure = structure;
  const next = [entry, ...rest].slice(0, MAX_ENTRIES);
  cache = next;
  persist(next);
}

/** 「並びをリセット」: 覚えている自動配置も捨てる（次は最初から並べる） */
export function forgetGlobalLayout(): void {
  cache = [];
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    /* noop */
  }
}

/** テスト用: メモリ上の写しを捨てる（次の呼び出しで localStorage から読み直す） */
export function resetGlobalLayoutMemoryForTest(): void {
  cache = null;
}
