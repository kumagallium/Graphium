// ナレッジ化の「まだ終わっていない資料」の控え。
//
// 待ち行列はメモリの中だけなので、iOS が裏のアプリを終了させると残りが消える。
// 資料の id だけを端末に控え、次に起動したときに続きから回す（本文は控えず、読み直す）。
// 1 件の仕事は「知見の抽出と保存」と「トピックの段」の 2 つ。両方済んだら控えから外す。

import type { IngestToastItem } from "./IngestToast";
import { currentScopeKey } from "../lexical-search/use-lexical-sync";

const STORAGE_KEY = "graphium-ingest-pending";
/** 始めたのに終わらなかった回数の上限。取り込むたびにアプリが落ちる資料を、起動のたびに回さないため */
const MAX_ATTEMPTS = 3;

export type IngestStep = "claims" | "topics";
export type PendingIngest = {
  /** ノートの id、または memo: / url: / pdf: などの出どころ id */
  id: string;
  title: string;
  done: IngestStep[];
  attempts: number;
  /** 控えたときの保管庫（プロバイダー + アカウント）。無いものは古い控え（どの保管庫でも対象にする） */
  vault?: string;
};

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * 控えに載せる件数の上限。数万件を一度に待ちへ入れる利用者がいるが、1 件ごとに数百バイトを
 * localStorage（約 5MB）へ書くと上限に当たり、書き込みも重くなる。超えた分は控えない
 * （取り込み自体は続く。落ちたときに続きから回せないだけ）
 */
export const MAX_PENDING_ITEMS = 20_000;
/** 変更から書き込むまでの待ち。1 件ごとに全件を書き直さないため、まとめて 1 回にする */
const FLUSH_DELAY_MS = 1000;

function isPending(v: unknown): v is PendingIngest {
  const p = v as PendingIngest | null;
  return (
    typeof p?.id === "string" && typeof p.title === "string" &&
    Number.isInteger(p.attempts) && p.attempts >= 0 &&
    Array.isArray(p.done) && p.done.every((s) => s === "claims" || s === "topics") &&
    (p.vault === undefined || typeof p.vault === "string")
  );
}

/** 控えの保管庫が、いまの保管庫の対象か。欄が無い（古い控え）ものは対象にする */
export function matchesVault(item: PendingIngest, vault: string | null): boolean {
  return item.vault === undefined || item.vault === vault;
}

/** 再開の対象から、いま走っている・待っている id を除く（「続ける」の二重押し・手動の取り込みとの重なり） */
export function excludeRunning<T extends { id: string }>(items: T[], runningIds: ReadonlySet<string>): T[] {
  return items.filter((i) => !runningIds.has(i.id));
}

type PendingOptions = {
  /** いまの保管庫を見分ける文字列。控えるときに項目へ入れる */
  getVault?: () => string | null;
  /** pagehide / storage を受ける先（既定は window。無ければ何も受けない） */
  target?: Pick<EventTarget, "addEventListener"> | null;
  /** 画面が隠れているか（visibilitychange で即書くかの判定） */
  isHidden?: () => boolean;
  flushDelayMs?: number;
};

/** store が null なら何も控えない（localStorage が無い環境） */
export function createIngestPending(store: Store | null, opts: PendingOptions = {}) {
  // 一覧はメモリに持ち、読みは最初の 1 回だけ。書き込みはまとめる
  let map: Map<string, PendingIngest> | null = null;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // setItem が投げたら、この起動ではもう書かない（毎回投げ続けない）
  let writeBroken = false;
  let capWarned = false;
  // この起動で積んだ id（走っている・待っているもの。終われば外れる）
  const session = new Set<string>();

  const load = (): Map<string, PendingIngest> => {
    if (map) return map;
    map = new Map();
    try {
      const value: unknown = JSON.parse(store?.getItem(STORAGE_KEY) ?? "[]");
      if (Array.isArray(value)) for (const v of value) if (isPending(v)) map.set(v.id, v);
    } catch {
      // 壊れた控えは空として扱う
    }
    return map;
  };
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty || !store || writeBroken) { dirty = false; return; }
    dirty = false;
    try {
      const items = [...load().values()];
      if (items.length === 0) store.removeItem(STORAGE_KEY);
      else store.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (e) {
      // 控えられなくても取り込みは止めない
      writeBroken = true;
      console.warn("[ingest-pending] 控えを書けませんでした:", e);
    }
  };
  const markDirty = () => {
    dirty = true;
    if (!timer) timer = setTimeout(flush, opts.flushDelayMs ?? FLUSH_DELAY_MS);
  };
  const update = (id: string, change: (item: PendingIngest) => PendingIngest | null) => {
    if (!store) return;
    const m = load();
    const item = m.get(id);
    if (!item) return;
    const next = change(item);
    if (next) m.set(id, next);
    else { m.delete(id); session.delete(id); }
    markDirty();
  };

  const target = opts.target === undefined ? (typeof window !== "undefined" ? window : null) : opts.target;
  if (store && target) {
    // 閉じる・隠れるときは待たずに書く
    target.addEventListener("pagehide", flush);
    target.addEventListener("visibilitychange", () => {
      const hidden = opts.isHidden ? opts.isHidden() : typeof document !== "undefined" && document.visibilityState === "hidden";
      if (hidden) flush();
    });
    // ほかのタブが書いたら、メモリを読み直す
    target.addEventListener("storage", (e) => {
      const key = (e as StorageEvent).key;
      if (key !== null && key !== STORAGE_KEY) return;
      if (timer) { clearTimeout(timer); timer = null; }
      dirty = false;
      map = null;
    });
  }

  return {
    /** 待ち行列に積んだ。控えが残っている資料（続きの実行）は、始めた回数を引き継ぐ */
    add(id: string, title: string, done: IngestStep[] = []) {
      if (!store) return;
      const m = load();
      const prev = m.get(id);
      if (!prev && m.size >= MAX_PENDING_ITEMS) {
        if (!capWarned) {
          capWarned = true;
          console.warn(`[ingest-pending] 控えの上限（${MAX_PENDING_ITEMS} 件）を超えたため、これ以降は控えません`);
        }
        return;
      }
      let vault: string | null = null;
      try { vault = opts.getVault?.() ?? null; } catch { /* 保管庫が取れなくても控える */ }
      m.set(id, { id, title, done, attempts: prev?.attempts ?? 0, ...(vault !== null ? { vault } : {}) });
      session.add(id);
      markDirty();
    },
    /** 順番が来て動き始めた */
    start: (id: string) => update(id, (i) => ({ ...i, attempts: i.attempts + 1 })),
    /** 長い資料で区間を 1 つ読み終えた。進んでいる間は、止まった回数に数えない（続きから読めるため） */
    advanced: (id: string) => update(id, (i) => (i.attempts === 0 ? i : { ...i, attempts: 0 })),
    /** 1 つの仕事が済んだ。両方済んだら外れる */
    finish: (id: string, step: IngestStep) =>
      update(id, (i) => {
        const done = i.done.includes(step) ? i.done : [...i.done, step];
        return done.length === 2 ? null : { ...i, done };
      }),
    /** 失敗・停止・対象外。続きは回さない */
    drop: (id: string) => update(id, () => null),
    /** 待たずに書く（テスト・終了時用） */
    flush,
    /** この起動で積んだ id のうち、まだ終わっていないもの（走っている・待っているもの） */
    sessionIds: (): Set<string> => new Set([...session].filter((id) => load().has(id))),
    /** 控えの全件（読むだけ） */
    list: (): PendingIngest[] => [...load().values()],
    /**
     * 起動したとき: 続きを回すものと、あきらめるもの（控えから外す）に分ける。
     * vault を渡すと、その保管庫（と欄の無い古い控え）だけを対象にし、別の保管庫の控えは触らない。
     * onlyIds を渡すと、その id だけ（起動時に残っていたもの）を対象にする
     */
    takeForResume(scope?: { vault?: string | null; onlyIds?: ReadonlySet<string> }): { resume: PendingIngest[]; givenUp: PendingIngest[] } {
      const m = load();
      const scoped = [...m.values()].filter(
        (i) => (!scope?.onlyIds || scope.onlyIds.has(i.id)) && (scope?.vault === undefined || matchesVault(i, scope.vault)),
      );
      const resume = scoped.filter((i) => i.attempts < MAX_ATTEMPTS);
      const givenUp = scoped.filter((i) => i.attempts >= MAX_ATTEMPTS);
      if (givenUp.length > 0) {
        for (const g of givenUp) m.delete(g.id);
        markDirty();
      }
      return { resume, givenUp };
    },
  };
}

/**
 * 案内の行（トーストの 1 行）を作る。
 * デスクトップ版・Web 版は、起動時に自動では続きを回さない（AI の費用がかかる処理を、
 * 起動のたびに黙って始めないため）。代わりにこの行で件数を知らせ、「続ける」で始める。
 * 走っている行ではないので success・excludeFromCount にし、読まれる前に消えないよう keepOpen にする。
 * AI が使えない（未設定・標準の処理がオフ）ときと、件数が 0 のときは出さない（null）
 */
export function buildResumeOfferItem(opts: {
  id: string;
  message: string;
  actionLabel: string;
  aiReady: boolean;
  count: number;
  onContinue: () => void;
}): IngestToastItem | null {
  if (!opts.aiReady || opts.count <= 0) return null;
  return {
    id: opts.id,
    status: "success",
    noteTitle: opts.message,
    action: { label: opts.actionLabel, onClick: opts.onContinue },
    keepOpen: true,
    excludeFromCount: true,
  };
}

// iOS（__GRAPHIUM_IN_PROCESS_CORE__）は自動で続きから回す。デスクトップ版・Web 版も控えは持つが、続きは「続ける」を押したときだけ
export const ingestPending = createIngestPending(
  (() => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } })(),
  { getVault: currentScopeKey },
);
/** iOS: 前の起動が残した分。読み込んだ時点で固定し、今回の起動で積む分と混ぜない */
export const leftoverIngest = __GRAPHIUM_IN_PROCESS_CORE__
  ? ingestPending.takeForResume()
  : { resume: [] as PendingIngest[], givenUp: [] as PendingIngest[] };
/** デスクトップ版・Web 版: 起動時に残っていた控えの id（案内の対象。今回の起動で積む分と混ぜない） */
export const launchPendingIds: ReadonlySet<string> = __GRAPHIUM_IN_PROCESS_CORE__
  ? new Set<string>()
  : new Set(ingestPending.list().map((i) => i.id));
