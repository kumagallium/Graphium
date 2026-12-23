// モバイル送信キューの UI 配線フック（MobileCaptureView 用）。
//
// push/（gsi 動的ロード・IndexedDB キュー）は **動的 import** で引く — push/index.ts の
// 注記どおり、起動時バンドルに gsi を入れないための境界。このフック自体は起動時
// バンドルに入るので、push/ から値 import してはいけない（type import のみ可）。
//
// 自動 drain のトリガは離散イベントに限る:
//   マウント直後 / enqueue 直後 / visibilitychange（復帰）/ online 復帰 /
//   connect 成功直後 / 明示の「送信」/ 再試行直後
// **snapshot 購読からは drain を起動しない**（drain → emit → 購読 → drain の
// ループになるため）。多重呼び出しは queue 側の draining ガードが busy で吸収する。
// バックオフ待ち（deferred）のアイテムはタイマーでは追わず、次の自然なトリガに任せる。

import { useCallback, useEffect, useRef, useState } from "react";
import { createDelayedRemoval, type DelayedRemoval } from "./delayed-removal";
import { PUSH_STATUS_EVENT } from "./push-events";
import type {
  InboxPusher,
  PusherKind,
  PushProgress,
  PushQueueItemMeta,
  PushQueueSnapshot,
} from "./push";

type PushModule = typeof import("./push");

export type PushQueueUi = {
  /** push モジュールのロードが済んだか。false の間は configured/connected は暫定値。 */
  ready: boolean;
  /** client_id が解決できるか（同梱 or 自前上書き）。 */
  configured: boolean;
  /** 以前この端末でつないだことがあるか（履歴欄の主ボタンの出し分け用）。 */
  linkedBefore: boolean;
  /** 有効期限内のトークンがあるか。 */
  connected: boolean;
  /** connect() のポップアップ進行中か。 */
  connecting: boolean;
  /** 接続中の送り先（接続していないときは null。ピッカーのスピナーの出し分け用）。 */
  connectingKind: PusherKind | null;
  /** OneDrive の client ID があるか（ピッカーの OneDrive の行を有効にできるか）。 */
  oneDriveConfigured: boolean;
  /** OneDrive の認可の準備（PKCE など）が済んでいて、タップから同期で接続できるか。 */
  oneDriveReady: boolean;
  /** 直近の接続エラー（表示用）。 */
  connectError: string | null;
  /** 捕獲履歴のアイテム（enqueue 順。**送信済みも含む** — 送っても消えない）。 */
  items: PushQueueItemMeta[];
  draining: boolean;
  activeId: string | null;
  /** アイテム別のアップロード進捗。 */
  progress: Record<string, PushProgress>;
  /**
   * 撮影ファイルをキューへ積む。キューはこの端末の IndexedDB で動くので、
   * client_id 未設定でも積める（未設定の案内は送信段階 = CaptureHistorySection が出す）。
   * false を返すのは IndexedDB 不可（キュー自体が使えない）のときだけで、
   * そのときだけ呼び出し側が従来のローカル保存へフォールバックする。
   */
  enqueueForSend: (files: File[]) => Promise<boolean>;
  /** 明示の「送信」。接続が生きていればキューを直列送信する。 */
  drainNow: () => void;
  /**
   * 今の送り先へ接続 → 成功したら即 drain。
   * **click ハンドラから同期的に呼ぶこと**（内部で await を挟まず connect() に到達する）。
   */
  connectAndDrain: () => void;
  /**
   * 指定した送り先へ接続 → 成功したら送り先として覚え（setPushProvider）、即 drain。
   * 送り先を選ぶ画面用。**click ハンドラから同期的に呼ぶこと**。
   */
  connectProvider: (kind: PusherKind) => void;
  /**
   * 保存・登録などの**同期タップ**に相乗りして、期限が近い/切れた接続を静かに取り直す。
   * ハンドラの最初（await より前）から呼ぶこと。条件に合わなければ何もしない。
   * こけても connectError は出さない（本来の操作を邪魔しない）。
   */
  renewOnGesture: () => void;
  /**
   * アイテムを 1 件取り下げる。まだ送っていないものは少し待ってから消す
   * （その間は removingIds に入り、送らない）。送信済みはすぐ一覧から外す。
   */
  removeItem: (id: string) => void;
  /** 削除を待っている id。 */
  removingIds: ReadonlySet<string>;
  /** 削除をやめる。 */
  undoRemove: (id: string) => void;
  /** failed を pending に戻し、接続が生きていれば再送する。 */
  retryFailed: () => void;
  /**
   * 未送信アイテム 1 件を File として復元する（メモ / URL 捕獲の中身プレビュー用）。
   * 送信済み（blob 破棄済み）・IndexedDB 不可は null。
   */
  getItemFile: (id: string) => Promise<File | null>;
  /**
   * 履歴行のサムネイル画像を読む（enqueue 時に焼いた縮小 JPEG。未送信で未生成なら実体）。
   * 送信済みで焼けていない・画像でない場合は null（呼び出し側はアイコン表示）。
   */
  getItemThumbnail: (id: string) => Promise<Blob | null>;
  /** configured/connected を localStorage から読み直す（設定画面から戻った時など）。 */
  refreshStatus: () => void;
};

export function usePushQueue(): PushQueueUi {
  const moduleRef = useRef<Promise<PushModule> | null>(null);
  /** 今の送り先の pusher（キューの drain と状態表示はこれを見る）。 */
  const pusherRef = useRef<InboxPusher | null>(null);
  /** 送り先ごとの pusher。選ぶ画面で同期接続できるよう、どちらも作って prepare しておく。 */
  const pushersRef = useRef<Partial<Record<PusherKind, InboxPusher>>>({});
  const modRef = useRef<PushModule | null>(null);
  const snapshotRef = useRef<PushQueueSnapshot | null>(null);
  /** connecting の最新値（renewOnGesture を安定した参照のまま二重起動から守る）。 */
  const connectingRef = useRef(false);
  /** このセッションで静かな取り直しが一度こけたら、もう窓を出さない。 */
  const renewFailedRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [linkedBefore, setLinkedBefore] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectingKind, setConnectingKind] = useState<PusherKind | null>(null);
  const [oneDriveConfigured, setOneDriveConfigured] = useState(false);
  const [oneDriveReady, setOneDriveReady] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PushQueueSnapshot | null>(null);
  const [progress, setProgress] = useState<Record<string, PushProgress>>({});

  /** push モジュールを一度だけロードする（gsi はここでは読まれない — prepare 時のみ）。 */
  const loadModule = useCallback((): Promise<PushModule> => {
    if (!moduleRef.current) {
      moduleRef.current = import("./push").then((mod) => {
        modRef.current = mod;
        if (!pusherRef.current) {
          pushersRef.current = {
            "google-drive": mod.createPusher("google-drive"),
            onedrive: mod.createPusher("onedrive"),
          };
          pusherRef.current = pushersRef.current[mod.getPushProvider()] ?? null;
        }
        return mod;
      });
    }
    return moduleRef.current;
  }, []);

  /** configured/connected を読み直し、新たに configured なら prepare を先回りする。 */
  const refreshStatus = useCallback(() => {
    // 送り先が（別の面で）変わっていたら、キューもそちらへ向ける
    const mod = modRef.current;
    if (mod) {
      const active = pushersRef.current[mod.getPushProvider()];
      if (active) pusherRef.current = active;
    }
    const pusher = pusherRef.current;
    if (!pusher) return;
    const isConfigured = pusher.isConfigured();
    setConfigured(isConfigured);
    setConnected(pusher.isConnected());
    setLinkedBefore(pusher.hasLinkedBefore?.() ?? false);
    const oneDrive = pushersRef.current.onedrive;
    setOneDriveConfigured(oneDrive?.isConfigured() ?? false);
    setOneDriveReady(oneDrive?.isConfigured() === true && (oneDrive.isPrepared?.() ?? false));
    // 契約: connect() をジェスチャ内で同期的に呼べるよう、configured な送り先は
    // どちらも prepare を事前に済ませる
    for (const p of Object.values(pushersRef.current)) {
      if (!p?.isConfigured()) continue;
      void p
        .prepare()
        .then(() => {
          if (p.kind === "onedrive") setOneDriveReady(p.isPrepared?.() ?? false);
        })
        .catch((err) => {
          console.warn("push prepare failed:", err instanceof Error ? err.message : err);
        });
    }
  }, []);

  /**
   * 接続が生きていて pending があれば drain。force は明示操作（送信ボタン・接続直後・
   * 再試行直後）用で、pending の有無を見ずに必ず試す。
   */
  const maybeDrain = useCallback(
    (opts?: { force?: boolean }) => {
      void (async () => {
        const mod = await loadModule();
        const pusher = pusherRef.current;
        if (!pusher) return;
        if (!pusher.isConnected()) {
          setConnected(false);
          return;
        }
        if (!opts?.force) {
          const items = snapshotRef.current?.items ?? [];
          if (!items.some((item) => item.status === "pending")) return;
        }
        const result = await mod.drainPushQueue(pusher, {
          onItemProgress: (id, p) => setProgress((prev) => ({ ...prev, [id]: p })),
        });
        if (result.aborted === "auth") setConnected(false);
        else setConnected(pusher.isConnected());
        // 送り終えたアイテムは「送信済み」の履歴行になるので進捗表示は畳む
        setProgress({});
      })().catch((err) => {
        console.error("push queue drain failed:", err instanceof Error ? err.message : err);
      });
    },
    [loadModule],
  );

  // マウント時: モジュールロード → 状態初期化 → 購読 → 残キューがあれば drain。
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void loadModule()
      .then((mod) => {
        if (cancelled) return;
        setReady(true);
        refreshStatus();
        unsubscribe = mod.subscribePushQueue((snap) => {
          snapshotRef.current = snap;
          setSnapshot(snap);
        });
        // 前回セッションの残り（PWA が殺された等）を拾う
        maybeDrain({ force: true });
      })
      .catch((err) => {
        console.error("push module load failed:", err instanceof Error ? err.message : err);
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [loadModule, refreshStatus, maybeDrain]);

  // フォアグラウンド復帰 / オンライン復帰で drain（トークン失効の検知も兼ねる）
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refreshStatus();
      maybeDrain();
    };
    const onOnline = () => maybeDrain();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [refreshStatus, maybeDrain]);

  // 設定モーダル側での client_id 変更・接続・切断を反映する（push-events 経由）。
  // ホームのキューは常時見えているので「シートを開き直したら読み直す」という
  // かつての契機が無い — 変更点イベントが唯一の同期手段。設定画面で接続が生きたら
  // 残キューをその場で流す（離散イベント起点なので、snapshot 購読から drain を
  // 起動しない不変条件には抵触しない）。
  useEffect(() => {
    const onStatusChanged = () => {
      refreshStatus();
      // 接続の途中（鍵の保存 → 送り先の記録の間）に届いた通知では流さない。
      // ここで流すと、切り替える前の送り先へ送ってしまう。接続が済めば
      // connectWith が自分で drain する。
      if (connectingRef.current) return;
      maybeDrain();
    };
    window.addEventListener(PUSH_STATUS_EVENT, onStatusChanged);
    return () => window.removeEventListener(PUSH_STATUS_EVENT, onStatusChanged);
  }, [refreshStatus, maybeDrain]);

  const enqueueForSend = useCallback(
    async (files: File[]): Promise<boolean> => {
      if (files.length === 0) return false;
      const mod = await loadModule();
      const pusher = pusherRef.current;
      if (!pusher) return false;
      // client_id 未設定でも enqueue は許可する — キューはこの端末の IndexedDB で
      // 動き、未設定の案内は送信段階（CaptureHistorySection の「未設定です → 設定」）が
      // 担う。ここで弾いてローカル保存に落とすと、捕獲物がデスクトップへ渡る橋の
      // ない袋小路（この端末のライブラリ）に入る — モバイル単独利用者はいない前提
      // （設計 doc §13.9）に反する。configured は表示用に読み直すだけ。
      setConfigured(pusher.isConfigured());
      try {
        await mod.enqueuePushFiles(files);
      } catch (err) {
        // IndexedDB 不可（プライベートモード等）= キュー自体が使えない環境の
        // 非常口。データを落とさないため、ここだけはローカル保存へフォールバック。
        console.warn("push enqueue failed:", err instanceof Error ? err.message : err);
        return false;
      }
      maybeDrain();
      return true;
    },
    [loadModule, maybeDrain],
  );

  const drainNow = useCallback(() => maybeDrain({ force: true }), [maybeDrain]);

  /** kind を渡すとその送り先へ（成功したら送り先に記録）、省略は今の送り先へ接続する。 */
  const connectWith = useCallback(
    (kind?: PusherKind) => {
      const pusher = kind ? pushersRef.current[kind] : pusherRef.current;
      if (!pusher || connecting || connectingRef.current) return;
      connectingRef.current = true;
      setConnecting(true);
      setConnectingKind(pusher.kind);
      setConnectError(null);
      // 契約: connect() はこの同期呼び出しの中でトークン要求まで到達する。
      // ここより前に await を置かないこと（iOS がポップアップをブロックする）。
      pusher
        .connect()
        .then(() => {
          // 明示の接続が通ったので、静かな取り直しをまた許す
          renewFailedRef.current = false;
          if (kind) {
            // 実際に使えた経路だけを送り先として覚える（emit で他の面も追従する）
            const previous = pusherRef.current;
            pusherRef.current = pusher;
            modRef.current?.setPushProvider(kind);
            // 送り先を替えたら、使わなくなった側の鍵を端末に残さない
            // （設定の「切断」は今の送り先にしか効かないため）
            if (previous && previous !== pusher) previous.disconnect();
          }
          setConnected(true);
          setLinkedBefore(true);
          maybeDrain({ force: true });
        })
        .catch((err) => {
          // 失敗したのが別の送り先への切り替えでも、表示は今の送り先の状態のまま
          setConnected(pusherRef.current?.isConnected() ?? false);
          setConnectError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          connectingRef.current = false;
          setConnecting(false);
          setConnectingKind(null);
        });
    },
    [connecting, maybeDrain],
  );

  const connectAndDrain = useCallback(() => connectWith(), [connectWith]);
  const connectProvider = useCallback((kind: PusherKind) => connectWith(kind), [connectWith]);

  const renewOnGesture = useCallback(() => {
    const pusher = pusherRef.current;
    if (!pusher || connectingRef.current) return;
    if (!pusher.needsRenewal?.()) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (renewFailedRef.current) return;
    // 準備前の connect() は reject するので呼ばない（ジェスチャ内で SDK ロードは待てない）
    if (!pusher.isPrepared?.()) return;
    connectingRef.current = true;
    setConnecting(true);
    // 契約: ここより前に await を置かないこと（connect() が同期でトークン要求に届く）。
    pusher
      .connect()
      .then(() => {
        setConnected(true);
        setLinkedBefore(true);
        maybeDrain({ force: true });
      })
      .catch(() => {
        // 窓を閉じた・止められた等は静かに済ませる（connectError は出さない）
        setConnected(pusher.isConnected());
        renewFailedRef.current = true;
      })
      .finally(() => {
        connectingRef.current = false;
        setConnecting(false);
      });
  }, [maybeDrain]);

  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(new Set());
  const removalRef = useRef<DelayedRemoval | null>(null);

  // 画面を離れる・アプリを裏に回すときは、待っている分を消さずに残す
  useEffect(() => {
    const removal = createDelayedRemoval({
      // 行が出ている = モジュールは読み込み済み
      hold: (id) => modRef.current?.holdPushQueueItem(id) ?? false,
      release: (id) => modRef.current?.releasePushQueueItem(id),
      remove: async (id) => (await loadModule()).removePushQueueItem(id),
      onChange: setRemovingIds,
    });
    removalRef.current = removal;
    const onHidden = () => {
      if (document.visibilityState === "hidden") removal.cancelAll();
    };
    const onPageHide = () => removal.cancelAll();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      removal.cancelAll();
    };
  }, [loadModule]);

  const removeItem = useCallback(
    (id: string) => {
      const status = snapshotRef.current?.items.find((item) => item.id === id)?.status;
      if (status !== "sent") {
        removalRef.current?.request(id);
        return;
      }
      void loadModule()
        .then((mod) => mod.removePushQueueItem(id))
        .catch((err) => {
          console.error("push queue remove failed:", err instanceof Error ? err.message : err);
        });
    },
    [loadModule],
  );

  const undoRemove = useCallback(
    (id: string) => {
      removalRef.current?.undo(id);
      // 保留の間に送り損ねた分を流す
      maybeDrain();
    },
    [maybeDrain],
  );

  const retryFailed = useCallback(() => {
    void loadModule()
      .then(async (mod) => {
        await mod.retryFailedPushItems();
        maybeDrain({ force: true });
      })
      .catch((err) => {
        console.error("push queue retry failed:", err instanceof Error ? err.message : err);
      });
  }, [loadModule, maybeDrain]);

  const getItemFile = useCallback(
    async (id: string): Promise<File | null> => {
      try {
        const mod = await loadModule();
        const files = await mod.getPushQueueFiles([id]);
        return files[0]?.file ?? null;
      } catch {
        // IndexedDB 不可・並行削除などはプレビュー無しに倒す（非致命的）
        return null;
      }
    },
    [loadModule],
  );

  const getItemThumbnail = useCallback(
    async (id: string): Promise<Blob | null> => {
      try {
        const mod = await loadModule();
        return await mod.getPushQueueThumbnail(id);
      } catch {
        // サムネが出ないだけ（履歴の行は種別アイコンで成立する）
        return null;
      }
    },
    [loadModule],
  );

  return {
    ready,
    configured,
    linkedBefore,
    connected,
    connecting,
    connectingKind,
    oneDriveConfigured,
    oneDriveReady,
    connectError,
    items: snapshot?.items ?? [],
    draining: snapshot?.draining ?? false,
    activeId: snapshot?.activeId ?? null,
    progress,
    enqueueForSend,
    drainNow,
    connectAndDrain,
    connectProvider,
    renewOnGesture,
    removeItem,
    removingIds,
    undoRemove,
    retryFailed,
    getItemFile,
    getItemThumbnail,
    refreshStatus,
  };
}
