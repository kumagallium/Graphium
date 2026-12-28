// 共有ライブラリの単一の入口（モジュール単位のシングルトン）
//
// なぜ作ったか:
//   Library ビュー・引用ピッカー・語彙索引・埋め込みが、それぞれ独立に
//   loadAllSharedEntries で共有ルートを全件読みしていた。読む主体が増えるほど
//   同じフォルダを何度も舐め、しかも「共有した／解除した」の反映タイミングが
//   画面ごとにバラバラになる。読みを 1 本にまとめ、変化は
//   notifySharedLibraryChanged() の通知 1 本で表す。
//
// 設計:
//   - lexicalSearch サービスと同じ作法のシングルトン（React に依存しない本体 +
//     useSyncExternalStore の薄いフック）
//   - refresh は進行中の Promise を共有して重複読みを防ぐ。読んでいる最中に
//     変化通知が来たら、終わってからもう一度だけ読み直す（取りこぼし防止）
//   - readSharedEntryBody は `id|hash` をキーに小さな LRU で本文を持つ。
//     語彙索引・埋め込み・プレビューが同じ本文を続けて読むため
//   - hash が合わなかった id は mismatched に貯める（設定の索引カードで見せる）
//   - 本文を読んだついでに拾える値（フォルダ・チェックの件数）は derived に貯め、localStorage に
//     残す。一覧は本文を読まずに描くので、読めた分だけ表に出せるようにする
//     （新しい読み取りは足さない — 語彙索引レーンが読む経路に相乗りする）

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  LocalFolderSharedProvider,
  getSharedFolders,
  rememberSharedRootRemote,
  type SharedEntry,
  type SharedEntryContent,
  type SharedEntryType,
} from "../../lib/storage/shared";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import { __clearOwnSharedBodiesForTest } from "../../lib/storage/shared/own-body";
import { __clearOwnCopyRootsForTest, getOwnCopyRoot, readOwnCopyRoots, rememberOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { isTauri } from "../../lib/platform";
import { loadAllSharedEntries, type SharedLibraryLoadResult } from "./shared-library-loader";
import { extractSharedDerivedMeta, type SharedDerivedMeta } from "./shared-entry-source";
import { hasListedCopy } from "./folder-share-plan";
import { parseChecklistCount } from "./checklist-count";
import { ownGet, ownSet } from "../../lib/own-table";

/** 本文由来のメタを id ごとに覚えたもの。hash はそれを読んだときのエントリの hash */
export type SharedDerivedMetaMap = Record<string, SharedDerivedMeta & { hash: string }>;

export type SharedLibrarySnapshot = {
  /**
   * 既定の共有先（登録した共有フォルダの 1 件目。未設定 / 非デスクトップなら null）。
   * 新しく共有するものの置き場所。エントリの置き場所は entryRoots で引く
   */
  root: string | null;
  /** 読み出した共有フォルダのパス（登録順。1 件目 = root） */
  roots: string[];
  /** エントリ id → そのエントリがある共有フォルダのパス */
  entryRoots: Record<string, string>;
  /** 同じ id が 2 つ以上の共有フォルダで見つかったもの（id → 見つかったフォルダ） */
  duplicateRoots?: Record<string, string[]>;
  /** 形が読めず一覧から外したファイルの数（全フォルダの合計） */
  unreadable?: number;
  /** 読めないファイルがあった共有フォルダ */
  unreadableRoots?: string[];
  /** 読めなかったファイルの id（全フォルダ。分かるものだけ） */
  skippedIds?: string[];
  /** 読めないファイルのうち id の分からないものがあった共有フォルダ */
  unidentifiedRoots?: string[];
  /** 読み落としを数えきれなかった共有フォルダがある */
  truncated?: boolean;
  /**
   * 既定の共有先以外で読めなかった共有フォルダ（パス → 理由）。
   * 既定の共有先のエラーは従来どおり errors に type ごとに入る（届かないときの案内もそちら）
   */
  folderErrors: Record<string, string>;
  /** 全 type の active エントリ（type ごとに updated_at 降順） */
  entries: SharedEntry[];
  /** type 単位の読み出しエラー */
  errors: Partial<Record<SharedEntryType, string>>;
  /** 最後に読み終えた時刻（未読なら null） */
  loadedAt: string | null;
  loading: boolean;
  /** 本文の hash が entry.hash と合わなかったエントリ id */
  mismatched: string[];
  /**
   * 本文を読んだときに拾えた派生メタ（id → 値）。
   * `extra` に情報が無い古い共有エントリを補うための控えで、hash が変わったら
   * 古い値は使わない（読み直せば入れ替わる）。
   */
  derived: SharedDerivedMetaMap;
};

export type SharedLibraryLoader = (root: string) => Promise<SharedLibraryLoadResult>;

/** 共有フォルダ 1 件の読み出し結果（落ちたときは error だけ） */
type FolderLoad = { root: string; result: SharedLibraryLoadResult | null; error: string | null };
/** provider.read 相当（テストで差し替える） */
export type SharedEntryReader = (root: string, id: string) => Promise<SharedEntryContent>;

/** 本文キャッシュの上限（件）。プレビュー用の本文が数 MB になることもあるので小さく保つ */
const BODY_CACHE_LIMIT = 64;

/** 派生メタの保存先。本文と違って 1 件が数十バイトなので localStorage で足りる */
const DERIVED_META_KEY = "graphium-shared-derived-meta";

const EMPTY: SharedLibrarySnapshot = {
  root: null,
  roots: [],
  entryRoots: {},
  folderErrors: {},
  entries: [],
  errors: {},
  loadedAt: null,
  loading: false,
  mismatched: [],
  derived: {},
};

/**
 * localStorage の中身を派生メタとして読む（形が違うものは黙って捨てる）。
 * 壊れた JSON・旧形式でも一覧が落ちてはいけないので、1 件ずつ形を確かめる。
 * テストからも使えるよう export している。
 */
export function parseDerivedMetaStore(raw: string | null): SharedDerivedMetaMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SharedDerivedMetaMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const { hash, noteContexts, checklist } = value as {
        hash?: unknown;
        noteContexts?: unknown;
        checklist?: unknown;
      };
      if (typeof hash !== "string" || !hash) continue;
      if (!Array.isArray(noteContexts)) continue;
      // 件数はあとから足した項目。無い・形が違う控えは、件数だけ落として残す
      const count = parseChecklistCount(checklist);
      ownSet(out, id, {
        hash,
        noteContexts: noteContexts.filter((c): c is string => typeof c === "string"),
        ...(count ? { checklist: count } : {}),
      });
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 全 SharedEntryType。satisfies で Record を要求しているので、type が増えたら
 * ここが型エラーになって気づける。
 */
const ALL_ENTRY_TYPES = Object.keys({
  note: 0,
  reference: 0,
  "data-manifest": 0,
  template: 0,
  knowledge: 0,
  report: 0,
  comment: 0,
  proposal: 0,
} satisfies Record<SharedEntryType, number>) as SharedEntryType[];

function readPersistedDerivedMeta(): SharedDerivedMetaMap {
  try {
    return parseDerivedMetaStore(localStorage.getItem(DERIVED_META_KEY));
  } catch {
    // localStorage が使えない環境（プライベートモード等）では控えを持たないだけ
    return {};
  }
}

function persistDerivedMeta(map: SharedDerivedMetaMap): void {
  try {
    localStorage.setItem(DERIVED_META_KEY, JSON.stringify(map));
  } catch {
    /* 容量超過・無効化。控えなので落とさない */
  }
}

/** type ごとの配列を「note → reference → data-manifest → template → knowledge → report」の順に平坦化する */
function flatten(result: SharedLibraryLoadResult): SharedEntry[] {
  return Object.values(result.entries).flat();
}

class SharedLibraryStore {
  private snapshot: SharedLibrarySnapshot = EMPTY;
  private listeners = new Set<() => void>();
  /** 書いた id → 通し番号。それより後に始めた読み込みが終われば消す */
  private written = new Map<string, number>();
  private writeSeq = 0;

  isJustWritten(id: string): boolean {
    return this.written.has(id);
  }

  noteWritten(id: string): void {
    this.written.set(id, ++this.writeSeq);
    this.emit({});
  }
  private inFlight: Promise<SharedLibrarySnapshot> | null = null;
  /** 読み出し中に来た変更通知（終わったらもう一度読む） */
  private staleWhileLoading = false;
  private loaderOverride: SharedLibraryLoader | null = null;
  private readerOverride: SharedEntryReader | null = null;
  private rootOverride: string[] | undefined = undefined;
  /** `${id}|${hash}` → 本文（LRU: Map の挿入順を使う） */
  private bodyCache = new Map<string, { body: Uint8Array; verified: boolean }>();

  constructor() {
    // 起動時に前回までに読めた派生メタを復元する（一覧を開いた直後から列が埋まる）
    this.snapshot = { ...EMPTY, derived: readPersistedDerivedMeta() };
  }

  getSnapshot = (): SharedLibrarySnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<SharedLibrarySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        /* 購読側の例外で他の購読者を止めない */
      }
    }
  }

  /**
   * 登録した共有フォルダのパス（登録順）。デスクトップ（Tauri）以外では常に空
   * （共有はローカルフォルダの読み書きが前提）。
   */
  currentRoots(): string[] {
    if (this.rootOverride !== undefined) return this.rootOverride;
    if (!isTauri()) return [];
    return getSharedFolders()
      .map((f) => f.root)
      .filter((r) => r && r.trim());
  }

  /** 既定の共有先（1 件目）。未設定なら null */
  currentRoot(): string | null {
    return this.currentRoots()[0] ?? null;
  }

  /** エントリがある共有フォルダ。まだ読めていなければ null */
  rootOf(id: string): string | null {
    return ownGet(this.snapshot.entryRoots, id) ?? null;
  }

  async refresh(): Promise<SharedLibrarySnapshot> {
    const roots = this.currentRoots();
    const root = roots[0] ?? null;
    if (!root) {
      // ルートが外れたら本文キャッシュも捨てる（別ルートの本文を返さない）
      this.bodyCache.clear();
      this.emit({ ...EMPTY, loadedAt: this.snapshot.loadedAt });
      return this.snapshot;
    }
    if (this.inFlight) return this.inFlight;
    const load = this.loaderOverride ?? loadAllSharedEntries;
    this.emit({ loading: true });
    const startSeq = this.writeSeq;
    this.inFlight = (async () => {
      try {
        // 共有フォルダは互いに独立なので並べて読む。1 つが届かなくても他は出す
        const loads: FolderLoad[] = await Promise.all(
          roots.map(async (r) => {
            try {
              return { root: r, result: await load(r), error: null };
            } catch (e) {
              return { root: r, result: null, error: e instanceof Error ? e.message : String(e) };
            }
          }),
        );
        const entries: SharedEntry[] = [];
        const entryRoots: Record<string, string> = {};
        const folderErrors: Record<string, string> = {};
        const foundRoots = new Map<string, string[]>();
        let unreadable = 0;
        const unreadableRoots: string[] = [];
        const skippedIds = new Set<string>();
        const unidentifiedRoots: string[] = [];
        let truncated = false;
        let errors: Partial<Record<SharedEntryType, string>> = {};
        for (const [i, l] of loads.entries()) {
          // 実ローダーは type ごとに try/catch するので、フォルダに届かなくても throw せず
          // 「全 type がエラー」で返ってくる。これも丸ごと読めなかったものとして扱う
          if (l.result && ALL_ENTRY_TYPES.every((type) => l.result!.errors[type])) {
            l.error = Object.values(l.result.errors).find((m): m is string => !!m) ?? "";
            l.result = null;
          }
          if (!l.result) {
            if (i === 0) {
              // 既定の共有先が丸ごと読めないときは、従来どおり全 type に同じ理由を立てる
              // （type ごとにエラーを出す画面のタブが嘘をつかないように）
              for (const type of ALL_ENTRY_TYPES) errors[type] = l.error ?? "";
            } else {
              ownSet(folderErrors, l.root, l.error ?? "");
            }
            // 前回読めていた分は残す（一時的なマウント外れで一覧や索引から消さない）
            for (const e of this.snapshot.entries) {
              if (ownGet(this.snapshot.entryRoots, e.id) !== l.root || ownGet(entryRoots, e.id)!) continue;
              ownSet(entryRoots, e.id, l.root);
              entries.push(e);
            }
            continue;
          }
          const typeErrors = Object.values(l.result.errors).filter((m): m is string => !!m);
          if (i === 0) errors = l.result.errors;
          else if (typeErrors.length > 0) ownSet(folderErrors, l.root, typeErrors[0]);
          const invalid = l.result.unreadable ?? 0;
          const invalidIds = l.result.unreadableIds ?? [];
          const skipped = l.result.skippedIds ?? [];
          unreadable += invalid + skipped.length;
          if (invalid + skipped.length > 0) unreadableRoots.push(l.root);
          if (invalid > invalidIds.length) unidentifiedRoots.push(l.root);
          for (const id of [...invalidIds, ...skipped]) skippedIds.add(id);
          if (l.result.truncated) truncated = true;
          for (const e of flatten(l.result)) {
            const seenIn = foundRoots.get(e.id);
            // 数えるのはフォルダの数（1 つのフォルダの中の 2 種類は重複にしない）
            if (seenIn) {
              if (!seenIn.includes(l.root)) seenIn.push(l.root);
            } else foundRoots.set(e.id, [l.root]);
            // 同じ id が 2 つのフォルダにあるとき（同じ共有を別名で二重登録した等）は先の方を採る。
            // ただし自分が出した先の控えがあれば、そちらを採る
            if (ownGet(entryRoots, e.id)) {
              if (ownGet(entryRoots, e.id) !== l.root && getOwnCopyRoot(e.id) === l.root) {
                ownSet(entryRoots, e.id, l.root);
                entries[entries.findIndex((x) => x.id === e.id)] = e;
              }
              continue;
            }
            ownSet(entryRoots, e.id, l.root);
            entries.push(e);
          }
          // 届いている今のうちに、どのサーバーの共有かを控える（マウントが外れたときの
          // 「再接続」ボタンの行き先）。失敗しても読み込みには影響しない
          if (typeErrors.length === 0) void rememberSharedRootRemote(l.root);
        }
        for (const [id, seq] of this.written) if (seq <= startSeq) this.written.delete(id);
        const alive = new Set(entries.map((e) => e.id));
        // 1 つも読めなかったときは「読み終えた時刻」を進めない（索引側が空一覧で走らないため）
        const anyLoaded = loads.some((l) => l.result !== null);
        this.emit({
          root,
          roots,
          entries,
          entryRoots,
          duplicateRoots: Object.fromEntries([...foundRoots].filter(([, r]) => r.length > 1)),
          unreadable,
          unreadableRoots,
          skippedIds: [...skippedIds],
          unidentifiedRoots,
          truncated,
          folderErrors,
          errors,
          loadedAt: anyLoaded ? new Date().toISOString() : this.snapshot.loadedAt,
          loading: false,
          // 消えたエントリの不一致記録は持ち越さない
          mismatched: this.snapshot.mismatched.filter((id) => alive.has(id)),
          // 共有から消えた id の派生メタも同様に落とす（控えが無限に育たないように）
          derived: this.pruneDerived(alive),
        });
      } finally {
        this.inFlight = null;
      }
      return this.snapshot;
    })();
    const done = await this.inFlight;
    // 読んでいる間に共有・共有解除が起きていたら、もう一度だけ読み直す
    if (this.staleWhileLoading) {
      this.staleWhileLoading = false;
      return this.refresh();
    }
    return done;
  }

  /**
   * 呼んだ時点より後の状態を読む。進行中の読み込みは、始まった後の変化を含まないことがあるので、
   * 終わるのを待ってから読み直す
   */
  async reload(): Promise<SharedLibrarySnapshot> {
    if (this.inFlight) await this.inFlight;
    return this.refresh();
  }

  notifyChanged(): void {
    if (this.inFlight) {
      this.staleWhileLoading = true;
      return;
    }
    void this.refresh();
  }

  async readBody(entry: SharedEntry): Promise<{ body: Uint8Array; verified: boolean }> {
    const key = `${entry.id}|${entry.hash}`;
    const cached = this.bodyCache.get(key);
    if (cached) {
      // LRU: 触ったものを末尾へ
      this.bodyCache.delete(key);
      this.bodyCache.set(key, cached);
      return cached;
    }
    // エントリがあるフォルダから読む（まだ一覧を読んでいなければ既定の共有先）
    const root = this.rootOf(entry.id) ?? this.currentRoot();
    if (!root) throw new Error("shared root is not configured");
    const read = this.readerOverride ?? ((r: string, id: string) => new LocalFolderSharedProvider(r).read(id));
    const content = await read(root, entry.id);
    // hash は「読み出したメタデータ + 本体」から計算し、こちらが持っている
    // entry.hash（索引の fingerprint に使う値）と突き合わせる。
    // 読んでいる間に上書きされた場合もここで不一致として落ちる（次の refresh で拾い直す）
    const actual = await computeSharedEntryHash(content.entry, content.body);
    const verified = actual === entry.hash;
    const value = { body: content.body, verified };
    this.bodyCache.set(key, value);
    while (this.bodyCache.size > BODY_CACHE_LIMIT) {
      const oldest = this.bodyCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.bodyCache.delete(oldest);
    }
    this.setMismatched(entry.id, !verified);
    // 本文を読んだこの経路にだけ相乗りして派生メタを更新する（読み取りは増やさない）
    this.recordDerivedMeta(entry, content.body, verified);
    return value;
  }

  /** 共有から消えた id を落とした派生メタを返す（変化が無ければ同じ参照） */
  private pruneDerived(alive: Set<string>): SharedDerivedMetaMap {
    const current = this.snapshot.derived;
    const ids = Object.keys(current);
    const kept = ids.filter((id) => alive.has(id));
    if (kept.length === ids.length) return current;
    const next: SharedDerivedMetaMap = {};
    for (const id of kept) ownSet(next, id, ownGet(current, id)!);
    persistDerivedMeta(next);
    return next;
  }

  private recordDerivedMeta(entry: SharedEntry, body: Uint8Array, verified: boolean): void {
    const meta = extractSharedDerivedMeta(entry, body, verified);
    if (!meta) return;
    const prev = ownGet(this.snapshot.derived, entry.id)!;
    if (
      prev &&
      prev.hash === entry.hash &&
      prev.noteContexts.length === meta.noteContexts.length &&
      prev.noteContexts.every((c, i) => c === meta.noteContexts[i]) &&
      prev.checklist?.checked === meta.checklist?.checked &&
      prev.checklist?.total === meta.checklist?.total
    ) {
      return; // 同じ値なら再描画を起こさない
    }
    const next: SharedDerivedMetaMap = {
      ...this.snapshot.derived,
      [entry.id]: { hash: entry.hash, ...meta },
    };
    persistDerivedMeta(next);
    this.emit({ derived: next });
  }

  private setMismatched(id: string, bad: boolean): void {
    const has = this.snapshot.mismatched.includes(id);
    if (bad === has) return;
    this.emit({
      mismatched: bad ? [...this.snapshot.mismatched, id] : this.snapshot.mismatched.filter((x) => x !== id),
    });
  }

  __setForTest(
    loader: SharedLibraryLoader | null,
    options: { root?: string | null; roots?: string[]; reader?: SharedEntryReader | null } = {},
  ): void {
    this.loaderOverride = loader;
    this.readerOverride = options.reader ?? null;
    this.rootOverride =
      "roots" in options && options.roots
        ? options.roots
        : "root" in options
          ? options.root
            ? [options.root]
            : []
          : undefined;
    this.inFlight = null;
    this.staleWhileLoading = false;
    this.written.clear();
    this.bodyCache.clear();
    this.snapshot = EMPTY;
    this.listeners.clear();
    __clearOwnCopyRootsForTest();
    __clearOwnSharedBodiesForTest();
    // 派生メタの控えもテストごとに捨てる（前のテストの値が次に漏れないように）
    try {
      localStorage.removeItem(DERIVED_META_KEY);
    } catch {
      /* localStorage が無い環境 */
    }
  }
}

const store = new SharedLibraryStore();

/** 現在のスナップショット（React 外からも読める） */
export function getSharedLibrarySnapshot(): SharedLibrarySnapshot {
  return store.getSnapshot();
}

/**
 * 共有ルートを読み直す。進行中なら同じ Promise を返す（重複読み防止）。
 * ルート未設定・非デスクトップでは空スナップショットになる。
 */
export function refreshSharedLibrary(): Promise<SharedLibrarySnapshot> {
  return store.refresh();
}

/** 呼んだ時点より後の状態を読み直す（進行中の読み込みの結果を使わない） */
export function reloadSharedLibrary(): Promise<SharedLibrarySnapshot> {
  return store.reload();
}

export function subscribeSharedLibrary(listener: () => void): () => void {
  return store.subscribe(listener);
}

/**
 * 共有ライブラリが変わったことを知らせる（共有・共有解除・一括共有・素材共有の完了後、
 * Library の再読み込みボタン、共有ルート／スイッチの変更時）。
 * ここが唯一の通知経路で、購読側（Library・引用ピッカー・語彙索引の追従）が反応する。
 */
export function notifySharedLibraryChanged(): void {
  store.notifyChanged();
}

/**
 * エントリ本文を読む。`entry.hash` と読み出した内容の hash を突き合わせ、
 * 一致したかを verified で返す（不一致でも本文は返す — 表示はできる）。
 */
export function readSharedEntryBody(entry: SharedEntry): Promise<{ body: Uint8Array; verified: boolean }> {
  return store.readBody(entry);
}

/**
 * 共有エントリのフォルダ（共有した時点の noteContexts）を引く唯一のヘルパー。
 * 表・検索・詳細のどこから見ても同じ値になるよう、優先順位をここ 1 か所に閉じる:
 *   1. `extra.noteContexts`（共有時に書かれたもの。文字列配列のときだけ採る）
 *   2. 本文から拾った派生メタ（hash が一致するときだけ。古い共有エントリの補完）
 *   3. 空配列（＝未分類）
 */
export function getSharedNoteContexts(entry: SharedEntry, snapshot: SharedLibrarySnapshot): string[] {
  const raw = (entry.extra as Record<string, unknown> | undefined)?.noteContexts;
  if (Array.isArray(raw)) return raw.filter((c): c is string => typeof c === "string" && c.trim() !== "");
  const derived = ownGet(snapshot.derived, entry.id)!;
  // hash が違う＝別の版を読んだときの値。表示に使うと嘘になるので捨てる
  if (derived && derived.hash === entry.hash) return derived.noteContexts;
  return [];
}

/** 既定の共有先（デスクトップかつ設定済みのときだけ非 null） */
export function getSharedLibraryRoot(): string | null {
  return store.currentRoot();
}

/** 直近の読み出しで、そのフォルダに読めなかった種類があったか */
function isFolderUnread(snap: SharedLibrarySnapshot, root: string): boolean {
  return root === snap.root ? Object.keys(snap.errors).length > 0 : ownGet(snap.folderErrors, root) !== undefined;
}

/**
 * エントリがある共有フォルダのパス。再共有・共有解除・コメント・提案・引用・複製など、
 * 既にあるエントリに対する操作はこれを使う（既定の共有先とは限らない）。
 * まだ一覧を読んでいない id は既定の共有先を返す（1 件だけ登録している人は従来どおり）。
 * 自分の出した先の控えがあり、そのフォルダが読めていないときは控えを返す
 * （ほかのフォルダの同じ id へ操作が向かないように）。
 */
export function getSharedEntryRoot(id: string | null | undefined): string | null {
  if (id) {
    const recorded = getOwnCopyRoot(id);
    if (recorded && store.currentRoots().includes(recorded) && isFolderUnread(store.getSnapshot(), recorded)) {
      return recorded;
    }
    const r = store.rootOf(id);
    if (r) return r;
  }
  return store.currentRoot();
}

/** 自分の共有コピーへの操作の行き先。決まらないときは理由を返す */
export type OwnCopyDecision =
  | { root: string }
  /** 読めないものがあって、どこにあるか言い切れない */
  | { root: null; reason: "unreadable" }
  /** 複数のフォルダにある、または出した先と違うフォルダにだけある */
  | { root: null; reason: "elsewhere"; folders: string[] }
  /** 出した先の控えが無く、どのフォルダにも無い（共有をやめた後など）。置き場を選び直す */
  | { root: null; reason: "unplaced" }
  /** 控えの共有フォルダが登録に無い（外した・パスを変えた）。置き場を選び直す */
  | { root: null; reason: "unregistered" };

/**
 * この id の居場所について、一覧が言い切れないか。
 * ほかの id の読めないファイルは数えない。id の分からない読めないファイルは、
 * そのフォルダが見えている置き場所（known）でなければ、この id かもしれないものとして扱う。
 */
function isUncertainAbout(snap: SharedLibrarySnapshot, id: string, known: string | undefined): boolean {
  return (
    Object.keys(snap.errors).length > 0 ||
    Object.keys(snap.folderErrors).length > 0 ||
    snap.truncated === true ||
    (snap.skippedIds ?? []).includes(id) ||
    (snap.unidentifiedRoots ?? []).some((r) => r !== known)
  );
}

/** 読めないものがあって、この id がほかにも残っているかもしれないか（共有をやめるときの知らせ用） */
export function mayHaveUnseenCopy(id: string): boolean {
  return isUncertainAbout(store.getSnapshot(), id, undefined);
}

/**
 * 写しが登録済みのどの共有フォルダにも無いと言い切れるか（共有をやめた後など）。
 * 読み込み前・一部でも読めないとき・控えが登録を外したフォルダを指すときは言い切らない
 * （共有済みの見せ方のままにする）。読み直しの間は、直前に読み終えた一覧で答える
 */
export function isSharedCopyGone(id: string): boolean {
  return goneSharedIds([id]).length > 0;
}

/** isSharedCopyGone をまとめて。共有先の一覧と控えは 1 回だけ読む */
export function goneSharedIds(ids: readonly string[]): string[] {
  const snap = store.getSnapshot();
  if (ids.length === 0 || snap.loadedAt === null) return [];
  const roots = store.currentRoots();
  // 登録を変えた直後の古い一覧では決めない
  if (roots.length === 0 || snap.roots.length !== roots.length || snap.roots.some((r, i) => r !== roots[i])) return [];
  const recorded = readOwnCopyRoots();
  return ids.filter((id) => {
    const at = ownGet(recorded, id);
    if (at && !roots.includes(at)) return false;
    // 書いた後、まだ読み直していないものは「ある」側
    if (store.isJustWritten(id)) return false;
    return !isUncertainAbout(snap, id, undefined) && !hasListedCopy(snap.entryRoots, id);
  });
}

/** 共有先へ書けたことを知らせる（読み直すまで「写しが無い」と言わない） */
export function noteSharedCopyWritten(id: string): void {
  store.noteWritten(id);
}

/** 一覧を読むまでは判定できないので、まだなら読みに行く */
function useLoadedSharedLibrary(wanted: boolean): void {
  useEffect(() => {
    const snap = store.getSnapshot();
    if (wanted && store.currentRoot() && snap.loadedAt === null && !snap.loading) void store.refresh();
  }, [wanted]);
}

/** React 用。答えが変わったときだけ描き直す */
export function useSharedCopyGone(id: string | null | undefined): boolean {
  useLoadedSharedLibrary(!!id);
  return useSyncExternalStore(
    store.subscribe,
    () => !!id && isSharedCopyGone(id),
    () => false,
  );
}

/** 一覧の印の版。写しが無い共有 id の集合を返す（中身が変わったときだけ描き直す） */
export function useGoneSharedIds(ids: readonly string[]): ReadonlySet<string> {
  useLoadedSharedLibrary(ids.length > 0);
  const key = useSyncExternalStore(
    store.subscribe,
    () => goneSharedIds(ids).join("\n"),
    () => "",
  );
  return useMemo(() => new Set(key ? key.split("\n") : []), [key]);
}

/** この id が見えている共有フォルダ */
export function sharedRootsHolding(id: string): string[] {
  const snap = store.getSnapshot();
  const known = ownGet(snap.entryRoots, id)!;
  return [...new Set([...(ownGet(snap.duplicateRoots, id) ?? []), ...(known ? [known] : [])])];
}

/**
 * 自分の共有コピー（sharedRef.id）への操作の行き先。
 *   - 出した先の控えがあり、そのフォルダが登録に無い → 決めない（置き場を選び直す。
 *     残りのフォルダが 1 件でも、そこに同じ id が見えていても同じ）
 *   - 出した先の控えがある
 *       - 控えのフォルダに見えている → そのフォルダ（読めなければ決めない）
 *       - 見えていない: 言い切れないときは決めない。どこにも無い → 控えのフォルダ。
 *         ほかのフォルダにだけある → 決めない（黙って移さない）
 *   - 控えが無い
 *       - 複数のフォルダにある → 決めない（どれが自分の出した先か分からない）
 *       - 1 か所にある: 言い切れる → そこ（以後のために控える）。言い切れない → 共有フォルダが
 *         2 件以上なら決めない
 *       - どこにも無い: 言い切れなければ決めない。言い切れても、共有フォルダが 2 件以上なら
 *         置き場を選び直す（狭い範囲に出していた本文を、黙って既定の共有先へ出さないため）。
 *         1 件なら既定の共有先
 *
 * 他の人の共有物（options.others）は、利用者が画面で選んだ相手へ書くので、無関係なフォルダが
 * 読めなくても止めない。複数のフォルダに見えるとき・その共有物自体が読めないときは決めない。
 *
 * @param options.remember 1 か所に決まったときに控えるか（他の人の共有物には false）
 */
export function decideOwnCopyRoot(
  id: string,
  defaultRoot: string | null = store.currentRoot(),
  options: { remember?: boolean; others?: boolean } = {},
): OwnCopyDecision {
  const snap = store.getSnapshot();
  const roots = store.currentRoots();
  const known = ownGet(snap.entryRoots, id)!;
  const foundIn = sharedRootsHolding(id);
  const recorded = getOwnCopyRoot(id);
  const unreadable: OwnCopyDecision = { root: null, reason: "unreadable" };
  // 出した先が登録から外れた（パスを変えた）ときは、前と違うフォルダへ黙って書かない。
  // 他の人の共有物は控えに頼らず、見えている相手へ書く
  if (recorded && !roots.includes(recorded) && !options.others) return { root: null, reason: "unregistered" };
  if (recorded && roots.includes(recorded)) {
    if (ownGet(snap.folderErrors, recorded) !== undefined) return unreadable;
    if (foundIn.includes(recorded)) return { root: recorded };
    if (isUncertainAbout(snap, id, undefined)) return unreadable;
    return foundIn.length === 0 ? { root: recorded } : { root: null, reason: "elsewhere", folders: foundIn };
  }
  if (ownGet(snap.duplicateRoots, id)) {
    const rest = options.others ? foundIn : foundIn.filter((r) => r !== defaultRoot);
    return { root: null, reason: "elsewhere", folders: rest.length > 0 ? rest : foundIn };
  }
  const uncertain =
    options.others && known
      ? (snap.skippedIds ?? []).includes(id) || isFolderUnread(snap, known)
      : isUncertainAbout(snap, id, known);
  if (known) {
    // 言い切れるときだけ控える（一時的に見えない間の推定を固定しない）
    if (!uncertain) {
      if (options.remember !== false) rememberOwnCopyRoot(id, known);
      return { root: known };
    }
    return roots.length > 1 ? unreadable : { root: known };
  }
  if (roots.length > 1) return uncertain ? unreadable : { root: null, reason: "unplaced" };
  return defaultRoot ? { root: defaultRoot } : unreadable;
}

/**
 * 開いている自分の共有ノートを、そのフォルダにある中身のまま書き直す操作（更新の受け付けの切り替え・
 * 前の版へ戻す）の行き先。手元の本文は出ていかないので、控えが無くて言い切れないだけなら、
 * 画面で開いているフォルダに書く（控えは残さない）
 */
export function decideOpenedCopyRoot(id: string, openedRoot: string): OwnCopyDecision {
  const decision = decideOwnCopyRoot(id, openedRoot);
  if (decision.root !== null || decision.reason !== "unreadable") return decision;
  return decideOwnCopyRoot(id, openedRoot, { remember: false, others: true });
}

/**
 * 自分の共有コピーを更新するときの書き込み先（規則は decideOwnCopyRoot）。
 * 決まらないときは null（書かずに失敗させる。文言は own-copy-message.ts）
 */
export function resolveOwnCopyRoot(id: string, defaultRoot: string | null = store.currentRoot()): string | null {
  return decideOwnCopyRoot(id, defaultRoot).root;
}

/**
 * エントリの置き場所を引く前に、一覧を読み終えておく。
 * 共有フォルダが 2 件以上あるときだけ意味がある（1 件なら読まなくても置き場所は決まる）。
 * まだ一度も読んでいない・読んでいる途中・登録が変わった直後は、読み終えるまで待つ。
 * これをしないと、起動直後に既定の共有先へ倒れて、引用を「見つからない」と誤判定したり、
 * 別フォルダにある自分の共有コピーを既定の共有先へ二重に作ったりする。
 */
export async function ensureSharedEntryRoots(): Promise<void> {
  const roots = store.currentRoots();
  if (roots.length <= 1) return;
  const snap = store.getSnapshot();
  const sameRoots = snap.roots.length === roots.length && snap.roots.every((r, i) => r === roots[i]);
  if (snap.loadedAt !== null && !snap.loading && sameRoots) return;
  await store.refresh();
}

/** getSharedEntryRoot の、一覧を読み終えてから引く版（書き込み・引用の解決はこちら） */
export async function resolveSharedEntryRoot(id: string | null | undefined): Promise<string | null> {
  await ensureSharedEntryRoots();
  return getSharedEntryRoot(id);
}

/** React 用。スナップショットは変化時だけ差し替わるので参照比較で足りる */
export function useSharedLibrary(): SharedLibrarySnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/** type ごとに束ね直す（Library ビューのタブ用。ローダーの並び順を保つ） */
export function groupSharedEntriesByType(entries: SharedEntry[]): Record<SharedEntryType, SharedEntry[]> {
  const out: Record<SharedEntryType, SharedEntry[]> = {
    note: [],
    reference: [],
    "data-manifest": [],
    template: [],
    knowledge: [],
    report: [],
    comment: [],
    proposal: [],
  };
  for (const e of entries) out[e.type]?.push(e);
  return out;
}

/** テスト / Storybook 用: ローダー・ルート・本文リーダーを差し替えて状態を初期化する */
export function __setSharedLibraryLoaderForTest(
  loader: SharedLibraryLoader | null,
  options: { root?: string | null; roots?: string[]; reader?: SharedEntryReader | null } = {},
): void {
  store.__setForTest(loader, options);
}
