// 開いているノートに届いている「AI の改訂案」（MCP の propose_note_revision が appdata に置いたもの）を見張るフック。
//
// 案は利用者が Claude などにいる間に届く（Graphium は裏にいる）ので、素材の申し出と同じく数秒おきに
// 見張り、ウィンドウに戻ったときにもすぐ見る。デスクトップ版（filesystem）だけ
// — MCP が書く場所（vault の appdata）を読めるのはそこだけ。
//
// ここは読むのと、案を消す（取り込んだ・見送った）・消した案を戻す（取り込みを ⌘Z で戻した）だけ。ノートへの取り込みは呼び出し側（note-app）が行う。

import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "../../lib/platform";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import {
  REVISION_OFFER_PREFIX,
  isNewerRevisionOffer,
  isRevisionOfferExpired,
  parseNoteRevisionOffer,
  revisionOfferNoteId,
  revisionOfferIdsFromKeys,
  revisionOfferKey,
  type NoteRevisionOffer,
} from "./offer-file";

/** 見張る間隔 */
export const REVISION_OFFER_POLL_MS = 4000;

type OfferStore = Required<Pick<StorageProvider, "readAppData" | "listAppDataKeys" | "deleteAppData">> &
  Pick<StorageProvider, "writeAppData">;

function getStore(): OfferStore | null {
  if (!isTauri()) return null;
  const p = getActiveProvider();
  if (p.id !== "filesystem" || !p.readAppData || !p.listAppDataKeys || !p.deleteAppData) return null;
  return p as unknown as OfferStore;
}

/**
 * 案の id → 宛先のノート id（このセッションのあいだ覚える。ノートを開くたびに、ほかのノート宛ての
 * 案まで読み直さないように。中身は覚えない）。null は読まないと決めた案（このアプリより新しい形など）
 */
const offerNoteIds = new Map<string, string | null>();

/** 新しい案を上に並べる */
export function sortOffers(offers: NoteRevisionOffer[]): NoteRevisionOffer[] {
  return [...offers].sort((a, b) => b.offeredAt.localeCompare(a.offeredAt));
}

export function useNoteRevisionOffers({ noteId, enabled }: { noteId: string | null | undefined; enabled: boolean }) {
  const [offers, setOffers] = useState<NoteRevisionOffer[]>([]);
  /** このノート宛ての読んだ案（id → 案）。同じ案を毎回読み直さない */
  const cacheRef = useRef(new Map<string, NoteRevisionOffer>());
  /** 取り込んだ・見送った id（消すまでの間に見張りが拾い直して出し直さないように） */
  const settledRef = useRef(new Set<string>());
  /** 全部決めて受け取り待ちからは消したが、本文の上のバーをまだ閉じていない案（⌘Z で戻せるように中身を持つ） */
  const [held, setHeld] = useState<NoteRevisionOffer[]>([]);
  /** 消すのと戻すのが前後しないように、順に行う */
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  const refresh = useCallback(async () => {
    const store = getStore();
    if (!store || !noteId) return;
    const ids = revisionOfferIdsFromKeys(await store.listAppDataKeys(REVISION_OFFER_PREFIX));
    const next: NoteRevisionOffer[] = [];
    const now = Date.now();
    for (const id of ids) {
      if (settledRef.current.has(id)) continue;
      const known = offerNoteIds.get(id);
      if (known === null || (known !== undefined && known !== noteId)) continue;
      let offer = cacheRef.current.get(id);
      if (!offer) {
        const raw = await store.readAppData(revisionOfferKey(id));
        // 読めなかった（同期の途中・まだ届いていない）ものは消さずに、次の見張りで読み直す
        if (raw === null) continue;
        // このアプリより新しい形の案は、読まずに残す（新しいアプリで取り込める）
        if (isNewerRevisionOffer(raw)) {
          offerNoteIds.set(id, null);
          continue;
        }
        const target = revisionOfferNoteId(raw);
        if (target && target !== noteId) {
          // ほかのノート宛て。中身は持たず、宛先だけ覚える
          offerNoteIds.set(id, target);
          continue;
        }
        const parsed = parseNoteRevisionOffer(raw, now);
        if (!parsed || parsed.id !== id) {
          // 壊れた案は片付ける（MCP は一時ファイルに書いて置き換えるので、書きかけは見えない）
          await store.deleteAppData(revisionOfferKey(id)).catch(() => undefined);
          continue;
        }
        offerNoteIds.set(id, parsed.noteId);
        offer = parsed;
        cacheRef.current.set(id, offer);
      }
      if (isRevisionOfferExpired(offer, now)) {
        await store.deleteAppData(revisionOfferKey(id)).catch(() => undefined);
        cacheRef.current.delete(id);
        continue;
      }
      next.push(offer);
    }
    // 読んでいる間に決めた案は、出し直さない
    const sorted = sortOffers(next.filter((o) => !settledRef.current.has(o.id)));
    setOffers((prev) =>
      prev.length === sorted.length && prev.every((o, i) => o.id === sorted[i].id) ? prev : sorted,
    );
  }, [noteId]);

  useEffect(() => {
    // ノートが変わったら、このノート宛ての中身を持ち直す（ほかのノート宛ての宛先はモジュールで覚えている）
    cacheRef.current = new Map();
    setOffers([]);
    setHeld([]);
    if (!enabled || !noteId || !getStore()) return;
    let live = true;
    const tick = () => {
      if (live) void refresh().catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, REVISION_OFFER_POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [enabled, noteId, refresh]);

  /** 案を消す（取り込んだ・見送った）。一覧からはすぐ外す */
  const remove = useCallback(async (id: string) => {
    settledRef.current.add(id);
    setOffers((prev) => prev.filter((o) => o.id !== id));
    const store = getStore();
    if (!store) return;
    queueRef.current = queueRef.current.then(() => store.deleteAppData(revisionOfferKey(id)).catch(() => undefined));
    await queueRef.current;
  }, []);

  /** 本文の側で全部決めた。受け取り待ちからはすぐ消し、バーを閉じるまで中身だけ持つ */
  const settle = useCallback(
    async (offer: NoteRevisionOffer) => {
      setHeld((prev) => [...prev.filter((o) => o.id !== offer.id), offer]);
      await remove(offer.id);
    },
    [remove],
  );

  /** 取り込みを元に戻して、決めていない変更がまた出た。案を受け取り待ちに戻す */
  const reopen = useCallback(async (offer: NoteRevisionOffer) => {
    settledRef.current.delete(offer.id);
    setOffers((prev) => sortOffers([...prev.filter((o) => o.id !== offer.id), offer]));
    const store = getStore();
    if (!store?.writeAppData) return;
    queueRef.current = queueRef.current.then(() =>
      store.writeAppData?.(revisionOfferKey(offer.id), offer).catch((err) => console.error("改訂案を戻せませんでした:", err)),
    );
    await queueRef.current;
  }, []);

  /** バーを閉じた */
  const release = useCallback((id: string) => {
    setHeld((prev) => (prev.some((o) => o.id === id) ? prev.filter((o) => o.id !== id) : prev));
  }, []);

  return { offers, held, remove, settle, reopen, release, refresh };
}
