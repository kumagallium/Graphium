// 開いているノートに届いている「AI の改訂案」（MCP の propose_note_revision が appdata に置いたもの）を見張るフック。
//
// 案は利用者が Claude などにいる間に届く（Graphium は裏にいる）ので、素材の申し出と同じく数秒おきに
// 見張り、ウィンドウに戻ったときにもすぐ見る。デスクトップ版（filesystem）だけ
// — MCP が書く場所（vault の appdata）を読めるのはそこだけ。
//
// ここは読むのと、案を消す（取り込んだ・見送った）だけ。ノートへの取り込みは呼び出し側（note-app）が行う。

import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "../../lib/platform";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import {
  REVISION_OFFER_PREFIX,
  isRevisionOfferExpired,
  parseNoteRevisionOffer,
  revisionOfferIdsFromKeys,
  revisionOfferKey,
  type NoteRevisionOffer,
} from "./offer-file";

/** 見張る間隔 */
export const REVISION_OFFER_POLL_MS = 4000;

type OfferStore = Required<Pick<StorageProvider, "readAppData" | "listAppDataKeys" | "deleteAppData">>;

function getStore(): OfferStore | null {
  if (!isTauri()) return null;
  const p = getActiveProvider();
  if (p.id !== "filesystem" || !p.readAppData || !p.listAppDataKeys || !p.deleteAppData) return null;
  return p as unknown as OfferStore;
}

/** 新しい案を上に並べる */
export function sortOffers(offers: NoteRevisionOffer[]): NoteRevisionOffer[] {
  return [...offers].sort((a, b) => b.offeredAt.localeCompare(a.offeredAt));
}

export function useNoteRevisionOffers({ noteId, enabled }: { noteId: string | null | undefined; enabled: boolean }) {
  const [offers, setOffers] = useState<NoteRevisionOffer[]>([]);
  /** 読んだ案（id → 案。ほかのノート宛ては null）。同じ案を毎回読み直さない */
  const cacheRef = useRef(new Map<string, NoteRevisionOffer | null>());
  /** 取り込んだ・見送った id（消すまでの間に見張りが拾い直して出し直さないように） */
  const settledRef = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const store = getStore();
    if (!store || !noteId) return;
    const ids = revisionOfferIdsFromKeys(await store.listAppDataKeys(REVISION_OFFER_PREFIX));
    const next: NoteRevisionOffer[] = [];
    const now = Date.now();
    for (const id of ids) {
      if (settledRef.current.has(id)) continue;
      let offer = cacheRef.current.get(id);
      if (offer === undefined) {
        const parsed = parseNoteRevisionOffer(await store.readAppData(revisionOfferKey(id)), now);
        if (!parsed || parsed.id !== id) {
          // 壊れた案は片付ける（MCP は一時ファイルに書いて置き換えるので、書きかけは見えない）
          await store.deleteAppData(revisionOfferKey(id)).catch(() => undefined);
          continue;
        }
        // ほかのノート宛ての案は中身を持たない（大きいので、id だけ覚えておく）
        offer = parsed.noteId === noteId ? parsed : null;
        cacheRef.current.set(id, offer);
      }
      if (!offer) continue;
      if (isRevisionOfferExpired(offer, now)) {
        await store.deleteAppData(revisionOfferKey(id)).catch(() => undefined);
        cacheRef.current.delete(id);
        continue;
      }
      next.push(offer);
    }
    const sorted = sortOffers(next);
    setOffers((prev) =>
      prev.length === sorted.length && prev.every((o, i) => o.id === sorted[i].id) ? prev : sorted,
    );
  }, [noteId]);

  useEffect(() => {
    // ノートが変わったら読み直す（ほかのノート宛てとして null で覚えた案を、このノートで読み落とさない）
    cacheRef.current = new Map();
    setOffers([]);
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
    if (store) await store.deleteAppData(revisionOfferKey(id)).catch(() => undefined);
  }, []);

  return { offers, remove, refresh };
}
