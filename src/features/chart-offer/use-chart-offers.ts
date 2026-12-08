// 受け取り待ちのチャートの案（MCP の chart_offer_submit が appdata に置いたもの）を見張るフック。
//
// 素材の申し出（features/material-offer/use-material-offers.ts）と同じく、数秒おきと、ウィンドウに
// 戻ったときに見る。デスクトップ版（filesystem）だけ — MCP が書く場所（vault の appdata）を読めるのはそこだけ。
// 反映はチャットのチャートの案と同じ道（edit-proposal の applyProposal）を通すので、ここは
// 「一覧を読む」「片付ける（反映・やめるのあと・期限切れ）」だけを持つ。

import { useCallback, useEffect, useState } from "react";
import { isTauri } from "../../lib/platform";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import type { ChatEditProposal } from "../../lib/document-types";
import {
  CHART_OFFER_MAX_PENDING,
  CHART_OFFER_PREFIX,
  chartOfferIdsFromKeys,
  chartOfferKey,
  isChartOfferExpired,
  parseChartOffer,
  type ChartOffer,
} from "./offer-file";

/** 見張る間隔（素材の申し出と同じ） */
export const CHART_OFFER_POLL_MS = 4000;

type OfferStore = Required<Pick<StorageProvider, "readAppData" | "listAppDataKeys" | "deleteAppData">>;

function getStore(): OfferStore | null {
  if (!isTauri()) return null;
  const p = getActiveProvider();
  if (p.id !== "filesystem" || !p.readAppData || !p.listAppDataKeys || !p.deleteAppData) return null;
  return p as unknown as OfferStore;
}

/** 案を、チャットのチャートの案と同じ形（新しいチャートを足す op: "block"）にする。変更 ID は案の ID */
export function proposalFromChartOffer(offer: ChartOffer, reason: string): ChatEditProposal {
  return {
    id: `chart-offer:${offer.id}`,
    target: { kind: "note", id: offer.noteId, title: offer.noteTitle },
    reason,
    changes: [
      {
        id: offer.id,
        op: "block",
        blockId: offer.tableBlockId,
        before: "",
        after: JSON.stringify({ type: "chart", props: { config: offer.config } }),
      },
    ],
  };
}

export function useChartOffers({ enabled }: { enabled: boolean }) {
  const [offers, setOffers] = useState<ChartOffer[]>([]);

  const refresh = useCallback(async () => {
    const store = getStore();
    if (!store) return;
    try {
      // 読むのは上限の数倍まで（溢れた分は、期限が来たら次の見張りで片付く）
      const ids = chartOfferIdsFromKeys(await store.listAppDataKeys(CHART_OFFER_PREFIX)).slice(0, CHART_OFFER_MAX_PENDING * 4);
      const now = Date.now();
      const out: ChartOffer[] = [];
      for (const id of ids) {
        const offer = parseChartOffer(await store.readAppData(chartOfferKey(id)));
        if (!offer || isChartOfferExpired(offer, now)) {
          await store.deleteAppData(chartOfferKey(id)).catch(() => undefined);
          continue;
        }
        out.push(offer);
      }
      out.sort((a, b) => a.offeredAt.localeCompare(b.offeredAt));
      // 並べるのは古い順に上限まで（別々の MCP のプロセスから一度に届くと、MCP の上限を越えうる）
      const shown = out.slice(0, CHART_OFFER_MAX_PENDING);
      setOffers((prev) => (JSON.stringify(prev) === JSON.stringify(shown) ? prev : shown));
    } catch (err) {
      console.warn("[chart-offer] 受け取り待ちを読めませんでした", err);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !getStore()) return;
    void refresh();
    const timer = setInterval(() => void refresh(), CHART_OFFER_POLL_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled, refresh]);

  /** 片付ける（反映した・やめたあと）。一覧から外し、ファイルを消す */
  const remove = useCallback(async (id: string) => {
    setOffers((prev) => prev.filter((o) => o.id !== id));
    await getStore()?.deleteAppData(chartOfferKey(id)).catch((err: unknown) => console.warn("[chart-offer] 片付けに失敗", err));
  }, []);

  return { offers, remove, refresh };
}
