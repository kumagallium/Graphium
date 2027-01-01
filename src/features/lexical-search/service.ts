// 語彙インデックスのサービス（シングルトン）
//
// 役割:
// - 起動時に IndexedDB のスナップショットを復元し（無ければ空から）、同期 API で検索できる状態を保つ
// - ノート / Wiki / 素材の投入・削除を受け付け、変更をデバウンスして永続化する
// - 「望ましいソース一覧」との突き合わせ（reconcile）で、足りない・古い分だけを
//   バックグラウンドで索引し、消えた分を外す。UI スレッドを塞がないよう 1 件ごとに譲る
//
// 検索は同期（`search()`）。索引が未ロードなら空配列を返すだけで、呼び出し側は
// 「まだ無い」を気にせず使える（Cmd-K の打鍵ごとに await しない）。

import {
  LexicalIndex,
  type LexicalHit,
  type LexicalSearchOptions,
  type LexicalSourceInput,
  type LexicalSourceKind,
  type LexicalSourceSummary,
  type LexicalChunkView,
  type LexicalTermStat,
} from "./lexical-index";
import { yieldToEventLoop } from "../data-import/large-file";
import { lexicalIndexStore } from "./index-store";
import { chunkNoteDocument, chunkPlainText } from "./chunk";
import type { GraphiumDocument } from "../../lib/document-types";

export type LexicalStatus = {
  state: "idle" | "loading" | "ready" | "indexing" | "error";
  /** 索引済みソース数 */
  sources: number;
  /** 索引済みチャンク数 */
  documents: number;
  /** reconcile で残っている件数（indexing 中のみ意味を持つ） */
  pending: number;
  /** 直近の reconcile で処理した件数（進捗表示用） */
  processed: number;
  lastError?: string;
  /** 最後に永続化した時刻 */
  savedAt?: string;
  /** reset のたびに増える世代番号。購読側はこれが変わったら reconcile し直す */
  generation: number;
  /**
   * 検索の結果が変わりうるたびに増える番号（追加・差し替え・削除・作り直し・保存先の切り替え）。
   * 件数では、同じ数のままの差し替えを見分けられない。進捗や保存だけでは増えない
   */
  revision: number;
  /**
   * まだ一度も索引に載っていない資料が、これから読まれる種類（予約した時点から、読み終わるまで）。
   * state は予約中（同期の待ち時間）も "ready" なので、「もう増えない」の判定には使えない。
   * すでに載っている資料の更新は含めない（保存のたびに「準備中」にしない）
   */
  awaitingKinds: readonly LexicalSourceKind[];
};

const NO_KINDS: readonly LexicalSourceKind[] = [];

export type DesiredSource = {
  kind: LexicalSourceKind;
  sourceId: string;
  fingerprint: string;
};

export type SourceLoader = (desired: DesiredSource) => Promise<LexicalSourceInput | null>;

export type ReconcileOptions = {
  /** 1 件ごとの待ち時間（ms）。リモートストレージへの連打を避けたいときに */
  delayMs?: number;
  /**
   * 指定すると delayMs の固定待ちをやめ、「この時間（ms）働くごとに 1 回だけ」画面に譲る。
   * 件数に比例した待ちが入らないので、数万件でも待ちだけで何時間もかからない
   */
  yieldBudgetMs?: number;
  /**
   * loader を同時に走らせる件数（既定 1）。索引への追加（メモリ上の更新）は常に
   * 一覧の順に 1 件ずつ行うので、結果は直列のときと同じ
   */
  concurrency?: number;
  /**
   * loader が一度に抱える「重さ」の合計の上限と、1 件の重さを返す関数（素材のバイト数など）。
   * 重さが分からないものは maxWeight を返す（1 件ずつ扱う）。1 件で上限を超えるものは単独で通す。
   * 重さの勘定は同じレーン（kinds）の古い reconcile が走らせたままの loader とも共有する
   */
  weightOf?: (d: DesiredSource) => number;
  maxWeight?: number;
  /** loader 1 件の制限時間（ms）。超えたらその 1 件は失敗扱いで先へ進む（loader は止められない） */
  loaderTimeoutMs?: number;
  /** 一覧に無い索引済みソースを外すか（既定 true）。部分一覧を渡すときは false */
  removeMissing?: boolean;
  /** 対象の種類（removeMissing の範囲もこれに限る）。省略で全部 */
  kinds?: LexicalSourceKind[];
};

// 変更から保存までの待ち。自動保存（3 秒）で連続して来る変更を 1 回の保存にまとめる。
// 保存は index 全体の直列化 + IndexedDB 書き込みなので、打鍵中に毎回走らせない
const SAVE_DEBOUNCE_MS = 4000;
// 変更が途切れなくても、最初の変更からこれだけ経ったら一度保存する。デバウンスだけだと、
// 数千件の索引づくり（1 件ごとに markDirty）が続く間は一度も保存されず、途中で再読み込み・
// タブが落ちると次の起動でまた最初から作り直していた。保存 1 回は索引全体の直列化
// （ナレッジ 2,000 件超で数百 MB の一時割り当て）なので、短くしすぎない
const SAVE_MAX_WAIT_MS = 60_000;
// 索引づくりの進捗（1 件ごと）を購読側へ知らせる間隔の下限。1 件ごとに知らせると、
// 購読しているアプリ本体（NoteApp）が 1 秒に数十回描き直され、数千件の索引づくりの間
// メモリを使い捨て続けた（ナレッジ 2,000 件超の Web 版でタブが落ちた原因）
const PROGRESS_NOTIFY_MS = 250;
// 索引づくりの途中で、開いたままの検索結果を引き直させる間隔の下限。進捗の表示と違い、
// 1 回ごとに索引全体を検索して一覧を描き直すので、間を長めに取る
const CONTENT_NOTIFY_MS = 1000;

/** アイドル時に実行（無い環境では setTimeout） */
function whenIdle(fn: () => void, timeoutMs = 3000): void {
  const ric = (globalThis as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === "function") ric(fn, { timeout: timeoutMs });
  else setTimeout(fn, 0);
}

/** 描画の機会を 1 回挟んで譲る。隠れているときは rAF が止まるので MessageChannel だけ */
async function yieldToPaint(): Promise<void> {
  const visible = typeof document !== "undefined" && !document.hidden && typeof requestAnimationFrame === "function";
  if (visible) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  await yieldToEventLoop();
}

/** レーンごとに「いま走っている loader」の数と重さを持つ（reconcile をまたいで共有） */
type LaneLoad = { count: number; weight: number; waiters: Array<() => void> };

type Listener = (status: LexicalStatus) => void;

/** kinds が同じ reconcile と予約を同じ列（レーン）として扱うための鍵 */
const laneKey = (kinds?: readonly LexicalSourceKind[]) => (kinds ? [...kinds].sort().join(",") : "*");

class LexicalSearchService {
  private index: LexicalIndex | null = null;
  private loadPromise: Promise<LexicalIndex> | null = null;
  private scopeKey = "";
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;
  private dirty = false;
  private dirtySince: number | null = null;
  private lastNotifyAt = 0;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileToken = 0;
  private laneLoads = new Map<string, LaneLoad>();
  private laneTokens = new Map<string, number>();
  private activeLanes = new Set<string>();
  private pendingByLane = new Map<string, number>();
  /** レーン → これから初めて読む資料（id → 種類）。owner は最後に予約した側だけが片付けるための札 */
  private awaitingByLane = new Map<string, { owner: symbol; sources: Map<string, LexicalSourceKind> }>();
  /** 読んだが索引に載らなかった資料 → そのときの印。中身が変わるまで「これから増える」に数えない */
  private unreadable = new Map<string, string>();
  private listeners = new Set<Listener>();
  private status: LexicalStatus = { state: "idle", sources: 0, documents: 0, pending: 0, processed: 0, generation: 0, revision: 0, awaitingKinds: NO_KINDS };

  /** 現在の状態（購読も可能） */
  getStatus(): LexicalStatus {
    return this.status;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 状態を更新してすぐ知らせる（状態の切り替わり・エラーなど） */
  private setStatus(patch: Partial<LexicalStatus>): void {
    this.applyStatus(patch);
    this.notify();
  }

  /**
   * 進捗だけの更新。状態は今すぐ書き換えるが（getStatus は最新を返す）、知らせるのは
   * PROGRESS_NOTIFY_MS に 1 回まで。間に来た更新は最後にまとめて 1 回知らせる
   */
  private setProgress(patch: Partial<LexicalStatus>): void {
    this.applyStatus(patch);
    if (this.progressTimer) return;
    const wait = this.lastNotifyAt + PROGRESS_NOTIFY_MS - Date.now();
    if (wait <= 0) {
      this.notify();
      return;
    }
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.notify();
    }, wait);
  }

  private applyStatus(patch: Partial<LexicalStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      sources: this.index?.sourceCount ?? 0,
      documents: this.index?.documentCount ?? 0,
      awaitingKinds: this.currentAwaitingKinds(),
    };
  }

  private currentAwaitingKinds(): readonly LexicalSourceKind[] {
    const kinds = new Set<LexicalSourceKind>();
    for (const { sources } of this.awaitingByLane.values()) for (const kind of sources.values()) kinds.add(kind);
    return kinds.size > 0 ? [...kinds].sort() : NO_KINDS;
  }

  /** 索引にまだ無く、読めなかったとも分かっていない資料だけを残す */
  private neverIndexed(desired: readonly DesiredSource[]): Map<string, LexicalSourceKind> {
    const out = new Map<string, LexicalSourceKind>();
    for (const d of desired) {
      if (this.hasSource(d.sourceId) || this.unreadable.get(d.sourceId) === d.fingerprint) continue;
      out.set(d.sourceId, d.kind);
    }
    return out;
  }

  /**
   * 「このあと reconcile で読む」と先に知らせる（同期の待ち時間のあいだも、結果が増えうると分かる）。
   * kinds は続けて呼ぶ reconcile と同じものを渡す。戻り値は取り消し。reconcile が始まったあとや、
   * 新しい予約に替わったあとに呼んでも、そちらの分は消さない
   */
  expect(desired: readonly DesiredSource[], kinds: readonly LexicalSourceKind[]): () => void {
    const lane = laneKey(kinds);
    const owner = Symbol(lane);
    this.awaitingByLane.set(lane, { owner, sources: this.neverIndexed(desired) });
    this.setStatus({});
    return () => this.settleLane(lane, owner);
  }

  private settleLane(lane: string, owner: symbol): void {
    if (this.awaitingByLane.get(lane)?.owner !== owner) return;
    this.awaitingByLane.delete(lane);
    this.setStatus({});
  }

  private notify(): void {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.lastNotifyAt = Date.now();
    for (const l of this.listeners) {
      try {
        l(this.status);
      } catch {
        /* 購読側の例外で止めない */
      }
    }
  }

  /**
   * 検索の結果が変わりうるときだけ知らせる。開いたままの検索結果を引き直すのに使う。
   * 索引づくりの途中は CONTENT_NOTIFY_MS に 1 回にまとめ（件数の多い取り込みで、1 件ごとに
   * 引き直さない）、索引づくりが一区切りついたら、すぐ知らせる
   */
  subscribeContent(listener: () => void): () => void {
    let seen = this.status.revision;
    let firedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const fire = () => {
      stopTimer();
      if (this.status.revision === seen) return;
      seen = this.status.revision;
      firedAt = Date.now();
      listener();
    };
    const unsubscribe = this.subscribe((status) => {
      if (status.revision === seen) return;
      const wait = status.state === "indexing" ? firedAt + CONTENT_NOTIFY_MS - Date.now() : 0;
      if (wait <= 0) fire();
      else timer ??= setTimeout(fire, wait);
    });
    return () => {
      stopTimer();
      unsubscribe();
    };
  }

  /** 索引が同期検索できる状態か */
  isReady(): boolean {
    return this.index !== null;
  }

  /**
   * 索引をロードする（スコープが変わったら作り直す）。
   * scopeKey は「どのストレージの索引か」（provider 種別 + ルート識別子）。
   * 別スコープのスナップショットが残っていたら使わず空から始める。
   */
  ensureLoaded(scopeKey: string): Promise<LexicalIndex> {
    if (this.index && this.scopeKey === scopeKey) return Promise.resolve(this.index);
    if (this.loadPromise && this.scopeKey === scopeKey) return this.loadPromise;
    // スコープ切替: 進行中の reconcile を無効化し、未保存分は捨てる（別スコープに書かない）
    this.reconcileToken++;
    this.cancelPendingSave();
    this.index = null;
    this.scopeKey = scopeKey;
    this.awaitingByLane.clear();
    this.unreadable.clear();
    this.setStatus({ state: "loading", pending: 0, processed: 0, lastError: undefined, revision: this.status.revision + 1 });
    this.loadPromise = (async () => {
      let idx: LexicalIndex | null = null;
      try {
        const stored = await lexicalIndexStore.load(scopeKey);
        if (stored) idx = await LexicalIndex.fromSnapshot(stored.snapshot);
      } catch {
        idx = null;
      }
      // ロード中にスコープが変わっていたら、この結果は捨てる
      if (this.scopeKey !== scopeKey) throw new Error("lexical index: scope changed while loading");
      this.index = idx ?? new LexicalIndex();
      this.loadPromise = null;
      // 読み込みを待つあいだの予約から、保存済みの索引にあった分を外す
      for (const { sources } of this.awaitingByLane.values()) {
        for (const id of sources.keys()) if (this.index.hasSource(id)) sources.delete(id);
      }
      this.setStatus({ state: "ready", revision: this.status.revision + 1 });
      // 旧形式の保存から復元したときは、今の形式で一度書き直す（次の起動から軽くなる）
      if (this.index.needsResave) {
        this.index.needsResave = false;
        this.markDirty();
      }
      return this.index;
    })();
    this.loadPromise.catch(() => {
      this.loadPromise = null;
    });
    return this.loadPromise;
  }

  /** 同期検索。未ロードなら空 */
  search(query: string, options?: LexicalSearchOptions): LexicalHit[] {
    if (!this.index) return [];
    try {
      return this.index.search(query, options);
    } catch {
      return [];
    }
  }

  /** 索引済みソースの一覧（未ロードなら空） */
  listSources(): LexicalSourceSummary[] {
    return this.index?.listSources() ?? [];
  }

  /** ソース 1 件のチャンク一覧（本文と索引された語）。未ロードなら空 */
  listChunks(sourceId: string): LexicalChunkView[] {
    return this.index?.listChunks(sourceId) ?? [];
  }

  /** 語彙（語と断片数、df 順）。未ロードなら空 */
  vocabulary(): LexicalTermStat[] {
    return this.index?.vocabulary() ?? [];
  }

  /** ソースが同じ fingerprint で索引済みか（未ロードなら false） */
  isFresh(sourceId: string, fingerprint: string): boolean {
    return this.index?.isFresh(sourceId, fingerprint) ?? false;
  }

  hasSource(sourceId: string): boolean {
    return this.index?.hasSource(sourceId) ?? false;
  }

  /** ノート本文を索引に入れる（差し替え）。fingerprint が同じなら何もしない */
  upsertNote(noteId: string, title: string, doc: GraphiumDocument, fingerprint: string): boolean {
    return this.upsert({
      kind: "note",
      sourceId: noteId,
      title,
      chunks: chunkNoteDocument(doc),
      fingerprint,
    });
  }

  /** Wiki のセクション（embedding と同じ単位）を索引に入れる */
  upsertWiki(
    wikiId: string,
    title: string,
    sections: { sectionId: string; text: string }[],
    fingerprint: string,
  ): boolean {
    return this.upsert({
      kind: "wiki",
      sourceId: wikiId,
      title,
      chunks: sections.map((s) => ({ chunkId: s.sectionId, text: s.text })),
      fingerprint,
    });
  }

  /** 素材のテキスト（OCR / PDF 抽出 / URL 抜粋）を索引に入れる */
  upsertAsset(fileId: string, name: string, text: string, fingerprint: string): boolean {
    return this.upsert({
      kind: "asset",
      sourceId: fileId,
      title: name,
      chunks: chunkPlainText(text),
      fingerprint,
    });
  }

  /** 汎用投入 */
  upsert(input: LexicalSourceInput): boolean {
    if (!this.index) return false;
    const changed = this.index.upsertSource(input);
    if (changed) this.markDirty();
    return changed;
  }

  /** ソースを外す（ノート削除・Wiki 削除・素材削除） */
  removeSource(sourceId: string): boolean {
    if (!this.index) return false;
    const changed = this.index.removeSource(sourceId);
    if (changed) this.markDirty();
    return changed;
  }

  /**
   * 望ましいソース一覧と突き合わせ、足りない・古い分だけ loader で取り直して索引する。
   * 一覧に無い索引済みソースは外す（removeMissing）。途中で別の reconcile が始まったら止まる。
   * 戻り値は処理（索引・削除）した件数。
   */
  async reconcile(desired: DesiredSource[], loader: SourceLoader, options: ReconcileOptions = {}): Promise<number> {
    if (!this.index) return 0;
    // レーン: kinds が同じ reconcile 同士だけが互いを打ち切る（ノート系と素材系は並走できる）。
    // 全体トークン（reset / スコープ切替）はどのレーンも打ち切る
    const lane = laneKey(options.kinds);
    const laneToken = (this.laneTokens.get(lane) ?? 0) + 1;
    this.laneTokens.set(lane, laneToken);
    const globalToken = this.reconcileToken;
    const idx = this.index;
    const alive = () => this.reconcileToken === globalToken && this.laneTokens.get(lane) === laneToken && this.index === idx;
    const kinds = options.kinds ? new Set(options.kinds) : null;
    const removeMissing = options.removeMissing ?? true;

    const desiredIds = new Set(desired.map((d) => d.sourceId));
    const stale = desired.filter((d) => !idx.isFresh(d.sourceId, d.fingerprint));
    const toRemove: string[] = [];
    if (removeMissing) {
      for (const id of idx.listSourceIds()) {
        const meta = idx.getSourceMeta(id);
        if (kinds && meta && !kinds.has(meta.kind)) continue;
        if (!desiredIds.has(id)) toRemove.push(id);
      }
    }

    let processed = 0;
    for (const id of toRemove) {
      if (!alive()) return processed;
      if (idx.removeSource(id)) {
        processed++;
        this.markDirty();
      }
    }

    this.activeLanes.add(lane);
    const owner = Symbol(lane);
    this.awaitingByLane.set(lane, { owner, sources: this.neverIndexed(stale) });
    try {
      if (stale.length === 0) {
        this.setStatus({ state: this.activeLanes.size > 1 ? "indexing" : "ready", processed });
        return processed;
      }

      this.pendingByLane.set(lane, stale.length);
      this.setStatus({ state: "indexing", pending: this.totalPending(), processed: 0 });
      const concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
      const maxWeight = options.maxWeight ?? Infinity;
      const timeoutMs = options.loaderTimeoutMs ?? Infinity;
      type Loaded = { input: LexicalSourceInput | null } | { error: unknown };
      const load = this.laneLoads.get(lane) ?? { count: 0, weight: 0, waiters: [] };
      this.laneLoads.set(lane, load);
      const weightOf = (t: DesiredSource) => Math.max(0, options.weightOf?.(t) ?? 0);
      const canStart = (w: number) => load.count < concurrency && (load.count === 0 || load.weight + w <= maxWeight);
      // loader を 1 件始める。枠は loader が終わる（または時間切れ）まで持つ。同期スローも失敗として握る
      const start = (target: DesiredSource, w: number): Promise<Loaded> => {
        load.count++;
        load.weight += w;
        return new Promise<Loaded>((resolve) => {
          let done = false;
          const finish = (r: Loaded) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            load.count--;
            load.weight -= w;
            const ws = load.waiters.splice(0);
            for (const wake of ws) wake();
            resolve(r);
          };
          // Infinity を setTimeout に渡すと即発火するので、有限のときだけ張る
          const timer = Number.isFinite(timeoutMs)
            ? setTimeout(() => finish({ error: new Error(`loader timeout: ${target.sourceId}`) }), timeoutMs)
            : undefined;
          Promise.resolve()
            .then(() => loader(target))
            .then(
              (input) => finish({ input }),
              (error) => finish({ error }),
            );
        });
      };
      // 先読みの窓。loader（I/O 待ち中心）だけを並べて走らせ、結果は一覧の順に受け取る
      const inflight: (Promise<Loaded> | undefined)[] = [];
      let nextStart = 0;
      let lastYieldAt = Date.now();
      for (let i = 0; i < stale.length; i++) {
        if (!alive()) return processed;
        // 先頭の 1 件は枠が空くまで待つ（古い reconcile の loader が走っていても上限を超えない）
        if (nextStart === i) {
          const w = weightOf(stale[i]);
          while (!canStart(w)) {
            await new Promise<void>((r) => load.waiters.push(r));
            if (!alive()) return processed;
          }
          inflight[nextStart] = start(stale[nextStart], w);
          nextStart++;
        }
        // 先読み: 枠がすぐ使えるときだけ。生きていなければ新しく始めない
        while (alive() && nextStart < stale.length && nextStart < i + concurrency) {
          const w = weightOf(stale[nextStart]);
          if (!canStart(w)) break;
          inflight[nextStart] = start(stale[nextStart], w);
          nextStart++;
        }
        const d = stale[i];
        const loaded = await inflight[i]!;
        inflight[i] = undefined; // 読み込んだ本文を早く手放す
        if (!alive()) return processed;
        if ("error" in loaded) {
          this.setProgress({ lastError: loaded.error instanceof Error ? loaded.error.message : String(loaded.error) });
        } else {
          try {
            if (loaded.input) {
              if (idx.upsertSource({ ...loaded.input, fingerprint: d.fingerprint })) this.markDirty();
            } else {
              // 読めなかった（削除済みなど）→ 古い索引が残っていれば外す
              if (idx.removeSource(d.sourceId)) this.markDirty();
            }
          } catch (e) {
            this.setProgress({ lastError: e instanceof Error ? e.message : String(e) });
          }
        }
        processed++;
        if (idx.hasSource(d.sourceId)) this.unreadable.delete(d.sourceId);
        else this.unreadable.set(d.sourceId, d.fingerprint);
        this.awaitingByLane.get(lane)?.sources.delete(d.sourceId);
        this.pendingByLane.set(lane, stale.length - i - 1);
        this.setProgress({ state: "indexing", pending: this.totalPending(), processed });
        if (options.yieldBudgetMs !== undefined) {
          // 働いた時間がまとまったときだけ画面に譲る（固定の待ちは入れない）。
          // 計れるのはこの追加の処理だけで、先読みの loader の中の CPU 仕事は予算の外
          if (Date.now() - lastYieldAt >= options.yieldBudgetMs) {
            await yieldToPaint();
            lastYieldAt = Date.now();
          }
        } else {
          // UI スレッドを塞がない。リモート連打も避ける
          await new Promise<void>((r) => setTimeout(r, options.delayMs ?? 0));
        }
      }
      return processed;
    } finally {
      // 同じレーンで新しい reconcile が始まっていたら、残り件数と「索引中」はそちらの持ち物。
      // 古い側の後始末で消すと、まだ読んでいる途中なのに「準備ができた」ことになる
      if (this.laneTokens.get(lane) === laneToken) {
        this.pendingByLane.delete(lane);
        this.activeLanes.delete(lane);
      }
      if (this.awaitingByLane.get(lane)?.owner === owner) this.awaitingByLane.delete(lane);
      if (this.index === idx) {
        this.setStatus({ state: this.activeLanes.size > 0 ? "indexing" : "ready", pending: this.totalPending() });
      }
    }
  }

  private totalPending(): number {
    let n = 0;
    for (const v of this.pendingByLane.values()) n += v;
    return n;
  }

  /** 進行中の reconcile を全部止める */
  cancelReconcile(): void {
    this.reconcileToken++;
  }

  /** 索引と永続化を消して空から始める（再構築の入口。呼び出し側が reconcile し直す） */
  async reset(): Promise<void> {
    this.reconcileToken++;
    this.cancelPendingSave();
    this.awaitingByLane.clear();
    this.unreadable.clear();
    if (this.index) this.index.clear();
    else this.index = new LexicalIndex();
    try {
      await lexicalIndexStore.clear(this.scopeKey || undefined);
    } catch {
      /* 消せなくても次の save で上書きされる */
    }
    this.dirty = false;
    this.setStatus({ state: "ready", pending: 0, processed: 0, lastError: undefined, generation: this.status.generation + 1, revision: this.status.revision + 1 });
  }

  /** 未保存分をいま保存する（終了前など） */
  async flush(): Promise<void> {
    this.cancelPendingSave();
    await this.saveNow();
  }

  private markDirty(): void {
    this.dirty = true;
    this.setProgress({ revision: this.status.revision + 1 });
    const now = Date.now();
    if (this.dirtySince === null) this.dirtySince = now;
    const waited = now - this.dirtySince;
    // 待ちの上限に達していたら、予約済みの保存をそのまま走らせる（先送りしない）
    if (this.saveTimer && waited >= SAVE_MAX_WAIT_MS) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const delay = Math.min(SAVE_DEBOUNCE_MS, Math.max(0, SAVE_MAX_WAIT_MS - waited));
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.dirtySince = null;
      whenIdle(() => void this.saveNow());
    }, delay);
  }

  private cancelPendingSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirtySince = null;
  }

  private async saveNow(): Promise<void> {
    if (!this.index || !this.dirty) return;
    if (this.saving) {
      // 直前の保存が終わったらもう一度（最新のスナップショットで）
      await this.saving;
      if (!this.dirty) return;
    }
    const idx = this.index;
    const scope = this.scopeKey;
    this.dirty = false;
    this.saving = (async () => {
      try {
        // 直列化の前に discard の残骸を落としておく（スナップショットと使用メモリを小さく保つ）。
        // ここで掃除するのは、保存が whenIdle + デバウンス越しに呼ばれる＝比較的静かな
        // タイミングだから。掃除は途中で譲らないので、reconcile と並走していても壊れない。
        // 失敗しても保存は続ける — 残骸が残るだけで検索結果は正しい
        try {
          await idx.vacuumIfDirty();
        } catch (err) {
          console.warn("語彙インデックスの掃除に失敗:", err);
        }
        await lexicalIndexStore.save(idx.toSnapshot(), scope);
        this.setStatus({ savedAt: new Date().toISOString() });
      } catch (e) {
        // 保存失敗は致命ではない（キャッシュ）。次の変更で再試行する
        this.dirty = true;
        this.setStatus({ lastError: e instanceof Error ? e.message : String(e) });
      } finally {
        this.saving = null;
      }
    })();
    await this.saving;
  }

  /** テスト用: 状態を初期化する */
  __resetForTest(): void {
    this.reconcileToken++;
    this.laneTokens.clear();
    this.laneLoads.clear();
    this.awaitingByLane.clear();
    this.unreadable.clear();
    this.activeLanes.clear();
    this.pendingByLane.clear();
    this.cancelPendingSave();
    this.index = null;
    this.loadPromise = null;
    this.scopeKey = "";
    this.dirty = false;
    this.dirtySince = null;
    if (this.progressTimer) clearTimeout(this.progressTimer);
    this.progressTimer = null;
    this.lastNotifyAt = 0;
    this.saving = null;
    this.listeners.clear();
    this.status = { state: "idle", sources: 0, documents: 0, pending: 0, processed: 0, generation: 0, revision: 0, awaitingKinds: NO_KINDS };
  }
}

export const lexicalSearch = new LexicalSearchService();
